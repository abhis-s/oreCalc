import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    getStorageCapacityMetrics,
    isTrackedEquipmentMaxed,
    resolveActiveStorageGoal,
    shouldPromptStoredOresReminder
} from '../../js/domain/equipment/storageGoalDomain.js';
import { STORAGE_LIMITS, STORAGE_GOAL_PRESETS } from '../../js/core/constants.js';
import { getEquipmentMaxLevel, getEquipmentUpgradeCost, usesStarryOre } from '../../js/data/equipmentCommonData.js';

/**
 * Computes full Level 1 -> Max Level ore cost directly from canonical equipmentCommonData.
 * @param {'common' | 'epic' | 'legendary'} rarity
 * @param {'classic' | 'modern'} [costSchedule='classic']
 */
function computeFullUpgradeCost(rarity, costSchedule = 'classic') {
    const maxLevel = getEquipmentMaxLevel(rarity);
    const total = { shiny: 0, glowy: 0, starry: 0 };
    const needsStarry = usesStarryOre(rarity);
    for (let lvl = 2; lvl <= maxLevel; lvl++) {
        const c = getEquipmentUpgradeCost(lvl, rarity, costSchedule);
        if (c) {
            total.shiny += c.shiny || 0;
            total.glowy += c.glowy || 0;
            if (needsStarry) total.starry += c.starry || 0;
        }
    }
    return total;
}

