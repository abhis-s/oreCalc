import { MAX_TOWN_HALL } from '../../core/constants.js';
import { getEquipmentUpgradeCost } from '../../data/equipmentCommonData.js';
import { CRAFT_PASS_PRELEVEL, craftPassChestRewards, craftPassData, craftPassScheduleData } from '../../data/incomeSources/craftPass.js';
import { eventPassBaseScheduleData } from '../../data/incomeSources/eventPass.js';
import { currencyData } from '../../data/pricingData.js';
import { getPriceForTier } from '../../utils/incomeUtils.js';

const MS_PER_DAY = 86_400_000;
const CRAFT_PASS_CLAIMED_CUTOFF_DAYS_FREE = 7;
const CRAFT_PASS_CLAIMED_CUTOFF_DAYS_PAID = 3;

const CRAFT_CHEST_TH_LEVELS = Object.keys(craftPassChestRewards)
    .map(Number)
    .filter(n => Number.isFinite(n) && n > 0);
const MIN_CRAFT_CHEST_TH = Math.min(...CRAFT_CHEST_TH_LEVELS);
const MAX_CRAFT_CHEST_TH = Math.max(...CRAFT_CHEST_TH_LEVELS);

/**
 * Evaluates per-chest ore rewards for Craft Event Ore Chests at a given Town Hall level.
 *
 * @param {number} [townHallLevel=MAX_TOWN_HALL] - Player Town Hall level.
 * @returns {import('../../core/types.js').OreQuantity & Record<string, number>} Average, min/max ore rewards, and clamped Town Hall level.
 */
export function getCraftPassChestReward(townHallLevel = MAX_TOWN_HALL) {
    const rawTh = Number(townHallLevel);
    const thVal = Number.isFinite(rawTh) && rawTh > 0 ? rawTh : MAX_TOWN_HALL;
    const thClamped = Math.min(Math.max(thVal, MIN_CRAFT_CHEST_TH), MAX_CRAFT_CHEST_TH);
    const rewards = craftPassChestRewards[thClamped] || craftPassChestRewards[MAX_CRAFT_CHEST_TH];

    return {
        townHallLevel: thClamped,
        shiny: Math.round(rewards.shiny.avg),
        glowy: Math.round(rewards.glowy.avg),
        starry: Math.round(rewards.starry.avg),
        minShiny: rewards.shiny.min,
        maxShiny: rewards.shiny.max,
        minGlowy: rewards.glowy.min,
        maxGlowy: rewards.glowy.max,
        minStarry: rewards.starry.min,
        maxStarry: rewards.starry.max
    };
}

/**
 * Resolves TH-scaled average ore rewards from Craft Pass ore chests.
 *
 * @param {Partial<import('../../core/types.js').OreQuantity>} [chestCounts] - Number of shiny/glowy/starry ore chests.
 * @param {number} [townHallLevel=MAX_TOWN_HALL] - Player Town Hall level.
 * @returns {{ chestOres: import('../../core/types.js').OreQuantity, townHallLevel: number }}
 */
function resolveCraftPassChestOres(chestCounts, townHallLevel = MAX_TOWN_HALL) {
    const reward = getCraftPassChestReward(townHallLevel);

    return {
        townHallLevel: reward.townHallLevel,
        chestOres: {
            shiny: Math.round(reward.shiny * (chestCounts?.shiny || 0)),
            glowy: Math.round(reward.glowy * (chestCounts?.glowy || 0)),
            starry: Math.round(reward.starry * (chestCounts?.starry || 0))
        }
    };
}

/**
 * Calculates ore income and costs for a one-time seasonal Craft Pass, combining fixed track rewards
 * with Town Hall scaled Ore Chest averages. Recurring rate timeframes remain zeroed.
 *
 * @param {import('../../core/types.js').CraftPassIncomeState} [craftPassState={}]
 * @param {number} [townHallLevel=MAX_TOWN_HALL] - Player Town Hall level for Ore Chest scaling.
 * @returns {import('../../core/types.js').IncomeResult}
 */
