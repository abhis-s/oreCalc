import { currencyData } from '../data/pricingData.js';
import { loadTranslations } from '../i18n/translator.js';
import { updateUIWithTranslations } from '../i18n/uiTranslator.js';

import { hydrateTabDOMElements, hydrateTemplate } from '../dom/domElements.js';
import { triggerPendingModals } from './appEventInterceptors.js';
import { recalculateAll } from './calculator.js';
import { renderApp } from './renderer.js';
import { state } from './state.js';
import { loadStoredAppSettings, persistStoredAppSettings } from './localStorageManager.js';
import { applyThemeSettings } from './themeManager.js';

import { autoPlaceIncomeChipsForRange } from '../utils/autoPlaceChips.js';
import { checkAndGenerateRecurringChips } from '../utils/chipManager.js';
import { getMaxDate, getMinDate, setDefaultDateLocale } from '../utils/dateUtils.js';
import { validateAllInputs, validateAllSelects } from '../utils/inputValidator.js';
import { logger } from '../utils/logger.js';
import { initializeModalHistoryManager } from '../utils/modalHistoryManager.js';
import { requestResponsiveTextUpdate } from '../utils/responsiveTextHandler.js';
import { initializeViewportHandler } from '../utils/viewportHandler.js';

import { initializeAppSettings, initializeEquipmentSettingControls } from '../components/appSettings/appSettingsInputs.js';
import { populateDropdowns } from '../components/appSettings/appSettingsDisplay.js';
import { initializeSettingsPricing } from '../components/appSettings/settingsPricingInputs.js';
import { renderState, triggerFillAnimation } from '../components/home/homeProfileAnimations.js';
import { initializeChangelogModal } from '../components/changelog/changelogModal.js';
import { initializeCommitsModal } from '../components/changelog/commitsModal.js';
import { initializeHeroCards } from '../components/equipment/heroCard.js';
import { initializeStorageInputs } from '../components/equipment/storageInputs.js';
import { initializeFab } from '../components/fab/fab.js';
import { initializeClanWarInputs } from '../components/income/clanWarInputs.js';
import { initializeCraftPassInputs } from '../components/income/craftPassInputs.js';
import { initializeCwlInputs } from '../components/income/cwlInputs.js';
import { initializeEventPassInputs } from '../components/income/eventPassInputs.js';
import { initializeEventTrader } from '../components/income/eventTraderInputs.js';
import { initializeGemTrader } from '../components/income/gemTraderInputs.js';
import { initializeIncomeCardHandler } from '../components/income/incomeCardHandler.js';
import { initializeProspector } from '../components/income/prospectorInputs.js';
import { initializeRaidMedalTrader } from '../components/income/raidMedalTraderInputs.js';
import { initializeShopOffers } from '../components/income/shopOffersInputs.js';
import { initializeStarBonusSelector } from '../components/income/starBonusInputs.js';
import { initializeSupercellEventsInputs } from '../components/income/supercellEventsInputs.js';
import { initAppFooter } from '../components/common/appFooter.js';
import { initializeHeader } from '../components/layout/header.js';
import { initializeNavGlideController } from '../components/layout/navGlideController.js';
import { initializeNavigation } from '../components/layout/navigation.js';
import { initializePullToRefresh } from '../components/layout/pullToRefresh.js';
import { renderTabs } from '../components/layout/tabDisplay.js';
import { initializeTabs, registerTabHydrator } from '../components/layout/tabs.js';
import { initializePlanner } from '../components/planner/planner.js';
import { initializePriorityListModal } from '../components/planner/priorityListModal.js';
import { initializePlayerDropdown } from '../components/player/playerDropdown.js';
import { initializePlayerModal } from '../components/player/playerModal.js';
import { initAutoRefreshTriggers } from '../components/player/playerRefreshController.js';
import { initSpotright } from '../components/spotright/spotrightController.js';
import { initShortcutsModalListener } from '../components/shortcuts/shortcutsModal.js';
import { initClipboardInputs } from '../components/common/clipboardInputController.js';
import { handleSpotrightDeepLink } from '../components/spotright/spotrightNavigator.js';
import { initializeGlobalHaptics } from '../services/hapticService.js';
import { initializeCloudSaveButtons, registerCloudSaveDialogHandler } from '../services/cloudSaveService.js';
import { showAlert, showConfirm } from '../ui/noticeModal.js';
import { initBanNoticeListener } from '../ui/banNoticeController.js';
import { applyCardLayout, initCardLayoutManager, destroyCardLayoutManager, refreshLayout, repackCards } from '../ui/cardLayoutManager.js';

