import { translate } from '../../i18n/translator.js';
import { showUpdateModal } from '../modals/updateModal.js';
import { dom } from '../../dom/domElements.js';
import { initNavigationDrawer } from '../common/navigationDrawer.js';

/** @type {ReturnType<typeof initNavigationDrawer> | null} */
let drawerInstance = null;

/**
 * Closes the mobile navigation drawer dialog, resets body scroll locks, and updates ARIA state.
 */
function closeNavigationDrawer() {
    if (drawerInstance) {
        drawerInstance.close();
        return;
    }
    const drawer = dom.drawer?.drawer;
    const overlay = dom.drawer?.overlay;
    if (!drawer) return;
    drawer.classList.remove('open');
    if (overlay) overlay.classList.remove('show');
    document.body?.classList.remove('open-drawer');
    if (typeof drawer.close === 'function' && drawer.open) {
        try { drawer.close(); } catch (e) {}
    }
    if (dom.drawer?.button) {
        dom.drawer.button.setAttribute('aria-expanded', 'false');
    }
}

/**
 * Handles tab, secondary action, and modal link selection inside the drawer.
 *
 * @param {MouseEvent | KeyboardEvent} event
 * @param {HTMLElement} target
 */
function handleDrawerItemClick(event, target) {
    const tab = target.closest('.navigation-drawer__tab');
    if (tab && !tab.classList.contains('secondary-tab')) {
        if (tab.dataset.tab === 'settings' && tab.classList.contains('update-pending') && window.__WB__) {
            showUpdateModal(window.__WB__);
        }
        // Defer closing when navigationDrawerDisplay owns delegated tab switching so history cleanup runs before drawer close
        if (!target.closest('.navigation-drawer')?.dataset?.hasDelegatedClicks) {
            closeNavigationDrawer();
        }
    }
}

/**
 * Initializes navigation drawer event listeners, mobile swipe drawer interactions, and overlay bindings.
 */
export function initializeNavigation() {
    if (drawerInstance) {
        drawerInstance.destroy();
        drawerInstance = null;
    }

    const drawerEl = dom.drawer?.drawer || document.getElementById('navigation-drawer') || document.querySelector('.navigation-drawer');
    const overlayEl = dom.drawer?.overlay || document.querySelector('.navigation-drawer__overlay');
    const buttonEl = dom.drawer?.button || document.getElementById('hamburger-btn') || document.getElementById('hamburger-button') || document.querySelector('.app-header__hamburger, .hamburger');
    const closeEl = dom.drawer?.close || drawerEl?.querySelector('.navigation-drawer__close') || null;

    if (!buttonEl) {
        console.error('Hamburger element not found in dom.drawer!');
    }

    if (!drawerEl) {
        console.error('Navigation drawer element not found in dom.drawer!');
    }

    drawerInstance = initNavigationDrawer({
        drawerEl,
        overlayEl,
        buttonEl,
        closeEl,
        subtitle: translate('app.title') || 'Ore Calculator',
        onItemClick: (event, tab) => handleDrawerItemClick(event, tab)
    });
}
