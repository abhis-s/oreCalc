import { translate } from './i18n/translator.js';
import { fetchPlayerData, isMaintenanceFallbackPayload, markUserMigrated } from './services/apiService.js';
import { safeJsonParse } from './utils/jsonUtils.js';
import { showApiErrorToast, showToast } from './ui/toast.js';
import { state } from './core/state.js';
import { MAX_TOWN_HALL, STORAGE_KEY_MAP } from './core/constants.js';
import './utils/imageManager.js';
import './utils/svgManager.js';
import './console.js';
import { initHeroJourneyTooltips, initHeroJourneyTableTooltips } from './components/home/heroJourneyPopovers.js';
import { setupMountainClusterTouchInteractions } from './components/home/heroJourneyInputs.js';
import {
    autoScrollToCompletedNode,
    initHeroJourneyResizeListener,
    resetHeroJourneyScrollPositions,
    setHeroJourneyStateProvider,
    updateFilterRowLayout,
    updateProgressBarContainerLayout
} from './components/home/heroJourneyScrollManager.js';
import {
    hjState,
    computePlayerCumulativeLevel,
    buildStateFromPlayerData,
    getTagFromUrl,
    updateUrlTag,
    syncPlayerToStorage
} from './components/heroJourney/heroJourneyState.js';
import {
    formatDisplayTag,
    getActiveUserIdKey,
    getPlayerStorageKey,
    getStorageItem,
    isClashCalcHost,
    normalizePlayerTag,
    PLAYER_PREFIX
} from './core/storageKeys.js';
import { getSavedProfiles, setActivePlayerTag, savePlayerProfileToStorage } from './core/playerStorage.js';
import {
    bindStandaloneNavigationDrawer,
    bootstrapShellLanguageAndStorage,
    finalizeRouteMount,
    initSharedShellChrome,
    mountWhenReady
} from './core/shellBootstrapper.js';
import { RouteLifecycleScope } from './core/routeLifecycleScope.js';
import { renderHeroJourneyPlayerDropdown } from './components/heroJourney/heroJourneyHeaderDisplay.js';
import { initPlayerDropdown as initHeroJourneyPlayerDropdown } from './components/player/playerDropdownInputs.js';
import { initStandaloneAddPlayerModal as initHeroJourneyAddPlayerModal } from './components/player/standaloneAddPlayerModal.js';
import { renderPlayerSummary, resetHjRenderState } from './components/heroJourney/heroJourneyPlayerDisplay.js';
import { renderTableView, updateTableFilterRowLayout, syncTableTheadHeight } from './components/heroJourney/heroJourneyTableDisplay.js';
import {
    renderTrackView,
    updateProgressBar,
    syncClaimSwitchPill
} from './components/heroJourney/heroJourneyTrackDisplay.js';
import { getMaxCumulativeLevelsByTH, getMaxTownHallLevel } from './domain/income/heroJourneyLevels.js';
import {
    initHeroJourneyControls,
    initCustomScrollbar,
    resetFilters as handleResetFilters,
    syncTypeFiltersUI
} from './components/heroJourney/heroJourneyControlsInputs.js';
import { renderNavigationDrawerContent } from './components/common/navigationDrawerDisplay.js';

const resetFilters = () => handleResetFilters(hjState, renderUI);
let isMounted = false;
/** @type {RouteLifecycleScope | null} */
let hjLifecycleScope = null;
/** @type {Promise<void> | null} */
let activeMountPromise = null;

/**
 * Fetches player data from backend and updates page state.
 * @param {string} tag - Player tag to fetch.
 * @returns {Promise<{ success: boolean, message?: string, data?: any }>}
 */
