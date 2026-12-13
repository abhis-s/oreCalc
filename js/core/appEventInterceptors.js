import { translate } from '../i18n/translator.js';

import { logger } from '../utils/logger.js';
import {
    closeModalAnimated,
    getTopDismissibleModal,
    isSelfManagedModal
} from '../utils/modalHistoryManager.js';

import { showChangelogModal } from '../components/changelog/changelogModal.js';
import { showCommitsModal } from '../components/changelog/commitsModal.js';
import { showAlert } from '../ui/noticeModal.js';
import { showToast } from '../ui/toast.js';
import { initExternalLinkCatcher } from '../components/common/externalLinkCatcher.js';
import '../services/hapticService.js';

/**
 * Handles module dynamic chunk loading errors with self-healing reload.
 * @param {any} err
 * @returns {boolean}
 */
function handleDynamicImportError(err) {
    if (typeof window !== 'undefined' && typeof window.handleChunkError === 'function') {
        return Boolean(window.handleChunkError(err));
    }
    const errorMsg = String(err?.message || err?.reason?.message || err?.reason || err || '');
    if (errorMsg.includes('dynamically imported module') || errorMsg.includes('Importing a module script failed')) {
        logger.warn('Dynamic import chunk missing due to app update. Triggering self-healing reload...');
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            return false;
        }
        const lastReload = Number(sessionStorage.getItem('orecalc_module_reload_triggered') || 0);
        const now = Date.now();
        if (!lastReload || (now - lastReload > 15000)) {
            sessionStorage.setItem('orecalc_module_reload_triggered', String(now));
            window.location.reload();
            return true;
        }
    }
    return false;
}

/**
 * Returns true for errors originating from browser-injected scripts (crypto wallets,
 * content scripts, browser extensions) rather than the app codebase.
 *
 * @param {ErrorEvent | PromiseRejectionEvent} event
 * @returns {boolean}
 */
