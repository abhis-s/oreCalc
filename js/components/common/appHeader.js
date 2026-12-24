import { initNavigationDrawer } from './navigationDrawer.js';
import { initBrandToolsDropdown } from './brandToolsDropdown.js';
import { initMaintenanceBanner } from './maintenanceBanner.js';
import { getLanguageFromPath, buildLocalizedRouteHref } from '../../core/languageRouter.js';
import {
    HEADER_BREAKPOINT_DESKTOP,
    HEADER_DROPDOWN_COMFORTABLE_WIDTH,
    HEADER_DROPDOWN_MIN_WIDTH
} from '../../core/constants.js';

/**
 * @typedef {Object} AppHeaderOptions
 * @property {HTMLElement | string | null} [headerElement] - Target header container element or selector.
 * @property {boolean} [hasTabs=false] - Whether the header includes tab bar navigation.
 * @property {boolean} [hasPlayerDropdown=false] - Whether the header includes a player selector dropdown.
 * @property {boolean} [hasPill=true] - Whether the brand lockup includes a tool page pill.
 * @property {boolean} [bindDrawer=false] - Whether to automatically bind navigation drawer to hamburger button.
 * @property {number} [dropdownComfortableWidth=140] - Minimum width reserved for dropdown before pill collapse.
 * @property {number} [dropdownMin=76] - Absolute minimum dropdown width before minimal brand mode.
 * @property {(tag: string) => void} [onPlayerSelect] - Callback when a player is selected from the dropdown.
 * @property {(tag: string) => void} [onPlayerDelete] - Callback when a player is deleted from the dropdown.
 * @property {() => void} [onPlayerAdd] - Callback when the add player button is clicked.
 */

/**
 * Sets up an off-main-thread IntersectionObserver scroll sentinel for sticky header elevation.
 * @param {HTMLElement} header
 * @returns {() => void} Cleanup function to disconnect the observer.
 */
function initAppHeaderScrollObserver(header) {
    if (!header || typeof document === 'undefined') return () => {};

    let sentinel = document.querySelector('.app-header-sentinel');
    if (!sentinel) {
        sentinel = document.createElement('div');
        sentinel.className = 'app-header-sentinel';
        sentinel.style.cssText = 'position: absolute; top: 5px; left: 0; width: 1px; height: 1px; pointer-events: none; opacity: 0; z-index: -1;';
        if (typeof document.body?.prepend === 'function') {
            document.body.prepend(sentinel);
        } else if (typeof document.body?.appendChild === 'function') {
            document.body.appendChild(sentinel);
        }
    }

    if (typeof IntersectionObserver === 'undefined') return () => {};

    const observer = new IntersectionObserver(([entry]) => {
        header.classList.toggle('is-scrolled', !entry.isIntersecting);
    });

    observer.observe(sentinel);

    return () => {
        observer.disconnect();
    };
}

/**
 * Binds universal hover, focus, and scroll dismissal behaviors to a player dropdown container.
 * @param {HTMLElement} dropdownContainer
 * @returns {() => void} Cleanup function to remove event listeners.
 */
