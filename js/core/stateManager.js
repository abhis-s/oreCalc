import { MAX_SAVED_PLAYERS, STORAGE_KEY_MAP } from './constants.js';
import { getResettingState, saveState } from './localStorageManager.js';
import { normalizePlayerTag, getPlayerStorageKey, getStorageItem } from './storageKeys.js';
import { getDefaultPlayerState, state } from './state.js';
import { enforceMaxEquipmentEnabled } from './stateCleanup.js';
import { getRunningAppVersion } from '../utils/versionUtils.js';
import { snapshotActivePlayerSlices, stampModifiedPlayerSlices } from './stateSliceSync.js';
import { getApiBaseUrl } from '../services/apiService.js';
import {
    buildSanitizedCloudStatePayload,
    buildSanitizedPlayerPayload,
    flushPendingPreferencesSave,
    triggerPreferencesSave,
    triggerCloudSave
} from '../services/cloudSaveService.js';

let stateUpdateCallback = null;
let cloudSaveTimeout = null;

/**
 * Returns whether a debounced cloud save timer is currently pending.
 * @returns {boolean} True if a cloud save is scheduled.
 */
export function hasPendingCloudSave() {
    return cloudSaveTimeout !== null;
}

/**
 * Cancels any active pending debounced cloud save timer.
 */
export function cancelCloudSaveTimer() {
    if (cloudSaveTimeout) {
        clearTimeout(cloudSaveTimeout);
        cloudSaveTimeout = null;
    }
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('auth:state-change', () => {
        cancelCloudSaveTimer();
    });
}

/**
 * Registers the callback for updating UI elements on state change.
 * This decouples the state manager from calculator and renderer modules.
 * @param {(state: import('./types.js').AppState, silent: boolean) => void} callback - Callback function.
 */
export function registerStateUpdateCallback(callback) {
    stateUpdateCallback = callback;
}

/**
 * Updates application state safely, triggering recalculations, UI renders, local storage persistence,
 * and debounced cloud saves.
 * @param {() => void} updateFn - Function that modifies state.
 * @param {boolean} [silent=false] - If true, skips UI rendering.
 * @param {{ skipSave?: boolean, preferencesOnly?: boolean, skipRecalculate?: boolean, isTabSwitch?: boolean, allowedSlices?: string[] }} [options={}] - Optional execution flags (e.g. skipSave for cross-tab sync, preferencesOnly for decoupled preferences, isTabSwitch/skipRecalculate for view updates).
 */
export function handleStateUpdate(updateFn, silent = false, options = {}) {
    const prevTimestamp = state.timestamp;
    const prevDirty = state.planner?.calendar?.isDirty;
    const prevSliceSnapshot = (!options.isTabSwitch && !options.skipSave)
        ? snapshotActivePlayerSlices(state, options)
        : null;
    if (!silent && !options.isTabSwitch && !options.skipSave && state.planner?.calendar) {
        state.planner.calendar.isDirty = true;
    }
    if (!options.isTabSwitch && !options.skipSave && !options.preferencesOnly) {
        state.timestamp = new Date().toISOString();
    }
    try {
        updateFn();
    } catch (err) {
        if (!options.isTabSwitch && !options.skipSave && !options.preferencesOnly) {
            state.timestamp = prevTimestamp;
        }
        if (!silent && !options.isTabSwitch && !options.skipSave && state.planner?.calendar) {
            state.planner.calendar.isDirty = prevDirty;
        }
        throw err;
    }

    if (!options.isTabSwitch && !options.skipSave) {
        const mutationNowMs = options.preferencesOnly
            ? Date.now()
            : (Date.parse(state.timestamp) || Date.now());
        stampModifiedPlayerSlices(state, prevSliceSnapshot, mutationNowMs, options);
    }

    if (stateUpdateCallback) {
        stateUpdateCallback(state, silent, options);
    }
    if (!options.skipSave && !options.isTabSwitch) {
        saveState(state, Boolean(options.preferencesOnly));
    }

    if (options.isTabSwitch || options.skipSave) {
        return;
    }

    if (options.preferencesOnly) {
        triggerPreferencesSave().catch(() => {});
        return;
    }

    const hasPlayerState = Array.isArray(state.savedPlayerTags) && Boolean(state.allPlayersData);
    const hasRealPlayer = hasPlayerState && state.savedPlayerTags.some(t => t && t !== 'DEFAULT0');
    const isAuthed = typeof localStorage !== 'undefined' && Boolean(localStorage.getItem('clashCalc_authToken') && localStorage.getItem('clashCalc_username'));
    const shouldSync = isAuthed || (state.uiSettings?.cloudSync !== false && hasRealPlayer);
    if (shouldSync && !options.skipSave && hasPlayerState) {
        if (cloudSaveTimeout) {
            clearTimeout(cloudSaveTimeout);
        }
        cloudSaveTimeout = setTimeout(() => {
            cloudSaveTimeout = null;
            triggerCloudSave({ silent: true }).catch(() => {});
        }, 1000);
    } else if (!options.skipSave) {
        if (cloudSaveTimeout) {
            clearTimeout(cloudSaveTimeout);
            cloudSaveTimeout = null;
        }
    }
}

