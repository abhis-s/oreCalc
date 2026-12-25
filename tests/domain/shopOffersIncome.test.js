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

test('calculateShopOfferIncome infers newSet when selectedSet is omitted and falls back to 0', () => {
    const inferredNewSet = calculateShopOfferIncome({
        '0': {},
        newSet: {
            shiny_large: 1
        }
    });
    assert.equal(inferredNewSet.monthly.shiny, shopOfferData.newSet.shiny_large.shiny);

    const omittedNoneOnly = calculateShopOfferIncome({ '0': {} });
    assert.equal(omittedNoneOnly.monthly.shiny, 0);
});

test('calculateShopOfferIncome returns zero for removed legacy sets and computes custom offers', () => {
    const legacy = calculateShopOfferIncome({
        selectedSet: '16',
        '16': { shiny_large: 2 }
    });
    assert.equal(legacy.monthly.shiny, 0);
    assert.equal(legacy.monthly.USD || 0, 0);

    const custom = calculateShopOfferIncome({
        selectedSet: 'custom',
        custom: { shiny: 5000, glowy: 250, starry: 25, priceTier: 'tier5' }
    });
    assert.equal(custom.monthly.shiny, 5000);
    assert.equal(custom.monthly.glowy, 250);
    assert.equal(custom.monthly.starry, 25);
    assert.equal(custom.monthly.USD, getPriceForTier('tier5', 'USD'));
});
