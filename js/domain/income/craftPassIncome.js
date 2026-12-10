import { calculateBimonthlyIncome, getPriceForTier } from '../../utils/incomeUtils.js';
import { MAX_TOWN_HALL } from '../../core/constants.js';
import { oreChestRewardsNormal } from '../../data/heroJourneyData.js';
import { CRAFT_PASS_CHEST_SCALE, craftPassData } from '../../data/incomeSources/craftPass.js';
import { currencyData } from '../../data/pricingData.js';
import { DAYS_IN_MONTH, DAYS_IN_WEEK, MONTHS_IN_BIMONTH } from '../../data/timeConstants.js';

const MAX_CRAFT_CHEST_TH = Math.max(
    ...Object.keys(oreChestRewardsNormal).map(Number).filter(n => Number.isFinite(n) && n > 0)
);

/**
 * Resolves TH-scaled average ore rewards from Craft Pass ore chests.
 *
 * @param {Partial<import('../../core/types.js').OreQuantity>} [chestCounts] - Number of shiny/glowy/starry ore chests.
 * @param {number} [townHallLevel=MAX_TOWN_HALL] - Player Town Hall level.
 * @returns {{ chestOres: import('../../core/types.js').OreQuantity, townHallLevel: number }}
 */
function resolveCraftPassChestOres(chestCounts, townHallLevel = MAX_TOWN_HALL) {
    const rawTh = Number(townHallLevel);
    const thVal = Number.isFinite(rawTh) && rawTh > 0 ? rawTh : MAX_TOWN_HALL;
    const thClamped = Math.max(8, Math.min(MAX_CRAFT_CHEST_TH, thVal));
    const tableRow = oreChestRewardsNormal[thClamped] || oreChestRewardsNormal[MAX_CRAFT_CHEST_TH];

    return {
        townHallLevel: thClamped,
        chestOres: {
            shiny: Math.round((tableRow?.shiny?.avg || 0) * CRAFT_PASS_CHEST_SCALE * (chestCounts?.shiny || 0)),
            glowy: Math.round((tableRow?.glowy?.avg || 0) * CRAFT_PASS_CHEST_SCALE * (chestCounts?.glowy || 0)),
            starry: Math.round((tableRow?.starry?.avg || 0) * CRAFT_PASS_CHEST_SCALE * (chestCounts?.starry || 0))
        }
    };
}

/**
 * Calculates ore income and costs for seasonal Craft Pass, combining fixed track rewards
 * with Town Hall scaled Ore Chest averages.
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
    const bimonthlyOres = {
        shiny: fixedOres.shiny + chestOres.shiny,
        glowy: fixedOres.glowy + chestOres.glowy,
        starry: fixedOres.starry + chestOres.starry
    };

    const bimonthlyCosts = {};
    const monthlyCosts = {};
    const weeklyCosts = {};
    const dailyCosts = {};

    for (const currencyCode in currencyData) {
        const fullCost = passConfig.priceTier ? getPriceForTier(passConfig.priceTier, currencyCode) : 0;
        bimonthlyCosts[currencyCode] = fullCost;
        monthlyCosts[currencyCode] = Math.round(fullCost / MONTHS_IN_BIMONTH);
        dailyCosts[currencyCode] = (fullCost / MONTHS_IN_BIMONTH) / DAYS_IN_MONTH;
        weeklyCosts[currencyCode] = dailyCosts[currencyCode] * DAYS_IN_WEEK;
    }

    const income = calculateBimonthlyIncome(bimonthlyOres);
    income.bimonthly = { ...income.bimonthly, ...bimonthlyCosts };
    income.monthly = { ...income.monthly, ...monthlyCosts };
    income.weekly = { ...income.weekly, ...weeklyCosts };
    income.daily = { ...income.daily, ...dailyCosts };
    income.type = isBought ? 'paid' : 'free';
    income.craftPass = isBought;
    income.fixedOres = fixedOres;
    income.chestOres = chestOres;
    income.townHallLevel = resolvedTH;
    return income;
}
