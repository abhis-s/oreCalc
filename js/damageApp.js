/**
 * Equipment Damage & ZapQuake Calculator Page Orchestrator.
 * Tier 4: Main Application Entrypoint for /damage-calculator/
 */

import { updateUIWithTranslations } from './i18n/uiTranslator.js';
import { renderNavigationDrawerContent } from './components/common/navigationDrawerDisplay.js';
import { renderBottomNavBar } from './components/common/bottomNavBar.js';
import { MAX_TOWN_HALL } from './core/constants.js';
import {
    bootstrapShellLanguageAndStorage,
    finalizeRouteMount,
    initSharedShellChrome,
    mountWhenReady
} from './core/shellBootstrapper.js';
import { RouteLifecycleScope } from './core/routeLifecycleScope.js';
import {
    normalizePlayerTag,
    getPlayerStorageKey,
    getActiveUserId,
    PLAYER_PREFIX
} from './core/storageKeys.js';
import { getPlayerTagFromUrl, syncPlayerTagToUrl } from './core/playerUrlRouter.js';
import { getSavedProfiles, savePlayerProfileToStorage, setActivePlayerTag } from './core/playerStorage.js';
import { isPlayerRefreshStale } from './core/playerRefreshThrottler.js';
import { safeJsonParse } from './utils/jsonUtils.js';
import { showApiErrorToast } from './ui/toast.js';
import { fetchPlayerData, isMaintenanceFallbackPayload, saveSinglePlayerData } from './services/apiService.js';
import './utils/imageManager.js';
import './utils/svgManager.js';
import './console.js';
import { preloadDefensesData } from './data/defenseTargetsData.js';
import { renderPlayerDropdown } from './components/player/playerDropdownDisplay.js';
import { initPlayerDropdown } from './components/player/playerDropdownInputs.js';
import { initStandaloneAddPlayerModal } from './components/player/standaloneAddPlayerModal.js';

import {
    damageCalcState,
    loadPersistedState,
    resetDamageCalcState
} from './components/damage/damageCalcState.js';
import { syncPlayerVillageData } from './components/damage/damageCalcSyncService.js';

import {
    renderOffenseBar
} from './components/damage/damageCalcOffenseBarDisplay.js';
import { renderZapQuakePanel } from './components/damage/damageCalcZapQuakeDisplay.js';
import { renderDefenseBoardPanel } from './components/damage/damageCalcDefenseBoardDisplay.js';
import { attachDamageCalcListeners } from './components/damage/damageCalcInputs.js';
import {
    constructDamageTabUrl,
    initDamageCalcTabNav,
    resolveDamageTabFromUrl,
    switchDamageTab
} from './components/damage/damageCalcTabNav.js';

/** @type {{ openAddPlayerModal: () => void, closeAddPlayerModal: () => void } | null} */
let activeAddPlayerModalControls = null;
/** @type {RouteLifecycleScope | null} */
let damageLifecycleScope = null;
let isMounted = false;
/** @type {Promise<void> | null} */
let activeMountPromise = null;

/**
 * Asynchronously revalidates and refreshes player data in the background from the API.
 * Follows the stale-while-revalidate pattern: cached data renders instantly, and once
 * the remote payload arrives, state, dropdowns, drawer, and views update smoothly.
 *
 * @param {string} tag - Player tag to refresh.
 * @param {boolean} [hadCachedData=false] - Whether local cached data was already rendered.
 * @returns {Promise<boolean>} True if revalidation succeeded.
 */
export async function revalidatePlayerData(tag, hadCachedData = false) {
    const cleanTag = normalizePlayerTag(tag);
    if (!cleanTag || cleanTag === 'DEFAULT0') return false;

    try {
        const data = await fetchPlayerData(cleanTag);
        if (!data || !data.tag) {
            throw new Error('apiErrors.notFound');
        }
        const isMaintenanceFallback = isMaintenanceFallbackPayload(data);

        const serverTag = normalizePlayerTag(data.tag);
        const saved = getSavedProfiles();
        const isStillSaved = saved.some(p => p.cleanTag === serverTag || p.cleanTag === cleanTag);
        if (!isStillSaved && hadCachedData) {
            // Profile was deleted while network request was in flight. Abort revalidation.
            return false;
        }

        savePlayerProfileToStorage(data, false);
        const userId = getActiveUserId();
        if (userId && !hadCachedData) {
            const canonicalKey = getPlayerStorageKey(serverTag);
            const partition = safeJsonParse(localStorage.getItem(canonicalKey), null);
            if (partition) {
                saveSinglePlayerData(userId, serverTag, partition).catch(() => {});
            }
        }

        // Guard against race conditions if user switched active player or navigated away in the interim
        if (!isMounted || (damageCalcState.activeTag !== cleanTag && damageCalcState.activeTag !== serverTag)) {
            return true;
        }

        damageCalcState.activeTag = serverTag;
        syncPlayerTagToUrl(serverTag);
        syncPlayerVillageData(data, { resetUI: false });
        renderPlayerDropdown(serverTag);
        renderActiveView();
        if (isMaintenanceFallback) {
            showApiErrorToast('apiErrors.inMaintenance');
        }
        return true;
    } catch (err) {
        if (hadCachedData && err?.message !== 'apiErrors.inMaintenance') {
            console.warn('Background player revalidation failed:', err?.message || err);
        } else {
            showApiErrorToast(err?.message || 'apiErrors.notFound');
        }
        return false;
    }
}

