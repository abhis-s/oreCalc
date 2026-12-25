import { incomeData } from '../../data/incomeSourceRegistry.js';

import { state } from '../../core/state.js';
import { handleStateUpdate } from '../../core/stateManager.js';

import { reindexCalendarChips } from '../../utils/chipManager.js';
import { safeJsonParse } from '../../utils/jsonUtils.js';

import { renderCalendar } from './calendarDisplay.js';
import { openCreateCustomChipsModal } from './createCustomChipsModalInputs.js';
import { renderIncomeChips, scheduleIncomeChipsAndLegendPack } from './incomeChipsDisplay.js';
import { getPlannerDOMElements } from '../../dom/plannerDom.js';

const boundChipContainers = new WeakSet();
let hasAttachedCreateChipDocListener = false;
/** @type {ResizeObserver | null} */
let chipResizeObserver = null;

/**
 * Handles HTML5 dragover events over the unplaced income chips container.
 * @param {DragEvent} e - Native dragover event object.
 */
function handleDragOverForChipContainer(e) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    e.currentTarget.classList.add('valid-drop-target');
}

/**
 * Handles HTML5 dragleave events over the unplaced income chips container to remove highlight.
 * @param {DragEvent} e - Native dragleave event object.
 */
function handleDragLeaveForChipContainer(e) {
    e.currentTarget.classList.remove('valid-drop-target');
}

/**
 * Handles HTML5 drop events onto the unplaced income chips container to return placed chips back to tray.
 * @param {DragEvent} e - Native drop event object.
 */
function handleDropToChipContainer(e) {
    e.preventDefault();
    e.currentTarget.classList.remove('valid-drop-target');
    if (!e.dataTransfer) return;

    const raw = e.dataTransfer.getData('text/plain');
    const incomeChipData = safeJsonParse(raw, null);
    if (incomeChipData && incomeChipData.id) {
        handleChipDropOnContainer(incomeChipData);
    }
}

/**
 * Handles removing a chip from calendar day cells back into unplaced chips container.
 * @param {Object} incomeChipData
 */
export function handleChipDropOnContainer(incomeChipData) {
    const autoSourceIds = new Set();
    const findAutoSources = (source, id) => {
        if (source.autoGenerateInCalendar) {
            autoSourceIds.add(id);
        }
        if (source.subCategories) {
            source.subCategories.forEach(sub => findAutoSources(sub, sub.id));
        }
    };
    for (const key in incomeData) {
        findAutoSources(incomeData[key], key);
    }

    const baseType = String(incomeChipData.type || '').replace(/^custom-/, '');
    const isGenuineCustom = Boolean(incomeChipData.isCustom) && !incomeChipData.isSwappedAuto;
    if (!isGenuineCustom && autoSourceIds.has(baseType)) {
        return;
    }

    const originalId = incomeChipData.id.split('-cal')[0];

    const restoreCustomChipIfNeeded = (removedChipId) => {
        if (!removedChipId || !removedChipId.startsWith('custom-')) return;
        const customData = state.planner.calendar.customChipData?.[removedChipId] || {};
        if (customData.isSwappedAuto || /^custom-prospector-[^-]+-cal$/.test(removedChipId)) {
            if (state.planner.calendar.customChipData) delete state.planner.calendar.customChipData[removedChipId];
            return;
        }
        const [, , , rawIndex] = removedChipId.split('-');
        const parsedIndex = Number(rawIndex);
        const customChipData = {
            id: removedChipId.split('-cal')[0],
            type: incomeChipData.type,
            isCustom: true,
            customType: customData.customType || incomeChipData.customType || '',
            instance: Number.isFinite(parsedIndex) ? parsedIndex + 1 : 1,
            shiny: customData.shiny || Number(incomeChipData.shiny) || 0,
            glowy: customData.glowy || Number(incomeChipData.glowy) || 0,
            starry: customData.starry || Number(incomeChipData.starry) || 0,
            multiplier: customData.multiplier,
            result: customData.result,
            isRecurring: Boolean(customData.isRecurring)
        };
        if (!state.planner.calendar.customChips) state.planner.calendar.customChips = [];
        state.planner.calendar.customChips.push(customChipData);
        if (state.planner.calendar.customChipData) delete state.planner.calendar.customChipData[removedChipId];
    };

    handleStateUpdate(() => {
        let removedExact = false;
        if (incomeChipData.originalDate) {
            const [origY, origM, origD] = incomeChipData.originalDate.split('-');
            const origKey = `${origY}-${origM}`;
            const dayChips = state.planner.calendar.dates[origKey]?.[origD];
            if (Array.isArray(dayChips)) {
                const exactIdx = dayChips.findIndex(id => id === incomeChipData.id || id.split('-cal')[0] === originalId);
                if (exactIdx > -1) {
                    const [removedChipId] = dayChips.splice(exactIdx, 1);
                    if (dayChips.length === 0) delete state.planner.calendar.dates[origKey][origD];
                    if (Object.keys(state.planner.calendar.dates[origKey]).length === 0) delete state.planner.calendar.dates[origKey];
                    restoreCustomChipIfNeeded(removedChipId);
                    removedExact = true;
                }
            }
        }
        if (removedExact) return;

        for (const monthYearKey in state.planner.calendar.dates) {
            const days = state.planner.calendar.dates[monthYearKey];
            for (const dayKey in days) {
                const chipIds = days[dayKey];
                if (autoSourceIds.has(originalId)) {
                    continue;
                }
                const indexToRemove = chipIds.findIndex(id => id.split('-cal')[0] === originalId);
                if (indexToRemove > -1) {
                    const removedChipId = chipIds.splice(indexToRemove, 1)[0];
                    if (chipIds.length === 0) {
                        delete days[dayKey];
                    }
                    if (Object.keys(days).length === 0) {
                        delete state.planner.calendar.dates[monthYearKey];
                    }
                    restoreCustomChipIfNeeded(removedChipId);
                }
            }
        }
    });

    reindexCalendarChips(incomeChipData.type);

    setTimeout(() => {
        renderCalendar(state.planner);
        if (state.planner?.calendar?.view?.month) {
            renderIncomeChips(parseInt(state.planner.calendar.view.month.split('-')[0], 10), parseInt(state.planner.calendar.view.month.split('-')[1], 10) - 1);
        }
    }, 0);
}

