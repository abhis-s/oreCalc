import { MAX_TOWN_HALL, STAR_BONUS_2X_DEFAULTS } from '../../core/constants.js';
import { TH_UPGRADE_4X_BOOST_DAYS, getStarBonusForTownHall } from '../../data/incomeSources/starBonus.js';
import { DAYS_IN_MONTH, DAYS_IN_WEEK, MONTHS_IN_BIMONTH } from '../../data/timeConstants.js';
import { getTownHallIconUrl } from '../townHall/townHallSchedule.js';

/**
 * Calculates daily, weekly, monthly, and bimonthly ore income from Star Bonus based on
 * player Town Hall level, incorporating 2x Star Bonus event averaging and 4x Town Hall boost projections.
 *
 * @param {number | string} townHallLevel - Active Town Hall level.
 * @param {import('../../core/types.js').StarBonusIncomeState | any} [starBonusState={}] - Star bonus configuration object.
 * @returns {import('../../core/types.js').IncomeResult} Composite star bonus ore income rates and badge icon URL.
 */
export function calculateStarBonusIncome(townHallLevel, starBonusState = {}) {
    const thLevel = Math.max(1, Number(townHallLevel) || MAX_TOWN_HALL);
    const baseOres = getStarBonusForTownHall(thLevel);
    const iconUrl = getTownHallIconUrl(thLevel);

    const stateObj = (starBonusState && typeof starBonusState === 'object') ? /** @type {any} */ (starBonusState) : {};
    const config2x = stateObj["2x"] || {};
    const eventFrequency = config2x.frequency !== undefined ? config2x.frequency : STAR_BONUS_2X_DEFAULTS.frequency;
    const eventDuration = config2x.duration !== undefined ? config2x.duration : STAR_BONUS_2X_DEFAULTS.duration;
    const duration4x = TH_UPGRADE_4X_BOOST_DAYS;
    const thUpgrades = stateObj.thUpgrades || {};

    let extraInstancesPerMonth = 0;

    // 2x Star Bonus Averaging
    if (eventDuration > 0) {
        extraInstancesPerMonth += eventDuration / Math.max(1, eventFrequency);
    }

    // 4x Star Bonus (TH Upgrade) Averaging
    // Each upgrade gives duration4x days of 4x bonus (3 extra instances per day)
    // We average these over a 12-month window for long-term projection
    const upgradeCount = Object.keys(thUpgrades).length;
    if (upgradeCount > 0 && duration4x > 0) {
        const totalExtra4xInstances = upgradeCount * duration4x * 3;
        extraInstancesPerMonth += totalExtra4xInstances / 12;
    }

    const daysInMonth = DAYS_IN_MONTH;
    const starBonusSnacksPerMonth = 2;
    const totalMonthlyInstances = daysInMonth + starBonusSnacksPerMonth + extraInstancesPerMonth;

    const baseDaily = {
        shiny: (baseOres.shiny || 0),
        glowy: (baseOres.glowy || 0),
        starry: (baseOres.starry || 0),
    };
    const daily = {
        shiny: baseDaily.shiny,
        glowy: baseDaily.glowy,
        starry: baseDaily.starry,
    };
    const weekly = {
        shiny: daily.shiny * DAYS_IN_WEEK,
        glowy: daily.glowy * DAYS_IN_WEEK,
        starry: daily.starry * DAYS_IN_WEEK,
    };
    const monthly = {
        shiny: baseDaily.shiny * totalMonthlyInstances,
        glowy: baseDaily.glowy * totalMonthlyInstances,
        starry: baseDaily.starry * totalMonthlyInstances,
    };
    const bimonthly = {
        shiny: monthly.shiny * MONTHS_IN_BIMONTH,
        glowy: monthly.glowy * MONTHS_IN_BIMONTH,
        starry: monthly.starry * MONTHS_IN_BIMONTH,
    };

    return { daily, baseDaily, weekly, monthly, bimonthly, iconUrl };
}

/**
 * Resolves the effective Town Hall level for a specific date, factoring in planned Town Hall upgrades.
 *
 * @param {Date} date - Calendar date being evaluated.
 * @param {import('../../core/types.js').AppState | any} state - Application state.
 * @returns {number} Effective Town Hall level for that date.
 */
export function getEffectiveTownHallForDate(date, state) {
    let effectiveTH = Math.max(1, Number(state?.playerProfile?.townHallLevel) || MAX_TOWN_HALL);
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
        return effectiveTH;
    }
    const upgrades = state?.income?.starBonus?.thUpgrades;
    if (upgrades && typeof upgrades === 'object') {
        const year = date.getUTCFullYear();
        const month = date.getUTCMonth() + 1;
        const dateKey = `${year}-${String(month).padStart(2, '0')}`;
        for (const thStr in upgrades) {
            if (!Object.hasOwn(upgrades, thStr)) continue;
            const targetKey = upgrades[thStr];
            if (targetKey && targetKey <= dateKey) {
                const thNum = Number(thStr);
                if (Number.isFinite(thNum) && thNum > effectiveTH) {
                    effectiveTH = thNum;
                }
            }
        }
    }
    return effectiveTH;
}

/**
 * Checks whether a chip or income source type corresponds to a supported Star Bonus multiplier (`2x` or `4x`).
 *
 * @param {string | null | undefined} type - Chip or income source type identifier.
 * @returns {boolean} True for `starBonus2x` and `starBonus4x`.
 */
export function isStarBonusMultiplierType(type) {
    return type === 'starBonus2x' || type === 'starBonus4x';
}

/**
 * Normalizes a persisted or selected Star Bonus multiplier string to a supported value (`2x` or `4x`).
 *
 * @param {string | null | undefined} multiplier - Candidate multiplier string.
 * @returns {'2x' | '4x'} Normalized multiplier string.
 */
export function normalizeStarBonusMultiplier(multiplier) {
    return multiplier === '4x' ? '4x' : '2x';
}
