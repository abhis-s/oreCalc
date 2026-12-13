import { loadTranslations, translate } from './i18n/translator.js';
import { updateUIWithTranslations } from './i18n/uiTranslator.js';

import { bootstrapUIComponents, handlePreloaderTeardown } from './core/appBootstrapper.js';
import {
    initializeGlobalInterceptors,
    isInterruptionRestricted,
    registerGlobalErrorBoundaries,
    triggerPendingModals
} from './core/appEventInterceptors.js';
import { recalculateAll } from './core/calculator.js';
import { detectLanguage, getLanguageFromPath, isValidRoute, syncLanguageUrl } from './core/languageRouter.js';
import { loadState, saveState } from './core/localStorageManager.js';
import { getStorageItem, isClashCalcHost, normalizePlayerTag } from './core/storageKeys.js';
import { loadPlayerData, setActivePlayerTag } from './core/playerStorage.js';
import { isPlayerRefreshStale } from './core/playerRefreshThrottler.js';
import { renderApp } from './core/renderer.js';
import { initializeState, state } from './core/state.js';
import { cleanupOrphanedPlayerPartitions } from './core/stateCleanup.js';
import { autoPlaceIncomeChipsForRange } from './utils/autoPlaceChips.js';
import { getMaxDate, getMinDate } from './utils/dateUtils.js';
import { compareVersions } from './utils/versionUtils.js';
import { hasPendingCloudSave, registerStateUpdateCallback, switchActivePlayer } from './core/stateManager.js';
import { loadAndProcessPlayerData } from './services/serverResponseHandler.js';
import {
    THEME_PALETTE,
    animatePreloaderBackground,
    applyTheme,
    applyThemeSettings,
    availableAccents,
    setThemeRenderCallback
} from './core/themeManager.js';
import { initMainAppCrossTabSync } from './core/crossTabSync.js';
import { initCrossTabAuthSync } from './services/authClientService.js';
import { getPlayerTagFromUrl, syncPlayerTagToUrl } from './core/playerUrlRouter.js';
import { showApiErrorToast, showToast } from './ui/toast.js';
import { safeJsonParse } from './utils/jsonUtils.js';
import { isValidUUID } from './utils/uuidGenerator.js';
import { initAppFooter } from './components/common/appFooter.js';
import { persistAppSettings } from './components/common/appSettingsManager.js';
import { logger } from './utils/logger.js';
import './utils/imageManager.js';
import './utils/svgManager.js';
import './ui/savingIndicator.js';

import { showChangelogModal } from './components/changelog/changelogModal.js';
import { showCommitsModal } from './components/changelog/commitsModal.js';
import { dom, initializeDOMElements } from './dom/domElements.js';
import { fetchCommits, getChangelogHtml } from './services/changelogService.js';
import { initializePwaService } from './services/pwaService.js';
import { setJustSyncedFromQr, importUserData, initializeAppData, isJustSyncedFromQr } from './services/cloudSaveService.js';
import { showAddPlayerModal } from './components/player/playerModalInputs.js';
import { resetPlayerDropdownState } from './components/player/playerDropdownInputs.js';
import { refreshActivePlayerData } from './components/player/playerRefreshController.js';
import { markUserMigrated } from './services/apiService.js';
import { finalizeRouteMount, mountWhenReady } from './core/shellBootstrapper.js';
import { RouteLifecycleScope } from './core/routeLifecycleScope.js';
import { resetRenderState } from './components/home/homeProfileAnimations.js';
import './console.js';

setThemeRenderCallback(renderApp);
registerGlobalErrorBoundaries();

let isMounted = false;
/** @type {RouteLifecycleScope | null} */
let appLifecycleScope = null;
/** @type {Promise<void> | null} */
let activeMountPromise = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let appDataInitTimeout = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let startupModalTimeout = null;
/** @type {number | null} */
let renderFrameId = null;
let pendingRecalculate = false;

/**
 * Mounts the Ore & Equipment Calculator application.
 * @param {Object} [options={}]
 * @param {boolean} [options.force=false]
 * @returns {Promise<void>}
 */