async function loadPlayer(tag) {
    const cleanTag = normalizePlayerTag(tag);
    if (!cleanTag || cleanTag === 'DEFAULT0') {
        return { success: false, message: 'apiErrors.invalidTag' };
    }

    resetHeroJourneyScrollPositions();

    const canonicalKey = getPlayerStorageKey(cleanTag);
    const legacyKey = `${PLAYER_PREFIX}#${cleanTag}`;

    const isSwitchingPlayer = !hjState.playerData || normalizePlayerTag(hjState.activeTag) !== cleanTag;

    if (isSwitchingPlayer) {
        setActivePlayerTag(cleanTag);
        try {
            let cachedStr = localStorage.getItem(canonicalKey);
            if (!cachedStr) {
                cachedStr = localStorage.getItem(legacyKey);
                if (cachedStr) {
                    try {
                        localStorage.setItem(canonicalKey, cachedStr);
                        localStorage.removeItem(legacyKey);
                    } catch {}
                }
            }
            const cached = safeJsonParse(cachedStr, null);
            const cachedProfile = cached?.playerProfile || cached?.playerData || null;
            if (cachedProfile && cachedProfile.tag && normalizePlayerTag(cachedProfile.tag) === cleanTag) {
                const normalizedClean = normalizePlayerTag(cachedProfile.tag);
                hjState.playerData = cachedProfile;
                hjState.activeTag = normalizedClean;
                hjState.thLevel = Number(cachedProfile.townHallLevel) || getMaxTownHallLevel();
                hjState.cumulativeLevel = computePlayerCumulativeLevel(cachedProfile);
                if (cached.heroJourney) {
                    hjState.isAccelerated = Boolean(cached.heroJourney.acceleratedRewards ?? cached.heroJourney.accelerated ?? (cached.heroJourney.rewardMode === 'accelerated'));
                    hjState.revealBeyondTH = cached.heroJourney.revealBeyondTH ?? false;
                    if (cached.heroJourney.typeFilter) hjState.typeFilter = cached.heroJourney.typeFilter;
                    if (typeof cached.heroJourney.unclaimedOnly === 'boolean') hjState.unclaimedOnly = cached.heroJourney.unclaimedOnly;
                }
                if (isMounted) {
                    updateUrlTag(normalizedClean);
                    renderUI();
                }
            }
        } catch {}
    }

    hjState.isLoading = true;
    hjState.errorMessage = '';
    if (isMounted) {
        renderUI();
    }

    /** @type {{ success: boolean, message?: string, data?: any, toastShown?: boolean }} */
    let loadResult = { success: false, message: 'apiErrors.notFound' };
    try {
        const data = await fetchPlayerData(cleanTag);
        if (!isMounted) {
            return { success: false };
        }
        const isMaintenanceFallback = isMaintenanceFallbackPayload(data);
        const serverTag = formatDisplayTag(data.tag || cleanTag);
        const normalizedServer = normalizePlayerTag(serverTag);
        const saved = getSavedProfiles();
        const isStillSaved = saved.some(p => p.cleanTag === normalizedServer || p.cleanTag === cleanTag);
        if (!isStillSaved) {
            return { success: false };
        }
        if (hjState.activeTag && normalizePlayerTag(hjState.activeTag) !== cleanTag && normalizePlayerTag(hjState.activeTag) !== normalizedServer) {
            return { success: false };
        }
        hjState.playerData = data;
        hjState.activeTag = normalizedServer;
        hjState.thLevel = Number(data.townHallLevel) || getMaxTownHallLevel();
        hjState.cumulativeLevel = computePlayerCumulativeLevel(data);
        updateUrlTag(normalizedServer);

        const savedPartition = safeJsonParse(localStorage.getItem(canonicalKey) || localStorage.getItem(legacyKey), null);
        if (savedPartition?.heroJourney) {
            hjState.isAccelerated = Boolean(savedPartition.heroJourney.acceleratedRewards ?? savedPartition.heroJourney.accelerated ?? (savedPartition.heroJourney.rewardMode === 'accelerated'));
            hjState.revealBeyondTH = savedPartition.heroJourney.revealBeyondTH ?? false;
        }

        syncPlayerToStorage(data, hjState, { syncCloud: false });

        renderHeroJourneyPlayerDropdown(normalizedServer);
        if (isMaintenanceFallback) {
            showApiErrorToast('apiErrors.inMaintenance');
        }
        loadResult = { success: true, data };
    } catch (err) {
        if (!isMounted) {
            return { success: false };
        }
        const errorKey = err.message || 'apiErrors.notFound';
        const saved = getSavedProfiles();
        const isStillSaved = saved.some(p => p.cleanTag === cleanTag);
        if (!isStillSaved) {
            return { success: false, message: errorKey };
        }
        showApiErrorToast(errorKey);
        const hasMatchingCachedData = Boolean(hjState.playerData && normalizePlayerTag(hjState.activeTag) === cleanTag);
        if (hasMatchingCachedData) {
            loadResult = { success: true, data: hjState.playerData };
        } else {
            loadResult = { success: false, message: errorKey, toastShown: true };
            if (!hjState.playerData) {
                hjState.playerData = null;
                hjState.activeTag = null;
                hjState.cumulativeLevel = 0;
                hjState.errorMessage = errorKey;
                updateUrlTag(null);
            } else {
                updateUrlTag(hjState.activeTag);
                renderHeroJourneyPlayerDropdown(normalizePlayerTag(hjState.activeTag));
            }
        }
    } finally {
        hjState.isLoading = false;
        if (isMounted) {
            renderUI();
            if (hjState.playerData) {
                autoScrollToCompletedNode(hjState.cumulativeLevel);
            }
        }
    }
    return loadResult;
}

