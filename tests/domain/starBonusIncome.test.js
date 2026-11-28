import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_TOWN_HALL } from '../../js/core/constants.js';
import { calculateStarBonusIncome, getEffectiveTownHallForDate } from '../../js/domain/income/starBonusIncome.js';
import { getStarBonusForTownHall, townHallStarBonusData } from '../../js/data/incomeSources/starBonus.js';

test('getStarBonusForTownHall returns zero ores for TH1 through TH7', () => {
    for (let th = 1; th <= 7; th++) {
        const ores = getStarBonusForTownHall(th);
        assert.deepEqual(ores, { shiny: 0, glowy: 0, starry: 0 }, `TH${th} must provide zero ores`);
    }
});

test('getStarBonusForTownHall is monotonic and matches registry for all TH8..MAX_TOWN_HALL', () => {
    let prev = { shiny: 0, glowy: 0, starry: 0 };
    for (let th = 8; th <= MAX_TOWN_HALL; th++) {
        const ores = getStarBonusForTownHall(th);
        assert.deepEqual(ores, townHallStarBonusData[th], `TH${th} must match registry`);
        assert.ok(ores.shiny >= prev.shiny && ores.shiny > 0, `TH${th} shiny must be positive and non-decreasing`);
        assert.ok(ores.glowy >= prev.glowy && ores.glowy > 0, `TH${th} glowy must be positive and non-decreasing`);
        assert.ok(ores.starry >= prev.starry && ores.starry > 0, `TH${th} starry must be positive and non-decreasing`);
        prev = ores;
    }
});

test('getStarBonusForTownHall clamps future unreleased Town Halls to MAX_TOWN_HALL rewards', () => {
    const maxRewards = townHallStarBonusData[MAX_TOWN_HALL];
    assert.deepEqual(getStarBonusForTownHall(MAX_TOWN_HALL + 1), maxRewards);
    assert.deepEqual(getStarBonusForTownHall(99), maxRewards);
});

test('calculateStarBonusIncome scales daily, weekly, and monthly rates with 2x multiplier events', () => {
    const sampleTh = Math.min(16, MAX_TOWN_HALL);
    const base = getStarBonusForTownHall(sampleTh);
    const result = calculateStarBonusIncome(sampleTh, {
        '2x': { frequency: 2, duration: 4 }
    });

    assert.deepEqual(result.baseDaily, base);
    // Daily remains clean base daily rate without snack/event fractioning
    assert.deepEqual(result.daily, base);
    // Weekly is 7 daily instances
    assert.equal(result.weekly.shiny, base.shiny * 7);
    // Monthly includes 30 days + 2 snacks + 2 event instances = 34 instances
    assert.equal(result.monthly.shiny, base.shiny * 34);
    assert.equal(result.monthly.glowy, base.glowy * 34);
    assert.equal(result.monthly.starry, base.starry * 34);
    assert.equal(result.iconUrl, `assets/th/th${sampleTh}.png`);
});

test('calculateStarBonusIncome safely falls back to MAX_TOWN_HALL for missing or invalid Town Hall levels', () => {
    const result = calculateStarBonusIncome(undefined);
    assert.deepEqual(result.baseDaily, getStarBonusForTownHall(MAX_TOWN_HALL));
    assert.equal(result.iconUrl, `assets/th/th${MAX_TOWN_HALL}.png`);
    assert.ok(result.daily !== undefined);
    assert.ok(result.monthly !== undefined);
});

test('getEffectiveTownHallForDate steps up Town Hall based on planned upgrades in state', () => {
    const mockState = {
        playerProfile: { townHallLevel: 15 },
        income: {
            starBonus: {
                thUpgrades: {
                    '16': '2026-12',
                    '17': '2027-10'
                }
            }
        }
    };

    const before16 = new Date(Date.UTC(2026, 10, 15)); // Nov 2026
    const at16 = new Date(Date.UTC(2026, 11, 1)); // Dec 2026
    const before17 = new Date(Date.UTC(2027, 8, 30)); // Sep 2027
    const at17 = new Date(Date.UTC(2027, 9, 1)); // Oct 2027
    const future = new Date(Date.UTC(2028, 5, 1)); // Jun 2028

    assert.equal(getEffectiveTownHallForDate(before16, mockState), 15);
    assert.equal(getEffectiveTownHallForDate(at16, mockState), 16);
    assert.equal(getEffectiveTownHallForDate(before17, mockState), 16);
    assert.equal(getEffectiveTownHallForDate(at17, mockState), 17);
    assert.equal(getEffectiveTownHallForDate(future, mockState), 17);
});
