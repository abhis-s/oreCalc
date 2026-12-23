import { translate } from '../i18n/translator.js';

import { loadState, persistStoredAppSettings, saveState } from '../core/localStorageManager.js';
import { getActivePlayerPrefix, getActiveUserId, getPlayerStorageKey, isClashCalcHost, normalizePlayerTag, readStoredBanStatus, saveStoredBanStatus } from '../core/storageKeys.js';
import { initializeState, state } from '../core/state.js';
import { mergeAppStatesLWW, stripDeviceLocalUiSettings } from '../core/stateSliceSync.js';

import { logger } from '../utils/logger.js';
import { escapeHTML } from '../utils/stringUtils.js';
import { safeJsonParse } from '../utils/jsonUtils.js';
import { compareVersions, getRunningAppVersion } from '../utils/versionUtils.js';
import { sanitizePlayerProfile, stripAutoPlacedCalendarChips } from '../core/playerStorageSanitizer.js';
import { normalizeHeroesState, migrateHeroesToKeys } from '../core/stateCleanup.js';

import { getApiBaseUrl, loadUserData, markUserMigrated, saveSinglePlayerData, saveUserData, saveUserPreferences } from './apiService.js';
import { clearAuthCredentialsOnly, isAuthenticated, purgeAccountDataOnLogout } from './authClientService.js';
import { validateAndRenewSession } from './authSessionClientService.js';

let isCloudSyncSuspended = false;
const CLOCK_SKEW_ALERT_COOLDOWN_MS = 5 * 60 * 1000;
let lastClockSkewAlertAt = 0;

/**
 * Displays a cooldown-throttled system clock drift alert so background auto-saves
 * never fail silently while avoiding repeated modal spam.
 *
 * @returns {Promise<void>}
 */
async function notifyInvalidSystemClock() {
    const now = Date.now();
    if (lastClockSkewAlertAt > 0 && (now - lastClockSkewAlertAt) < CLOCK_SKEW_ALERT_COOLDOWN_MS) {
        return;
    }
    lastClockSkewAlertAt = now;
    await showAlert(translate('apiErrors.invalidSystemClock'));
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('app:system-clock-skew', () => {
        void notifyInvalidSystemClock();
    });
}

/**
 * Handles account or UUID ban errors without rotating the active userId.
 * Clears auth credentials cleanly and broadcasts the unified ban overlay event.
 *
 * @param {any} error
 */
function handleAccountBannedError(error) {
    isCloudSyncSuspended = true;
    const bannedScope = error?.bannedScope === 'uuid' ? 'uuid' : 'account';
    const banReason = typeof error?.banReason === 'string' ? error.banReason.trim() : '';
    const bannedUserId = typeof error?.bannedUserId === 'string' && error.bannedUserId.trim()
        ? error.bannedUserId.trim()
        : getActiveUserId();
    saveStoredBanStatus({ userId: bannedUserId, banReason });
    if (isAuthenticated()) {
        clearAuthCredentialsOnly();
    }
    if (typeof document !== 'undefined') {
        document.dispatchEvent(new CustomEvent('auth:account-banned', {
            detail: { bannedScope, banReason, bannedUserId }
        }));
    }
}

/** @type {{ showAlert: (message: string, titleKey?: any, okBtnKey?: any) => Promise<boolean>, showConfirm: (message: string, titleKey?: any, okBtnKey?: any, cancelBtnKey?: any) => Promise<boolean> }} */
let cloudDialogHandler = {
    showAlert: async (msg) => {
        if (typeof window !== 'undefined' && typeof window.alert === 'function') {
            window.alert(msg);
        }
        return true;
    },
    showConfirm: async (msg) => {
        if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
            return window.confirm(msg);
        }
        return false;
    }
};

/**
 * Registers external dialog handlers to decouple cloud network service from UI layer modals.
 * @param {{ showAlert: (message: string, titleKey?: any, okBtnKey?: any) => Promise<boolean>, showConfirm: (message: string, titleKey?: any, okBtnKey?: any, cancelBtnKey?: any) => Promise<boolean> }} handler
 */
export function registerCloudSaveDialogHandler(handler) {
    if (handler && typeof handler.showAlert === 'function' && typeof handler.showConfirm === 'function') {
        cloudDialogHandler = handler;
    }
}

const showAlert = (message, titleKey, okBtnKey) => cloudDialogHandler.showAlert(message, titleKey, okBtnKey);
const showConfirm = (message, titleKey, okBtnKey, cancelBtnKey) => cloudDialogHandler.showConfirm(message, titleKey, okBtnKey, cancelBtnKey);

/**
 * Emits saving status event to decoupled UI listeners.
 * @param {'saving' | 'success' | 'error' | 'idle'} status
 */
