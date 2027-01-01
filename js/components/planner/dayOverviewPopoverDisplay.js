/**
 * dayOverviewPopoverDisplay.js
 * Pure DOM HTML template builders and daily item projections for the
 * planner day overview popover.
 */

import { ORE_TYPES, STORAGE_LIMITS } from '../../core/constants.js';
import { state } from '../../core/state.js';
import { CANONICAL_CHIP_PRIORITY_ORDER, getSourceById, incomeData } from '../../data/incomeSourceRegistry.js';
import { getProspectorIncomeForDate } from '../../domain/income/prospectorManager.js';
import { translate } from '../../i18n/translator.js';
import { getValidReassignCandidates } from '../../utils/chipDragDropTargetValidator.js';
import { formatDate } from '../../utils/dateUtils.js';
import { getEquipmentDisplayName } from '../../utils/equipmentMetadata.js';
import { formatCompactNumber, formatNumber } from '../../utils/numberFormatter.js';
import { escapeHTML } from '../../utils/stringUtils.js';

import { deduplicateDayMilestones, getHeroColor } from './calendarScheduler.js';

const STORAGE_TILE_CLASSES = {
    shiny: 'day-storage-tile--shiny',
    glowy: 'day-storage-tile--glowy',
    starry: 'day-storage-tile--starry'
};

function getChipPriority(type) {
    if (!type) return 999;
    const exact = CANONICAL_CHIP_PRIORITY_ORDER.indexOf(type);
    if (exact !== -1) return exact;
    if (type.startsWith('starBonus')) return 0;
    if (type.startsWith('custom') || type.startsWith('extras')) return 999;
    return 900;
}

/**
 * Resolves sorted income items and daily totals for a given calendar date.
 * @param {Date} date
 * @param {Object} plannerState
 * @returns {{ items: Array<any>, totals: { shiny: number, glowy: number, starry: number } }}
 */