/**
 * Main UI render coordinator.
 */
function renderUI() {
    const errorBanner = document.getElementById('hj-error-banner');
    const errorText = document.getElementById('hj-error-banner-text');
    if (errorBanner) {
        if (hjState.errorMessage) {
            const translatedMessage = translate(hjState.errorMessage) || hjState.errorMessage;
            if (errorText) {
                errorText.textContent = translatedMessage;
            } else {
                errorBanner.textContent = translatedMessage;
            }
            errorBanner.hidden = false;
            errorBanner.style.display = 'flex';
        } else {
            errorBanner.hidden = true;
            errorBanner.style.display = 'none';
        }
    }

    renderHeroJourneyPlayerDropdown(hjState.activeTag);

    const maxMap = getMaxCumulativeLevelsByTH();
    const overallMax = Math.max(...Object.values(maxMap));
    const isTrueMaxPlayer = hjState.cumulativeLevel >= overallMax && overallMax > 0;
    const card = document.getElementById('hero-journey-track-card');
    const isGuest = !hjState.playerData;
    if (card) {
        card.classList.toggle('no-synced-heroes', isGuest);
        card.classList.toggle('is-true-max', isTrueMaxPlayer);
    }
    const progressTracks = document.querySelectorAll('.hero-journey-progress-track');
    progressTracks.forEach(track => {
        /** @type {HTMLElement} */ (track).style.display = isTrueMaxPlayer ? 'none' : '';
    });
    const claimSwitches = document.querySelectorAll('.hj-segmented-control');
    claimSwitches.forEach(sw => {
        /** @type {HTMLElement} */ (sw).style.display = (!hjState.playerData || isTrueMaxPlayer) ? 'none' : '';
    });

    const acceleratedSwitch = /** @type {HTMLInputElement | null} */ (document.getElementById('home-hj-accelerated-switch'));
    if (acceleratedSwitch) {
        acceleratedSwitch.checked = Boolean(hjState.isAccelerated);
    }

    renderPlayerSummary();
    updateProgressBar();
    renderTrackView();
    renderTableView();
    syncClaimSwitchPill();
    syncTypeFiltersUI(hjState);
    updateTableFilterRowLayout();

    requestAnimationFrame(() => {
        updateProgressBarContainerLayout();
    });

    const tableWrapper = document.getElementById('hj-table-wrapper');
    const tableFiltersRow = /** @type {HTMLElement | null} */ (document.getElementById('hj-table-filters-row') || document.querySelector('.hero-journey-page__view-toggle-bar .hero-journey-filters-row'));
    const toggleBtnText = document.getElementById('hj-toggle-table-text');
    if (tableWrapper) {
        tableWrapper.style.display = hjState.showTable ? 'flex' : 'none';
    }
    if (tableFiltersRow) {
        tableFiltersRow.style.display = hjState.showTable ? '' : 'none';
    }
    if (toggleBtnText) {
        let labelKey = 'views.heroJourney.page.hideTable';
        let fallbackText = 'Hide Data Table';

        if (hjState.tableMaximized) {
            labelKey = 'views.heroJourney.page.collapseTable';
            fallbackText = 'Collapse Data Table';
        } else if (!hjState.showTable) {
            labelKey = 'views.heroJourney.page.viewTable';
            fallbackText = 'View Full Data Table';
        }

        toggleBtnText.textContent = translate(labelKey) || fallbackText;
        toggleBtnText.dataset.i18n = labelKey;
    }

    const pageContainer = document.querySelector('.hero-journey-page');
    const expandTableBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('expand-hj-table-btn'));
    const isMaximized = Boolean(hjState.tableMaximized);
    if (pageContainer) {
        pageContainer.classList.toggle('has-expanded-table', isMaximized);
        pageContainer.classList.toggle('has-hidden-table', !hjState.showTable);
    }
    if (expandTableBtn) {
        const iconSvg = expandTableBtn.querySelector('clashcalc-assets-svg, orecalc-assets-svg');
        if (iconSvg) {
            iconSvg.setAttribute('name', isMaximized ? 'compress' : 'expand');
        }
        const titleKey = isMaximized ? 'actions.compressTable' : 'actions.expandTable';
        const titleFallback = isMaximized ? 'Compress Table' : 'Expand Table';
        const translatedTitle = translate(titleKey) || titleFallback;
        expandTableBtn.setAttribute('title', translatedTitle);
        expandTableBtn.setAttribute('aria-label', translatedTitle);
    }
    updateHeroJourneyDrawer(activeHjDrawerView);
}

