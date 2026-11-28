import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { calculateCraftPassIncome, calculateCraftPassTraderIncome } from '../../js/domain/income/craftPassIncome.js';
import { craftPassData } from '../../js/data/incomeSources/craftPass.js';
import { currencyData } from '../../js/data/pricingData.js';
import { getPriceForTier } from '../../js/utils/incomeUtils.js';

describe('Craft Pass Income Domain Suite', () => {
    test('calculateCraftPassIncome returns zero ores and zero costs when craft pass is inactive', () => {
        const result = calculateCraftPassIncome({ craftPass: false });

        assert.equal(result.type, 'free');
        assert.equal(result.craftPass, false);
        assert.equal(result.monthly.shiny, 0);
        assert.equal(result.monthly.glowy, 0);
        assert.equal(result.monthly.starry, 0);

        for (const code in currencyData) {
            assert.equal(result.monthly[code], 0);
            assert.equal(result.bimonthly[code], 0);
        }
    });

    test('calculateCraftPassIncome calculates configured tier costs across all currencies when active', () => {
        const result = calculateCraftPassIncome({ craftPass: true });

        assert.equal(result.type, 'paid');
        assert.equal(result.craftPass, true);
        assert.equal(result.monthly.shiny, craftPassData.paid.shiny / 2);
        assert.equal(result.monthly.glowy, craftPassData.paid.glowy / 2);
        assert.equal(result.monthly.starry, craftPassData.paid.starry / 2);

        for (const code in currencyData) {
            const expectedBimonthly = getPriceForTier(craftPassData.paid.priceTier, code);
            assert.equal(result.bimonthly[code], expectedBimonthly);
            assert.equal(result.monthly[code], Math.round(expectedBimonthly / 2));
            assert.ok(result.daily[code] > 0);
            assert.ok(result.weekly[code] > 0);
        }
    });

    test('calculateCraftPassIncome safely handles undefined or null state input', () => {
        const result = calculateCraftPassIncome(null);

        assert.equal(result.type, 'free');
        assert.equal(result.craftPass, false);
        assert.equal(result.monthly.shiny, 0);
    });

    test('calculateCraftPassTraderIncome returns zeroed timeframe rates and remaining currency safely', () => {
        const result = calculateCraftPassTraderIncome(null, 250);

        assert.equal(result.daily.shiny, 0);
        assert.equal(result.weekly.glowy, 0);
        assert.equal(result.monthly.starry, 0);
        assert.equal(result.bimonthly.starry, 0);
        assert.equal(result.cost, 0);
        assert.equal(result.remaining, 250);
        assert.equal(result.totalMedalsEarned, 250);
    });
});