export function resolveDayChipItems(date, plannerState) {
    const displayYear = date.getUTCFullYear();
    const displayMonth = String(date.getUTCMonth() + 1).padStart(2, '0');
    const displayDay = String(date.getUTCDate()).padStart(2, '0');
    const monthYearKey = `${displayYear}-${displayMonth}`;
    const chipsOnThisDay = plannerState?.calendar?.dates?.[monthYearKey]?.[displayDay] || [];

    const items = [];
    const totals = { shiny: 0, glowy: 0, starry: 0 };

    for (const key in incomeData) {
        const source = incomeData[key];
        if (!source.autoGenerateInCalendar) continue;

        let isSuppressed = false;
        if (source.subCategories) {
            isSuppressed = chipsOnThisDay.some(chipId => {
                const t = chipId.replace(/^custom-/, '').split('-')[0];
                return source.subCategories.some(sub => sub.id === t);
            });
        }

        const hasManualOverride = chipsOnThisDay.some(chipId => chipId.replace(/^custom-/, '').split('-')[0] === source.id);
        if (isSuppressed || hasManualOverride) continue;

        const autoData = source.getAutomaticSchedule
            ? source.getAutomaticSchedule(date, state)
            : (source.schedule?.type === 'daily' ? { instance: date.getUTCDate() } : null);

        if (!autoData) continue;

        let income;
        if (autoData.income) {
            income = autoData.income;
        } else if (source.id === 'prospector' && state.income?.prospector?.assistedConversion) {
            income = getProspectorIncomeForDate(date, state);
        } else if (source.getBaseIncome) {
            income = source.getBaseIncome(state);
        } else {
            income = source.getIncome(state);
        }

        const s = Math.round(income.shiny || 0);
        const g = Math.round(income.glowy || 0);
        const st = Math.round(income.starry || 0);
        totals.shiny += s;
        totals.glowy += g;
        totals.starry += st;

        const isAssistedProspector = source.id === 'prospector' && Boolean(state.income?.prospector?.assistedConversion);
        items.push({
            id: `${source.id}-${autoData.instance || displayDay}-${displayYear}-${displayMonth}-cal`,
            type: source.id,
            name: translate(source.nameI18nKey || `views.income.${source.id}.title`, source.nameI18nArgs),
            className: source.className,
            shiny: s,
            glowy: g,
            starry: st,
            isFixed: !isAssistedProspector,
            isAutoPlaced: false,
            isCustom: false,
            canReturnToPool: false,
            iconUrl: source.getSVGUrl ? source.getSVGUrl(state) : (source.iconUrl || null)
        });
    }

    chipsOnThisDay.forEach(chipId => {
        const parts = chipId.split('-');
        const type = chipId.startsWith('custom-') ? parts[1] : parts[0];
        const customChips = plannerState?.calendar?.customChips || plannerState?.customChips || [];
        const customChip = customChips.find(c => c.id === chipId);
        const storedData = plannerState?.calendar?.customChipData?.[chipId] || plannerState?.customChipData?.[chipId];
        const incomeSource = getSourceById(type) || incomeData[type];
        const isAutoPlaced = chipId.endsWith('-auto');

        if (customChip || storedData) {
            const data = customChip || storedData;
            const isSwappedAutoProspector = Boolean(
                data.isSwappedAuto || (type === 'prospector' && /^custom-prospector-[^-]+-cal$/.test(chipId))
            );
            const s = Math.round(data.shiny || 0);
            const g = Math.round(data.glowy || 0);
            const st = Math.round(data.starry || 0);
            totals.shiny += s;
            totals.glowy += g;
            totals.starry += st;

            items.push({
                id: chipId,
                type: data.type || type,
                customType: data.customType || '',
                multiplier: data.multiplier,
                result: data.result,
                isRecurring: data.isRecurring,
                name: data.name || (incomeSource ? translate(incomeSource.nameI18nKey || `views.income.${type}.title`, incomeSource.nameI18nArgs) : type),
                className: incomeSource?.className || 'custom-chip-type-custom',
                shiny: s,
                glowy: g,
                starry: st,
                isFixed: isSwappedAutoProspector && !state.income?.prospector?.assistedConversion,
                isAutoPlaced,
                isCustom: !isSwappedAutoProspector,
                canReturnToPool: !isSwappedAutoProspector,
                iconUrl: incomeSource?.getSVGUrl ? incomeSource.getSVGUrl(state) : (incomeSource?.iconUrl || null)
            });
        } else if (incomeSource) {
            const income = incomeSource.getBaseIncome ? incomeSource.getBaseIncome(state) : incomeSource.getIncome(state);
            const s = Math.round(income.shiny || 0);
            const g = Math.round(income.glowy || 0);
            const st = Math.round(income.starry || 0);
            totals.shiny += s;
            totals.glowy += g;
            totals.starry += st;

            items.push({
                id: chipId,
                type,
                name: translate(incomeSource.nameI18nKey || `views.income.${type}.title`, incomeSource.nameI18nArgs),
                className: incomeSource.className,
                shiny: s,
                glowy: g,
                starry: st,
                isFixed: false,
                isAutoPlaced,
                isCustom: false,
                canReturnToPool: !incomeSource.autoGenerateInCalendar && !isAutoPlaced,
                iconUrl: incomeSource.getSVGUrl ? incomeSource.getSVGUrl(state) : (incomeSource.iconUrl || null)
            });
        }
    });

    items.sort((a, b) => getChipPriority(a.type) - getChipPriority(b.type));
    return { items, totals };
}

