/**
 * Queries and caches DOM element references for navigation tabs and drawer.
 *
 * @returns {Record<string, any>} Navigation DOM element references.
 */
export function getNavigationDOMElements() {
    return {
        tabs: {
            buttons: document.querySelectorAll('.app-header__tab, .tab-button, .nav-button, .navigation-drawer__tab'),
            contents: document.querySelectorAll('.tab-content'),
        },
        drawer: {
            button: document.getElementById('hamburger-btn') || document.getElementById('hamburger-button') || document.querySelector('.app-header__hamburger, .hamburger'),
            drawer: document.querySelector('.navigation-drawer'),
            close: document.querySelector('.navigation-drawer__close'),
            tabs: document.querySelectorAll('.navigation-drawer__tab'),
        },
    };
}