function initAppHeaderPlayerDropdownInteractions(dropdownContainer) {
    if (!dropdownContainer) return () => {};

    const dropdownButton = dropdownContainer.querySelector('#player-dropdown-btn, #player-dropdown-button, .player-dropdown__btn, .player-dropdown-button');
    const dropdownList = dropdownContainer.querySelector('.player-dropdown-list, #player-dropdown-list');

    if (!dropdownButton || !dropdownList) return () => {};

    let closeTimer = null;
    let lastTouchTime = 0;

    const openDropdown = () => {
        if (closeTimer) clearTimeout(closeTimer);
        dropdownList.classList.add('show');
        dropdownButton.classList.add('is-open');
        dropdownButton.setAttribute('aria-expanded', 'true');
    };

    const closeDropdown = () => {
        dropdownList.classList.remove('show');
        dropdownButton.classList.remove('is-open');
        dropdownButton.setAttribute('aria-expanded', 'false');
    };

    const scheduleClose = () => {
        if (closeTimer) clearTimeout(closeTimer);
        closeTimer = setTimeout(closeDropdown, 120);
    };

    const onMouseEnter = () => {
        if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(hover: hover)').matches) {
            if (Date.now() - lastTouchTime < 1000) return;
            if (typeof document !== 'undefined' && document.querySelector('.modal.show')) return;
            openDropdown();
        }
    };

    const onMouseLeave = () => {
        if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(hover: hover)').matches) {
            if (Date.now() - lastTouchTime < 1000) return;
            scheduleClose();
        }
    };

    const onFocusIn = () => {
        if (Date.now() - lastTouchTime < 1000) return;
        if (typeof document !== 'undefined' && document.querySelector('.modal.show')) return;
        openDropdown();
    };

    const onFocusOut = (e) => {
        if (Date.now() - lastTouchTime < 1000) return;
        if (e.relatedTarget && !dropdownContainer.contains(/** @type {Node} */ (e.relatedTarget))) {
            closeDropdown();
        }
    };

    const onTouchStart = () => {
        lastTouchTime = Date.now();
    };

    const onScroll = () => {
        if (dropdownList.classList.contains('show')) {
            closeDropdown();
        }
    };

    dropdownContainer.addEventListener('touchstart', onTouchStart, { passive: true });
    dropdownContainer.addEventListener('mouseenter', onMouseEnter);
    dropdownContainer.addEventListener('mouseleave', onMouseLeave);
    dropdownContainer.addEventListener('focusin', onFocusIn);
    dropdownContainer.addEventListener('focusout', onFocusOut);

    if (typeof window !== 'undefined') {
        window.addEventListener('scroll', onScroll, { passive: true });
    }

    return () => {
        if (closeTimer) clearTimeout(closeTimer);
        dropdownContainer.removeEventListener('touchstart', onTouchStart);
        dropdownContainer.removeEventListener('mouseenter', onMouseEnter);
        dropdownContainer.removeEventListener('mouseleave', onMouseLeave);
        dropdownContainer.removeEventListener('focusin', onFocusIn);
        dropdownContainer.removeEventListener('focusout', onFocusOut);
        if (typeof window !== 'undefined') {
            window.removeEventListener('scroll', onScroll);
        }
    };
}

/**
 * Queries the first matching selector safely across environments.
 * @param {ParentNode | null} parent
 * @param {string[]} selectors
 * @returns {Element | null}
 */
function queryFirst(parent, selectors) {
    if (!parent || typeof parent.querySelector !== 'function') return null;
    for (const selector of selectors) {
        try {
            const el = parent.querySelector(selector);
            if (el) return el;
        } catch (_) {}
    }
    return null;
}

/**
 * Initializes universal responsive geometry calculation and ResizeObserver on an application header.
 *
 * @param {HTMLElement} header
 * @param {AppHeaderOptions} [options={}]
 * @returns {{ updateLayout: () => void, resetCache: () => void, disconnect: () => void }}
 */