function buildTelemetryCardHtml(totals, dateStr, todayStr, storageForecast) {
    const incomeCellsHtml = ORE_TYPES.map(ore => `
        <div class="day-ore-stat">
            <span class="day-ore-val">${formatNumber(totals[ore])}</span>
            <clashcalc-assets-image src="assets/${ore}_ore.png" loading="eager" class="ore-icon-small" alt="${escapeHTML(translate(`entities.ores.${ore}`))}" data-i18n-alt="entities.ores.${ore}"></clashcalc-assets-image>
        </div>
    `).join('');

    const isToday = dateStr === todayStr;
    const hasForecastBalance = Boolean(storageForecast?.dailyBalancesByDate?.[dateStr]);
    const balance = hasForecastBalance
        ? storageForecast.dailyBalancesByDate[dateStr]
        : (isToday
            ? {
                shiny: Math.max(0, Number(state.storedOres?.shiny) || 0),
                glowy: Math.max(0, Number(state.storedOres?.glowy) || 0),
                starry: Math.max(0, Number(state.storedOres?.starry) || 0)
            }
            : null);

    const fillWidths = [];
    let storageSectionHtml = '';

    if (balance) {
        const overflowInfo = hasForecastBalance ? storageForecast?.overflowByDate?.[dateStr] : null;
        const titleKey = hasForecastBalance
            ? 'views.planner.dayOverview.projectedStorage'
            : 'views.planner.dayOverview.currentStorage';
        const fullLabel = translate('views.equipment.storageFullShort');
        const overCapLabel = translate('views.planner.dayOverview.overCap');

        const tilesHtml = ORE_TYPES.map(ore => {
            const val = Math.max(0, Number(balance[ore]) || 0);
            const cap = STORAGE_LIMITS[ore] || 1;
            const pct = Math.min(100, Math.round((val / cap) * 100));
            const isOverflow = Boolean(overflowInfo?.[ore]) || val > cap;
            const isFull = val >= cap;
            const capShort = formatCompactNumber(cap);
            const statusText = isOverflow ? overCapLabel : (isFull ? fullLabel : `/ ${capShort}`);
            const stateCls = isOverflow ? ' is-overflow' : (isFull ? ' is-full' : '');

            fillWidths.push({ ore, pct });

            return `
                <div class="day-storage-tile ${STORAGE_TILE_CLASSES[ore]}${stateCls}">
                    <div class="day-storage-tile-top">
                        <span class="day-storage-tile-val">${formatNumber(val)}</span>
                        <clashcalc-assets-image src="assets/${ore}_ore.png" loading="eager" class="ore-icon-tiny" alt="${escapeHTML(translate(`entities.ores.${ore}`))}"></clashcalc-assets-image>
                    </div>
                    <div class="day-storage-tile-sub">${escapeHTML(statusText)}</div>
                    <div class="day-storage-tile-meter" aria-hidden="true">
                        <div class="day-storage-tile-meter-fill" data-storage-ore="${ore}"></div>
                    </div>
                </div>
            `;
        }).join('');

        storageSectionHtml = `
            <div class="day-overview-telemetry-block">
                <div class="day-overview-telemetry-label" data-i18n="${titleKey}">${escapeHTML(translate(titleKey))}</div>
                <div class="day-overview-storage-grid">
                    ${tilesHtml}
                </div>
            </div>
        `;
    }

    return {
        html: `
            <div class="day-overview-telemetry">
                <div class="day-overview-telemetry-block">
                    <div class="day-overview-telemetry-label" data-i18n="views.planner.dayOverview.dayIncome">${escapeHTML(translate('views.planner.dayOverview.dayIncome'))}</div>
                    <div class="day-overview-telemetry-grid">
                        ${incomeCellsHtml}
                    </div>
                </div>
                ${storageSectionHtml}
            </div>
        `,
        fillWidths
    };
}

function buildMilestoneSectionHtml(milestones) {
    const uniqueMilestones = deduplicateDayMilestones(milestones);
    if (uniqueMilestones.length === 0) return '';

    const itemsHtml = uniqueMilestones.map(m => {
        const heroColor = escapeHTML(getHeroColor(m.heroName));
        const transName = escapeHTML(getEquipmentDisplayName(m.key || m.name || ''));
        const lvlPrefix = escapeHTML(translate('views.equipment.lvl'));
        const safeTargetLevel = escapeHTML(String(m.targetLevel ?? ''));
        const safeBottleneck = m.bottleneckOre ? escapeHTML(translate(`entities.ores.${m.bottleneckOre}`)) : '';
        return `
            <div class="day-overview-milestone-item" style="--equip-color: ${heroColor};">
                ${m.image ? `<clashcalc-assets-image src="${escapeHTML(m.image)}" loading="eager" class="milestone-icon"></clashcalc-assets-image>` : `<span class="milestone-fallback">${escapeHTML((m.name || '').substring(0, 2).toUpperCase())}</span>`}
                <div class="milestone-text-group">
                    <div class="milestone-title">${transName} (${lvlPrefix} ${safeTargetLevel})</div>
                    ${m.bottleneckOre ? `<div class="milestone-bottleneck">${escapeHTML(translate('views.income.ores.bottleneckLabel'))}: ${safeBottleneck}</div>` : ''}
                </div>
            </div>
        `;
    }).join('');

    return `
        <div class="day-overview-milestones">
            <div class="day-overview-section-title" data-i18n="views.planner.dayOverview.equipmentMilestone">${escapeHTML(translate('views.planner.dayOverview.equipmentMilestone'))}</div>
            <div class="day-overview-milestones-list">${itemsHtml}</div>
        </div>
    `;
}