/**
 * Loads partitioned player data directly from localStorage for deep synchronization.
 * @param {string} cleanTag
 * @returns {any | null}
 */
function getPlayerDataFromStorage(cleanTag) {
    if (!cleanTag) return null;
    const canonicalKey = getPlayerStorageKey(cleanTag);
    const legacyKey = `${PLAYER_PREFIX}#${cleanTag}`;
    const raw = localStorage.getItem(canonicalKey) || localStorage.getItem(legacyKey);
    const partition = safeJsonParse(raw, null);
    if (!partition) return null;
    const profile = partition.playerProfile || partition.playerData || {};
    return {
        ...profile,
        tag: profile.tag || cleanTag,
        townHallLevel: profile.townHallLevel || partition.townHallLevel,
        heroes: partition.heroes || profile.heroes,
        spells: profile.spells || partition.spells
    };
}

/**
 * Initializes and synchronizes player profile data if available.
 */
function initializePlayerProfile() {
    const urlTag = getPlayerTagFromUrl();
    const savedProfiles = getSavedProfiles();

    let targetProfile = null;
    let hadCachedData = false;

    if (urlTag) {
        targetProfile = savedProfiles.find(p => p.cleanTag === urlTag);
        if (!targetProfile) {
            const rawStorage = localStorage.getItem(getPlayerStorageKey(urlTag));
            if (rawStorage) {
                targetProfile = safeJsonParse(rawStorage, null);
            }
        }
    } else if (savedProfiles.length > 0) {
        targetProfile = savedProfiles[0];
    }

    if (targetProfile) {
        const cleanTag = normalizePlayerTag(targetProfile.cleanTag || targetProfile.tag);
        if (cleanTag) {
            if (urlTag && savedProfiles.some(p => p.cleanTag === cleanTag)) {
                setActivePlayerTag(cleanTag);
            }
            damageCalcState.activeTag = cleanTag;
            syncPlayerTagToUrl(cleanTag);
            hadCachedData = Boolean(targetProfile.cachedData || targetProfile.name);
        }
        const fullData = cleanTag ? getPlayerDataFromStorage(cleanTag) : null;
        syncPlayerVillageData(fullData || targetProfile.cachedData || targetProfile, { resetUI: false });
    } else if (urlTag) {
        damageCalcState.activeTag = urlTag;
        syncPlayerTagToUrl(urlTag);
        hadCachedData = false;
    }

    const activeTag = damageCalcState.activeTag || urlTag;
    if (activeTag && activeTag !== 'DEFAULT0') {
        if (!hadCachedData || isPlayerRefreshStale(activeTag)) {
            void revalidatePlayerData(activeTag, hadCachedData);
        }
    }
}

/**
 * Switches the active player village and synchronizes calculations.
 * @param {string} tag
 */
function switchPlayer(tag) {
    const cleanTag = normalizePlayerTag(tag);
    if (!cleanTag) return;

    setActivePlayerTag(cleanTag);

    const savedProfiles = getSavedProfiles();
    const prevProfile = savedProfiles.find(p => p.cleanTag === damageCalcState.activeTag);
    const prevTh = prevProfile?.townHallLevel || prevProfile?.cachedData?.townHallLevel || damageCalcState.playerTownHall || MAX_TOWN_HALL;

    damageCalcState.activeTag = cleanTag;
    syncPlayerTagToUrl(cleanTag);

    const targetProfile = savedProfiles.find(p => p.cleanTag === cleanTag);
    let hadCachedData = false;
    if (targetProfile) {
        const nextTh = targetProfile.townHallLevel || targetProfile.cachedData?.townHallLevel || MAX_TOWN_HALL;
        const fullData = getPlayerDataFromStorage(cleanTag);
        syncPlayerVillageData(fullData || targetProfile.cachedData || targetProfile, { resetUI: prevTh !== nextTh });
        hadCachedData = Boolean(targetProfile.cachedData || targetProfile.name);
    }

    renderPlayerDropdown(cleanTag);
    renderActiveView();
    void revalidatePlayerData(cleanTag, hadCachedData);
}

