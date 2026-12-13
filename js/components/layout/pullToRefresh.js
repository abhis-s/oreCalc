import { translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';

import { triggerHaptic } from '../../services/hapticService.js';
import { applyPendingUpdateOrHardReload, getPwaUpdateState } from '../../services/pwaService.js';
import { showToast } from '../../ui/toast.js';
import { refreshActivePlayerData, resolveActivePlayerTag } from '../player/playerRefreshController.js';

const PULL_SLOP = 12;
const STAGE1_THRESHOLD = 48;
const STAGE2_THRESHOLD = 88;
const MAX_PULL_DISTANCE = 100;
const RESTING_PILL_Y = 12;
const RESTING_MAIN_Y = 64;

const PTR_STATE_CLASSES = ['ptr-threshold', 'ptr-stage2', 'ptr-refreshing', 'ptr-success', 'ptr-warning', 'ptr-error'];
const DRAG_ACTIVE_SELECTOR = '.card-drag-preview-pill, .dragging, .dragging-clone, .is-dragging';
const EXCLUDED_TARGET_SELECTOR = `.modal, dialog[open], .navigation-drawer, #overlay, #app-account-popover, #clashcalc-spotright, #brand-tools-dropdown, #load-failure-screen, .player-dropdown-list, .hero-carousel, .planner-hero-carousel, .carousel-content, .updatable, input, textarea, select, button, .eq-details-modal, .priority-list-modal, .guided-setup-modal, .card-drag-handle, .drag-handle, .income-chip, ${DRAG_ACTIVE_SELECTOR}`;
const ACTIVE_OVERLAY_SELECTOR = '.modal-overlay.active, .modal.open, .modal.show, dialog[open], .navigation-drawer[open], .navigation-drawer.open, .navigation-drawer.is-open, #overlay.show, #app-account-popover.is-open, #app-account-popover.show, .guided-setup-modal.active, .player-dropdown-list.show, #clashcalc-spotright.is-open, #brand-tools-dropdown:not([hidden]), #load-failure-screen:not([hidden])';
const POPOVER_OPEN_SELECTOR = '[popover]:not(#toast-container):popover-open';

/**
 * Normalizes an EventTarget into an Element capable of DOM traversal.
 * @param {EventTarget | null} target
 * @returns {Element | null}
 */
function normalizeTargetElement(target) {
    if (!target) return null;
    if (typeof (/** @type {Element} */ (target)).closest === 'function') {
        return /** @type {Element} */ (target);
    }
    return (/** @type {Node} */ (target)).parentElement ?? null;
}

/**
 * Returns true if any scrollable ancestor between the touched element and the document root is scrolled down.
 * @param {Element | null} el
 * @returns {boolean}
 */
function hasScrolledAncestor(el) {
    let node = el;
    const scrollRoot = document.scrollingElement || document.documentElement;
    while (node && node !== scrollRoot && node !== document.body) {
        if (node.scrollTop > 0 && node.scrollHeight > node.clientHeight) {
            const overflowY = typeof window.getComputedStyle === 'function'
                ? window.getComputedStyle(node).overflowY
                : '';
            if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
                return true;
            }
        }
        node = node.parentElement;
    }
    return false;
}

/**
 * Computes piecewise rubber-band pill pull distance with extra resistance past Stage 1.
 * @param {number} diffY
 * @returns {number}
 */
function computePullDistance(diffY) {
    const effectiveY = Math.max(0, diffY - PULL_SLOP);
    const raw = Math.pow(effectiveY, 0.85) * 1.07;
    if (raw <= STAGE1_THRESHOLD) {
        return raw;
    }
    return Math.min(MAX_PULL_DISTANCE, STAGE1_THRESHOLD + (raw - STAGE1_THRESHOLD) * 0.59);
}

/**
 * Computes damped content displacement distance during pull.
 * @param {number} diffY
 * @returns {number}
 */
function computeContentPullDistance(diffY) {
    const effectiveY = Math.max(0, diffY - PULL_SLOP);
    return Math.min(72, Math.pow(effectiveY, 0.75) * 1.15);
}

