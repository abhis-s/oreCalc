import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateRemainingTime } from '../../js/core/timeCalculator.js';

test('calculateRemainingTime returns status DONE when required ores <= 0', () => {
    const result = calculateRemainingTime({ shiny: 0, glowy: 0, starry: 0 }, { shiny: 100, glowy: 10, starry: 5 });
    assert.equal(result.shiny.status, 'DONE');
    assert.equal(result.glowy.status, 'DONE');
    assert.equal(result.starry.status, 'DONE');
});

test('calculateRemainingTime returns N/A when monthly income <= 0', () => {
    const result = calculateRemainingTime({ shiny: 5000, glowy: 500, starry: 100 }, { shiny: 0, glowy: 0, starry: 0 });
    assert.equal(result.shiny.date, 'N/A');
    assert.equal(result.glowy.date, 'N/A');
    assert.equal(result.starry.date, 'N/A');
});

test('calculateRemainingTime accurately estimates duration for valid requirements and income across all three ores', () => {
    const result = calculateRemainingTime(
        { shiny: 60000, glowy: 2500, starry: 300 },
        { shiny: 20000, glowy: 1000, starry: 50 }
    );
    assert.equal(result.shiny.years, 0);
    assert.equal(result.shiny.months, 3);
    assert.equal(result.shiny.days, 0);
    assert.ok(result.shiny.date instanceof Date);

    assert.equal(result.glowy.years, 0);
    assert.equal(result.glowy.months, 2);
    assert.equal(result.glowy.days, 15);
    assert.ok(result.glowy.date instanceof Date);

    assert.equal(result.starry.years, 0);
    assert.equal(result.starry.months, 6);
    assert.equal(result.starry.days, 0);
    assert.ok(result.starry.date instanceof Date);
});

test('calculateRemainingTime rolls over days >= 30 to months and months >= 12 to years', () => {
    // 0.99 months -> Math.round(0.99 * 30.4375) = 30 days -> rolls over to 0y 1m 0d
    const dayRollover = calculateRemainingTime(
        { shiny: 99, glowy: 0, starry: 0 },
        { shiny: 100, glowy: 10, starry: 10 }
    );
    assert.equal(dayRollover.shiny.years, 0);
    assert.equal(dayRollover.shiny.months, 1);
    assert.equal(dayRollover.shiny.days, 0);

    // 11.99 months -> 0y 11m 30d -> rolls over to 1y 0m 0d
    const yearRollover = calculateRemainingTime(
        { shiny: 1199, glowy: 0, starry: 0 },
        { shiny: 100, glowy: 10, starry: 10 }
    );
    assert.equal(yearRollover.shiny.years, 1);
    assert.equal(yearRollover.shiny.months, 0);
    assert.equal(yearRollover.shiny.days, 0);
});

test('calculateRemainingTime caps durations >= 5 years to N/A', () => {
    // Exactly 5 years (60 months)
    const fiveYears = calculateRemainingTime(
        { shiny: 60000, glowy: 6000, starry: 600 },
        { shiny: 1000, glowy: 100, starry: 10 }
    );
    assert.equal(fiveYears.shiny.date, 'N/A');
    assert.equal(fiveYears.shiny.years, null);
    assert.equal(fiveYears.glowy.date, 'N/A');
    assert.equal(fiveYears.starry.date, 'N/A');

    // Rollover from 4y 11m 30d -> 5y 0m 0d must also cap to N/A
    const rolloverCap = calculateRemainingTime(
        { shiny: 5999, glowy: 0, starry: 0 },
        { shiny: 100, glowy: 10, starry: 10 }
    );
    assert.equal(rolloverCap.shiny.date, 'N/A');
});

test('calculateRemainingTime guards against NaN, Infinity, and negative inputs', () => {
    const badInputs = calculateRemainingTime(
        { shiny: Number.NaN, glowy: Number.POSITIVE_INFINITY, starry: -50 },
        { shiny: 1000, glowy: 100, starry: 10 }
    );
    assert.equal(badInputs.shiny.date, 'N/A');
    assert.equal(badInputs.glowy.date, 'N/A');
    assert.equal(badInputs.starry.status, 'DONE');

    const negativeIncome = calculateRemainingTime(
        { shiny: 500, glowy: 50, starry: 5 },
        { shiny: -100, glowy: Number.NaN, starry: Number.POSITIVE_INFINITY }
    );
    assert.equal(negativeIncome.shiny.date, 'N/A');
    assert.equal(negativeIncome.glowy.date, 'N/A');
    assert.equal(negativeIncome.starry.date, 'N/A');
});
