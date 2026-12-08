import { translate } from '../../i18n/translator.js';

import {
    areStatValuesEqual,
    computeEffectiveLevels,
    computeStatDiffValue,
    formatDiffVal,
    formatStatValue,
    getStatMaxNumber,
    interpolateStatValue,
    isStatModifiable,
    isStatRange,
    MODIFIER_HERO_BOOST_MULTIPLIERS,
    scaleStatValue
} from '../../domain/equipment/modifierCalculator.js';
import { animateValue, cancelAnimation } from '../../utils/numberFormatter.js';

/**
 * Extracts raw scalar or { min, max } stat entry for a level snapshot.
 *
 * @param {any} levelObj
 * @param {number} idx
 * @param {string} metaKey
 * @returns {any}
 */
function readRawStatEntry(levelObj, idx, metaKey) {
    if (!levelObj) return 0;
    if (Array.isArray(levelObj)) return levelObj[idx];
    const raw = levelObj.stats ? levelObj.stats[metaKey] : levelObj[metaKey];
    return raw && typeof raw === 'object' && 'value' in raw ? raw.value : raw;
}

/**
 * Smoothly animates either a scalar stat number or { min, max } stat range in a DOM span.
 *
 * @param {HTMLElement | any} element
 * @param {any} startVal
 * @param {any} targetVal
 * @param {string} vUnit
 * @param {{ secondsSuffix?: string, tilesSuffix?: string }} unitOptions
 * @param {string} [suffix='']
 */
function animateStatElement(element, startVal, targetVal, vUnit, unitOptions, suffix = '') {
    if (!element || areStatValuesEqual(startVal, targetVal)) return;

    if (isStatRange(targetVal)) {
        const startMax = getStatMaxNumber(startVal);
        const startMin = isStatRange(startVal) ? startVal.min : (typeof startVal === 'number' ? startVal : 0);
        const effectiveStart = (element.__animationFrameId && element.__currentAnimatedRange)
            ? element.__currentAnimatedRange
            : (isStatRange(startVal) ? startVal : { min: startMin ?? 0, max: startMax ?? 0 });
        const deltaMax = Math.abs((targetVal.max ?? 0) - effectiveStart.max);
        const deltaMin = Math.abs((targetVal.min ?? 0) - effectiveStart.min);
        const spanDelta = Math.max(deltaMax, deltaMin);
        if (spanDelta === 0) return;

        cancelAnimation(element);
        element.__currentAnimatedRange = effectiveStart;
        const animDuration = Math.min(450, Math.max(150, Math.round(Math.log10(spanDelta + 1) * 160)));
        animateValue(element, 0, 1, animDuration, (t) => {
            const cur = interpolateStatValue(effectiveStart, targetVal, t);
            element.__currentAnimatedRange = t < 1 ? cur : undefined;
            const forceInt = Number.isInteger(effectiveStart.min) && Number.isInteger(targetVal.min) &&
                Number.isInteger(effectiveStart.max) && Number.isInteger(targetVal.max);
            return `${formatStatValue(cur, vUnit, { ...unitOptions, forceInt })}${suffix}`;
        });
        return;
    }

    if (typeof startVal === 'number' && typeof targetVal === 'number') {
        const forceInt = Number.isInteger(startVal) && Number.isInteger(targetVal);
        const delta = Math.abs(targetVal - startVal);
        const animDuration = Math.min(450, Math.max(150, Math.round(Math.log10(delta + 1) * 160)));
        animateValue(element, startVal, targetVal, animDuration, (v) => `${formatStatValue(v, vUnit, { ...unitOptions, forceInt })}${suffix}`);
    }
}

/**
 * Generates map of current stat values and progress percentages for mode interpolation.
 *
 * @param {Object} data
 * @param {Array<any>} levelsArray
 * @param {number} currentLevel
 * @param {number} calculatedMaxLevel
 * @param {string} equipmentRarity
 * @param {string} activeModifierTab
 * @returns {Record<string, {numVal: any, pct: number}>}
 */
