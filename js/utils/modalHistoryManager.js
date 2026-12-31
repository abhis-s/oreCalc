/**
 * Universal Mobile Back Button, Accessibility (a11y) & Modal History Manager
 * - Intercepts Android hardware back button, iOS back swipe gestures, and browser back buttons.
 * - Coordinates with modalFocusManager for WAI-ARIA dialog semantics and focus trapping.
 * - Restores keyboard focus to the opening trigger button upon modal dismissal.
 * - Provides universal Escape key modal dismissal.
 */

import { MOTION_DURATION_EXIT_MS } from '../core/constants.js';
import {
    consumeHelpPopoverEscapeDismissal,
    hideCardHelpPopover,
    isCardHelpPopoverOpen
} from './cardHelpPopover.js';
import { hideOpenInputPopovers } from './inputPopoverPositioner.js';
import { trapFocus, ensureModalAriaSemantics, getInitialModalFocusTarget } from './modalFocusManager.js';

let modalStack = [];
let isPoppingForClose = false;
let isModalPopping = false;
let suppressHistoryPop = false;
/** @type {ReturnType<typeof setTimeout> | null} */
let suppressHistoryPopTimer = null;
/** @type {Promise<void> | null} */
let pendingDrawerClosePromise = null;
/** @type {WeakMap<HTMLElement, () => boolean | Promise<boolean>>} */
const modalBeforeCloseGuards = new WeakMap();
/** @type {WeakMap<HTMLElement, Promise<boolean>>} */
const pendingDismissGuards = new WeakMap();

/**
 * Focuses an element without unexpectedly scrolling its container or the page.
 * Falls back to standard focus() in environments that ignore FocusOptions.
 * @param {HTMLElement | any} el
 */
function focusWithoutScroll(el) {
    if (!el || typeof el.focus !== 'function') return;
    try {
        el.focus({ preventScroll: true });
    } catch {
        el.focus();
    }
}

/**
 * Returns true when an element represents the navigation drawer.
 * @param {Element | null | undefined} el
 * @returns {boolean}
 */
function isNavigationDrawerElement(el) {
    if (!el) return false;
    return el.id === 'nav-drawer' ||
        el.id === 'navigation-drawer' ||
        Boolean(el.classList?.contains('nav-drawer')) ||
        Boolean(el.classList?.contains('navigation-drawer'));
}

/**
 * Returns true when the user has requested reduced motion.
 * @returns {boolean}
 */
function prefersReducedMotion() {
    return Boolean(
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
}

/**
 * Waits for an in-flight animated navigation drawer dismissal initiated for route navigation.
 * Resolves immediately when no drawer close animation is pending.
 * @returns {Promise<void>}
 */
export async function waitForPendingDrawerClose() {
    if (pendingDrawerClosePromise) {
        await pendingDrawerClosePromise;
    }
}

function scheduleReleaseSuppressHistoryPop(delayMs) {
    if (suppressHistoryPopTimer !== null) {
        clearTimeout(suppressHistoryPopTimer);
    }
    suppressHistoryPopTimer = setTimeout(() => {
        suppressHistoryPopTimer = null;
        suppressHistoryPop = false;
    }, delayMs);
}

/**
 * Checks if automated modal or prompt interruptions should be suppressed due to
 * startup loading, guided onboarding, or an active product tour.
 *
 * @param {{ checkStartup?: boolean, checkTourFlags?: boolean }} [options={}]
 * @returns {boolean}
 */
export function isInterruptionRestricted({ checkStartup = true, checkTourFlags = true } = {}) {
    if (checkStartup && typeof window !== 'undefined' && window.isAppStartingUp) {
        return true;
    }
    if (typeof document === 'undefined') {
        return false;
    }
    const guidedSetupModal = /** @type {HTMLDialogElement | HTMLElement | null} */ (
        document.getElementById('guided-setup-modal')
    );
    if (guidedSetupModal && (guidedSetupModal.classList?.contains('show') || /** @type {HTMLDialogElement} */ (guidedSetupModal).open)) {
        return true;
    }
    const tourTooltip = /** @type {HTMLElement | null} */ (document.querySelector('.tour-tooltip'));
    if (tourTooltip && tourTooltip.style.display !== 'none' && tourTooltip.style.opacity !== '0') {
        return true;
    }
    if (checkTourFlags && typeof window !== 'undefined' && (window.isTourPending || window.isTourRunning)) {
        return true;
    }
    return false;
}

/**
 * Registers an idempotent close lifecycle listener invoked once per dismissal cycle
 * across native `'close'` and animated `'modalClosed'` events.
 *
 * @param {HTMLElement | HTMLDialogElement | string | null | undefined} modalOrId
 * @param {(event: Event) => void} handler
 * @returns {() => void} Unsubscribe cleanup callback.
 */
export function onModalClose(modalOrId, handler) {
    const modal = typeof modalOrId === 'string' && typeof document !== 'undefined'
        ? document.getElementById(modalOrId)
        : /** @type {Element | null | undefined} */ (modalOrId);
    if (!modal || typeof modal.addEventListener !== 'function' || typeof handler !== 'function') {
        return () => {};
    }

    let handledNativeClose = false;
    const handleLifecycleEvent = (event) => {
        if (event.type === 'modalClosed' && handledNativeClose) {
            handledNativeClose = false;
            return;
        }
        if (event.type === 'close') {
            handledNativeClose = true;
            queueMicrotask(() => {
                handledNativeClose = false;
            });
        }
        handler(event);
    };

    modal.addEventListener('close', handleLifecycleEvent);
    modal.addEventListener('modalClosed', handleLifecycleEvent);

    return () => {
        modal.removeEventListener('close', handleLifecycleEvent);
        modal.removeEventListener('modalClosed', handleLifecycleEvent);
    };
}

/**
 * Returns true for dialogs that manage their own backdrop and Escape dismissal lifecycle.
 * @param {Element | null | undefined} modal
 * @returns {boolean}
 */
export function isSelfManagedModal(modal) {
    const id = modal?.id;
    return id === 'guided-setup-modal' || id === 'notice-modal';
}

/**
 * Returns currently open modal elements in DOM order.
 * @returns {HTMLElement[]}
 */
function getOpenModalElements() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') {
        return [];
    }
    return /** @type {HTMLElement[]} */ (Array.from(document.querySelectorAll('.modal.show, dialog.modal[open]')));
}