describe('Storage Goal & Capacity Domain Engine (storageGoalDomain.js)', () => {

    test('resolveActiveStorageGoal resolves targets dynamically for maxStorage, nextEpic, and Coming Soon rarities', () => {
        const epicCost = computeFullUpgradeCost('epic', 'classic');
        const commonCost = computeFullUpgradeCost('common', 'classic');
        const legendaryCost = computeFullUpgradeCost('legendary', 'modern');

        const maxStorage = resolveActiveStorageGoal({
            isEquipmentMaxed: true,
            storageGoal: { preset: STORAGE_GOAL_PRESETS.MAX_STORAGE }
        });
        assert.equal(maxStorage.isGoalActive, true);
        assert.deepEqual(maxStorage.targetOres, STORAGE_LIMITS);

        const nextEpic = resolveActiveStorageGoal({
            isEquipmentMaxed: true,
            storageGoal: { preset: STORAGE_GOAL_PRESETS.NEXT_EPIC }
        });
        assert.equal(nextEpic.isGoalActive, true);
        assert.deepEqual(nextEpic.targetOres, epicCost);

        // When a custom Coming Soon equipment is active on any hero, NEXT_EPIC targets that rarity's cost
        const cases = [
            { heroKey: 'barbarianKing', type: 'common', expected: commonCost },
            { heroKey: 'archerQueen', type: 'epic', expected: epicCost },
            { heroKey: 'barbarianKing', type: 'legendary', expected: legendaryCost }
        ];
        for (const { heroKey, type, expected } of cases) {
            const goal = resolveActiveStorageGoal({
                isEquipmentMaxed: true,
                storageGoal: { preset: STORAGE_GOAL_PRESETS.NEXT_EPIC },
                storedOres: { shiny: 0, glowy: 0, starry: 0 },
                heroesState: {
                    [heroKey]: {
                        enabled: true,
                        equipment: {
                            comingSoon: { level: 1, checked: true, type, isCustom: true }
                        }
                    }
                }
            });
            assert.equal(goal.isGoalActive, true, `Coming Soon (${type}) must activate goal`);
            assert.deepEqual(goal.targetOres, expected, `Coming Soon (${type}) targetOres must match registry cost`);
        }

        const none = resolveActiveStorageGoal({
            isEquipmentMaxed: true,
            storageGoal: { preset: STORAGE_GOAL_PRESETS.NONE }
        });
        assert.equal(none.isGoalActive, false);
    });

    test('resolveActiveStorageGoal strictly guarantees goals are inactive for non-maxed players', () => {
        for (const preset of [STORAGE_GOAL_PRESETS.NEXT_EPIC, STORAGE_GOAL_PRESETS.MAX_STORAGE, 'auto']) {
            const res = resolveActiveStorageGoal({
                isEquipmentMaxed: false,
                storageGoal: { preset },
                storedOres: { shiny: 1000, glowy: 100, starry: 10 }
            });
            assert.equal(res.isGoalActive, false);
            assert.deepEqual(res.remainingOres, { shiny: 0, glowy: 0, starry: 0 });
        }
    });

    test('getStorageCapacityMetrics evaluates percentages, caps, and overflow relative to STORAGE_LIMITS', () => {
        const empty = getStorageCapacityMetrics({ shiny: 0, glowy: 0, starry: 0 });
        assert.equal(empty.anyFull, false);
        assert.equal(empty.allFull, false);
        assert.equal(empty.anyOverflowed, false);
        assert.equal(empty.shiny.fillPct, 0);

        const overflowDelta = Math.round(STORAGE_LIMITS.starry * 0.2);
        const partial = getStorageCapacityMetrics({
            shiny: STORAGE_LIMITS.shiny / 2,
            glowy: STORAGE_LIMITS.glowy,
            starry: STORAGE_LIMITS.starry + overflowDelta
        });
        assert.equal(partial.shiny.fillPct, 50);
        assert.equal(partial.shiny.clampedPct, 50);
        assert.equal(partial.shiny.isFull, false);
        assert.equal(partial.shiny.overflowAmount, 0);

        assert.equal(partial.glowy.fillPct, 100);
        assert.equal(partial.glowy.isFull, true);
        assert.equal(partial.glowy.overflowAmount, 0);

        assert.equal(partial.starry.fillPct, 120);
        assert.equal(partial.starry.clampedPct, 100);
        assert.equal(partial.starry.isFull, true);
        assert.equal(partial.starry.isOverflowed, true);
        assert.equal(partial.starry.overflowAmount, overflowDelta);

        assert.equal(partial.anyFull, true);
        assert.equal(partial.allFull, false);
        assert.equal(partial.anyOverflowed, true);

        const allCapped = getStorageCapacityMetrics({ ...STORAGE_LIMITS });
        assert.equal(allCapped.allFull, true);
        assert.equal(allCapped.anyOverflowed, false);
    });

    test('isTrackedEquipmentMaxed evaluates maxed status across checked, unchecked, and custom items', () => {
        assert.equal(isTrackedEquipmentMaxed(null), false);
        assert.equal(isTrackedEquipmentMaxed({}), false);

        const commonMax = getEquipmentMaxLevel('common');
        const epicMax = getEquipmentMaxLevel('epic');

        const unmaxedHeroes = {
            barbarianKing: {
                enabled: true,
                equipment: {
                    barbarianPuppet: { level: commonMax - 2, checked: true },
                    giantGauntlet: { level: epicMax, checked: true }
                }
            }
        };
        assert.equal(isTrackedEquipmentMaxed(unmaxedHeroes), false);

        const maxedHeroes = {
            barbarianKing: {
                enabled: true,
                equipment: {
                    barbarianPuppet: { level: commonMax, checked: true },
                    giantGauntlet: { level: epicMax, checked: true }
                }
            }
        };
        assert.equal(isTrackedEquipmentMaxed(maxedHeroes), true);

        // Checked = false ignores unmaxed equipment
        const mixedHeroes = {
            barbarianKing: {
                enabled: true,
                equipment: {
                    barbarianPuppet: { level: 1, checked: false },
                    giantGauntlet: { level: epicMax, checked: true }
                }
            }
        };
        assert.equal(isTrackedEquipmentMaxed(mixedHeroes), true);

        // Custom Coming Soon equipment does not disqualify maxed status
        maxedHeroes.barbarianKing.equipment.comingSoon = {
            level: 1,
            checked: true,
            type: 'common',
            isCustom: true
        };
        assert.equal(isTrackedEquipmentMaxed(maxedHeroes), true);
    });

    test('resolveActiveStorageGoal handles auto transition, remaining deductions, and overflow clamping', () => {
        const epicCost = computeFullUpgradeCost('epic', 'classic');

        // Auto preset with maxed equipment -> goal resolves to maxStorage
        const stored = {
            shiny: STORAGE_LIMITS.shiny - 10000,
            glowy: STORAGE_LIMITS.glowy - 500,
            starry: STORAGE_LIMITS.starry - 100
        };
        const upcoming = { shiny: 5000, glowy: 200, starry: 50 };
        const maxedAuto = resolveActiveStorageGoal({
            isEquipmentMaxed: true,
            storageGoal: { preset: 'auto' },
            storedOres: stored,
            heroJourneyUpcomingOres: upcoming
        });
        assert.equal(maxedAuto.isGoalActive, true);
        assert.equal(maxedAuto.preset, 'maxStorage');
        assert.deepEqual(maxedAuto.targetOres, STORAGE_LIMITS);
        assert.equal(maxedAuto.remainingOres.shiny, 5000);
        assert.equal(maxedAuto.remainingOres.glowy, 300);
        assert.equal(maxedAuto.remainingOres.starry, 50);
        assert.equal(maxedAuto.isTargetMet, false);
        assert.equal(maxedAuto.requiresOverflow, false);

        // Next Epic preset computes overflow cleanly when epic cost exceeds Blacksmith cap
        const nextEpicGoal = resolveActiveStorageGoal({
            isEquipmentMaxed: true,
            storageGoal: { preset: 'nextEpic' },
            storedOres: { shiny: 0, glowy: 0, starry: 0 }
        });
        assert.equal(nextEpicGoal.isGoalActive, true);
        assert.equal(nextEpicGoal.preset, 'nextEpic');
        assert.equal(nextEpicGoal.requiresOverflow, epicCost.shiny > STORAGE_LIMITS.shiny);
        assert.equal(nextEpicGoal.overflowRequired.shiny, Math.max(0, epicCost.shiny - STORAGE_LIMITS.shiny));
        assert.equal(nextEpicGoal.storageFillRemainingOres.shiny, Math.min(epicCost.shiny, STORAGE_LIMITS.shiny));
        assert.equal(nextEpicGoal.storageFillRemainingOres.glowy, Math.min(epicCost.glowy, STORAGE_LIMITS.glowy));
        assert.equal(nextEpicGoal.storageFillRemainingOres.starry, Math.min(epicCost.starry, STORAGE_LIMITS.starry));
    });

    test('shouldPromptStoredOresReminder applies smart softening when storages are full', () => {
        const now = 1000000000000;
        const hour = 3600 * 1000;

        // Unmaxed/partial player: prompt after 48 hours
        const partialOres = { shiny: 1000, glowy: 100, starry: 10, allowOverflow: false };
        assert.equal(shouldPromptStoredOresReminder({ storedOres: partialOres, lastUpdated: now - 10 * hour, now }), false);
        assert.equal(shouldPromptStoredOresReminder({ storedOres: partialOres, lastUpdated: now - 50 * hour, now }), true);

        // All storages full without overflow: suppressed completely
        const fullOres = { ...STORAGE_LIMITS, allowOverflow: false };
        assert.equal(shouldPromptStoredOresReminder({ storedOres: fullOres, lastUpdated: now - 50 * hour, now }), false);
        assert.equal(shouldPromptStoredOresReminder({ storedOres: fullOres, lastUpdated: now - 100 * hour, now }), false);

        // All storages full with overflow enabled: suppressed until 7 days
        const fullOverflowOres = { ...STORAGE_LIMITS, shiny: STORAGE_LIMITS.shiny + 2000, allowOverflow: true };
        assert.equal(shouldPromptStoredOresReminder({ storedOres: fullOverflowOres, lastUpdated: now - 50 * hour, now }), false);
        assert.equal(shouldPromptStoredOresReminder({ storedOres: fullOverflowOres, lastUpdated: now - (8 * 24 * hour), now }), true);
    });

});