export function calculateCraftPassIncome(craftPassState = {}, townHallLevel = MAX_TOWN_HALL) {
    const isBought = Boolean(craftPassState?.craftPass);
    const passConfig = isBought ? craftPassData.paid : craftPassData.free;
    const fixedOres = { shiny: passConfig.shiny, glowy: passConfig.glowy, starry: passConfig.starry };
    const { chestOres, townHallLevel: resolvedTH } = resolveCraftPassChestOres(passConfig.chests, townHallLevel);
    const perEventOres = {
        shiny: fixedOres.shiny + chestOres.shiny,
        glowy: fixedOres.glowy + chestOres.glowy,
        starry: fixedOres.starry + chestOres.starry
    };

    const perEventCosts = {};
    const zeroRates = { shiny: 0, glowy: 0, starry: 0 };

    for (const currencyCode in currencyData) {
        perEventCosts[currencyCode] = passConfig.priceTier ? getPriceForTier(passConfig.priceTier, currencyCode) : 0;
        zeroRates[currencyCode] = 0;
    }

    return {
        perEvent: { ...perEventOres, ...perEventCosts },
        daily: { ...zeroRates },
        weekly: { ...zeroRates },
        monthly: { ...zeroRates },
        bimonthly: { ...zeroRates },
        recurrence: 'oneTime',
        type: isBought ? 'paid' : 'free',
        craftPass: isBought,
        fixedOres,
        chestOres,
        townHallLevel: resolvedTH
    };
}

/**
 * Normalizes a Craft Pass schedule object into sorted UTC window descriptors.
 *
 * @param {typeof craftPassScheduleData} [schedule=craftPassScheduleData] - Craft Pass schedule configuration.
 * @returns {Array<{ year: number, month: number, dateStart: number, dateEnd: number, startUtc: number, endUtc: number }>}
 */
function buildCraftPassWindows(schedule = craftPassScheduleData) {
    const dateStart = Number(schedule?.dateStart) || 1;
    const dateEnd = Number(schedule?.dateEnd) || dateStart;
    const availableMonths = schedule?.availableMonths || {};

    /** @type {Array<{ year: number, month: number, dateStart: number, dateEnd: number, startUtc: number, endUtc: number }>} */
    const windows = [];
    for (const yearKey of Object.keys(availableMonths)) {
        const year = Number(yearKey);
        const months = availableMonths[yearKey];
        if (!Number.isFinite(year) || !Array.isArray(months)) continue;
        for (const rawMonth of months) {
            const month = Number(rawMonth);
            if (!Number.isFinite(month) || month < 1 || month > 12) continue;
            const startUtc = Date.UTC(year, month - 1, dateStart);
            const endUtc = Date.UTC(year, month - 1, dateEnd);
            windows.push({ year, month, dateStart, dateEnd, startUtc, endUtc });
        }
    }
    windows.sort((a, b) => a.startUtc - b.startUtc);
    return windows;
}

/**
 * Computes upgrade ores saved when Craft Pass unlocks eligible Legendary equipment at CRAFT_PASS_PRELEVEL.
 * Returns zeroed quantities when the pass is not purchased.
 *
 * @param {boolean} [isBought=true] - Whether the paid Craft Pass is active.
 * @returns {import('../../core/types.js').OreQuantity} Saved shiny, glowy, and starry ores.
 */
export function getCraftPassPrelevelSavedOres(isBought = true) {
    if (!isBought) return { shiny: 0, glowy: 0, starry: 0 };
    const saved = { shiny: 0, glowy: 0, starry: 0 };
    for (let lvl = 2; lvl <= CRAFT_PASS_PRELEVEL; lvl++) {
        const step = getEquipmentUpgradeCost(lvl, 'legendary', 'modern');
        saved.shiny += step.shiny || 0;
        saved.glowy += step.glowy || 0;
        saved.starry += step.starry || 0;
    }
    return saved;
}

/**
 * Evaluates Craft Pass schedule status against a reference UTC date.
 *
 * @param {Date} [referenceDate=new Date()] - Reference date to evaluate.
 * @param {typeof craftPassScheduleData} [schedule=craftPassScheduleData] - Craft Pass schedule configuration.
 * @returns {{
 *   status: 'active' | 'upcoming' | 'inactive',
 *   activeWindow: { year: number, month: number, dateStart: number, dateEnd: number } | null,
 *   nextWindow: { year: number, month: number, dateStart: number, dateEnd: number } | null,
 *   lastWindow: { year: number, month: number, dateStart: number, dateEnd: number } | null
 * }}
 */