function emitSavingStatus(status) {
    if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function') {
        document.dispatchEvent(new CustomEvent('app:savingState', { detail: { status } }));
    }
}

let justSyncedFromQr = false;

/**
 * Sets whether the current runtime session was initiated via QR / URL sync.
 * @param {boolean} value - True if initiated via QR sync.
 */
export function setJustSyncedFromQr(value) {
    justSyncedFromQr = Boolean(value);
}

/**
 * Checks whether the current runtime session was initiated via QR / URL sync.
 * @returns {boolean} True if initiated via QR sync.
 */
export function isJustSyncedFromQr() {
    return justSyncedFromQr;
}

/**
 * Pushes a resolved state payload to cloud Firestore for the given userId.
 *
 * @param {string | null} targetUserId
 * @param {Record<string, any>} statePayload
 * @param {boolean} isAuthed
 */
async function pushStateToCloud(targetUserId, statePayload, isAuthed) {
    if (!targetUserId || !statePayload) return;
    try {
        /** @type {Record<string, any>} */
        const stateToSave = {
            ...statePayload,
            timestamp: new Date().toISOString()
        };
        if (Array.isArray(stateToSave.savedPlayerTags)) {
            stateToSave.savedPlayerTags = stateToSave.savedPlayerTags
                .map(normalizePlayerTag)
                .filter(t => t && t !== 'DEFAULT0');
        }
        if (!isAuthed && (!Array.isArray(stateToSave.savedPlayerTags) || stateToSave.savedPlayerTags.length === 0)) {
            return;
        }
        await saveUserData(targetUserId, stateToSave);
        logger.log("Local data pushed to cloud.");
    } catch (error) {
        if (error?.message === 'apiErrors.invalidSystemClock') {
            logger.warn('Cloud push paused due to device clock skew:', error);
            await notifyInvalidSystemClock();
            return;
        }
        logger.error("Failed to push local data to cloud:", error);
    }
}

/**
 * Builds a sanitized single-player payload for cloud persistence (normal or unload keepalive).
 *
 * @param {Record<string, any>} rawPlayer
 * @returns {Record<string, any>}
 */
export function buildSanitizedPlayerPayload(rawPlayer) {
    if (!rawPlayer || typeof rawPlayer !== 'object') return rawPlayer;
    const sanitizedPlayer = { ...rawPlayer };
    if (sanitizedPlayer.heroes) {
        sanitizedPlayer.heroes = typeof structuredClone === 'function'
            ? structuredClone(sanitizedPlayer.heroes)
            : safeJsonParse(JSON.stringify(sanitizedPlayer.heroes), {});
        migrateHeroesToKeys(sanitizedPlayer.heroes);
    }
    if (sanitizedPlayer.playerProfile) {
        sanitizedPlayer.playerProfile = sanitizePlayerProfile(sanitizedPlayer.playerProfile);
    }
    if (sanitizedPlayer.planner?.calendar?.dates) {
        const cleanCalendar = {
            ...sanitizedPlayer.planner.calendar,
            dates: stripAutoPlacedCalendarChips(sanitizedPlayer.planner.calendar.dates)
        };
        delete cleanCalendar.isHydrated;
        delete cleanCalendar.isDirty;
        sanitizedPlayer.planner = {
            ...sanitizedPlayer.planner,
            calendar: cleanCalendar
        };
    }
    return sanitizedPlayer;
}

/**
 * Builds a sanitized full application state payload for cloud persistence.
 *
 * @param {Record<string, any>} stateObj
 * @returns {Record<string, any>}
 */
export function buildSanitizedCloudStatePayload(stateObj) {
    const sanitizedAllPlayers = {};
    for (const [tag, pData] of Object.entries(stateObj?.allPlayersData || {})) {
        if (!tag || normalizePlayerTag(tag) === 'DEFAULT0') continue;
        sanitizedAllPlayers[tag] = buildSanitizedPlayerPayload(pData);
    }

    const uiSettingsToSave = stripDeviceLocalUiSettings(stateObj?.uiSettings);

    const cleanTags = (Array.isArray(stateObj?.savedPlayerTags) ? stateObj.savedPlayerTags : [])
        .map(normalizePlayerTag)
        .filter(t => t && t !== 'DEFAULT0');

    return {
        appVersion: stateObj?.appVersion,
        savedPlayerTags: cleanTags,
        ...(Number(stateObj?.savedPlayerTagsUpdatedAt) > 0
            ? { savedPlayerTagsUpdatedAt: Math.trunc(Number(stateObj.savedPlayerTagsUpdatedAt)) }
            : {}),
        uiSettings: uiSettingsToSave,
        allPlayersData: sanitizedAllPlayers,
        timestamp: stateObj?.timestamp
    };
}

