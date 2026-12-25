import { getSourceById } from '../data/incomeSourceRegistry.js';

import { state } from '../core/state.js';

import { getProspectorIncomeForDate } from '../domain/income/prospectorManager.js';
import { isStarBonusMultiplierType } from '../domain/income/starBonusIncome.js';
import { addDays, getDaysInMonth, getMaxDate, getMinDate, getScheduleDates } from './dateUtils.js';

/**
 * Extracts prospector trade details for comparison.
 *
 * @param {Object} data
 * @param {string} [chipId]
 * @param {string} [cellDate]
 * @returns {{ oreMark: string, amount: number }}
 */
function getProspectorDetails(data, chipId, cellDate) {
    const cleanId = chipId ? chipId.split('-cal')[0] : '';
    const custom = state.planner.calendar.customChipData?.[chipId] ||
                   state.planner.calendar.customChipData?.[`${cleanId}-cal`] ||
                   state.planner.calendar.customChips?.find(c => c.id === cleanId);

    let shiny = 0;
    let glowy = 0;
    let starry = 0;
    if (custom) {
        shiny = custom.shiny || 0;
        glowy = custom.glowy || 0;
        starry = custom.starry || 0;
    } else if (data.shiny !== undefined || data.glowy !== undefined || data.starry !== undefined) {
        shiny = data.shiny || 0;
        glowy = data.glowy || 0;
        starry = data.starry || 0;
    } else if (cellDate) {
        const autoIncome = getProspectorIncomeForDate(new Date(cellDate + 'T00:00:00Z'), state);
        shiny = autoIncome.shiny || 0;
        glowy = autoIncome.glowy || 0;
        starry = autoIncome.starry || 0;
    }

    let fromOre = '';
    let toOre = '';
    let amount = 0;

    if (shiny < 0) { fromOre = 'shiny'; amount = Math.abs(shiny); }
    else if (glowy < 0) { fromOre = 'glowy'; amount = Math.abs(glowy); }
    else if (starry < 0) { fromOre = 'starry'; amount = Math.abs(starry); }

    if (shiny > 0) toOre = 'shiny';
    else if (glowy > 0) toOre = 'glowy';
    else if (starry > 0) toOre = 'starry';

    return {
        oreMark: `${fromOre}->${toOre}`,
        amount: amount
    };
}

/**
 * Normalizes a Date or date string to YYYY-MM-DD format.
 *
 * @param {Date|string|null} date
 * @returns {string|null}
 */
function normalizeDateStr(date) {
    if (!date) return null;
    const d = new Date(date);
    const day = String(d.getUTCDate()).padStart(2, '0');
    const month = String(d.getUTCMonth() + 1).padStart(2, '0');
    const year = d.getUTCFullYear();
    return `${year}-${month}-${day}`;
}

/**
 * Builds normalized validation context for drop-target highlighting and day reassignment.
 *
 * @param {Object} chipData
 * @param {number} calYear
 * @param {number} calMonth 1-based month number
 * @param {string | null} sourceDateStr
 * @param {string | null} [explicitStartDate=null]
 * @param {string | null} [explicitEndDate=null]
 * @returns {Object}
 */
