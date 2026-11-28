import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateGemTraderIncome } from '../../js/domain/income/gemTraderIncome.js';
import { gemTraderData } from '../../js/data/incomeSources/traders.js';
import { FREE_WEEKLY_GLOWY } from '../../js/core/constants.js';

const getOffer = (ore) => gemTraderData.find((o) => (o[ore] || 0) > 0);

test('calculateGemTraderIncome returns free weekly glowy ore baseline when no packs purchased', () => {
    const result = calculateGemTraderIncome({});

    assert.equal(result.weekly.shiny, 0);
    assert.equal(result.weekly.glowy, FREE_WEEKLY_GLOWY);
    assert.equal(result.weekly.starry, 0);
    assert.equal(result.cost, 0);

    assert.ok(result.monthly.glowy > FREE_WEEKLY_GLOWY);
    assert.equal(result.monthly.shiny, 0);
    assert.equal(result.monthly.starry, 0);
});

test('calculateGemTraderIncome computes registry-derived ores and gem costs for pack purchases', () => {
    const shinyOffer = getOffer('shiny');
    const glowyOffer = getOffer('glowy');
    const starryOffer = getOffer('starry');

    const packs = { shiny: 2, glowy: 1, starry: 2 };
    const result = calculateGemTraderIncome({ packs });

    const expectedShiny = shinyOffer.shiny * packs.shiny;
    const expectedGlowy = FREE_WEEKLY_GLOWY + glowyOffer.glowy * packs.glowy;
    const expectedStarry = starryOffer.starry * packs.starry;
    const expectedCost = shinyOffer.cost * packs.shiny + glowyOffer.cost * packs.glowy + starryOffer.cost * packs.starry;

    assert.equal(result.weekly.shiny, expectedShiny);
    assert.equal(result.weekly.glowy, expectedGlowy);
    assert.equal(result.weekly.starry, expectedStarry);
    assert.equal(result.cost, expectedCost);

    assert.ok(result.monthly.shiny > expectedShiny);
    assert.ok(result.monthly.glowy > expectedGlowy);
    assert.ok(result.monthly.starry > expectedStarry);
});

test('calculateGemTraderIncome handles purchasing maximum allowed packs across all ore offers', () => {
    const packs = {};
    let expectedShiny = 0;
    let expectedGlowy = FREE_WEEKLY_GLOWY;
    let expectedStarry = 0;
    let expectedCost = 0;

    for (const offer of gemTraderData) {
        const maxQty = offer.maxPacks || 1;
        if (offer.shiny) {
            packs.shiny = maxQty;
            expectedShiny += offer.shiny * maxQty;
        } else if (offer.glowy) {
            packs.glowy = maxQty;
            expectedGlowy += offer.glowy * maxQty;
        } else if (offer.starry) {
            packs.starry = maxQty;
            expectedStarry += offer.starry * maxQty;
        }
        expectedCost += offer.cost * maxQty;
    }

    const result = calculateGemTraderIncome({ packs });
    assert.equal(result.weekly.shiny, expectedShiny);
    assert.equal(result.weekly.glowy, expectedGlowy);
    assert.equal(result.weekly.starry, expectedStarry);
    assert.equal(result.cost, expectedCost);
});

test('calculateGemTraderIncome handles zero and undefined pack counts safely', () => {
    const result = calculateGemTraderIncome({
        packs: { shiny: 0, glowy: 0, starry: 0 }
    });

    assert.equal(result.weekly.shiny, 0);
    assert.equal(result.weekly.glowy, FREE_WEEKLY_GLOWY);
    assert.equal(result.weekly.starry, 0);
    assert.equal(result.cost, 0);
});