/**
 * Builds valid target date buttons HTML for a movable chip inside the popover.
 * @param {any} item
 * @param {string} dateStr
 * @param {string} currentLang
 * @returns {string}
 */
export function buildReassignPanelHtml(item, dateStr, currentLang) {
    const candidates = getValidReassignCandidates(item, dateStr);
    const hasMovableTargets = candidates.some(c => !c.isDisabled);
    if (!hasMovableTargets) return '';

    const useGrid = candidates.length > 10;

    const pillsHtml = candidates.map(c => {
        const dObj = new Date(`${c.dateStr}T00:00:00Z`);
        const label = useGrid
            ? String(dObj.getUTCDate())
            : formatDate(dObj, { weekday: 'short', day: 'numeric' }, currentLang);
        const fullTitle = formatDate(dObj, { weekday: 'short', month: 'short', day: 'numeric' }, currentLang);
        const cls = c.isCurrent ? ' is-current' : '';
        return `
            <button type="button" class="day-overview-date-pill${cls}" data-action="apply-reassign" data-target-date="${escapeHTML(c.dateStr)}" title="${escapeHTML(fullTitle)}" ${c.isDisabled ? 'disabled' : ''}>
                ${escapeHTML(label)}
            </button>
        `;
    }).join('');

    return `
        <div class="day-overview-reassign-header">${escapeHTML(translate('views.planner.dayOverview.reassignDay'))}</div>
        <div class="day-overview-reassign-dates${useGrid ? ' is-grid' : ''}">
            ${pillsHtml}
        </div>
    `;
}