/**
 * Safely switches the active player by pointing global active state references
 * directly to the selected player's data partition in O(1) time without JSON cloning.
 * @param {string} newTag - The player tag to switch to.
 * @param {{ skipSave?: boolean, preferencesOnly?: boolean, silent?: boolean }} [options={}] - Execution options.
 */
export function switchActivePlayer(newTag, options = {}) {
    handleStateUpdate(() => {
        const cleanTag = normalizePlayerTag(newTag);
        if (!state.allPlayersData || typeof state.allPlayersData !== 'object') {
            state.allPlayersData = {};
        }
        if (!Array.isArray(state.savedPlayerTags)) {
            state.savedPlayerTags = [];
        }
        let newPlayerData = state.allPlayersData[cleanTag] || state.allPlayersData[newTag];
        if (!newPlayerData) {
            if (cleanTag === 'DEFAULT0' || state.savedPlayerTags.some(t => normalizePlayerTag(t) === cleanTag)) {
                newPlayerData = getDefaultPlayerState();
                state.allPlayersData[cleanTag] = newPlayerData;
            } else {
                console.error(`switchActivePlayer: Player data not found for tag: ${newTag}`);
                return;
            }
        }

        if (cleanTag !== 'DEFAULT0' && state.savedPlayerTags.some(t => normalizePlayerTag(t) === 'DEFAULT0')) {
            state.savedPlayerTags = state.savedPlayerTags.filter(tag => normalizePlayerTag(tag) !== 'DEFAULT0');
            delete state.allPlayersData['DEFAULT0'];
            try {
                localStorage.removeItem(getPlayerStorageKey('DEFAULT0'));
            } catch (e) {}
        }

        state.savedPlayerTags = state.savedPlayerTags.filter(tag => normalizePlayerTag(tag) !== cleanTag);
        state.savedPlayerTags.unshift(cleanTag);
        if (state.savedPlayerTags.length > MAX_SAVED_PLAYERS) {
            const poppedTag = state.savedPlayerTags.pop();
            if (poppedTag) {
                const cleanPopped = normalizePlayerTag(poppedTag);
                if (state.allPlayersData) {
                    delete state.allPlayersData[cleanPopped];
                    delete state.allPlayersData[poppedTag];
                }
                try {
                    localStorage.removeItem(getPlayerStorageKey(cleanPopped));
                } catch {}
            }
        }

        // ponytail: direct reference binding over JSON clone. Active player references point to partition.
        let defaultState = null;
        const ensureDefaultPlayer = () => (defaultState || (defaultState = getDefaultPlayerState()));
        if (!newPlayerData.heroes) newPlayerData.heroes = ensureDefaultPlayer().heroes;
        enforceMaxEquipmentEnabled(newPlayerData.heroes);
        if (!newPlayerData.storedOres) newPlayerData.storedOres = ensureDefaultPlayer().storedOres;
        if (!newPlayerData.income) newPlayerData.income = ensureDefaultPlayer().income;
        if (!newPlayerData.planner) newPlayerData.planner = ensureDefaultPlayer().planner;
        if (!newPlayerData.heroJourney) newPlayerData.heroJourney = ensureDefaultPlayer().heroJourney;

        state.heroes = newPlayerData.heroes;
        state.storedOres = newPlayerData.storedOres;
        state.income = newPlayerData.income;
        state.planner = newPlayerData.planner;
        if (state.planner?.calendar) {
            state.planner.calendar.isHydrated = false;
        }
        state.playerProfile = newPlayerData.playerProfile || null;
        state.heroJourney = newPlayerData.heroJourney;
        state.onboardingTimestamp = newPlayerData.onboardingTimestamp ?? null;
        state.sliceTimestamps = newPlayerData.sliceTimestamps || ensureDefaultPlayer().sliceTimestamps;

        if (!state.uiSettings || typeof state.uiSettings !== 'object') {
            state.uiSettings = {};
        }
        if (newPlayerData.currency && typeof newPlayerData.currency === 'object') {
            state.uiSettings.currency = {
                code: newPlayerData.currency.code || 'USD'
            };
        } else if (typeof newPlayerData.currency === 'string' && newPlayerData.currency) {
            state.uiSettings.currency = {
                code: newPlayerData.currency
            };
        } else {
            state.uiSettings.currency = { code: 'USD' };
        }
    }, Boolean(options.silent), options);
}

