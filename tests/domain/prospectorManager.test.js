import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { getEquipmentUpgradeCost } from '../../js/data/equipmentCommonData.js';
import { oreMaxValues } from '../../js/data/oreConversionData.js';
import { DAYS_IN_MONTH_AVERAGE } from '../../js/data/timeConstants.js';
import {
    convertOres,
    getStepValue,
    findOptimalConversionSchedule,
    getBaseIncome,
    getProspectorConversions,
    getProspectorIncomeForDate,
    calculateProspectorIncome,
    getUpgradeRequirements
} from '../../js/domain/income/prospectorManager.js';

describe('Prospector Manager Domain Suite', () => {
    test('convertOres returns same amount when converting between same ore types', () => {
        assert.equal(convertOres('shiny', 'shiny', 500), 500);
        assert.equal(convertOres('glowy', 'glowy', 100), 100);
        assert.equal(convertOres('starry', 'starry', 20), 20);
    });

    test('convertOres converts from shiny to glowy correctly', () => {
        const converted = convertOres('shiny', 'glowy', 500);
        assert.ok(converted > 0 && converted < 500);
    });

    test('convertOres converts from glowy to starry correctly', () => {
        const converted = convertOres('glowy', 'starry', 100);
        assert.ok(converted > 0 && converted < 100);
    });

    test('getStepValue returns expected discrete step increments', () => {
        const shinyToGlowy = getStepValue('shiny', 'glowy');
        assert.ok(shinyToGlowy > 0);
        const glowyToStrry = getStepValue('glowy', 'starry');
        assert.ok(glowyToStrry > 0);
    });

    test('findOptimalConversionSchedule suggests conversions to satisfy ore bottlenecks', () => {
        const req = { shiny: 0, glowy: 5000, starry: 500 };
        const stored = { shiny: 50000, glowy: 0, starry: 0 };
        const baseIncome = { shiny: 1000, glowy: 10, starry: 1 };

        const schedule = findOptimalConversionSchedule(req, stored, baseIncome);
        assert.ok(schedule);
        assert.ok(Array.isArray(schedule.conversions));
    });

    test('getProspectorConversions resolves manual settings when assistedConversion is false', () => {
        const state = {
            income: {
                prospector: {
                    goldPass: true,
                    assistedConversion: false,
                    fromOre: 'shiny',
                    toOre: 'glowy',
                    fromAmount: 500
                }
            }
        };

        const convs = getProspectorConversions(state);
        assert.equal(convs.length, 1);
        assert.equal(convs[0].from, 'shiny');
        assert.equal(convs[0].to, 'glowy');
        assert.equal(convs[0].days, 30);
    });

    test('getProspectorIncomeForDate returns zero on day 31 to respect 30-day conversion cycle', () => {
        const state = {
            income: {
                prospector: {
                    goldPass: true,
                    assistedConversion: false,
                    fromOre: 'shiny',
                    toOre: 'glowy',
                    fromAmount: 500
                }
            },
            derived: {
                requiredOres: { shiny: 0, glowy: 1000, starry: 0 }
            }
        };

        const day1 = new Date('2026-05-01T12:00:00Z');
        const day30 = new Date('2026-05-30T12:00:00Z');
        const day31 = new Date('2026-05-31T12:00:00Z');

        const inc1 = getProspectorIncomeForDate(day1, state);
        const inc30 = getProspectorIncomeForDate(day30, state);
        const inc31 = getProspectorIncomeForDate(day31, state);

        assert.equal(inc1.shiny, -500);
        assert.ok(inc1.glowy > 0);
        assert.equal(inc30.shiny, -500);
        assert.ok(inc30.glowy > 0);
        // Day 31 must return zero so 31-day months never exceed the 30-day schedule
        assert.deepEqual(inc31, { shiny: 0, glowy: 0, starry: 0 });
    });

    test('calculateProspectorIncome computes monthly net changes', () => {
        const prospectorState = {
            goldPass: true,
            assistedConversion: false,
            fromOre: 'shiny',
            toOre: 'glowy',
            fromAmount: 500
        };

        const result = calculateProspectorIncome(prospectorState);
        assert.ok(result.monthly);
        assert.equal(result.monthly.shiny, -500 * 30);
        assert.ok(result.monthly.glowy > 0);
    });

    test('getUpgradeRequirements resolves custom comingSoon Legendary item and deducts Craft Pass Lv 15 start level', () => {
        const appState = {
            heroes: {
                barbarianKing: {
                    equipment: {
                        comingSoon: {
                            level: 15,
                            checked: true,
                            type: 'legendary',
                            isCustom: true
                        }
                    }
                }
            }
        };
        const items = [
            { heroName: 'barbarianKing', name: 'Coming Soon', targetLevel: 18 }
        ];

        const req = getUpgradeRequirements(items, false, appState);
        let expectedShiny = 0;
        let expectedGlowy = 0;
        let expectedStarry = 0;
        for (let lvl = 16; lvl <= 18; lvl++) {
            const c = getEquipmentUpgradeCost(lvl, 'legendary', 'modern');
            expectedShiny += c.shiny || 0;
            expectedGlowy += c.glowy || 0;
            expectedStarry += c.starry || 0;
        }
        assert.deepEqual(req, {
            shiny: expectedShiny,
            glowy: expectedGlowy,
            starry: expectedStarry
        });
    });

    test('convertOres handles zero amounts and unknown ore types safely', () => {
        assert.equal(convertOres('shiny', 'glowy', 0), 0);
        assert.equal(convertOres('glowy', 'starry', 0), 0);
        assert.equal(convertOres('unknown', 'glowy', 100), 0);
    });

    test('getBaseIncome excludes prospector and converts monthly non-prospector income to daily', () => {
        const appState = {
            derived: {
                incomeSources: {
                    starBonus: { monthly: { shiny: 30000, glowy: 1500, starry: 30 } },
                    clanWar: { monthly: { shiny: 6000, glowy: 300, starry: 60 } },
                    prospector: { monthly: { shiny: -15000, glowy: 500, starry: 10 } }
                }
            }
        };
        const base = getBaseIncome(appState);
        assert.equal(base.shiny, 36000 / DAYS_IN_MONTH_AVERAGE);
        assert.equal(base.glowy, 1800 / DAYS_IN_MONTH_AVERAGE);
        assert.equal(base.starry, 90 / DAYS_IN_MONTH_AVERAGE);
    });

    test('findOptimalConversionSchedule enforces 30-day mass conservation and monthly budget caps', () => {
        const req = { shiny: 0, glowy: 5000, starry: 500 };
        const stored = { shiny: 0, glowy: 0, starry: 0 };
        const baseIncome = { shiny: 1500, glowy: 40, starry: 2 };

        const schedule = findOptimalConversionSchedule(req, stored, baseIncome);
        const totalDays = schedule.conversions.reduce((sum, c) => sum + c.days, 0);
        assert.ok(totalDays > 0 && totalDays <= 30, `Total conversion days (${totalDays}) must stay within 1..30`);

        const spentByOre = { shiny: 0, glowy: 0, starry: 0 };
        for (const conv of schedule.conversions) {
            spentByOre[conv.from] += conv.days * oreMaxValues[conv.from];
        }
        assert.ok(spentByOre.shiny <= 30 * baseIncome.shiny + 1e-3);
        assert.ok(spentByOre.glowy <= 30 * baseIncome.glowy + 1e-3);
        assert.ok(spentByOre.starry <= 30 * baseIncome.starry + 1e-3);

        const maxNatural = Math.max(schedule.naturalDays.shiny, schedule.naturalDays.glowy, schedule.naturalDays.starry);
        assert.ok(schedule.completionDays < maxNatural, 'Optimal schedule must beat natural completion time');
    });

    test('calculateProspectorIncome supports assistedConversion mode with assistedContext', () => {
        const result = calculateProspectorIncome(
            { goldPass: true, assistedConversion: true },
            {
                missing: { shiny: 0, glowy: 5000, starry: 500 },
                baseIncome: { shiny: 1500, glowy: 40, starry: 2 }
            }
        );
        assert.ok(result.monthly.shiny < 0);
        assert.ok(result.monthly.starry > 0 || result.monthly.glowy > 0);
        assert.ok(result.daily.shiny < 0);
        assert.equal(result.bimonthly.shiny, result.monthly.shiny * 2);
    });

    test('getProspectorIncomeForDate invalidates cached pattern when prospector inputs change', () => {
        const date = new Date('2026-05-10T12:00:00Z');
        const stateA = {
            income: {
                prospector: {
                    goldPass: true,
                    assistedConversion: false,
                    fromOre: 'shiny',
                    toOre: 'glowy',
                    fromAmount: 500
                }
            },
            derived: { requiredOres: { shiny: 0, glowy: 1000, starry: 0 } }
        };
        const incA = getProspectorIncomeForDate(date, stateA);
        assert.equal(incA.shiny, -500);

        const stateB = {
            ...stateA,
            income: {
                prospector: {
                    goldPass: true,
                    assistedConversion: false,
                    fromOre: 'shiny',
                    toOre: 'glowy',
                    fromAmount: 1000
                }
            }
        };
        const incB = getProspectorIncomeForDate(date, stateB);
        assert.equal(incB.shiny, -1000);
        assert.equal(incB.glowy, incA.glowy * 2);
    });

    test('getUpgradeRequirements coerces string levels and clamps targetLevel to equipment rarity maximum', () => {
        const appState = {
            heroes: {
                barbarianKing: {
                    equipment: {
                        giantGauntlet: { level: '25', checked: true }
                    }
                }
            }
        };
        const reqWithOvershoot = getUpgradeRequirements(
            [{ heroName: 'Barbarian King', heroKey: 'barbarianKing', name: 'Giant Gauntlet', key: 'giantGauntlet', targetLevel: '40' }],
            false,
            appState
        );
        const reqAtMax = getUpgradeRequirements(
            [{ heroName: 'Barbarian King', heroKey: 'barbarianKing', name: 'Giant Gauntlet', key: 'giantGauntlet', targetLevel: 27 }],
            false,
            appState
        );
        assert.deepEqual(reqWithOvershoot, reqAtMax);
        assert.ok(reqAtMax.shiny > 0 && reqAtMax.starry > 0);
    });
});
