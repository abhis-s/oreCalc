import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { craftPassScheduleData } from '../../js/data/incomeSources/craftPass.js';
import { eventPassBaseScheduleData } from '../../js/data/incomeSources/eventPass.js';
import { resolveEventPassAvailableMonths } from '../../js/domain/income/eventPassSchedule.js';
import { incomeData } from '../../js/data/incomeSourceRegistry.js';
import { getBimonthlyOccurrences, getScheduleDates } from '../../js/utils/dateUtils.js';

describe('Event Pass & Craft Pass Schedule Architecture', () => {
    test('craftPass schedule is configured with matching dates and active in January 2027', () => {
        assert.equal(craftPassScheduleData.type, 'bimonthly');
        assert.equal(craftPassScheduleData.dateStart, 9);
        assert.equal(craftPassScheduleData.dateEnd, 23);
        assert.deepEqual(craftPassScheduleData.availableMonths[2026], []);
        assert.deepEqual(craftPassScheduleData.availableMonths[2027], [1]);
    });

    test('resolveEventPassAvailableMonths filters out any month containing Craft Pass', () => {
        assert.equal(eventPassBaseScheduleData.dateStart, 8);
        assert.equal(eventPassBaseScheduleData.dateEnd, 28);
        const resolved = resolveEventPassAvailableMonths(eventPassBaseScheduleData.availableMonths, craftPassScheduleData.availableMonths);

        // December 2026 is restored to Event Pass while Craft Pass schedules January 2027 only
        assert.deepEqual(resolved[2026], [4, 6, 8, 10, 12]);
        // 2027 remains every 2nd month (Craft Pass falls on odd month 1)
        assert.deepEqual(resolved[2027], [2, 4, 6, 8, 10, 12]);
    });

    test('resolveEventPassAvailableMonths dynamically skips future craft pass occurrences', () => {
        const base = {
            2027: [2, 4, 6, 8, 10, 12]
        };
        const craft = {
            2027: [6]
        };

        const resolved = resolveEventPassAvailableMonths(base, craft);
        assert.deepEqual(resolved[2027], [2, 4, 8, 10, 12]);
    });

    test('incomeSourceRegistry registers mutual exclusion for eventPass and eventTrader', () => {
        const eventPassSchedule = incomeData.eventPass.schedule;
        const eventTraderSchedule = incomeData.eventTrader.schedule;
        const craftPassSchedule = incomeData.craftPass.schedule;

        assert.equal(craftPassSchedule.availableMonths[2026].includes(12), false);
        assert.equal(craftPassSchedule.availableMonths[2027].includes(1), true);
        assert.equal(eventPassSchedule.availableMonths[2026].includes(12), true);
        assert.equal(eventTraderSchedule.availableMonths[2026].includes(12), true);

        // Event pass occurs in October 2026 and February 2027
        assert.equal(eventPassSchedule.availableMonths[2026].includes(10), true);
        assert.equal(eventPassSchedule.availableMonths[2027].includes(2), true);
    });

    test('getBimonthlyOccurrences respects mutual exclusion between Craft Pass and Event Pass', () => {
        const craftMonths = incomeData.craftPass.schedule.availableMonths;
        const eventMonths = incomeData.eventPass.schedule.availableMonths;

        // Month 0 is 0-indexed January (2027), Month 11 is 0-indexed December (2026)
        assert.equal(getBimonthlyOccurrences(2026, 11, craftMonths), 0);
        assert.equal(getBimonthlyOccurrences(2026, 11, eventMonths), 1);
        assert.equal(getBimonthlyOccurrences(2027, 0, craftMonths), 1);
        assert.equal(getBimonthlyOccurrences(2027, 0, eventMonths), 0);

        // Month 9 is 0-indexed October
        assert.equal(getBimonthlyOccurrences(2026, 9, craftMonths), 0);
        assert.equal(getBimonthlyOccurrences(2026, 9, eventMonths), 1);

        // Month 1 is 0-indexed February 2027
        assert.equal(getBimonthlyOccurrences(2027, 1, craftMonths), 0);
        assert.equal(getBimonthlyOccurrences(2027, 1, eventMonths), 1);
    });

    test('getScheduleDates returns valid date range for Craft Pass in January 2027', () => {
        const dates = getScheduleDates(2027, 0, incomeData.craftPass.schedule);
        assert.ok(dates.length > 0);
        // Start date is January 9, 2027 (ends January 23, 2027)
        assert.equal(dates[0].getUTCDate(), 9);
        assert.equal(dates[0].getUTCMonth(), 0);
        assert.equal(dates[0].getUTCFullYear(), 2027);
        assert.equal(dates.at(-1).getUTCDate(), 23);
    });
});
