import { navigationRegistry } from '../../data/navigationRegistry.js';

import { state } from '../../core/state.js';
import { handleStateUpdate } from '../../core/stateManager.js';
import { syncLastCommittedPathname } from '../../core/appShellNavigator.js';

import { shouldPromptStoredOresReminder } from '../../domain/equipment/storageGoalDomain.js';
import { hideOpenInputPopovers } from '../../utils/inputPopoverPositioner.js';
import { consumeModalHistoryForNavigation } from '../../utils/modalHistoryManager.js';
import { setAnimateNextRender } from '../planner/calendar.js';
import { openStoredOresModal } from '../planner/priorityListModal.js';
import { renderTabs } from './tabDisplay.js';

function checkPlannerTabStoredOres() {
    const storedOres = state.storedOres || {};
    const lastUpdated = storedOres.lastUpdated || 0;

    if (shouldPromptStoredOresReminder({ storedOres, lastUpdated })) {
        openStoredOresModal();
    }
}

const tabScrollPositions = {
    'home-tab': 0,
    'equipment-tab': 0,
    'income-tab': 0,
    'planner-tab': 0
};

/**
 * Constructs the canonical URL for a given tab, preserving pathname and search parameters.
 *
 * @param {string} tabKey - Tab key or ID (e.g. 'home', 'equipment', 'income', 'planner', 'settings', or 'home-tab').
 * @param {string} [pathname] - Pathname override (defaults to window.location.pathname).
 * @param {string} [search] - Search query override (defaults to window.location.search).
 * @param {string} [hash] - Hash override (defaults to empty string).
 * @returns {string} Relative URL with preserved pathname, query params, and optional hash.
 */
export function constructTabUrl(tabKey, pathname, search, hash = '') {
    const basePath = pathname !== undefined
        ? pathname
        : (typeof window !== 'undefined' && window.location ? window.location.pathname : '/');
    const baseSearch = search !== undefined
        ? search
        : (typeof window !== 'undefined' && window.location ? window.location.search : '');

    const cleanTab = tabKey ? tabKey.replace(/-tab$/, '') : '';
    const searchParams = new URLSearchParams(baseSearch.startsWith('?') ? baseSearch.substring(1) : baseSearch);

    if (!cleanTab || cleanTab === 'home') {
        searchParams.delete('tab');
    } else {
        searchParams.set('tab', cleanTab);
    }

    const query = searchParams.toString();
    const queryPart = query ? `?${query}` : '';
    const cleanHash = hash ? (hash.startsWith('#') ? hash : `#${hash}`) : '';
    return `${basePath}${queryPart}${cleanHash}`;
}

/**
 * Resolves active tab from URL search parameters and legacy hash.
 *
 * @param {string} [search] - URL search query override (defaults to window.location.search).
 * @param {string} [hash] - URL hash override (defaults to window.location.hash).
 * @returns {string} Canonical tab ID (e.g. 'equipment-tab').
 */
