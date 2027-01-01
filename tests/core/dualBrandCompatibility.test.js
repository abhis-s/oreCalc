import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Mock localStorage if in Node.js test environment
const store = new Map();
if (typeof globalThis.localStorage === 'undefined') {
    globalThis.localStorage = {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, val) => store.set(key, String(val)),
        removeItem: (key) => store.delete(key),
        clear: () => store.clear(),
        key: (index) => Array.from(store.keys())[index] ?? null,
        get length() { return store.size; }
    };
}

import {
    APP_SETTINGS_KEY,
    CANONICAL_APP_SETTINGS_KEY,
    PLAYER_TAGS_KEY,
    CANONICAL_PLAYER_TAGS_KEY,
    getStorageItem,
    getActiveUserId
} from '../../js/core/storageKeys.js';
import { consolidateLocalStorageKeys, sweepObsoleteStorageKeys } from '../../js/core/storageMigrations.js';
import { loadState, saveState } from '../../js/core/localStorageManager.js';
import { loadPlayerData, updateAllPlayersData } from '../../js/core/playerStorage.js';
import { safeJsonParse } from '../../js/utils/jsonUtils.js';

import { state } from '../../js/core/state.js';
import { cleanupOrphanedPlayerPartitions } from '../../js/core/stateCleanup.js';