function buildChipRowsHtml(items, dateStr) {
    if (items.length === 0) {
        return `<div class="day-overview-empty" data-i18n="views.planner.dayOverview.noChips">${escapeHTML(translate('views.planner.dayOverview.noChips'))}</div>`;
    }

    const customTag = translate('views.income.shopOffers.custom');
    const reassignTitle = translate('views.planner.dayOverview.reassignDay');
    const returnTitle = translate('views.planner.dayOverview.returnToPool');
    const removeTitle = translate('actions.remove');
    const editTitle = translate('views.planner.dayOverview.editCustom');

    return `
        <div class="day-overview-chips-list">
            ${items.map((item, idx) => {
                const formatSignedOre = (val) => (val > 0 ? `+${formatNumber(val)}` : formatNumber(val));
                const hasAnyOre = Boolean(item.shiny || item.glowy || item.starry);
                const oresHtml = hasAnyOre ? `
                    <div class="chip-row-ores">
                        ${item.shiny ? `<span>${formatSignedOre(item.shiny)} <clashcalc-assets-image src="assets/shiny_ore.png" loading="eager" class="ore-icon-tiny"></clashcalc-assets-image></span>` : ''}
                        ${item.glowy ? `<span>${formatSignedOre(item.glowy)} <clashcalc-assets-image src="assets/glowy_ore.png" loading="eager" class="ore-icon-tiny"></clashcalc-assets-image></span>` : ''}
                        ${item.starry ? `<span>${formatSignedOre(item.starry)} <clashcalc-assets-image src="assets/starry_ore.png" loading="eager" class="ore-icon-tiny"></clashcalc-assets-image></span>` : ''}
                    </div>
                ` : '';

                const iconHtml = item.iconUrl
                    ? `<clashcalc-assets-image src="${escapeHTML(item.iconUrl)}" loading="eager" size="thumbnail" class="chip-row-source-icon" alt=""></clashcalc-assets-image>`
                    : `<span class="chip-row-source-svg"><clashcalc-assets-svg name="settings"></clashcalc-assets-svg></span>`;

                const tagHtml = item.isCustom
                    ? `<span class="chip-row-tag">${escapeHTML(customTag)}</span>`
                    : '';

                const canReassign = !item.isFixed && getValidReassignCandidates(item, dateStr).some(c => !c.isDisabled);
                const hasAnyAction = !item.isFixed && (canReassign || item.isCustom || item.canReturnToPool);

                const actionsHtml = !hasAnyAction ? '' : `
                    <div class="chip-row-actions">
                        ${canReassign ? `
                            <button type="button" class="chip-action-btn btn-reassign" data-action="toggle-reassign" data-item-index="${idx}" title="${escapeHTML(reassignTitle)}" aria-label="${escapeHTML(reassignTitle)}" aria-expanded="false">
                                <clashcalc-assets-svg name="planner-outline"></clashcalc-assets-svg>
                            </button>
                        ` : ''}
                        ${item.isCustom ? `
                            <button type="button" class="chip-action-btn btn-edit" data-action="edit-chip" title="${escapeHTML(editTitle)}" aria-label="${escapeHTML(editTitle)}">
                                <clashcalc-assets-svg name="edit"></clashcalc-assets-svg>
                            </button>
                            <button type="button" class="chip-action-btn btn-remove" data-action="return-chip" data-item-index="${idx}" title="${escapeHTML(removeTitle)}" aria-label="${escapeHTML(removeTitle)}">
                                <clashcalc-assets-svg name="trash"></clashcalc-assets-svg>
                            </button>
                        ` : (item.canReturnToPool ? `
                            <button type="button" class="chip-action-btn btn-remove" data-action="return-chip" data-item-index="${idx}" title="${escapeHTML(returnTitle)}" aria-label="${escapeHTML(returnTitle)}">
                                <clashcalc-assets-svg name="undo"></clashcalc-assets-svg>
                            </button>
                        ` : '')}
                    </div>
                `;

                return `
                    <div class="day-overview-chip-row ${escapeHTML(item.className || '')}" data-item-index="${idx}">
                        <div class="chip-row-main">
                            ${iconHtml}
                            <div class="chip-row-info">
                                <div class="chip-row-head">
                                    <span class="chip-row-title">${escapeHTML(item.name || '')}</span>
                                    ${tagHtml}
                                </div>
                                ${oresHtml}
                            </div>
                            ${actionsHtml}
                        </div>
                        ${canReassign ? `<div class="day-overview-reassign-panel" data-reassign-index="${idx}" hidden></div>` : ''}
                    </div>
                `;
            }).join('')}
        </div>
    `;
}

/**
 * Composes full inner HTML and fill meter percentages for the day overview popover.
 * @param {Object} params
 * @param {string} params.formattedDateHeader
 * @param {boolean} params.isToday
 * @param {{ shiny: number, glowy: number, starry: number }} params.totals
 * @param {Array<any>} params.milestones
 * @param {string} params.dateStr
 * @param {string} params.todayStr
 * @param {any} params.storageForecast
 * @param {Array<any>} params.items
 * @returns {{ html: string, fillWidths: Array<{ ore: string, pct: number }> }}
 */
export function buildDayOverviewPopoverHtml({
    formattedDateHeader,
    isToday,
    totals,
    milestones,
    dateStr,
    todayStr,
    storageForecast,
    items
}) {
    const { html: telemetryHtml, fillWidths } = buildTelemetryCardHtml(totals, dateStr, todayStr, storageForecast);

    return {
        html: `
            <div class="day-overview-header">
                <div class="day-overview-date-group">
                    <h3 class="day-overview-date">${escapeHTML(formattedDateHeader)}</h3>
                    ${isToday ? `<span class="day-overview-today-badge" data-i18n="views.planner.dayOverview.todayBadge">${escapeHTML(translate('views.planner.dayOverview.todayBadge'))}</span>` : ''}
                </div>
                <button type="button" class="day-overview-close-btn" data-action="close-popover" data-i18n-aria-label="actions.close" aria-label="${escapeHTML(translate('actions.close'))}">
                    <clashcalc-assets-svg name="close"></clashcalc-assets-svg>
                </button>
            </div>
            ${telemetryHtml}
            ${buildMilestoneSectionHtml(milestones)}
            <div class="day-overview-chips-section">
                ${buildChipRowsHtml(items, dateStr)}
            </div>
        `,
        fillWidths
    };
}