const damageNavigationRegistry = [
    {
        id: 'zapquake',
        i18nKey: 'views.damageCalc.tabs.zapQuake',
        iconOutline: 'zap-outline',
        iconFilled: 'zap-filled'
    },
    {
        id: 'cluster-planner',
        i18nKey: 'views.damageCalc.tabs.clusterPlanner',
        iconOutline: 'shield-outline',
        iconFilled: 'shield-filled'
    }
];

/**
 * Updates tab navigation button active states across desktop header and bottom nav tabs.
 */
function updateTabNavUI() {
    const activeTabKebab = (damageCalcState.activeTab || 'zapquake').replace('_', '-');
    const tabButtons = document.querySelectorAll('.app-header__tab, .tab-button, .calc-tab-nav__btn, .bottom-nav-bar .nav-button');
    tabButtons.forEach(btn => {
        const tab = (btn.getAttribute('data-tab') || '').replace('_', '-');
        if (tab === activeTabKebab) {
            btn.classList.add('active', 'is-active');
            btn.setAttribute('aria-selected', 'true');
        } else {
            btn.classList.remove('active', 'is-active');
            btn.setAttribute('aria-selected', 'false');
        }
    });

    const bottomNavContainer = document.querySelector('.bottom-nav-bar');
    if (bottomNavContainer) {
        renderBottomNavBar({
            container: bottomNavContainer,
            items: damageNavigationRegistry,
            activeTabId: activeTabKebab
        });
    }
}

/**
 * Main render function for the active calculator view.
 */
function renderActiveView() {
    const mainContainer = document.getElementById('calc-view-container');
    if (!mainContainer) return;

    updateTabNavUI();

    switch (damageCalcState.activeTab) {
        case 'zapquake':
            renderZapQuakePanel(damageCalcState, mainContainer);
            break;
        case 'cluster-planner':
        case 'cluster_planner':
            renderDefenseBoardPanel(damageCalcState, mainContainer);
            break;
        default:
            renderZapQuakePanel(damageCalcState, mainContainer);
            break;
    }

    const modifierBarContainer = document.getElementById('calc-modifier-bar') || document.getElementById('calc-offense-bar');
    if (modifierBarContainer) {
        renderOffenseBar(damageCalcState, modifierBarContainer);
    }

    attachDamageCalcListeners(damageCalcState, document.body, renderActiveView, damageLifecycleScope);
    updateUIWithTranslations(true);
    renderNavigationDrawerContent({
        activeTool: 'damage-calculator',
        activeView: damageCalcState.activeTab,
        playerTag: damageCalcState.activeTag || getPlayerTagFromUrl() || '',
        onGuestLoad: () => {
            activeAddPlayerModalControls?.openAddPlayerModal();
        },
        onAccountSwitch: (tag) => {
            switchPlayer(tag);
        },
        onViewSelect: (viewId) => {
            switchDamageTab(viewId, damageCalcState, renderActiveView);
        }
    });
}

/**
 * Synchronizes damage calculator active profile upon cross-tab player storage changes.
 *
 * @param {RouteLifecycleScope} scope
 */
function initDamageCrossTabSync(scope) {
    const syncFromStorage = () => {
        if (!isMounted) return;
        const saved = getSavedProfiles();
        const active = damageCalcState.activeTag;
        if (saved.length === 0) {
            damageCalcState.activeTag = '';
            syncPlayerTagToUrl('');
            renderPlayerDropdown('');
            renderActiveView();
        } else if (saved[0].cleanTag !== active) {
            switchPlayer(saved[0].cleanTag);
        } else {
            const currentProfile = saved.find(p => p.cleanTag === active);
            const fullData = getPlayerDataFromStorage(active);
            if (fullData || currentProfile) {
                syncPlayerVillageData(fullData || currentProfile.cachedData || currentProfile, { resetUI: false });
            }
            renderPlayerDropdown(active);
            renderActiveView();
        }
    };

    scope.listen(window, 'storage', (event) => {
        if (!event.key) return;
        if (
            event.key === 'clashCalc_playerTags' ||
            event.key === 'oreCalc_playerTags' ||
            event.key.startsWith('clashCalc_player_') ||
            event.key.startsWith('oreCalc_player_')
        ) {
            syncFromStorage();
        }
    });

    scope.listen(document, 'app:playerDropdownSync', () => {
        syncFromStorage();
    });

    scope.listen(document, 'visibilitychange', () => {
        if (!document.hidden) {
            syncFromStorage();
        }
    });
}

/**
 * Application bootstrapper.
 *
 * @param {RouteLifecycleScope} scope
 */
