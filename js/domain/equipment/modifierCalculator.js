import { LEGENDS_LEAGUE_ID } from '../../core/constants.js';
import { formatNumber } from '../../utils/numberFormatter.js';
import { battleModifiersData } from '../../data/battleModifiersData.js';

export const ESPORTS_COMMON_DOWNGRADE = battleModifiersData.leagues.esports.equipLevelLossCommon;
export const ESPORTS_EPIC_DOWNGRADE = battleModifiersData.leagues.esports.equipLevelLossEpic;
export const ESPORTS_LEGENDARY_DOWNGRADE = battleModifiersData.leagues.esports.equipLevelLossLegendary;

export const MODIFIER_HERO_BOOST_MULTIPLIERS = Object.freeze({
    standard: battleModifiersData.leagues.standard.atkHeroMultiplier,
    legend3: battleModifiersData.leagues.legend3.atkHeroMultiplier,
    legend2: battleModifiersData.leagues.legend2.atkHeroMultiplier,
    legend1: battleModifiersData.leagues.legend1.atkHeroMultiplier,
    esports: battleModifiersData.leagues.esports.atkHeroMultiplier
});

/**
 * Resolves the recommended target equipment level for a specific Town Hall.
 *
 * @param {any} recommendation - Equipment recommendation configuration.
 * @param {number} [userTH] - User Town Hall level.
 * @returns {number | null} Recommended level or null.
 */
export function getRecommendedLevelForTownHall(recommendation, userTH) {
    if (!recommendation || !recommendation.recommendedLevels) return null;
    const { default: defaultLevel, byTownHall } = recommendation.recommendedLevels;
    if (!byTownHall) return defaultLevel || null;

    if (userTH) {
        const availableTHs = Object.keys(byTownHall)
            .map(Number)
            .filter(th => !isNaN(th) && th <= userTH)
            .sort((a, b) => b - a);

        if (availableTHs.length > 0) {
            return byTownHall[availableTHs[0]];
        }
    }

    return defaultLevel || null;
}

/**
 * Determines whether a stat definition is affected by league level modifiers (e.g. Hero Boost stat multipliers).
 *
 * @param {any} meta - Stat metadata object.
 * @returns {boolean} Whether stat is modifiable.
 */
export function isStatModifiable(meta) {
    if (!meta) return false;
    if (meta.isModifiable !== undefined) {
        return Boolean(meta.isModifiable);
    }
    return meta.category === 'heroBoost';
}

/**
 * Calculates effective equipment level and max levels under active tournament/league modifiers (e.g. Esports level downgrades).
 *
 * @param {number | string} currentLevel - Current equipment level.
 * @param {number} calculatedMaxLevel - Maximum unadjusted equipment level for Town Hall.
 * @param {string} [rarity='Common'] - Equipment rarity ('Common' | 'Epic' | 'Legendary').
 * @param {string} [modifierKey='standard'] - Active modifier mode ('standard' | 'esports' | 'legend1' | etc.).
 * @returns {import('../../core/types.js').EquipmentModifierResult} Effective level calculations.
 */
export function computeEffectiveLevels(currentLevel, calculatedMaxLevel, rarity = 'Common', modifierKey = 'standard') {
    const r = rarity ? rarity.toLowerCase() : 'common';
    const isLegendary = r === 'legendary';
    const isEpic = r === 'epic';
    const validCurrentLevel = Math.max(1, Math.min(calculatedMaxLevel, Number(currentLevel) || 1));
    const league = battleModifiersData.leagues[modifierKey] || battleModifiersData.leagues.standard;
    const downgrade = isLegendary
        ? (league.equipLevelLossLegendary || 0)
        : (isEpic ? (league.equipLevelLossEpic || 0) : (league.equipLevelLossCommon || 0));

    if (downgrade > 0) {
        const esportsMaxLevel = Math.max(1, calculatedMaxLevel - downgrade);
        const effectiveLevel = Math.max(1, Math.min(esportsMaxLevel, validCurrentLevel - downgrade));
        const effectiveMaxLevel = esportsMaxLevel;
        return {
            effectiveLevel,
            effectiveMaxLevel,
            trueMaxLevel: calculatedMaxLevel,
            isDowngraded: true,
            downgrade
        };
    }
    return {
        effectiveLevel: validCurrentLevel,
        effectiveMaxLevel: calculatedMaxLevel,
        trueMaxLevel: calculatedMaxLevel,
        isDowngraded: false,
        downgrade: 0
    };
}

/**
 * Checks whether a stat value represents a { min, max } numeric range object.
 *
 * @param {any} val - Candidate stat value.
 * @returns {val is { min: number, max: number }} True when val is a valid finite { min, max } object.
 */