/**
 * Hydrates a deferred tab template and initializes its DOM caches, translations, controllers, and layout once.
 * @param {string} tabId
 * @param {import('./routeLifecycleScope.js').RouteLifecycleScope | null} [lifecycleScope=null]
 * @param {{ renderImmediately?: boolean }} [options={}]
 * @returns {boolean} True when the tab template was hydrated during this call.
 */
function ensureTabMounted(tabId, lifecycleScope = null, { renderImmediately = false } = {}) {
    if (!['equipment-tab', 'income-tab', 'planner-tab'].includes(tabId) || typeof document === 'undefined') {
        return false;
    }

    const tabEl = document.getElementById(tabId);
    if (!hydrateTemplate(tabEl, `${tabId}-template`) || !tabEl) {
        return false;
    }

    hydrateTabDOMElements(tabId);
    updateUIWithTranslations(true, { dispatchLanguageChanged: false, root: tabEl });

    if (tabId === 'equipment-tab') {
        initializeEquipmentSettingControls();
        initializeStorageInputs();
        initializeHeroCards(state.heroes, state.uiSettings, state.planner, lifecycleScope);
        refreshLayout('equipment-right');
    } else if (tabId === 'income-tab') {
        populateDropdowns();
        initializeSettingsPricing();
        initializeStarBonusSelector();
        initializeClanWarInputs();
        initializeCwlInputs();
        initializeEventPassInputs();
        initializeCraftPassInputs();
        initializeRaidMedalTrader();
        initializeGemTrader();
        initializeEventTrader();
        initializeShopOffers(lifecycleScope);
        initializeSupercellEventsInputs();
        initializeProspector();
        refreshLayout('income');
    } else if (tabId === 'planner-tab') {
        initializePlanner();
        initializePriorityListModal();
    }

    if (renderImmediately) {
        renderApp(state);
        repackCards(false);
    }
    validateAllInputs(tabEl.querySelectorAll('input.updatable'));
    validateAllSelects(tabEl.querySelectorAll('select.updatable'));
    return true;
}

/**
 * Detects currency from browser navigator languages if not explicitly configured.
 */
function autoDetectCurrency() {
    if (state.uiSettings.currency && state.uiSettings.currency.code) return;

    const userLangs = navigator.languages || [navigator.language];
    let detectedCurrency = 'USD';
    const enabledCurrencies = ['USD', 'EUR', 'GBP', 'INR', 'CAD', 'AUD', 'JPY', 'CHF', 'NZD', 'TRY', 'CNY'];

    for (const l of userLangs) {
        if (l.startsWith('de') || l.startsWith('fr') || l.startsWith('it') || l.startsWith('es') || l.startsWith('nl')) {
            detectedCurrency = 'EUR';
            break;
        }
        if (l.startsWith('tr')) {
            detectedCurrency = 'TRY';
            break;
        }
        if (l.startsWith('zh')) {
            detectedCurrency = 'CNY';
            break;
        }
    }

    if (!enabledCurrencies.includes(detectedCurrency)) {
        detectedCurrency = 'USD';
    }

    if (currencyData[detectedCurrency]) {
        state.uiSettings.currency = {
            code: detectedCurrency
        };
    }
}

/**
 * Initializes all UI components, binds events, and executes initial domain calculations.
 * @param {string} initialLang
 * @param {import('./routeLifecycleScope.js').RouteLifecycleScope | null} [lifecycleScope=null]
 */