export function getCurrentStatsStateMap(data, levelsArray, currentLevel, calculatedMaxLevel, equipmentRarity, activeModifierTab) {
    const map = {};
    if (data?.statsMeta && levelsArray.length > 0) {
        const effective = computeEffectiveLevels(currentLevel, calculatedMaxLevel, data.rarity || equipmentRarity, activeModifierTab);
        const activeLevelObj = levelsArray[effective.effectiveLevel - 1] || levelsArray[0];
        const trueMaxLevelObj = levelsArray[calculatedMaxLevel - 1] || levelsArray.at(-1);

        data.statsMeta.forEach((meta, idx) => {
            const rawVal = readRawStatEntry(activeLevelObj, idx, meta.key);
            const rawTrueMaxVal = readRawStatEntry(trueMaxLevelObj, idx, meta.key) || rawVal || 1;
            const isMod = isStatModifiable(meta);
            const multiplier = isMod ? (MODIFIER_HERO_BOOST_MULTIPLIERS[activeModifierTab] || 1.00) : 1.00;
            const baseVal = scaleStatValue(rawVal, multiplier);
            const maxNum = getStatMaxNumber(rawTrueMaxVal);
            const maxVal = (maxNum !== null && maxNum > 0) ? maxNum : 1;
            const baseScalar = getStatMaxNumber(baseVal) ?? 0;
            const basePct = Math.min(100, Math.max(0, Math.round((baseScalar / maxVal) * 100)));
            const statKey = meta.key ? `${meta.key}_${idx}` : `stat_${idx}`;
            map[statKey] = { numVal: baseVal, pct: basePct };
            if (!map[meta.key]) {
                map[meta.key] = map[statKey];
            }
        });
    }
    return map;
}

/**
 * Renders main equipment stats progress bars.
 *
 * @param {HTMLElement | null} statsProgressList
 * @param {Object} data
 * @param {Array<any>} levelsArray
 * @param {number} currentLevel
 * @param {number} calculatedMaxLevel
 * @param {string} equipmentRarity
 * @param {string} activeModifierTab
 * @param {boolean} [animateEntry=false]
 * @param {Record<string, any> | null} [previousModeMap=null]
 */