/**
 * Resolves the topmost open modal eligible for global Escape/backdrop dismissal.
 * Yields completely when a self-managed dialog (#guided-setup-modal or #notice-modal) is open.
 * @returns {HTMLElement | null}
 */
export function getTopDismissibleModal() {
    const openModals = getOpenModalElements();
    if (openModals.length > 0) {
        if (openModals.some(isSelfManagedModal)) return null;
        return openModals.at(-1) || null;
    }
    if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
        const fallback = /** @type {HTMLElement | null} */ (
            document.querySelector('.modal.show:not(#guided-setup-modal):not(#notice-modal), dialog.modal[open]:not(#guided-setup-modal):not(#notice-modal)')
        );
        return fallback;
    }
    return null;
}

/**
 * Indicates whether a popstate event was triggered by modal/drawer closure or trapped by an active modal.
 * @returns {boolean}
 */
export function isModalHistoryPopping() {
    return isPoppingForClose || isModalPopping;
}

/**
 * Programmatically opens a modal dialog, invoking showModal() on native <dialog>
 * elements, attaching top-layer focus trap, and managing browser history state.
 *
 * @param {HTMLElement | string} modalOrId - Modal element or element ID string.
 * @param {Object} [options] - Optional configuration options.
 */
export function openModal(modalOrId, options = {}) {
    hideCardHelpPopover();
    const modal = typeof modalOrId === 'string' ? document.getElementById(modalOrId) : modalOrId;
    if (!modal) return;

    if (typeof options.beforeClose === 'function') {
        modalBeforeCloseGuards.set(modal, options.beforeClose);
    } else {
        modalBeforeCloseGuards.delete(modal);
    }

    const initialTarget = getInitialModalFocusTarget(modal);
    if (initialTarget && initialTarget !== modal && typeof initialTarget.setAttribute === 'function') {
        initialTarget.setAttribute('autofocus', '');
    }

    if (typeof modal.showModal === 'function' && !modal.open) {
        try {
            modal.showModal();
        } catch (err) {
            // Fallback if unsupported or already showing in non-standard environment
        }
    }

    modal.classList.add('show');
    handleModalStateChange(modal, true, options);
}

/**
 * Defers modal transition callbacks until any pending history.back() popstate settles so
 * opening a successor modal does not have its state popped by the closing modal's async popstate.
 * @param {(() => void) | undefined} callback
 */
