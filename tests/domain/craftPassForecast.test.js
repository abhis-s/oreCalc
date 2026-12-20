import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
    calculateCraftPassForecastAdjustment,
    getCraftPassScheduleStatus
} from '../../js/domain/income/craftPassIncome.js';
import { recalculateAll } from '../../js/core/calculator.js';
import { calculateRequiredOres } from '../../js/core/oreCalculator.js';
import { getDefaultPlayerState, getDefaultState } from '../../js/core/state.js';
import { getEquipmentMaxLevel } from '../../js/data/equipmentCommonData.js';
import { heroData } from '../../js/data/heroData.js';

const MOCK_SCHEDULE = Object.freeze({
    type: 'oneTime',
    dateStart: 9,
    dateEnd: 23,
    availableMonths: Object.freeze({
        2026: Object.freeze([12]),
        2027: Object.freeze([4, 6, 8])
    })
});

const MOCK_EVENT_PASS_BASE = Object.freeze({
    2026: Object.freeze([4, 6, 8, 10, 12]),
    2027: Object.freeze([2, 4, 6, 8, 10, 12])
});

const MOCK_EVENT_PASS = Object.freeze({ perEvent: Object.freeze({ shiny: 5000, glowy: 400, starry: 0 }) });
const MOCK_EVENT_TRADER = Object.freeze({ perEvent: Object.freeze({ shiny: 1000, glowy: 60, starry: 10 }) });
const MOCK_FREE_CRAFT = Object.freeze({ craftPass: false, perEvent: Object.freeze({ shiny: 4000, glowy: 150, starry: 32 }) });
const MOCK_PAID_CRAFT = Object.freeze({ craftPass: true, perEvent: Object.freeze({ shiny: 18500, glowy: 900, starry: 177 }) });