function observeAppHeaderLayout(header, options = {}) {
    const inner = queryFirst(header, ['.app-header__inner', '.header-inner']) || header;
    const brand = queryFirst(inner, ['.app-header__brand', '.header-brand'])
        || queryFirst(header, ['.app-header__brand', '.header-brand']);
    const tabBar = queryFirst(inner, ['.app-header__tabs', '.tab-bar-container'])
        || queryFirst(header, ['.app-header__tabs', '.tab-bar-container']);
    const playerDropdown = queryFirst(inner, ['.app-header__player-dropdown', '.player-dropdown-container'])
        || queryFirst(header, ['.app-header__player-dropdown', '.player-dropdown-container']);
    const actions = queryFirst(inner, ['.app-header__actions', '.data-buttons-container'])
        || queryFirst(header, ['.app-header__actions', '.data-buttons-container']);
    const hamburger = queryFirst(brand, ['#hamburger-btn', '#hamburger-button', '.app-header__hamburger', '.hamburger'])
        || queryFirst(inner, ['#hamburger-btn', '#hamburger-button', '.app-header__hamburger', '.hamburger'])
        || queryFirst(header, ['#hamburger-btn', '#hamburger-button', '.app-header__hamburger', '.hamburger']);

    let cachedBrandTitleWidth = 0;
    let cachedSeparatorWidth = 0;
    let cachedPillWidth = 0;
    let cachedActionsWidth = 0;
    let cachedNormalTabsWidth = 0;
    let cachedCompactTabsWidth = 0;

    const hasDropdown = Boolean(options.hasPlayerDropdown !== false && playerDropdown);
    const dropdownComfortable = hasDropdown ? (options.dropdownComfortableWidth || HEADER_DROPDOWN_COMFORTABLE_WIDTH) : 0;
    const dropdownMin = hasDropdown ? (options.dropdownMin || HEADER_DROPDOWN_MIN_WIDTH) : 0;
    const hasTabs = Boolean(options.hasTabs || tabBar);
    const hasPill = options.hasPill !== false;

    const resetCache = () => {
        cachedBrandTitleWidth = 0;
        cachedSeparatorWidth = 0;
        cachedPillWidth = 0;
        cachedActionsWidth = 0;
        cachedNormalTabsWidth = 0;
        cachedCompactTabsWidth = 0;
    };

    const updateLayout = () => {
        if (!inner || !brand) return;

        let containerWidth = inner.clientWidth;
        if (inner === header && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
            const s = window.getComputedStyle(header);
            const pl = parseFloat(s.paddingLeft) || 0;
            const pr = parseFloat(s.paddingRight) || 0;
            if (pl + pr > 0) {
                containerWidth = Math.max(0, containerWidth - pl - pr);
            }
        }
        if (containerWidth <= 0) return;

        const brandTitle = brand.querySelector('.brand-title-link');
        const separator = brand.querySelector('.brand-separator');
        const pill = brand.querySelector('.brand-page-pill');
        const isMinimalActive = brand.classList.contains('is-minimal');
        const isCompactActive = brand.classList.contains('is-compact');

        if (!isMinimalActive && brandTitle && brandTitle.offsetWidth > 20) {
            cachedBrandTitleWidth = brandTitle.offsetWidth;
        }
        if (!isCompactActive && separator && separator.offsetWidth > 0) {
            cachedSeparatorWidth = separator.offsetWidth;
        }
        if (!isCompactActive && pill && pill.offsetWidth > 20) {
            cachedPillWidth = pill.offsetWidth;
        }
        if (actions && actions.offsetWidth > 0) cachedActionsWidth = actions.offsetWidth;

        const isCompactTabsActive = tabBar?.classList.contains('is-compact') || false;
        if (tabBar && tabBar.offsetWidth > 0) {
            if (isCompactTabsActive) {
                if (!cachedNormalTabsWidth || tabBar.offsetWidth < cachedNormalTabsWidth) {
                    cachedCompactTabsWidth = tabBar.offsetWidth;
                }
            } else {
                cachedNormalTabsWidth = tabBar.offsetWidth;
            }
        }

        const isMobile = (typeof window !== 'undefined' && window.matchMedia)
            ? window.matchMedia(`(max-width: ${HEADER_BREAKPOINT_DESKTOP - 1}px)`).matches
            : false;

        const isHamburgerVisible = Boolean(hamburger && (!hasTabs || isMobile) && (typeof window.getComputedStyle === 'function' ? window.getComputedStyle(hamburger).display !== 'none' : true));
        const hamburgerWidth = isHamburgerVisible ? 40 : 0;

        const brandTitleWidth = cachedBrandTitleWidth || 83;
        const separatorWidth = (hasPill && separator) ? (cachedSeparatorWidth || 5) : 0;
        const pillWidth = (hasPill && pill) ? (cachedPillWidth || 64) : 0;
        const actionsWidth = cachedActionsWidth || 36;

        const fullBrandWidth = hamburgerWidth + brandTitleWidth + separatorWidth + pillWidth + (isHamburgerVisible ? 24 : 16);
        const compactBrandWidth = hamburgerWidth + brandTitleWidth + (isHamburgerVisible ? 8 : 0);

        if (hasTabs && tabBar && !isMobile) {
            const isGerman = typeof document !== 'undefined' && document.documentElement?.lang === 'de';
            const tabDelta = isGerman ? 112 : 80;
            const fallbackNormal = isGerman ? 509 : 408;
            const fallbackCompact = isGerman ? 397 : 328;
            const normalTabsWidth = cachedNormalTabsWidth || (cachedCompactTabsWidth ? cachedCompactTabsWidth + tabDelta : fallbackNormal);
            const compactTabsWidth = cachedCompactTabsWidth || (cachedNormalTabsWidth ? Math.max(0, cachedNormalTabsWidth - tabDelta) : fallbackCompact);
            const dropdownWidth = hasDropdown ? (playerDropdown?.offsetWidth || dropdownComfortable) : 0;
            const rightControlsWidth = dropdownWidth + actionsWidth + (hasDropdown ? 24 : 12);
            const desktopMargin = 16;
            const minCompactMargin = 8;

            const requiredFullBrandFullTabs = fullBrandWidth + normalTabsWidth + rightControlsWidth + (2 * desktopMargin);
            const requiredCompactBrandFullTabs = compactBrandWidth + normalTabsWidth + rightControlsWidth + (2 * desktopMargin);
            const requiredCompactBrandCompactTabs = compactBrandWidth + compactTabsWidth + rightControlsWidth + (2 * minCompactMargin);

            if (containerWidth >= requiredFullBrandFullTabs) {
                brand.classList.remove('is-compact', 'is-minimal');
                tabBar.classList.remove('is-compact');
            } else if (containerWidth >= requiredCompactBrandFullTabs) {
                brand.classList.add('is-compact');
                brand.classList.remove('is-minimal');
                tabBar.classList.remove('is-compact');
            } else if (containerWidth >= requiredCompactBrandCompactTabs) {
                brand.classList.add('is-compact');
                brand.classList.remove('is-minimal');
                tabBar.classList.add('is-compact');
            } else {
                brand.classList.add('is-compact', 'is-minimal');
                tabBar.classList.add('is-compact');
            }
        } else {
            const gap = 12;
            const numGaps = hasDropdown ? 2 : 1;
            const singleRowFullWidth = fullBrandWidth + dropdownComfortable + actionsWidth + (numGaps * gap);
            const singleRowCompactWidth = compactBrandWidth + dropdownMin + actionsWidth + (numGaps * gap);

            const compactThreshold = isCompactActive ? (singleRowFullWidth + 6) : singleRowFullWidth;
            const minimalThreshold = isMinimalActive ? (singleRowCompactWidth + 6) : singleRowCompactWidth;

            const nextCompact = containerWidth < compactThreshold;
            const nextMinimal = containerWidth < minimalThreshold;

            brand.classList.toggle('is-compact', nextCompact);
            brand.classList.toggle('is-minimal', nextMinimal);
        }
    };

    let resizeObserver = null;
    let lastWidth = -1;
    /** @type {number | null} */
    let layoutRafId = null;

    const scheduleLayout = () => {
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
            if (layoutRafId !== null) return;
            layoutRafId = window.requestAnimationFrame(() => {
                layoutRafId = null;
                updateLayout();
            });
        } else {
            updateLayout();
        }
    };

    if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver((entries) => {
            const width = entries[0]?.contentRect?.width;
            if (typeof width === 'number') {
                if (lastWidth < 0) {
                    lastWidth = width;
                    return;
                }
                if (Math.abs(width - lastWidth) > 1) {
                    lastWidth = width;
                    scheduleLayout();
                }
            }
        });
        resizeObserver.observe(inner);
    }

    scheduleLayout();

    return {
        updateLayout,
        resetCache,
        disconnect: () => {
            if (layoutRafId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
                window.cancelAnimationFrame(layoutRafId);
                layoutRafId = null;
            }
            if (resizeObserver) resizeObserver.disconnect();
        }
    };
}

