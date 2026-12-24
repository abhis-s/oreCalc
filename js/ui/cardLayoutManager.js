import { state } from '../core/state.js';
import { handleStateUpdate } from '../core/stateManager.js';

import { getCraftPassScheduleStatus } from '../domain/income/craftPassIncome.js';
import { logger } from '../utils/logger.js';

import {
    cleanupActiveCardDrag,
    initCardDragReordering
} from './cardDragManager.js';
import {
    COMPACT_CLASS,
    DEBOUNCE_MS,
    enforcePlannerHalfWidthAdjacency,
    LAYOUT_CONFIGS,
    layouts
} from './cardLayoutConfig.js';
import {
    applyPacking,
    clearPacking,
    observeContainers,
    onContainerResize
} from './cardPackingEngine.js';

let isCompact = false;
let currentMode = 'cozy'; // 'cozy', 'compact0', 'compact1'
let windowResizeTimeout = null;
let resizeTimer = null;
/** @type {AbortController | null} */
let cardLayoutAbortController = null;

/**
 * Window resize handler - rebuilds layout or resets based on screen width.
 */
function onWindowResize() {
    if (windowResizeTimeout !== null) {
        clearTimeout(windowResizeTimeout);
    }
    windowResizeTimeout = setTimeout(() => {
        windowResizeTimeout = null;
    }, 300);

    cleanupActiveCardDrag();

    requestAnimationFrame(() => {
        layouts.forEach(layout => {
            if (layout.gridEl) {
                const cards = layout.gridEl.querySelectorAll(layout.config.containerSelector);
                cards.forEach(card => {
                    /** @type {HTMLElement} */ (card).style.transform = '';
                    /** @type {HTMLElement} */ (card).style.willChange = '';
                    /** @type {HTMLElement} */ (card).style.transition = '';
                });
            }
        });
    });

    if (resizeTimer !== null) {
        clearTimeout(resizeTimer);
    }
    resizeTimer = setTimeout(() => {
        resizeTimer = null;
        if (isCompact) {
            applyPacking(true, currentMode);
        } else {
            layouts.forEach(l => refreshLayout(l.config.name));
        }
    }, DEBOUNCE_MS);
}

/**
 * Moves the Craft Pass card container to the end of the Income grid when no Craft Pass is scheduled.
 * Skipped when the user has a custom saved card order.
 *
 * @param {Element | HTMLElement | null} gridEl - Income cards grid element.
 * @param {Date} [referenceDate=new Date()] - Reference date for schedule evaluation.
 */
function applyDefaultIncomeCardOrder(gridEl, referenceDate = new Date()) {
    if (!gridEl || getCraftPassScheduleStatus(referenceDate).status !== 'inactive') return;
    const craftPassContainer = gridEl.querySelector('#orecalc-income-craft-pass-card')?.closest('.card-container');
    if (craftPassContainer && craftPassContainer.parentNode === gridEl && gridEl.lastElementChild !== craftPassContainer) {
        gridEl.appendChild(craftPassContainer);
    }
}

/**
 * Initialize the card layout manager for all configured grids.
 * Call once after DOM is ready and initial render is complete.
 */
export function initCardLayoutManager() {
    for (const layout of layouts) {
        const gridEl = document.querySelector(layout.config.gridSelector);

        if (!gridEl) {
            continue;
        }

        layout.gridEl = gridEl;

        const savedOrder = state.uiSettings?.[layout.config.orderKey];
        if (savedOrder) {
            const containerMap = new Map();
            const containers = Array.from(gridEl.querySelectorAll(':scope > ' + layout.config.containerSelector));

            containers.forEach(container => {
                if (layout.config.useHeroNameForId) {
                    if (container.dataset.heroKey) containerMap.set(container.dataset.heroKey, container);
                    if (container.dataset.heroName) containerMap.set(container.dataset.heroName, container);
                } else if (container.id) {
                    containerMap.set(container.id, container);
                }
            });

            const placed = new Set();
            savedOrder.forEach(id => {
                const container = containerMap.get(id);
                if (container && !placed.has(container)) {
                    gridEl.appendChild(container);
                    placed.add(container);
                }
            });

            containers.forEach(container => {
                if (!placed.has(container)) {
                    gridEl.appendChild(container);
                    placed.add(container);
                }
            });
        }

        if (layout.config.name === 'planner') {
            enforcePlannerHalfWidthAdjacency(gridEl);
        } else if (layout.config.name === 'income' && !savedOrder) {
            applyDefaultIncomeCardOrder(gridEl);
        }

        layout.originalCards = /** @type {HTMLElement[]} */ (Array.from(gridEl.querySelectorAll(':scope > ' + layout.config.containerSelector)));
        layout.originalIndices.clear();
        layout.originalCards.forEach((card, index) => layout.originalIndices.set(card, index));

        initCardDragReordering(layout, currentMode, isCompact, repackCards);

        layout.resizeObserver?.disconnect();
        layout.resizeObserver = new ResizeObserver((entries) => {
            onContainerResize(layout, entries, isCompact, currentMode);
        });
        observeContainers(layout);
    }

    cardLayoutAbortController?.abort();
    cardLayoutAbortController = new AbortController();
    const { signal } = cardLayoutAbortController;

    window.addEventListener('resize', onWindowResize, { signal });
    window.addEventListener('orientationchange', onWindowResize, { signal });
    if (typeof screen !== 'undefined' && screen?.orientation?.addEventListener) {
        screen.orientation.addEventListener('change', onWindowResize, { signal });
    }

    logger.debug('CardLayoutManager: initialized');
}