/**
 * Unloads the active player, clears storage partitions if ephemeral, clears the search input,
 * removes query parameters from URL, and transitions the view into an organic guest baseline.
 */
function clearActivePlayerToGuest() {
    hjState.playerData = null;
    hjState.activeTag = null;
    hjState.thLevel = getMaxTownHallLevel();
    hjState.cumulativeLevel = 0;
    hjState.isAccelerated = false;
    hjState.unclaimedOnly = false;
    hjState.typeFilter = 'all';
    hjState.errorMessage = '';

    updateUrlTag(null);
    renderHeroJourneyPlayerDropdown();
    renderUI();
}

/**
 * Initializes interactive controls and event listeners.
 *
 * @param {RouteLifecycleScope} scope
 */
function initControls(scope) {
    const modalControls = initHeroJourneyAddPlayerModal({
        scope,
        onLoadPlayer: async (cleanedTag) => {
            const data = await fetchPlayerData(cleanedTag);
            if (!data || !data.tag) {
                throw new Error('apiErrors.notFound');
            }
            const isMaintenanceFallback = isMaintenanceFallbackPayload(data);
            savePlayerProfileToStorage(data);
            const loaded = await loadPlayer(data.tag || cleanedTag);
            if (isMaintenanceFallback) {
                showApiErrorToast('apiErrors.inMaintenance', { bypassCooldown: true });
            }
            return loaded;
        }
    });

    initHeroJourneyPlayerDropdown({
        getActivePlayerTag: () => hjState.activeTag,
        onSelectPlayer: (tag) => {
            loadPlayer(tag);
        },
        onDeletePlayer: (tag) => {
            const savedProfiles = getSavedProfiles();
            if (savedProfiles.length === 0) {
                clearActivePlayerToGuest();
                return;
            }
            const cleanTag = normalizePlayerTag(tag);
            const activeCleanTag = normalizePlayerTag(hjState.activeTag);
            if (cleanTag && cleanTag === activeCleanTag) {
                loadPlayer(savedProfiles[0].cleanTag || savedProfiles[0].tag);
            } else {
                renderHeroJourneyPlayerDropdown();
            }
        },
        onAddPlayer: () => {
            modalControls.openAddPlayerModal();
        }
    });
    initHeroJourneyControls(hjState, renderUI, resetFilters);
    initHeroJourneyResizeListener(scope);
    initCustomScrollbar();
    initHeroJourneyTooltips(() => buildStateFromPlayerData(hjState.playerData, hjState));
    initHeroJourneyTableTooltips(() => buildStateFromPlayerData(hjState.playerData, hjState));
    setupMountainClusterTouchInteractions();

    scope.listen(window, 'resize', () => {
        if (!isMounted) return;
        updateFilterRowLayout();
        updateTableFilterRowLayout();
        syncClaimSwitchPill();
        syncTableTheadHeight();
    }, { passive: true });

    scope.listen(window, 'hashchange', () => {
        if (!isMounted) return;
        if (window.location.hash === '#hero-journey-table') {
            if (!hjState.showTable) {
                hjState.showTable = true;
                renderUI();
            }
            const targetEl = document.getElementById('hero-journey-table');
            if (targetEl) {
                targetEl.scrollIntoView({ behavior: 'smooth' });
            }
        } else if (window.location.hash) {
            const targetEl = document.getElementById(window.location.hash.substring(1));
            if (targetEl) {
                targetEl.scrollIntoView({ behavior: 'smooth' });
            }
        }
    }, { passive: true });

    const handleLanguageUpdate = () => {
        if (!isMounted) return;
        renderUI();
        updateHeroJourneyDrawer();
    };
    scope.listen(document, 'languageChanged', handleLanguageUpdate);
    scope.listen(document, 'app:translate', handleLanguageUpdate);
    initHjSpecificSync(scope);
}

