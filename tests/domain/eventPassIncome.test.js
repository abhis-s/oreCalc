import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateEventPassIncome } from '../../js/domain/income/eventPassIncome.js';
import { eventPassData } from '../../js/data/incomeSources/eventPass.js';
import { currencyData } from '../../js/data/pricingData.js';
import { getPriceForTier } from '../../js/utils/incomeUtils.js';

test('calculateEventPassIncome returns free pass baseline rewards and zero costs by default', () => {
    const result = calculateEventPassIncome({});
    const freeSpec = eventPassData.free;

    assert.equal(result.type, 'free');
    assert.equal(result.eventPass, false);
    assert.equal(result.availableMedals, freeSpec.eventMedals);

    assert.equal(result.bimonthly.shiny, freeSpec.shiny);
    assert.equal(result.bimonthly.glowy, freeSpec.glowy);
    assert.equal(result.bimonthly.starry, freeSpec.starry);

    assert.equal(result.monthly.shiny, freeSpec.shiny / 2);
    assert.equal(result.monthly.glowy, freeSpec.glowy / 2);
    assert.equal(result.monthly.starry, freeSpec.starry / 2);

    for (const currencyCode in currencyData) {
        assert.equal(result.monthly[currencyCode], 0);
    }
});

test('calculateEventPassIncome computes paid event pass rewards and currency pricing', () => {
    const result = calculateEventPassIncome({ eventPass: true, includeEquipment: false });
    const paidSpec = eventPassData.event;

    assert.equal(result.type, 'event');
    assert.equal(result.eventPass, true);
    assert.equal(result.availableMedals, paidSpec.eventMedals);

    assert.equal(result.bimonthly.shiny, paidSpec.shiny);
    assert.equal(result.bimonthly.glowy, paidSpec.glowy);
    assert.equal(result.bimonthly.starry, paidSpec.starry);

    assert.equal(result.monthly.shiny, paidSpec.shiny / 2);
    assert.equal(result.monthly.glowy, paidSpec.glowy / 2);
    assert.equal(result.monthly.starry, paidSpec.starry / 2);

    for (const currencyCode in currencyData) {
        const expectedBimonthlyCost = getPriceForTier(paidSpec.priceTier, currencyCode);
        assert.equal(result.bimonthly[currencyCode], expectedBimonthlyCost);
        assert.ok(result.monthly[currencyCode] > 0);
    }
});

test('calculateEventPassIncome subtracts equipment cost when includeEquipment is true', () => {
    const freeWithEquip = calculateEventPassIncome({ eventPass: false, includeEquipment: true });
    assert.equal(freeWithEquip.availableMedals, eventPassData.free.eventMedals - eventPassData.free.equipmentCost);

    const paidWithEquip = calculateEventPassIncome({ eventPass: true, includeEquipment: true });
    assert.equal(paidWithEquip.availableMedals, eventPassData.event.eventMedals - eventPassData.event.equipmentCost);
});

test('calculateEventPassIncome adds bonusTrackMedals and purchasedMedals', () => {
    const bonusTrackMedals = 1560;
    const purchasedMedals = 2000;
    const result = calculateEventPassIncome({
        eventPass: true,
        bonusTrackMedals,
        purchasedMedals,
        includeEquipment: false
    });

    assert.equal(result.availableMedals, eventPassData.event.eventMedals + bonusTrackMedals + purchasedMedals);
});
