import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { calculateCraftPassIncome } from '../../js/domain/income/craftPassIncome.js';
import { CRAFT_PASS_CHEST_SCALE, craftPassData } from '../../js/data/incomeSources/craftPass.js';
import { oreChestRewardsNormal } from '../../js/data/heroJourneyData.js';
import { MAX_TOWN_HALL } from '../../js/core/constants.js';
import { currencyData } from '../../js/data/pricingData.js';
import { getPriceForTier } from '../../js/utils/incomeUtils.js';

describe('Craft Pass Income Domain Suite', () => {
    test('calculateCraftPassIncome returns free fixed + TH-scaled chest rewards and zero costs when craft pass is inactive', () => {
        const result = calculateCraftPassIncome({ craftPass: false }, 8);
        const thRow = oreChestRewardsNormal[8];
        const expectedChest = {
            shiny: Math.round(thRow.shiny.avg * CRAFT_PASS_CHEST_SCALE * craftPassData.free.chests.shiny),
            glowy: Math.round(thRow.glowy.avg * CRAFT_PASS_CHEST_SCALE * craftPassData.free.chests.glowy),
            starry: Math.round(thRow.starry.avg * CRAFT_PASS_CHEST_SCALE * craftPassData.free.chests.starry)
        };

        assert.equal(result.type, 'free');
        assert.equal(result.craftPass, false);
        assert.equal(result.townHallLevel, 8);
        assert.deepEqual(result.fixedOres, { shiny: craftPassData.free.shiny, glowy: craftPassData.free.glowy, starry: craftPassData.free.starry });
        assert.deepEqual(result.chestOres, expectedChest);
        assert.equal(result.monthly.shiny, (craftPassData.free.shiny + expectedChest.shiny) / 2);
        assert.equal(result.monthly.glowy, (craftPassData.free.glowy + expectedChest.glowy) / 2);
        assert.equal(result.monthly.starry, (craftPassData.free.starry + expectedChest.starry) / 2);

        for (const code in currencyData) {
            assert.equal(result.monthly[code], 0);
            assert.equal(result.bimonthly[code], 0);
        }
    });

    test('calculateCraftPassIncome calculates paid fixed + TH-scaled chest rewards and tier costs when active', () => {
        const result = calculateCraftPassIncome({ craftPass: true }, 13);
        const thRow = oreChestRewardsNormal[13];
        const expectedChest = {
            shiny: Math.round(thRow.shiny.avg * CRAFT_PASS_CHEST_SCALE * craftPassData.paid.chests.shiny),
            glowy: Math.round(thRow.glowy.avg * CRAFT_PASS_CHEST_SCALE * craftPassData.paid.chests.glowy),
            starry: Math.round(thRow.starry.avg * CRAFT_PASS_CHEST_SCALE * craftPassData.paid.chests.starry)
        };

        assert.equal(result.type, 'paid');
        assert.equal(result.craftPass, true);
        assert.equal(result.townHallLevel, 13);
        assert.deepEqual(result.fixedOres, { shiny: craftPassData.paid.shiny, glowy: craftPassData.paid.glowy, starry: craftPassData.paid.starry });
        assert.deepEqual(result.chestOres, expectedChest);
        assert.equal(result.monthly.shiny, (craftPassData.paid.shiny + expectedChest.shiny) / 2);
        assert.equal(result.monthly.glowy, (craftPassData.paid.glowy + expectedChest.glowy) / 2);
        assert.equal(result.monthly.starry, (craftPassData.paid.starry + expectedChest.starry) / 2);

        for (const code in currencyData) {
            const expectedBimonthly = getPriceForTier(craftPassData.paid.priceTier, code);
            assert.equal(result.bimonthly[code], expectedBimonthly);
            assert.equal(result.monthly[code], Math.round(expectedBimonthly / 2));
            assert.ok(result.daily[code] > 0);
            assert.ok(result.weekly[code] > 0);
        }
    });

    test('calculateCraftPassIncome safely handles undefined or null state input using MAX_TOWN_HALL', () => {
        const result = calculateCraftPassIncome(null);
        const maxRow = oreChestRewardsNormal[MAX_TOWN_HALL];
        const expectedShiny = craftPassData.free.shiny + Math.round(maxRow.shiny.avg * CRAFT_PASS_CHEST_SCALE * craftPassData.free.chests.shiny);

        assert.equal(result.type, 'free');
        assert.equal(result.craftPass, false);
        assert.equal(result.townHallLevel, MAX_TOWN_HALL);
        assert.equal(result.monthly.shiny, expectedShiny / 2);
    });

    test('calculateCraftPassIncome clamps out-of-range Town Hall levels to chest table bounds', () => {
        const lowTH = calculateCraftPassIncome({ craftPass: false }, 5);
        const highTH = calculateCraftPassIncome({ craftPass: true }, 99);

        assert.equal(lowTH.townHallLevel, 8);
        assert.equal(highTH.townHallLevel, MAX_TOWN_HALL);
    });
});
