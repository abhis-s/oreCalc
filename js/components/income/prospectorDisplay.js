import { ORE_TYPES } from '../../core/constants.js';
import { oreMaxValues } from '../../data/oreConversionData.js';
import { translate } from '../../i18n/translator.js';

import { calculateRequiredOres } from '../../core/oreCalculator.js';
import { state } from '../../core/state.js';

import { convertOres, findOptimalConversionSchedule, getBaseIncome, getStepValue, getUpgradeRequirements } from '../../domain/income/prospectorManager.js';
import { getEquipmentDisplayName } from '../../utils/equipmentMetadata.js';
import { formatNumber, formatUnitValue, updateCalculatedValue } from '../../utils/numberFormatter.js';
import { escapeHTML } from '../../utils/stringUtils.js';
import { getSVG } from '../../utils/svgManager.js';

import { getGlobalPriorityList, getStepOrderErrors } from '../planner/priorityListScheduler.js';
import { setTimeframeRowLabel } from '../common/timeframeGridFactory.js';
import { dom } from '../../dom/domElements.js';

// Session-only toggle for when the planner list is empty. Never persisted to state,
// so it always resets to false (= show global) on page reload.
let _emptyPlannerSessionToggle = false;

/**
 * Toggles the session-only strategy mode when planner list is empty.
 */
export function toggleEmptyPlannerSessionMode() {
    _emptyPlannerSessionToggle = !_emptyPlannerSessionToggle;
}

/**
 * Renders Prospector daily and monthly calculated ore income and recommendation tips.
 * @param {import('../../core/types.js').IncomeResult} prospectorIncome - Calculated Prospector conversion income results.
 */
export function renderProspectorIncomeDisplay(prospectorIncome) {
    const dailyValues = prospectorIncome.daily || { shiny: 0, glowy: 0, starry: 0 };
    const monthlyValues = prospectorIncome.monthly || { shiny: 0, glowy: 0, starry: 0 };

    updateCalculatedValue(dom.income.prospector.display.daily.shiny, dailyValues.shiny);
    updateCalculatedValue(dom.income.prospector.display.daily.glowy, dailyValues.glowy);
    updateCalculatedValue(dom.income.prospector.display.daily.starry, dailyValues.starry);

    updateCalculatedValue(dom.income.prospector.display.monthly.shiny, monthlyValues.shiny);
    updateCalculatedValue(dom.income.prospector.display.monthly.glowy, monthlyValues.glowy);
    updateCalculatedValue(dom.income.prospector.display.monthly.starry, monthlyValues.starry);

    const isAssisted = state.income?.prospector?.assistedConversion !== false;
    setTimeframeRowLabel('orecalc-income-prospector-card', 'daily', isAssisted ? 'time.dailyAvg' : 'time.daily');

    updateProspectorTip();
}

function getAllUnfinishedUpgradeRequirements() {
    return calculateRequiredOres(state.heroes, { shiny: 0, glowy: 0, starry: 0 }, state.planner);
}