function invokeCallbackAfterHistorySettle(callback) {
    if (typeof callback !== 'function') return;
    if (isPoppingForClose && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        let settled = false;
        let fallbackTimer = null;
        const finish = () => {
            if (settled) return;
            settled = true;
            if (fallbackTimer) {
                clearTimeout(fallbackTimer);
                fallbackTimer = null;
            }
            if (typeof window.removeEventListener === 'function') {
                window.removeEventListener('popstate', finish);
            }
            callback();
        };
        window.addEventListener('popstate', finish);
        fallbackTimer = setTimeout(finish, 80);
        return;
    }
    callback();
}

/**
 * Resolves any registered beforeClose guard synchronously or asynchronously without stacking prompts.
 * @param {HTMLElement|HTMLDialogElement|any} modal
 * @param {(allowed: boolean) => void} onDecision
 * @returns {boolean} True when a guard is already in flight and the request was ignored.
 */
function evaluateDismissGuard(modal, onDecision) {
    if (pendingDismissGuards.has(modal)) return true;

    const guard = modalBeforeCloseGuards.get(modal);
    if (typeof guard !== 'function') {
        onDecision(true);
        return false;
    }

    let guardResult;
    try {
        guardResult = guard();
    } catch {
        onDecision(false);
        return false;
    }

    if (guardResult && typeof /** @type {Promise<boolean>} */ (guardResult).then === 'function') {
        const guardPromise = Promise.resolve(guardResult)
            .then((allowed) => allowed !== false)
            .catch(() => false)
            .finally(() => {
                if (pendingDismissGuards.get(modal) === guardPromise) {
                    pendingDismissGuards.delete(modal);
                }
            });
        pendingDismissGuards.set(modal, guardPromise);
        guardPromise.then(onDecision);
        return false;
    }

    onDecision(guardResult !== false);
    return false;
}

/**
 * Restores a pushed modal history entry when a guarded Back navigation is cancelled.
 * @param {{ element?: any, stateId?: string, wasPushed?: boolean }} item
 */
function restoreModalHistoryEntry(item) {
    if (item?.wasPushed && typeof window !== 'undefined' && window.history?.pushState && window.history.state?.modalStateId !== item.stateId) {
        const baseState = (window.history.state && typeof window.history.state === 'object') ? { ...window.history.state } : {};
        window.history.pushState({ ...baseState, modalStateId: item.stateId }, '');
    }
}

/**
 * Animates modal dialog closure with smooth scale/fade exit transitions before removing DOM state.
 * Runs any optional beforeClose guard unless `options.force` is true.
 * @param {HTMLElement|HTMLDialogElement|string|any} modalOrId - Target modal element or ID string.
 * @param {() => void} [callback] - Optional completion callback executed after exit animation finishes.
 * @param {{ force?: boolean }} [options] - Optional closure flags.
 */
export function closeModalAnimated(modalOrId, callback, options = {}) {
    const modal = typeof modalOrId === 'string' ? document.getElementById(modalOrId) : modalOrId;
    if (!modal) return;
    if (options.force) {
        performCloseModalAnimated(modal, callback);
        return;
    }

    evaluateDismissGuard(modal, (allowed) => {
        const isOpen = modal.isConnected !== false && (modal.classList?.contains('show') || modal.open);
        if (!allowed || !isOpen || modal.classList?.contains('closing')) {
            if (!allowed && isOpen && typeof document !== 'undefined' && !modal.contains(document.activeElement)) {
                focusWithoutScroll(getInitialModalFocusTarget(modal));
            }
            return;
        }
        performCloseModalAnimated(modal, callback);
    });
}

/**
 * Executes modal dismissal animation and cleanup without checking close guards.
 * @param {HTMLElement|HTMLDialogElement|any} modal
 * @param {() => void} [callback]
 */
