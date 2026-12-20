import { loadTranslations, translate } from '../i18n/translator.js';
import { updateUIWithTranslations } from '../i18n/uiTranslator.js';

import { registerGlobalErrorBoundaries, initializeGlobalInterceptors } from './appEventInterceptors.js';
import { initAppShellNavigator, isNavigatorTransitioning, registerAppRoute } from './appShellNavigator.js';
import { detectLanguage, getLanguageFromPath, syncLanguageUrl } from './languageRouter.js';
import { loadState } from './localStorageManager.js';
import { getSavedProfiles } from './playerStorage.js';
import { initializeState, state } from './state.js';
import { handleStateUpdate } from './stateManager.js';
import { consolidateLocalStorageKeys } from './storageMigrations.js';

import { initializeModalHistoryManager } from '../utils/modalHistoryManager.js';
import { initializeViewportHandler } from '../utils/viewportHandler.js';

import { initializeSettingsAccount } from '../components/appSettings/settingsAccountInputs.js';
import { initializeAuthModal } from '../components/auth/authModalInputs.js';
import { initializeChangelogModal, scheduleStartupReleaseModal } from '../components/changelog/changelogModal.js';
import { initializeCommitsModal } from '../components/changelog/commitsModal.js';
import { initAppFooter } from '../components/common/appFooter.js';
import { initAppHeader } from '../components/common/appHeader.js';
import { getAppSettings, initAppSettings, persistAppSettings } from '../components/common/appSettingsManager.js';
import { setupNavigatorUiHooks } from '../components/common/appShellNavigatorHooks.js';
import { initExternalLinkCatcher } from '../components/common/externalLinkCatcher.js';
import { initBanNoticeListener } from '../ui/banNoticeController.js';
import { initNavigationDrawer } from '../components/common/navigationDrawer.js';
import { initializePlayerModal } from '../components/player/playerModal.js';
import { initShortcutsModalListener } from '../components/shortcuts/shortcutsModal.js';
import { initSpotright } from '../components/spotright/spotrightController.js';
import { initializePwaService } from '../services/pwaService.js';
import { initScreenWakeLock } from '../services/appManagementService.js';

/**
 * Bootstraps global error boundaries, storage key migrations, language routing,
 * state/uiSettings hydration, and initial i18n dictionary loading.
 * @param {Object} [options={}]
 * @param {boolean} [options.hydrateState=false] - Whether to load and initialize full partitioned state.
 * @param {Promise<any> | null} [options.preloadPromise=null] - Optional promise to await in parallel with translations.
 * @returns {Promise<{ targetLang: string, appSettings: ReturnType<typeof getAppSettings> }>}
 */
export async function bootstrapShellLanguageAndStorage(options = {}) {
    if (typeof window !== 'undefined') {
        window.__SET_BOOT_STAGE__?.('module-loaded');
    }
    registerGlobalErrorBoundaries();
    initializeGlobalInterceptors();
    if (!options.hydrateState) {
        consolidateLocalStorageKeys();
    }

    if (typeof navigator !== 'undefined' && typeof navigator.storage?.persisted === 'function' && typeof navigator.storage?.persist === 'function') {
        navigator.storage.persisted().then(persisted => {
            if (!persisted) {
                navigator.storage.persist().catch(() => {});
            }
        }).catch(() => {});
    }

    initScreenWakeLock().catch(() => {});

    const pathLang = getLanguageFromPath();
    const appSettings = getAppSettings();
    const targetLang = detectLanguage();

    if (options.hydrateState) {
        let savedState = null;
        try {
            savedState = loadState();
        } catch (err) {
            console.error('Failed to load saved state:', err);
        }
        const savedProfiles = getSavedProfiles();
        const savedTags = Array.isArray(savedProfiles) && savedProfiles.length > 0
            ? savedProfiles.map(p => p.cleanTag)
            : (savedState?.savedPlayerTags || []);

        initializeState({
            ...savedState,
            savedPlayerTags: savedTags,
            uiSettings: {
                ...(savedState?.uiSettings || {}),
                language: targetLang,
                theme: appSettings.theme,
                accentColor: appSettings.accentColor
            }
        });
    } else {
        handleStateUpdate(() => {
            state.uiSettings = {
                ...(state.uiSettings || {}),
                language: targetLang,
                theme: appSettings.theme,
                accentColor: appSettings.accentColor
            };
        }, true, { skipSave: true });
    }

    if (pathLang) {
        persistAppSettings({ language: pathLang });
    } else if (targetLang !== 'en') {
        syncLanguageUrl(targetLang, true);
    }

    if (typeof window !== 'undefined') {
        window.__SET_BOOT_STAGE__?.('i18n-loading');
    }
    if (options.preloadPromise) {
        await Promise.all([loadTranslations(targetLang), options.preloadPromise]);
    } else {
        await loadTranslations(targetLang);
    }
    if (typeof window !== 'undefined') {
        window.__SET_BOOT_STAGE__?.('i18n-loaded');
    }
    updateUIWithTranslations(true);

    return { targetLang, appSettings };
}