function buildTargetValidationContext(chipData, calYear, calMonth, sourceDateStr = null, explicitStartDate = null, explicitEndDate = null) {
    const baseType = String(chipData.type || '').replace(/^custom-/, '');
    const incomeSource = getSourceById(chipData.type) || getSourceById(baseType);
    const isCustom = chipData.isCustom === true || chipData.isCustom === 'true' || String(chipData.isCustom) === 'true';
    const isRecurring = chipData.isRecurring === true || chipData.isRecurring === 'true' || String(chipData.isRecurring) === 'true';
    const isGenericCustom = chipData.type === 'custom'
        || chipData.type === 'extras'
        || String(chipData.type || '').startsWith('custom')
        || String(chipData.type || '').startsWith('extras');

    const validDates = [];
    if (explicitStartDate && explicitEndDate) {
        let currentDate = new Date(explicitStartDate + 'T00:00:00Z');
        const endDate = new Date(explicitEndDate + 'T00:00:00Z');
        while (currentDate <= endDate) {
            validDates.push(normalizeDateStr(currentDate));
            currentDate.setUTCDate(currentDate.getUTCDate() + 1);
        }
    } else if (incomeSource?.schedule?.type === 'weekly' && sourceDateStr) {
        const refDate = new Date(`${sourceDateStr}T00:00:00Z`);
        const offsetFromTuesday = (refDate.getUTCDay() - 2 + 7) % 7;
        const weekStart = addDays(refDate, -offsetFromTuesday);
        for (let i = 0; i < 7; i++) {
            validDates.push(normalizeDateStr(addDays(weekStart, i)));
        }
    } else if (incomeSource?.schedule) {
        const scheduledDates = getScheduleDates(calYear, calMonth - 1, incomeSource.schedule);
        scheduledDates.forEach(item => {
            if (item && item.startDate && item.endDate) {
                let cur = new Date(item.startDate);
                const end = new Date(item.endDate);
                while (cur <= end) {
                    validDates.push(normalizeDateStr(cur));
                    cur.setUTCDate(cur.getUTCDate() + 1);
                }
            } else if (item) {
                validDates.push(normalizeDateStr(item));
            }
        });
    }

    const maxChips = incomeSource?.getCount ? incomeSource.getCount(state, calMonth - 1, calYear) : 0;
    const monthYearKeyForCalc = `${calYear}-${String(calMonth).padStart(2, '0')}`;
    const monthDates = state.planner?.calendar?.dates?.[monthYearKeyForCalc] || {};
    let existingDays = [];
    const cwlDays = [];
    for (const d in monthDates) {
        const dayNum = parseInt(d, 10);
        const dayChips = monthDates[d] || [];
        if (dayChips.some(id => id.replace(/^custom-/, '').split('-')[0] === baseType)) {
            existingDays.push(dayNum);
        }
        if (baseType === 'clanWar' && dayChips.some(id => id.replace(/^custom-/, '').split('-')[0] === 'cwl')) {
            cwlDays.push(dayNum);
        }
    }

    const isSameMonthAsSource = Boolean(sourceDateStr && sourceDateStr.startsWith(`${monthYearKeyForCalc}-`));
    const sourceDay = isSameMonthAsSource && sourceDateStr ? parseInt(sourceDateStr.split('-')[2], 10) : NaN;
    if (Number.isFinite(sourceDay)) {
        existingDays = existingDays.filter(d => d !== sourceDay);
    }
    existingDays.sort((a, b) => a - b);
    cwlDays.sort((a, b) => a - b);

    return {
        chipData,
        incomeSource,
        baseType,
        calYear,
        calMonth,
        validDates,
        maxChips,
        existingDays,
        cwlDays,
        isCustom,
        isRecurring,
        isGenericCustom,
        sourceDateStr
    };
}

/**
 * Evaluates whether a given YYYY-MM-DD cell date is a valid target for the chip context.
 *
 * @param {string} cellDate
 * @param {Object} ctx
 * @returns {{ isValidRange: boolean, hasDuplicateType: boolean, hasConflictingBonus: boolean }}
 */
