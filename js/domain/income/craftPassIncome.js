import { MAX_TOWN_HALL } from '../../core/constants.js';
import { craftPassChestRewards, craftPassData } from '../../data/incomeSources/craftPass.js';
import { currencyData } from '../../data/pricingData.js';
import { getPriceForTier } from '../../utils/incomeUtils.js';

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