async function initDamageApp(scope) {
    await bootstrapShellLanguageAndStorage({
        preloadPromise: preloadDefensesData()
    });
    if (!isMounted) return;

    loadPersistedState();
    initializePlayerProfile();

    const urlTab = resolveDamageTabFromUrl();
    damageCalcState.activeTab = urlTab || 'zapquake';
    if (typeof window !== 'undefined' && window.location.hash) {
        const cleanHash = window.location.hash.replace(/^#/, '').trim().toLowerCase();
        if (cleanHash === 'cluster_planner' || cleanHash === 'cluster-planner' || cleanHash === 'zapquake') {
            window.history.replaceState(null, '', constructDamageTabUrl(damageCalcState.activeTab));
        } else if (!urlTab) {
            window.history.replaceState(null, '', constructDamageTabUrl('zapquake'));
        }
    }

    initSharedShellChrome({
        headerOptions: {
            headerElement: '.app-header',
            hasTabs: true,
            hasPlayerDropdown: true,
            hasPill: true,
            bindDrawer: true
        }
    });

    activeAddPlayerModalControls = initStandaloneAddPlayerModal({
        scope,
        onLoadPlayer: async (cleanedTag) => {
            const data = await fetchPlayerData(cleanedTag);
            if (!data || !data.tag) {
                throw new Error('apiErrors.notFound');
            }
            const isMaintenanceFallback = isMaintenanceFallbackPayload(data);

            const savedProfiles = getSavedProfiles();
            const isFirstPlayer = savedProfiles.length === 0;
            const prevProfile = savedProfiles.find(p => p.cleanTag === damageCalcState.activeTag);
            const prevTh = prevProfile?.townHallLevel || prevProfile?.cachedData?.townHallLevel || damageCalcState.playerTownHall || MAX_TOWN_HALL;
            const nextTh = data.townHallLevel || MAX_TOWN_HALL;

            const serverTag = savePlayerProfileToStorage(data);
            damageCalcState.activeTag = serverTag;
            syncPlayerTagToUrl(serverTag);
            syncPlayerVillageData(data, { resetUI: prevTh !== nextTh, isFirstPlayer });
            renderPlayerDropdown(serverTag);
            renderActiveView();
            if (isMaintenanceFallback) {
                showApiErrorToast('apiErrors.inMaintenance', { bypassCooldown: true });
            }
            return { success: true };
        }
    });

    initPlayerDropdown({
        getActivePlayerTag: () => damageCalcState.activeTag,
        onSelectPlayer: (tag) => {
            switchPlayer(tag);
        },
        onDeletePlayer: (tag) => {
            const remaining = getSavedProfiles();
            if (remaining.length === 0) {
                resetDamageCalcState();
                damageCalcState.activeTag = '';
                syncPlayerTagToUrl('');
                renderPlayerDropdown('');
                renderActiveView();
                return;
            }
            const nextTag = remaining[0].cleanTag;
            if (damageCalcState.activeTag === tag || getPlayerTagFromUrl() === tag) {
                switchPlayer(nextTag);
            } else {
                renderPlayerDropdown(damageCalcState.activeTag);
            }
        },
        onAddPlayer: () => {
            activeAddPlayerModalControls?.openAddPlayerModal();
        }
    });

    renderPlayerDropdown(damageCalcState.activeTag);
    initDamageCalcTabNav(damageCalcState, renderActiveView);
    renderActiveView();

    initDamageCrossTabSync(scope);
    scope.listen(document, 'languageChanged', () => {
        if (!isMounted) return;
        renderActiveView();
        renderPlayerDropdown(damageCalcState.activeTag);
    });
}

/**
 * Mounts the Equipment Damage & ZapQuake application.
 * @param {Object} [options={}]
 * @param {boolean} [options.force=false]
 * @returns {Promise<void>}
 */
export async function mount(options = {}) {
    if (activeMountPromise) return activeMountPromise;
    if (isMounted && !options.force) return;

    activeMountPromise = (async () => {
        isMounted = true;
        damageLifecycleScope?.dispose();
        const scope = new RouteLifecycleScope();
        damageLifecycleScope = scope;
        await initDamageApp(scope);
        if (!isMounted) return;
        finalizeRouteMount('damage-calculator', { mount, destroy });
    })();

    try {
        await activeMountPromise;
    } finally {
        activeMountPromise = null;
    }
}

/**
 * Destroys and cleans up active Damage Calculator controllers.
 */
export function destroy() {
    activeMountPromise = null;
    if (!isMounted) return;
    isMounted = false;
    damageLifecycleScope?.dispose();
    damageLifecycleScope = null;
}

mountWhenReady(mount);