/**
 * Hydrates and synchronizes cloud player partitions into localStorage and in-memory state.
 *
 * @param {any} cloudData
 * @param {{ overwrite?: boolean }} [options={}]
 */
function hydrateMissingCloudPartitions(cloudData, { overwrite = false } = {}) {
    if (!cloudData?.allPlayersData || typeof cloudData.allPlayersData !== 'object') return;
    const activePrefix = getActivePlayerPrefix();
    for (const [tag, cPlayerData] of Object.entries(cloudData.allPlayersData)) {
        if (!tag || tag === 'DEFAULT0') continue;
        if (cPlayerData?.heroes) {
            normalizeHeroesState(cPlayerData.heroes);
        }
        const clean = normalizePlayerTag(tag);
        const localKey = getPlayerStorageKey(clean, activePrefix);
        try {
            let mergedObj;
            if (overwrite) {
                mergedObj = { ...(cPlayerData || {}) };
            } else {
                const localStr = typeof localStorage !== 'undefined' ? localStorage.getItem(localKey) : null;
                const localObj = localStr ? safeJsonParse(localStr, null) : null;
                mergedObj = {
                    ...(localObj || {}),
                    ...(cPlayerData || {}),
                    playerProfile: cPlayerData?.playerProfile || localObj?.playerProfile || null
                };
                const latestRefreshed = Math.max(
                    Number(localObj?.lastRefreshedAt) || 0,
                    Number(cPlayerData?.lastRefreshedAt) || 0
                );
                if (latestRefreshed > 0) {
                    mergedObj.lastRefreshedAt = latestRefreshed;
                }
            }
            if (typeof localStorage !== 'undefined') {
                localStorage.setItem(localKey, JSON.stringify(mergedObj));
            }
            if (state?.allPlayersData) {
                state.allPlayersData[clean] = mergedObj;
            }
            cloudData.allPlayersData[clean] = mergedObj;
        } catch (_) {}
    }
}

/**
 * Initializes application data from local storage and cloud, prompting user on conflicts.
 *
 * @returns {Promise<any>} Restored cloud payload or null.
 */