function performCloseModalAnimated(modal, callback) {
    if (!modal) return;
    hideOpenInputPopovers(document);
    if (modal.id === 'guided-setup-modal' || modal.classList.contains('guided-setup-modal-content')) {
        modal.classList.remove('show', 'active', 'open', 'closing');
        if (typeof modal.close === 'function' && modal.open) {
            try {
                modal.close();
            } catch (err) {}
        }
        const visibleModals = document.querySelectorAll('.modal.show, dialog.modal[open]');
        if (visibleModals.length === 0) {
            const overlay = document.getElementById('overlay');
            if (overlay) {
                overlay.classList.remove('show', 'active', 'closing');
                overlay.style.opacity = '';
            }
        }
        handleModalStateChange(modal, false);
        if (typeof modal.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
            modal.dispatchEvent(new CustomEvent('modalClosed', { bubbles: true }));
        }
        invokeCallbackAfterHistorySettle(callback);
        return;
    }
    if (modal.classList.contains('closing')) return;

    const isDrawer = isNavigationDrawerElement(modal);

    if (isDrawer) {
        const hamburger = typeof document !== 'undefined'
            ? document.querySelector('#hamburger-btn, #hamburger-button, .app-header__hamburger, .hamburger')
            : null;
        if (hamburger) {
            hamburger.setAttribute('aria-expanded', 'false');
        }
    }

    if (modal._closingTimer) {
        clearTimeout(modal._closingTimer);
        modal._closingTimer = null;
    }

    const finishClose = () => {
        modal._closingTimer = null;
        hideOpenInputPopovers(document);
        modal.classList.remove('show', 'active', 'open', 'closing');
        if (typeof modal.querySelectorAll === 'function') {
            modal.querySelectorAll('[autofocus]').forEach((el) => {
                el.removeAttribute('autofocus');
            });
        }
        if (typeof modal.close === 'function' && modal.open) {
            try {
                modal.close();
            } catch (err) {}
        }

        if (isDrawer) {
            document.body?.classList?.remove('open-drawer');
            modal.style.transform = '';
        }

        if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
            const visibleModals = document.querySelectorAll('.modal.show, .dialog-overlay.show, dialog.modal[open], dialog.navigation-drawer[open]');
            if (visibleModals.length === 0) {
                const overlayEl = document.getElementById('overlay');
                if (overlayEl) {
                    overlayEl.classList.remove('show', 'active', 'closing');
                    overlayEl.style.opacity = '';
                }
            }
        }
        handleModalStateChange(modal, false);
        if (typeof modal.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
            modal.dispatchEvent(new CustomEvent('modalClosed', { bubbles: true }));
        }
        invokeCallbackAfterHistorySettle(callback);
    };

    if (prefersReducedMotion()) {
        finishClose();
        return;
    }

    modal.classList.add('closing');
    const overlay = document.getElementById('overlay');
    if (overlay && modal.classList.contains('modal')) {
        overlay.classList.add('closing');
    }

    modal._closingTimer = setTimeout(finishClose, MOTION_DURATION_EXIT_MS);
}

function closeTargetModal(item) {
    if (!item || !item.element) return;

    const el = item.element;
    try {
        if (typeof item.closeFn === 'function') {
            item.closeFn();
        } else {
            closeModalAnimated(el);
        }
    } catch (err) {
        console.warn('[ModalHistoryManager] Error closing modal on back navigation:', err);
    }
}

function handleGuardedPopstate(topModal) {
    const el = topModal?.element;
    if (!el) return;
    const alreadyInFlight = evaluateDismissGuard(el, (allowed) => {
        const isOpen = el.isConnected !== false && (el.classList?.contains('show') || el.open);
        if (!allowed) {
            if (isOpen) {
                restoreModalHistoryEntry(topModal);
                if (typeof document !== 'undefined' && !el.contains(document.activeElement)) {
                    focusWithoutScroll(getInitialModalFocusTarget(el));
                }
            }
            return;
        }
        const idx = modalStack.indexOf(topModal);
        if (idx !== -1) modalStack.splice(idx, 1);
        if (typeof topModal.closeFn === 'function') {
            closeTargetModal(topModal);
        } else {
            performCloseModalAnimated(el);
        }
    });
    if (alreadyInFlight) restoreModalHistoryEntry(topModal);
}

const boundHistoryDocs = new WeakSet();
/** @type {MutationObserver | null} */
let activeHistoryObserver = null;

/**
 * Observes a modal or drawer element for class and open attribute changes.
 * @param {any} el
 */
function observeModalTarget(el) {
    if (!el || el.__historyObserverAttached || el.id === 'guided-setup-modal' || el.id === 'notice-modal') return;
    el.__historyObserverAttached = true;

    ensureModalAriaSemantics(el, false);

    if (typeof el.addEventListener === 'function') {
        // Native cancel event listener (fired on Escape key in native dialogs)
        el.addEventListener('cancel', (e) => {
            e.preventDefault();
            if (isCardHelpPopoverOpen() || consumeHelpPopoverEscapeDismissal()) {
                hideCardHelpPopover();
                return;
            }
            if (el.id === 'guided-setup-modal' || el.id === 'notice-modal') return;
            closeModalAnimated(el);
        });

        // Native backdrop click listener: clicks on the <dialog> element itself (outside .modal-content)
        el.addEventListener('click', (e) => {
            if (e.target === el) {
                if (el.id === 'guided-setup-modal' || el.id === 'notice-modal') return;
                closeModalAnimated(el);
            }
        });
    }

    if (activeHistoryObserver && typeof activeHistoryObserver.observe === 'function') {
        activeHistoryObserver.observe(el, {
            attributes: true,
            attributeFilter: ['class', 'open']
        });
    }
}

