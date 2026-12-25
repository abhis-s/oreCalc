import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const { state, getDefaultState } = await import('../../js/core/state.js');
const { getSourceById } = await import('../../js/data/incomeSourceRegistry.js');
const { getValidReassignCandidates } = await import('../../js/utils/chipDragDropTargetValidator.js');
const { getMaxDate, getMinDate, getStarBonus2xWindow } = await import('../../js/utils/dateUtils.js');

const PINNED_NOW_UTC = Date.UTC(2026, 7, 1, 12, 0, 0);

describe('Calendar Chip Target Validator Domain Suite', () => {
    beforeEach(() => {
        Object.assign(state, getDefaultState());
    });

    test('returns empty candidates for missing input or out-of-bounds months', (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: PINNED_NOW_UTC });

        const minB = getMinDate();
        const maxB = getMaxDate();
        const prevMonth = minB.month === 1
            ? `${minB.year - 1}-12-15`
            : `${minB.year}-${String(minB.month - 1).padStart(2, '0')}-15`;
        const overMaxMonth = `${maxB.year + 1}-01-15`;

        assert.deepEqual(getValidReassignCandidates(null, '2026-08-15'), []);
        assert.deepEqual(getValidReassignCandidates({ id: 'clanWar-01-2026-08-cal', type: 'clanWar' }, ''), []);
        assert.deepEqual(getValidReassignCandidates({ id: 'clanWar-01-prev-cal', type: 'clanWar' }, prevMonth), []);
        assert.deepEqual(getValidReassignCandidates({ id: 'clanWar-01-over-cal', type: 'clanWar' }, overMaxMonth), []);
    });

    test('excludes CWL window, 1-day post-CWL cooldown, and minReoccurrenceDays neighbors for single-clan Clan War', (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: PINNED_NOW_UTC });

        const clanWarSource = getSourceById('clanWar');
        const minSpacing = clanWarSource.minReoccurrenceDays;
        assert.equal(minSpacing, 2);

        state.income.clanWar = { ...state.income.clanWar, warsPerMonth: 6 };
        state.planner.calendar.dates['2026-08'] = {
            '04': ['cwl-01-2026-08-cal'],
            '10': ['custom-cwl-2-cal'],
            '14': ['clanWar-01-2026-08-cal'],
            '18': ['clanWar-02-2026-08-cal']
        };

        const candidates = getValidReassignCandidates(
            { id: 'clanWar-01-2026-08-cal', type: 'clanWar' },
            '2026-08-14'
        );
        const byDate = new Map(candidates.map(c => [c.dateStr, c]));

        // Before schedule dateStart (days 1..3) are excluded
        assert.equal(byDate.has('2026-08-03'), false);

        // CWL span (04..10) and 1-day post-CWL cooldown (11) are excluded
        for (let d = 4; d <= 11; d++) {
            const dStr = `2026-08-${String(d).padStart(2, '0')}`;
            assert.equal(byDate.has(dStr), false, `Expected ${dStr} to be excluded during CWL/cooldown`);
        }

        // Day 12 clears cooldown and sits >= minSpacing away from source and day 18
        assert.deepEqual(byDate.get('2026-08-12'), {
            dateStr: '2026-08-12',
            isCurrent: false,
            isDisabled: false
        });

        // Source day is excluded from existingDays so adjacent days (13, 15) remain selectable
        assert.deepEqual(byDate.get('2026-08-14'), {
            dateStr: '2026-08-14',
            isCurrent: true,
            isDisabled: true
        });
        assert.equal(byDate.get('2026-08-13')?.isDisabled, false);
        assert.equal(byDate.get('2026-08-15')?.isDisabled, false);

        // Sibling war on day 18 blocks [17, 18, 19] via minSpacing while keeping 16 and 20 valid
        assert.equal(byDate.has('2026-08-17'), false);
        assert.equal(byDate.has('2026-08-18'), false);
        assert.equal(byDate.has('2026-08-19'), false);
        assert.equal(byDate.get('2026-08-16')?.isDisabled, false);
        assert.equal(byDate.get('2026-08-20')?.isDisabled, false);
    });

    test('normalizes custom- prefix for recurring clanWar while exempting non-recurring custom and multi-clan modes', (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: PINNED_NOW_UTC });

        state.income.clanWar = { ...state.income.clanWar, warsPerMonth: 6 };
        state.planner.calendar.dates['2026-08'] = {
            '05': ['cwl-01-2026-08-cal'],
            '09': ['cwl-02-2026-08-cal'],
            '15': ['custom-clanWar-2-cal'],
            '20': ['custom-clanWar-1-cal']
        };

        // Recurring custom-clanWar inherits base clanWar CWL/cooldown and spacing restrictions
        const recurringCandidates = getValidReassignCandidates(
            { id: 'custom-clanWar-1-cal', type: 'custom-clanWar', isCustom: true, isRecurring: true },
            '2026-08-20'
        );
        const recurringMap = new Map(recurringCandidates.map(c => [c.dateStr, c]));
        assert.equal(recurringMap.has('2026-08-10'), false);
        assert.equal(recurringMap.has('2026-08-14'), false);
        assert.equal(recurringMap.has('2026-08-15'), false);
        assert.equal(recurringMap.get('2026-08-20')?.isCurrent, true);
        assert.equal(recurringMap.get('2026-08-12')?.isDisabled, false);

        // Non-recurring custom-clanWar allows full month and marks duplicate chip day disabled
        const manualCandidates = getValidReassignCandidates(
            { id: 'custom-clanWar-1-cal', type: 'custom-clanWar', isCustom: true, isRecurring: false },
            '2026-08-20'
        );
        const manualMap = new Map(manualCandidates.map(c => [c.dateStr, c]));
        assert.equal(manualMap.get('2026-08-10')?.isDisabled, false);
        assert.equal(manualMap.get('2026-08-14')?.isDisabled, false);
        assert.equal(manualMap.get('2026-08-15')?.isDisabled, true);

        // Multi-clan (>= 12 wars/month) disables single-clan CWL/spacing exclusion
        state.income.clanWar = { ...state.income.clanWar, warsPerMonth: 14 };
        const multiClanCandidates = getValidReassignCandidates(
            { id: 'custom-clanWar-1-cal', type: 'custom-clanWar', isCustom: true, isRecurring: true },
            '2026-08-20'
        );
        const multiClanMap = new Map(multiClanCandidates.map(c => [c.dateStr, c]));
        assert.equal(multiClanMap.get('2026-08-10')?.isDisabled, false);
        assert.equal(multiClanMap.get('2026-08-14')?.isDisabled, false);
        assert.equal(multiClanMap.get('2026-08-15')?.isDisabled, true);
    });

    test('enforces Star Bonus 2x span bounds and marks auto Star Bonus and duplicate multiplier dates disabled', (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: PINNED_NOW_UTC });

        state.income.starBonus = {
            ...state.income.starBonus,
            '2x': { frequency: 1, duration: 4, lastEvent: '2026-07' }
        };

        const window = getStarBonus2xWindow(7, 2026);
        const fmt = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
        const dayKey = (d) => String(d.getUTCDate()).padStart(2, '0');

        const winStart = new Date(window.start);
        const siblingDate = new Date(winStart);
        siblingDate.setUTCDate(winStart.getUTCDate() + 2);
        const conflictAutoDate = new Date(winStart);
        conflictAutoDate.setUTCDate(winStart.getUTCDate() + 1);
        const sourceDate = new Date(winStart);

        const monthKey = '2026-08';
        state.planner.calendar.dates[monthKey] = {
            [dayKey(sourceDate)]: ['starBonus2x-01-2026-08-cal'],
            [dayKey(conflictAutoDate)]: ['starBonus-01-2026-08-auto'],
            [dayKey(siblingDate)]: ['starBonus2x-02-2026-08-cal']
        };

        const candidates = getValidReassignCandidates(
            { id: 'starBonus2x-01-2026-08-cal', type: 'starBonus2x' },
            fmt(sourceDate)
        );
        const byDate = new Map(candidates.map(c => [c.dateStr, c]));

        assert.deepEqual(byDate.get(fmt(sourceDate)), {
            dateStr: fmt(sourceDate),
            isCurrent: true,
            isDisabled: true
        });
        assert.deepEqual(byDate.get(fmt(conflictAutoDate)), {
            dateStr: fmt(conflictAutoDate),
            isCurrent: false,
            isDisabled: true
        });
        assert.deepEqual(byDate.get(fmt(siblingDate)), {
            dateStr: fmt(siblingDate),
            isCurrent: false,
            isDisabled: true
        });

        // Date within duration span (sibling + 1) stays selectable; dates exceeding span from sibling drop out
        const withinSpanDate = new Date(siblingDate);
        withinSpanDate.setUTCDate(siblingDate.getUTCDate() + 1);
        assert.equal(byDate.get(fmt(withinSpanDate))?.isDisabled, false);

        const beyondSpanDate = new Date(siblingDate);
        beyondSpanDate.setUTCDate(siblingDate.getUTCDate() + 4);
        assert.equal(byDate.has(fmt(beyondSpanDate)), false);
    });

    test('resolves weekly schedule candidates across month boundaries without false exclusion', (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: PINNED_NOW_UTC });

        // Week of Tue 2026-09-29 .. Mon 2026-10-05 spans September and October
        state.planner.calendar.dates['2026-09'] = {
            '30': ['gemTrader-01-2026-09-cal']
        };

        const candidates = getValidReassignCandidates(
            { id: 'gemTrader-01-2026-09-cal', type: 'gemTrader' },
            '2026-09-30'
        );

        assert.equal(candidates.length, 7);
        assert.equal(candidates[0].dateStr, '2026-09-29');
        assert.equal(candidates.at(-1)?.dateStr, '2026-10-05');

        const currentEntry = candidates.find(c => c.dateStr === '2026-09-30');
        assert.deepEqual(currentEntry, {
            dateStr: '2026-09-30',
            isCurrent: true,
            isDisabled: true
        });

        const octEntry = candidates.find(c => c.dateStr === '2026-10-02');
        assert.deepEqual(octEntry, {
            dateStr: '2026-10-02',
            isCurrent: false,
            isDisabled: false
        });
    });

    test('marks sibling CWL placement inside schedule window disabled as duplicate type', (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: PINNED_NOW_UTC });

        state.planner.calendar.dates['2026-08'] = {
            '03': ['cwl-01-2026-08-cal'],
            '05': ['cwl-02-2026-08-cal']
        };

        const candidates = getValidReassignCandidates(
            { id: 'cwl-01-2026-08-cal', type: 'cwl' },
            '2026-08-03'
        );
        const byDate = new Map(candidates.map(c => [c.dateStr, c]));

        assert.equal(byDate.get('2026-08-03')?.isCurrent, true);
        assert.equal(byDate.get('2026-08-05')?.isDisabled, true);
        assert.equal(byDate.get('2026-08-04')?.isDisabled, false);
        assert.equal(byDate.has('2026-08-12'), false);
    });
});
