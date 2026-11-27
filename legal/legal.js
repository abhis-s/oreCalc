// Standalone Legal & Policy Page Client Controller
// Manages dark/light theme switching, button accessibility states, and iframe message sync.
const MOON_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>';
const SUN_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>';

/**
 * Retrieves the active data-theme from the html root element.
 * @returns {string} 'dark' | 'light'
 */
function getLegalTheme() {
    return document.documentElement.getAttribute('data-theme') || 'dark';
}

/**
 * Updates document theme and syncs toggle button presentation.
 * @param {string} newTheme - 'dark' | 'light'
 */
function updateLegalTheme(newTheme) {
    document.documentElement.setAttribute('data-theme', newTheme);
    document.documentElement.style.colorScheme = newTheme;
    const themeBtn = document.getElementById('theme-toggle-btn');
    if (themeBtn) {
        const isLight = newTheme === 'light';
        themeBtn.innerHTML = isLight ? MOON_ICON : SUN_ICON;
        themeBtn.setAttribute('aria-label', isLight ? 'Switch to Dark Mode' : 'Switch to Light Mode');
    }
}

window.addEventListener('message', (event) => {
    if (event.origin !== window.location.origin) return;
    const payload = event.data;
    if (payload && payload.type === 'theme-toggle' && (payload.theme === 'light' || payload.theme === 'dark')) {
        updateLegalTheme(payload.theme);
    }
});

document.addEventListener('DOMContentLoaded', () => {
    const themeBtn = document.getElementById('theme-toggle-btn');

    // Sync button initial state with active theme
    updateLegalTheme(getLegalTheme());

    if (themeBtn) {
        themeBtn.addEventListener('click', () => {
            const currentTheme = getLegalTheme();
            const newTheme = currentTheme === 'light' ? 'dark' : 'light';
            updateLegalTheme(newTheme);
        });
    }

    // Referrer-aware and opener-aware back navigation
    const backLink = document.querySelector('.back-link');
    if (backLink) {
        backLink.addEventListener('click', (e) => {
            // Restore focus to opener tab when spawned from in-app link
            if (window.opener && !window.opener.closed) {
                e.preventDefault();
                try {
                    window.opener.focus();
                } catch (_) {}
                window.close();
                setTimeout(() => {
                    if (!document.hidden) window.location.href = '/';
                }, 300);
                return;
            }

            // Return to previous page when internal history exists on the same origin
            if (window.history.length > 1 && document.referrer) {
                try {
                    const referrerUrl = new URL(document.referrer);
                    if (referrerUrl.origin === window.location.origin) {
                        e.preventDefault();
                        window.history.back();
                        return;
                    }
                } catch (_) {}
            }

            // Close tab on standalone launch or fall back to home route
            if (window.history.length <= 1) {
                e.preventDefault();
                window.close();
                setTimeout(() => {
                    if (!document.hidden) window.location.href = '/';
                }, 300);
            }
        });
    }

    // Automatically mark and disable the active footer link corresponding to the current route
    function syncActiveFooterLinks() {
        const normalize = (path) => path.replace(/^\/(de|tr|zh)(\/|$)/, '/').replace(/\/+$/, '') || '/';
        const currentPath = normalize(window.location.pathname);

        const links = document.querySelectorAll('.footer__link[href]');
        for (const link of links) {
            const href = link.getAttribute('href') || '';
            const linkPath = normalize(href);
            if (currentPath === linkPath) {
                link.classList.add('is-active');
                link.setAttribute('aria-current', 'page');
                link.removeAttribute('href');
            }
        }
    }

    syncActiveFooterLinks();

    // Dynamically suppress separators before links that wrap onto a new line
    function updateLegalSeparators() {
        const linksContainer = document.querySelector('.footer__links');
        if (!linksContainer) return;
        const seps = linksContainer.querySelectorAll('.footer__sep');
        const links = linksContainer.querySelectorAll('.footer__link');
        let lastTop = -1;
        links.forEach((link, idx) => {
            const top = link.offsetTop;
            if (idx > 0 && Math.abs(top - lastTop) > 2) {
                if (seps[idx - 1]) seps[idx - 1].hidden = true;
            } else if (idx > 0 && seps[idx - 1]) {
                seps[idx - 1].hidden = false;
            }
            lastTop = top;
        });
    }

    const footerLinksContainer = document.querySelector('.footer__links');
    if (footerLinksContainer) {
        updateLegalSeparators();
        if (typeof ResizeObserver !== 'undefined') {
            let rafId = null;
            const ro = new ResizeObserver(() => {
                if (typeof cancelAnimationFrame === 'function' && rafId) {
                    cancelAnimationFrame(rafId);
                }
                if (typeof requestAnimationFrame === 'function') {
                    rafId = requestAnimationFrame(updateLegalSeparators);
                } else {
                    updateLegalSeparators();
                }
            });
            ro.observe(footerLinksContainer);
        }
    }

    const copyrightEl = document.querySelector('.footer__copyright');
    if (copyrightEl) {
        const currentYear = new Date().getFullYear();
        const yearRange = currentYear > 2025 ? `2025-${currentYear}` : '2025';
        copyrightEl.innerHTML = `&copy; ${yearRange} ClashCalc. All rights reserved.`;
    }

    // Standalone tactile micro-haptics for legal pages
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        document.addEventListener('pointerdown', (e) => {
            const target = e.target?.closest?.('button, summary, [role="button"], a.btn, a.button, a.back-link');
            if (target && !target.disabled && !target.classList?.contains('disabled')) {
                try {
                    navigator.vibrate(6);
                } catch (_) {}
            }
        }, { passive: true });
    }
});
