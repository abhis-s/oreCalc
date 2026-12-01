import { triggerHaptic } from '../../services/hapticService.js';

/**
 * iOS Liquid Glass Nav Glide Controller
 * Enables press-and-glide tab selection across top header tab-bar and mobile bottom nav.
 * Highlights tab under finger in real-time with liquid glass feedback, committing the tab change ONLY on pointer release.
 */

const boundNavGlideContainers = new WeakSet();
let isGliding = false;
let currentGlideTarget = null;
let initialGlideTarget = null;
let activeNavContainer = null;
let activePointerId = null;
/** @type {Document | null} */
let trackedDocument = null;

function clearGlideHighlights() {
    document.querySelectorAll('.app-header__tabs .app-header__tab, .bottom-nav-bar .nav-button').forEach(btn => {
        btn.classList.remove('nav-glide-active');
    });
}

function teardownGlideListeners() {
    if (!trackedDocument) return;
    trackedDocument.removeEventListener('pointermove', handlePointerMove);
    trackedDocument.removeEventListener('pointerup', handlePointerUp);
    trackedDocument.removeEventListener('pointercancel', handlePointerCancel);
    trackedDocument = null;
}

function resetGlideState() {
    teardownGlideListeners();
    isGliding = false;
    activeNavContainer = null;
    initialGlideTarget = null;
    currentGlideTarget = null;
    activePointerId = null;
    clearGlideHighlights();
}

function isMatchingPointer(e) {
    return activePointerId === null || e.pointerId === undefined || e.pointerId === activePointerId;
}

function handlePointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return;

    const container = e.currentTarget;
    const initialBtn = e.target?.closest?.('.app-header__tab, .nav-button');
    if (!container || !initialBtn) return;

    resetGlideState();
    isGliding = true;
    activeNavContainer = container;
    initialGlideTarget = initialBtn;
    currentGlideTarget = initialBtn;
    activePointerId = e.pointerId ?? null;

    initialBtn.classList.add('nav-glide-active');
    triggerHaptic('light');

    // Track pointer movement on document without setPointerCapture so normal taps preserve native button click targeting
    const targetDoc = container.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (targetDoc && typeof targetDoc.addEventListener === 'function') {
        trackedDocument = targetDoc;
        targetDoc.addEventListener('pointermove', handlePointerMove, { passive: true });
        targetDoc.addEventListener('pointerup', handlePointerUp);
        targetDoc.addEventListener('pointercancel', handlePointerCancel);
    }
}

function handlePointerMove(e) {
    if (!isGliding || !activeNavContainer || !isMatchingPointer(e)) return;

    const pointerElem = typeof document !== 'undefined' && typeof document.elementFromPoint === 'function'
        ? document.elementFromPoint(e.clientX, e.clientY)
        : e.target;
    if (!pointerElem) return;

    const hoveredBtn = pointerElem.closest?.('.app-header__tab, .nav-button');

    if (hoveredBtn && activeNavContainer.contains(hoveredBtn) && hoveredBtn !== currentGlideTarget) {
        clearGlideHighlights();
        hoveredBtn.classList.add('nav-glide-active');
        currentGlideTarget = hoveredBtn;
        triggerHaptic('selection');
    }
}

function handlePointerUp(e) {
    if (!isGliding || !isMatchingPointer(e)) return;

    const targetToCommit = currentGlideTarget;
    const didGlideToDifferentTarget = Boolean(targetToCommit && targetToCommit !== initialGlideTarget);

    resetGlideState();

    if (didGlideToDifferentTarget) {
        triggerHaptic('medium');
        targetToCommit.click();
    }
}

function handlePointerCancel(e) {
    if (!isGliding || !isMatchingPointer(e)) return;

    resetGlideState();
}

/**
 * Initializes press-and-glide interactions for tab navigation bars.
 */
export function initializeNavGlideController() {
    if (activeNavContainer && activeNavContainer.isConnected === false) {
        resetGlideState();
    }

    const navContainers = document.querySelectorAll('.app-header__tabs, .bottom-nav-bar');

    navContainers.forEach(container => {
        if (boundNavGlideContainers.has(container)) return;
        boundNavGlideContainers.add(container);

        container.addEventListener('pointerdown', handlePointerDown);
    });
}
