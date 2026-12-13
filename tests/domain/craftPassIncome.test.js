import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { calculateCraftPassIncome, getCraftPassChestReward } from '../../js/domain/income/craftPassIncome.js';
import { craftPassChestRewards, craftPassData } from '../../js/data/incomeSources/craftPass.js';
import { MAX_TOWN_HALL } from '../../js/core/constants.js';
import { currencyData } from '../../js/data/pricingData.js';
import { getPriceForTier } from '../../js/utils/incomeUtils.js';

describe('Craft Pass Income Domain Suite', () => {
    test('getCraftPassChestReward matches registry, satisfies min <= avg <= max, and is monotonic across Town Halls', () => {
        const thLevels = Object.keys(craftPassChestRewards).map(Number).sort((a, b) => a - b);
        let prevShiny = 0;
        let prevGlowy = 0;
        let prevStarry = 0;

        for (const th of thLevels) {
            const expected = craftPassChestRewards[th];
            const reward = getCraftPassChestReward(th);

            assert.equal(reward.townHallLevel, th);
            assert.equal(reward.shiny, expected.shiny.avg);
            assert.equal(reward.minShiny, expected.shiny.min);
            assert.equal(reward.maxShiny, expected.shiny.max);
            assert.equal(reward.glowy, expected.glowy.avg);
            assert.equal(reward.minGlowy, expected.glowy.min);
            assert.equal(reward.maxGlowy, expected.glowy.max);
            assert.equal(reward.starry, expected.starry.avg);
            assert.equal(reward.minStarry, expected.starry.min);
            assert.equal(reward.maxStarry, expected.starry.max);

            assert.equal((reward.minShiny + reward.maxShiny) / 2, reward.shiny);
            assert.equal((reward.minGlowy + reward.maxGlowy) / 2, reward.glowy);
            assert.equal((reward.minStarry + reward.maxStarry) / 2, reward.starry);

            assert.ok(reward.shiny >= prevShiny);
            assert.ok(reward.glowy >= prevGlowy);
            assert.ok(reward.starry >= prevStarry);

            prevShiny = reward.shiny;
            prevGlowy = reward.glowy;
            prevStarry = reward.starry;
        }
    });

    test('calculateCraftPassIncome returns free fixed + TH-scaled chest rewards and zero costs when craft pass is inactive', () => {
        const result = calculateCraftPassIncome({ craftPass: false }, 8);
        const thRow = craftPassChestRewards[8];
        const expectedChest = {
            shiny: Math.round(thRow.shiny.avg * craftPassData.free.chests.shiny),
            glowy: Math.round(thRow.glowy.avg * craftPassData.free.chests.glowy),
            starry: Math.round(thRow.starry.avg * craftPassData.free.chests.starry)
        };

        assert.equal(result.type, 'free');
        assert.equal(result.craftPass, false);
        assert.equal(result.recurrence, 'oneTime');
        assert.equal(result.townHallLevel, 8);
        assert.deepEqual(result.fixedOres, { shiny: craftPassData.free.shiny, glowy: craftPassData.free.glowy, starry: craftPassData.free.starry });
        assert.deepEqual(result.chestOres, expectedChest);
        assert.equal(result.perEvent.shiny, craftPassData.free.shiny + expectedChest.shiny);
        assert.equal(result.perEvent.glowy, craftPassData.free.glowy + expectedChest.glowy);
        assert.equal(result.perEvent.starry, craftPassData.free.starry + expectedChest.starry);

        for (const tf of ['daily', 'weekly', 'monthly', 'bimonthly']) {
            assert.equal(result[tf].shiny, 0);
            assert.equal(result[tf].glowy, 0);
            assert.equal(result[tf].starry, 0);
        }

        for (const code in currencyData) {
            assert.equal(result.perEvent[code], 0);
            assert.equal(result.daily[code], 0);
            assert.equal(result.weekly[code], 0);
            assert.equal(result.monthly[code], 0);
            assert.equal(result.bimonthly[code], 0);
        }
    });

    test('calculateCraftPassIncome calculates paid fixed + TH-scaled chest rewards and per-event costs while zeroing recurring rates', () => {
        const result = calculateCraftPassIncome({ craftPass: true }, 13);
        const thRow = craftPassChestRewards[13];
        const expectedChest = {
            shiny: Math.round(thRow.shiny.avg * craftPassData.paid.chests.shiny),
            glowy: Math.round(thRow.glowy.avg * craftPassData.paid.chests.glowy),
            starry: Math.round(thRow.starry.avg * craftPassData.paid.chests.starry)
        };

        assert.equal(result.type, 'paid');
        assert.equal(result.craftPass, true);
        assert.equal(result.recurrence, 'oneTime');
        assert.equal(result.townHallLevel, 13);
        assert.deepEqual(result.fixedOres, { shiny: craftPassData.paid.shiny, glowy: craftPassData.paid.glowy, starry: craftPassData.paid.starry });
        assert.deepEqual(result.chestOres, expectedChest);
        assert.equal(result.perEvent.shiny, craftPassData.paid.shiny + expectedChest.shiny);
        assert.equal(result.perEvent.glowy, craftPassData.paid.glowy + expectedChest.glowy);
        assert.equal(result.perEvent.starry, craftPassData.paid.starry + expectedChest.starry);

        for (const tf of ['daily', 'weekly', 'monthly', 'bimonthly']) {
            assert.equal(result[tf].shiny, 0);
            assert.equal(result[tf].glowy, 0);
            assert.equal(result[tf].starry, 0);
        }

        for (const code in currencyData) {
            const expectedPerEvent = getPriceForTier(craftPassData.paid.priceTier, code);
            assert.equal(result.perEvent[code], expectedPerEvent);
            assert.equal(result.daily[code], 0);
            assert.equal(result.weekly[code], 0);
            assert.equal(result.monthly[code], 0);
            assert.equal(result.bimonthly[code], 0);
        }
    });

    test('calculateCraftPassIncome safely handles undefined or null state input using MAX_TOWN_HALL', () => {
        const result = calculateCraftPassIncome(null);
        const maxRow = craftPassChestRewards[MAX_TOWN_HALL];
        const expectedShiny = craftPassData.free.shiny + Math.round(maxRow.shiny.avg * craftPassData.free.chests.shiny);

        assert.equal(result.type, 'free');
        assert.equal(result.craftPass, false);
        assert.equal(result.recurrence, 'oneTime');
        assert.equal(result.townHallLevel, MAX_TOWN_HALL);
        assert.equal(result.perEvent.shiny, expectedShiny);
        assert.equal(result.monthly.shiny, 0);
    });

    test('calculateCraftPassIncome clamps out-of-range Town Hall levels to chest table bounds', () => {
        const lowTH = calculateCraftPassIncome({ craftPass: false }, 5);
        const highTH = calculateCraftPassIncome({ craftPass: true }, 99);

        assert.equal(lowTH.townHallLevel, 8);
        assert.equal(highTH.townHallLevel, MAX_TOWN_HALL);
    });
});