export async function initializeAppData() {
    if (isCloudSyncSuspended || readStoredBanStatus()) {
        isCloudSyncSuspended = true;
        return null;
    }

    let userId = getActiveUserId(true);
    const isAuthed = isAuthenticated();
    const localData = loadState();
    const hasRealPlayer = Boolean(localData && Array.isArray(localData.savedPlayerTags) && localData.savedPlayerTags.some(t => t && t !== 'DEFAULT0'));

    if (isClashCalcHost() && userId && (isAuthed || hasRealPlayer || justSyncedFromQr)) {
        markUserMigrated(userId).catch(() => {});
    }

    if (!isAuthed && state.uiSettings?.cloudSync === false) {
        logger.log("Cloud sync is disabled in settings. Skipping initialization sync.");
        return null;
    }

    if (!isAuthed && !justSyncedFromQr && !hasRealPlayer) {
        logger.log("Skipping cloud sync: Only default player tag exists locally.");
        return null;
    }

    let cloudData = null;
    try {
        cloudData = await loadUserData(userId);
    } catch (error) {
        logger.error('Failed to load data from cloud, falling back to local storage:', error);
        if (error.message === 'apiErrors.accountBanned') {
            handleAccountBannedError(error);
            return null;
        }
        if (error.message === 'apiErrors.deletedUser') {
            const currentActiveId = getActiveUserId(false);
            if (currentActiveId && currentActiveId !== userId) {
                logger.warn('Ignoring stale 410 deletedUser for previous session userId.');
                return null;
            }
            await showAlert(translate('apiErrors.deletedUser'));
            if (window.resetApplication) {
                window.resetApplication();
            } else {
                localStorage.clear();
                location.reload();
            }
            return null;
        }
        if (error.message === 'apiErrors.unauthorizedAccess') {
            if (!isAuthenticated()) {
                logger.warn('Unauthenticated client holding protected account userId. Purging unauthorized account data.');
                purgeAccountDataOnLogout();
                if (typeof window !== 'undefined' && window.location) {
                    if (window.location.search || window.location.hash) {
                        try {
                            const preservedState = window.history?.state ? { ...window.history.state } : null;
                            history.replaceState(preservedState, '', window.location.pathname || '/');
                        } catch (_) {}
                    }
                    if (typeof window.location.reload === 'function') {
                        window.location.reload();
                    }
                }
                return null;
            }
            const sessionCheck = await validateAndRenewSession({ force: true });
            if (sessionCheck.status === 'expired') {
                await showAlert(translate('auth.sessionExpired'));
                return null;
            }
            await showAlert(translate('apiErrors.unauthorizedAccess'));
            return null;
        }
    }

    if (cloudData) {
        // Version Check: Prevent syncing if cloud data was saved by a newer version than current running client
        const runningAppVersion = getRunningAppVersion('3.3.0');
        const cloudAppVersion = cloudData.appVersion || '1.0.0';

        if (compareVersions(cloudAppVersion, runningAppVersion) > 0) {
            logger.warn(`Cloud data version (${cloudAppVersion}) is newer than running app version (${runningAppVersion}). Skipping sync until client updates.`);
            if (window.__WB__) {
                window.__WB__.update().catch(err => {
                    const isInvalidated = err?.name === 'InvalidStateError' || /no longer, usable/i.test(String(err?.message || err || ''));
                    if (isInvalidated) {
                        logger.warn('Forced SW update check skipped (worker invalidated):', err);
                    } else {
                        logger.error('Forced SW update check failed:', err);
                    }
                });
            }
            return null;
        }

        const hasOnlyDefaultLocal = localData && Array.isArray(localData.savedPlayerTags) && !localData.savedPlayerTags.some(t => t && t !== 'DEFAULT0');
        if (!localData || hasOnlyDefaultLocal) {
            logger.log("Fresh local install or empty cache detected. Restoring data from cloud.");
            hydrateMissingCloudPartitions(cloudData);
            return cloudData;
        }

        // Intercept server state reset epoch: if server was pruned/reset, adopt cloud state and discard stale local partitions
        const localResetEpoch = Number(localData?.uiSettings?.stateResetEpoch || 0);
        const cloudResetEpoch = Number(cloudData.stateResetEpoch || cloudData.uiSettings?.stateResetEpoch || 0);
        if (cloudResetEpoch > localResetEpoch) {
            logger.log("Server state reset detected. Discarding stale local data and adopting cloud state.");
            if (!cloudData.uiSettings) cloudData.uiSettings = {};
            cloudData.uiSettings.stateResetEpoch = cloudResetEpoch;
            if (typeof localStorage !== 'undefined') {
                const cloudTagsSet = new Set([
                    ...(Array.isArray(cloudData.savedPlayerTags) ? cloudData.savedPlayerTags : []),
                    ...Object.keys(cloudData.allPlayersData || {})
                ].map(normalizePlayerTag).filter(t => t && t !== 'DEFAULT0'));
                for (let i = localStorage.length - 1; i >= 0; i--) {
                    const k = localStorage.key(i);
                    if (k && (k.startsWith('clashCalc_player_') || k.startsWith('oreCalc_player_'))) {
                        const rawTag = k.replace(/^(clashCalc_player_|oreCalc_player_)/, '');
                        const cleanTag = normalizePlayerTag(rawTag);
                        if (cleanTag && cleanTag !== 'DEFAULT0' && !cloudTagsSet.has(cleanTag)) {
                            localStorage.removeItem(k);
                        }
                    }
                }
            }
            hydrateMissingCloudPartitions(cloudData, { overwrite: true });
            return cloudData;
        }

        if (localData) {
            const rawCloudTime = new Date(cloudData.timestamp || 0).getTime();
            const rawLocalTime = new Date(localData.timestamp || 0).getTime();
            const cloudTimestamp = isNaN(rawCloudTime) ? 0 : rawCloudTime;
            const localTimestamp = isNaN(rawLocalTime) ? 0 : rawLocalTime;
            const timeDifference = Math.abs(cloudTimestamp - localTimestamp);
            const timeTolerance = 5 * 1000;

            const { mergedState, hasLocalNewer, hasCloudNewer } = mergeAppStatesLWW(localData, cloudData);

            if (isAuthed) {
                if (!hasCloudNewer && !hasLocalNewer && cloudTimestamp === localTimestamp) {
                    logger.log("Local and cloud data are in sync.");
                    return null;
                }
                if (hasCloudNewer && hasLocalNewer) {
                    logger.log("Authenticated account has concurrent slice updates. Merging local and cloud slices.");
                    hydrateMissingCloudPartitions(mergedState, { overwrite: true });
                    await pushStateToCloud(getActiveUserId() || userId, mergedState, isAuthed);
                    return mergedState;
                }
                if (hasCloudNewer || (!hasLocalNewer && cloudTimestamp > localTimestamp)) {
                    logger.log("Authenticated account has newer cloud data. Automatically syncing from cloud.");
                    hydrateMissingCloudPartitions(mergedState, { overwrite: true });
                    return mergedState;
                }
                if (hasLocalNewer || localTimestamp > cloudTimestamp) {
                    logger.log("Local data is newer. Automatically pushing to cloud.");
                    await pushStateToCloud(getActiveUserId() || userId, mergedState, isAuthed);
                    return null;
                }
                return null;
            } else if (timeDifference < timeTolerance) {
                logger.log("Local and cloud data are within 5 seconds discrepancy. Considering them in sync.");
                return null;
            } else if (cloudTimestamp > localTimestamp) {
                const setupModal = document.getElementById('guided-setup-modal');
                const setupWasVisible = setupModal && (setupModal.classList.contains('show') || /** @type {HTMLDialogElement} */ (setupModal).open);
                if (setupWasVisible) {
                    setupModal.classList.remove('show');
                }

                const confirmed = await showConfirm(translate('confirms.cloudSync'));

                if (setupWasVisible && !confirmed) {
                    setupModal.classList.add('show');
                }

                if (confirmed) {
                    logger.log("User chose to sync. Using cloud data.");
                    hydrateMissingCloudPartitions(mergedState, { overwrite: true });
                    if (hasLocalNewer) {
                        await pushStateToCloud(userId, mergedState, isAuthed);
                    }
                    return mergedState;
                } else {
                    logger.log("User chose not to sync. Using local data and pushing to cloud.");
                    await pushStateToCloud(userId, localData, isAuthed);
                    return null;
                }
            }

            if (localTimestamp > cloudTimestamp || hasLocalNewer) {
                logger.log("Local data is newer. Automatically pushing to cloud.");
                await pushStateToCloud(getActiveUserId() || userId, mergedState, isAuthed);
                return null;
            }
        }
    } else {
        logger.log("No cloud data found.");
        return null;
    }
}

