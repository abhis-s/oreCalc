import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { recalculateAll } from '../../js/core/calculator.js';
import { getDefaultPlayerState, getDefaultState } from '../../js/core/state.js';
import { getEquipmentMaxLevel } from '../../js/data/equipmentCommonData.js';
import { heroData } from '../../js/data/heroData.js';

describe('Master Calculator Domain Suite', () => {
    test('recalculateAll handles null gracefully', () => {
        assert.doesNotThrow(() => recalculateAll(null));
    });

    test('recalculateAll populates derived state for default player state', () => {
        const testState = {
            ...getDefaultState(),
            ...getDefaultPlayerState()
        };

        recalculateAll(testState);

        assert.ok(testState.derived);
        assert.ok(testState.derived.requiredOres);
        assert.ok(testState.derived.incomeSources);
        assert.ok(testState.derived.totalIncome);
        assert.ok(testState.derived.remainingTime);
    });

    test('recalculateAll deducts stored ores from required ores by exact delta', () => {
        const baselineState = {
            ...getDefaultState(),
            ...getDefaultPlayerState(),
            storedOres: { shiny: 0, glowy: 0, starry: 0 }
        };
        recalculateAll(baselineState);
        const baseReq = { ...baselineState.derived.requiredOres };
        assert.ok(baseReq.shiny > 1000);
        assert.ok(baseReq.glowy > 100);
        assert.ok(baseReq.starry > 10);

        const stored = { shiny: 1000, glowy: 100, starry: 10 };
        const deductedState = {
            ...getDefaultState(),
            ...getDefaultPlayerState(),
            storedOres: stored
        };
        recalculateAll(deductedState);

        assert.equal(deductedState.derived.requiredOres.shiny, Math.max(0, baseReq.shiny - stored.shiny));
        assert.equal(deductedState.derived.requiredOres.glowy, Math.max(0, baseReq.glowy - stored.glowy));
        assert.equal(deductedState.derived.requiredOres.starry, Math.max(0, baseReq.starry - stored.starry));
    });

    test('recalculateAll overrides requiredOres with active post-max storage goal when all tracked equipment is maxed', () => {
        const defaultPlayer = getDefaultPlayerState();
        // Set every hero's equipment to its canonical rarity max level
        const maxedHeroes = Object.fromEntries(
            Object.entries(defaultPlayer.heroes).map(([key, hero]) => [
                key,
                {
                    ...hero,
                    equipment: Object.fromEntries(
                        Object.entries(hero.equipment || {}).map(([eqKey, eq]) => {
                            const equipDef = heroData[key]?.equipment?.find(e => e.key === eqKey);
                            return [eqKey, { ...eq, level: getEquipmentMaxLevel(equipDef?.type || 'common') }];
                        })
                    )
                }
            ])
        );
        const testState = {
            ...getDefaultState(),
            ...defaultPlayer,
            heroes: maxedHeroes,
            storedOres: { shiny: 10000, glowy: 1000, starry: 100 },
            planner: {
                ...defaultPlayer.planner,
                storageGoal: { preset: 'max_storage' }
            }
        };

        recalculateAll(testState);

        assert.equal(testState.derived.isEquipmentMaxed, true);
        assert.equal(testState.derived.activeGoal.isGoalActive, true);
        assert.deepEqual(
            testState.derived.requiredOres,
            testState.derived.activeGoal.storageFillRemainingOres || testState.derived.activeGoal.remainingOres
        );
        assert.ok(testState.derived.requiredOres.shiny > 0);
    });

    test('recalculateAll flows eventPass availableMedals into eventTrader income', () => {
        const freeState = {
            ...getDefaultState(),
            ...getDefaultPlayerState(),
            income: {
                ...getDefaultPlayerState().income,
                eventPass: { eventPass: false },
                eventTrader: { packs: { shiny: 0, glowy: 0, starry: 2 } }
            }
        };
        recalculateAll(freeState);

        const paidState = {
            ...getDefaultState(),
            ...getDefaultPlayerState(),
            income: {
                ...getDefaultPlayerState().income,
                eventPass: { eventPass: true },
                eventTrader: { packs: { shiny: 0, glowy: 0, starry: 2 } }
            }
        };
        recalculateAll(paidState);

        assert.ok(paidState.derived.incomeSources.eventPass.availableMedals > freeState.derived.incomeSources.eventPass.availableMedals);
        assert.equal(
            paidState.derived.incomeSources.eventTrader.totalMedalsEarned,
            paidState.derived.incomeSources.eventPass.availableMedals
        );
        assert.equal(
            freeState.derived.incomeSources.eventTrader.totalMedalsEarned,
            freeState.derived.incomeSources.eventPass.availableMedals
        );
    });

    test('recalculateAll applies prospector manual vs assisted deltas accurately', () => {
        const manualState = {
            ...getDefaultState(),
            ...getDefaultPlayerState(),
            income: {
                ...getDefaultPlayerState().income,
                prospector: {
                    goldPass: true,
                    assistedConversion: false,
                    fromOre: 'shiny',
                    toOre: 'glowy',
                    fromAmount: 500
                }
            }
        };
        recalculateAll(manualState);
        assert.equal(manualState.derived.incomeSources.prospector.monthly.shiny, -500 * 30);
        assert.ok(manualState.derived.incomeSources.prospector.monthly.glowy > 0);

        const assistedState = {
            ...getDefaultState(),
            ...getDefaultPlayerState(),
            income: {
                ...getDefaultPlayerState().income,
                prospector: {
                    goldPass: true,
                    assistedConversion: true
                }
            }
        };
        recalculateAll(assistedState);
        const assistedProspector = assistedState.derived.incomeSources.prospector.monthly;
        assert.ok(assistedProspector.shiny !== 0 || assistedProspector.glowy !== 0 || assistedProspector.starry !== 0);
    });

    test('recalculateAll computes remaining time ETAs for positive income and requirements', () => {
        const defaultPlayer = getDefaultPlayerState();
        const epicMax = getEquipmentMaxLevel('epic');
        // Leave only a single modest epic upgrade remaining so all 3 ores complete within 5 years
        const nearMaxHeroes = Object.fromEntries(
            Object.entries(defaultPlayer.heroes).map(([key, hero]) => [
                key,
                {
                    ...hero,
                    equipment: Object.fromEntries(
                        Object.entries(hero.equipment || {}).map(([eqKey, eq]) => {
                            const equipDef = heroData[key]?.equipment?.find(e => e.key === eqKey);
                            const maxLevel = getEquipmentMaxLevel(equipDef?.type || 'common');
                            return [
                                eqKey,
                                { ...eq, level: eqKey === 'giantGauntlet' ? epicMax - 3 : maxLevel }
                            ];
                        })
                    )
                }
            ])
        );
        const testState = {
            ...getDefaultState(),
            ...defaultPlayer,
            heroes: nearMaxHeroes,
            storedOres: { shiny: 0, glowy: 0, starry: 0 },
            income: {
                ...defaultPlayer.income,
                raidMedals: { enabled: true, earned: 1200, packs: { shiny: 0, glowy: 0, starry: 2 } }
            }
        };

        recalculateAll(testState);

        const eta = testState.derived.remainingTime;
        assert.ok(eta.shiny.date instanceof Date);
        assert.ok(eta.glowy.date instanceof Date);
        assert.ok(eta.starry.date instanceof Date);
    });

    test('recalculateAll aggregates totalMoneyCost across USD, EUR, and 0-decimal JPY currencies', () => {
        const testState = {
            ...getDefaultState(),
            ...getDefaultPlayerState(),
            income: {
                ...getDefaultPlayerState().income,
                craftPass: { craftPass: true },
                eventPass: { eventPass: true }
            }
        };

        recalculateAll(testState);

        const costs = testState.derived.totalMoneyCost;
        assert.ok(Number.isInteger(costs.USD) && costs.USD > 0);
        assert.ok(Number.isInteger(costs.EUR) && costs.EUR > 0);
        assert.ok(Number.isInteger(costs.JPY) && costs.JPY > 0);
        assert.equal(
            costs.USD,
            (testState.derived.incomeSources.craftPass.monthly.USD || 0) +
            (testState.derived.incomeSources.eventPass.monthly.USD || 0) +
            (testState.derived.incomeSources.shopOffers.monthly.USD || 0) +
            (testState.derived.incomeSources.prospector.monthly.USD || 0)
        );
        assert.equal(
            costs.JPY,
            (testState.derived.incomeSources.craftPass.monthly.JPY || 0) +
            (testState.derived.incomeSources.eventPass.monthly.JPY || 0) +
            (testState.derived.incomeSources.shopOffers.monthly.JPY || 0) +
            (testState.derived.incomeSources.prospector.monthly.JPY || 0)
        );
    });
});