function generateRecommendationHtml(title, req, stored, baseIncome, isActualDays = false, subTitleInfo = '', itemImage = '', cardType = '') {
    const missing = {
        shiny: Math.max(0, req.shiny - stored.shiny),
        glowy: Math.max(0, req.glowy - stored.glowy),
        starry: Math.max(0, req.starry - stored.starry)
    };

    const infoKey = cardType === 'next' ? 'views.income.prospector.nextUpgradeHelp' : 'views.income.prospector.strategyModeHelp';
    const infoBtnHtml = `<button class="info-btn" data-info="${infoKey}" aria-label="Show Information" data-i18n-aria-label="actions.showInfo"><clashcalc-assets-svg name="info" class="info-icon" height="16" width="16"></clashcalc-assets-svg></button>`;

    if (missing.shiny === 0 && missing.glowy === 0 && missing.starry === 0) {
        return `
            <div class="prospector-rec-section" data-card-type="${cardType}">
                <div class="prospector-rec-header">
                    <span class="prospector-rec-badge">
                        ${itemImage
                            ? `<clashcalc-assets-image src="${itemImage}" alt="${title}" class="prospector-rec-icon" size="thumbnail"></clashcalc-assets-image>`
                            : getSVG('suggestion', 'prospector-rec-icon', 20, 20, 'currentColor')}
                        ${subTitleInfo ? `<span class="prospector-upgrade-subtitle">${subTitleInfo}</span>` : `<span>${title}</span>`}
                        ${infoBtnHtml}
                    </span>
                    <span class="prospector-rec-time"><span class="prospector-status-completed" data-i18n="views.planner.completed">${translate('views.planner.completed')}</span></span>
                </div>
                <div class="prospector-rec-empty">
                    <span><clashcalc-assets-svg name="check-simple" height="14" width="14"></clashcalc-assets-svg> <span data-i18n="views.income.prospector.tips.optimal">${translate('views.income.prospector.tips.optimal')}</span></span>
                </div>
            </div>
        `;
    }

    const opt = findOptimalConversionSchedule(req, stored, baseIncome);

    let timeText = '';
    if (opt.completionDays === Infinity) {
        timeText = `<span>${translate('views.planner.infinity')}</span>`;
    } else {
        const roundedOptimal = Math.ceil(opt.completionDays);
        let maxNatural = 0;
        for (const ore of ORE_TYPES) {
            if (opt.naturalDays && opt.naturalDays[ore] > maxNatural) {
                maxNatural = opt.naturalDays[ore];
            }
        }
        const roundedNatural = maxNatural === Infinity ? Infinity : Math.ceil(maxNatural);
        const optimalText = formatUnitValue(roundedOptimal, 'day', { unitDisplay: 'narrow' });

        if (roundedNatural > roundedOptimal) {
            const naturalText = roundedNatural === Infinity ? '∞' : formatUnitValue(roundedNatural, 'day', { unitDisplay: 'narrow' });
            const displayVal = `<span class="prospector-days-compare">${naturalText} <clashcalc-assets-svg name="forward" width="12" height="12"></clashcalc-assets-svg> ${optimalText}</span>`;
            timeText = `${translate('views.income.prospector.tips.readyInDuration', { duration: displayVal })}`.replace('~', '');
        } else {
            timeText = `${translate('views.income.prospector.tips.readyInDuration', { duration: optimalText })}`.replace('~', '');
        }
    }

    let listHtml = '';
    if (opt.conversions.length === 0) {
        listHtml = `
            <div class="prospector-rec-empty">
                <span class="prospector-status-success-icon"><clashcalc-assets-svg name="check-simple" height="14" width="14"></clashcalc-assets-svg></span> <span data-i18n="views.income.prospector.tips.noConversionNeeded">${translate('views.income.prospector.tips.noConversionNeeded')}</span>
            </div>
        `;
    } else {
        listHtml = '<ul class="prospector-rec-list">';
        for (const conv of opt.conversions) {
            const fromName = translate('entities.ores.' + conv.from);
            const toName = translate('entities.ores.' + conv.to);
            const fromRate = oreMaxValues[conv.from];
            const toRate = convertOres(conv.from, conv.to, fromRate);

            const fromImg = `assets/${conv.from}_ore.png`;
            const toImg = `assets/${conv.to}_ore.png`;

            const flowText = `<span>${formatNumber(fromRate)} <clashcalc-assets-image src="${fromImg}" alt="${fromName}" data-i18n-alt="entities.ores.${conv.from}" size="thumbnail"></clashcalc-assets-image></span> <clashcalc-assets-svg name="forward" width="14" height="14" class="prospector-flow-arrow"></clashcalc-assets-svg> <span>${formatNumber(toRate)} <clashcalc-assets-image src="${toImg}" alt="${toName}" data-i18n-alt="entities.ores.${conv.to}" size="thumbnail"></clashcalc-assets-image></span>`;

            let displayDays = conv.days;
            if (isActualDays && opt.completionDays !== Infinity) {
                displayDays = Math.max(1, Math.round(opt.completionDays * conv.days / 30));
            }

            listHtml += `
                <li class="prospector-rec-item">
                    <span class="day-count">${formatUnitValue(displayDays, 'day', { unitDisplay: 'narrow' })}</span>
                    <div class="conversion-flow">${flowText}</div>
                </li>
            `;
        }
        listHtml += '</ul>';
    }

    return `
        <div class="prospector-rec-section" data-card-type="${cardType}">
            <div class="prospector-rec-header">
                <span class="prospector-rec-badge">
                    ${itemImage
                        ? `<clashcalc-assets-image src="${itemImage}" alt="${title}" class="prospector-rec-icon" size="thumbnail"></clashcalc-assets-image>`
                        : getSVG('suggestion', 'prospector-rec-icon', 20, 20, 'currentColor')}
                    ${subTitleInfo ? `<span class="prospector-upgrade-subtitle">${subTitleInfo}</span>` : `<span>${title}</span>`}
                    ${infoBtnHtml}
                </span>
                <span class="prospector-rec-time">${timeText}</span>
            </div>
            ${listHtml}
        </div>
    `;
}

/**
 * Updates the visibility and content of the prospector ore conversion tip container.
 * @returns {void}
 */
