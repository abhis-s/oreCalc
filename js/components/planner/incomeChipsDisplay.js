import { CANONICAL_CHIP_PRIORITY_ORDER, getSourceById, incomeData } from '../../data/incomeSourceRegistry.js';
import { translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';

import { createIncomeChip, createOverflowChip, renderIncomeChipsLegend } from '../../utils/chipFactory.js';
import { getBimonthlyOccurrences, getDaysInMonth, getMonthlyOccurrences, getWeeklyOccurrences } from '../../utils/dateUtils.js';

import { getPlannerDOMElements } from '../../dom/plannerDom.js';

function getChipTypePriority(type) {
    if (!type) return 999;
    let idx = CANONICAL_CHIP_PRIORITY_ORDER.indexOf(type);
    if (idx !== -1) return idx;
    if (type.startsWith('starBonus')) return 0;
    if (type === 'custom' || type === 'extras' || type.startsWith('custom-') || type.startsWith('extras')) return 999;
    return 900;
}

/**
 * Calculates draggable income chips for a given month and year.
 * @param {number} year
 * @param {number} month 0-based month index
 * @returns {Record<string, Array<HTMLElement>>}
 */
function calculateIncomeChips(year, month) {
    const daysInCurrentMonth = getDaysInMonth(year, month);
    const groupedChips = {};

    const processSource = (incomeSource, sourceId) => {
        // Skip default daily/auto sources or sources without a schedule from appearing as DRAGGABLE chips
        if (!incomeSource || !incomeSource.schedule || incomeSource.autoGenerateInCalendar) {
            if (incomeSource?.subCategories) {
                incomeSource.subCategories.forEach(sub => processSource(sub, sub.id));
            }
            return;
        }

        const income = incomeSource.getIncome(state);

        let count = 0;
        if (incomeSource.schedule.type === 'custom') {
            count = incomeSource.getCount ? incomeSource.getCount(state, month, year) : 0;
        } else {
            switch (incomeSource.schedule.type) {
                case 'daily':
                    count = daysInCurrentMonth;
                    break;
                case 'weekly':
                    count = getWeeklyOccurrences(year, month, incomeSource.schedule.dateStart);
                    break;
                case 'monthly':
                    count = getMonthlyOccurrences();
                    break;
                case 'oneTime':
                case 'bimonthly':
                    count = getBimonthlyOccurrences(year, month, incomeSource.schedule.availableMonths);
                    break;
            }
        }

        for (let i = 0; i < count; i++) {
            const roundedIncome = {
                shiny: Math.round(income.shiny),
                glowy: Math.round(income.glowy),
                starry: Math.round(income.starry),
            };
            const translatedName = translate(incomeSource.nameI18nKey, incomeSource.nameI18nArgs);
            const chip = createIncomeChip(translatedName, incomeSource.className, { type: sourceId, instance: i + 1, ...roundedIncome }, month, year, null);

            if (!groupedChips[sourceId]) {
                groupedChips[sourceId] = [];
            }
            groupedChips[sourceId].push(chip);
        }

        if (incomeSource.subCategories) {
            incomeSource.subCategories.forEach(sub => processSource(sub, sub.id));
        }
    };

    for (const key in incomeData) {
        processSource(incomeData[key], key);
    }
    return groupedChips;
}

/**
 * Returns a Set of IDs for chips already placed on calendar day cells.
 * @returns {Set<string>}
 */
function getPlacedChipIds() {
    const placedChipOriginalIds = new Set();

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

    const typePlacedCounts = {}; // Key: `${baseType}|${monthYearKey}`, value: count
    const exactStandardIdsByKey = {}; // Key: `${baseType}|${monthYearKey}`, value: Set<string>

    for (const monthYearKey in state.planner.calendar.dates) {
        const days = state.planner.calendar.dates[monthYearKey];
        const [myYear, myMonth] = monthYearKey.split('-');
        for (const dayKey in days) {
            const chipIds = days[dayKey];
            chipIds.forEach(chipId => {
                const originalId = chipId.split('-cal')[0];
                if (autoSourceIds.has(originalId)) {
                    return;
                }

                placedChipOriginalIds.add(originalId);

                let baseType = null;
                if (chipId.startsWith('custom-')) {
                    const parts = chipId.split('-');
                    baseType = parts[1];
                } else {
                    const parts = originalId.split('-');
                    if (parts.length >= 4) {
                        baseType = parts[0];
                    }
                }

                if (baseType) {
                    const countKey = `${baseType}|${monthYearKey}`;
                    typePlacedCounts[countKey] = (typePlacedCounts[countKey] || 0) + 1;
                    if (!exactStandardIdsByKey[countKey]) exactStandardIdsByKey[countKey] = new Set();
                    if (originalId.startsWith(`${baseType}-`) && originalId.endsWith(`-${myYear}-${myMonth}`)) {
                        exactStandardIdsByKey[countKey].add(originalId);
                    }
                }
            });
        }
    }

    for (const countKey in typePlacedCounts) {
        const [baseType, monthYearKey] = countKey.split('|');
        const [year, month] = monthYearKey.split('-');
        const count = typePlacedCounts[countKey];
        let markedCount = exactStandardIdsByKey[countKey]?.size || 0;
        for (let i = 1; i <= 31 && markedCount < count; i++) {
            const instanceStr = String(i).padStart(2, '0');
            const standardId = `${baseType}-${instanceStr}-${year}-${month}`;
            if (!placedChipOriginalIds.has(standardId)) {
                placedChipOriginalIds.add(standardId);
                markedCount++;
            }
        }
    }

    return placedChipOriginalIds;
}

/**
 * Creates unplaced income chip groups with overflow badges.
 * @param {HTMLElement|null} incomeChipsContainer
 * @param {Record<string, Array<HTMLElement>>} groupedChips
 * @param {Set<string>} placedChipOriginalIds
 * @returns {Array<{ type: string, element: HTMLElement }>}
 */
function renderUnplacedChips(incomeChipsContainer, groupedChips, placedChipOriginalIds) {
    const chipGroups = [];

    for (const type in groupedChips) {
        const chips = groupedChips[type];
        const incomeSource = getSourceById(type);

        if (!incomeSource) {
            console.error(`[Planner] Could not find income source data for type: ${type}`);
            continue;
        }

        const unplacedChips = chips.filter(chip => {
            return !placedChipOriginalIds.has(chip.id);
        });

        if (unplacedChips.length > 0) {
            const chipGroup = document.createElement('div');
            chipGroup.className = 'income-chip-group';
            chipGroup.appendChild(unplacedChips[0]);

            if (unplacedChips.length > 1) {
                const remainingCount = unplacedChips.length - 1;
                const aggregatedIncome = { shiny: 0, glowy: 0, starry: 0 };

                for (let i = 1; i < unplacedChips.length; i++) {
                    const chip = unplacedChips[i];
                    aggregatedIncome.shiny += Math.round(parseFloat(chip.dataset.shiny || '0'));
                    aggregatedIncome.glowy += Math.round(parseFloat(chip.dataset.glowy || '0'));
                    aggregatedIncome.starry += Math.round(parseFloat(chip.dataset.starry || '0'));
                }

                const overflowChip = createOverflowChip(
                    remainingCount,
                    aggregatedIncome,
                    type,
                    incomeSource.className
                );
                chipGroup.appendChild(overflowChip);
            }
            chipGroups.push({ type, element: chipGroup });
            if (incomeChipsContainer) {
                incomeChipsContainer.appendChild(chipGroup);
            }
        }
    }

    return chipGroups;
}

/**
 * Main render function for income chips container and legend.
 * @param {number} year
 * @param {number} month 0-based month index
 */
export function renderIncomeChips(year, month) {
    const plannerDOMElements = getPlannerDOMElements();
    const incomeChipsContainer = plannerDOMElements.incomeChipsContainer;
    const incomeChipsLegend = document.getElementById('income-chips-legend');

    if (!incomeChipsContainer) {
        return;
    }

    incomeChipsContainer.replaceChildren();

    const groupedChips = calculateIncomeChips(year, month);
    const placedChipOriginalIds = getPlacedChipIds();

    // Collect standard unplaced chip groups (do not append immediately to container)
    const allChipGroups = renderUnplacedChips(null, groupedChips, placedChipOriginalIds);

    const customChips = state.planner.calendar.customChips || [];
    const unplacedCustomChips = customChips.filter(data => !placedChipOriginalIds.has(data.id));

    const getCustomChipGroupKey = (data) => {
        const parts = [data.type];
        const isCustomType = data.type === 'custom' || data.type === 'extras' || data.type.startsWith('custom-') || data.type.startsWith('custom') || data.type.startsWith('extras');
        if (isCustomType) {
            parts.push((data.customType || '').toLowerCase());
        }
        parts.push(data.shiny ?? 0);
        parts.push(data.glowy ?? 0);
        parts.push(data.starry ?? 0);
        if (data.result) parts.push(data.result);
        if (data.multiplier) parts.push(data.multiplier);
        if (data.isRecurring !== undefined) parts.push(data.isRecurring);
        return parts.join('|');
    };

    const groupedCustomChips = Object.groupBy(unplacedCustomChips, getCustomChipGroupKey);

    for (const groupKey in groupedCustomChips) {
        const group = groupedCustomChips[groupKey];
        const data = group[0];
        const isCustomType = data.type === 'custom' || data.type === 'extras' || data.type.startsWith('custom-') || data.type.startsWith('custom') || data.type.startsWith('extras');
        const incomeSource = isCustomType ? { nameI18nKey: 'views.planner.createCustomChipsModal.typeExtras', className: 'custom-chip' } : getSourceById(data.type);
        if (incomeSource) {
            let displayName;
            if (isCustomType) {
                const rawCustom = data.customType || translate(incomeSource.nameI18nKey);
                displayName = rawCustom.toLowerCase() === 'custom' || rawCustom.toLowerCase() === 'extras' ? 'Extras' : rawCustom;
            } else {
                displayName = translate(incomeSource.nameI18nKey, incomeSource.nameI18nArgs);
            }
            const chip = createIncomeChip(displayName, incomeSource.className, data, month, year, data.id);
            chip.classList.add('custom-chip-in-container');

            const chipGroup = document.createElement('div');
            chipGroup.className = 'income-chip-group';
            chipGroup.appendChild(chip);

            if (group.length > 1) {
                const remainingCount = group.length - 1;
                const aggregatedIncome = { shiny: 0, glowy: 0, starry: 0 };
                for (let i = 1; i < group.length; i++) {
                    const item = group[i];
                    aggregatedIncome.shiny += Math.round(item.shiny || 0);
                    aggregatedIncome.glowy += Math.round(item.glowy || 0);
                    aggregatedIncome.starry += Math.round(item.starry || 0);
                }
                const overflowChip = createOverflowChip(
                    remainingCount,
                    aggregatedIncome,
                    data.type,
                    incomeSource.className
                );
                chipGroup.appendChild(overflowChip);
            }
            allChipGroups.push({ type: data.type, element: chipGroup });
        }
    }

    // Sort all chip groups according to canonical priority order
    allChipGroups.sort((a, b) => {
        return getChipTypePriority(a.type) - getChipTypePriority(b.type);
    });

    allChipGroups.forEach(group => {
        incomeChipsContainer.appendChild(group.element);
    });

    if (incomeChipsContainer.children.length === 0) {
        const note = document.createElement('p');
        note.textContent = translate('views.planner.noMoreChips');
        note.classList.add('placeholder-text');
        incomeChipsContainer.appendChild(note);

        const btn = document.createElement('button');
        btn.className = 'animated-btn btn-accent create-custom-chips-btn';
        btn.textContent = translate('views.planner.actions.createCustomChips');
        btn.dataset.i18n = 'views.planner.actions.createCustomChips';
        incomeChipsContainer.appendChild(btn);
    }

    renderIncomeChipsLegend(incomeChipsLegend);
    scheduleIncomeChipsAndLegendPack();
}

/** @type {number | null} */
let pendingPackRafId = null;
const MAX_PACK_RETRIES = 5;
let packRetryCount = 0;

/**
 * Computes first-fit bin-packing order assignments from pre-measured element widths.
 * @param {Array<{ element: HTMLElement, width: number }>} items
 * @param {number} containerWidth
 * @param {number} gap
 * @returns {Array<{ element: HTMLElement, order: string }>}
 */
function computePackedOrderWrites(items, containerWidth, gap) {
    /** @type {Array<{ remainingCapacity: number, elements: HTMLElement[] }>} */
    const bins = [];

    items.forEach(item => {
        const neededWidth = item.width;
        let foundBinIndex = -1;

        for (let i = 0; i < bins.length; i++) {
            const spaceNeeded = bins[i].elements.length > 0 ? neededWidth + gap : neededWidth;
            if (bins[i].remainingCapacity >= spaceNeeded) {
                foundBinIndex = i;
                break;
            }
        }

        if (foundBinIndex !== -1) {
            bins[foundBinIndex].elements.push(item.element);
            const spaceNeeded = bins[foundBinIndex].elements.length > 1 ? neededWidth + gap : neededWidth;
            bins[foundBinIndex].remainingCapacity -= spaceNeeded;
        } else {
            bins.push({
                remainingCapacity: containerWidth - neededWidth,
                elements: [item.element]
            });
        }
    });

    /** @type {Array<{ element: HTMLElement, order: string }>} */
    const writes = [];
    let currentOrder = 1;
    bins.forEach(bin => {
        bin.elements.forEach(el => {
            writes.push({ element: el, order: String(currentOrder) });
        });
        currentOrder++;
    });
    return writes;
}

/**
 * Executes combined Read/Write bin-packing across unplaced income chips and legend items.
 * @returns {boolean} True when visible items still reported 0px width and need a retry frame.
 */
function runIncomeChipsAndLegendPack() {
    const chipsContainer = document.getElementById('income-chips-container');
    const legendContainer = document.getElementById('income-chips-legend');
    const chipGroups = chipsContainer ? Array.from(chipsContainer.querySelectorAll('.income-chip-group')) : [];
    const legendItems = legendContainer ? Array.from(legendContainer.querySelectorAll('.legend-item')) : [];

    // Clear any prior inline orders only when present to avoid unnecessary style invalidation on first render
    for (let i = 0; i < chipGroups.length; i++) {
        const el = /** @type {HTMLElement} */ (chipGroups[i]);
        if (el.style.order) el.style.order = '';
    }
    for (let i = 0; i < legendItems.length; i++) {
        const el = /** @type {HTMLElement} */ (legendItems[i]);
        if (el.style.order) el.style.order = '';
    }

    // Combined Read Phase across both containers
    const chipsContainerWidth = (chipsContainer && chipGroups.length > 0) ? chipsContainer.clientWidth - 20 : 0;
    const measuredChips = chipsContainerWidth > 0
        ? chipGroups.map(g => ({ element: /** @type {HTMLElement} */ (g), width: /** @type {HTMLElement} */ (g).offsetWidth }))
        : [];

    const legendGap = window.innerWidth <= 425 ? 2 : 8;
    const legendContainerWidth = (legendContainer && legendItems.length > 0) ? legendContainer.clientWidth - 30 : 0;
    const measuredLegend = legendContainerWidth > 0
        ? legendItems.map(el => ({ element: /** @type {HTMLElement} */ (el), width: /** @type {HTMLElement} */ (el).offsetWidth }))
        : [];

    let needsRetry = false;
    /** @type {Array<{ element: HTMLElement, order: string }>} */
    const writes = [];

    if (measuredChips.length > 0) {
        const totalChipWidth = measuredChips.reduce((sum, item) => sum + item.width, 0);
        if (totalChipWidth === 0) {
            needsRetry = true;
        } else {
            writes.push(...computePackedOrderWrites(measuredChips, chipsContainerWidth, 8));
        }
    }

    if (measuredLegend.length > 0) {
        const totalLegendWidth = measuredLegend.reduce((sum, item) => sum + item.width, 0);
        if (totalLegendWidth === 0) {
            needsRetry = true;
        } else {
            writes.push(...computePackedOrderWrites(measuredLegend, legendContainerWidth, legendGap));
        }
    }

    // Combined Write Phase
    for (let i = 0; i < writes.length; i++) {
        writes[i].element.style.order = writes[i].order;
    }

    return needsRetry;
}

/**
 * Batches unplaced income chips and legend bin-packing into a single Read/Write animation frame.
 * @param {boolean} [isRetry=false]
 */
export function scheduleIncomeChipsAndLegendPack(isRetry = false) {
    if (!isRetry) {
        packRetryCount = 0;
    }
    if (typeof requestAnimationFrame !== 'function') {
        runIncomeChipsAndLegendPack();
        return;
    }
    if (pendingPackRafId !== null) return;
    pendingPackRafId = requestAnimationFrame(() => {
        pendingPackRafId = null;
        const needsRetry = runIncomeChipsAndLegendPack();
        if (needsRetry && packRetryCount < MAX_PACK_RETRIES) {
            packRetryCount += 1;
            scheduleIncomeChipsAndLegendPack(true);
        } else {
            packRetryCount = 0;
        }
    });
}