/**
 * Imports remote user account data given a user ID string.
 *
 * @param {string} importId - Target user UUID.
 * @returns {Promise<void>}
 */
export async function importUserData(importId) {
    if (importId) {
        const currentUserId = getActiveUserId();
        const safeImportId = escapeHTML(importId);
        const userIdHtml = `<code class="user-id-code">${safeImportId}</code>`;

        const setupModal = document.getElementById('guided-setup-modal');
        const setupWasVisible = setupModal && (setupModal.classList.contains('show') || /** @type {HTMLDialogElement} */ (setupModal).open);
        if (setupWasVisible) {
            setupModal.classList.remove('show');
        }

        let confirmed = false;
        if (importId === currentUserId) {
            confirmed = await showConfirm(translate('confirms.importSameId', { userId: userIdHtml }), 'status.notice', 'actions.loadAnyway');
        } else {
            confirmed = await showConfirm(translate('confirms.importOverwrite', { userId: userIdHtml }));
        }

        if (setupWasVisible && !confirmed) {
            setupModal.classList.add('show');
        }

        if (!confirmed) {
            return;
        }

        try {
            const importedData = await loadUserData(importId);
            if (importedData) {
                // Version Check: Prevent importing if data was saved by a newer version than current running client
                const runningAppVersion = getRunningAppVersion('3.3.0');
                const importedVersion = importedData.appVersion || '1.0.0';
                if (compareVersions(importedVersion, runningAppVersion) > 0) {
                    await showAlert(translate('alerts.importNewerVersionRequired'));
                    if (window.__WB__) {
                        window.__WB__.update().catch(err => {
                            const isInvalidated = err?.name === 'InvalidStateError' || /no longer, usable/i.test(String(err?.message || err || ''));
                            if (isInvalidated) {
                                logger.warn('Forced SW update check skipped (worker invalidated):', err);
                            } else {
                                logger.error('Forced SW update check failed:', err);
                            }
                        });
                    }
                    if (setupWasVisible) {
                        setupModal.classList.add('show');
                    }
                    return;
                }

                if (!importedData.uiSettings) {
                    importedData.uiSettings = {};
                }
                importedData.uiSettings.cloudSync = true;
                const targetUserIdKey = isClashCalcHost() ? 'clashCalc_userId' : 'oreCalc_userId';
                localStorage.setItem(targetUserIdKey, importId);
                if (isClashCalcHost()) {
                    markUserMigrated(importId).catch(() => {});
                }
                initializeState(importedData);
                saveState(state, true);
                localStorage.removeItem('oreCalculatorState');
                localStorage.removeItem('OreCalculatorState');
                await showAlert(translate('alerts.importSuccess'));
                location.reload();
            } else {
                await showAlert(translate('alerts.importNoData'));
                if (setupWasVisible) {
                    setupModal.classList.add('show');
                }
            }
        } catch (error) {
            logger.error('Error importing data:', error);
            await showAlert(translate('alerts.importFailed', { error: translate(error.message) }));
            if (setupWasVisible) {
                setupModal.classList.add('show');
            }
        }
    } else {
        await showAlert(translate('alerts.importEmpty'));
    }
}