export async function bootstrapUIComponents(initialLang, lifecycleScope = null) {
    try {
        await loadTranslations(initialLang);
    } catch (e) {
        console.error('Failed loading initial translations:', e);
    }
    if (typeof window !== 'undefined') {
        window.__SET_BOOT_STAGE__?.('ui-bootstrapping');
    }
    state.uiSettings.language = initialLang;
    setDefaultDateLocale(initialLang);

    autoDetectCurrency();

    applyThemeSettings(state.uiSettings.theme || 'dark', state.uiSettings.accentColor || 'blue');
    updateUIWithTranslations(true);
    requestResponsiveTextUpdate();

    if (state.planner?.calendar) {
        try {
            const { month: MIN_MONTH, year: MIN_YEAR } = getMinDate();
            const { month: MAX_MONTH, year: MAX_YEAR } = getMaxDate();
            autoPlaceIncomeChipsForRange(MIN_MONTH, MIN_YEAR, MAX_MONTH, MAX_YEAR, true);
            state.planner.calendar.isHydrated = true;
        } catch (err) {
            logger.warn('Failed to auto-place income chips on startup:', err);
        }
    }
    try {
        recalculateAll(state);
    } catch (err) {
        logger.error('Failed to recalculate domain state on startup:', err);
    }
    try {
        checkAndGenerateRecurringChips();
    } catch (err) {
        logger.warn('Failed to check and generate recurring chips on startup:', err);
    }

    initializeHeader();
    initializePullToRefresh(lifecycleScope);
    initializeGlobalHaptics();
    initializeViewportHandler();
    registerTabHydrator((tabId) => ensureTabMounted(tabId, lifecycleScope, { renderImmediately: true }));
    initializeTabs();
    initializeNavGlideController();
    initializeNavigation();
    initializeModalHistoryManager();
    initializePlayerDropdown();
    initializePlayerModal(lifecycleScope);
    initializeFab();
    initializeAppSettings();
    initializeChangelogModal();
    initializeCommitsModal();
    initializeIncomeCardHandler();
    initCardLayoutManager();
    lifecycleScope?.track(destroyCardLayoutManager);
    initSpotright();
    initShortcutsModalListener();
    initClipboardInputs();

    if (typeof window !== 'undefined') {
        if (lifecycleScope) {
            lifecycleScope.listen(window, 'hashchange', handleSpotrightDeepLink);
        } else {
            window.addEventListener('hashchange', handleSpotrightDeepLink);
        }
    }

    let layoutMode = loadStoredAppSettings().cardLayout;
    if (layoutMode === 'quilt') {
        layoutMode = 'compact0';
        persistStoredAppSettings({ cardLayout: 'compact0' });
    }
    applyCardLayout(layoutMode || 'cozy', false, false);

    if (state.activeTab && state.activeTab !== 'home-tab') {
        renderTabs(state.activeTab);
        ensureTabMounted(state.activeTab, lifecycleScope, { renderImmediately: false });
    }

    registerCloudSaveDialogHandler({ showAlert, showConfirm });
    initBanNoticeListener();
    initializeCloudSaveButtons();

    validateAllInputs();
    validateAllSelects();

    renderApp(state);
    if (state.activeTab && state.activeTab !== 'home-tab') {
        repackCards(false);
    }

    handleSpotrightDeepLink();

    initAppFooter({ version: state.appVersion });

    initAutoRefreshTriggers();
}

/**
 * Finalizes startup state, announces loaded status, and triggers guided tour or pending modals.
 */
function finishStartupTeardown() {
    if (typeof window.__APP_LOADED__ === 'function') {
        window.__APP_LOADED__();
    }
    handleSpotrightDeepLink();

    // Tour is temporarily disabled
    window.isTourPending = false;
    window.isTourRunning = false;
    window.isAppStartingUp = false;
    triggerPendingModals();
}

/**
 * Handles preloader dismiss animation and triggers guided tour or pending modals.
 * @param {HTMLElement|null} preloader
 * @param {import('./routeLifecycleScope.js').RouteLifecycleScope | null} [lifecycleScope=null]
 */
export function handlePreloaderTeardown(preloader, lifecycleScope = null) {
    const schedule = (fn, delay) => (lifecycleScope ? lifecycleScope.setTimeout(fn, delay) : setTimeout(fn, delay));
    if (preloader) {
        schedule(() => {
            preloader.classList.add('is-hidden');

            const cardContainer = document.getElementById('orecalc-home-player-card');
            if (cardContainer && renderState.initialProgress) {
                const initialProg = renderState.initialProgress;
                renderState.initialProgress = null;
                triggerFillAnimation(cardContainer, initialProg, () => {
                    renderState.isAnimating = false;
                    renderState.lastProgress = initialProg;
                });
            }

            schedule(() => {
                preloader.style.display = 'none';
                finishStartupTeardown();
            }, 600);

            if (state.activeTab === 'planner-tab') {
                import('../components/planner/calendarDisplay.js').then(module => {
                    if (lifecycleScope && !lifecycleScope.active) return;
                    module.setAnimateNextRender('all', 0.6);
                    renderApp(state);
                });
            }
        }, 2100);
    } else {
        const domPreloader = typeof document !== 'undefined' ? document.getElementById('preloader') : null;
        if (domPreloader) {
            domPreloader.style.display = 'none';
        }
        finishStartupTeardown();
    }
}