export function getCraftPassScheduleStatus(referenceDate = new Date(), schedule = craftPassScheduleData) {
    const safeDate = (referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime()))
        ? referenceDate
        : new Date();
    const todayUtc = Date.UTC(safeDate.getUTCFullYear(), safeDate.getUTCMonth(), safeDate.getUTCDate());
    const windows = buildCraftPassWindows(schedule);

    let activeWindow = null;
    let nextWindow = null;
    let lastWindow = null;

    for (const win of windows) {
        const descriptor = { year: win.year, month: win.month, dateStart: win.dateStart, dateEnd: win.dateEnd };
        if (todayUtc >= win.startUtc && todayUtc <= win.endUtc) {
            activeWindow = descriptor;
            lastWindow = descriptor;
        } else if (todayUtc < win.startUtc) {
            if (!nextWindow) nextWindow = descriptor;
        } else {
            lastWindow = descriptor;
        }
    }

    const status = activeWindow ? 'active' : (nextWindow ? 'upcoming' : 'inactive');
    return { status, activeWindow, nextWindow, lastWindow };
}

/**
 * Computes the net one-time ore adjustment to deduct from required ores for active/upcoming
 * Craft Pass windows, expiring active windows after 3 days (paid) or 7 days (free) from start
 * and subtracting overlapping Event Pass / Event Trader rewards replaced by those months.
 *
 * @param {object} params - Forecast adjustment inputs.
 * @param {Partial<import('../../core/types.js').IncomeResult>} [params.craftPassIncome={}] - Calculated Craft Pass income.
 * @param {Partial<import('../../core/types.js').IncomeResult>} [params.eventPassIncome={}] - Calculated Event Pass income.
 * @param {Partial<import('../../core/types.js').IncomeResult>} [params.eventTraderIncome={}] - Calculated Event Trader income.
 * @param {Date} [params.referenceDate=new Date()] - Reference UTC date for cutoff evaluation.
 * @param {typeof craftPassScheduleData} [params.craftSchedule=craftPassScheduleData] - Craft Pass schedule config.
 * @param {Record<string | number, readonly number[]>} [params.eventPassBaseMonths=eventPassBaseScheduleData.availableMonths] - Base Event Pass schedule months.
 * @returns {{
 *   shiny: number,
 *   glowy: number,
 *   starry: number,
 *   craftPassCount: number,
 *   replacedEventPassCount: number,
 *   remainingWindows: Array<{ year: number, month: number, dateStart: number, dateEnd: number }>
 * }}
 */
export function calculateCraftPassForecastAdjustment({
    craftPassIncome = {},
    eventPassIncome = {},
    eventTraderIncome = {},
    referenceDate = new Date(),
    craftSchedule = craftPassScheduleData,
    eventPassBaseMonths = eventPassBaseScheduleData.availableMonths
} = {}) {
    const safeDate = (referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime()))
        ? referenceDate
        : new Date();
    const todayUtc = Date.UTC(safeDate.getUTCFullYear(), safeDate.getUTCMonth(), safeDate.getUTCDate());
    const isBought = Boolean(craftPassIncome?.craftPass);
    const cutoffDays = isBought ? CRAFT_PASS_CLAIMED_CUTOFF_DAYS_PAID : CRAFT_PASS_CLAIMED_CUTOFF_DAYS_FREE;

    const remainingWindows = buildCraftPassWindows(craftSchedule)
        .filter(win => {
            const cutoffExclusiveUtc = Math.min(win.startUtc + cutoffDays * MS_PER_DAY, win.endUtc + MS_PER_DAY);
            return todayUtc < cutoffExclusiveUtc;
        })
        .map(({ year, month, dateStart, dateEnd }) => ({ year, month, dateStart, dateEnd }));

    const craftPassCount = remainingWindows.length;
    const replacedEventPassCount = remainingWindows.filter(win => {
        const months = eventPassBaseMonths?.[win.year];
        return Array.isArray(months) && months.includes(win.month);
    }).length;

    const craftPerEvent = /** @type {Partial<import('../../core/types.js').OreQuantity>} */ (craftPassIncome?.perEvent || {});
    const eventPerEvent = /** @type {Partial<import('../../core/types.js').OreQuantity>} */ (eventPassIncome?.perEvent || {});
    const traderPerEvent = /** @type {Partial<import('../../core/types.js').OreQuantity>} */ (eventTraderIncome?.perEvent || {});

    return {
        shiny: craftPassCount * (craftPerEvent.shiny || 0) - replacedEventPassCount * ((eventPerEvent.shiny || 0) + (traderPerEvent.shiny || 0)),
        glowy: craftPassCount * (craftPerEvent.glowy || 0) - replacedEventPassCount * ((eventPerEvent.glowy || 0) + (traderPerEvent.glowy || 0)),
        starry: craftPassCount * (craftPerEvent.starry || 0) - replacedEventPassCount * ((eventPerEvent.starry || 0) + (traderPerEvent.starry || 0)),
        craftPassCount,
        replacedEventPassCount,
        remainingWindows
    };
}
