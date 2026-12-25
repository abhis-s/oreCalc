import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { calculateStorageForecast } from '../../js/domain/equipment/storageForecastDomain.js';
import { calculateDailyCalendarIncome } from '../../js/domain/income/calendarDayIncome.js';
import { STORAGE_LIMITS } from '../../js/core/constants.js';

describe('Storage Forecast Domain Engine (storageForecastDomain.js)', () => {

    test('calculateStorageForecast accurately flags initial Day 0 full storages', () => {
        const today = new Date(Date.UTC(2026, 5, 1));
        const end = new Date(Date.UTC(2026, 5, 10));
        const appState = {
            storedOres: { shiny: STORAGE_LIMITS.shiny, glowy: STORAGE_LIMITS.glowy, starry: STORAGE_LIMITS.starry },
            playerProfile: { townHallLevel: 16 },
            income: {},
            planner: { calendar: { dates: {} } }
        };

        const forecast = calculateStorageForecast(appState, today, end);
        assert.ok(forecast.firstFullDates.shiny);
        assert.equal(forecast.firstFullDates.shiny.alreadyFull, true);
        assert.equal(forecast.firstFullDates.shiny.daysFromToday, 0);
        assert.ok(forecast.dailyBalancesByDate['2026-06-01']);

        assert.ok(forecast.firstFullDates.glowy);
        assert.equal(forecast.firstFullDates.glowy.alreadyFull, true);

        assert.ok(forecast.firstFullDates.starry);
        assert.equal(forecast.firstFullDates.starry.alreadyFull, true);
    });

    test('calculateStorageForecast accurately simulates filling from below cap and detects transition milestone on Day 0', () => {
        const today = new Date(Date.UTC(2026, 5, 1));
        const end = new Date(Date.UTC(2026, 5, 10));

        // Derive initial Glowy deficit from Day 0 income so daily accrual on Today crosses STORAGE_LIMITS.glowy
        const baseTemplate = {
            storedOres: { shiny: 10000, glowy: 0, starry: 200 },
            playerProfile: { townHallLevel: 16 },
            income: {},
            planner: { calendar: { dates: {} } }
        };
        const day0Income = calculateDailyCalendarIncome(today, baseTemplate);
        assert.ok(day0Income.glowy >= 2, 'Expected positive daily Glowy income at TH16');
        const deficit = Math.max(1, Math.floor(day0Income.glowy / 2));

        const appState = {
            ...baseTemplate,
            storedOres: { shiny: 10000, glowy: STORAGE_LIMITS.glowy - deficit, starry: 200 }
        };

        const forecast = calculateStorageForecast(appState, today, end);
        assert.equal(forecast.firstFullDates.shiny, null); // 10k shiny won't reach 50k in 10 days
        assert.ok(forecast.firstFullDates.glowy);
        assert.equal(forecast.firstFullDates.glowy.alreadyFull, false);
        assert.equal(forecast.firstFullDates.glowy.daysFromToday, 0);
        assert.equal(forecast.firstFullDates.glowy.dateStr, '2026-06-01');

        assert.ok(forecast.milestonesByDate['2026-06-01']);
        assert.ok(forecast.milestonesByDate['2026-06-01'].some(m => m.ore === 'glowy'));

        // Subsequent days should show overflow for glowy
        assert.ok(forecast.overflowByDate['2026-06-02']);
        assert.ok(forecast.overflowByDate['2026-06-02'].glowy);
        assert.ok(forecast.overflowByDate['2026-06-02'].glowy.dailyExcess > 0);
    });

    test('calculateStorageForecast deducts planned equipment upgrade costs after accruing daily income', () => {
        const today = new Date(Date.UTC(2026, 5, 1));
        const end = new Date(Date.UTC(2026, 5, 5));

        const appState = {
            storedOres: { shiny: STORAGE_LIMITS.shiny - 500, glowy: STORAGE_LIMITS.glowy - 20, starry: STORAGE_LIMITS.starry - 10 },
            playerProfile: { townHallLevel: 16 },
            income: {},
            planner: { calendar: { dates: {} } }
        };

        // Milestone spending 20,000 shiny on 2026-06-02
        const equipmentSchedule = {
            milestones: {
                '2026-06-02': [
                    { requiredOres: { shiny: 20000, glowy: 1000, starry: 100 } }
                ]
            }
        };

        const forecast = calculateStorageForecast(appState, today, end, equipmentSchedule);
        const day2Bal = forecast.dailyBalancesByDate['2026-06-02'];
        assert.ok(day2Bal);
        assert.ok(day2Bal.shiny < STORAGE_LIMITS.shiny - 15000);
    });

    test('calculateStorageForecast adds Today income before deducting Today upgrade costs and clears Day 0 full flag when spent below cap', () => {
        const today = new Date(Date.UTC(2026, 5, 1));
        const end = new Date(Date.UTC(2026, 5, 3));

        const baseState = {
            storedOres: { shiny: 19500, glowy: 200, starry: 50 },
            playerProfile: { townHallLevel: 16 },
            income: {},
            planner: { calendar: { dates: {} } }
        };
        const day0Income = calculateDailyCalendarIncome(today, baseState);
        const equipmentScheduleToday = {
            milestones: {
                '2026-06-01': [
                    { requiredOres: { shiny: 20000, glowy: 0, starry: 0 } }
                ]
            }
        };

        const forecast = calculateStorageForecast(baseState, today, end, equipmentScheduleToday);
        const day0Bal = forecast.dailyBalancesByDate['2026-06-01'];
        assert.equal(day0Bal.shiny, 19500 + day0Income.shiny - 20000);

        const fullAtStartState = {
            ...baseState,
            storedOres: { shiny: STORAGE_LIMITS.shiny, glowy: STORAGE_LIMITS.glowy, starry: STORAGE_LIMITS.starry }
        };
        const forecastAfterSpendToday = calculateStorageForecast(fullAtStartState, today, end, equipmentScheduleToday);
        assert.equal(forecastAfterSpendToday.firstFullDates.shiny, null);
        assert.equal(forecastAfterSpendToday.dailyBalancesByDate['2026-06-01'].shiny, STORAGE_LIMITS.shiny + day0Income.shiny - 20000);
    });

});
