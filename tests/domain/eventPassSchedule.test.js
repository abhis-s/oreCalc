import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { craftPassScheduleData } from '../../js/data/incomeSources/craftPass.js';
import { resolveEventPassAvailableMonths } from '../../js/domain/income/eventPassSchedule.js';
import { incomeData } from '../../js/data/incomeSourceRegistry.js';
import { getBimonthlyOccurrences } from '../../js/utils/dateUtils.js';

describe('Event Pass & Craft Pass Schedule Architecture', () => {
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

    test('incomeSourceRegistry enforces mutual exclusion between Craft Pass and Event Pass/Trader months', () => {
        const eventPassSchedule = incomeData.eventPass.schedule;
        const eventTraderSchedule = incomeData.eventTrader.schedule;
        const craftPassSchedule = incomeData.craftPass.schedule;

        for (const [yearStr, months] of Object.entries(craftPassScheduleData.availableMonths || {})) {
            const year = Number(yearStr);
            for (const month of months) {
                assert.equal(eventPassSchedule.availableMonths[year]?.includes(month) || false, false);
                assert.equal(eventTraderSchedule.availableMonths[year]?.includes(month) || false, false);
                assert.equal(getBimonthlyOccurrences(year, month - 1, craftPassSchedule.availableMonths), 1);
                assert.equal(getBimonthlyOccurrences(year, month - 1, eventPassSchedule.availableMonths), 0);
            }
        }
    });
});