/**
 * Initializes browser history stack integration and popstate listeners for nested modal dialogs.
 */
export function initializeModalHistoryManager() {
    if (typeof document === 'undefined') return;

    if (!boundHistoryDocs.has(document)) {
        boundHistoryDocs.add(document);

        // Smoothly animate modal dismiss when close/cancel/X buttons are clicked
        document.addEventListener('click', (e) => {
            const closeBtn = e.target?.closest?.('.close-button, .modal__close-btn, .dialog__close-btn, [data-action="close"], [data-modal-dismiss]');
            if (!closeBtn) return;

            const modal = closeBtn.closest('.modal, dialog, .dialog-overlay');
            const isOpen = modal && (modal.classList.contains('show') || modal.open);
            if (modal && modal.id !== 'guided-setup-modal' && modal.id !== 'notice-modal' && isOpen && !modal.classList.contains('closing')) {
                closeModalAnimated(modal);
            }
        });

        // Escape key modal dismissal fallback for standard DOM elements
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' || e.key === 'Esc') {
                const loadFailureScreen = document.getElementById('load-failure-screen');
                if (loadFailureScreen && !loadFailureScreen.hidden) {
                    return;
                }
                if (getOpenModalElements().some(isSelfManagedModal)) {
                    return;
                }
                if (modalStack.length > 0) {
                    const topModal = modalStack.at(-1);
                    if (topModal && topModal.element && !isSelfManagedModal(topModal.element)) {
                        closeTargetModal(topModal);
                        return;
                    }
                }
                const fallbackModal = getTopDismissibleModal();
                if (fallbackModal && !fallbackModal.classList?.contains('closing')) {
                    closeModalAnimated(fallbackModal);
                }
            }
        });

        // Intercept back navigation gestures & buttons
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            window.addEventListener('popstate', () => {
                if (isPoppingForClose) {
                    queueMicrotask(() => {
                        isPoppingForClose = false;
                    });
                    return;
                }

                if (modalStack.length > 0) {
                    isModalPopping = true;
                    queueMicrotask(() => {
                        isModalPopping = false;
                    });
                    const topModal = modalStack.at(-1);
                    if (topModal?.element && modalBeforeCloseGuards.has(topModal.element)) {
                        handleGuardedPopstate(topModal);
                    } else {
                        modalStack.pop();
                        closeTargetModal(topModal);
                    }
                }
            });
        }

        // Observe body & document tree for modal/drawer visibility changes
        if (typeof MutationObserver !== 'undefined') {
            activeHistoryObserver = new MutationObserver((mutations) => {
                mutations.forEach((mutation) => {
                    if (mutation.type === 'childList' && mutation.addedNodes) {
                        mutation.addedNodes.forEach((node) => {
                            if (node.nodeType === 1) { // Node.ELEMENT_NODE
                                if (node.matches && (node.matches('dialog, .modal, .dialog-overlay, .nav-drawer, .navigation-drawer') || node.id === 'level-select-modal')) {
                                    observeModalTarget(node);
                                }
                                if (node.querySelectorAll) {
                                    const nestedModals = node.querySelectorAll('dialog, .modal, .dialog-overlay, .nav-drawer, .navigation-drawer');
                                    nestedModals.forEach(observeModalTarget);
                                }
                            }
                        });
                        return;
                    }

                    const target = /** @type {any} */ (mutation.target);

                    // Target check: modals, dialog overlays, side drawer (excluding guided-setup-modal and notice-modal)
                    const isModal = ((target.classList.contains('modal') || target.tagName === 'DIALOG') && target.id !== 'guided-setup-modal' && target.id !== 'notice-modal') ||
                                    target.classList.contains('dialog-overlay') ||
                                    target.classList.contains('nav-drawer') ||
                                    target.classList.contains('navigation-drawer') ||
                                    target.id === 'nav-drawer' ||
                                    target.id === 'navigation-drawer' ||
                                    target.id === 'priority-list-modal' ||
                                    target.id === 'equipment-details-modal' ||
                                    target.id === 'changelog-modal' ||
                                    target.id === 'commits-modal' ||
                                    target.id === 'app-settings-modal' ||
                                    target.id === 'star-bonus-multiplier-modal';

                    if (isModal && target.id !== 'guided-setup-modal' && target.id !== 'notice-modal') {
                        const isOpen = (target.classList.contains('show') ||
                                       target.classList.contains('open') ||
                                       target.classList.contains('active') ||
                                       Boolean(target.open || (typeof target.hasAttribute === 'function' && target.hasAttribute('open')))) &&
                                       !target.classList.contains('closing');

                        handleModalStateChange(target, isOpen);
                    }
                });
            });

            if (document.body) {
                activeHistoryObserver.observe(document.body, {
                    attributes: true,
                    attributeFilter: ['class'],
                    childList: true
                });
            }
        }
    }

    if (typeof document.querySelectorAll === 'function') {
        const initialTargets = document.querySelectorAll('dialog:not(#guided-setup-modal):not(#notice-modal), .modal:not(#guided-setup-modal):not(#notice-modal), .dialog-overlay, .nav-drawer, .navigation-drawer, #nav-drawer, #navigation-drawer, #priority-list-modal, #equipment-details-modal, #changelog-modal, #commits-modal, #app-settings-modal, #star-bonus-multiplier-modal');
        initialTargets.forEach(observeModalTarget);
    }
}