export function resolveTabFromUrl(search, hash) {
    const validTabKeys = ['home', 'equipment', 'income', 'planner'];
    const currentSearch = search !== undefined
        ? search
        : (typeof window !== 'undefined' && window.location ? window.location.search : '');
    const currentHash = hash !== undefined
        ? hash
        : (typeof window !== 'undefined' && window.location ? window.location.hash : '');

    if (currentSearch) {
        try {
            const params = new URLSearchParams(currentSearch.startsWith('?') ? currentSearch.substring(1) : currentSearch);
            const tabParam = params.get('tab')?.trim().toLowerCase().replace(/-tab$/, '');
            if (tabParam && validTabKeys.includes(tabParam)) {
                return `${tabParam}-tab`;
            }
        } catch {}
    }

    const cleanHash = currentHash ? currentHash.replace(/^#/, '').trim() : '';
    if (cleanHash.startsWith('equip-') || cleanHash.startsWith('hero-')) {
        return 'equipment-tab';
    }

    const lowerHash = cleanHash.toLowerCase().replace(/-tab$/, '');
    if (validTabKeys.includes(lowerHash)) {
        return `${lowerHash}-tab`;
    }

    return 'home-tab';
}

const boundTabBodies = new WeakSet();
const boundTabWindows = new WeakSet();
/** @type {((tabId: string) => boolean | void) | null} */
let tabHydrator = null;

/**
 * Registers a callback invoked when a deferred tab becomes visible so its template can hydrate.
 * @param {(tabId: string) => boolean | void} handler
 */
export function registerTabHydrator(handler) {
    tabHydrator = typeof handler === 'function' ? handler : null;
}

/**
 * Activates the target tab, making its container visible before hydrating pending templates.
 * @param {string} tabId
 */
function activateTab(tabId) {
    hideOpenInputPopovers();
    const prevScrollY = window.scrollY;
    if (state.activeTab) {
        tabScrollPositions[state.activeTab] = prevScrollY;
    }

    if (tabId === 'planner-tab' && state.activeTab !== 'planner-tab') {
        setAnimateNextRender('all');
        setTimeout(() => {
            checkPlannerTabStoredOres();
        }, 100);
    }

    renderTabs(tabId);
    const willHydrate = Boolean(
        tabHydrator
        && typeof document !== 'undefined'
        && document.getElementById(tabId)
        && document.getElementById(`${tabId}-template`)
    );
    handleStateUpdate(() => {
        state.activeTab = tabId;
    }, willHydrate, { skipSave: true, skipRecalculate: true, isTabSwitch: true });

    if (willHydrate) {
        tabHydrator(tabId);
    }

    const targetScrollTop = tabScrollPositions[tabId] || 0;
    if (targetScrollTop !== prevScrollY) {
        window.scrollTo({ top: targetScrollTop, behavior: 'instant' });
    }
}

/**
 * Initializes query/hash routing, tab switching click listeners, popstate listeners, and scroll state preservation.
 */
export function initializeTabs() {
    const validTabs = ['home-tab', 'planner-tab', 'equipment-tab', 'income-tab'];
    const validTabKeys = ['home', 'equipment', 'income', 'planner'];
    let initialTab = resolveTabFromUrl();

    if (typeof window !== 'undefined' && window.location?.hash) {
        const cleanHash = window.location.hash.replace(/^#/, '').trim().toLowerCase().replace(/-tab$/, '');
        if (validTabKeys.includes(cleanHash)) {
            const preservedState = window.history?.state ? { ...window.history.state } : null;
            const target = constructTabUrl(cleanHash);
            history.replaceState(preservedState, '', target);
            syncLastCommittedPathname(target);
        }
    }

    if (!validTabs.includes(initialTab)) {
        const preservedState = window.history?.state ? { ...window.history.state } : null;
        const target = constructTabUrl('home');
        history.replaceState(preservedState, '', target);
        syncLastCommittedPathname(target);
        initialTab = 'home-tab';
    }
    handleStateUpdate(() => {
        state.activeTab = initialTab;
    }, true, { skipSave: true, skipRecalculate: true, isTabSwitch: true });

    if (initialTab === 'planner-tab') {
        setTimeout(checkPlannerTabStoredOres, 100);
    }

    if (typeof window !== 'undefined' && !boundTabWindows.has(window)) {
        boundTabWindows.add(window);
        window.addEventListener('popstate', () => {
            if (window.location?.pathname && !window.location.pathname.includes('/ore-calculator')) {
                return;
            }
            let tabId = resolveTabFromUrl();
            if (typeof window !== 'undefined' && window.location?.hash) {
                const cleanHash = window.location.hash.replace(/^#/, '').trim().toLowerCase().replace(/-tab$/, '');
                if (validTabKeys.includes(cleanHash)) {
                    const preservedState = window.history?.state ? { ...window.history.state } : null;
                    const target = constructTabUrl(cleanHash);
                    history.replaceState(preservedState, '', target);
                    syncLastCommittedPathname(target);
                }
            }
            if (tabId === state.activeTab) return;

            const tabOrder = navigationRegistry.map(item => `${item.id}-tab`);
            if (!tabOrder.includes(tabId)) {
                const preservedState = window.history?.state ? { ...window.history.state } : null;
                const target = constructTabUrl('home');
                history.replaceState(preservedState, '', target);
                syncLastCommittedPathname(target);
                tabId = 'home-tab';
            }

            activateTab(tabId);
        });
    }

    if (typeof document !== 'undefined' && document.body && !boundTabBodies.has(document.body)) {
        boundTabBodies.add(document.body);
        document.body.addEventListener('click', (event) => {
            if (typeof window !== 'undefined' && window.location?.pathname && !window.location.pathname.includes('/ore-calculator')) {
                return;
            }
            const button = event.target.closest('[data-tab]');
            if (!button || button.classList?.contains?.('navigation-drawer__tab')) return;
            if (!validTabKeys.includes(button.dataset.tab)) return;

            const tabId = `${button.dataset.tab}-tab`;
            if (tabId === state.activeTab) {
                // Re-tapping active tab smoothly scrolls to top
                window.scrollTo({ top: 0, behavior: 'smooth' });
                tabScrollPositions[tabId] = 0;
                return;
            }

            // Save scroll position of current tab before switching
            const targetUrl = constructTabUrl(button.dataset.tab);
            const { shouldReplace: shouldReplaceModalEntry, cleanState } = consumeModalHistoryForNavigation(
                typeof window !== 'undefined' ? window.history?.state : null
            );
            const shouldReplace = shouldReplaceModalEntry || (typeof navigator !== 'undefined' && navigator.userActivation?.hasBeenActive === false);
            if (shouldReplace) {
                history.replaceState(cleanState, '', targetUrl);
            } else {
                history.pushState(cleanState, '', targetUrl);
            }
            syncLastCommittedPathname(targetUrl);
            activateTab(tabId);
        });
    }
}

/**
 * Resets the cached scroll position for a tab.
 * @param {string} [tabId='home-tab']
 */
function resetTabScrollPosition(tabId = 'home-tab') {
    if (tabScrollPositions[tabId] !== undefined) {
        tabScrollPositions[tabId] = 0;
    }
}

/**
 * Programmatically navigates to a tab with optional scroll reset.
 * @param {string} tabName
 * @param {Object} [options={}]
 * @param {boolean} [options.resetScroll=false]
 */
export function navigateToTab(tabName, { resetScroll = false } = {}) {
    const tabId = `${tabName}-tab`;
    if (resetScroll) {
        resetTabScrollPosition(tabId);
    }
    const button = document.querySelector(`.app-header__tab[data-tab="${tabName}"], .tab-button[data-tab="${tabName}"], .nav-button[data-tab="${tabName}"]`);
    if (button) {
        button.click();
    }
}