export function renderStatsProgressList(statsProgressList, data, levelsArray, currentLevel, calculatedMaxLevel, equipmentRarity, activeModifierTab, animateEntry = false, previousModeMap = null) {
    if (!statsProgressList) return;

    if (!data?.statsMeta || levelsArray.length === 0) {
        const metaList = (data?.statsMeta && data.statsMeta.length > 0) ? data.statsMeta : null;
        let barsHTML = '';
        if (metaList) {
            barsHTML = metaList.map(meta => {
                const statLabel = translate(`entities.stats.${meta.key}`);
                return `
                    <div class="stat-progress-row">
                        <div class="stat-label-line">
                            <span class="stat-name" title="${statLabel}"><span class="stat-name-text" data-i18n="entities.stats.${meta.key}">${statLabel}</span></span>
                            <span class="stat-val"><span class="stat-val-number">-</span></span>
                        </div>
                        <div class="progress-bar-bg">
                            <div class="progress-bar-fill" style="width: 0%;"></div>
                        </div>
                    </div>
                `;
            }).join('');
        } else {
            const notAvailableLabel = translate('views.equipment.dataNotAvailable');
            for (let i = 0; i < 3; i++) {
                barsHTML += `
                    <div class="stat-progress-row">
                        <div class="stat-label-line">
                            <span class="stat-name" title="${notAvailableLabel}"><span class="stat-name-text" data-i18n="views.equipment.dataNotAvailable">${notAvailableLabel}</span></span>
                            <span class="stat-val"><span class="stat-val-number">-</span></span>
                        </div>
                        <div class="progress-bar-bg">
                            <div class="progress-bar-fill" style="width: 0%;"></div>
                        </div>
                    </div>
                `;
            }
        }
        statsProgressList.innerHTML = barsHTML;
        return;
    }

    const effective = computeEffectiveLevels(currentLevel, calculatedMaxLevel, data.rarity || equipmentRarity, activeModifierTab);
    const activeLevelObj = levelsArray[effective.effectiveLevel - 1] || levelsArray[0];
    const standardLevelObj = levelsArray[currentLevel - 1] || levelsArray[0];
    const trueMaxLevelObj = levelsArray[calculatedMaxLevel - 1] || levelsArray.at(-1);
    const unitOptions = {
        secondsSuffix: translate('time.secondsSuffix') || 's',
        tilesSuffix: translate('views.equipment.tilesSuffix') || 'tiles'
    };
    /** @type {Array<{ startVal: any, targetVal: any, vUnit: string }>} */
    const animTargets = [];

    statsProgressList.innerHTML = data.statsMeta.map((meta, idx) => {
        const rawVal = readRawStatEntry(activeLevelObj, idx, meta.key);
        const rawStandardVal = readRawStatEntry(standardLevelObj, idx, meta.key);
        const rawTrueMaxVal = readRawStatEntry(trueMaxLevelObj, idx, meta.key) || rawVal || 1;
        const isMod = isStatModifiable(meta);
        const multiplier = isMod ? (MODIFIER_HERO_BOOST_MULTIPLIERS[activeModifierTab] || 1.00) : 1.00;

        const baseVal = scaleStatValue(rawVal, multiplier);
        const standardVal = scaleStatValue(rawStandardVal, 1);
        const maxNum = getStatMaxNumber(rawTrueMaxVal);
        const maxVal = (maxNum !== null && maxNum > 0) ? maxNum : 1;

        const statLabel = translate(`entities.stats.${meta.key}`);
        const baseScalar = getStatMaxNumber(baseVal) ?? 0;
        const basePct = Math.min(100, Math.max(0, Math.round((baseScalar / maxVal) * 100)));
        const statKey = meta.key ? `${meta.key}_${idx}` : `stat_${idx}`;
        const prevModeData = previousModeMap ? (previousModeMap[statKey] || previousModeMap[meta.key]) : null;
        const isModeAnim = prevModeData && prevModeData.numVal !== undefined && prevModeData.numVal !== null;

        const zeroStart = isStatRange(baseVal) ? { min: 0, max: 0 } : 0;
        const startVal = isModeAnim ? prevModeData.numVal : (animateEntry ? zeroStart : baseVal);
        const startPct = isModeAnim ? prevModeData.pct : (animateEntry ? 0 : basePct);

        const initialWidth = (animateEntry || isModeAnim) ? startPct : basePct;
        const initialValDisplay = (animateEntry || isModeAnim)
            ? formatStatValue(startVal, meta.valueUnit, unitOptions)
            : formatStatValue(baseVal, meta.valueUnit, unitOptions);

        const isModified = !areStatValuesEqual(baseVal, standardVal);
        const modifiedClass = isModified ? 'stat-val-modified' : '';
        animTargets.push({ startVal, targetVal: baseVal, vUnit: meta.valueUnit });

        return `
            <div class="stat-progress-row" data-stat-idx="${idx}">
                <div class="stat-label-line">
                    <span class="stat-name" title="${statLabel}"><span class="stat-name-text" data-i18n="entities.stats.${meta.key}">${statLabel}</span></span>
                    <span class="stat-val"><span class="stat-val-number ${modifiedClass}">${initialValDisplay}</span></span>
                </div>
                <div class="progress-bar-bg">
                    <div class="progress-bar-fill ${(animateEntry || isModeAnim) ? 'is-initial-animating' : ''}" data-target-width="${basePct}" style="width: ${initialWidth}%;"></div>
                    <div class="progress-bar-increase ${(animateEntry || isModeAnim) ? 'is-initial-animating' : ''}" data-target-width="${basePct}" style="width: ${initialWidth}%;"></div>
                    <div class="progress-bar-decrease ${(animateEntry || isModeAnim) ? 'is-initial-animating' : ''}" data-target-width="${basePct}" style="width: ${initialWidth}%;"></div>
                </div>
            </div>
        `;
    }).join('');

    if (animateEntry || previousModeMap) {
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                statsProgressList.querySelectorAll('.progress-bar-fill, .progress-bar-increase, .progress-bar-decrease').forEach((bar) => {
                    const targetWidth = bar.getAttribute('data-target-width');
                    if (targetWidth !== null) {
                        /** @type {HTMLElement} */ (bar).style.width = `${targetWidth}%`;
                    }
                });

                statsProgressList.querySelectorAll('.stat-progress-row').forEach((row, idx) => {
                    const targetInfo = animTargets[idx];
                    if (!targetInfo) return;
                    const numSpan = row.querySelector('.stat-val-number');
                    if (numSpan) {
                        animateStatElement(numSpan, targetInfo.startVal, targetInfo.targetVal, targetInfo.vUnit, unitOptions);
                    }
                });
            });
        });
    }
}

