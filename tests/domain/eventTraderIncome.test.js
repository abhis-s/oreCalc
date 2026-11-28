import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateEventTraderIncome } from '../../js/domain/income/eventTraderIncome.js';
import { eventTraderData } from '../../js/data/incomeSources/traders.js';

const getOffer = (ore) => eventTraderData.find((o) => (o[ore] || 0) > 0);

test('calculateEventTraderIncome returns zero ores and costs when no packs are selected', () => {
    const result = calculateEventTraderIncome({}, 0);
    assert.equal(result.bimonthly.shiny, 0);
    assert.equal(result.bimonthly.glowy, 0);
    assert.equal(result.bimonthly.starry, 0);
    assert.equal(result.monthly.shiny, 0);
    assert.equal(result.monthly.glowy, 0);
    assert.equal(result.monthly.starry, 0);
    assert.equal(result.cost, 0);
    assert.equal(result.remaining, 0);
    assert.equal(result.totalMedalsEarned, 0);
});

test('calculateEventTraderIncome computes registry-derived ores and medal costs for multi-pack purchases', () => {
    const shinyOffer = getOffer('shiny');
    const glowyOffer = getOffer('glowy');
    const starryOffer = getOffer('starry');

    const packs = { shiny: 2, glowy: 3, starry: 1 };
    const availableMedals = 5000;
    const result = calculateEventTraderIncome({ packs }, availableMedals);

    const expectedShiny = shinyOffer.shiny * packs.shiny;
    const expectedGlowy = glowyOffer.glowy * packs.glowy;
    const expectedStarry = starryOffer.starry * packs.starry;
    const expectedCost = shinyOffer.cost * packs.shiny + glowyOffer.cost * packs.glowy + starryOffer.cost * packs.starry;

    assert.equal(result.bimonthly.shiny, expectedShiny);
    assert.equal(result.bimonthly.glowy, expectedGlowy);
    assert.equal(result.bimonthly.starry, expectedStarry);
    assert.equal(result.monthly.shiny, expectedShiny / 2);
    assert.equal(result.monthly.glowy, expectedGlowy / 2);
    assert.equal(result.monthly.starry, expectedStarry / 2);
    assert.equal(result.cost, expectedCost);
    assert.equal(result.remaining, availableMedals - expectedCost);
    assert.equal(result.totalMedalsEarned, availableMedals);
});

test('calculateEventTraderIncome handles medal deficit gracefully with negative remaining', () => {
    const starryOffer = getOffer('starry');
    const qty = 8;
    const availableMedals = Math.max(0, starryOffer.cost * qty - 480);
    const result = calculateEventTraderIncome({ packs: { starry: qty } }, availableMedals);

    assert.equal(result.cost, starryOffer.cost * qty);
    assert.equal(result.remaining, availableMedals - starryOffer.cost * qty);
    assert.ok(result.remaining < 0);
});

test('calculateEventTraderIncome handles single ore type pack purchases', () => {
    const glowyOffer = getOffer('glowy');
    const qty = 5;
    const availableMedals = 2000;
    const glowyOnly = calculateEventTraderIncome({ packs: { glowy: qty } }, availableMedals);

    assert.equal(glowyOnly.bimonthly.shiny, 0);
    assert.equal(glowyOnly.bimonthly.glowy, glowyOffer.glowy * qty);
    assert.equal(glowyOnly.bimonthly.starry, 0);
    assert.equal(glowyOnly.cost, glowyOffer.cost * qty);
    assert.equal(glowyOnly.remaining, availableMedals - glowyOffer.cost * qty);
});