let preferencesSaveTimeout = null;
/** @type {Array<(value: boolean) => void>} */
let pendingPreferencesResolvers = [];

/**
 * Cancels any active pending debounced preferences save timer and resolves pending promises.
 */
export function cancelPreferencesSaveTimer() {
    if (preferencesSaveTimeout) {
        clearTimeout(preferencesSaveTimeout);
        preferencesSaveTimeout = null;
    }
    if (pendingPreferencesResolvers.length > 0) {
        const resolvers = pendingPreferencesResolvers;
        pendingPreferencesResolvers = [];
        resolvers.forEach(r => r(false));
    }
}

/**
 * Immediately flushes a pending debounced preferences save timer if active.
 *
 * @param {{ keepalive?: boolean }} [options={}]
 */
export function flushPendingPreferencesSave({ keepalive = false } = {}) {
    if (!preferencesSaveTimeout) return;
    clearTimeout(preferencesSaveTimeout);
    preferencesSaveTimeout = null;
    const resolvers = pendingPreferencesResolvers;
    pendingPreferencesResolvers = [];

    if (typeof localStorage === 'undefined') {
        resolvers.forEach(r => r(false));
        return;
    }

    const isAuthed = isAuthenticated();
    const hasRealPlayer = Array.isArray(state.savedPlayerTags) && state.savedPlayerTags.some(t => t && t !== 'DEFAULT0');
    const cloudSyncEnabled = state.uiSettings?.cloudSync !== false;
    if (isCloudSyncSuspended || readStoredBanStatus()) {
        isCloudSyncSuspended = true;
        resolvers.forEach(r => r(false));
        return;
    }

    const currentUserId = getActiveUserId();
    if (!currentUserId || (!isAuthed && (!hasRealPlayer || !cloudSyncEnabled))) {
        resolvers.forEach(r => r(false));
        return;
    }

    const preferences = stripDeviceLocalUiSettings(state.uiSettings);

    if (keepalive) {
        const url = `${getApiBaseUrl()}/api/user-data/preferences`;
        const payload = JSON.stringify({ userId: currentUserId, preferences });
        const headers = {
            'Content-Type': 'application/json',
            'x-app-version': getRunningAppVersion(state.appVersion || '3.3.0')
        };
        const token = localStorage.getItem('clashCalc_authToken');
        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }
        if (typeof fetch === 'function') {
            fetch(url, {
                method: 'PATCH',
                headers,
                body: payload,
                keepalive: true
            }).catch(() => {});
        }
        resolvers.forEach(r => r(true));
        return;
    }

    saveUserPreferences(currentUserId, preferences)
        .then(() => {
            const prefUpdatedAt = Number(state.uiSettings?.updatedAt) || Date.now();
            persistStoredAppSettings({ updatedAt: prefUpdatedAt });
            resolvers.forEach(r => r(true));
        })
        .catch(() => {
            resolvers.forEach(r => r(false));
        });
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('auth:state-change', () => {
        cancelPreferencesSaveTimer();
    });
}

/**
 * Pushes decoupled user preferences to cloud without serializing or pushing player data.
 * Respects strict invariant: non-signed in users with only DEFAULT0 never touch the network.
 *
 * @param {{ silent?: boolean }} [options={}]
 * @returns {Promise<boolean>}
 */
export async function triggerPreferencesSave(options = {}) {
    const { silent = true } = options;

    if (typeof localStorage === 'undefined') return false;

    const isAuthed = isAuthenticated();
    const hasRealPlayer = Array.isArray(state.savedPlayerTags) && state.savedPlayerTags.some(t => t && t !== 'DEFAULT0');
    const cloudSyncEnabled = state.uiSettings?.cloudSync !== false;

    // Invariant: Non-signed in users without a real player profile or with cloudSync off never touch the network
    if (!isAuthed && (!hasRealPlayer || !cloudSyncEnabled)) {
        return false;
    }

    if (isCloudSyncSuspended || readStoredBanStatus()) {
        isCloudSyncSuspended = true;
        return false;
    }

    const currentUserId = getActiveUserId();
    if (!currentUserId) return false;

    if (preferencesSaveTimeout) {
        clearTimeout(preferencesSaveTimeout);
    }

    return new Promise((resolve) => {
        pendingPreferencesResolvers.push(resolve);
        preferencesSaveTimeout = setTimeout(async () => {
            preferencesSaveTimeout = null;
            const resolvers = pendingPreferencesResolvers;
            pendingPreferencesResolvers = [];
            try {
                if (!silent) emitSavingStatus('saving');
                const preferences = stripDeviceLocalUiSettings(state.uiSettings);

                await saveUserPreferences(currentUserId, preferences);
                const prefUpdatedAt = Number(state.uiSettings?.updatedAt) || Date.now();
                persistStoredAppSettings({ updatedAt: prefUpdatedAt });
                if (!silent) emitSavingStatus('success');
                resolvers.forEach(r => r(true));
            } catch (error) {
                if (error?.message === 'apiErrors.invalidSystemClock') {
                    logger.warn('Preferences cloud save paused due to device clock skew:', error);
                    if (!silent) emitSavingStatus('error');
                    await notifyInvalidSystemClock();
                    resolvers.forEach(r => r(false));
                    return;
                }
                logger.error('Failed to save decoupled user preferences:', error);
                if (!silent) emitSavingStatus('error');
                resolvers.forEach(r => r(false));
            }
        }, 500);
    });
}