function evaluateTargetDate(cellDate, ctx) {
    const {
        chipData,
        incomeSource,
        baseType,
        calYear,
        calMonth,
        validDates,
        maxChips,
        existingDays,
        cwlDays,
        isCustom,
        isRecurring,
        isGenericCustom,
        sourceDateStr
    } = ctx;
    const [year, month, day] = cellDate.split('-').map(Number);
    const monthYearKey = `${year}-${String(month).padStart(2, '0')}`;
    const dayKey = String(day).padStart(2, '0');

    let isValidRange = false;
    if (isCustom && !isRecurring) {
        isValidRange = true;
    } else if (isGenericCustom) {
        isValidRange = true;
    } else if (incomeSource?.schedule?.type === 'weekly' && validDates.length > 0) {
        isValidRange = validDates.includes(normalizeDateStr(cellDate));
    } else if (incomeSource?.isValidDate) {
        isValidRange = incomeSource.isValidDate(day, month - 1, year);
    } else if (validDates.length > 0) {
        isValidRange = validDates.includes(normalizeDateStr(cellDate));
    } else {
        isValidRange = true;
    }

    const isMultiplierStarBonus = isStarBonusMultiplierType(chipData.type);
    if (isValidRange && isMultiplierStarBonus && maxChips > 0) {
        if (existingDays.length > 0) {
            const minEx = existingDays[0];
            const maxEx = existingDays.at(-1);
            const newMin = Math.min(day, minEx);
            const newMax = Math.max(day, maxEx);
            if ((newMax - newMin + 1) > maxChips) {
                isValidRange = false;
            }
        }
    }

    // Regular single-clan Clan Wars cannot overlap CWL (or finish within 1 day of CWL ending) or sit closer than minReoccurrenceDays
    const enforcesSingleClanWarRules = baseType === 'clanWar' && (!isCustom || isRecurring) && (maxChips < 12);
    if (isValidRange && enforcesSingleClanWarRules && month === calMonth && year === calYear) {
        if (cwlDays.length > 0) {
            const cwlMinDay = cwlDays[0];
            const cwlCooldownEnd = cwlDays.at(-1) + 1;
            if (cwlDays.includes(day) || (day >= cwlMinDay && day <= cwlCooldownEnd)) {
                isValidRange = false;
            }
        }
        const minSpacing = incomeSource?.minReoccurrenceDays || 0;
        if (isValidRange && minSpacing > 0 && existingDays.some(existingDay => Math.abs(day - existingDay) < minSpacing)) {
            isValidRange = false;
        }
    }

    const chipsOnThisDate = state.planner.calendar.dates[monthYearKey]?.[dayKey] || [];

    if (chipData.type === 'prospector') {
        let targetProspectorId = chipsOnThisDate.find(id => id.replace(/^custom-/, '').startsWith('prospector'));
        let hasTargetProspector = Boolean(targetProspectorId);
        if (!hasTargetProspector && state.income.prospector && state.income.prospector.goldPass) {
            hasTargetProspector = true;
        }
        if (hasTargetProspector) {
            const dragDetails = getProspectorDetails(chipData, chipData.id, sourceDateStr || undefined);
            const targetDetails = getProspectorDetails({ type: 'prospector' }, targetProspectorId, cellDate);
            if (dragDetails.oreMark === targetDetails.oreMark && dragDetails.amount === targetDetails.amount) {
                isValidRange = false;
            }
        }
    }

    let hasDuplicateType = false;
    let hasConflictingBonus = false;

    const draggedOriginalId = (chipData.id || '').split('-cal')[0];
    const baseDraggedType = chipData.type.replace(/^custom-/, '');

    for (const existingChipId of chipsOnThisDate) {
        const existingOriginalId = existingChipId.split('-cal')[0];
        const cleanExistingId = existingChipId.replace(/^custom-/, '');
        const baseExistingType = cleanExistingId.split('-')[0];

        if (baseDraggedType.startsWith('starBonus') && baseExistingType.startsWith('starBonus')) {
            if (existingChipId.endsWith('-auto')) {
                hasConflictingBonus = true;
            }
        }

        if ((baseDraggedType === 'shopOffers' || baseDraggedType === 'eventTrader' || baseDraggedType === 'craftPass' || baseDraggedType === 'eventPass' || baseDraggedType === 'supercellEvents') &&
            (baseExistingType === baseDraggedType)) {
            if (existingChipId.endsWith('-auto')) {
                hasDuplicateType = true;
            }
        }

        if (chipData.type === 'custom' || chipData.type === 'extras' || chipData.type.startsWith('custom-') || chipData.type.startsWith('custom') || chipData.type.startsWith('extras')) {
            const draggedCustomType = chipData.customType || '';
            const existingCustomType = state.planner.calendar.customChipData?.[existingChipId]?.customType || '';
            if (draggedCustomType && existingCustomType === draggedCustomType && existingOriginalId !== draggedOriginalId) {
                hasDuplicateType = true;
            }
        }

        if (existingOriginalId !== draggedOriginalId && baseExistingType === baseDraggedType) {
            if (baseDraggedType !== 'gemTrader' &&
                baseDraggedType !== 'raidMedalTrader' &&
                baseDraggedType !== 'prospector' &&
                baseDraggedType !== 'custom' &&
                baseDraggedType !== 'shopOffers' &&
                baseDraggedType !== 'eventTrader' &&
                baseDraggedType !== 'craftPass' &&
                baseDraggedType !== 'eventPass' &&
                baseDraggedType !== 'supercellEvents') {
                hasDuplicateType = true;
            }
        }
    }

    return { isValidRange, hasDuplicateType, hasConflictingBonus };
}

/**
 * Returns candidate dates inside the chip's active schedule or month bounds for inline reassignment.
 *
 * @param {Object} chipData
 * @param {string} sourceDateStr YYYY-MM-DD
 * @returns {Array<{ dateStr: string, isCurrent: boolean, isDisabled: boolean }>}
 */