export function isStatRange(val) {
    return Boolean(
        val &&
        typeof val === 'object' &&
        typeof val.min === 'number' &&
        Number.isFinite(val.min) &&
        typeof val.max === 'number' &&
        Number.isFinite(val.max)
    );
}

/**
 * Extracts the representative peak scalar for progress bars and numeric sorting.
 *
 * @param {any} val - Scalar number or { min, max } range.
 * @returns {number | null} Representative numeric upper bound, or null if non-numeric.
 */
export function getStatMaxNumber(val) {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (isStatRange(val)) return val.max;
    return null;
}

/**
 * Scales a scalar number or { min, max } range by a league multiplier, rounded to 2 decimals.
 *
 * @param {any} val - Raw stat value.
 * @param {number} [multiplier=1] - Stat multiplier.
 * @returns {any} Scaled stat value preserving scalar or range shape.
 */
export function scaleStatValue(val, multiplier = 1) {
    if (typeof val === 'number' && Number.isFinite(val)) {
        return Math.round(val * multiplier * 100) / 100;
    }
    if (isStatRange(val)) {
        return {
            min: Math.round(val.min * multiplier * 100) / 100,
            max: Math.round(val.max * multiplier * 100) / 100
        };
    }
    return val;
}

/**
 * Compares two scalar or { min, max } stat values for equality.
 *
 * @param {any} a - First stat value.
 * @param {any} b - Second stat value.
 * @returns {boolean} True if both represent the same value.
 */
export function areStatValuesEqual(a, b) {
    if (typeof a === 'number' && typeof b === 'number') return a === b;
    if (isStatRange(a) && isStatRange(b)) return a.min === b.min && a.max === b.max;
    return String(a) === String(b);
}

/**
 * Formats a scalar numeric stat cleanly for UI display.
 *
 * @param {number} num - Numeric value.
 * @param {boolean} [forceInt=false] - Whether to round to nearest integer.
 * @returns {string} Formatted localized number string.
 */
function formatStatScalar(num, forceInt = false) {
    const rounded = forceInt || Number.isInteger(num)
        ? Math.round(num)
        : (Math.round(num * 100) / 100);
    return formatNumber(rounded);
}

/**
 * Appends localized or canonical unit suffix to a formatted number/range string.
 *
 * @param {string} numStr - Formatted number or range text.
 * @param {string} [vUnit] - Stat unit descriptor.
 * @param {Object} [options={}] - Formatting options.
 * @param {string} [options.secondsSuffix='s'] - Suffix for seconds values.
 * @param {string} [options.tilesSuffix='tiles'] - Suffix for tiles values.
 * @returns {string} Formatted string with unit.
 */
function applyStatUnit(numStr, vUnit, options = {}) {
    if (vUnit === 'percentage' || vUnit === 'percent') return `${numStr}%`;
    if (vUnit === 'seconds') return `${numStr}${options.secondsSuffix || 's'}`;
    if (vUnit === 'tiles') return `${numStr} ${options.tilesSuffix || 'tiles'}`;
    return numStr;
}

/**
 * Formats a scalar number, { min, max } range object, or text stat with units.
 *
 * @param {any} val - Raw or scaled stat value.
 * @param {string} [vUnit] - Value unit descriptor.
 * @param {Object} [options={}] - Formatting options.
 * @param {boolean} [options.forceInt=false] - Whether to round bounds to integers.
 * @param {string} [options.secondsSuffix='s'] - Suffix for seconds values.
 * @param {string} [options.tilesSuffix='tiles'] - Suffix for tiles values.
 * @returns {string} Display text.
 */
export function formatStatValue(val, vUnit, options = {}) {
    if (val === undefined || val === null) return '-';
    const forceInt = Boolean(options.forceInt);
    if (isStatRange(val)) {
        const minStr = formatStatScalar(val.min, forceInt);
        const maxStr = formatStatScalar(val.max, forceInt);
        const body = minStr === maxStr ? maxStr : `${minStr} - ${maxStr}`;
        return applyStatUnit(body, vUnit, options);
    }
    if (typeof val !== 'number') return String(val);
    return applyStatUnit(formatStatScalar(val, forceInt), vUnit, options);
}

/**
 * Interpolates between two scalar or { min, max } stat values at normalized progress t in [0, 1].
 *
 * @param {any} startVal - Starting scalar or { min, max } value (or 0 on entry animation).
 * @param {any} targetVal - Target scalar or { min, max } value.
 * @param {number} progress - Normalized interpolation ratio [0..1].
 * @returns {any} Interpolated value preserving range shape if targetVal is a range.
 */
