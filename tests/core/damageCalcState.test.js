/**
 * Feature Domain Tests for Damage Calculator State Management.
 * Tests default initialization, state loading, localStorage persistence, player village sync, and reset.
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
import { MAX_TOWN_HALL } from '../../js/core/constants.js';
import { getEquipmentMaxLevel } from '../../js/data/equipmentCommonData.js';
import { preloadDefensesData, getDefensesData } from '../../js/data/defenseTargetsData.js';
import {
    damageCalcState,
    loadPersistedState,
    persistState,
    resetDamageCalcState,
    getShownTownHall,
    setPlayerTownHall,
    applyTownHallPreset,
    resetDefenseOverrides,
    setGlobalSuperchargeTier
} from '../../js/components/damage/damageCalcState.js';
import { syncPlayerVillageData } from '../../js/components/damage/damageCalcSyncService.js';
import {
    getDefaultSuperchargeTier,
    getMaxDefenseLevelForTownHall,
    getMaxSuperchargeTierForTownHall,
    isDefenseInSeason
} from '../../js/domain/damage/defenseProgressionDomain.js';
await preloadDefensesData();

test('Damage Calculator State Management', async (t) => {
    // Mock localStorage
    const mockStorage = new Map();
    globalThis.localStorage = {
        getItem: (k) => mockStorage.get(k) || null,
        setItem: (k, v) => mockStorage.set(k, String(v)),
        removeItem: (k) => mockStorage.delete(k),
        clear: () => mockStorage.clear()
    };

    await t.test('Persists state and reloads from localStorage using lean storage model', (st) => {
        st.mock.timers.enable({ apis: ['Date'], now: new Date('2026-09-18T10:00:00Z') });
        try {
            resetDamageCalcState();
            damageCalcState.activeTab = 'cluster_planner';
            damageCalcState.leagueId = 'esports';
            damageCalcState.globalSuperchargeTier = 1;
            damageCalcState.zapQuake.buildingFilter = 'all';

            damageCalcState.zapQuake.searchQuery = 'inferno';
            damageCalcState.zapQuake.combosExpanded = true;
            damageCalcState.zapQuake.isRemainingExpanded = true;
            damageCalcState.zapQuake.selectedComboIndex = 3;
            damageCalcState.zapQuake.selectedClusterComboIndex = 2;
            damageCalcState.zapQuake.viewMode = 'detailed';
            const allDefs = Object.entries(getDefensesData());
            const testClusterEntry = allDefs.find(([, d]) => d?.subCategory === 'crafted' && isDefenseInSeason(d, new Date()))
                || allDefs.find(([, d]) => d?.subCategory === 'defense');
            assert.ok(testClusterEntry, 'Expected at least one active crafted or standard defense');
            const [testClusterKey, testClusterDef] = testClusterEntry;
            damageCalcState.zapQuake.selectedCluster = [{ defenseKey: testClusterKey, level: testClusterDef.maxLevel || 1, superchargeTier: 0 }];

            persistState();

            const persistedJson = JSON.parse(mockStorage.get('clashCalc_damageCalcState'));
            assert.equal(persistedJson.leagueId, undefined);
            assert.equal(persistedJson.activeTab, undefined);
            assert.equal(persistedJson.simulator, undefined);
            assert.equal(persistedJson.modalActiveTab, undefined);
            assert.equal(persistedJson.defenseLevelOverrides, undefined);
            assert.equal(persistedJson.defenseSuperchargeOverrides, undefined);
            assert.equal(persistedJson.zapQuake.combosExpanded, undefined);
            assert.equal(persistedJson.zapQuake.isRemainingExpanded, undefined);
            assert.equal(persistedJson.zapQuake.selectedComboIndex, undefined);
            assert.equal(persistedJson.zapQuake.selectedClusterComboIndex, undefined);
            assert.equal(persistedJson.zapQuake.mobileDockExpanded, undefined);
            assert.equal(persistedJson.zapQuake.searchQuery, undefined);
            assert.equal(persistedJson.zapQuake.buildingFilter, undefined);
            assert.equal(persistedJson.zapQuake.viewMode, 'detailed');
            assert.equal(persistedJson.zapQuake.selectedCluster.length, 1);

            // Mutate in-memory
            damageCalcState.leagueId = 'legend1';
            damageCalcState.globalSuperchargeTier = 2;
            damageCalcState.zapQuake.viewMode = 'compact';
            damageCalcState.zapQuake.selectedCluster = [];

            // Reload
            loadPersistedState();
            assert.equal(damageCalcState.leagueId, 'esports');
            assert.equal(damageCalcState.modifier, 'esports');
            assert.equal(damageCalcState.globalSuperchargeTier, 1);
            assert.equal(damageCalcState.zapQuake.viewMode, 'detailed');
            assert.equal(damageCalcState.zapQuake.selectedCluster.length, 1);

            // Verify transient UI defaults in-memory
            assert.equal(damageCalcState.zapQuake.combosExpanded, false);
            assert.equal(damageCalcState.zapQuake.isRemainingExpanded, false);
            assert.equal(damageCalcState.zapQuake.selectedComboIndex, 0);
            assert.equal(damageCalcState.zapQuake.selectedClusterComboIndex, 0);
            assert.equal(damageCalcState.zapQuake.searchQuery, '');
            assert.equal(damageCalcState.zapQuake.buildingFilter, 'all');
            assert.equal(damageCalcState.zapQuake.mobileDockExpanded, false);
        } finally {
            st.mock.timers.reset();
        }
    });

    await t.test('Preserves true playerTownHall < 9 without clamping to 9, while getShownTownHall returns 9', () => {
        resetDamageCalcState();
        const lowThData = {
            tag: '#LOWTH7',
            townHallLevel: 7
        };

        syncPlayerVillageData(lowThData);
        assert.equal(damageCalcState.activeTag, 'LOWTH7');
        assert.equal(damageCalcState.playerTownHall, 7);
        assert.equal(getShownTownHall(damageCalcState), 9);

        // Test persistence round-trip for low TH
        persistState();
        damageCalcState.playerTownHall = 18;
        loadPersistedState();
        assert.equal(damageCalcState.playerTownHall, 7);
        assert.equal(getShownTownHall(damageCalcState), 9);
    });

    await t.test('Automatically selects battle modifier based on player leagueTier or league', () => {
        resetDamageCalcState();
        assert.equal(damageCalcState.leagueId, 'standard');

        // Legend League (ID 105000036 or name Legend League / Legend I) -> legend1
        syncPlayerVillageData({
            leagueTier: { id: 105000036, name: 'Legend League' }
        });
        assert.equal(damageCalcState.leagueId, 'legend1');

        // Legend League II (ID 105000035 or name Legend League II) -> legend2
        syncPlayerVillageData({
            leagueTier: { id: 105000035, name: 'Legend League II' }
        });
        assert.equal(damageCalcState.leagueId, 'legend2');

        // Legend League III (ID 105000034 or name Legend League III) -> legend3
        syncPlayerVillageData({
            leagueTier: { id: 105000034, name: 'Legend League III' }
        });
        assert.equal(damageCalcState.leagueId, 'legend3');

        // Non-legend league (e.g. Titan League I) -> standard
        syncPlayerVillageData({
            leagueTier: { id: 105000033, name: 'Titan League I' }
        });
        assert.equal(damageCalcState.leagueId, 'standard');

        // Fallback playerData.league object format
        syncPlayerVillageData({
            league: { id: 105000036, name: 'Legend League' }
        });
        assert.equal(damageCalcState.leagueId, 'legend1');

        // Fallback nested playerProfile.leagueTier object format
        syncPlayerVillageData({
            playerProfile: { leagueTier: { id: 105000035, name: 'Legend League II' } }
        });
        assert.equal(damageCalcState.leagueId, 'legend2');
        assert.equal(damageCalcState.modifier, 'legend2');
    });

    await t.test('Respects explicit user modifier override during syncPlayerVillageData', () => {
        resetDamageCalcState();
        assert.equal(damageCalcState.modifier, 'standard');
        assert.equal(damageCalcState.isModifierExplicit, false);

        // User explicitly switches to esports
        damageCalcState.modifier = 'esports';
        damageCalcState.isModifierExplicit = true;

        // Player village data arrives with Legend 1 league
        syncPlayerVillageData({
            leagueTier: { id: 105000036, name: 'Legend League' }
        });

        // Explicit choice must NOT be clobbered
        assert.equal(damageCalcState.modifier, 'esports');
        assert.equal(damageCalcState.leagueId, 'esports');
    });

    await t.test('leagueId acts as a two-way alias for modifier', () => {
        resetDamageCalcState();
        damageCalcState.modifier = 'legend3';
        assert.equal(damageCalcState.leagueId, 'legend3');

        damageCalcState.leagueId = 'legend1';
        assert.equal(damageCalcState.modifier, 'legend1');
    });

    await t.test('Profile switching with same Town Hall preserves defense overrides and cluster planner', () => {
        resetDamageCalcState();
        assert.equal(damageCalcState.playerTownHall, MAX_TOWN_HALL);

        // Set user overrides on player A
        damageCalcState.defenseLevelOverrides = { air_defense: 15 };
        damageCalcState.defenseSuperchargeOverrides = { inferno_tower: 1 };
        damageCalcState.zapQuake.selectedCluster = [{ defenseKey: 'air_defense', level: 15, superchargeTier: 0 }];

        // Switch to player B (same TH19 max TH)
        syncPlayerVillageData({
            tag: '#PLAYER_B',
            townHallLevel: MAX_TOWN_HALL,
            heroEquipment: [{ name: 'Giant Arrow', level: 18 }]
        }, { resetUI: false });

        assert.equal(damageCalcState.activeTag, 'PLAYER_B');
        assert.equal(damageCalcState.playerTownHall, MAX_TOWN_HALL);
        assert.equal(damageCalcState.defenseLevelOverrides.air_defense, 15);
        assert.equal(damageCalcState.defenseSuperchargeOverrides.inferno_tower, 1);
        assert.equal(damageCalcState.zapQuake.selectedCluster.length, 1);
    });

    await t.test('Profile switching with different Town Hall resets defense overrides, clusters, and global supercharge', () => {
        resetDamageCalcState();
        assert.equal(damageCalcState.playerTownHall, MAX_TOWN_HALL);

        damageCalcState.defenseLevelOverrides = { air_defense: 15 };
        damageCalcState.defenseSuperchargeOverrides = { air_defense: 1 };
        damageCalcState.zapQuake.selectedCluster = [{ defenseKey: 'air_defense', level: 15, superchargeTier: 1 }];

        // Switch to player C (TH17, different Town Hall)
        syncPlayerVillageData({
            tag: '#PLAYER_C',
            townHallLevel: 17,
            heroEquipment: [{ name: 'Giant Arrow', level: 15 }]
        }); // resetUI defaults to (prevTh !== targetTh) === true

        assert.equal(damageCalcState.activeTag, 'PLAYER_C');
        assert.equal(damageCalcState.playerTownHall, 17);
        assert.deepEqual(damageCalcState.defenseLevelOverrides, {});
        assert.deepEqual(damageCalcState.defenseSuperchargeOverrides, {});
        assert.deepEqual(damageCalcState.zapQuake.selectedCluster, []);
        assert.equal(damageCalcState.globalSuperchargeTier, 0);
    });

    await t.test('First player onboarding only inhibits unowned equipment and preserves guest preferences', () => {
        const epicMax = getEquipmentMaxLevel('epic');
        const commonMax = getEquipmentMaxLevel('common');
        resetDamageCalcState();

        // Guest mode baseline: all equipment enabled and maxed
        assert.equal(damageCalcState.offense.equipment.spiky_ball, epicMax);
        assert.equal(damageCalcState.offense.equipment.giant_arrow, commonMax);
        assert.equal(damageCalcState.offense.enabledSources.giant_arrow, true);
        assert.equal(damageCalcState.offense.enabledSources.fireball, true);

        // User customizes guest state: disables Giant Arrow, sets a defense level override
        damageCalcState.offense.enabledSources.giant_arrow = false;
        damageCalcState.defenseLevelOverrides.air_defense = 12;

        // First player added who owns Giant Arrow (lvl 15) and Fireball (lvl 20), but not Spiky Ball
        syncPlayerVillageData({
            tag: '#FIRST_PLAYER',
            townHallLevel: 18,
            heroEquipment: [
                { name: 'Giant Arrow', level: 15 },
                { name: 'Fireball', level: 20 }
            ]
        }, { resetUI: false, isFirstPlayer: true });

        // Unowned equipment is inhibited (disabled and level 1)
        assert.equal(damageCalcState.offense.enabledSources.spiky_ball, false);
        assert.equal(damageCalcState.offense.equipment.spiky_ball, 1);

        // Owned equipment levels come from API
        assert.equal(damageCalcState.offense.equipment.giant_arrow, 15);
        assert.equal(damageCalcState.offense.equipment.fireball, 20);

        // Owned equipment toggles are only inhibited: user's guest toggle is preserved
        assert.equal(damageCalcState.offense.enabledSources.giant_arrow, false);
        assert.equal(damageCalcState.offense.enabledSources.fireball, true);

        // Building overrides preserved because Town Hall did not change
        assert.equal(damageCalcState.defenseLevelOverrides.air_defense, 12);

        // Guest reset restores max levels and enables all equipment
        resetDamageCalcState();
        assert.equal(damageCalcState.offense.equipment.spiky_ball, epicMax);
        assert.equal(damageCalcState.offense.equipment.giant_arrow, commonMax);
        assert.equal(damageCalcState.offense.equipment.fireball, epicMax);
        assert.equal(damageCalcState.offense.equipment.seeking_shield, commonMax);
        assert.equal(damageCalcState.offense.enabledSources.spiky_ball, true);
        assert.equal(damageCalcState.offense.enabledSources.giant_arrow, true);
        assert.equal(damageCalcState.offense.enabledSources.fireball, true);
        assert.equal(damageCalcState.offense.enabledSources.seeking_shield, true);
    });

    await t.test('Town Hall switching and presets clamp cluster targets to active Town Hall maximums', () => {
        resetDamageCalcState();
        damageCalcState.playerTownHall = 18;
        const th18 = getMaxDefenseLevelForTownHall('town_hall', 18).level;
        const cc18 = getMaxDefenseLevelForTownHall('clan_castle', 18).level;
        const mono18 = getMaxDefenseLevelForTownHall('monolith', 18).level;
        damageCalcState.zapQuake.selectedCluster = [
            {
                defenseKey: 'town_hall',
                level: th18,
                superchargeTier: getDefaultSuperchargeTier('town_hall', th18, 18)
            },
            {
                defenseKey: 'clan_castle',
                level: cc18,
                superchargeTier: getDefaultSuperchargeTier('clan_castle', cc18, 18)
            },
            {
                defenseKey: 'monolith',
                level: mono18,
                superchargeTier: getDefaultSuperchargeTier('monolith', mono18, 18)
            }
        ];

        // Switch to TH16
        setPlayerTownHall(16);
        const th16 = getMaxDefenseLevelForTownHall('town_hall', 16).level;
        assert.equal(damageCalcState.zapQuake.selectedCluster.length, 3);
        assert.equal(damageCalcState.zapQuake.selectedCluster[0].level, th16);
        assert.equal(damageCalcState.zapQuake.selectedCluster[0].superchargeTier, getDefaultSuperchargeTier('town_hall', th16, 16));
        assert.equal(damageCalcState.zapQuake.selectedCluster[1].level, getMaxDefenseLevelForTownHall('clan_castle', 16).level);
        assert.equal(damageCalcState.zapQuake.selectedCluster[2].level, getMaxDefenseLevelForTownHall('monolith', 16).level);

        // Apply Town Hall 15 preset
        applyTownHallPreset(15);
        const th15 = getMaxDefenseLevelForTownHall('town_hall', 15).level;
        const cc15 = getMaxDefenseLevelForTownHall('clan_castle', 15).level;
        const mono15 = getMaxDefenseLevelForTownHall('monolith', 15).level;
        assert.equal(damageCalcState.zapQuake.selectedCluster[0].level, th15);
        assert.equal(damageCalcState.zapQuake.selectedCluster[1].level, cc15);
        assert.equal(damageCalcState.zapQuake.selectedCluster[2].level, mono15);

        // Reset overrides resets back to active Town Hall max and leaves override maps empty
        resetDefenseOverrides();
        assert.deepEqual(damageCalcState.defenseLevelOverrides, {});
        assert.deepEqual(damageCalcState.defenseSuperchargeOverrides, {});
        assert.equal(damageCalcState.zapQuake.selectedCluster[0].level, th15);
        assert.equal(damageCalcState.zapQuake.selectedCluster[1].level, cc15);
        assert.equal(damageCalcState.zapQuake.selectedCluster[2].level, mono15);
    });

    await t.test('Town Hall switching and persistence prune Cluster-Planner-sunset defenses cleanly', () => {
        resetDamageCalcState();
        damageCalcState.playerTownHall = 16;
        damageCalcState.zapQuake.selectedCluster = [
            { defenseKey: 'inferno_tower', level: 10, superchargeTier: 0 },
            { defenseKey: 'cannon', level: 21, superchargeTier: 0 },
            { defenseKey: 'eagle_artillery', level: 7, superchargeTier: 0 },
            { defenseKey: 'monolith', level: 3, superchargeTier: 0 }
        ];
        damageCalcState.zapQuake.adjacentPairs = ['0-1', '0-3'];
        damageCalcState.zapQuake.clusterEquipmentSharing = { fireball: [0, 3], spiky_ball: [1] };

        // Switching within TH16 preserves Eagle Artillery and Cannon
        setPlayerTownHall(16);
        assert.deepEqual(
            damageCalcState.zapQuake.selectedCluster.map(t => t.defenseKey),
            ['inferno_tower', 'cannon', 'eagle_artillery', 'monolith']
        );

        // Switching to TH17 prunes both Cannon (maxTH 17) and Eagle Artillery (maxTH 16) and remaps indices
        setPlayerTownHall(17);
        assert.deepEqual(
            damageCalcState.zapQuake.selectedCluster.map(t => t.defenseKey),
            ['inferno_tower', 'monolith']
        );
        assert.deepEqual(damageCalcState.zapQuake.adjacentPairs, ['0-1']);
        assert.deepEqual(damageCalcState.zapQuake.clusterEquipmentSharing, {});

        // At TH18 Scattershot and Archer Tower remain; applyTownHallPreset(19) prunes both
        setPlayerTownHall(18);
        damageCalcState.zapQuake.selectedCluster = [
            { defenseKey: 'inferno_tower', level: 12, superchargeTier: 0 },
            { defenseKey: 'scattershot', level: 7, superchargeTier: 0 },
            { defenseKey: 'archer_tower', level: 21, superchargeTier: 0 },
            { defenseKey: 'monolith', level: 5, superchargeTier: 0 }
        ];
        applyTownHallPreset(19);
        assert.deepEqual(
            damageCalcState.zapQuake.selectedCluster.map(t => t.defenseKey),
            ['inferno_tower', 'monolith']
        );

        // Persisted cluster retains Eagle Artillery at TH16, prunes Scattershot at TH19
        mockStorage.set('clashCalc_damageCalcState', JSON.stringify({
            playerTownHall: 16,
            zapQuake: {
                selectedCluster: [
                    { defenseKey: 'eagle_artillery', level: 7, superchargeTier: 0 },
                    { defenseKey: 'monolith', level: 3, superchargeTier: 0 }
                ]
            }
        }));
        loadPersistedState();
        assert.deepEqual(
            damageCalcState.zapQuake.selectedCluster.map(t => t.defenseKey),
            ['eagle_artillery', 'monolith']
        );

        mockStorage.set('clashCalc_damageCalcState', JSON.stringify({
            playerTownHall: 19,
            zapQuake: {
                selectedCluster: [
                    { defenseKey: 'scattershot', level: 7, superchargeTier: 0 },
                    { defenseKey: 'firecracker_tower', level: 1, superchargeTier: 0 }
                ]
            }
        }));
        loadPersistedState();
        assert.deepEqual(
            damageCalcState.zapQuake.selectedCluster.map(t => t.defenseKey),
            ['firecracker_tower']
        );
    });

    await t.test('setGlobalSuperchargeTier clamps dynamically to Town Hall supercharge cap', () => {
        resetDamageCalcState();
        setPlayerTownHall(17);
        setGlobalSuperchargeTier(2);
        assert.equal(damageCalcState.globalSuperchargeTier, 0);

        setPlayerTownHall(MAX_TOWN_HALL);
        const maxTier = getMaxSuperchargeTierForTownHall(MAX_TOWN_HALL);
        setGlobalSuperchargeTier(maxTier + 5);
        assert.equal(damageCalcState.globalSuperchargeTier, maxTier);
    });
});