export async function mount(options = {}) {
    if (isMounted && !options.force) return;
    if (activeMountPromise) {
        return activeMountPromise;
    }

    activeMountPromise = (async () => {
        if (typeof window !== 'undefined') {
            window.__SET_BOOT_STAGE__?.('module-loaded');
        }
        isMounted = true;
        appLifecycleScope?.dispose();
        const lifecycleScope = new RouteLifecycleScope();
        appLifecycleScope = lifecycleScope;

        const urlParams = new URLSearchParams(window.location.search);
        let userIdFromUrl = urlParams.get('userId');
        let tagFromUrl = urlParams.get('tag');
        let pendingQrUserId = null;

        if (userIdFromUrl && isValidUUID(userIdFromUrl)) {
            const playerTagsStr = getStorageItem('clashCalc_playerTags', 'oreCalc_playerTags');
            const legacyStateStr = localStorage.getItem('oreCalculatorState') || localStorage.getItem('OreCalculatorState');
            const currentUserId = getStorageItem('clashCalc_userId', 'oreCalc_userId');

            let hasRealLocalData = false;
            if (playerTagsStr) {
                const tags = safeJsonParse(playerTagsStr, []);
                if (Array.isArray(tags) && tags.length > 0 && tags.some(t => t && t !== 'DEFAULT0')) {
                    hasRealLocalData = true;
                }
            } else if (legacyStateStr) {
                const legacy = safeJsonParse(legacyStateStr, null);
                if (legacy && legacy.savedPlayerTags && legacy.savedPlayerTags.length > 0 && legacy.savedPlayerTags[0] !== 'DEFAULT0') {
                    hasRealLocalData = true;
                }
            }

            const isDifferentUser = currentUserId && currentUserId !== userIdFromUrl;
            const targetSearch = (tagFromUrl && tagFromUrl !== 'DEFAULT0')
                ? `?tag=${encodeURIComponent(tagFromUrl)}`
                : '';

            if (hasRealLocalData && isDifferentUser) {
                pendingQrUserId = userIdFromUrl;
                window.history.replaceState({}, document.title, window.location.pathname + targetSearch);
            } else {
                const targetUserIdKey = isClashCalcHost() ? 'clashCalc_userId' : 'oreCalc_userId';
                localStorage.setItem(targetUserIdKey, userIdFromUrl);
                if (!isClashCalcHost()) {
                    localStorage.setItem('oreCalc_userId', userIdFromUrl);
                }
                if (isClashCalcHost()) {
                    markUserMigrated(userIdFromUrl).catch(() => {});
                }
                setJustSyncedFromQr(true);
                window.history.replaceState({}, document.title, window.location.pathname + targetSearch);
            }
        }

        const checkMigrationLock = () => {
            const legacyStateStr = localStorage.getItem('oreCalculatorState') || localStorage.getItem('OreCalculatorState');
            const appSettingsStr = getStorageItem('clashCalc_appSettings', 'oreCalc_appSettings');

            // If monolithic legacy state does not exist, no monolithic migration is needed.
            if (!legacyStateStr) {
                if (appSettingsStr) {
                    const settings = safeJsonParse(appSettingsStr, {}) || {};
                    if (!settings.appVersion || compareVersions(settings.appVersion, '2.0.0') < 0) {
                        settings.appVersion = window.__ENV__?.APP_VERSION || '3.2.0';
                        const targetKey = isClashCalcHost() ? 'clashCalc_appSettings' : 'oreCalc_appSettings';
                        try {
                            localStorage.setItem(targetKey, JSON.stringify(settings));
                        } catch {}
                    }
                }
                return false;
            }

            console.log('Legacy monolithic state detected: resetting to baseline 3.2.0...');
            let legacyState = safeJsonParse(legacyStateStr, null);
            try {
                let extractedTags = [];
                if (legacyState?.savedPlayerTags && Array.isArray(legacyState.savedPlayerTags)) {
                    extractedTags = legacyState.savedPlayerTags.map(normalizePlayerTag).filter(t => t && t !== 'DEFAULT0');
                } else if (legacyState?.lastPlayerTag) {
                    const clean = normalizePlayerTag(legacyState.lastPlayerTag);
                    if (clean && clean !== 'DEFAULT0') extractedTags.push(clean);
                }
                const safeTags = extractedTags.length > 0 ? extractedTags : ['DEFAULT0'];
                const targetTagsKey = isClashCalcHost() ? 'clashCalc_playerTags' : 'oreCalc_playerTags';
                localStorage.setItem(targetTagsKey, JSON.stringify(safeTags));

                const fallbackSettingsStr = getStorageItem('clashCalc_appSettings', 'oreCalc_appSettings');
                const cleanAppSettings = (fallbackSettingsStr ? safeJsonParse(fallbackSettingsStr, {}) : {}) || {};
                cleanAppSettings.appVersion = '3.2.0';
                const targetSettingsKey = isClashCalcHost() ? 'clashCalc_appSettings' : 'oreCalc_appSettings';
                localStorage.setItem(targetSettingsKey, JSON.stringify(cleanAppSettings));
                if (isClashCalcHost()) {
                    localStorage.removeItem('oreCalc_appSettings');
                }
                localStorage.removeItem('oreCalculatorState');
                localStorage.removeItem('OreCalculatorState');
                console.log('Reset to 3.2.0 completed successfully. Reloading page...');
                window.location.reload();
            } catch (err) {
                console.error('CRITICAL ERROR DURING LEGACY STATE RESET:', err);
                localStorage.removeItem('oreCalculatorState');
                localStorage.removeItem('OreCalculatorState');
                window.location.reload();
            }
            return true;
        };

        if (checkMigrationLock()) {
            return;
        }

        let savedState = null;
        try {
            savedState = loadState();
        } catch (e) {
            console.error('Failed to load partitioned state:', e);
            savedState = null;
        }
        const originalVersion = savedState?.appVersion || '1.0.0';

        initializeState(savedState);
        if (savedState && state.appVersion !== originalVersion) {
            logger.log(`Upgraded localStorage state version from ${originalVersion} to ${state.appVersion}`);
            saveState(state, true);
            if (startupModalTimeout) {
                clearTimeout(startupModalTimeout);
                startupModalTimeout = null;
            }
            if (compareVersions(originalVersion, state.appVersion) < 0) {
                startupModalTimeout = setTimeout(async () => {
                    startupModalTimeout = null;
                    if (!isMounted) return;
                    const currentLang = state.uiSettings?.language || 'en';
                    await loadTranslations('en');
                    if (currentLang !== 'en') {
                        await loadTranslations(currentLang);
                    }
                    if (!isMounted) return;
                    const content = getChangelogHtml();
                    if (isInterruptionRestricted()) {
                        window.pendingChangelogContent = content;
                    } else {
                        showChangelogModal(content);
                    }
                }, 1200);
            } else {
                startupModalTimeout = setTimeout(async () => {
                    startupModalTimeout = null;
                    if (!isMounted) return;
                    const commits = await fetchCommits();
                    if (!isMounted || !Array.isArray(commits) || commits.length === 0) return;
                    const currentLang = state.uiSettings?.language || 'en';
                    await loadTranslations('en');
                    if (currentLang !== 'en') {
                        await loadTranslations(currentLang);
                    }
                    if (!isMounted) return;
                    if (isInterruptionRestricted()) {
                        window.pendingCommits = commits;
                    } else {
                        showCommitsModal(commits);
                    }
                }, 1200);
            }
        }

        const pathName = window.location.pathname;
        if (!isValidRoute(pathName)) {
            try {
                const res = await fetch('/404.html');
                if (res.ok) {
                    const html = await res.text();
                    document.open();
                    document.write(html);
                    document.close();
                    return;
                }
            } catch (_) {}
            const currentLang = getLanguageFromPath() || 'en';
            window.location.href = currentLang === 'en' ? '/404' : `/${currentLang}/404`;
            return;
        }

        if (window.location.hash) {
            const rawHash = window.location.hash.substring(1);
            const isDeepLink = rawHash.startsWith('equip-') || rawHash.startsWith('hero-');
            const initialTab = isDeepLink ? 'equipment-tab' : `${rawHash}-tab`;
            const validTabs = ['home-tab', 'planner-tab', 'equipment-tab', 'income-tab'];
            if (validTabs.includes(initialTab)) {
                state.activeTab = initialTab;
            } else {
                history.replaceState(null, '', `${window.location.pathname}${window.location.search || ''}`);
                state.activeTab = 'home-tab';
            }
        }

        if (!state.uiSettings) state.uiSettings = {};
        const pathLang = getLanguageFromPath();
        const initialLang = detectLanguage();
        state.uiSettings.language = initialLang;
        if (pathLang) {
            persistAppSettings({ language: pathLang });
        }
        syncLanguageUrl(initialLang, true);
        if (typeof window !== 'undefined') {
            window.__SET_BOOT_STAGE__?.('i18n-loading');
        }
        try {
            await loadTranslations(initialLang);
            if (!isMounted || !lifecycleScope.active) return;
        } catch (err) {
            logger.warn('Preloading translations failed:', err);
        }
        if (typeof window !== 'undefined') {
            window.__SET_BOOT_STAGE__?.('i18n-loaded');
        }

        const hasUrlTagParam = urlParams.has('tag') || urlParams.has('p') || urlParams.has('player');
        const urlTag = getPlayerTagFromUrl();
        if (urlTag) {
            if (!state.allPlayersData[urlTag] || !state.allPlayersData[urlTag].heroes) {
                const cached = loadPlayerData(urlTag);
                if (cached && cached.heroes) {
                    state.allPlayersData[urlTag] = cached;
                }
            }

            if (state.allPlayersData[urlTag]?.heroes) {
                switchActivePlayer(urlTag, { skipSave: true, silent: true });
                setActivePlayerTag(urlTag);
                syncPlayerTagToUrl(urlTag);
            } else {
                const result = await loadAndProcessPlayerData(urlTag);
                if (!isMounted || !lifecycleScope.active) return;
                if (result?.success) {
                    syncPlayerTagToUrl(result.cleanTag || urlTag);
                } else {
                    showApiErrorToast(result || 'apiErrors.notFound');
                    if (state.savedPlayerTags?.[0] && state.savedPlayerTags[0] !== 'DEFAULT0') {
                        syncPlayerTagToUrl(state.savedPlayerTags[0]);
                    } else {
                        syncPlayerTagToUrl(null);
                    }
                }
            }
        } else if (hasUrlTagParam) {
            showToast(translate('apiErrors.invalidTag'), 'error');
        } else if (state.savedPlayerTags?.[0] && state.savedPlayerTags[0] !== 'DEFAULT0') {
            syncPlayerTagToUrl(state.savedPlayerTags[0]);
        }

        const hasRealTags = Boolean(state.savedPlayerTags?.some(t => t && normalizePlayerTag(t) !== 'DEFAULT0'));
        if (typeof document !== 'undefined' && document?.documentElement?.classList) {
            if (hasRealTags) {
                document.documentElement.classList.add('has-player');
            } else {
                document.documentElement.classList.remove('has-player');
            }
        }

        registerStateUpdateCallback(async (state, silent, options = {}) => {
            if (!isMounted || !lifecycleScope.active) return;
            if (state.planner?.calendar && !state.planner.calendar.isHydrated) {
                const { month: MIN_MONTH, year: MIN_YEAR } = getMinDate();
                const { month: MAX_MONTH, year: MAX_YEAR } = getMaxDate();
                autoPlaceIncomeChipsForRange(MIN_MONTH, MIN_YEAR, MAX_MONTH, MAX_YEAR, true);
                state.planner.calendar.isHydrated = true;
            }
            if (!silent) {
                if (!options.skipRecalculate) {
                    pendingRecalculate = true;
                }
                const doRender = () => {
                    if (!isMounted || !lifecycleScope.active) return;
                    const activeEl = /** @type {HTMLInputElement|HTMLTextAreaElement|null} */ (document.activeElement);
                    const activeId = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') ? activeEl.id : null;
                    let selStart = null;
                    let selEnd = null;
                    // Protect against DOMException: InvalidStateError on input types that do not support selection
                    if (activeId && activeEl && !['number', 'range', 'checkbox', 'radio', 'button', 'submit'].includes(activeEl.type)) {
                        try {
                            selStart = activeEl.selectionStart;
                            selEnd = activeEl.selectionEnd;
                        } catch (_) {}
                    }

                    const shouldRecalculate = pendingRecalculate;
                    pendingRecalculate = false;
                    if (shouldRecalculate) {
                        recalculateAll(state);
                    }
                    renderApp(state);

                    if (activeId && document.activeElement?.id !== activeId) {
                        const restoredEl = /** @type {HTMLInputElement|HTMLTextAreaElement|null} */ (document.getElementById(activeId));
                        if (restoredEl) {
                            restoredEl.focus();
                            if (selStart !== null && selEnd !== null && typeof restoredEl.setSelectionRange === 'function') {
                                try {
                                    restoredEl.setSelectionRange(selStart, selEnd);
                                } catch (_) {}
                            }
                        }
                    }
                };

                if (window.__FORCE_SYNC_RENDER__) {
                    if (renderFrameId) {
                        cancelAnimationFrame(renderFrameId);
                        renderFrameId = null;
                    }
                    doRender();
                } else {
                    if (renderFrameId) {
                        cancelAnimationFrame(renderFrameId);
                    }
                    renderFrameId = requestAnimationFrame(() => {
                        doRender();
                        renderFrameId = null;
                    });
                }
            }
        });

        lifecycleScope.listen(document, 'app:theme-change', (e) => {
            const customEvent = /** @type {CustomEvent} */ (e);
            applyTheme(customEvent.detail.theme, customEvent.detail.origin);
        });

        lifecycleScope.listen(document, 'app:translate', () => {
            updateUIWithTranslations();
            renderApp(state);
        });

        lifecycleScope.listen(document, 'tour:close', () => {
            triggerPendingModals();
        });

        lifecycleScope.listen(document, 'app:accountSynced', async () => {
            if (!isMounted) return;
            recalculateAll(state);
            renderApp(state);

            const hasRealTags = Boolean(state.savedPlayerTags?.some(t => t && normalizePlayerTag(t) !== 'DEFAULT0'));
            if (!hasRealTags) {
                showAddPlayerModal();
            }
        });

        initializeDOMElements();
        initMainAppCrossTabSync();
        initCrossTabAuthSync();

        const preloader = dom.preloader;
        const isPreloaderEnabled = false; // Preloader disabled in place; set to true to re-enable

        if (isPreloaderEnabled && preloader) {
            let effectivePreloaderAccent = preloader.getAttribute('data-accent');
            if (!effectivePreloaderAccent) {
                effectivePreloaderAccent = state.uiSettings.accentColor || 'blue';
                if (effectivePreloaderAccent === 'random') {
                    if (!window.sessionRandomAccent) {
                        window.sessionRandomAccent = availableAccents[Math.floor(Math.random() * availableAccents.length)];
                    }
                    effectivePreloaderAccent = window.sessionRandomAccent;
                }
                preloader.dataset.accent = effectivePreloaderAccent;
            }

            const theme = state.uiSettings?.theme || preloader.getAttribute('data-theme') || 'dark';
            const themePalette = THEME_PALETTE[effectivePreloaderAccent] || THEME_PALETTE.blue;
            const targetColors = theme === 'light' ? themePalette.light : themePalette.dark;

            setTimeout(() => {
                animatePreloaderBackground(targetColors.bgApp, 1100);
            }, 650);
        }

        if (isPreloaderEnabled) {
            lifecycleScope.setTimeout(async () => {
                if (!isMounted || !lifecycleScope.active) return;
                await bootstrapUIComponents(initialLang, lifecycleScope);
            }, 1900);
        } else {
            await bootstrapUIComponents(initialLang, lifecycleScope);
            if (!isMounted || !lifecycleScope.active) return;
        }

        handlePreloaderTeardown(isPreloaderEnabled ? preloader : null, lifecycleScope);
        initializePwaService();

        const applyCloudSyncedState = async (syncedState) => {
            if (!syncedState || !isMounted || !lifecycleScope.active) return;
            const originalVersion = syncedState.appVersion || '1.0.0';
            const activeLanguage = getLanguageFromPath() || state.uiSettings?.language || 'en';
            const currentUrlTag = getPlayerTagFromUrl();
            initializeState(syncedState);
            state.uiSettings.language = activeLanguage;
            if (activeLanguage !== 'en') {
                await loadTranslations(activeLanguage);
                if (!isMounted || !lifecycleScope.active) return;
            }
            if (currentUrlTag && state.allPlayersData?.[currentUrlTag]?.heroes) {
                switchActivePlayer(currentUrlTag, { skipSave: true, silent: true });
                setActivePlayerTag(currentUrlTag);
                syncPlayerTagToUrl(currentUrlTag);
            } else if (state.savedPlayerTags?.[0] && state.savedPlayerTags[0] !== 'DEFAULT0') {
                syncPlayerTagToUrl(state.savedPlayerTags[0]);
            }
            if (state.planner?.calendar) {
                const { month: MIN_MONTH, year: MIN_YEAR } = getMinDate();
                const { month: MAX_MONTH, year: MAX_YEAR } = getMaxDate();
                autoPlaceIncomeChipsForRange(MIN_MONTH, MIN_YEAR, MAX_MONTH, MAX_YEAR, true);
                state.planner.calendar.isHydrated = true;
            }
            if (state.appVersion !== originalVersion) {
                logger.log(`Upgraded synced state version from ${originalVersion} to ${state.appVersion}`);
            }
            saveState(state, true);
            cleanupOrphanedPlayerPartitions(state);
            applyThemeSettings(state.uiSettings?.theme || 'dark', state.uiSettings?.accentColor || 'blue');
            initAppFooter({ version: state.appVersion });
            recalculateAll(state);
            renderApp(state);
        };

        let lastVisibilityCloudCheck = 0;
        let isCloudSyncInFlight = false;
        const checkCloudSyncOnFocus = (delayMs = 0) => {
            const runCheck = async () => {
                if (!isMounted || !lifecycleScope.active || isCloudSyncInFlight || document.visibilityState === 'hidden' || hasPendingCloudSave()) return;
                const now = Date.now();
                if (now - lastVisibilityCloudCheck < 3000) return;
                lastVisibilityCloudCheck = now;
                isCloudSyncInFlight = true;
                try {
                    const syncedState = await initializeAppData();
                    if (isMounted && lifecycleScope.active && syncedState && !hasPendingCloudSave()) {
                        await applyCloudSyncedState(syncedState);
                    }
                } catch (_) {
                } finally {
                    isCloudSyncInFlight = false;
                }
            };
            if (delayMs > 0) {
                lifecycleScope.setTimeout(runCheck, delayMs);
            } else {
                void runCheck();
            }
        };

        lifecycleScope.listen(document, 'visibilitychange', () => {
            if (document.visibilityState !== 'hidden') {
                checkCloudSyncOnFocus(0);
            }
        });
        lifecycleScope.listen(window, 'focus', () => {
            checkCloudSyncOnFocus(300);
        });

        if (appDataInitTimeout) {
            clearTimeout(appDataInitTimeout);
            appDataInitTimeout = null;
        }
        appDataInitTimeout = setTimeout(async () => {
            if (!isMounted || !lifecycleScope.active || isCloudSyncInFlight) {
                appDataInitTimeout = null;
                return;
            }
            isCloudSyncInFlight = true;
            try {
                if (pendingQrUserId) {
                    await importUserData(pendingQrUserId);
                    return;
                }

                const syncedState = await initializeAppData();
                if (!isMounted || !lifecycleScope.active) return;
                if (syncedState) {
                    await applyCloudSyncedState(syncedState);
                }
                if (isJustSyncedFromQr()) {
                    setJustSyncedFromQr(false);
                }

                const activeTag = state.savedPlayerTags?.[0];
                if (isMounted && lifecycleScope.active && activeTag && activeTag !== 'DEFAULT0' && isPlayerRefreshStale(activeTag)) {
                    void refreshActivePlayerData({ background: true });
                }
            } catch (error) {
                if (window.handleChunkError && window.handleChunkError(error)) return;
                console.error('Error initializing app data:', error);
                if (isJustSyncedFromQr()) {
                    setJustSyncedFromQr(false);
                }
            } finally {
                isCloudSyncInFlight = false;
                appDataInitTimeout = null;
            }
        }, isPreloaderEnabled ? 2000 : 0);

        initializeGlobalInterceptors();
        finalizeRouteMount('ore-calculator', { mount, destroy, isStandalone: false });
    })();

    try {
        await activeMountPromise;
    } finally {
        activeMountPromise = null;
    }
}

/**
 * Destroys and cleans up active Ore Calculator controllers.
 */
export function destroy() {
    if (!isMounted) return;
    isMounted = false;
    activeMountPromise = null;
    appLifecycleScope?.dispose();
    appLifecycleScope = null;
    if (appDataInitTimeout) {
        clearTimeout(appDataInitTimeout);
        appDataInitTimeout = null;
    }
    if (startupModalTimeout) {
        clearTimeout(startupModalTimeout);
        startupModalTimeout = null;
    }
    if (renderFrameId) {
        cancelAnimationFrame(renderFrameId);
        renderFrameId = null;
    }
    pendingRecalculate = false;
    registerStateUpdateCallback(null);
    resetRenderState();
    resetPlayerDropdownState();
}

mountWhenReady(mount);