/**
 * Updates stats progress bars and numbers during table row hover for live diff comparison.
 *
 * @param {HTMLElement | null} statsProgressList
 * @param {Object} data
 * @param {Array<any>} levelsArray
 * @param {number} currentLevel
 * @param {number} calculatedMaxLevel
 * @param {string} equipmentRarity
 * @param {string} activeModifierTab
 * @param {number | null} hoverLevel
 */
export function updateStatsProgressHover(statsProgressList, data, levelsArray, currentLevel, calculatedMaxLevel, equipmentRarity, activeModifierTab, hoverLevel) {
    if (!statsProgressList || !data?.statsMeta || levelsArray.length === 0) return;

    if (!/** @type {any} */ (statsProgressList).__lastHoveredValues) {
        /** @type {any} */ (statsProgressList).__lastHoveredValues = {};
    }

    const effective = computeEffectiveLevels(currentLevel, calculatedMaxLevel, data.rarity || equipmentRarity, activeModifierTab);
    const activeLevelObj = levelsArray[effective.effectiveLevel - 1] || levelsArray[0];
    const standardLevelObj = levelsArray[currentLevel - 1] || levelsArray[0];
    const trueMaxLevelObj = levelsArray[calculatedMaxLevel - 1] || levelsArray.at(-1);

    let hoverLevelObj = null;
    if (hoverLevel !== null && hoverLevel >= 1 && hoverLevel <= levelsArray.length) {
        const clampedHoverLevel = Math.min(hoverLevel, effective.effectiveMaxLevel);
        hoverLevelObj = levelsArray[clampedHoverLevel - 1] || activeLevelObj;
    } else {
        /** @type {any} */ (statsProgressList).__lastHoveredValues = {};
    }

    const rowElements = statsProgressList.querySelectorAll('.stat-progress-row');
    const unitOptions = {
        secondsSuffix: translate('time.secondsSuffix') || 's',
        tilesSuffix: translate('views.equipment.tilesSuffix') || 'tiles'
    };

    data.statsMeta.forEach((meta, idx) => {
        const rowEl = rowElements[idx];
        if (!rowEl) return;

        const rawVal = readRawStatEntry(activeLevelObj, idx, meta.key);
        const rawTrueMaxVal = readRawStatEntry(trueMaxLevelObj, idx, meta.key) || rawVal || 1;
        const isMod = isStatModifiable(meta);
        const multiplier = isMod ? (MODIFIER_HERO_BOOST_MULTIPLIERS[activeModifierTab] || 1.00) : 1.00;

        const baseVal = scaleStatValue(rawVal, multiplier);
        const maxNum = getStatMaxNumber(rawTrueMaxVal);
        const maxVal = (maxNum !== null && maxNum > 0) ? maxNum : 1;

        const isLowerBetter = meta.deltaType === 'decrease' || meta.lowerIsBetter === true || meta.key.toLowerCase().includes('cooldown');
        const baseScalar = getStatMaxNumber(baseVal) ?? 0;
        const basePct = Math.min(100, Math.max(0, Math.round((baseScalar / maxVal) * 100)));

        let mainWidth = basePct;
        let increaseWidth = basePct;
        let decreaseWidth = basePct;
        let isComparing = false;

        const rawStandardVal = readRawStatEntry(standardLevelObj, idx, meta.key);
        const standardVal = scaleStatValue(rawStandardVal, 1);

        const isModified = !areStatValuesEqual(baseVal, standardVal);
        const modClass = isModified ? 'stat-val-modified' : '';

        let hoverVal = null;
        let diffVal = null;
        let primaryDiff = 0;

        if (hoverLevelObj && hoverLevelObj !== activeLevelObj) {
            const rawHoverVal = readRawStatEntry(hoverLevelObj, idx, meta.key);
            hoverVal = scaleStatValue(rawHoverVal, multiplier);
            diffVal = computeStatDiffValue(hoverVal, baseVal);

            if (diffVal !== null && !areStatValuesEqual(hoverVal, baseVal)) {
                primaryDiff = isStatRange(diffVal)
                    ? (diffVal.max !== 0 ? diffVal.max : diffVal.min)
                    : diffVal;
                const isSame = primaryDiff === 0;
                const isGain = isLowerBetter ? primaryDiff < 0 : primaryDiff > 0;
                const hoverScalar = getStatMaxNumber(hoverVal) ?? baseScalar;
                const hoverPct = Math.min(100, Math.max(0, Math.round((hoverScalar / maxVal) * 100)));

                if (!isSame) {
                    isComparing = true;

                    if (isGain) {
                        if (isLowerBetter) {
                            mainWidth = hoverPct;
                            increaseWidth = hoverPct;
                            decreaseWidth = basePct;
                        } else {
                            mainWidth = basePct;
                            increaseWidth = hoverPct;
                            decreaseWidth = basePct;
                        }
                    } else {
                        if (isLowerBetter) {
                            mainWidth = basePct;
                            increaseWidth = hoverPct;
                            decreaseWidth = hoverPct;
                        } else {
                            mainWidth = hoverPct;
                            increaseWidth = hoverPct;
                            decreaseWidth = basePct;
                        }
                    }
                }
            }
        }

        rowEl.classList.toggle('is-comparing', isComparing);
        const valEl = rowEl.querySelector('.stat-val');
        if (valEl) {
            const statKey = meta.key ? `${meta.key}_${idx}` : `stat_${idx}`;
            const isBaseNumeric = getStatMaxNumber(baseVal) !== null;
            if (isComparing && isBaseNumeric && hoverVal !== null && diffVal !== null) {
                const diffSign = formatDiffVal(diffVal, meta.valueUnit, unitOptions);
                const formattedBase = formatStatValue(baseVal, meta.valueUnit, unitOptions);
                const formattedHover = formatStatValue(hoverVal, meta.valueUnit, unitOptions);

                const isGain = isLowerBetter ? primaryDiff < 0 : primaryDiff > 0;
                const deltaTextClass = isGain ? 'val-increase' : 'val-decrease';

                if (!/** @type {any} */ (statsProgressList).__lastHoveredValues) {
                    /** @type {any} */ (statsProgressList).__lastHoveredValues = {};
                }
                const prevHoverVal = /** @type {any} */ (statsProgressList).__lastHoveredValues[statKey];
                const startVal = (prevHoverVal !== undefined && getStatMaxNumber(prevHoverVal) !== null) ? prevHoverVal : baseVal;
                /** @type {any} */ (statsProgressList).__lastHoveredValues[statKey] = hoverVal;

                const existingCompare = valEl.querySelector('.stat-val-compare');
                const existingHoverSpan = valEl.querySelector('.stat-val-hover');

                if (!existingCompare) {
                    valEl.innerHTML = `
                        <span class="stat-val-compare">
                            <span class="stat-val-base ${modClass}">${formattedBase}</span>
                            <span class="stat-val-arrow"><clashcalc-assets-svg name="forward" width="12" height="12"></clashcalc-assets-svg></span>
                            <span class="stat-val-hover ${deltaTextClass}">${formattedHover} (${diffSign})</span>
                        </span>
                    `;
                    const newHoverSpan = valEl.querySelector('.stat-val-hover');
                    if (newHoverSpan) {
                        animateStatElement(newHoverSpan, startVal, hoverVal, meta.valueUnit, unitOptions, ` (${diffSign})`);
                    }
                } else if (existingHoverSpan) {
                    existingHoverSpan.className = `stat-val-hover ${deltaTextClass}`;
                    animateStatElement(existingHoverSpan, startVal, hoverVal, meta.valueUnit, unitOptions, ` (${diffSign})`);
                }
            } else {
                if (hoverLevelObj && hoverLevelObj !== activeLevelObj && isBaseNumeric) {
                    /** @type {any} */ (statsProgressList).__lastHoveredValues[statKey] = baseVal;
                }
                valEl.innerHTML = `<span class="stat-val-number ${modClass}">${formatStatValue(baseVal, meta.valueUnit, unitOptions)}</span>`;
            }
        }

        const fillEl = /** @type {HTMLElement | null} */ (rowEl.querySelector('.progress-bar-fill'));
        const incEl = /** @type {HTMLElement | null} */ (rowEl.querySelector('.progress-bar-increase'));
        const decEl = /** @type {HTMLElement | null} */ (rowEl.querySelector('.progress-bar-decrease'));

        if (fillEl) fillEl.style.width = `${mainWidth}%`;
        if (incEl) incEl.style.width = `${increaseWidth}%`;
        if (decEl) decEl.style.width = `${decreaseWidth}%`;
    });
}