/** @type {Promise<boolean> | null} */
let activeCloudSavePromise = null;
/** @type {{ silent: boolean, targetTag: string | null } | null} */
let queuedCloudSaveOptions = null;

/**
 * Executes a single cloud save operation.
 *
 * @param {{ silent?: boolean, targetTag?: string | null }} [options={}]
 * @returns {Promise<boolean>}
 */
async function executeCloudSave(options = {}) {
    const { silent = false, targetTag = null } = options;

    if (typeof localStorage === 'undefined') return false;

    const isAuthed = isAuthenticated();
    if (!isAuthed && state.uiSettings?.cloudSync === false) {
        logger.log("Cloud sync is disabled in settings. Skipping save.");
        return false;
    }

    if (!Array.isArray(state.savedPlayerTags) || !state.allPlayersData || Object.keys(state.allPlayersData).length === 0) {
        const hydrated = loadState();
        if (hydrated && Array.isArray(hydrated.savedPlayerTags) && hydrated.allPlayersData && Object.keys(hydrated.allPlayersData).length > 0) {
            initializeState(hydrated);
        }
    }

    if (!Array.isArray(state.savedPlayerTags) || !state.allPlayersData) {
        logger.log("Skipping cloud save: Player state is not loaded or initialized.");
        return false;
    }

    if (isCloudSyncSuspended || readStoredBanStatus()) {
        isCloudSyncSuspended = true;
        return false;
    }

    const currentUserId = getActiveUserId();
    if (currentUserId) {
        if (!silent) emitSavingStatus('saving');
        try {
            saveState(state, true);

            const hasRealPlayer = state.savedPlayerTags.some(t => t && t !== 'DEFAULT0');
            if (!hasRealPlayer && !isAuthed) {
                if (!silent) {
                    emitSavingStatus('error');
                    await showAlert(translate('alerts.saveDefaultOnly'));
                }
                logger.log("Skipping cloud save: Only default or guest player tag exists.");
                return false;
            }

            if (targetTag && state.allPlayersData[targetTag]) {
                const sanitizedPlayer = buildSanitizedPlayerPayload(state.allPlayersData[targetTag]);
                await saveSinglePlayerData(currentUserId, targetTag, sanitizedPlayer);
            } else {
                const stateToSave = buildSanitizedCloudStatePayload(state);
                if (!stateToSave.timestamp || Date.parse(stateToSave.timestamp) === 0) {
                    stateToSave.timestamp = new Date().toISOString();
                }
                await saveUserData(currentUserId, stateToSave);
            }

            if (!silent) emitSavingStatus('success');
            return true;
        } catch (error) {
            if (error?.message === 'apiErrors.invalidSystemClock') {
                logger.warn('Cloud save paused due to device clock skew:', error);
                emitSavingStatus('error');
                await notifyInvalidSystemClock();
                return false;
            }
            logger.error('Failed to save data to cloud:', error);
            if (error.message === 'apiErrors.accountBanned') {
                handleAccountBannedError(error);
                if (!silent) emitSavingStatus('error');
                return false;
            }
            if (error.message === 'apiErrors.deletedUser') {
                const currentActiveId = getActiveUserId(false);
                if (currentActiveId && currentActiveId !== currentUserId) {
                    logger.warn('Ignoring stale 410 deletedUser for previous session userId.');
                    return false;
                }
                await showAlert(translate('apiErrors.deletedUser'));
                if (window.resetApplication) {
                    window.resetApplication();
                } else {
                    localStorage.clear();
                    location.reload();
                }
                return false;
            }
            if (error.message === 'apiErrors.unauthorizedAccess') {
                if (!isAuthenticated()) {
                    logger.warn('Unauthenticated client holding protected account userId during save. Purging unauthorized account data.');
                    purgeAccountDataOnLogout();
                    if (typeof window !== 'undefined' && window.location) {
                        if (window.location.search || window.location.hash) {
                            try {
                                const preservedState = window.history?.state ? { ...window.history.state } : null;
                                history.replaceState(preservedState, '', window.location.pathname || '/');
                            } catch (_) {}
                        }
                        if (typeof window.location.reload === 'function') {
                            window.location.reload();
                        }
                    }
                    return false;
                }
                const sessionCheck = await validateAndRenewSession({ force: true });
                if (sessionCheck.status === 'expired') {
                    if (!silent) {
                        emitSavingStatus('error');
                        await showAlert(translate('auth.sessionExpired'));
                    }
                    return false;
                }
            }
            if (!silent) {
                emitSavingStatus('error');
                await showAlert(translate('alerts.saveFailed', { error: translate(error.message) }));
            }
            return false;
        }
    }
    return false;
}