/** @type {WeakMap<object, () => void>} */
const boundHeaderCleanups = new WeakMap();

/**
 * Master initialization entry point for the modular application header.
 *
 * @param {AppHeaderOptions} [options={}]
 * @returns {{
 *   destroy: () => void,
 *   updateLayout: () => void,
 *   resetCache: () => void
 * }}
 */
export function initAppHeader(options = {}) {
    if (typeof document === 'undefined') {
        return { destroy: () => {}, updateLayout: () => {}, resetCache: () => {} };
    }

    const header = (typeof options.headerElement === 'string'
        ? document.querySelector(options.headerElement)
        : options.headerElement)
        || queryFirst(document, ['.app-header', '.header-container', '.landing-header']);

    if (!header) {
        return { destroy: () => {}, updateLayout: () => {}, resetCache: () => {} };
    }

    if (boundHeaderCleanups.has(header)) {
        boundHeaderCleanups.get(header)?.();
    }

    const brandLink = /** @type {HTMLAnchorElement | null} */ (header.querySelector('.brand-title-link, .landing-brand'));
    const syncBrandLinkHref = () => {
        if (!brandLink) return;
        brandLink.href = buildLocalizedRouteHref('/', { lang: getLanguageFromPath() || 'en' });
    };
    syncBrandLinkHref();

    const headerCleanups = [];
    const cleanups = [];

    if (brandLink && typeof document.addEventListener === 'function') {
        const handleBrandLanguageChange = () => syncBrandLinkHref();
        document.addEventListener('languageChanged', handleBrandLanguageChange);
        const cleanupBrandLanguageSync = () => {
            if (typeof document.removeEventListener === 'function') {
                document.removeEventListener('languageChanged', handleBrandLanguageChange);
            }
        };
        headerCleanups.push(cleanupBrandLanguageSync);
        cleanups.push(cleanupBrandLanguageSync);
    }

    // Off-main-thread scroll sentinel elevation
    const cleanupScroll = initAppHeaderScrollObserver(/** @type {HTMLElement} */ (header));
    headerCleanups.push(cleanupScroll);
    cleanups.push(cleanupScroll);

    // Responsive geometry observer
    const geometry = observeAppHeaderLayout(/** @type {HTMLElement} */ (header), options);
    headerCleanups.push(geometry.disconnect);
    cleanups.push(geometry.disconnect);

    // Player dropdown interaction lifecycle
    const dropdown = queryFirst(header, ['.app-header__player-dropdown', '.player-dropdown-container']);
    if (dropdown && options.hasPlayerDropdown !== false) {
        const cleanupDropdown = initAppHeaderPlayerDropdownInteractions(/** @type {HTMLElement} */ (dropdown));
        headerCleanups.push(cleanupDropdown);
        cleanups.push(cleanupDropdown);
    }

    // Hamburger drawer binding
    if (options.bindDrawer === true) {
        const hamburger = queryFirst(header, ['#hamburger-btn', '#hamburger-button', '.app-header__hamburger', '.hamburger']);
        if (hamburger) {
            const drawerInstance = initNavigationDrawer({ buttonEl: /** @type {HTMLElement} */ (hamburger) });
            cleanups.push(() => drawerInstance.destroy());
        }
    }

    // Brand tools dropdown menu binding
    if (options.hasPill !== false) {
        const cleanupDropdown = initBrandToolsDropdown({ container: /** @type {HTMLElement} */ (header) });
        headerCleanups.push(cleanupDropdown);
        cleanups.push(cleanupDropdown);
    }

    // Global server maintenance/connectivity notice banner
    const cleanupMaintenanceBanner = initMaintenanceBanner(/** @type {HTMLElement} */ (header));
    headerCleanups.push(cleanupMaintenanceBanner);
    cleanups.push(cleanupMaintenanceBanner);

    const cleanupHeaderResources = () => {
        if (boundHeaderCleanups.get(header) === cleanupHeaderResources) {
            boundHeaderCleanups.delete(header);
        }
        headerCleanups.forEach(fn => {
            try { fn(); } catch (_) {}
        });
    };

    boundHeaderCleanups.set(header, cleanupHeaderResources);

    const instance = {
        updateLayout: geometry.updateLayout,
        resetCache: geometry.resetCache,
        destroy: () => {
            if (boundHeaderCleanups.get(header) === cleanupHeaderResources) {
                boundHeaderCleanups.delete(header);
            }
            cleanups.forEach(fn => {
                try { fn(); } catch (_) {}
            });
        }
    };

    return instance;
}
