/**
 * Feature Domain Tests for Damage Calculator Sync Service.
 * Validates player data synchronization, spell/equipment level mapping, and state resets.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const _testDir = path.dirname(fileURLToPath(import.meta.url));
const _targetsDir = path.resolve(_testDir, '../../js/data/targets');
globalThis.fetch = (url) => {
    const file = String(url).split('/').pop();
    const data = JSON.parse(readFileSync(path.resolve(_targetsDir, file), 'utf8'));
    return Promise.resolve({ json: () => Promise.resolve(data) });
};

import { preloadDefensesData } from '../../js/data/defenseTargetsData.js';
import { MAX_TOWN_HALL } from '../../js/core/constants.js';
import { getMaxSpellLevel } from '../../js/domain/damage/damageFormulas.js';
import {
    damageCalcState,
    resetDamageCalcState
} from '../../js/components/damage/damageCalcState.js';
import { syncPlayerVillageData } from '../../js/components/damage/damageCalcSyncService.js';

await preloadDefensesData();

test('Damage Calculator Sync Service Suite', async (t) => {
    // Mock localStorage
    const mockStorage = new Map();
    globalThis.localStorage = {
        getItem: (k) => mockStorage.get(k) || null,
        setItem: (k, v) => mockStorage.set(k, String(v)),
        removeItem: (k) => mockStorage.delete(k),
        clear: () => mockStorage.clear()
    };

    t.beforeEach(() => {
        mockStorage.clear();
        resetDamageCalcState();
    });

    await t.test('syncPlayerVillageData updates tag and townHallLevel', () => {
        syncPlayerVillageData({
            tag: '#ABC123XYZ',
            townHallLevel: 17
        });

        assert.equal(damageCalcState.activeTag, 'ABC123XYZ');
        assert.equal(damageCalcState.playerTownHall, 17);
    });

    await t.test('syncPlayerVillageData handles null or non-object gracefully', () => {
        syncPlayerVillageData(null);
        syncPlayerVillageData(undefined);
        syncPlayerVillageData('invalid');
        assert.equal(damageCalcState.playerTownHall, MAX_TOWN_HALL);
    });

    await t.test('syncPlayerVillageData maps spell levels from array payload', () => {
        syncPlayerVillageData({
            townHallLevel: 16,
            spells: [
                { name: 'Lightning Spell', level: 11 },
                { name: 'Earthquake Spell', level: 6 }
            ]
        });

        assert.equal(damageCalcState.offense.spells.lightning, 11);
        assert.equal(damageCalcState.zapQuake.lightningLevel, 11);
        assert.equal(damageCalcState.offense.spells.earthquake, 6);
        assert.equal(damageCalcState.zapQuake.earthquakeLevel, 6);
    });

    await t.test('syncPlayerVillageData sets unowned equipment to disabled and level 1', () => {
        syncPlayerVillageData({
            townHallLevel: 18,
            heroEquipment: [
                { name: 'Spiky Ball', level: 24 }
            ]
        });

        assert.equal(damageCalcState.offense.equipment.spiky_ball, 24);
        assert.equal(damageCalcState.offense.enabledSources.spiky_ball, true);

        // Giant Arrow not owned -> level 1, disabled
        assert.equal(damageCalcState.offense.equipment.giant_arrow, 1);
        assert.equal(damageCalcState.offense.enabledSources.giant_arrow, false);
    });

    await t.test('syncPlayerVillageData caps own spells to target Town Hall while keeping CC spells uncapped', () => {
        const maxLightning = getMaxSpellLevel('lightning');
        const maxEarthquake = getMaxSpellLevel('earthquake');
        const th16Lightning = getMaxSpellLevel('lightning', 16);
        const th16Earthquake = getMaxSpellLevel('earthquake', 16);
        const th12Lightning = getMaxSpellLevel('lightning', 12);
        const th12Earthquake = getMaxSpellLevel('earthquake', 12);

        syncPlayerVillageData({
            townHallLevel: 16,
            spells: [
                { name: 'Lightning Spell', level: maxLightning },
                { name: 'Earthquake Spell', level: maxEarthquake }
            ]
        });

        assert.equal(damageCalcState.offense.spells.lightning, th16Lightning);
        assert.equal(damageCalcState.zapQuake.lightningLevel, th16Lightning);
        assert.equal(damageCalcState.offense.spells.earthquake, th16Earthquake);
        assert.equal(damageCalcState.offense.ccSpells.lightning, maxLightning);
        assert.equal(damageCalcState.offense.ccSpells.earthquake, maxEarthquake);

        // Switching to a lower TH without spells payload clamps over-TH spells down
        syncPlayerVillageData({
            townHallLevel: 12
        });
        assert.equal(damageCalcState.offense.spells.lightning, th12Lightning);
        assert.equal(damageCalcState.offense.spells.earthquake, th12Earthquake);
        assert.equal(damageCalcState.offense.ccSpells.lightning, maxLightning);
        assert.equal(damageCalcState.offense.ccSpells.earthquake, maxEarthquake);
    });

    await t.test('syncPlayerVillageData normalizes camelCase hero equipment keys and respects checked flag', () => {
        syncPlayerVillageData({
            townHallLevel: 18,
            heroes: {
                barbarianKing: {
                    equipment: {
                        spikyBall: { level: 24, checked: true },
                        giantGauntlet: { level: 18, checked: false }
                    }
                },
                archerQueen: {
                    equipment: {
                        giantArrow: { level: 15, checked: true }
                    }
                }
            }
        });

        assert.equal(damageCalcState.offense.equipment.spiky_ball, 24);
        assert.equal(damageCalcState.offense.enabledSources.spiky_ball, true);
        assert.equal(damageCalcState.offense.equipment.giant_arrow, 15);
        assert.equal(damageCalcState.offense.enabledSources.giant_arrow, true);
        assert.equal(damageCalcState.offense.enabledSources.fireball, false);
    });
});