export function updateProspectorTip() {
    const tipContainer = dom.income.prospector.tip?.container;
    if (!tipContainer) return;

    const goldPass = state.income.prospector?.goldPass || false;
    const assistedConversion = state.income.prospector?.assistedConversion !== undefined
        ? state.income.prospector.assistedConversion
        : true;

    if (!goldPass || !assistedConversion) {
        tipContainer.classList.remove('show');
        return;
    }

    const { globalPriorityList } = getGlobalPriorityList();
    const isPriorityListEmpty = !globalPriorityList || globalPriorityList.length === 0;

    // When the list is non-empty, clear the session toggle so it doesn't linger.
    if (!isPriorityListEmpty) _emptyPlannerSessionToggle = false;

    let firstItem = null;
    let hasOrderError = false;
    let errorItems = new Set();

    if (!isPriorityListEmpty) {
        firstItem = globalPriorityList[0];
        const errorsResult = getStepOrderErrors(globalPriorityList);
        errorItems = errorsResult.errorItems;
        const itemKey = `${firstItem.name}-${firstItem.step}`;
        hasOrderError = errorItems.has(itemKey);

        if (firstItem.error || hasOrderError) {
            const errName = getEquipmentDisplayName(firstItem.key || firstItem.name);
            tipContainer.innerHTML = `
                <div class="prospector-rec-container">
                    <div class="prospector-rec-section" data-card-type="error">
                        <div class="prospector-rec-header">
                            <span class="prospector-rec-badge">
                                ${getSVG('error', 'prospector-rec-icon', 20, 20, 'currentColor')}
                                <span><b>${errName}</b>: ${translate('views.planner.orderError')}</span>
                            </span>
                        </div>
                    </div>
                </div>
            `;
            tipContainer.classList.add('show');
            return;
        }
    }

    // When list is empty: use session-only toggle (defaults to global on every reload).
    // When list has items: use persisted strategyMode (defaults to planner).
    const mode = isPriorityListEmpty
        ? (_emptyPlannerSessionToggle ? 1 : 0)
        : (state.income.prospector?.strategyMode !== undefined ? state.income.prospector.strategyMode : 1);

    const stored = {
        shiny: parseFloat(String(state.storedOres?.shiny || 0)) || 0,
        glowy: parseFloat(String(state.storedOres?.glowy || 0)) || 0,
        starry: parseFloat(String(state.storedOres?.starry || 0)) || 0
    };

    const baseIncome = getBaseIncome(state);

    let nextHtml = '';

    if (isPriorityListEmpty) {
        if (state.derived?.isEquipmentMaxed === true && state.derived?.activeGoal && state.derived.activeGoal.preset !== 'none') {
            const goal = state.derived.activeGoal;
            nextHtml = generateRecommendationHtml(
                translate(goal.labelKey),
                goal.targetOres,
                stored,
                baseIncome,
                false,
                translate('views.equipment.goals.goalBarLabel'),
                '',
                'goal'
            );
        } else {
            nextHtml = `
                <div class="prospector-rec-section" data-card-type="next">
                    <div class="prospector-rec-header">
                        <span class="prospector-rec-badge">
                            ${getSVG('suggestion', 'prospector-rec-icon', 20, 20, 'currentColor')}
                            <span>${translate('views.income.prospector.tips.nextTitle')}</span>
                            <button class="info-btn" data-info="views.income.prospector.nextUpgradeHelp" aria-label="Show Information" data-i18n-aria-label="actions.showInfo">
                                <clashcalc-assets-svg name="info" class="info-icon" height="16" width="16"></clashcalc-assets-svg>
                            </button>
                        </span>
                    </div>
                    <div class="prospector-rec-empty">
                        <span>${translate('views.income.prospector.tips.addToPlanner', {
                            priorityList: `<button class="prospector-priority-btn" id="prospector-go-to-priority-list">${escapeHTML(translate('views.planner.priorityList'))}</button>`
                        })}</span>
                    </div>
                </div>
            `;
        }
    } else {
        const nextReq = getUpgradeRequirements(globalPriorityList, true, state);
        const currentLevel = state.heroes[firstItem.heroName]?.equipment[firstItem.name]?.level || 1;
        const subTitleNext = `<span class="upgrade-levels">${currentLevel} <clashcalc-assets-svg name="forward" width="12" height="12"></clashcalc-assets-svg> ${firstItem.targetLevel}</span>`;

        nextHtml = generateRecommendationHtml(
            translate('views.income.prospector.tips.nextTitle'),
            nextReq,
            stored,
            baseIncome,
            true,
            subTitleNext,
            firstItem.image,
            'next'
        );
    }

    let overallHtml = '';
    if (mode === 0) {
        const overallReq = getAllUnfinishedUpgradeRequirements();
        overallHtml = generateRecommendationHtml(
            translate('views.income.prospector.tips.globalStrategyTitle'),
            overallReq,
            stored,
            baseIncome,
            false,
            '',
            '',
            'overall'
        );
    } else {
        if (isPriorityListEmpty) {
            if (state.derived?.isEquipmentMaxed === true && state.derived?.activeGoal && state.derived.activeGoal.preset !== 'none') {
                const goal = state.derived.activeGoal;
                overallHtml = generateRecommendationHtml(
                    translate(goal.labelKey),
                    goal.targetOres,
                    stored,
                    baseIncome,
                    false,
                    translate('views.equipment.goals.goalBarLabel'),
                    '',
                    'goal'
                );
            } else {
                overallHtml = `
                    <div class="prospector-rec-section" data-card-type="overall">
                        <div class="prospector-rec-header">
                            <span class="prospector-rec-badge">
                                ${getSVG('suggestion', 'prospector-rec-icon', 20, 20, 'currentColor')}
                                <span>${translate('views.income.prospector.tips.plannerTitle')}</span>
                                <button class="info-btn" data-info="views.income.prospector.strategyModeHelp" aria-label="Show Information" data-i18n-aria-label="actions.showInfo">
                                    <clashcalc-assets-svg name="info" class="info-icon" height="16" width="16"></clashcalc-assets-svg>
                                </button>
                            </span>
                        </div>
                        <div class="prospector-rec-empty">
                            <span>${translate('views.income.prospector.tips.addToPlanner', {
                                priorityList: `<button class="prospector-priority-btn" id="prospector-go-to-priority-list-planner">${escapeHTML(translate('views.planner.priorityList'))}</button>`
                            })}</span>
                        </div>
                    </div>
                `;
            }
        } else {
            const overallReq = getUpgradeRequirements(globalPriorityList, false, state);
            overallHtml = generateRecommendationHtml(
                translate('views.income.prospector.tips.plannerTitle'),
                overallReq,
                stored,
                baseIncome,
                false,
                '',
                '',
                'overall'
            );
        }
    }

    tipContainer.innerHTML = `
        <div class="prospector-rec-container">
            ${nextHtml}
            ${overallHtml}
        </div>
    `;
    tipContainer.classList.add('show');
}

