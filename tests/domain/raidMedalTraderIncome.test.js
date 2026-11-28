import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateRaidMedalTraderIncome } from '../../js/domain/income/raidMedalTraderIncome.js';
import { raidMedalTraderData } from '../../js/data/incomeSources/traders.js';

const getOffer = (ore) => raidMedalTraderData.find((o) => (o[ore] || 0) > 0);

test('calculateRaidMedalTraderIncome returns zero ores and costs when state is empty', () => {
    const result = calculateRaidMedalTraderIncome({});

    assert.equal(result.weekly.shiny, 0);
    assert.equal(result.weekly.glowy, 0);
    assert.equal(result.weekly.starry, 0);
    assert.equal(result.cost, 0);
    assert.equal(result.remaining, 0);
});

test('calculateRaidMedalTraderIncome preserves earned medals as remaining when no packs purchased', () => {
    const result = calculateRaidMedalTraderIncome({ earned: 1500, packs: {} });

    assert.equal(result.weekly.shiny, 0);
    assert.equal(result.weekly.glowy, 0);
    assert.equal(result.weekly.starry, 0);
    assert.equal(result.cost, 0);
    assert.equal(result.remaining, 1500);
});

test('calculateRaidMedalTraderIncome computes registry-derived ores and costs for full pack purchases', () => {
    const shinyOffer = getOffer('shiny');
    const glowyOffer = getOffer('glowy');
    const starryOffer = getOffer('starry');

    const packs = { shiny: 2, glowy: 2, starry: 2 };
    const expectedCost = shinyOffer.cost * packs.shiny + glowyOffer.cost * packs.glowy + starryOffer.cost * packs.starry;
    const result = calculateRaidMedalTraderIncome({ earned: expectedCost, packs });

    assert.equal(result.weekly.shiny, shinyOffer.shiny * packs.shiny);
    assert.equal(result.weekly.glowy, glowyOffer.glowy * packs.glowy);
    assert.equal(result.weekly.starry, starryOffer.starry * packs.starry);
    assert.equal(result.cost, expectedCost);
    assert.equal(result.remaining, 0);

    assert.ok(result.monthly.shiny > result.weekly.shiny);
    assert.ok(result.monthly.glowy > result.weekly.glowy);
    assert.ok(result.monthly.starry > result.weekly.starry);
});

test('calculateRaidMedalTraderIncome handles medal deficit when cost exceeds earned medals', () => {
    const starryOffer = getOffer('starry');
    const qty = 2;
    const earned = Math.max(0, starryOffer.cost * qty - 200);
    const result = calculateRaidMedalTraderIncome({ earned, packs: { starry: qty } });

    assert.equal(result.cost, starryOffer.cost * qty);
    assert.equal(result.remaining, earned - starryOffer.cost * qty);
    assert.ok(result.remaining < 0);
});
