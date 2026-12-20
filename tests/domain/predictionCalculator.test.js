import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { state } from '../../js/core/state.js';
import { getEquipmentUpgradeCost } from '../../js/data/equipmentCommonData.js';
import { eventPassBaseScheduleData } from '../../js/data/incomeSources/eventPass.js';
import { resolveEquipmentReleaseDate } from '../../js/domain/equipment/comingSoonEquipmentDomain.js';
import { calculateCompletionDates } from '../../js/utils/predictionCalculator.js';

/**
 * Formats a UTC Date shifted by monthOffset into YYYY-MM.
 * @param {Date} baseDate
 * @param {number} monthOffset
 * @returns {string}
 */
function formatRelativeYearMonth(baseDate, monthOffset) {
    const shifted = new Date(Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth() + monthOffset, 1));
    return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
}

describe('Prediction Calculator Domain Suite', () => {
    let savedSnapshot;

    beforeEach(() => {
        savedSnapshot = {
            storedOres: state.storedOres,
            playerProfile: state.playerProfile,
            heroes: state.heroes,
            planner: state.planner,
            income: state.income
        };
        state.storedOres = { shiny: 10000, glowy: 1000, starry: 100 };
        state.playerProfile = { townHallLevel: 16 };
        state.heroes = {
            BarbarianKing: {
                level: 95,
                equipment: {
                    barbarianPuppet: { level: 1, active: true },
                    rageVial: { level: 1, active: true },
                    giantGauntlet: { level: 1, active: false }
                }
            }
        };
        state.planner = {
            calendar: {
                dates: {},
                customChipData: {}
            }
        };
    });

    afterEach(() => {
        state.storedOres = savedSnapshot.storedOres;
        state.playerProfile = savedSnapshot.playerProfile;
        state.heroes = savedSnapshot.heroes;
        state.planner = savedSnapshot.planner;
        state.income = savedSnapshot.income;
    });

    test('calculateCompletionDates returns empty predictions and suggestions for empty list', () => {
        const result = calculateCompletionDates([]);
        assert.deepEqual(result.predictions, []);
        assert.deepEqual(result.suggestions, []);
    });

    test('flags sequence error when an item has step index less than or equal to previous step for same equipment', () => {
        const priorityList = [
            { heroName: 'BarbarianKing', name: 'rageVial', step: 2, targetLevel: 6 },
            { heroName: 'BarbarianKing', name: 'rageVial', step: 1, targetLevel: 3 }
        ];

        const result = calculateCompletionDates(priorityList);
        assert.equal(result.predictions.length, 2);
        assert.equal(result.predictions[1].error, true);
    });

    test('calculates completion date for an affordable upgrade using stored ores immediately', () => {
        const upgradeCost = getEquipmentUpgradeCost(2, 'common', 'classic');
        state.storedOres = { shiny: 5000, glowy: 500, starry: 50 };
        const priorityList = [
            { heroName: 'BarbarianKing', name: 'rageVial', step: 1, targetLevel: 2 }
        ];

        const result = calculateCompletionDates(priorityList);
        assert.equal(result.predictions.length, 1);
        assert.ok(result.predictions[0].completionDate instanceof Date);
        assert.equal(result.predictions[0].requiredOres.shiny, upgradeCost.shiny);
        // Includes daily income accrued on simulation day 1 minus upgrade cost
        assert.ok(result.predictions[0].oresPostCompletion.shiny > 5000 - upgradeCost.shiny);
    });

    test('simulates future calendar dates when stored ores are insufficient', (t) => {
        const pinnedNow = new Date('2026-06-01T12:00:00Z');
        t.mock.timers.enable({ apis: ['Date'], now: pinnedNow });
        state.storedOres = { shiny: 0, glowy: 0, starry: 0 };
        const priorityList = [
            { heroName: 'BarbarianKing', name: 'rageVial', step: 1, targetLevel: 5 }
        ];

        const result = calculateCompletionDates(priorityList);
        assert.equal(result.predictions.length, 1);
        assert.ok(result.predictions[0].completionDate instanceof Date);
        assert.ok(result.predictions[0].completionDate.getTime() >= pinnedNow.getTime());
    });

    test('detects starry bottleneck for epic equipment when shiny and glowy are ready but starry is not', () => {
        // Giant Gauntlet is epic, requires starry ore at levels 9, 12, 15, 18, 21, 24, 27
        state.storedOres = { shiny: 50000, glowy: 5000, starry: 0 };
        const priorityList = [
            { heroName: 'BarbarianKing', name: 'giantGauntlet', step: 1, targetLevel: 9 }
        ];

        const result = calculateCompletionDates(priorityList);
        assert.equal(result.predictions.length, 1);
        assert.equal(result.predictions[0].bottleneckOre, 'starry');
    });

    test('resolves custom comingSoon state by item.key when item.name is display name Coming Soon', () => {
        state.heroes.BarbarianKing.equipment.comingSoon = {
            level: 15,
            checked: true,
            type: 'legendary',
            isCustom: true
        };
        state.storedOres = { shiny: 50000, glowy: 5000, starry: 0 };
        const priorityList = [
            { heroName: 'BarbarianKing', key: 'comingSoon', name: 'Coming Soon', step: 1, targetLevel: 18 }
        ];

        const result = calculateCompletionDates(priorityList);
        assert.equal(result.predictions.length, 1);
        assert.equal(result.predictions[0].bottleneckOre, 'starry');

        let expectedShiny = 0;
        let expectedGlowy = 0;
        let expectedStarry = 0;
        for (let lvl = 16; lvl <= 18; lvl++) {
            const c = getEquipmentUpgradeCost(lvl, 'legendary', 'modern');
            expectedShiny += c.shiny || 0;
            expectedGlowy += c.glowy || 0;
            expectedStarry += c.starry || 0;
        }
        assert.deepEqual(result.predictions[0].requiredOres, {
            shiny: expectedShiny,
            glowy: expectedGlowy,
            starry: expectedStarry
        });
    });

    test('suggests move_starry_up with Starry message when common item bottlenecks on shiny and later starry item has sufficient starry', () => {
        state.heroes.barbarianKing = {
            level: 115,
            equipment: {
                barbarianPuppet: { level: 1, active: true },
                blizzardAxe: { level: 1, active: true }
            }
        };
        state.storedOres = { shiny: 0, glowy: 0, starry: 500 };
        const priorityList = [
            { heroName: 'barbarianKing', name: 'barbarianPuppet', step: 1, targetLevel: 12 },
            { heroName: 'barbarianKing', name: 'blizzardAxe', step: 2, targetLevel: 12 }
        ];

        const result = calculateCompletionDates(priorityList);
        const starrySuggestion = result.suggestions.find(s => s.type === 'move_starry_up');
        assert.ok(starrySuggestion);
        assert.equal(starrySuggestion.itemToMove.name, 'blizzardAxe');
        assert.equal(starrySuggestion.moveBefore.name, 'barbarianPuppet');
        assert.ok(starrySuggestion.message && starrySuggestion.message.length > 0);
    });

    test('detects glowy bottleneck when shiny is abundant but glowy is insufficient', (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-06-01T12:00:00Z') });
        state.storedOres = { shiny: 50000, glowy: 0, starry: 500 };
        const priorityList = [
            { heroName: 'BarbarianKing', name: 'rageVial', step: 1, targetLevel: 6 }
        ];

        const result = calculateCompletionDates(priorityList);
        assert.equal(result.predictions.length, 1);
        assert.equal(result.predictions[0].bottleneckOre, 'glowy');
    });

    test('suggests efficiency_interleave when a starry-bottlenecked item leaves surplus shiny and glowy for a later common item', (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-06-01T12:00:00Z') });
        state.heroes.barbarianKing = {
            level: 95,
            equipment: {
                giantGauntlet: { level: 1, active: true },
                rageVial: { level: 1, active: true }
            }
        };
        state.storedOres = { shiny: 50000, glowy: 5000, starry: 0 };
        const priorityList = [
            { heroName: 'barbarianKing', name: 'giantGauntlet', step: 1, targetLevel: 9 },
            { heroName: 'barbarianKing', name: 'rageVial', step: 2, targetLevel: 3 }
        ];

        const result = calculateCompletionDates(priorityList);
        const interleave = result.suggestions.find(s => s.type === 'efficiency_interleave');
        assert.ok(interleave);
        assert.equal(interleave.moveBefore.name, 'giantGauntlet');
        assert.ok(interleave.itemsToMove.some(i => i.name === 'rageVial'));
    });

    test('cascades null completionDate across subsequent items when a prior item cannot finish within 5 years', (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-06-01T12:00:00Z') });
        state.playerProfile = { townHallLevel: 8 };
        state.storedOres = { shiny: 0, glowy: 0, starry: 0 };
        state.income = {
            starBonus: { enabled: false },
            clanWar: { enabled: false, participationRate: 0, winRate: 0, drawRate: 0, attacksPerMonth: 0 },
            cwl: { enabled: false, attacksPerMonth: 0, winRate: 0, drawRate: 0 },
            raidMedals: { enabled: false, packs: { shiny: 0, glowy: 0, starry: 0 } },
            gems: { enabled: false, packs: { shiny: 0, glowy: 0, starry: 0 } },
            eventPass: { eventPass: false },
            eventTrader: { packs: { shiny: 0, glowy: 0, starry: 0 } },
            craftPass: { craftPass: false },
            shopOffers: { enabled: false, sets: {} },
            prospector: {
                goldPass: true,
                assistedConversion: false,
                fromOre: 'starry',
                toOre: 'shiny',
                fromAmount: 10
            },
            supercellEvents: { worldChampionship: false }
        };
        const priorityList = [
            { heroName: 'BarbarianKing', name: 'giantGauntlet', step: 1, targetLevel: 27 },
            { heroName: 'BarbarianKing', name: 'rageVial', step: 2, targetLevel: 2 }
        ];

        const result = calculateCompletionDates(priorityList);
        assert.equal(result.predictions.length, 2);
        assert.equal(result.predictions[0].completionDate, null);
        assert.equal(result.predictions[1].completionDate, null);
    });

    test('gates pending coming soon equipment until resolved release date while continuously accruing ores', (t) => {
        const now = new Date();
        const pinnedNow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 12, 0, 0));
        t.mock.timers.enable({ apis: ['Date'], now: pinnedNow });

        const releaseMonth = formatRelativeYearMonth(pinnedNow, 2);
        const expectedReleaseDate = resolveEquipmentReleaseDate({ releaseMonth }, null, eventPassBaseScheduleData.dateStart);
        state.storedOres = { shiny: 50000, glowy: 5000, starry: 500 };
        state.heroes.BarbarianKing.equipment.comingSoon = {
            level: 1,
            checked: true,
            type: 'epic',
            isCustom: true,
            releaseMonth
        };

        const priorityList = [
            { heroName: 'BarbarianKing', key: 'comingSoon', name: 'Coming Soon', step: 1, targetLevel: 9 }
        ];

        const result = calculateCompletionDates(priorityList);
        assert.equal(result.predictions.length, 1);
        const pred = result.predictions[0];
        assert.equal(pred.completionDate.getTime(), expectedReleaseDate.getTime());
        assert.equal(pred.blockedByReleaseDate, true);
        assert.equal(pred.bottleneckOre, null);
        assert.ok(pred.oresReadyDate.getTime() < expectedReleaseDate.getTime());
        // Daily income continued accruing during the wait up to the release date
        assert.ok(pred.oresPreCompletion.shiny > 50000);
    });

    test('completes pending equipment on ore-ready date without release block when ores are ready after release', (t) => {
        const now = new Date();
        const pinnedNow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 12, 0, 0));
        t.mock.timers.enable({ apis: ['Date'], now: pinnedNow });

        const releaseMonth = formatRelativeYearMonth(pinnedNow, 0);
        const expectedReleaseDate = resolveEquipmentReleaseDate({ releaseMonth }, null, eventPassBaseScheduleData.dateStart);
        state.storedOres = { shiny: 0, glowy: 0, starry: 0 };
        state.heroes.BarbarianKing.equipment.comingSoon = {
            level: 1,
            checked: true,
            type: 'epic',
            isCustom: true,
            releaseMonth
        };

        const priorityList = [
            { heroName: 'BarbarianKing', key: 'comingSoon', name: 'Coming Soon', step: 1, targetLevel: 27 }
        ];

        const result = calculateCompletionDates(priorityList);
        const pred = result.predictions[0];
        assert.ok(pred.completionDate instanceof Date);
        assert.ok(pred.completionDate.getTime() > expectedReleaseDate.getTime());
        assert.equal(pred.blockedByReleaseDate, false);
        assert.ok(pred.bottleneckOre);
    });

    test('handles consecutive steps on the same coming soon equipment without redundant release blocking', (t) => {
        const now = new Date();
        const pinnedNow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 12, 0, 0));
        t.mock.timers.enable({ apis: ['Date'], now: pinnedNow });

        const releaseMonth = formatRelativeYearMonth(pinnedNow, 2);
        const expectedReleaseDate = resolveEquipmentReleaseDate({ releaseMonth }, null, eventPassBaseScheduleData.dateStart);
        state.storedOres = { shiny: 50000, glowy: 5000, starry: 500 };
        state.heroes.BarbarianKing.equipment.comingSoon = {
            level: 1,
            checked: true,
            type: 'epic',
            isCustom: true,
            releaseMonth
        };

        const priorityList = [
            { heroName: 'BarbarianKing', key: 'comingSoon', name: 'Coming Soon', step: 1, targetLevel: 9 },
            { heroName: 'BarbarianKing', key: 'comingSoon', name: 'Coming Soon', step: 2, targetLevel: 12 }
        ];

        const result = calculateCompletionDates(priorityList);
        assert.equal(result.predictions.length, 2);
        assert.equal(result.predictions[0].completionDate.getTime(), expectedReleaseDate.getTime());
        assert.equal(result.predictions[0].blockedByReleaseDate, true);
        assert.equal(result.predictions[1].completionDate.getTime(), expectedReleaseDate.getTime());
        assert.equal(result.predictions[1].blockedByReleaseDate, false);
        assert.equal(result.suggestions.some(s => s.type === 'release_date_interleave'), false);
    });

    test('surfaces release_date_interleave when a later released item fits in surplus ores and omits it when surplus is insufficient', (t) => {
        const now = new Date();
        const pinnedNow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 12, 0, 0));
        t.mock.timers.enable({ apis: ['Date'], now: pinnedNow });

        const releaseMonth = formatRelativeYearMonth(pinnedNow, 2);
        state.heroes.BarbarianKing.equipment.comingSoon = {
            level: 1,
            checked: true,
            type: 'epic',
            isCustom: true,
            releaseMonth
        };

        const priorityList = [
            { heroName: 'BarbarianKing', key: 'comingSoon', name: 'Coming Soon', step: 1, targetLevel: 9 },
            { heroName: 'BarbarianKing', key: 'rageVial', name: 'rageVial', step: 1, targetLevel: 3 }
        ];

        // Abundant ores leave surplus after Coming Soon step -> suggest interleaving rageVial
        state.storedOres = { shiny: 50000, glowy: 5000, starry: 500 };
        const surplusResult = calculateCompletionDates(priorityList);
        const releaseSuggestion = surplusResult.suggestions.find(s => s.type === 'release_date_interleave');
        assert.ok(releaseSuggestion);
        assert.equal(releaseSuggestion.moveBefore.name, 'Coming Soon');
        assert.ok(releaseSuggestion.itemsToMove.some(i => i.name === 'rageVial'));

        // Exact cost for Coming Soon + huge target on subsequent item -> no release_date_interleave suggestion
        state.storedOres = { shiny: 0, glowy: 0, starry: 0 };
        const tightList = [
            { heroName: 'BarbarianKing', key: 'comingSoon', name: 'Coming Soon', step: 1, targetLevel: 18 },
            { heroName: 'BarbarianKing', key: 'rageVial', name: 'rageVial', step: 1, targetLevel: 18 }
        ];
        const tightResult = calculateCompletionDates(tightList);
        assert.equal(tightResult.suggestions.some(s => s.type === 'release_date_interleave'), false);
    });

    test('never suggests moving an unreleased item before its release date via move_starry_up or efficiency_interleave', (t) => {
        const now = new Date();
        const pinnedNow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 12, 0, 0));
        t.mock.timers.enable({ apis: ['Date'], now: pinnedNow });

        const releaseMonth = formatRelativeYearMonth(pinnedNow, 3);
        state.heroes.barbarianKing = {
            level: 115,
            equipment: {
                barbarianPuppet: { level: 1, active: true },
                giantGauntlet: { level: 1, active: true },
                comingSoon: { level: 1, checked: true, type: 'legendary', isCustom: true, releaseMonth }
            }
        };
        state.storedOres = { shiny: 0, glowy: 0, starry: 500 };

        const starryCheckList = [
            { heroName: 'barbarianKing', name: 'barbarianPuppet', step: 1, targetLevel: 12 },
            { heroName: 'barbarianKing', key: 'comingSoon', name: 'Coming Soon', step: 1, targetLevel: 12 }
        ];
        const starryResult = calculateCompletionDates(starryCheckList);
        assert.equal(starryResult.suggestions.some(s => s.type === 'move_starry_up'), false);

        state.heroes.barbarianKing.equipment.comingSoon.type = 'common';
        state.storedOres = { shiny: 50000, glowy: 5000, starry: 0 };
        const interleaveCheckList = [
            { heroName: 'barbarianKing', name: 'giantGauntlet', step: 1, targetLevel: 9 },
            { heroName: 'barbarianKing', key: 'comingSoon', name: 'Coming Soon', step: 1, targetLevel: 3 }
        ];
        const interleaveResult = calculateCompletionDates(interleaveCheckList);
        assert.equal(interleaveResult.suggestions.some(s => s.type === 'efficiency_interleave'), false);
    });
});
