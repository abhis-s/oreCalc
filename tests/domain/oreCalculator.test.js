import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateRequiredOres } from '../../js/core/oreCalculator.js';
import { getEquipmentMaxLevel, getEquipmentUpgradeCost } from '../../js/data/equipmentCommonData.js';

function sumEquipmentCost(startLevel, targetLevel, rarity, costSchedule = 'classic') {
    const totals = { shiny: 0, glowy: 0, starry: 0 };
    for (let lvl = startLevel + 1; lvl <= targetLevel; lvl++) {
        const cost = getEquipmentUpgradeCost(lvl, rarity, costSchedule);
        totals.shiny += cost.shiny || 0;
        totals.glowy += cost.glowy || 0;
        totals.starry += cost.starry || 0;
    }
    return totals;
}

test('calculateRequiredOres returns zero when no heroes or equipment are checked', () => {
    const heroesState = {
        barbarianKing: {
            level: 50,
            enabled: false,
            equipment: {
                barbarianPuppet: { level: 1, checked: false }
            }
        }
    };
    const storedOres = { shiny: 0, glowy: 0, starry: 0 };
    const plannerMaxLevels = {};

    const result = calculateRequiredOres(heroesState, storedOres, plannerMaxLevels);
    assert.deepEqual(result, { shiny: 0, glowy: 0, starry: 0 });
});

test('calculateRequiredOres accurately calculates ores for common equipment upgrade', () => {
    const heroesState = {
        barbarianKing: {
            level: 95,
            enabled: true,
            equipment: {
                barbarianPuppet: { level: 1, checked: true }
            }
        }
    };
    const storedOres = { shiny: 1000, glowy: 10, starry: 0 };
    const plannerMaxLevels = { customMaxLevel: { common: 5 } };
    const raw = sumEquipmentCost(1, 5, 'common', 'classic');

    const result = calculateRequiredOres(heroesState, storedOres, plannerMaxLevels);
    assert.equal(result.shiny, Math.max(0, raw.shiny - storedOres.shiny));
    assert.equal(result.glowy, Math.max(0, raw.glowy - storedOres.glowy));
    assert.equal(result.starry, 0);
});

test('calculateRequiredOres accurately calculates starry ore for epic equipment upgrade', () => {
    const epicMax = getEquipmentMaxLevel('epic');
    const heroesState = {
        barbarianKing: {
            level: 95,
            enabled: true,
            equipment: {
                giantGauntlet: { level: 1, checked: true }
            }
        }
    };
    const storedOres = { shiny: 0, glowy: 0, starry: 0 };
    const plannerMaxLevels = { customMaxLevel: { epic: epicMax } };
    const expected = sumEquipmentCost(1, epicMax, 'epic', 'classic');

    const result = calculateRequiredOres(heroesState, storedOres, plannerMaxLevels);
    assert.ok(result.shiny > 0);
    assert.ok(result.glowy > 0);
    assert.ok(result.starry > 0);
    assert.deepEqual(result, expected);
});

test('calculateRequiredOres clamps required ores to zero when stored ores exceed requirements', () => {
    const heroesState = {
        barbarianKing: {
            level: 50,
            enabled: true,
            equipment: {
                barbarianPuppet: { level: 1, checked: true }
            }
        }
    };
    const storedOres = { shiny: 999999, glowy: 999999, starry: 999999 };
    const plannerMaxLevels = { customMaxLevel: { common: 5 } };

    const result = calculateRequiredOres(heroesState, storedOres, plannerMaxLevels);
    assert.equal(result.shiny, 0);
    assert.equal(result.glowy, 0);
    assert.equal(result.starry, 0);
});

test('calculateRequiredOres properly deducts upcoming Hero Journey rewards', () => {
    const heroesState = {
        barbarianKing: {
            level: 95,
            enabled: true,
            equipment: {
                giantGauntlet: { level: 1, checked: true }
            }
        }
    };
    const storedOres = { shiny: 0, glowy: 0, starry: 0 };
    const plannerMaxLevels = { customMaxLevel: { epic: 27 } };
    const upcomingHJ = { shiny: 5000, glowy: 500, starry: 50 };

    const withoutHJ = calculateRequiredOres(heroesState, storedOres, plannerMaxLevels, {});
    const withHJ = calculateRequiredOres(heroesState, storedOres, plannerMaxLevels, upcomingHJ);

    assert.equal(withHJ.shiny, withoutHJ.shiny - 5000);
    assert.equal(withHJ.glowy, withoutHJ.glowy - 500);
    assert.equal(withHJ.starry, withoutHJ.starry - 50);
});

test('calculateRequiredOres accurately calculates ores for legendary equipment from Lv 1 to max', () => {
    const legendaryMax = getEquipmentMaxLevel('legendary');
    const heroesState = {
        barbarianKing: {
            level: 95,
            enabled: true,
            equipment: {
                blizzardAxe: { level: 1, checked: true }
            }
        }
    };
    const storedOres = { shiny: 0, glowy: 0, starry: 0 };
    const plannerMaxLevels = { customMaxLevel: { legendary: legendaryMax } };
    const expected = sumEquipmentCost(1, legendaryMax, 'legendary', 'modern');

    const result = calculateRequiredOres(heroesState, storedOres, plannerMaxLevels);
    assert.deepEqual(result, expected);
});

test('calculateRequiredOres accurately calculates remaining ores with Craft Pass pre-leveling (Lv 15 to max)', () => {
    const legendaryMax = getEquipmentMaxLevel('legendary');
    const heroesState = {
        barbarianKing: {
            level: 95,
            enabled: true,
            equipment: {
                blizzardAxe: { level: 15, checked: true }
            }
        }
    };
    const storedOres = { shiny: 0, glowy: 0, starry: 0 };
    const plannerMaxLevels = { customMaxLevel: { legendary: legendaryMax } };
    const expected = sumEquipmentCost(15, legendaryMax, 'legendary', 'modern');

    const result = calculateRequiredOres(heroesState, storedOres, plannerMaxLevels);
    assert.deepEqual(result, expected);
});

test('calculateRequiredOres applies modern cost schedule per item while keeping classic items unchanged', () => {
    const epicMax = getEquipmentMaxLevel('epic');
    const legendaryMax = getEquipmentMaxLevel('legendary');
    const heroesState = {
        barbarianKing: {
            level: 95,
            enabled: true,
            equipment: {
                giantGauntlet: { level: 1, checked: true },
                blizzardAxe: { level: 1, checked: true }
            }
        }
    };
    const storedOres = { shiny: 0, glowy: 0, starry: 0 };
    const plannerMaxLevels = { customMaxLevel: { epic: epicMax, legendary: legendaryMax } };

    const expectedClassic = sumEquipmentCost(1, epicMax, 'epic', 'classic');
    const expectedModern = sumEquipmentCost(1, legendaryMax, 'legendary', 'modern');
    const combinedResult = calculateRequiredOres(heroesState, storedOres, plannerMaxLevels);
    assert.deepEqual(combinedResult, {
        shiny: expectedClassic.shiny + expectedModern.shiny,
        glowy: expectedClassic.glowy + expectedModern.glowy,
        starry: expectedClassic.starry + expectedModern.starry
    });
});
