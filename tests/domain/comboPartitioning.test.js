/**
 * Feature Domain Test Suite: ZapQuake Combination Partitioning & Collapsing Logic.
 * Verifies that combinations taking 6 or more spells are cleanly classified as non-optimal
 * and segregated from the primary optimal combinations counter.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { partitionOptimalCombos } from '../../js/domain/damage/zapQuakeSolver.js';

describe('ZapQuake Combination Partitioning (6+ Spell Collapsing)', () => {
    test('partitionOptimalCombos handles invalid or empty inputs gracefully', () => {
        assert.deepEqual(partitionOptimalCombos(null), { optimal: [], nonOptimal: [] });
        assert.deepEqual(partitionOptimalCombos(undefined), { optimal: [], nonOptimal: [] });
        assert.deepEqual(partitionOptimalCombos([]), { optimal: [], nonOptimal: [] });
        assert.deepEqual(partitionOptimalCombos('invalid'), { optimal: [], nonOptimal: [] });
    });

    test('partitionOptimalCombos correctly partitions based on custom threshold', () => {
        const sampleCombos = [
            { totalHousingSpace: 0, eqCount: 0, zapCount: 0 },
            { totalHousingSpace: 2, eqCount: 1, zapCount: 1 },
            { totalHousingSpace: 5, eqCount: 1, zapCount: 4 },
            { totalHousingSpace: 6, eqCount: 1, zapCount: 5 },
            { totalHousingSpace: 7, eqCount: 1, zapCount: 6 },
            { totalHousingSpace: 10, eqCount: 2, zapCount: 8 }
        ];

        const { optimal, nonOptimal } = partitionOptimalCombos(sampleCombos, 6);

        assert.equal(optimal.length, 3);
        assert.deepEqual(optimal.map(c => c.totalHousingSpace), [0, 2, 5]);

        assert.equal(nonOptimal.length, 3);
        assert.deepEqual(nonOptimal.map(c => c.totalHousingSpace), [6, 7, 10]);
    });
});
