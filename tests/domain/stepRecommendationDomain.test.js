import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { getEquipmentMaxLevel } from '../../js/data/equipmentCommonData.js';
import { heroData } from '../../js/data/heroData.js';
import { createComingSoonEquipmentItem } from '../../js/domain/equipment/comingSoonEquipmentDomain.js';
import {
    calculateStepRecommendation,
    getDefaultLevels,
    calculateStepBounds,
    calculateUpgradePlanPriorities,
    resolveCustomMaxLevel,
    resolvePriorityListEquipmentStatus
} from '../../js/domain/planner/stepRecommendationDomain.js';

function buildHeroesStateFromRegistry(registry, { maxReleased = true, maxUnreleased = false } = {}) {
    const heroes = {};
    for (const heroKey in registry) {
        const hero = registry[heroKey];
        const eqMap = {};
        for (const equip of hero.equipment || []) {
            const maxLevel = getEquipmentMaxLevel(equip.type);
            const shouldMax = equip.isUnreleased ? maxUnreleased : maxReleased;
            eqMap[equip.key] = {
                level: shouldMax ? maxLevel : 1,
                checked: !equip.isUnreleased
            };
        }
        heroes[heroKey] = { enabled: true, equipment: eqMap };
    }
    return heroes;
}

describe('Step Recommendation & Priority Index Domain Suite', () => {
    test('calculateStepRecommendation returns next multiple of 3 above lower bound', () => {
        // Common equipment max 18
        assert.equal(calculateStepRecommendation(1, 1, 1, 18, 'common'), 9);
        assert.equal(calculateStepRecommendation(1, 9, 9, 18, 'common'), 12);
        assert.equal(calculateStepRecommendation(2, 12, 1, 18, 'common'), 15);
        // Step 3 always returns maxLevel
        assert.equal(calculateStepRecommendation(3, 15, 1, 18, 'common'), 18);
        // Exhausted bounds return 0
        assert.equal(calculateStepRecommendation(1, 18, 18, 18, 'common'), 0);
    });

    test('getDefaultLevels derives progressive milestone triples for common and epic equipment', () => {
        const commonDefaults = getDefaultLevels(1, 1, 18, 'common');
        assert.equal(commonDefaults.defaultLevel1, 9);
        assert.equal(commonDefaults.defaultLevel2, 12);
        assert.equal(commonDefaults.defaultLevel3, 18);

        const epicDefaults = getDefaultLevels(1, 1, 27, 'epic');
        assert.equal(epicDefaults.defaultLevel1, 9);
        assert.equal(epicDefaults.defaultLevel2, 18);
        assert.equal(epicDefaults.defaultLevel3, 27);
    });

    test('calculateStepBounds calculates valid min and max boundaries for each step', () => {
        const bounds1 = calculateStepBounds(1, 0, 1, 18);
        assert.equal(bounds1.minVal, 9);
        assert.equal(bounds1.maxVal, 18);

        const bounds2 = calculateStepBounds(2, 9, 1, 18);
        assert.equal(bounds2.minVal, 10);
        assert.equal(bounds2.maxVal, 18);
    });

    test('calculateUpgradePlanPriorities allocates sequential priorities when no old plan exists', () => {
        const rawUiSteps = [
            { stepKey: '1', level: 9, enabled: true },
            { stepKey: '2', level: 15, enabled: true },
            { stepKey: '3', level: 18, enabled: true }
        ];

        const plan = calculateUpgradePlanPriorities({}, rawUiSteps, 5);
        assert.ok(plan);
        assert.equal(plan['1'].priorityIndex, 6);
        assert.equal(plan['2'].priorityIndex, 7);
        assert.equal(plan['3'].priorityIndex, 8);
    });

    test('calculateUpgradePlanPriorities preserves matching old step priority index when N_new <= N_old', () => {
        const oldPlan = {
            '1': { targetLevel: 9, enabled: true, priorityIndex: 2 },
            '2': { targetLevel: 18, enabled: true, priorityIndex: 4 }
        };
        const rawUiSteps = [
            { stepKey: '1', level: 9, enabled: true },
            { stepKey: '2', level: 18, enabled: true }
        ];

        const plan = calculateUpgradePlanPriorities(oldPlan, rawUiSteps, 10);
        assert.ok(plan);
        assert.equal(plan['1'].priorityIndex, 2);
        assert.equal(plan['2'].priorityIndex, 4);
    });

    test('calculateUpgradePlanPriorities assigns positive priorities to all newly appended steps when N_new >= N_old + 2', () => {
        const oldPlan = {
            '1': { targetLevel: 6, enabled: true, priorityIndex: 1 },
            '2': { targetLevel: 9, enabled: true, priorityIndex: 2 },
            '3': { targetLevel: 12, enabled: true, priorityIndex: 3 }
        };
        const rawUiSteps = [
            { stepKey: '1', level: 6, enabled: true },
            { stepKey: '2', level: 9, enabled: true },
            { stepKey: '3', level: 12, enabled: true },
            { stepKey: '4', level: 15, enabled: true },
            { stepKey: '5', level: 18, enabled: true }
        ];

        const plan = calculateUpgradePlanPriorities(oldPlan, rawUiSteps, 10);
        assert.ok(plan);
        assert.equal(plan['1'].priorityIndex, 1);
        assert.equal(plan['2'].priorityIndex, 2);
        assert.equal(plan['3'].priorityIndex, 3);
        assert.ok(plan['4'].priorityIndex > 0);
        assert.ok(plan['5'].priorityIndex > 0);
        assert.notEqual(plan['4'].priorityIndex, plan['5'].priorityIndex);
    });

    test('resolveCustomMaxLevel clamps valid, oversized, invalid, and missing overrides against getEquipmentMaxLevel', () => {
        for (const rarity of ['common', 'epic', 'legendary']) {
            const trueMax = getEquipmentMaxLevel(rarity);
            assert.equal(resolveCustomMaxLevel(rarity, null), trueMax);
            assert.equal(resolveCustomMaxLevel(rarity, { customMaxLevel: {} }), trueMax);
            assert.equal(resolveCustomMaxLevel(rarity, { customMaxLevel: { [rarity]: trueMax + 10 } }), trueMax);
            assert.equal(resolveCustomMaxLevel(rarity, { customMaxLevel: { [rarity]: 0 } }), trueMax);
            assert.equal(resolveCustomMaxLevel(rarity, { customMaxLevel: { [rarity]: -4 } }), trueMax);
            assert.equal(resolveCustomMaxLevel(rarity, { customMaxLevel: { [rarity]: 5 } }), 5);
        }
    });

    test('calculateStepRecommendation and calculateStepBounds handle custom non-multiple-of-3 and sub-9 caps', () => {
        assert.equal(calculateStepRecommendation(1, 1, 1, 20, 'epic'), 9);
        assert.equal(calculateStepRecommendation(2, 9, 1, 20, 'epic'), 18);
        assert.equal(calculateStepRecommendation(3, 18, 1, 20, 'epic'), 20);
        assert.equal(calculateStepRecommendation(1, 18, 18, 20, 'epic'), 20);
        assert.equal(calculateStepRecommendation(1, 20, 20, 20, 'epic'), 0);

        assert.equal(calculateStepRecommendation(1, 1, 1, 5, 'common'), 5);
        const sub9Bounds = calculateStepBounds(1, 0, 1, 18, 5);
        assert.equal(sub9Bounds.minVal, 2);
        assert.equal(sub9Bounds.maxVal, 18);
    });

    test('resolvePriorityListEquipmentStatus separates trueMaxed from releasedMaxedUnreleasedAvailable', () => {
        const syntheticRegistry = {
            heroOne: {
                key: 'heroOne',
                name: 'Hero One',
                equipment: [
                    { key: 'releasedCommon', name: 'Released Common', type: 'common' },
                    { key: 'unreleasedEpic', name: 'Unreleased Epic', type: 'epic', isUnreleased: true }
                ]
            }
        };

        const releasedMaxedState = buildHeroesStateFromRegistry(syntheticRegistry, { maxReleased: true, maxUnreleased: false });
        const unreleasedAvail = resolvePriorityListEquipmentStatus(releasedMaxedState, {}, syntheticRegistry);
        assert.equal(unreleasedAvail.status, 'releasedMaxedUnreleasedAvailable');
        assert.equal(unreleasedAvail.isTrackedMaxed, true);
        assert.equal(unreleasedAvail.allReleasedTrueMaxed, true);
        assert.equal(unreleasedAvail.plannableUnreleasedCount, 1);
        assert.equal(unreleasedAvail.totalPlannableCount, 1);

        const allMaxedState = buildHeroesStateFromRegistry(syntheticRegistry, { maxReleased: true, maxUnreleased: true });
        const trueMaxed = resolvePriorityListEquipmentStatus(allMaxedState, {}, syntheticRegistry);
        assert.equal(trueMaxed.status, 'trueMaxed');
        assert.equal(trueMaxed.totalPlannableCount, 0);
        assert.equal(trueMaxed.canAddCustomComingSoon, true);

        allMaxedState.heroOne.equipment.comingSoon = createComingSoonEquipmentItem('epic');
        const customSoonStatus = resolvePriorityListEquipmentStatus(allMaxedState, {}, syntheticRegistry);
        assert.equal(customSoonStatus.status, 'releasedMaxedUnreleasedAvailable');
        assert.equal(customSoonStatus.plannableCustomSoonCount, 1);
        assert.equal(customSoonStatus.canAddCustomComingSoon, false);

        const liveMaxedReleased = buildHeroesStateFromRegistry(heroData, { maxReleased: true, maxUnreleased: false });
        const liveHasUnreleased = Object.values(heroData).some(h => h.equipment?.some(e => e.isUnreleased));
        const liveStatus = resolvePriorityListEquipmentStatus(liveMaxedReleased, {});
        assert.equal(liveStatus.status, liveHasUnreleased ? 'releasedMaxedUnreleasedAvailable' : 'trueMaxed');
    });

    test('resolvePriorityListEquipmentStatus identifies customMaxReached when tracked equipment meets custom caps below true max', () => {
        const customPlanner = {
            customMaxLevel: {
                common: getEquipmentMaxLevel('common') - 3,
                epic: getEquipmentMaxLevel('epic') - 3,
                legendary: getEquipmentMaxLevel('legendary') - 3
            }
        };
        const heroesState = {};
        for (const heroKey in heroData) {
            const hero = heroData[heroKey];
            const eqMap = {};
            for (const equip of hero.equipment || []) {
                const cap = customPlanner.customMaxLevel[equip.type];
                eqMap[equip.key] = {
                    level: equip.isUnreleased ? 1 : cap,
                    checked: !equip.isUnreleased
                };
            }
            heroesState[heroKey] = { enabled: true, equipment: eqMap };
        }

        const result = resolvePriorityListEquipmentStatus(heroesState, customPlanner);
        assert.equal(result.status, 'customMaxReached');
        assert.equal(result.isTrackedMaxed, true);
        assert.equal(result.allReleasedTrueMaxed, false);
        assert.ok(result.customMaxReachedCount > 0);
        assert.ok(result.totalPlannableCount > 0);
    });

    test('resolvePriorityListEquipmentStatus identifies trackedMaxedWithExcluded when disabled or unchecked items remain below max', () => {
        const heroesState = buildHeroesStateFromRegistry(heroData, { maxReleased: true, maxUnreleased: false });
        const firstHeroKey = Object.keys(heroData)[0];
        const firstReleased = heroData[firstHeroKey].equipment.find(e => !e.isUnreleased);
        assert.ok(firstReleased);

        heroesState[firstHeroKey].equipment[firstReleased.key] = {
            level: 1,
            checked: false
        };

        const result = resolvePriorityListEquipmentStatus(heroesState, {});
        assert.equal(result.status, 'trackedMaxedWithExcluded');
        assert.equal(result.isTrackedMaxed, true);
        assert.equal(result.allReleasedTrueMaxed, false);
        assert.ok(result.excludedUnmaxedCount >= 1);
        assert.ok(result.totalPlannableCount >= 1);
    });
});