/**
 * Tears down active card layout observers, timers, drag state, and window listeners.
 */
export function destroyCardLayoutManager() {
    cardLayoutAbortController?.abort();
    cardLayoutAbortController = null;

    if (windowResizeTimeout !== null) {
        clearTimeout(windowResizeTimeout);
        windowResizeTimeout = null;
    }
    if (resizeTimer !== null) {
        clearTimeout(resizeTimer);
        resizeTimer = null;
    }

    cleanupActiveCardDrag();

    for (const layout of layouts) {
        layout.resizeObserver?.disconnect();
        layout.resizeObserver = null;
        layout.gridEl = null;
        layout.originalCards = [];
        layout.originalIndices.clear();
    }
}

/**
 * Refresh a specific layout container (e.g. after dynamic contents re-rendering).
 * @param {string} name
 */
export function refreshLayout(name) {
    const layout = layouts.find(l => l.config.name === name);
    if (!layout) return;

    const gridEl = document.querySelector(layout.config.gridSelector);
    if (!gridEl) return;

    layout.gridEl = gridEl;

    if (isCompact && layout.config.hasCompactMode) {
        gridEl.classList.add(COMPACT_CLASS);
        if (currentMode === 'compact1') {
            gridEl.classList.add('layout-compact-dev');
        } else {
            gridEl.classList.remove('layout-compact-dev');
        }
    } else {
        gridEl.classList.remove(COMPACT_CLASS);
        gridEl.classList.remove('layout-compact-dev');
    }

    const savedOrder = state.uiSettings?.[layout.config.orderKey];
    if (savedOrder) {
        const containerMap = new Map();
        const containers = Array.from(gridEl.querySelectorAll(':scope > ' + layout.config.containerSelector));

        containers.forEach(container => {
            if (layout.config.useHeroNameForId) {
                if (container.dataset.heroKey) containerMap.set(container.dataset.heroKey, container);
                if (container.dataset.heroName) containerMap.set(container.dataset.heroName, container);
            } else if (container.id) {
                containerMap.set(container.id, container);
            }
        });

        const placed = new Set();
        savedOrder.forEach(id => {
            const container = containerMap.get(id);
            if (container && !placed.has(container)) {
                gridEl.appendChild(container);
                placed.add(container);
            }
        });

        containers.forEach(container => {
            if (!placed.has(container)) {
                gridEl.appendChild(container);
                placed.add(container);
            }
        });
    }

    if (name === 'planner') {
        enforcePlannerHalfWidthAdjacency(gridEl);
    } else if (name === 'income' && !savedOrder) {
        applyDefaultIncomeCardOrder(gridEl);
    }

    layout.originalCards = /** @type {HTMLElement[]} */ (Array.from(gridEl.querySelectorAll(':scope > ' + layout.config.containerSelector)));
    layout.originalIndices.clear();
    layout.originalCards.forEach((card, index) => layout.originalIndices.set(card, index));

    initCardDragReordering(layout, currentMode, isCompact, repackCards);

    if (layout.resizeObserver) {
        layout.resizeObserver.disconnect();
    }
    layout.resizeObserver = new ResizeObserver((entries) => {
        onContainerResize(layout, entries, isCompact, currentMode);
    });
    observeContainers(layout);
}

/**
 * Apply or remove compact layout.
 * @param {string} mode - The layout mode ('cozy', 'compact0', 'compact1').
 * @param {boolean} [animate=true] - Whether to animate the transition.
 * @param {boolean} [isUserSwitch=true] - Whether this switch was triggered directly by user action.
 */
export function applyCardLayout(mode, animate = true, isUserSwitch = true) {
    currentMode = mode;
    isCompact = (mode === 'compact0' || mode === 'compact1');

    if (isUserSwitch) {
        handleStateUpdate(() => {
            if (state.uiSettings) {
                LAYOUT_CONFIGS.forEach(config => {
                    delete state.uiSettings[config.orderKey];
                    if (config.compactOrderKey) {
                        delete state.uiSettings[config.compactOrderKey];
                    }
                });
            }
        }, true);
    }

    for (const layout of layouts) {
        if (!layout.gridEl) continue;

        if (isCompact && layout.config.hasCompactMode) {
            layout.gridEl.classList.add(COMPACT_CLASS);
            if (mode === 'compact1') {
                layout.gridEl.classList.add('layout-compact-dev');
            } else {
                layout.gridEl.classList.remove('layout-compact-dev');
            }
        } else {
            layout.gridEl.classList.remove(COMPACT_CLASS);
            layout.gridEl.classList.remove('layout-compact-dev');
        }
        layout.resizeObserver?.disconnect();
        layout.resizeObserver = new ResizeObserver((entries) => {
            onContainerResize(layout, entries, isCompact, currentMode);
        });
        observeContainers(layout);
        initCardDragReordering(layout, currentMode, isCompact, repackCards);
    }

    if (isCompact) {
        applyPacking(animate, currentMode);
    } else {
        clearPacking(animate);
    }

    logger.debug('CardLayoutManager: layout set to', mode);
}

/**
 * Force a repack of the cards (e.g., after content changes).
 * Only does anything if compact mode is active.
 * @param {boolean} [animate=true] - Whether to animate layout transitions.
 */
export function repackCards(animate = true) {
    if (!isCompact) return;
    for (const layout of layouts) {
        if (layout.gridEl && layout.config.hasCompactMode) {
            observeContainers(layout);
        }
    }
    applyPacking(animate !== false, currentMode);
}