export function interpolateStatValue(startVal, targetVal, progress) {
    if (isStatRange(targetVal)) {
        const sMin = isStatRange(startVal) ? startVal.min : (typeof startVal === 'number' ? startVal : 0);
        const sMax = isStatRange(startVal) ? startVal.max : (typeof startVal === 'number' ? startVal : 0);
        const nextMin = sMin + (targetVal.min - sMin) * progress;
        const nextMax = sMax + (targetVal.max - sMax) * progress;
        return {
            min: (Number.isInteger(sMin) && Number.isInteger(targetVal.min)) ? Math.round(nextMin) : (Math.round(nextMin * 100) / 100),
            max: (Number.isInteger(sMax) && Number.isInteger(targetVal.max)) ? Math.round(nextMax) : (Math.round(nextMax * 100) / 100)
        };
    }
    if (typeof targetVal === 'number') {
        const sNum = typeof startVal === 'number' ? startVal : 0;
        const next = sNum + (targetVal - sNum) * progress;
        return (Number.isInteger(sNum) && Number.isInteger(targetVal)) ? Math.round(next) : (Math.round(next * 100) / 100);
    }
    return targetVal;
}

/**
 * Computes numeric difference between two scalar or { min, max } stat values.
 *
 * @param {any} nextVal - Target level value.
 * @param {any} baseVal - Current level value.
 * @returns {number | { min: number, max: number } | null} Difference value or null if non-numeric.
 */
export function computeStatDiffValue(nextVal, baseVal) {
    if (isStatRange(nextVal) && isStatRange(baseVal)) {
        return {
            min: Math.round((nextVal.min - baseVal.min) * 100) / 100,
            max: Math.round((nextVal.max - baseVal.max) * 100) / 100
        };
    }
    if (typeof nextVal === 'number' && typeof baseVal === 'number') {
        return Math.round((nextVal - baseVal) * 100) / 100;
    }
    return null;
}

/**
 * Formats a numeric or { min, max } stat delta value with signed prefix and units.
 *
 * @param {number | { min: number, max: number }} diffVal - Numeric difference or range delta object.
 * @param {string} [vUnit] - Value unit descriptor ('seconds' | 'tiles' | 'percentage' | 'percent').
 * @param {Object} [options={}] - Formatting options.
 * @param {string} [options.secondsSuffix='s'] - Suffix for seconds unit.
 * @param {string} [options.tilesSuffix='tiles'] - Localized suffix for tiles unit.
 * @returns {string} Formatted difference string.
 */
export function formatDiffVal(diffVal, vUnit, options = {}) {
    if (isStatRange(diffVal)) {
        const { min, max } = diffVal;
        if (min === 0 && max === 0) return '0';
        if (min === 0) return formatDiffVal(max, vUnit, options);
        if (max === 0 || min === max) return formatDiffVal(min, vUnit, options);
        if ((min > 0 && max > 0) || (min < 0 && max < 0)) {
            const sign = min < 0 ? '-' : '+';
            const rangeBody = `${formatStatScalar(Math.abs(min))} - ${formatStatScalar(Math.abs(max))}`;
            return `${sign}${applyStatUnit(rangeBody, vUnit, options)}`;
        }
        return `${formatDiffVal(min, vUnit, options)} / ${formatDiffVal(max, vUnit, options)}`;
    }
    if (typeof diffVal !== 'number' || isNaN(diffVal) || diffVal === 0) return '0';
    const isPositive = diffVal > 0;
    const absVal = Math.abs(diffVal);
    let formattedNum = '';

    if (vUnit === 'seconds' || vUnit === 'tiles') {
        const num = Math.round(absVal * 10) / 10;
        const tilesSuffix = options.tilesSuffix ? ` ${options.tilesSuffix}` : ' tiles';
        formattedNum = `${formatNumber(num)}${vUnit === 'seconds' ? (options.secondsSuffix || 's') : tilesSuffix}`;
    } else if (vUnit === 'percentage' || vUnit === 'percent') {
        const num = Number.isInteger(absVal) ? Math.round(absVal) : (Math.round(absVal * 10) / 10);
        formattedNum = `${formatNumber(num)}%`;
    } else {
        const isInt = Number.isInteger(absVal);
        const num = isInt ? Math.round(absVal) : (Math.round(absVal * 10) / 10);
        formattedNum = formatNumber(num);
    }

    return isPositive ? `+${formattedNum}` : `-${formattedNum}`;
}

/**
 * Formats a progression table delta tag comparing current vs previous level stat value.
 * Supports scalars and { min, max } range objects.
 *
 * @param {any} [currentVal] - Current level value.
 * @param {any} [prevVal] - Previous level value.
 * @param {'flat' | 'percent' | 'decrease'} [deltaType] - Delta display mode.
 * @param {string} [valueUnit='number'] - Stat unit descriptor.
 * @param {string} [category='ability'] - Stat category.
 * @returns {string} Formatted difference tag (e.g. '+20%', '+30', '+5') or empty string.
 */