describe('Craft Pass Forecast & Schedule Status Suite', () => {
    test('getCraftPassScheduleStatus transitions upcoming, active, and inactive across schedule windows', () => {
        const before = getCraftPassScheduleStatus(new Date('2026-12-08T23:59:59Z'), MOCK_SCHEDULE);
        assert.equal(before.status, 'upcoming');
        assert.equal(before.activeWindow, null);
        assert.deepEqual(before.nextWindow, { year: 2026, month: 12, dateStart: 9, dateEnd: 23 });
        assert.equal(before.lastWindow, null);

        const active = getCraftPassScheduleStatus(new Date('2026-12-15T12:00:00Z'), MOCK_SCHEDULE);
        assert.equal(active.status, 'active');
        assert.deepEqual(active.activeWindow, { year: 2026, month: 12, dateStart: 9, dateEnd: 23 });
        assert.deepEqual(active.nextWindow, { year: 2027, month: 4, dateStart: 9, dateEnd: 23 });
        assert.deepEqual(active.lastWindow, { year: 2026, month: 12, dateStart: 9, dateEnd: 23 });

        const between = getCraftPassScheduleStatus(new Date('2026-12-24T00:00:00Z'), MOCK_SCHEDULE);
        assert.equal(between.status, 'upcoming');
        assert.equal(between.activeWindow, null);
        assert.deepEqual(between.nextWindow, { year: 2027, month: 4, dateStart: 9, dateEnd: 23 });
        assert.deepEqual(between.lastWindow, { year: 2026, month: 12, dateStart: 9, dateEnd: 23 });

        const after = getCraftPassScheduleStatus(new Date('2027-08-24T00:00:00Z'), MOCK_SCHEDULE);
        assert.equal(after.status, 'inactive');
        assert.equal(after.activeWindow, null);
        assert.equal(after.nextWindow, null);
        assert.deepEqual(after.lastWindow, { year: 2027, month: 8, dateStart: 9, dateEnd: 23 });
    });

    test('getCraftPassScheduleStatus returns inactive with null windows for an empty schedule', () => {
        const res = getCraftPassScheduleStatus(new Date('2027-01-01T00:00:00Z'), {
            type: 'oneTime',
            dateStart: 9,
            dateEnd: 23,
            availableMonths: {}
        });
        assert.deepEqual(res, { status: 'inactive', activeWindow: null, nextWindow: null, lastWindow: null });
    });

    test('calculateCraftPassForecastAdjustment applies 7-day free cutoff on active windows', () => {
        const day6 = calculateCraftPassForecastAdjustment({
            craftPassIncome: MOCK_FREE_CRAFT,
            eventPassIncome: MOCK_EVENT_PASS,
            eventTraderIncome: MOCK_EVENT_TRADER,
            referenceDate: new Date('2026-12-15T23:59:59Z'),
            craftSchedule: MOCK_SCHEDULE,
            eventPassBaseMonths: MOCK_EVENT_PASS_BASE
        });
        assert.equal(day6.craftPassCount, 4);
        assert.equal(day6.replacedEventPassCount, 4);

        const day7 = calculateCraftPassForecastAdjustment({
            craftPassIncome: MOCK_FREE_CRAFT,
            eventPassIncome: MOCK_EVENT_PASS,
            eventTraderIncome: MOCK_EVENT_TRADER,
            referenceDate: new Date('2026-12-16T00:00:00Z'),
            craftSchedule: MOCK_SCHEDULE,
            eventPassBaseMonths: MOCK_EVENT_PASS_BASE
        });
        assert.equal(day7.craftPassCount, 3);
        assert.equal(day7.replacedEventPassCount, 3);
    });

    test('calculateCraftPassForecastAdjustment applies 3-day paid cutoff on active windows', () => {
        const day2 = calculateCraftPassForecastAdjustment({
            craftPassIncome: MOCK_PAID_CRAFT,
            eventPassIncome: MOCK_EVENT_PASS,
            eventTraderIncome: MOCK_EVENT_TRADER,
            referenceDate: new Date('2026-12-11T23:59:59Z'),
            craftSchedule: MOCK_SCHEDULE,
            eventPassBaseMonths: MOCK_EVENT_PASS_BASE
        });
        assert.equal(day2.craftPassCount, 4);
        assert.equal(day2.replacedEventPassCount, 4);

        const day3 = calculateCraftPassForecastAdjustment({
            craftPassIncome: MOCK_PAID_CRAFT,
            eventPassIncome: MOCK_EVENT_PASS,
            eventTraderIncome: MOCK_EVENT_TRADER,
            referenceDate: new Date('2026-12-12T00:00:00Z'),
            craftSchedule: MOCK_SCHEDULE,
            eventPassBaseMonths: MOCK_EVENT_PASS_BASE
        });
        assert.equal(day3.craftPassCount, 3);
        assert.equal(day3.replacedEventPassCount, 3);
    });

    test('calculateCraftPassForecastAdjustment subtracts Event Pass and Trader only for overlapping months', () => {
        const mixedSchedule = {
            type: 'oneTime',
            dateStart: 9,
            dateEnd: 23,
            availableMonths: { 2027: [3, 4] }
        };
        const res = calculateCraftPassForecastAdjustment({
            craftPassIncome: MOCK_FREE_CRAFT,
            eventPassIncome: MOCK_EVENT_PASS,
            eventTraderIncome: MOCK_EVENT_TRADER,
            referenceDate: new Date('2027-01-01T00:00:00Z'),
            craftSchedule: mixedSchedule,
            eventPassBaseMonths: MOCK_EVENT_PASS_BASE
        });
        assert.equal(res.craftPassCount, 2);
        assert.equal(res.replacedEventPassCount, 1);
        assert.equal(res.shiny, 2 * 4000 - 1 * (5000 + 1000));
        assert.equal(res.glowy, 2 * 150 - 1 * (400 + 60));
        assert.equal(res.starry, 2 * 32 - 1 * (0 + 10));

        const negativeDelta = calculateCraftPassForecastAdjustment({
            craftPassIncome: MOCK_FREE_CRAFT,
            eventPassIncome: MOCK_EVENT_PASS,
            eventTraderIncome: MOCK_EVENT_TRADER,
            referenceDate: new Date('2027-01-01T00:00:00Z'),
            craftSchedule: { type: 'oneTime', dateStart: 9, dateEnd: 23, availableMonths: { 2027: [4] } },
            eventPassBaseMonths: MOCK_EVENT_PASS_BASE
        });
        assert.equal(negativeDelta.shiny, 4000 - (5000 + 1000));
        assert.equal(negativeDelta.glowy, 150 - (400 + 60));
    });

    test('calculateRequiredOres applies signed extraOneTimeAdjustment and clamps at zero', () => {
        const heroes = {
            barbarianKing: { enabled: true, equipment: { rageVial: { level: 1, checked: true } } }
        };
        const base = calculateRequiredOres(heroes, { shiny: 0, glowy: 0, starry: 0 });
        const adjusted = calculateRequiredOres(
            heroes,
            { shiny: 0, glowy: 0, starry: 0 },
            undefined,
            {},
            { shiny: -1000, glowy: 250, starry: 0 }
        );
        assert.equal(adjusted.shiny, base.shiny + 1000);
        assert.equal(adjusted.glowy, Math.max(0, base.glowy - 250));
        assert.equal(adjusted.starry, base.starry);

        const clamped = calculateRequiredOres(
            heroes,
            { shiny: 0, glowy: 0, starry: 0 },
            undefined,
            {},
            { shiny: 999999, glowy: 999999, starry: 999999 }
        );
        assert.deepEqual(clamped, { shiny: 0, glowy: 0, starry: 0 });
    });

    test('calculateRequiredOres ignores negative extraOneTimeAdjustment when base deficit is already zero', () => {
        const commonMax = getEquipmentMaxLevel('common');
        const maxedCommon = {
            barbarianKing: { enabled: true, equipment: { rageVial: { level: commonMax, checked: true } } }
        };
        const noUpgradesResult = calculateRequiredOres(
            maxedCommon,
            { shiny: 0, glowy: 0, starry: 0 },
            undefined,
            {},
            { shiny: -5000, glowy: -400, starry: -10 }
        );
        assert.deepEqual(noUpgradesResult, { shiny: 0, glowy: 0, starry: 0 });

        const unmaxedCommon = {
            barbarianKing: { enabled: true, equipment: { rageVial: { level: 1, checked: true } } }
        };
        const base = calculateRequiredOres(unmaxedCommon, { shiny: 0, glowy: 0, starry: 0 });
        const partialCovered = calculateRequiredOres(
            unmaxedCommon,
            { shiny: base.shiny, glowy: 0, starry: 0 },
            undefined,
            { shiny: 0, glowy: 0, starry: 0 },
            { shiny: -2000, glowy: -300, starry: -10 }
        );
        assert.equal(partialCovered.shiny, 0);
        assert.equal(partialCovered.glowy, base.glowy + 300);
        assert.equal(partialCovered.starry, 0);
    });

    test('recalculateAll preserves zero requiredOres when maxed with storageGoal preset none', () => {
        const defaultPlayer = getDefaultPlayerState();
        const maxedHeroes = Object.fromEntries(
            Object.entries(defaultPlayer.heroes).map(([heroKey, hero]) => [
                heroKey,
                {
                    ...hero,
                    equipment: Object.fromEntries(
                        Object.entries(hero.equipment || {}).map(([eqKey, eq]) => {
                            const equipDef = heroData[heroKey]?.equipment?.find(e => e.key === eqKey);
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
            storedOres: { shiny: 0, glowy: 0, starry: 0 },
            planner: {
                ...defaultPlayer.planner,
                storageGoal: { preset: 'none' }
            }
        };

        recalculateAll(testState);

        assert.equal(testState.derived.isEquipmentMaxed, true);
        assert.equal(testState.derived.activeGoal.isGoalActive, false);
        assert.deepEqual(testState.derived.requiredOres, { shiny: 0, glowy: 0, starry: 0 });
    });
});