function isInjectedScriptError(event) {
    // "Script error." is the browser's sanitized form of any cross-origin script error
    const msg = String(
        /** @type {ErrorEvent} */ (event).message ||
        /** @type {PromiseRejectionEvent} */ (event).reason?.message ||
        /** @type {PromiseRejectionEvent} */ (event).reason ||
        ''
    );
    if (msg === 'Script error.' || msg === 'Script error' || /ResizeObserver loop/i.test(msg)) return true;

    const stack = String(
        /** @type {ErrorEvent} */ (event).error?.stack ||
        /** @type {PromiseRejectionEvent} */ (event).reason?.stack ||
        ''
    );

    // Browser extension scripts (Chrome, Firefox, Safari, WebKit)
    if (/(chrome|moz|safari|webkit)-extension:\/\//i.test(msg) ||
        /(chrome|moz|safari|webkit)-extension:\/\//i.test(stack)) {
        return true;
    }

    // Known browser and wallet injections (Brave Wallet, MetaMask, Phantom, Solana, Coinbase, native bridges)
    if (/ethereum|solana|web3|phantom|trustwallet|coinbase|__gCrWeb/i.test(msg) ||
        /ethereum|solana|web3|phantom|trustwallet|coinbase|__gCrWeb/i.test(stack)) {
        return true;
    }

    // For ErrorEvent only — PromiseRejectionEvent has no filename/lineno
    if (event instanceof ErrorEvent) {
        const src = event.filename || '';

        // Browser extension scripts
        if (/^(chrome|moz|safari|webkit)-extension:\/\//i.test(src)) return true;

        // No source file — injected anonymous/inline code. App bundles always have a filename
        if (!src) return true;

        // Line 1 of the page document itself — browser-injected code runs at document scope with the page URL as filename
        // App bundles are always loaded as separate JS files and never fire from line 1 of the page
        if (event.lineno === 1) {
            const currentBase = (window.location.origin + window.location.pathname).replace(/\/+$/, '');
            const srcBase = src.split('?')[0].split('#')[0].replace(/\/+$/, '');
            if (!srcBase || srcBase === currentBase || srcBase === window.location.origin) {
                return true;
            }
        }
    }

    return false;
}

/**
 * Registers window error and unhandled rejection event boundaries.
 */
export function registerGlobalErrorBoundaries() {
    if (window.__APP_INITIALIZED__) return;
    window.__APP_INITIALIZED__ = true;
    window.isAppStartingUp = true;

    window.addEventListener('error', (event) => {
        if (isInjectedScriptError(event)) return;
        logger.error('Uncaught error:', event.error || event.message);
        if (handleDynamicImportError(event.error || event.message)) return;
        if (!window.__APP_LOADED_STATUS__) return;
        showAlert(translate('errors.unexpectedError'), 'status.error');
    });

    window.addEventListener('unhandledrejection', (event) => {
        if (isInjectedScriptError(event)) return;
        logger.error('Unhandled promise rejection:', event.reason);
        if (handleDynamicImportError(event.reason)) return;
        if (!window.__APP_LOADED_STATUS__) return;
        showAlert(translate('errors.unexpectedError'), 'status.error');
    });
}

/**
 * Checks if dialog interruptions should be suppressed.
 * @returns {boolean}
 */
export function isInterruptionRestricted() {
    if (window.isAppStartingUp) {
        return true;
    }
    const guidedSetupModal = document.getElementById('guided-setup-modal');
    if (guidedSetupModal && (guidedSetupModal.classList.contains('show') || /** @type {HTMLDialogElement} */ (guidedSetupModal).open)) {
        return true;
    }
    const tourTooltip = document.querySelector('.tour-tooltip');
    if (tourTooltip && /** @type {HTMLElement} */ (tourTooltip).style.display !== 'none' && /** @type {HTMLElement} */ (tourTooltip).style.opacity !== '0') {
        return true;
    }
    if (window.isTourPending || window.isTourRunning) {
        return true;
    }
    return false;
}

/**
 * Displays queued changelog or commit modals once interruptions are allowed.
 */
export function triggerPendingModals() {
    if (isInterruptionRestricted()) {
        return;
    }
    if (window.pendingChangelogContent) {
        const content = window.pendingChangelogContent;
        window.pendingChangelogContent = null;
        showChangelogModal(content);
    } else if (window.pendingCommits) {
        const commits = window.pendingCommits;
        window.pendingCommits = null;
        showCommitsModal(commits);
    }
}

const boundInterceptorDocs = new WeakSet();

/**
 * Attaches global modal backdrop dismissals, Escape key handler, and external link confirmations.
 */
export function initializeGlobalInterceptors() {
    if (typeof document === 'undefined' || boundInterceptorDocs.has(document)) return;
    boundInterceptorDocs.add(document);

    document.addEventListener('click', (e) => {
        const target = /** @type {HTMLElement|null} */ (e.target);
        if (!target || typeof target.closest !== 'function' || typeof target.classList?.contains !== 'function') return;
        if (target.closest('#close-update-modal-btn')) {
            const modal = document.getElementById('update-available-modal');
            if (modal) {
                closeModalAnimated(modal);
            }
            return;
        }

        if (target.classList?.contains('modal') || target.id === 'overlay' || (target.tagName === 'DIALOG' && target.classList?.contains('modal'))) {
            const openModals = typeof document.querySelectorAll === 'function'
                ? Array.from(document.querySelectorAll('.modal.show, dialog.modal[open]'))
                : [];

            if (isSelfManagedModal(target)) {
                return;
            }
            if (target.id === 'overlay' && openModals.some(isSelfManagedModal)) {
                return;
            }

            if (target.classList.contains('modal') || target.tagName === 'DIALOG') {
                closeModalAnimated(target);
            } else if (target.id === 'overlay') {
                openModals.forEach(m => closeModalAnimated(m));
            }
        }
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' || event.key === 'Esc') {
            const loadFailureScreen = document.getElementById('load-failure-screen');
            if (loadFailureScreen && !loadFailureScreen.hidden) return;

            const activeModal = getTopDismissibleModal();
            if (activeModal && !activeModal.classList.contains('closing')) {
                closeModalAnimated(activeModal);
                return;
            }

            const drawer = document.querySelector('.navigation-drawer, #navigation-drawer, #nav-drawer');
            if (drawer && (drawer.classList.contains('open') || /** @type {HTMLDialogElement} */ (drawer).open || (typeof drawer.hasAttribute === 'function' && drawer.hasAttribute('open')))) {
                const hamburger = /** @type {HTMLElement|null} */ (document.querySelector('#hamburger-btn, #hamburger-button, .app-header__hamburger, .hamburger, [data-drawer-trigger]'));
                if (hamburger) {
                    hamburger.click();
                    hamburger.focus();
                } else {
                    const closeBtn = drawer.querySelector('.drawer-close, [data-action="close"], .navigation-drawer__close');
                    if (closeBtn) {
                        /** @type {HTMLElement} */ (closeBtn).click();
                    } else {
                        drawer.classList.remove('open');
                        const overlay = document.querySelector('.drawer-overlay, #drawer-overlay, .navigation-drawer__overlay');
                        if (overlay) overlay.classList.remove('show');
                        document.body?.classList.remove('open-drawer');
                        if (typeof /** @type {HTMLDialogElement} */ (drawer).close === 'function' && /** @type {HTMLDialogElement} */ (drawer).open) {
                            try { /** @type {HTMLDialogElement} */ (drawer).close(); } catch (e) {}
                        }
                    }
                }
                return;
            }

            const mainFab = document.getElementById('main-fab');
            if (mainFab && mainFab.classList.contains('is-active')) {
                mainFab.click();
                mainFab.focus();
            }
        }
    });

    document.addEventListener('input-validation-message', (event) => {
        const customEvent = /** @type {CustomEvent} */ (event);
        const { message, type } = customEvent.detail || {};
        if (message) {
            showToast(message, type || 'warning');
        }
    });

    initExternalLinkCatcher();
}