/**
 * Synchronizes browser history stack entries and focus trapping when a modal opens or closes.
 * @param {HTMLElement|HTMLDialogElement|any} element - Modal dialog DOM element.
 * @param {boolean} isOpen - True if opening, false if closing.
 * @param {Record<string, any>} [options={}] - Configuration options for close callbacks and focus restore targets.
 */
function handleModalStateChange(element, isOpen, options = {}) {
    if (!element) return;
    if (element.id === 'guided-setup-modal' || element.id === 'notice-modal') {
        // Guided setup and notice modal (confirm/alert) are exempted from history back popping
        return;
    }

    const existingIndex = modalStack.findIndex(item => item.element === element);

    if (isOpen) {
        if (existingIndex !== -1) {
            return;
        }

        if (isNavigationDrawerElement(element)) {
            pendingDrawerClosePromise = null;
        }
        if (element._closingTimer) {
            clearTimeout(element._closingTimer);
            element._closingTimer = null;
        }
        if (element.classList && typeof element.classList.contains === 'function' && element.classList.contains('closing')) {
            element.classList.remove('closing');
        }

        const initialTarget = getInitialModalFocusTarget(element);
        if (initialTarget && initialTarget !== element && typeof initialTarget.setAttribute === 'function') {
            if (typeof initialTarget.hasAttribute === 'function' && !initialTarget.hasAttribute('autofocus')) {
                initialTarget.setAttribute('autofocus', '');
            }
        }

        if (typeof element.showModal === 'function' && !element.open) {
            try {
                element.showModal();
            } catch (err) {}
        }

        if (existingIndex === -1) {
            ensureModalAriaSemantics(element, true);

            const previousActiveElement = typeof document !== 'undefined' ? document.activeElement : null;
            const trapHandler = (e) => trapFocus(element, e);
            if (typeof element.addEventListener === 'function') {
                element.addEventListener('keydown', trapHandler);
            }

            // Focus initial interactive element inside modal according to WAI-ARIA hierarchy
            if (initialTarget && typeof initialTarget.focus === 'function') {
                if (typeof document !== 'undefined' && document.activeElement !== initialTarget) {
                    focusWithoutScroll(initialTarget);
                }
            }

            // Push or replace history state entry for back-gesture trapping
            const stateId = `modal_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
            const topModal = modalStack.at(-1);
            const topEl = topModal?.element;
            const topId = topEl?.id || '';
            const hasClass = (cls) => Boolean(topEl?.classList && typeof topEl.classList.contains === 'function' && topEl.classList.contains(cls));
            const isReplacingDrawer = Boolean(topModal && (
                topId === 'navigation-drawer' ||
                topId === 'nav-drawer' ||
                hasClass('navigation-drawer') ||
                hasClass('nav-drawer')
            ));
            const hasUserInteracted = typeof navigator !== 'undefined' && navigator.userActivation
                ? Boolean(navigator.userActivation.hasBeenActive)
                : true;
            const shouldReplace = Boolean(options.replace) || isReplacingDrawer || !hasUserInteracted;

            const baseHistoryState = (typeof window !== 'undefined' && window.history?.state && typeof window.history.state === 'object')
                ? { ...window.history.state }
                : {};
            const currentUrl = (typeof window !== 'undefined' && window.location)
                ? `${window.location.pathname || ''}${window.location.search || ''}${window.location.hash || ''}`
                : '';

            if (shouldReplace) {
                let replaced = null;
                if (modalStack.length > 0 && (isReplacingDrawer || options.replace)) {
                    replaced = modalStack.pop();
                    if (replaced && replaced.trapHandler && typeof replaced.element?.removeEventListener === 'function') {
                        replaced.element.removeEventListener('keydown', replaced.trapHandler);
                    }
                }
                modalStack.push({
                    element,
                    stateId,
                    previousActiveElement,
                    trapHandler,
                    options,
                    wasPushed: Boolean(replaced?.wasPushed),
                    openedUrl: replaced?.openedUrl ?? currentUrl
                });
                if (typeof window !== 'undefined' && window.history && typeof window.history.replaceState === 'function') {
                    window.history.replaceState({ ...baseHistoryState, modalStateId: stateId }, '');
                }
            } else {
                modalStack.push({
                    element,
                    stateId,
                    previousActiveElement,
                    trapHandler,
                    options,
                    wasPushed: true,
                    openedUrl: currentUrl
                });
                if (typeof window !== 'undefined' && window.history && typeof window.history.pushState === 'function') {
                    window.history.pushState({ ...baseHistoryState, modalStateId: stateId }, '');
                }
            }
        }
    } else {
        modalBeforeCloseGuards.delete(element);
        pendingDismissGuards.delete(element);
        if (typeof element.close === 'function' && element.open && !element.classList?.contains('closing')) {
            try {
                element.close();
            } catch (err) {}
        }

        if (existingIndex !== -1) {
            const [removed] = modalStack.splice(existingIndex, 1);

            if (removed && removed.trapHandler && typeof element.removeEventListener === 'function') {
                element.removeEventListener('keydown', removed.trapHandler);
            }

            // Restore focus to opening trigger element
            if (removed && removed.previousActiveElement && removed.previousActiveElement.isConnected !== false && typeof removed.previousActiveElement.focus === 'function') {
                try {
                    focusWithoutScroll(removed.previousActiveElement);
                } catch (e) {}
            }

            // Cleanup overlays if all modals are closed
            if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
                const visibleModals = document.querySelectorAll('.modal.show, .dialog-overlay.show, dialog.modal[open], dialog.navigation-drawer[open]');
                if (visibleModals.length === 0) {
                    const overlay = document.getElementById('overlay');
                    if (overlay) {
                        overlay.classList.remove('show', 'active');
                        overlay.style.opacity = '';
                    }
                }
            }

            // If closed manually by user (X button, tap outside) and state is top of stack, pop history entry only when URL is unchanged
            if (!suppressHistoryPop && typeof window !== 'undefined' && window.history && window.history.state && window.history.state.modalStateId === removed.stateId) {
                const currentUrl = window.location
                    ? `${window.location.pathname || ''}${window.location.search || ''}${window.location.hash || ''}`
                    : '';
                const hasUrlChanged = Boolean(removed.openedUrl && currentUrl && currentUrl !== removed.openedUrl);
                if (removed.wasPushed && !hasUrlChanged) {
                    isPoppingForClose = true;
                    window.history.back();
                } else {
                    const currentState = (typeof window.history.state === 'object' && window.history.state !== null) ? { ...window.history.state } : {};
                    delete currentState.modalStateId;
                    window.history.replaceState(currentState, document.title, currentUrl);
                }
            }
        }
    }
}

/**
 * Dismisses all active modals and drawers in preparation for a forward app shell navigation.
 * Closes dialogs, clears the modal stack, removes focus traps, and suppresses window.history.back().
 * @param {{ animateDrawer?: boolean }} [options]
 * @returns {boolean} True if an active modal or drawer was dismissed.
 */
export function dismissModalsForNavigation(options = {}) {
    const { animateDrawer = false } = options;
    const hasOpenDialogs = typeof document !== 'undefined' && Boolean(
        document.querySelector('.modal.show, dialog.modal[open], dialog.navigation-drawer[open], .navigation-drawer.open')
    );
    const hadModal = modalStack.length > 0 || hasOpenDialogs;
    if (!hadModal) {
        return false;
    }

    suppressHistoryPop = true;
    isPoppingForClose = false;
    isModalPopping = false;

    try {
        closeAllModals({ animateDrawer });
    } finally {
        scheduleReleaseSuppressHistoryPop(animateDrawer && !prefersReducedMotion() ? MOTION_DURATION_EXIT_MS + 100 : 150);
    }

    return true;
}

/**
 * Dismisses active modal/drawer state before forward tab navigation and returns sanitized history metadata.
 * @param {any} currentHistoryState - Existing window.history.state payload.
 * @returns {{ shouldReplace: boolean, cleanState: Record<string, any> | null }}
 */
export function consumeModalHistoryForNavigation(currentHistoryState) {
    const hasPushedModal = modalStack.some(item => Boolean(item?.wasPushed));
    const hadActiveModal = dismissModalsForNavigation();

    let cleanState = null;
    if (currentHistoryState && typeof currentHistoryState === 'object') {
        cleanState = { ...currentHistoryState };
        delete cleanState.modalStateId;
    }

    return {
        shouldReplace: hadActiveModal && hasPushedModal,
        cleanState
    };
}

/**
 * Closes all open modal dialogs, drawers, and overlay backdrops unconditionally.
 * Synchronously removes top-layer pointer locks and resets modal navigation stack.
 * @param {{ animateDrawer?: boolean }} [options]
 */
export function closeAllModals(options = {}) {
    const { animateDrawer = false } = options;
    const shouldAnimateDrawer = animateDrawer && !prefersReducedMotion();
    let keptAnimatedDrawerOverlay = false;

    suppressHistoryPop = true;
    hideOpenInputPopovers(document);
    try {
        const candidateModals = document.querySelectorAll('dialog, .modal, .dialog-overlay, .nav-drawer, .navigation-drawer');
        candidateModals.forEach(modal => {
            const isDrawer = isNavigationDrawerElement(modal);
            const isOpen = modal.classList.contains('show') ||
                           modal.classList.contains('open') ||
                           modal.classList.contains('active') ||
                           Boolean(modal.open);
            const isClosingDrawer = isDrawer && modal.classList.contains('closing');
            if (isDrawer && shouldAnimateDrawer && (isOpen || isClosingDrawer)) {
                keptAnimatedDrawerOverlay = true;
                document.body?.classList?.remove('open-drawer');
                const hamburger = typeof document !== 'undefined'
                    ? document.querySelector('#hamburger-btn, #hamburger-button, .app-header__hamburger, .hamburger')
                    : null;
                if (hamburger) {
                    hamburger.setAttribute('aria-expanded', 'false');
                }
                if (isClosingDrawer) {
                    if (!pendingDrawerClosePromise) {
                        pendingDrawerClosePromise = new Promise((resolve) => {
                            setTimeout(() => {
                                pendingDrawerClosePromise = null;
                                resolve(undefined);
                            }, MOTION_DURATION_EXIT_MS);
                        });
                    }
                } else {
                    pendingDrawerClosePromise = new Promise((resolve) => {
                        closeModalAnimated(modal, () => {
                            pendingDrawerClosePromise = null;
                            resolve(undefined);
                        });
                    });
                }
                return;
            }
            if (isOpen) {
                if (modal._closingTimer) {
                    clearTimeout(modal._closingTimer);
                    modal._closingTimer = null;
                }
                modal.classList.remove('show', 'active', 'open', 'closing');
                if (typeof modal.close === 'function' && modal.open) {
                    try {
                        modal.close();
                    } catch (err) {}
                }
                if (isDrawer) {
                    document.body.classList.remove('open-drawer');
                    modal.style.transform = '';
                    const hamburger = typeof document !== 'undefined'
                        ? document.querySelector('#hamburger-btn, #hamburger-button, .app-header__hamburger, .hamburger')
                        : null;
                    if (hamburger) {
                        hamburger.setAttribute('aria-expanded', 'false');
                    }
                }
                handleModalStateChange(modal, false);
                if (typeof modal.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
                    modal.dispatchEvent(new CustomEvent('modalClosed', { bubbles: true }));
                }
            }
        });

        modalStack.forEach(item => {
            if (item && item.element && item.trapHandler) {
                item.element.removeEventListener('keydown', item.trapHandler);
            }
        });
        modalStack = [];

        if (!keptAnimatedDrawerOverlay) {
            const overlay = document.getElementById('overlay');
            if (overlay) {
                overlay.classList.remove('show', 'active', 'closing');
                overlay.style.opacity = '';
            }
        }
        document.body.classList.remove('open-drawer');
    } finally {
        scheduleReleaseSuppressHistoryPop(shouldAnimateDrawer ? MOTION_DURATION_EXIT_MS + 100 : 100);
    }
}
