import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateCwlIncome } from '../../js/domain/income/cwlIncome.js';
import { calculateClanWarIncome } from '../../js/domain/income/clanWarIncome.js';

test('calculateCwlIncome uses exactly 1 attack per event compared to clan wars 2 attacks per event', () => {
    const testOres = { shiny: 1000, glowy: 50, starry: 5 };
    const winRate = 100;

    const cwlResult = calculateCwlIncome({
        winRate,
        oresPerAttack: testOres,
        hitsPerSeason: 1
    });

    const clanWarResult = calculateClanWarIncome({
        winRate,
        oresPerAttack: testOres,
        warsPerMonth: 1
    });

    assert.equal(cwlResult.perEvent.shiny * 2, clanWarResult.perEvent.shiny);
    assert.equal(cwlResult.perEvent.glowy * 2, clanWarResult.perEvent.glowy);
    assert.equal(cwlResult.perEvent.starry * 2, clanWarResult.perEvent.starry);
});