/**
 * Computes recommended daily conversion amounts based on active planner priorities.
 * @param {string} fromOre - Source ore type ('shiny' | 'glowy').
 * @param {string} toOre - Target converted ore type ('glowy' | 'starry').
 * @returns {{ preferred: number, fallback: number, exceeds: boolean }} Object containing preferred and fallback amounts.
 */
export function getRecommendedProspectorAmounts(fromOre, toOre) {
    const { globalPriorityList } = getGlobalPriorityList();
    const isPriorityListEmpty = !globalPriorityList || globalPriorityList.length === 0;
    // Mirror the same session-only toggle logic used in updateProspectorTip
    const mode = isPriorityListEmpty
        ? (_emptyPlannerSessionToggle ? 1 : 0)
        : (state.income.prospector?.strategyMode !== undefined ? state.income.prospector.strategyMode : 1);

    let req;
    if (mode === 0) {
        req = getAllUnfinishedUpgradeRequirements();
    } else {
        req = getUpgradeRequirements(globalPriorityList, false, state);
    }

    const stored = {
        shiny: parseFloat(String(state.storedOres?.shiny || 0)) || 0,
        glowy: parseFloat(String(state.storedOres?.glowy || 0)) || 0,
        starry: parseFloat(String(state.storedOres?.starry || 0)) || 0
    };

    const baseIncome = getBaseIncome(state);

    const missing = {
        shiny: Math.max(0, req.shiny - stored.shiny),
        glowy: Math.max(0, req.glowy - stored.glowy),
        starry: Math.max(0, req.starry - stored.starry)
    };

    const conversionFactor = convertOres(fromOre, toOre, 1000) / 1000;
    const num = (missing[toOre] * baseIncome[fromOre]) - (missing[fromOre] * baseIncome[toOre]);
    const den = (conversionFactor * missing[fromOre]) + missing[toOre];

    if (den <= 0 || num <= 0) {
        return { preferred: 0, fallback: 0, exceeds: false };
    }

    const rawN = num / den;
    const step = getStepValue(fromOre, toOre);
    let preferred = Math.round(rawN / step) * step;

    // Preferred is capped by maximum conversion limit (e.g. 2000 shiny)
    const dailyLimit = oreMaxValues[fromOre];
    preferred = Math.max(0, Math.min(preferred, dailyLimit));

    const incomeLimit = baseIncome[fromOre];
    const fallback = Math.max(0, Math.min(preferred, incomeLimit));

    const exceeds = preferred > incomeLimit + 1e-3;

    return { preferred, fallback, exceeds };
}