let hasAttachedPwaInstallGuideListener = false;

function initPwaUiListeners() {
    if (typeof document === 'undefined' || hasAttachedPwaInstallGuideListener) return;
    hasAttachedPwaInstallGuideListener = true;

    document.addEventListener('app:pwa-install-guide', async (e) => {
        const platform = /** @type {CustomEvent} */ (e).detail?.platform;
        const msgKey = platform === 'mac-safari' ? 'auth.installPromptMacSafari' : 'auth.installPromptIos';
        const { showAlert } = await import('../ui/noticeModal.js');
        await showAlert(translate(msgKey), 'actions.installApp');
    });
}

/**
 * Initializes shared shell chrome, header, footer, and global modals across standalone routes.
 * @param {Object} [options={}]
 * @param {import('../components/common/appHeader.js').AppHeaderOptions | null} [options.headerOptions=null]
 * @param {Object} [options.accountOptions]
 * @param {boolean} [options.includePlayerModal=false]
 * @param {Object} [options.footerOptions]
 */
export function initSharedShellChrome(options = {}) {
    if (options.headerOptions) {
        initAppHeader(options.headerOptions);
    }

    initAppSettings();
    initPwaUiListeners();
    initBanNoticeListener();
    initializeViewportHandler();
    initializePwaService();
    initializeModalHistoryManager();
    initializeCommitsModal();
    initializeChangelogModal();
    initSpotright();
    initShortcutsModalListener();
    initializeAuthModal();
    initializeSettingsAccount(options.accountOptions);
    if (options.includePlayerModal) {
        initializePlayerModal();
    }
    initExternalLinkCatcher();
    initAppFooter(options.footerOptions);
}

/**
 * Binds the standalone mobile navigation drawer to the header hamburger trigger.
 * @param {() => void} [onBeforeInit] - Optional callback to render initial drawer content before binding.
 * @returns {ReturnType<typeof initNavigationDrawer> | null}
 */
export function bindStandaloneNavigationDrawer(onBeforeInit) {
    const drawerEl = document.getElementById('navigation-drawer');
    const overlayEl = document.querySelector('.navigation-drawer__overlay');
    const buttonEl = document.getElementById('hamburger-btn') || document.getElementById('hamburger-button') || document.querySelector('.app-header__hamburger, .hamburger');
    const closeEl = drawerEl?.querySelector('.navigation-drawer__close') || null;

    if (!drawerEl || !buttonEl) return null;

    onBeforeInit?.();

    const instance = initNavigationDrawer({
        drawerEl,
        overlayEl,
        buttonEl,
        closeEl,
        onItemClick: () => {
            if (!drawerEl?.dataset?.hasDelegatedClicks) {
                instance?.close();
            }
        }
    });
    return instance;
}

/**
 * Wires navigator UI hooks, registers the route controller, and announces startup completion.
 * @param {import('./appShellNavigator.js').AppRouteId} routeKey
 * @param {{ mount: (options?: Object) => Promise<void>, destroy: () => void, isStandalone?: boolean }} config
 */
export function finalizeRouteMount(routeKey, { mount, destroy, isStandalone = true }) {
    setupNavigatorUiHooks();
    initAppShellNavigator();
    registerAppRoute(routeKey, { mount, destroy });

    if (isStandalone && typeof window !== 'undefined') {
        if (typeof window.__APP_LOADED__ === 'function') {
            window.__APP_LOADED__();
        }
        window.isAppStartingUp = false;
        scheduleStartupReleaseModal({ delayMs: 600 });
    }
}

/**
 * Automatically invokes a route's mount function once the DOM is ready.
 * @param {() => Promise<void>} mountFn
 */
export function mountWhenReady(mountFn) {
    if (typeof document === 'undefined') return;
    if (isNavigatorTransitioning()) return;
    const run = () => {
        if (isNavigatorTransitioning()) return;
        mountFn().catch((err) => {
            console.error('Error bootstrapping route:', err);
            if (typeof window !== 'undefined' && !window.__APP_LOADED_STATUS__) {
                window.__REPORT_INIT_FAILURE__?.(err, 'Route bootstrap failed');
            }
        });
    };
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', run);
    } else {
        run();
    }
}
