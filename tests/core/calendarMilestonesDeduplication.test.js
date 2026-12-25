import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

const { deduplicateDayMilestones } = await import('../../js/components/planner/calendarScheduler.js');

describe('Calendar Milestones Deduplication Suite', () => {
    test('returns empty array for non-array, empty, or falsy inputs', () => {
        assert.deepEqual(deduplicateDayMilestones(), []);
        assert.deepEqual(deduplicateDayMilestones([]), []);
        assert.deepEqual(deduplicateDayMilestones(/** @type {any} */ (null)), []);
        assert.deepEqual(deduplicateDayMilestones([null, undefined, false]), []);
    });

    test('merges same-hero and same-equipment steps to highest targetLevel and sums requiredOres', () => {
        const result = deduplicateDayMilestones([
            {
                heroName: 'Barbarian King',
                name: 'Spiky Ball',
                key: 'spikyBall',
                targetLevel: 18,
                requiredOres: { shiny: 2400, glowy: 300, starry: 20 }
            },
            {
                heroName: 'Barbarian King',
                name: 'Spiky Ball',
                key: 'spikyBall',
                targetLevel: 27,
                tag: 'final-step',
                requiredOres: { shiny: 3600, glowy: 600, starry: 150 }
            },
            {
                heroName: 'Barbarian King',
                name: 'Spiky Ball',
                key: 'spikyBall',
                targetLevel: 9,
                requiredOres: { shiny: 1000, glowy: 120, starry: 10 }
            }
        ]);

        assert.equal(result.length, 1);
        assert.equal(result[0].targetLevel, 27);
        assert.equal(result[0].tag, 'final-step');
        assert.deepEqual(result[0].requiredOres, {
            shiny: 7000,
            glowy: 1020,
            starry: 180
        });
    });

    test('preserves undefined requiredOres when omitted across merged steps', () => {
        const omittedOnly = deduplicateDayMilestones([
            { heroName: 'Archer Queen', name: 'Magic Mirror', targetLevel: 12 },
            { heroName: 'Archer Queen', name: 'Magic Mirror', targetLevel: 15 }
        ]);
        assert.equal(omittedOnly.length, 1);
        assert.equal(omittedOnly[0].targetLevel, 15);
        assert.equal(omittedOnly[0].requiredOres, undefined);

        const partialMix = deduplicateDayMilestones([
            { heroName: 'Archer Queen', name: 'Magic Mirror', targetLevel: 12 },
            {
                heroName: 'Archer Queen',
                name: 'Magic Mirror',
                targetLevel: 15,
                requiredOres: { shiny: 1200, glowy: 80 }
            }
        ]);
        assert.equal(partialMix.length, 1);
        assert.deepEqual(partialMix[0].requiredOres, {
            shiny: 1200,
            glowy: 80,
            starry: 0
        });
    });

    test('preserves first-seen order and separates distinct heroes and fallback keys', () => {
        const result = deduplicateDayMilestones([
            { heroName: 'Barbarian King', name: 'Shared Name', targetLevel: 5, requiredOres: { shiny: 100, glowy: 10, starry: 0 } },
            { heroName: 'Archer Queen', name: 'Shared Name', targetLevel: 8, requiredOres: { shiny: 200, glowy: 20, starry: 1 } },
            { heroName: 'Grand Warden', key: 'eternalTome', targetLevel: 11 },
            { heroName: 'Barbarian King', name: 'Shared Name', targetLevel: 12, requiredOres: { shiny: 300, glowy: 30, starry: 2 } },
            { heroName: 'Grand Warden', key: 'eternalTome', targetLevel: 15, requiredOres: { shiny: 500, glowy: 40, starry: 0 } }
        ]);

        assert.equal(result.length, 3);
        assert.equal(result[0].heroName, 'Barbarian King');
        assert.equal(result[0].targetLevel, 12);
        assert.deepEqual(result[0].requiredOres, { shiny: 400, glowy: 40, starry: 2 });

        assert.equal(result[1].heroName, 'Archer Queen');
        assert.equal(result[1].targetLevel, 8);
        assert.deepEqual(result[1].requiredOres, { shiny: 200, glowy: 20, starry: 1 });

        assert.equal(result[2].heroName, 'Grand Warden');
        assert.equal(result[2].key, 'eternalTome');
        assert.equal(result[2].targetLevel, 15);
        assert.deepEqual(result[2].requiredOres, { shiny: 500, glowy: 40, starry: 0 });
    });

    test('does not mutate input milestones array or nested objects', () => {
        const firstOres = Object.freeze({ shiny: 100, glowy: 10, starry: 1 });
        const secondOres = Object.freeze({ shiny: 250, glowy: 25, starry: 2 });
        const firstItem = Object.freeze({ heroName: 'Royal Champion', name: 'Electro Boots', targetLevel: 9, requiredOres: firstOres });
        const secondItem = Object.freeze({ heroName: 'Royal Champion', name: 'Electro Boots', targetLevel: 18, requiredOres: secondOres });
        const frozenInput = Object.freeze([firstItem, secondItem]);

        const result = deduplicateDayMilestones(/** @type {any} */ (frozenInput));

        assert.equal(result.length, 1);
        assert.notEqual(result[0], secondItem);
        assert.notEqual(result[0].requiredOres, secondOres);
        assert.deepEqual(result[0].requiredOres, { shiny: 350, glowy: 35, starry: 3 });
        assert.deepEqual(firstOres, { shiny: 100, glowy: 10, starry: 1 });
        assert.deepEqual(secondOres, { shiny: 250, glowy: 25, starry: 2 });
    });
});