export function computeStatDelta(currentVal, prevVal, deltaType, valueUnit = 'number', category = 'ability') {
    const formatScalarDelta = (cur, prev) => {
        if (prev === undefined || prev === null || prev === 0 || cur === undefined || cur === null) {
            return '';
        }
        const rawDiff = cur - prev;
        if (rawDiff === 0) return '';
        if (rawDiff < 0 && deltaType !== 'decrease') return '';

        const diff = Math.round(rawDiff * 1000) / 1000;
        const sign = diff < 0 ? '-' : '+';
        const absDiff = Math.abs(diff);

        const effectiveDeltaType = deltaType || (category === 'heroBoost' ? 'percent' : 'flat');
        if (effectiveDeltaType === 'flat' || effectiveDeltaType === 'decrease') {
            return `${sign}${formatNumber(absDiff)}`;
        }
        const pct = Math.round((Math.abs(rawDiff) / prev) * 100);
        if (pct > 99) {
            return `${sign}${formatNumber(absDiff)}`;
        }
        return `${sign}${formatNumber(pct)}%`;
    };

    if (isStatRange(currentVal) && isStatRange(prevVal)) {
        const minTag = formatScalarDelta(currentVal.min, prevVal.min);
        const maxTag = formatScalarDelta(currentVal.max, prevVal.max);
        if (!minTag && !maxTag) return '';
        if (!minTag) return maxTag;
        if (!maxTag || minTag === maxTag) return minTag;
        return `${minTag} / ${maxTag}`;
    }

    if (typeof currentVal === 'number' && typeof prevVal === 'number') {
        return formatScalarDelta(currentVal, prevVal);
    }
    return '';
}

/**
 * Resolves the equipment recommendation status and target recommendation level for the current active modifier.
 *
 * @param {any} rec - Equipment recommendation object.
 * @param {string} [modifierKey='standard'] - Active modifier mode key.
 * @param {number} [userTH=16] - User Town Hall level.
 * @param {number} [calculatedMaxLevel=18] - Equipment maximum level.
 * @param {boolean} [isUnreleasedEquipment=false] - Whether equipment is unreleased.
 * @returns {import('../../core/types.js').ModifierRecommendationResult} Resolved recommendation details.
 */
export function resolveModifierRecommendation(rec, modifierKey = 'standard', userTH = 16, calculatedMaxLevel = 18, isUnreleasedEquipment = false) {
    if (isUnreleasedEquipment) {
        return { recStatus: 'unreleased', targetRecLevel: null, isAutoMax: false };
    }
    if (!rec) return { recStatus: null, targetRecLevel: null, isAutoMax: false };

    let effectiveObj = rec;
    if (modifierKey !== 'standard' && rec.modifiers) {
        const modSpecific = rec.modifiers[modifierKey];
        const modDefault = rec.modifiers.default;
        if (modSpecific) {
            effectiveObj = {
                ...rec,
                ...modSpecific
            };
        } else if (modDefault) {
            effectiveObj = {
                ...rec,
                ...modDefault
            };
        }
    }

    const recStatus = (effectiveObj.isUnreleased || isUnreleasedEquipment)
        ? 'unreleased'
        : (effectiveObj.recStatus || (effectiveObj.isRecommended === false ? 'not_recommended' : (effectiveObj.isRecommended === true ? 'recommended' : effectiveObj.status || 'recommended')));

    let targetRecLevel = null;
    let isAutoMax = false;

    if (recStatus === 'unreleased') {
        return { recStatus: 'unreleased', targetRecLevel: null, isAutoMax: false };
    }

    if (modifierKey === 'standard') {
        targetRecLevel = getRecommendedLevelForTownHall(effectiveObj, userTH);
    }

    return {
        recStatus,
        targetRecLevel,
        isAutoMax
    };
}

/**
 * Resolves the default modifier key corresponding to a given League ID or League name.
 *
 * @param {number | string} [leagueId=0] - Numeric or string League ID.
 * @param {string} [leagueName=''] - League name.
 * @returns {string} Modifier mode key ('standard' | 'legend1' | 'legend2' | 'legend3').
 */
export function getDefaultModifierKey(leagueId = 0, leagueName = '') {
    const numericLeagueId = Number(leagueId) || 0;
    const lowerLeagueName = (leagueName || '').toLowerCase();

    if (numericLeagueId === LEGENDS_LEAGUE_ID || (lowerLeagueName.includes('legend i') && !lowerLeagueName.includes('legend ii') && !lowerLeagueName.includes('legend iii'))) {
        return 'legend1';
    }
    if (numericLeagueId === 105000035 || (lowerLeagueName.includes('legend ii') && !lowerLeagueName.includes('legend iii'))) {
        return 'legend2';
    }
    if (numericLeagueId === 105000034 || lowerLeagueName.includes('legend iii')) {
        return 'legend3';
    }

    return 'standard';
}