/**
 * Safely evaluates a CSS selector query that may throw on unsupported pseudo-classes (e.g. :popover-open).
 * @param {() => Element | null} queryFn
 * @returns {boolean}
 */
function safeSelectorMatch(queryFn) {
    try {
        return Boolean(queryFn());
    } catch {
        return false;
    }
}

/**
 * Initializes mobile pull-to-refresh swipe gesture listeners with multi-stage sync and reload triggers.
 * @param {import('../../core/routeLifecycleScope.js').RouteLifecycleScope | null} [lifecycleScope=null]
 */
export function initializePullToRefresh(lifecycleScope = null) {
    if (typeof window === 'undefined' || !window.location?.pathname?.includes('/ore-calculator')) {
        return;
    }
    if (document.getElementById('pull-to-refresh-container')) return;

    const ptrContainer = document.createElement('div');
    ptrContainer.id = 'pull-to-refresh-container';
    ptrContainer.className = 'pull-to-refresh-container';
    ptrContainer.setAttribute('role', 'status');
    ptrContainer.setAttribute('aria-live', 'polite');
    ptrContainer.setAttribute('aria-atomic', 'true');
    ptrContainer.setAttribute('aria-hidden', 'true');
    ptrContainer.innerHTML = `
        <div class="ptr-content">
            <div class="ptr-icon-wrapper">
                <clashcalc-assets-svg name="refresh" class="ptr-icon"></clashcalc-assets-svg>
            </div>
            <span class="ptr-label">${translate('nav.pullToRefresh.pullToRefresh')}</span>
        </div>
    `;
    document.body.appendChild(ptrContainer);

    const ptrIconEl = ptrContainer.querySelector('.ptr-icon');
    const ptrLabel = ptrContainer.querySelector('.ptr-label');
    const getMainContainer = () => /** @type {HTMLElement | null} */ (document.querySelector('main.container, #main-content'));
    const getIconSvg = () => /** @type {SVGElement | null} */ (ptrIconEl?.querySelector('svg') ?? null);
    const prefersReducedMotion = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
    const isOreCalculatorRoute = () => Boolean(window.location?.pathname?.includes('/ore-calculator'));

    /** @type {number | null} */
    let activeTouchId = null;
    let startY = 0;
    let startX = 0;
    /** @type {'vertical' | 'horizontal' | null} */
    let axisLock = null;
    let isPulling = false;
    let isRefreshing = false;
    let isDisposed = false;
    let activeActionToken = 0;
    let currentStage = 0; // 0: initial, 1: sync data, 2: hard reload / update app
    /** @type {ReturnType<typeof setTimeout> | null} */
    let resetTimerId = null;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let feedbackTimerId = null;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let settleTimerId = null;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let safetyResetTimerId = null;
    /** @type {number | null} */
    let rafId = null;
    let pendingPullDistance = 0;
    let pendingContentPullDistance = 0;

    const setIcon = (name) => {
        if (ptrIconEl) ptrIconEl.setAttribute('name', name);
        const svg = getIconSvg();
        if (svg) svg.style.transform = '';
    };

    const setLabel = (key) => {
        if (ptrLabel) ptrLabel.textContent = translate(key);
    };

    const cancelPendingRaf = () => {
        if (rafId !== null) {
            cancelAnimationFrame(rafId);
            rafId = null;
        }
    };

    const clearTimer = (id) => {
        if (id !== null) clearTimeout(id);
        return null;
    };

    const clearPendingTimers = () => {
        resetTimerId = clearTimer(resetTimerId);
        feedbackTimerId = clearTimer(feedbackTimerId);
        settleTimerId = clearTimer(settleTimerId);
        safetyResetTimerId = clearTimer(safetyResetTimerId);
        cancelPendingRaf();
    };

    const clearTouchTracking = () => {
        activeTouchId = null;
        axisLock = null;
    };

    const isDragInProgress = () => Boolean(state.isChipDragging || document.querySelector(DRAG_ACTIVE_SELECTOR));

    const isTargetExcluded = (targetEl) => {
        if (!targetEl) return false;
        if (isDragInProgress() || targetEl.closest(EXCLUDED_TARGET_SELECTOR)) return true;
        return safeSelectorMatch(() => targetEl.closest(POPOVER_OPEN_SELECTOR));
    };

    const hasActiveOverlay = () => {
        if (document.querySelector(ACTIVE_OVERLAY_SELECTOR)) return true;
        return safeSelectorMatch(() => document.querySelector(POPOVER_OPEN_SELECTOR));
    };

    const resetPTRVisuals = ({ animateMain = true } = {}) => {
        if (isDisposed) return;
        cancelPendingRaf();
        settleTimerId = clearTimer(settleTimerId);
        ptrContainer.classList.remove(...PTR_STATE_CLASSES, 'ptr-releasing');
        ptrContainer.style.transform = '';
        ptrContainer.style.opacity = '0';
        ptrContainer.setAttribute('aria-hidden', 'true');

        const mainContainer = getMainContainer();
        if (mainContainer) {
            const shouldAnimate = animateMain && !prefersReducedMotion();
            mainContainer.classList.toggle('ptr-main-settling', shouldAnimate);
            mainContainer.style.transform = '';
            if (shouldAnimate) {
                settleTimerId = setTimeout(() => {
                    settleTimerId = null;
                    if (!isDisposed) {
                        getMainContainer()?.classList.remove('ptr-main-settling');
                    }
                }, 300);
            }
        }

        setIcon('refresh');
        setLabel('nav.pullToRefresh.pullToRefresh');
        isPulling = false;
        currentStage = 0;
    };

    const resetPTR = () => {
        if (isDisposed) return;
        activeActionToken += 1;
        feedbackTimerId = clearTimer(feedbackTimerId);
        safetyResetTimerId = clearTimer(safetyResetTimerId);
        settleTimerId = clearTimer(settleTimerId);
        cancelPendingRaf();

        isRefreshing = false;
        isPulling = false;
        currentStage = 0;
        clearTouchTracking();

        ptrContainer.classList.add('ptr-resetting');
        ptrContainer.classList.remove(...PTR_STATE_CLASSES);
        ptrContainer.style.transform = '';
        ptrContainer.style.opacity = '0';

        const mainContainer = getMainContainer();
        if (mainContainer) {
            mainContainer.classList.add('ptr-main-settling');
            mainContainer.style.transform = '';
        }

        resetTimerId = clearTimer(resetTimerId);
        const resetDelay = prefersReducedMotion() ? 150 : 350;
        resetTimerId = setTimeout(() => {
            resetTimerId = null;
            if (isDisposed) return;
            ptrContainer.classList.remove('ptr-resetting', 'ptr-releasing');
            ptrContainer.setAttribute('aria-hidden', 'true');
            setIcon('refresh');
            setLabel('nav.pullToRefresh.pullToRefresh');

            const currentMain = getMainContainer();
            if (currentMain) {
                currentMain.classList.remove('ptr-main-settling');
                currentMain.style.transform = '';
            }
        }, resetDelay);
    };

    /**
     * @param {{
     *   stateClass: string,
     *   iconName: string,
     *   labelKey: string,
     *   hapticType?: 'click' | 'tap' | 'toggle' | 'select' | 'selection' | 'success' | 'warning' | 'error' | 'bump' | 'light' | 'medium',
     *   toastKey?: string,
     *   toastType?: 'info' | 'success' | 'warning' | 'error',
     *   durationMs?: number
     * }} config
     */
    const showFeedbackAndReset = ({
        stateClass,
        iconName,
        labelKey,
        hapticType,
        toastKey = '',
        toastType = 'info',
        durationMs = 1000
    }) => {
        if (isDisposed) return;
        safetyResetTimerId = clearTimer(safetyResetTimerId);
        ptrContainer.classList.remove(...PTR_STATE_CLASSES);
        ptrContainer.classList.add(stateClass);
        setIcon(iconName);
        setLabel(labelKey);
        if (hapticType) triggerHaptic(hapticType);
        if (toastKey) showToast(translate(toastKey), toastType);

        feedbackTimerId = clearTimer(feedbackTimerId);
        feedbackTimerId = setTimeout(() => {
            feedbackTimerId = null;
            if (!isDisposed) resetPTR();
        }, durationMs);
    };

    const showOfflineWarning = () => showFeedbackAndReset({
        stateClass: 'ptr-warning',
        iconName: 'warning',
        labelKey: 'status.offline',
        hapticType: 'warning',
        toastKey: 'apiErrors.offline',
        toastType: 'warning',
        durationMs: 1200
    });

    const positionRestingIndicator = () => {
        cancelPendingRaf();
        settleTimerId = clearTimer(settleTimerId);
        ptrContainer.classList.add('ptr-releasing');
        ptrContainer.setAttribute('aria-hidden', 'false');
        ptrContainer.style.transform = `translate3d(-50%, ${RESTING_PILL_Y}px, 0)`;
        ptrContainer.style.opacity = '1';

        const mainContainer = getMainContainer();
        if (mainContainer) {
            mainContainer.classList.add('ptr-main-settling');
            mainContainer.style.transform = prefersReducedMotion()
                ? ''
                : `translate3d(0, ${RESTING_MAIN_Y}px, 0)`;
        }
    };

    const triggerRefresh = async () => {
        if (isDisposed) return;
        const token = ++activeActionToken;
        isRefreshing = true;
        positionRestingIndicator();

        if (isOffline()) {
            showOfflineWarning();
            return;
        }

        const activeTag = resolveActivePlayerTag();
        if (!activeTag || activeTag === 'DEFAULT0') {
            showFeedbackAndReset({
                stateClass: 'ptr-warning',
                iconName: 'warning',
                labelKey: 'alerts.noPlayerToRefresh',
                hapticType: 'warning',
                toastKey: 'alerts.noPlayerToRefresh',
                toastType: 'warning',
                durationMs: 1200
            });
            return;
        }

        setIcon('refresh');
        ptrContainer.classList.remove(...PTR_STATE_CLASSES);
        ptrContainer.classList.add('ptr-refreshing');
        setLabel('nav.pullToRefresh.updating');

        try {
            const result = await refreshActivePlayerData({
                force: true,
                background: false,
                suppressSuccessToast: true
            });
            if (isDisposed || token !== activeActionToken) return;

            if (result?.isMaintenanceFallback) {
                showFeedbackAndReset({
                    stateClass: 'ptr-warning',
                    iconName: 'warning',
                    labelKey: 'status.failed',
                    hapticType: 'warning',
                    durationMs: 1100
                });
            } else if (result?.success) {
                showFeedbackAndReset({
                    stateClass: 'ptr-success',
                    iconName: 'check',
                    labelKey: 'status.synced',
                    hapticType: 'success',
                    durationMs: 700
                });
            } else {
                showFeedbackAndReset({
                    stateClass: 'ptr-error',
                    iconName: 'error',
                    labelKey: 'status.failed',
                    hapticType: 'error',
                    durationMs: 1100
                });
            }
        } catch {
            if (isDisposed || token !== activeActionToken) return;
            showFeedbackAndReset({
                stateClass: 'ptr-error',
                iconName: 'error',
                labelKey: 'status.failed',
                hapticType: 'error',
                durationMs: 1100
            });
        }
    };

    const armReloadSafetyReset = (token) => {
        safetyResetTimerId = clearTimer(safetyResetTimerId);
        safetyResetTimerId = setTimeout(() => {
            safetyResetTimerId = null;
            if (!isDisposed && token === activeActionToken && isRefreshing) {
                resetPTR();
            }
        }, 2500);
    };

    const triggerHardReload = async () => {
        if (isDisposed) return;
        const token = ++activeActionToken;
        isRefreshing = true;
        positionRestingIndicator();

        if (isOffline()) {
            showOfflineWarning();
            return;
        }

        setIcon('refresh');
        ptrContainer.classList.remove(...PTR_STATE_CLASSES);
        ptrContainer.classList.add('ptr-refreshing', 'ptr-stage2');
        setLabel('nav.pullToRefresh.reloadingApp');
        triggerHaptic('success');

        feedbackTimerId = clearTimer(feedbackTimerId);
        feedbackTimerId = setTimeout(async () => {
            feedbackTimerId = null;
            if (isDisposed || token !== activeActionToken) return;
            if (isOffline()) {
                showOfflineWarning();
                return;
            }
            const pwaState = getPwaUpdateState();
            if (pwaState === 'downloading' || pwaState === 'installing') {
                try {
                    window.location?.reload?.();
                    armReloadSafetyReset(token);
                } catch {
                    if (!isDisposed && token === activeActionToken) resetPTR();
                }
                return;
            }
            try {
                await applyPendingUpdateOrHardReload();
                if (isDisposed || token !== activeActionToken) return;
                armReloadSafetyReset(token);
            } catch {
                if (isDisposed || token !== activeActionToken) return;
                try {
                    window.location?.reload?.();
                    armReloadSafetyReset(token);
                } catch {
                    resetPTR();
                }
            }
        }, 300);
    };

    const applyVisualFrame = () => {
        rafId = null;
        if (isDisposed || !isPulling || isRefreshing) return;

        const reducedMotion = prefersReducedMotion();
        ptrContainer.style.transform = `translate3d(-50%, ${pendingPullDistance}px, 0)`;
        ptrContainer.style.opacity = String(Math.min(1, Math.max(0, pendingPullDistance / 18)));

        const mainContainer = getMainContainer();
        if (mainContainer && !reducedMotion) {
            mainContainer.classList.remove('ptr-main-settling');
            mainContainer.style.transform = `translate3d(0, ${pendingContentPullDistance}px, 0)`;
        }

        const svg = getIconSvg();
        if (svg) {
            svg.style.transform = reducedMotion
                ? ''
                : `rotate(${(pendingPullDistance / STAGE1_THRESHOLD) * 180}deg)`;
        }
    };

    const updatePullStage = (pullDistance) => {
        const nextStage = pullDistance >= STAGE2_THRESHOLD ? 2 : (pullDistance >= STAGE1_THRESHOLD ? 1 : 0);
        if (nextStage === currentStage) return;

        currentStage = nextStage;
        ptrContainer.classList.toggle('ptr-threshold', nextStage === 1);
        ptrContainer.classList.toggle('ptr-stage2', nextStage === 2);

        if (nextStage === 2) {
            setLabel('nav.pullToRefresh.releaseToReloadApp');
            triggerHaptic('toggle');
        } else if (nextStage === 1) {
            setLabel('nav.pullToRefresh.releaseToSync');
            triggerHaptic('light');
        } else {
            setLabel('nav.pullToRefresh.pullToRefresh');
        }
    };

    const findTrackedTouch = (touchList) => {
        if (!touchList || activeTouchId === null) return null;
        for (let i = 0; i < touchList.length; i++) {
            if (touchList[i].identifier === activeTouchId) return touchList[i];
        }
        return null;
    };

    const handleTouchStart = (e) => {
        if (isDisposed || isRefreshing || !isOreCalculatorRoute()) return;

        if (!e.touches || e.touches.length !== 1) {
            if (isPulling) resetPTR();
            clearTouchTracking();
            return;
        }
        if (window.scrollY > 2) {
            clearTouchTracking();
            return;
        }

        const targetEl = normalizeTargetElement(e.target);
        if (isTargetExcluded(targetEl) || hasScrolledAncestor(targetEl) || hasActiveOverlay()) {
            return;
        }

        if (resetTimerId !== null) {
            resetTimerId = clearTimer(resetTimerId);
            ptrContainer.classList.remove('ptr-resetting');
            resetPTRVisuals({ animateMain: false });
        }

        const touch = e.touches[0];
        activeTouchId = touch.identifier;
        startY = touch.clientY;
        startX = touch.clientX;
        axisLock = null;
        isPulling = false;
        currentStage = 0;
    };

    const handleTouchMove = (e) => {
        if (activeTouchId === null || isRefreshing) return;

        if (!e.touches || e.touches.length > 1 || isDragInProgress() || window.scrollY > 2) {
            if (isPulling) resetPTR();
            clearTouchTracking();
            return;
        }

        const touch = findTrackedTouch(e.touches);
        if (!touch) return;

        const diffY = touch.clientY - startY;
        const diffX = touch.clientX - startX;

        if (axisLock === null) {
            if (Math.abs(diffX) < PULL_SLOP && Math.abs(diffY) < PULL_SLOP) return;
            if (Math.abs(diffX) > Math.abs(diffY) || diffY < 0) {
                axisLock = 'horizontal';
                activeTouchId = null;
                return;
            }
            axisLock = 'vertical';
        }

        if (axisLock !== 'vertical') return;

        if (diffY < PULL_SLOP) {
            if (isPulling) resetPTRVisuals();
            return;
        }

        if (!isPulling) {
            isPulling = true;
            settleTimerId = clearTimer(settleTimerId);
            ptrContainer.classList.remove('ptr-releasing', 'ptr-resetting', 'ptr-success', 'ptr-warning', 'ptr-error');
            setIcon('refresh');
            ptrContainer.setAttribute('aria-hidden', 'false');
        }

        if (e.cancelable) e.preventDefault();

        pendingPullDistance = computePullDistance(diffY);
        pendingContentPullDistance = computeContentPullDistance(diffY);
        if (rafId === null) rafId = requestAnimationFrame(applyVisualFrame);

        updatePullStage(pendingPullDistance);
    };

    const handleTouchEnd = (e) => {
        if (activeTouchId === null || isRefreshing) return;
        if (!findTrackedTouch(e.changedTouches)) return;

        const wasPulling = isPulling;
        const releaseStage = currentStage;
        clearTouchTracking();

        if (!wasPulling) {
            if (settleTimerId === null) {
                getMainContainer()?.classList.remove('ptr-main-settling');
            }
            return;
        }

        if (releaseStage === 2) {
            void triggerHardReload();
        } else if (releaseStage === 1) {
            void triggerRefresh();
        } else {
            resetPTR();
        }
    };

    const handleTouchCancel = () => {
        if (isRefreshing) return;
        clearTouchTracking();
        if (isPulling) resetPTR();
    };

    const cancelInFlightPull = () => {
        if (isRefreshing) return;
        clearTouchTracking();
        if (isPulling) {
            clearPendingTimers();
            resetPTRVisuals({ animateMain: false });
        }
    };

    const handleVisibilityChange = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') return;
        cancelInFlightPull();
    };

    const handleLanguageChanged = () => {
        if (!isPulling && !isRefreshing) {
            setLabel('nav.pullToRefresh.pullToRefresh');
        }
    };

    /**
     * @param {EventTarget} target
     * @param {string} type
     * @param {(event: any) => void} handler
     * @param {boolean | AddEventListenerOptions} [options]
     */
    const listen = (target, type, handler, options) => {
        if (lifecycleScope && typeof lifecycleScope.listen === 'function') {
            lifecycleScope.listen(target, type, handler, options);
        } else {
            target.addEventListener(type, handler, options);
        }
    };

    listen(window, 'touchstart', handleTouchStart, { passive: true });
    listen(window, 'touchmove', handleTouchMove, { passive: false });
    listen(window, 'touchend', handleTouchEnd, { passive: true });
    listen(window, 'touchcancel', handleTouchCancel, { passive: true });
    listen(window, 'blur', cancelInFlightPull);
    listen(document, 'visibilitychange', handleVisibilityChange);
    listen(document, 'languageChanged', handleLanguageChanged);
    listen(document, 'app:translate', handleLanguageChanged);

    if (lifecycleScope && typeof lifecycleScope.track === 'function') {
        lifecycleScope.track(() => {
            isDisposed = true;
            activeActionToken += 1;
            clearPendingTimers();
            isRefreshing = false;
            isPulling = false;
            currentStage = 0;
            clearTouchTracking();
            ptrContainer.remove();
            const mainContainer = getMainContainer();
            if (mainContainer) {
                mainContainer.classList.remove('ptr-main-settling');
                mainContainer.style.transform = '';
            }
        });
    }
}