/**
 * Initializes the standalone Hero Journey app.
 *
 * @param {RouteLifecycleScope} scope
 */
async function init(scope) {
    if (typeof window !== 'undefined' && window.location.hash === '#hero-journey-table') {
        hjState.showTable = true;
    }
    setHeroJourneyStateProvider(() => buildStateFromPlayerData(hjState.playerData, hjState));
    await bootstrapShellLanguageAndStorage();
    if (!isMounted) return;
    initSharedShellChrome({
        headerOptions: {
            headerElement: '.app-header',
            hasTabs: false,
            hasPlayerDropdown: true,
            hasPill: true,
            bindDrawer: false
        },
        footerOptions: { version: state.appVersion }
    });

    const urlParams = new URLSearchParams(window.location.search);
    const userIdFromUrl = urlParams.get('userId');
    if (userIdFromUrl && typeof userIdFromUrl === 'string' && userIdFromUrl.trim()) {
        try {
            const existingId = getStorageItem(STORAGE_KEY_MAP.userId.canonical, STORAGE_KEY_MAP.userId.legacy);
            if (!existingId) {
                const targetKey = getActiveUserIdKey();
                localStorage.setItem(targetKey, userIdFromUrl.trim());
                if (isClashCalcHost()) {
                    localStorage.removeItem(STORAGE_KEY_MAP.userId.legacy);
                }
            }
            if (isClashCalcHost()) {
                markUserMigrated(userIdFromUrl.trim()).catch(() => {});
            }
        } catch (_) {}
    }

    initControls(scope);
    const hasUrlTagParam = urlParams.has('tag') || urlParams.has('p') || urlParams.has('player');
    const rawUrlTag = urlParams.get('tag') || urlParams.get('p') || urlParams.get('player');
    let initialTag = getTagFromUrl();
    const cleanInitialTag = normalizePlayerTag(initialTag);

    if (!cleanInitialTag || cleanInitialTag === 'DEFAULT0') {
        if (hasUrlTagParam && (!rawUrlTag || !rawUrlTag.trim() || cleanInitialTag === 'DEFAULT0')) {
            showToast(translate('apiErrors.invalidTag'), 'error');
        }
        const savedProfiles = getSavedProfiles();
        if (savedProfiles.length > 0) {
            initialTag = savedProfiles[0].cleanTag || savedProfiles[0].tag;
        } else {
            initialTag = '';
        }
    }

    const finalCleanTag = normalizePlayerTag(initialTag);
    if (finalCleanTag && finalCleanTag !== 'DEFAULT0') {
        if (typeof document !== 'undefined' && document?.documentElement?.classList) {
            document.documentElement.classList.add('has-player');
        }
        const saved = getSavedProfiles();
        const isAlreadySaved = saved.some(p => p.cleanTag === finalCleanTag);
        let loadResult = null;
        if (!isAlreadySaved && hasUrlTagParam) {
            try {
                const data = await fetchPlayerData(finalCleanTag);
                if (!isMounted) return;
                if (data && data.tag) {
                    const isMaintenanceFallback = isMaintenanceFallbackPayload(data);
                    savePlayerProfileToStorage(data);
                    const normalizedServer = normalizePlayerTag(data.tag || finalCleanTag);
                    hjState.playerData = data;
                    hjState.activeTag = normalizedServer;
                    hjState.thLevel = Number(data.townHallLevel) || getMaxTownHallLevel();
                    hjState.cumulativeLevel = computePlayerCumulativeLevel(data);
                    updateUrlTag(normalizedServer);
                    syncPlayerToStorage(data, hjState, { syncCloud: false });
                    renderHeroJourneyPlayerDropdown(normalizedServer);
                    renderUI();
                    if (isMaintenanceFallback) {
                        showApiErrorToast('apiErrors.inMaintenance', { bypassCooldown: true });
                    }
                    loadResult = { success: true, data };
                }
            } catch (err) {
                loadResult = { success: false, message: err?.message || 'apiErrors.notFound' };
            }
        } else {
            loadResult = await loadPlayer(finalCleanTag);
            if (!isMounted) return;
        }
        if (!loadResult || !loadResult.success) {
            const errorKey = loadResult?.message || 'apiErrors.notFound';
            if (!loadResult?.toastShown) {
                showApiErrorToast(errorKey, { bypassCooldown: true });
            }
            updateUrlTag(hjState.activeTag || null);
        }
    } else {
        if (typeof document !== 'undefined' && document?.documentElement?.classList) {
            document.documentElement.classList.remove('has-player');
        }
        updateUrlTag(null);
        renderUI();
    }

    hjDrawerInstance = bindStandaloneNavigationDrawer(() => updateHeroJourneyDrawer('track'));

    if (typeof window !== 'undefined' && window.location.hash) {
        const targetId = window.location.hash.substring(1);
        const targetEl = document.getElementById(targetId);
        if (targetEl) {
            scope.requestAnimationFrame(() => {
                targetEl.scrollIntoView({ behavior: 'smooth' });
            });
        }
    }
}