/**
 * Pushes application state or single player state to cloud Firestore database.
 * Serializes concurrent calls and coalesces queued saves so overlapping writes cannot race.
 *
 * @param {{ silent?: boolean, targetTag?: string | null }} [options={}] - Options.
 * @returns {Promise<boolean>} Whether save succeeded.
 */
export async function triggerCloudSave(options = {}) {
    const normalized = {
        silent: Boolean(options.silent),
        targetTag: options.targetTag || null
    };

    if (activeCloudSavePromise) {
        if (!queuedCloudSaveOptions) {
            queuedCloudSaveOptions = { ...normalized };
        } else {
            queuedCloudSaveOptions.silent = queuedCloudSaveOptions.silent && normalized.silent;
            if (queuedCloudSaveOptions.targetTag !== normalized.targetTag) {
                queuedCloudSaveOptions.targetTag = null;
            }
        }
        await activeCloudSavePromise;
        if (queuedCloudSaveOptions) {
            const nextOpts = queuedCloudSaveOptions;
            queuedCloudSaveOptions = null;
            return triggerCloudSave(nextOpts);
        }
        return true;
    }

    const runPromise = executeCloudSave(normalized);
    activeCloudSavePromise = runPromise;
    let result = false;
    try {
        result = await runPromise;
    } finally {
        if (activeCloudSavePromise === runPromise) {
            activeCloudSavePromise = null;
        }
    }

    if (queuedCloudSaveOptions) {
        const nextOpts = queuedCloudSaveOptions;
        queuedCloudSaveOptions = null;
        return triggerCloudSave(nextOpts);
    }

    return result;
}

const boundCloudSaveButtons = new WeakSet();
let hasAttachedOnlineSaveListener = false;

/**
 * Initializes floating action button and shortcut bindings for manual cloud sync.
 */
export function initializeCloudSaveButtons() {
    const floatingSaveBtn = document.getElementById('floating-save-btn');
    const fabSaveDataPill = document.getElementById('fab-save-data-pill');

    if (floatingSaveBtn && !boundCloudSaveButtons.has(floatingSaveBtn)) {
        boundCloudSaveButtons.add(floatingSaveBtn);
        floatingSaveBtn.addEventListener('click', () => {
            saveState(state);
            triggerCloudSave();
        });
    }
    if (fabSaveDataPill && !boundCloudSaveButtons.has(fabSaveDataPill)) {
        boundCloudSaveButtons.add(fabSaveDataPill);
        fabSaveDataPill.addEventListener('click', async () => {
            saveState(state);
            const success = await triggerCloudSave();
            if (success) {
                setTimeout(() => {
                    const main = document.getElementById('main-fab');
                    const menu = document.querySelector('.fab-menu');
                    const overlay = document.getElementById('overlay') || document.querySelector('.overlay');
                    if (main && menu && overlay && main.classList.contains('is-active')) {
                        main.classList.remove('is-active');
                        menu.classList.remove('show');
                        overlay.classList.remove('show');
                        document.body.classList.remove('open-fab');
                    }
                }, 2000);
            }
        });
    }

    if (!hasAttachedOnlineSaveListener) {
        hasAttachedOnlineSaveListener = true;
        let isOnlineSyncInFlight = false;
        // Automatically flush pending offline edits when network connectivity is restored
        window.addEventListener('online', () => {
            if (isOnlineSyncInFlight) return;
            isOnlineSyncInFlight = true;
            logger.log('Network connection restored. Syncing offline state to cloud...');
            Promise.resolve(triggerCloudSave({ silent: true })).finally(() => {
                isOnlineSyncInFlight = false;
            });
        });
    }
}