describe('Canonical Storage & Legacy Migration Compatibility Suite', () => {
    beforeEach(() => {
        store.clear();
        state.allPlayersData = {};
        state.savedPlayerTags = [];
    });

    test('getStorageItem prioritizes canonical key and falls back to legacy namespace', () => {
        assert.equal(getStorageItem('canonical_test', 'legacy_test'), null);

        localStorage.setItem('legacy_test', 'legacy_value');
        assert.equal(getStorageItem('canonical_test', 'legacy_test'), 'legacy_value');

        localStorage.setItem('canonical_test', 'canonical_value');
        assert.equal(getStorageItem('canonical_test', 'legacy_test'), 'canonical_value');

        localStorage.removeItem('canonical_test');
        assert.equal(getStorageItem('canonical_test', 'legacy_test'), 'legacy_value');

        localStorage.removeItem('legacy_test');
        assert.equal(getStorageItem('canonical_test'), null);
    });

    test('loadState prioritizes canonical appSettings and falls back to legacy namespace', () => {
        localStorage.setItem(PLAYER_TAGS_KEY, JSON.stringify(['DEFAULT0']));
        const legacySettings = { theme: 'light', accentColor: 'orange', appVersion: '2.2.0' };
        localStorage.setItem(APP_SETTINGS_KEY, JSON.stringify(legacySettings));

        let loaded = loadState();
        assert.ok(loaded);
        assert.equal(loaded.uiSettings.theme, 'light');
        assert.equal(loaded.uiSettings.accentColor, 'orange');

        // Re-seed both: canonical settings take priority when present
        localStorage.setItem(PLAYER_TAGS_KEY, JSON.stringify(['DEFAULT0']));
        localStorage.setItem(APP_SETTINGS_KEY, JSON.stringify(legacySettings));
        const canonicalSettings = { theme: 'dark', accentColor: 'emerald', appVersion: '2.2.0' };
        localStorage.setItem(CANONICAL_APP_SETTINGS_KEY, JSON.stringify(canonicalSettings));

        loaded = loadState();
        assert.ok(loaded);
        assert.equal(loaded.uiSettings.theme, 'dark');
        assert.equal(loaded.uiSettings.accentColor, 'emerald');
        // Legacy key consolidated into canonical
        assert.equal(localStorage.getItem(APP_SETTINGS_KEY), null);
    });

    test('loadPlayerData resolves player data across canonical and legacy namespaces', () => {
        const testTag = '8PJYGUJC';
        const mockPlayerState = {
            tag: '#8PJYGUJC',
            heroes: {},
            storedOres: { shiny: 5000, glowy: 600, starry: 80 },
            income: {},
            planner: {}
        };

        // Case A: Stored under legacy prefix only
        localStorage.setItem(`oreCalc_player_${testTag}`, JSON.stringify(mockPlayerState));
        let player = loadPlayerData(testTag);
        assert.ok(player);
        assert.equal(player.storedOres.shiny, 5000);

        // Clear in-memory cache to verify disk resolution
        delete state.allPlayersData[testTag];

        // Case B: Canonical clashCalc_player_ takes priority even when oreCalc_player_ exists
        const updatedPlayerState = {
            ...mockPlayerState,
            storedOres: { shiny: 9999, glowy: 1200, starry: 150 }
        };
        localStorage.setItem(`clashCalc_player_${testTag}`, JSON.stringify(updatedPlayerState));
        player = loadPlayerData(testTag);
        assert.ok(player);
        assert.equal(player.storedOres.shiny, 9999);

        // Case C: When canonical key is removed, falls back to legacy prefix
        delete state.allPlayersData[testTag];
        localStorage.removeItem(`clashCalc_player_${testTag}`);
        player = loadPlayerData(testTag);
        assert.ok(player);
        assert.equal(player.storedOres.shiny, 5000);
    });

    test('cleanupOrphanedPlayerPartitions preserves active partitions across both namespaces', () => {
        localStorage.setItem(CANONICAL_PLAYER_TAGS_KEY, JSON.stringify(['USER1', 'USER2']));

        localStorage.setItem('clashCalc_player_USER1', JSON.stringify({ heroJourney: {} }));
        localStorage.setItem('oreCalc_player_USER2', JSON.stringify({ heroJourney: {} }));

        localStorage.setItem('clashCalc_player_ORPHAN1', JSON.stringify({ heroJourney: {} }));
        localStorage.setItem('oreCalc_player_ORPHAN2', JSON.stringify({ heroJourney: {} }));

        const deleted = cleanupOrphanedPlayerPartitions();

        assert.ok(deleted.includes('clashCalc_player_ORPHAN1'));
        assert.ok(deleted.includes('oreCalc_player_ORPHAN2'));
        assert.equal(localStorage.getItem('clashCalc_player_USER1') !== null, true);
        assert.equal(localStorage.getItem('oreCalc_player_USER2') !== null, true);
        assert.equal(localStorage.getItem('clashCalc_player_ORPHAN1'), null);
        assert.equal(localStorage.getItem('oreCalc_player_ORPHAN2'), null);
    });

    test('consolidateLocalStorageKeys merges legacy settings, tags, and user ID into canonical namespace, and purges deprecated recent searches', () => {
        localStorage.setItem(APP_SETTINGS_KEY, JSON.stringify({
            theme: 'dark',
            accentColor: 'orange',
            language: 'de',
            uiTimestamps: { tour: 100 }
        }));
        localStorage.setItem(CANONICAL_APP_SETTINGS_KEY, JSON.stringify({
            theme: 'light',
            uiTimestamps: { welcome: 200 }
        }));

        localStorage.setItem(PLAYER_TAGS_KEY, JSON.stringify(['TAG1', 'TAG2']));
        localStorage.setItem(CANONICAL_PLAYER_TAGS_KEY, JSON.stringify(['TAG2', 'TAG3']));

        localStorage.setItem('oreCalc_userId', 'user-legacy-123');
        localStorage.setItem('clashCalc_recentSearches', JSON.stringify([
            { cleanTag: 'TAG1', tag: '#TAG1', name: 'Chief 1', timestamp: 100 }
        ]));
        localStorage.setItem('oreCalc_recentSearches', JSON.stringify([
            { cleanTag: 'TAG2', tag: '#TAG2', name: 'Chief 2', timestamp: 200 }
        ]));

        const summary = consolidateLocalStorageKeys();

        assert.ok(summary.migrated.includes(CANONICAL_APP_SETTINGS_KEY));
        assert.ok(summary.deleted.includes(APP_SETTINGS_KEY));
        assert.equal(localStorage.getItem(APP_SETTINGS_KEY), null);

        const mergedSettings = safeJsonParse(localStorage.getItem(CANONICAL_APP_SETTINGS_KEY), null);
        assert.equal(mergedSettings.theme, 'light');
        assert.equal(mergedSettings.accentColor, 'orange');
        assert.equal(mergedSettings.language, 'de');
        assert.equal(mergedSettings.uiTimestamps.tour, 100);
        assert.equal(mergedSettings.uiTimestamps.welcome, undefined);

        const mergedTags = safeJsonParse(localStorage.getItem(CANONICAL_PLAYER_TAGS_KEY), null);
        assert.deepEqual(mergedTags, ['TAG2', 'TAG3', 'TAG1']);
        assert.equal(localStorage.getItem(PLAYER_TAGS_KEY), null);

        assert.equal(localStorage.getItem('clashCalc_userId'), 'user-legacy-123');
        assert.equal(localStorage.getItem('oreCalc_userId'), null);

        assert.ok(summary.deleted.includes('clashCalc_recentSearches'));
        assert.ok(summary.deleted.includes('oreCalc_recentSearches'));
        assert.equal(localStorage.getItem('clashCalc_recentSearches'), null);
        assert.equal(localStorage.getItem('oreCalc_recentSearches'), null);
    });

    test('consolidateLocalStorageKeys migrates player partitions, merges missing fields, and normalizes hash keys', () => {
        // Player A: only in legacy namespace
        localStorage.setItem('oreCalc_player_PLYA', JSON.stringify({
            heroes: { BK: { level: 20 } },
            playerProfile: { name: 'Player A', townHallLevel: 14 }
        }));

        // Player B: in both, but legacy has playerProfile while canonical only has heroJourney
        localStorage.setItem('oreCalc_player_PLYB', JSON.stringify({
            heroes: { AQ: { level: 30 } },
            playerProfile: { name: 'Player B', townHallLevel: 15 }
        }));
        localStorage.setItem('clashCalc_player_PLYB', JSON.stringify({
            heroes: { AQ: { level: 35 } },
            heroJourney: { acceleratedRewards: true }
        }));

        // Player C: un-normalized hash key
        localStorage.setItem('clashCalc_player_#PLYD', JSON.stringify({
            playerProfile: { name: 'Player C', townHallLevel: 16 }
        }));

        consolidateLocalStorageKeys();

        // Player A migrated to canonical and legacy removed
        assert.equal(localStorage.getItem('oreCalc_player_PLYA'), null);
        const playerA = safeJsonParse(localStorage.getItem('clashCalc_player_PLYA'), null);
        assert.equal(playerA.playerProfile.name, 'Player A');

        // Player B merged: canonical heroes level preserved, playerProfile merged in
        assert.equal(localStorage.getItem('oreCalc_player_PLYB'), null);
        const playerB = safeJsonParse(localStorage.getItem('clashCalc_player_PLYB'), null);
        assert.equal(playerB.heroes.AQ.level, 35);
        assert.equal(playerB.playerProfile.name, 'Player B');
        assert.equal(playerB.heroJourney.acceleratedRewards, true);

        // Player C normalized from #PLYD to PLYD
        assert.equal(localStorage.getItem('clashCalc_player_#PLYD'), null);
        const playerC = safeJsonParse(localStorage.getItem('clashCalc_player_PLYD'), null);
        assert.equal(playerC.playerProfile.name, 'Player C');
    });

    test('consolidateLocalStorageKeys absorbs obsolete welcomeModalDismissed and orecalc_lang flags', () => {
        localStorage.setItem('welcomeModalDismissed', 'true');
        localStorage.setItem('orecalc_lang', 'tr');
        localStorage.setItem(CANONICAL_APP_SETTINGS_KEY, JSON.stringify({
            theme: 'dark',
            language: 'auto'
        }));

        consolidateLocalStorageKeys();

        assert.equal(localStorage.getItem('welcomeModalDismissed'), null);
        assert.equal(localStorage.getItem('orecalc_lang'), null);

        const settings = safeJsonParse(localStorage.getItem(CANONICAL_APP_SETTINGS_KEY), null);
        assert.equal(settings.language, 'tr');
        assert.equal(settings.uiTimestamps?.welcome, undefined);
    });

    test('consolidateLocalStorageKeys migrates legacy oreCalc_ keys unconditionally regardless of host context', () => {
        localStorage.setItem(APP_SETTINGS_KEY, JSON.stringify({ theme: 'dark' }));
        localStorage.setItem(PLAYER_TAGS_KEY, JSON.stringify(['TAG1']));
        localStorage.setItem('oreCalc_player_TAG1', JSON.stringify({ playerProfile: { name: 'Chief' } }));
        localStorage.setItem('oreCalc_userId', 'user-legacy');

        consolidateLocalStorageKeys();

        assert.equal(localStorage.getItem(APP_SETTINGS_KEY), null);
        assert.equal(localStorage.getItem(PLAYER_TAGS_KEY), null);
        assert.equal(localStorage.getItem('oreCalc_player_TAG1'), null);
        assert.equal(localStorage.getItem('oreCalc_userId'), null);

        assert.equal(safeJsonParse(localStorage.getItem(CANONICAL_APP_SETTINGS_KEY), null).theme, 'dark');
        assert.deepEqual(safeJsonParse(localStorage.getItem(CANONICAL_PLAYER_TAGS_KEY), null), ['TAG1']);
        assert.equal(safeJsonParse(localStorage.getItem('clashCalc_player_TAG1'), null).playerProfile.name, 'Chief');
        assert.equal(localStorage.getItem('clashCalc_userId'), 'user-legacy');
    });

    test('cleanupOrphanedPlayerPartitions purges redundant duplicate legacy partitions when canonical partition exists', () => {
        localStorage.setItem(CANONICAL_PLAYER_TAGS_KEY, JSON.stringify(['USER1', 'USER2']));

        // USER1 has partitions under BOTH canonical and legacy namespaces
        localStorage.setItem('clashCalc_player_USER1', JSON.stringify({ heroJourney: {} }));
        localStorage.setItem('oreCalc_player_USER1', JSON.stringify({ heroJourney: {} }));

        // USER2 has partition only under legacy namespace
        localStorage.setItem('oreCalc_player_USER2', JSON.stringify({ heroJourney: {} }));

        const deleted = cleanupOrphanedPlayerPartitions();

        assert.ok(deleted.includes('oreCalc_player_USER1'));
        assert.equal(localStorage.getItem('clashCalc_player_USER1') !== null, true);
        assert.equal(localStorage.getItem('oreCalc_player_USER1'), null);
        assert.equal(localStorage.getItem('oreCalc_player_USER2') !== null, true);
    });

    test('consolidateLocalStorageKeys purges browser orphans (orecalc_ui_settings and preferred_language)', () => {
        localStorage.setItem('orecalc_ui_settings', JSON.stringify({ language: 'en' }));
        localStorage.setItem('preferred_language', 'en');

        const summary = consolidateLocalStorageKeys();

        assert.equal(localStorage.getItem('orecalc_ui_settings'), null);
        assert.equal(localStorage.getItem('preferred_language'), null);
        assert.ok(summary.deleted.includes('orecalc_ui_settings'));
        assert.ok(summary.deleted.includes('preferred_language'));
    });

    test('consolidateLocalStorageKeys purges stray dev key oreCalc_damageCalcState without migration', () => {
        localStorage.setItem('oreCalc_damageCalcState', JSON.stringify({ activeTab: 'zapquake' }));

        const summary = consolidateLocalStorageKeys();

        assert.equal(localStorage.getItem('oreCalc_damageCalcState'), null);
        assert.ok(summary.deleted.includes('oreCalc_damageCalcState'));
    });

    test('getActiveUserId resolves canonical key, falls back to legacy, and generates when requested', () => {
        assert.equal(getActiveUserId(), '');

        localStorage.setItem('clashCalc_userId', 'canonical-user-123');
        assert.equal(getActiveUserId(), 'canonical-user-123');

        localStorage.removeItem('clashCalc_userId');
        localStorage.setItem('oreCalc_userId', 'legacy-user-456');
        assert.equal(getActiveUserId(), 'legacy-user-456');

        localStorage.removeItem('oreCalc_userId');
        const generated = getActiveUserId(true);
        assert.ok(generated.length > 0);
        assert.equal(localStorage.getItem('clashCalc_userId'), generated);
    });

    test('appSettings.persistAppSettings purges legacy settings key and does not duplicate it', async () => {
        const { persistAppSettings: persistDamageSettings } = await import('../../js/components/common/appSettingsManager.js');

        // Pre-populate legacy settings
        localStorage.setItem(APP_SETTINGS_KEY, JSON.stringify({ theme: 'dark', language: 'en' }));

        persistDamageSettings({ theme: 'light', accentColor: 'gold' });

        assert.equal(localStorage.getItem(APP_SETTINGS_KEY), null);
        assert.ok(localStorage.getItem(CANONICAL_APP_SETTINGS_KEY) !== null);

        const canonical = safeJsonParse(localStorage.getItem(CANONICAL_APP_SETTINGS_KEY), null);
        assert.equal(canonical.theme, 'light');
        assert.equal(canonical.accentColor, 'gold');
    });

    test('sweepObsoleteStorageKeys preserves allowlisted static keys and valid player partitions', () => {
        localStorage.setItem('clashCalc_authToken', 'jwt_test_token');
        localStorage.setItem('clashCalc_username', 'clash_commander');
        localStorage.setItem('clashCalc_stateResetEpoch', '1710000000000');
        localStorage.setItem('clashCalc_appSettings', JSON.stringify({ theme: 'dark' }));
        localStorage.setItem('clashCalc_playerTags', JSON.stringify(['TAG1', 'TAG2']));
        localStorage.setItem('clashCalc_userId', 'usr_uuid_123');

        localStorage.setItem('clashCalc_player_TAG1', JSON.stringify({ heroes: {} }));
        localStorage.setItem('oreCalc_player_TAG1', JSON.stringify({ heroes: {} }));
        localStorage.setItem('clashCalc_player_TAG2', JSON.stringify({ heroes: {} }));

        const deleted = sweepObsoleteStorageKeys(['TAG1', 'TAG2']);

        assert.deepEqual(deleted, []);
        assert.equal(localStorage.getItem('clashCalc_authToken'), 'jwt_test_token');
        assert.equal(localStorage.getItem('clashCalc_username'), 'clash_commander');
        assert.equal(localStorage.getItem('clashCalc_stateResetEpoch'), '1710000000000');
        assert.ok(localStorage.getItem('clashCalc_appSettings') !== null);
        assert.ok(localStorage.getItem('clashCalc_playerTags') !== null);
        assert.equal(localStorage.getItem('clashCalc_userId'), 'usr_uuid_123');
        assert.ok(localStorage.getItem('clashCalc_player_TAG1') !== null);
        assert.ok(localStorage.getItem('oreCalc_player_TAG1') !== null);
        assert.ok(localStorage.getItem('clashCalc_player_TAG2') !== null);
    });

    test('sweepObsoleteStorageKeys surgically deletes un-allowlisted keys and orphaned player partitions', () => {
        localStorage.setItem('oreCalculatorState', '{"old": true}');
        localStorage.setItem('oreCalc_damageCalcState', '{"stray": true}');
        localStorage.setItem('orecalc_ui_settings', '{"lang": "en"}');
        localStorage.setItem('preferred_language', 'en');
        localStorage.setItem('welcomeModalDismissed', 'true');
        localStorage.setItem('clashCalc_player_OLDTAG', '{"orphaned": true}');
        localStorage.setItem('oreCalc_player_DEADTAG', '{"orphaned": true}');
        localStorage.setItem('clashcalc_state', '{"old": true}');
        localStorage.setItem('clashcalc_screen_wake_lock', 'true');
        localStorage.setItem('clashcalc_startup_route', '/ore-calculator/');
        localStorage.setItem('clashcalc_tactile_haptics', 'true');
        localStorage.setItem('oreCalc_migratedToClashCalc', 'true');
        localStorage.setItem('oreCalc_migratedUserId', 'migrated_uuid_999');
        localStorage.setItem('clashCalc_migratedToClashCalc', 'true');
        localStorage.setItem('clashCalc_migratedUserId', 'migrated_uuid_999');

        localStorage.setItem('clashCalc_player_ACTIVETAG', JSON.stringify({ heroes: {} }));

        const deleted = sweepObsoleteStorageKeys(['ACTIVETAG']);

        assert.ok(deleted.includes('oreCalculatorState'));
        assert.ok(deleted.includes('oreCalc_damageCalcState'));
        assert.ok(deleted.includes('orecalc_ui_settings'));
        assert.ok(deleted.includes('preferred_language'));
        assert.ok(deleted.includes('welcomeModalDismissed'));
        assert.ok(deleted.includes('clashCalc_player_OLDTAG'));
        assert.ok(deleted.includes('oreCalc_player_DEADTAG'));
        assert.ok(deleted.includes('clashcalc_state'));
        assert.ok(deleted.includes('clashcalc_screen_wake_lock'));
        assert.ok(deleted.includes('clashcalc_startup_route'));
        assert.ok(deleted.includes('clashcalc_tactile_haptics'));
        assert.ok(deleted.includes('oreCalc_migratedToClashCalc'));
        assert.ok(deleted.includes('oreCalc_migratedUserId'));
        assert.ok(deleted.includes('clashCalc_migratedToClashCalc'));
        assert.ok(deleted.includes('clashCalc_migratedUserId'));

        assert.equal(localStorage.getItem('oreCalculatorState'), null);
        assert.equal(localStorage.getItem('oreCalc_damageCalcState'), null);
        assert.equal(localStorage.getItem('orecalc_ui_settings'), null);
        assert.equal(localStorage.getItem('preferred_language'), null);
        assert.equal(localStorage.getItem('welcomeModalDismissed'), null);
        assert.equal(localStorage.getItem('clashCalc_player_OLDTAG'), null);
        assert.equal(localStorage.getItem('oreCalc_player_DEADTAG'), null);
        assert.equal(localStorage.getItem('clashcalc_state'), null);
        assert.equal(localStorage.getItem('clashcalc_screen_wake_lock'), null);
        assert.equal(localStorage.getItem('clashcalc_startup_route'), null);
        assert.equal(localStorage.getItem('clashcalc_tactile_haptics'), null);
        assert.equal(localStorage.getItem('oreCalc_migratedToClashCalc'), null);
        assert.equal(localStorage.getItem('oreCalc_migratedUserId'), null);
        assert.equal(localStorage.getItem('clashCalc_migratedToClashCalc'), null);
        assert.equal(localStorage.getItem('clashCalc_migratedUserId'), null);

        assert.ok(localStorage.getItem('clashCalc_player_ACTIVETAG') !== null);
    });

    test('sweepObsoleteStorageKeys safeguards player partitions when no valid tags are provided', () => {
        localStorage.setItem('clashCalc_player_TAG1', JSON.stringify({ heroes: {} }));
        localStorage.setItem('oreCalc_player_TAG2', JSON.stringify({ heroes: {} }));
        localStorage.setItem('oreCalculatorState', '{"ancient": true}');

        const deleted = sweepObsoleteStorageKeys([]);

        assert.ok(deleted.includes('oreCalculatorState'));
        assert.equal(localStorage.getItem('oreCalculatorState'), null);

        assert.ok(localStorage.getItem('clashCalc_player_TAG1') !== null);
        assert.ok(localStorage.getItem('oreCalc_player_TAG2') !== null);
    });

    test('saveState and updateAllPlayersData write to canonical prefix and purge inactive legacy partition', () => {
        const testTag = 'TAG99';
        const mockPlayerState = {
            tag: '#TAG99',
            heroes: {},
            storedOres: { shiny: 100, glowy: 20, starry: 5 },
            income: {},
            planner: {}
        };

        // Seed a stale legacy partition
        localStorage.setItem(`oreCalc_player_${testTag}`, JSON.stringify({ stale: true }));
        assert.ok(localStorage.getItem(`oreCalc_player_${testTag}`));

        state.savedPlayerTags = [testTag];
        state.allPlayersData[testTag] = mockPlayerState;

        // Perform saveState
        saveState(state, true);

        // Canonical prefix must be saved, legacy prefix must be purged
        assert.ok(localStorage.getItem(`clashCalc_player_${testTag}`));
        assert.equal(localStorage.getItem(`oreCalc_player_${testTag}`), null);

        // Test updateAllPlayersData
        localStorage.setItem(`oreCalc_player_${testTag}`, JSON.stringify({ stale: true }));
        updateAllPlayersData(testTag, { ...mockPlayerState, storedOres: { shiny: 200 } });
        assert.ok(localStorage.getItem(`clashCalc_player_${testTag}`));
        assert.equal(localStorage.getItem(`oreCalc_player_${testTag}`), null);
    });
});