/** @type {ReturnType<typeof bindStandaloneNavigationDrawer>} */
let hjDrawerInstance = null;
let activeHjDrawerView = 'track';

/**
 * Updates modular Option 2 Navigation Drawer content on the Hero Journey page.
 * @param {string} [activeView]
 */
function updateHeroJourneyDrawer(activeView = activeHjDrawerView) {
    if (!isMounted) return;
    activeHjDrawerView = activeView || 'track';
    const rawTag = hjState.activeTag || new URLSearchParams(window.location.search).get('tag') || '';
    const cleanTag = normalizePlayerTag(rawTag);
    const isRealPlayer = Boolean(cleanTag && cleanTag !== 'DEFAULT0');

    renderNavigationDrawerContent({
        activeTool: 'hero-journey',
        activeView: activeHjDrawerView,
        playerTag: cleanTag,
        subMenus: [
            {
                id: 'track',
                labelKey: 'nav.views.heroJourney.track',
                icon: 'timeline',
                onSelect: () => {
                    activeHjDrawerView = 'track';
                    if (hjState.tableMaximized) {
                        hjState.tableMaximized = false;
                        renderUI();
                    } else {
                        updateHeroJourneyDrawer('track');
                    }
                    document.getElementById('hero-journey-track-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            },
            {
                id: 'table',
                labelKey: 'views.landing.jumpTable',
                icon: 'table-view',
                onSelect: () => {
                    activeHjDrawerView = 'table';
                    if (!hjState.showTable) {
                        hjState.showTable = true;
                        if (hjState.playerData) {
                            syncPlayerToStorage(hjState.playerData, hjState);
                        }
                        renderUI();
                    } else {
                        updateHeroJourneyDrawer('table');
                    }
                    document.getElementById('hero-journey-table')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            }
        ],
        profileData: isRealPlayer ? {
            name: hjState.playerData?.name,
            tag: cleanTag ? `#${cleanTag}` : '',
            townHallLevel: hjState.thLevel || hjState.playerData?.townHallLevel || MAX_TOWN_HALL,
            trophies: hjState.playerData?.trophies,
            heroLevel: hjState.cumulativeLevel,
            cachedData: hjState.playerData
        } : null,
        onAccountSwitch: (targetTag) => {
            loadPlayer(targetTag);
        },
        onGuestLoad: () => {
            const addPlayerBtn = document.getElementById('add-player-btn') || document.getElementById('add-player-button');
            addPlayerBtn?.click();
        }
    });
}

/**
 * Mounts the Hero's Journey application.
 * @param {Object} [options={}]
 * @param {boolean} [options.force=false]
 * @returns {Promise<void>}
 */
export async function mount(options = {}) {
    if (activeMountPromise) return activeMountPromise;
    if (isMounted && !options.force) return;

    activeMountPromise = (async () => {
        isMounted = true;
        hjLifecycleScope?.dispose();
        const scope = new RouteLifecycleScope();
        hjLifecycleScope = scope;
        await init(scope);
        if (!isMounted) return;
        finalizeRouteMount('hero-journey', { mount, destroy });
    })();

    try {
        await activeMountPromise;
    } finally {
        activeMountPromise = null;
    }
}

/**
 * Destroys and cleans up active Hero's Journey controllers and drawer.
 */
export function destroy() {
    activeMountPromise = null;
    if (!isMounted) return;
    isMounted = false;

    hjLifecycleScope?.dispose();
    hjLifecycleScope = null;
    setHeroJourneyStateProvider(null);
    resetHjRenderState();
    hjDrawerInstance?.destroy?.();
    hjDrawerInstance = null;
}

mountWhenReady(mount);

/**
 * Synchronizes Hero Journey state and views when active player or village partition updates across tabs.
 */
function syncHjFromStorage() {
    if (!isMounted) return;
    const saved = getSavedProfiles();
    const active = normalizePlayerTag(hjState.activeTag);
    if (saved.length === 0) {
        if (typeof document !== 'undefined' && document?.documentElement?.classList) {
            document.documentElement.classList.remove('has-player');
        }
        if (hjState.playerData || hjState.activeTag) {
            hjState.playerData = null;
            hjState.activeTag = null;
            hjState.cumulativeLevel = 0;
            hjState.errorMessage = '';
            updateUrlTag(null);
            renderUI();
        }
    } else if (saved[0].cleanTag !== active) {
        void loadPlayer(saved[0].cleanTag);
    } else {
        const canonicalKey = getPlayerStorageKey(active);
        const legacyKey = `${PLAYER_PREFIX}#${active}`;
        const raw = localStorage.getItem(canonicalKey) || localStorage.getItem(legacyKey);
        const cached = safeJsonParse(raw, null);
        const cachedProfile = cached?.playerProfile || cached?.playerData || null;
        if (cachedProfile && cachedProfile.tag && normalizePlayerTag(cachedProfile.tag) === active) {
            const normalizedClean = normalizePlayerTag(cachedProfile.tag);
            hjState.playerData = cachedProfile;
            hjState.activeTag = normalizedClean;
            hjState.thLevel = Number(cachedProfile.townHallLevel) || getMaxTownHallLevel();
            hjState.cumulativeLevel = computePlayerCumulativeLevel(cachedProfile);
            if (cached.heroJourney) {
                hjState.isAccelerated = Boolean(cached.heroJourney.acceleratedRewards ?? cached.heroJourney.accelerated ?? (cached.heroJourney.rewardMode === 'accelerated'));
                hjState.revealBeyondTH = cached.heroJourney.revealBeyondTH ?? false;
                if (cached.heroJourney.typeFilter) hjState.typeFilter = cached.heroJourney.typeFilter;
                if (typeof cached.heroJourney.unclaimedOnly === 'boolean') hjState.unclaimedOnly = cached.heroJourney.unclaimedOnly;
            }
            updateUrlTag(normalizedClean);
        }
        renderUI();
    }
}

/**
 * Listens for cross-tab storage changes specific to Hero Journey.
 *
 * @param {RouteLifecycleScope} scope
 */
function initHjSpecificSync(scope) {
    scope.listen(window, 'storage', (event) => {
        if (event.key === null) {
            syncHjFromStorage();
            return;
        }
        if (
            event.key === 'clashCalc_playerTags' ||
            event.key === 'oreCalc_playerTags' ||
            event.key.startsWith('clashCalc_player_') ||
            event.key.startsWith('oreCalc_player_')
        ) {
            syncHjFromStorage();
        }
    });
    scope.listen(document, 'app:playerDropdownSync', () => {
        syncHjFromStorage();
    });
    scope.listen(document, 'visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            syncHjFromStorage();
        }
    });
}