function getUtf8ByteLength(str) {
    if (typeof TextEncoder !== 'undefined') {
        return new TextEncoder().encode(str).byteLength;
    }
    return str.length * 3;
}

function flushPendingSavesOnUnload() {
    if (
        getResettingState() ||
        !state ||
        !Array.isArray(state.savedPlayerTags) ||
        state.savedPlayerTags.length === 0 ||
        !state.allPlayersData ||
        getStorageItem(STORAGE_KEY_MAP.playerTags.canonical, STORAGE_KEY_MAP.playerTags.legacy) === null
    ) {
        return;
    }

    saveState(state, true);
    flushPendingPreferencesSave({ keepalive: true });

    const isAuthedBeforeUnload = typeof localStorage !== 'undefined' && Boolean(localStorage.getItem('clashCalc_authToken') && localStorage.getItem('clashCalc_username'));
    const hasRealPlayer = Array.isArray(state.savedPlayerTags) && state.savedPlayerTags.some(t => t && t !== 'DEFAULT0');
    if (!isAuthedBeforeUnload && !hasRealPlayer) {
        return;
    }

    if (cloudSaveTimeout && (isAuthedBeforeUnload || state.uiSettings?.cloudSync !== false)) {
        clearTimeout(cloudSaveTimeout);
        cloudSaveTimeout = null;

        const currentUserId = getStorageItem(STORAGE_KEY_MAP.userId.canonical, STORAGE_KEY_MAP.userId.legacy);
        if (currentUserId) {
            const currentPlayerTag = normalizePlayerTag(state.savedPlayerTags[0]);
            if (currentPlayerTag && state.allPlayersData[currentPlayerTag]) {
                const existing = state.allPlayersData[currentPlayerTag];
                state.allPlayersData[currentPlayerTag] = {
                    ...existing,
                    heroes: state.heroes,
                    storedOres: state.storedOres,
                    income: state.income,
                    planner: state.planner,
                    playerProfile: state.playerProfile,
                    heroJourney: state.heroJourney,
                    onboardingTimestamp: existing.onboardingTimestamp !== undefined
                        ? existing.onboardingTimestamp
                        : (state.onboardingTimestamp ?? null),
                    currency: {
                        code: state.uiSettings.currency?.code || 'USD',
                        globalPricing: existing?.currency?.globalPricing || {}
                    }
                };
            }

            const MAX_KEEPALIVE_BYTES = 64 * 1024;
            const stateToSave = buildSanitizedCloudStatePayload(state);
            let url = `${getApiBaseUrl()}/api/user-data/save`;
            let payload = JSON.stringify({ userId: currentUserId, data: stateToSave });

            if (getUtf8ByteLength(payload) > MAX_KEEPALIVE_BYTES) {
                if (currentPlayerTag && currentPlayerTag !== 'DEFAULT0' && state.allPlayersData[currentPlayerTag]) {
                    const sanitizedPlayer = buildSanitizedPlayerPayload(state.allPlayersData[currentPlayerTag]);
                    url = `${getApiBaseUrl()}/api/user-data/save-player`;
                    payload = JSON.stringify({ userId: currentUserId, tag: currentPlayerTag, playerData: sanitizedPlayer });
                    if (getUtf8ByteLength(payload) > MAX_KEEPALIVE_BYTES) return;
                } else {
                    return;
                }
            }

            const headers = {
                'Content-Type': 'application/json',
                'x-app-version': getRunningAppVersion(state.appVersion || '3.3.0')
            };
            const token = typeof localStorage !== 'undefined' ? localStorage.getItem('clashCalc_authToken') : null;
            if (token) {
                headers['Authorization'] = `Bearer ${token}`;
            }
            if (typeof fetch === 'function') {
                fetch(url, {
                    method: 'POST',
                    headers,
                    body: payload,
                    keepalive: true
                }).catch(() => {});
            } else if (!token && typeof navigator !== 'undefined' && navigator.sendBeacon) {
                const blob = new Blob([payload], { type: 'application/json' });
                navigator.sendBeacon(url, blob);
            }
        }
    }
}

function flushPendingCloudSaveTimer() {
    flushPendingPreferencesSave({ keepalive: false });
    if (cloudSaveTimeout) {
        clearTimeout(cloudSaveTimeout);
        cloudSaveTimeout = null;
        triggerCloudSave({ silent: true }).catch(() => {});
    }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('beforeunload', flushPendingSavesOnUnload);
    window.addEventListener('pagehide', flushPendingSavesOnUnload);
    window.addEventListener('blur', flushPendingCloudSaveTimer);
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            flushPendingCloudSaveTimer();
        }
    });
}