export function getValidReassignCandidates(chipData, sourceDateStr) {
    if (!chipData || !sourceDateStr) return [];
    const [sourceYear, sourceMonth] = sourceDateStr.split('-').map(Number);
    const ctx = buildTargetValidationContext(chipData, sourceYear, sourceMonth, sourceDateStr, null, null);

    const minB = getMinDate();
    const maxB = getMaxDate();
    const minStr = `${minB.year}-${String(minB.month).padStart(2, '0')}-01`;
    const maxLastDay = getDaysInMonth(maxB.year, maxB.month - 1);
    const maxStr = `${maxB.year}-${String(maxB.month).padStart(2, '0')}-${String(maxLastDay).padStart(2, '0')}`;

    const candidateSet = new Set();
    if (ctx.incomeSource?.schedule?.type === 'weekly' && ctx.validDates.length > 0) {
        ctx.validDates.forEach(d => {
            if (d && d >= minStr && d <= maxStr) candidateSet.add(d);
        });
    } else if (ctx.validDates.length > 0 && !ctx.isCustom && !ctx.isGenericCustom && !ctx.incomeSource?.isValidDate) {
        ctx.validDates.forEach(d => {
            if (d && d >= minStr && d <= maxStr) candidateSet.add(d);
        });
    } else {
        const daysInMonth = getDaysInMonth(sourceYear, sourceMonth - 1);
        for (let d = 1; d <= daysInMonth; d++) {
            const dStr = `${sourceYear}-${String(sourceMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
            if (dStr >= minStr && dStr <= maxStr) {
                candidateSet.add(dStr);
            }
        }
    }

    const sortedDates = [...candidateSet].sort();
    const results = [];
    for (const dateStr of sortedDates) {
        const { isValidRange, hasDuplicateType, hasConflictingBonus } = evaluateTargetDate(dateStr, ctx);
        const isCurrent = dateStr === sourceDateStr;
        if (!isValidRange && !isCurrent) continue;
        results.push({
            dateStr,
            isCurrent,
            isDisabled: isCurrent || !isValidRange || hasDuplicateType || hasConflictingBonus
        });
    }
    return results;
}

/**
 * Highlights valid day cell drop targets based on chip schedule, constraints, and coexistence rules.
 * @param {HTMLElement} chip
 * @param {Object} chipData
 */
export function highlightDropTargets(chip, chipData) {
    const [calYear, calMonth] = (state.planner?.calendar?.view?.month || '2026-08').split('-').map(Number);
    const chipStartDate = chip?.dataset?.startDate || null;
    const chipEndDate = chip?.dataset?.endDate || null;
    const sourceDateStr = chip?.closest('.day-cell')?.dataset?.date || null;

    const ctx = buildTargetValidationContext(chipData, calYear, calMonth, sourceDateStr, chipStartDate, chipEndDate);
    const calendarCells = document.querySelectorAll('.day-cell');

    calendarCells.forEach(cell => {
        const chipContainer = cell.querySelector('.chip-container');
        if (!chipContainer) return;

        const cellDate = /** @type {HTMLElement} */ (cell).dataset.date;
        if (!cellDate) return;

        const { isValidRange, hasDuplicateType, hasConflictingBonus } = evaluateTargetDate(cellDate, ctx);

        if (isValidRange && !hasDuplicateType && !hasConflictingBonus) {
            chipContainer.classList.add('valid-drop-range');
            chipContainer.classList.remove('duplicate-chip-type');
        } else if (isValidRange && hasDuplicateType) {
            chipContainer.classList.add('duplicate-chip-type');
            chipContainer.classList.remove('valid-drop-range');
        } else {
            chipContainer.classList.remove('valid-drop-range', 'duplicate-chip-type');
        }
    });

    const incomeChipsContainer = document.getElementById('income-chips-container');
    if (incomeChipsContainer) {
        incomeChipsContainer.classList.add('valid-drop-target');
    }
}

/**
 * Clears all drop target highlight classes from calendar day cells and container.
 */
export function clearDropTargetHighlights() {
    const calendarCells = document.querySelectorAll('.day-cell');
    calendarCells.forEach(cell => {
        cell.classList.remove('drag-source-cell', 'drag-source-day');
        const chipContainer = cell.querySelector('.chip-container');
        if (chipContainer) {
            chipContainer.classList.remove('valid-drop-range', 'valid-drop-target', 'invalid-drop-target', 'duplicate-chip-type');
        }
    });

    const incomeChipsContainer = document.getElementById('income-chips-container');
    if (incomeChipsContainer) {
        incomeChipsContainer.classList.remove('valid-drop-target');
    }

    document.querySelectorAll('.dragging-clone').forEach(el => el.remove());
}
