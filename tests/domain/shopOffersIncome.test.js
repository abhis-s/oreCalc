import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateShopOfferIncome } from '../../js/domain/income/shopOffersIncome.js';
import { shopOfferData } from '../../js/data/incomeSources/shopOffers.js';
import { DAYS_IN_MONTH, DAYS_IN_WEEK, MONTHS_IN_BIMONTH } from '../../js/data/timeConstants.js';
import { getPriceForTier } from '../../js/utils/incomeUtils.js';

const PACK_KEYS = ['shiny_large', 'glowy', 'starry', 'shiny_small'];

test('calculateShopOfferIncome returns zero ores and costs for default set 0', () => {
    const result = calculateShopOfferIncome();

    assert.equal(result.monthly.shiny, 0);
    assert.equal(result.monthly.glowy, 0);
    assert.equal(result.monthly.starry, 0);
    assert.equal(result.daily.shiny, 0);
    assert.equal(result.weekly.shiny, 0);
    assert.equal(result.bimonthly.shiny, 0);

    const explicitZero = calculateShopOfferIncome({ selectedSet: 0, '0': {} });
    assert.equal(explicitZero.monthly.shiny, 0);
});

test('calculateShopOfferIncome computes exact ore totals, timeframe scaling, and currency costs for every registered set', () => {
    for (const [setKey, setConfig] of Object.entries(shopOfferData)) {
        if (setKey === '0') continue;

        const packs = {};
        let expectedShiny = 0;
        let expectedGlowy = 0;
        let expectedStarry = 0;
        let expectedUsd = 0;

        for (const packKey of PACK_KEYS) {
            const pack = setConfig[packKey];
            if (!pack) continue;
            const qty = Math.min(2, pack.maxPacks || 1);
            packs[packKey] = qty;
            expectedShiny += (pack.shiny || 0) * qty;
            expectedGlowy += (pack.glowy || 0) * qty;
            expectedStarry += (pack.starry || 0) * qty;
            expectedUsd += getPriceForTier(pack.priceTier, 'USD') * qty;
        }

        const result = calculateShopOfferIncome({
            selectedSet: setKey,
            [setKey]: packs
        });

        assert.equal(result.monthly.shiny, expectedShiny, `Set ${setKey} monthly shiny`);
        assert.equal(result.monthly.glowy, expectedGlowy, `Set ${setKey} monthly glowy`);
        assert.equal(result.monthly.starry, expectedStarry, `Set ${setKey} monthly starry`);
        assert.equal(result.daily.shiny, expectedShiny / DAYS_IN_MONTH);
        assert.equal(result.weekly.shiny, (expectedShiny / DAYS_IN_MONTH) * DAYS_IN_WEEK);
        assert.equal(result.bimonthly.shiny, expectedShiny * MONTHS_IN_BIMONTH);

        assert.equal(result.monthly.USD, expectedUsd, `Set ${setKey} monthly USD`);
        assert.equal(result.bimonthly.USD, expectedUsd * MONTHS_IN_BIMONTH);
        assert.ok(result.monthly.EUR > 0, `Set ${setKey} monthly EUR`);
    }
});

test('calculateShopOfferIncome infers first numeric key when selectedSet is omitted', () => {
    const numericSetKey = Object.keys(shopOfferData).find((k) => /^\d+$/.test(k) && Number(k) > 0 && shopOfferData[k].shiny_large);
    assert.ok(numericSetKey, 'At least one numeric TH shop offer set with shiny_large must exist');

    const result = calculateShopOfferIncome({
        [numericSetKey]: {
            shiny_large: 1
        }
    });

    assert.equal(result.monthly.shiny, shopOfferData[numericSetKey].shiny_large.shiny);
});
