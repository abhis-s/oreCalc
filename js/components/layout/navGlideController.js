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

function clearGlideHighlights() {
    document.querySelectorAll('.app-header__tabs .app-header__tab, .bottom-nav .nav-button').forEach(btn => {
        btn.classList.remove('nav-glide-active');
    });
}

function handlePointerDown(e) {
    const container = e.currentTarget;
    const initialBtn = e.target.closest('.app-header__tab, .nav-button');
    if (!initialBtn) return;

    isGliding = true;
    activeNavContainer = container;
    initialGlideTarget = initialBtn;
    currentGlideTarget = initialBtn;

    clearGlideHighlights();
    initialBtn.classList.add('nav-glide-active');
    triggerHaptic('light');

    if (container.setPointerCapture && e.pointerId !== undefined) {
        try {
            container.setPointerCapture(e.pointerId);
        } catch (_) {}
    }
}

function handlePointerMove(e) {
    if (!isGliding || !activeNavContainer) return;

    const pointerElem = document.elementFromPoint(e.clientX, e.clientY);
    if (!pointerElem) return;

    const hoveredBtn = pointerElem.closest('.app-header__tab, .nav-button');

    if (hoveredBtn && activeNavContainer.contains(hoveredBtn)) {
        if (hoveredBtn !== currentGlideTarget) {
            clearGlideHighlights();
            hoveredBtn.classList.add('nav-glide-active');
            currentGlideTarget = hoveredBtn;
            triggerHaptic('selection');
        }
    }
}

function handlePointerUp(e) {
    if (!isGliding) return;

    const container = activeNavContainer;
    const targetToCommit = currentGlideTarget;
    const didGlideToDifferentTarget = targetToCommit && targetToCommit !== initialGlideTarget;

    isGliding = false;
    activeNavContainer = null;
    initialGlideTarget = null;
    currentGlideTarget = null;

    if (container && container.releasePointerCapture && e.pointerId !== undefined) {
        try {
            container.releasePointerCapture(e.pointerId);
        } catch (_) {}
    }

    clearGlideHighlights();

    if (didGlideToDifferentTarget) {
        triggerHaptic('medium');
        targetToCommit.click();
    }
}

function handlePointerCancel(e) {
    if (!isGliding) return;

    const container = activeNavContainer;
    isGliding = false;
    activeNavContainer = null;
    initialGlideTarget = null;
    currentGlideTarget = null;

    if (container && container.releasePointerCapture && e.pointerId !== undefined) {
        try {
            container.releasePointerCapture(e.pointerId);
        } catch (_) {}
    }

    clearGlideHighlights();
}

/**
 * Initializes pointer capture swipe glide interactions for tab navigation bars.
 */
export function initializeNavGlideController() {
    const navContainers = document.querySelectorAll('.app-header__tabs, .bottom-nav');

    navContainers.forEach(container => {
        if (boundNavGlideContainers.has(container)) return;
        boundNavGlideContainers.add(container);

        container.addEventListener('pointerdown', handlePointerDown);
        container.addEventListener('pointermove', handlePointerMove);
        container.addEventListener('pointerup', handlePointerUp);
        container.addEventListener('pointercancel', handlePointerCancel);
    });
}