/**
 * Initializes income chips container event listeners and ResizeObserver layout triggers.
 */
export function initializeIncomeChipsEventListeners() {
    if (!hasAttachedCreateChipDocListener && typeof document !== 'undefined') {
        hasAttachedCreateChipDocListener = true;
        document.addEventListener('click', (e) => {
            const target = /** @type {HTMLElement} */ (e.target);
            const btn = target?.closest?.('.create-custom-chips-btn');
            if (btn) {
                openCreateCustomChipsModal();
            }
        });
    }

    const plannerDOMElements = getPlannerDOMElements();
    const incomeChipsContainer = plannerDOMElements.incomeChipsContainer;

    if (!incomeChipsContainer) {
        return;
    }

    if (boundChipContainers.has(incomeChipsContainer)) return;
    boundChipContainers.add(incomeChipsContainer);

    incomeChipsContainer.addEventListener('dragover', handleDragOverForChipContainer);
    incomeChipsContainer.addEventListener('dragleave', handleDragLeaveForChipContainer);
    incomeChipsContainer.addEventListener('drop', handleDropToChipContainer);

    if (typeof ResizeObserver !== 'undefined') {
        chipResizeObserver?.disconnect();
        const observedResizeTargets = new WeakSet();
        chipResizeObserver = new ResizeObserver((entries) => {
            let shouldRepack = false;
            for (const entry of entries) {
                if (!observedResizeTargets.has(entry.target)) {
                    observedResizeTargets.add(entry.target);
                    continue;
                }
                if (entry.contentRect.width > 0) {
                    shouldRepack = true;
                }
            }
            if (shouldRepack) {
                scheduleIncomeChipsAndLegendPack();
            }
        });
        chipResizeObserver.observe(incomeChipsContainer);
        const legendEl = document.getElementById('income-chips-legend');
        if (legendEl) {
            chipResizeObserver.observe(legendEl);
        }
    }
}

if (typeof document !== 'undefined') {
    document.addEventListener('chipDropOnContainer', (e) => {
        const customEv = /** @type {CustomEvent} */ (e);
        const { incomeChipData } = customEv.detail || {};
        if (incomeChipData) {
            handleChipDropOnContainer(incomeChipData);
        }
    });
}

if (typeof document !== 'undefined') {
    document.addEventListener('calendarChipsPlaced', (e) => {
        const customEv = /** @type {CustomEvent} */ (e);
        const { year, month } = customEv.detail || {};
        if (year !== undefined && month !== undefined) {
            renderIncomeChips(year, month);
        }
    });
}
