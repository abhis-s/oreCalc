import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
const mockStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => store.set(key, String(val)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
    key: (index) => Array.from(store.keys())[index] || null,
    get length() {
        return store.size;
    }
};

globalThis.localStorage = mockStorage;
globalThis.window = /** @type {any} */ ({
    location: { hostname: 'clashcalc.com', pathname: '/', search: '', hash: '', origin: 'https://clashcalc.com' },
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {}
});

import { DEVICE_LOCAL_UI_KEYS } from '../../js/core/constants.js';
import { getDefaultState, initializeState, state } from '../../js/core/state.js';
import {
    extractDeviceLocalUiSettings,
    mergeAppStatesLWW,
    stripDeviceLocalUiSettings
} from '../../js/core/stateSliceSync.js';
import {
    loadStoredAppSettings,
    persistStoredAppSettings,
    saveState,
    setResettingState
} from '../../js/core/localStorageManager.js';
import { buildSanitizedCloudStatePayload } from '../../js/services/cloudSaveService.js';
import { purgeLocalDataOnLogin } from '../../js/services/authClientService.js';
import {
    getStartupRoutePreference,
    getWakeLockPreference,
    setStartupRoutePreference,
    toggleWakeLock
} from '../../js/services/appManagementService.js';
import { getHapticsPreference, setHapticsPreference } from '../../js/services/hapticService.js';
import { isSupportedBackupFilename, parseBackupPayload } from '../../js/utils/jsonUtils.js';

describe('Device-Local Settings Isolation & Multi-Extension Backup Support', () => {
    beforeEach(() => {
        store.clear();
        setResettingState(false);
        initializeState(getDefaultState());
    });

    test('getDefaultState and initializeState exclude all device-local keys from state.uiSettings', () => {
        const defaults = getDefaultState();
        for (const key of DEVICE_LOCAL_UI_KEYS) {
            assert.equal(Object.hasOwn(defaults.uiSettings, key), false);
        }

        initializeState({
            savedPlayerTags: ['#8PJYGUJC'],
            allPlayersData: {},
            uiSettings: {
                theme: 'light',
                accentColor: 'emerald',
                screenWakeLock: true,
                hapticsEnabled: false,
                startupRoute: '/ore-calculator/#income',
                hideProfileStats: true,
                cardLayout: 'compact0'
            }
        });

        assert.equal(state.uiSettings.theme, 'light');
        assert.equal(state.uiSettings.accentColor, 'emerald');
        for (const key of DEVICE_LOCAL_UI_KEYS) {
            assert.equal(state.uiSettings[key], undefined);
        }
    });

    test('device-local preference writers persist to clashCalc_appSettings without mutating state.uiSettings', async () => {
        // Verify initial local read before writing through setter cache
        store.set('clashCalc_appSettings', JSON.stringify({
            hapticsEnabled: false,
            startupRoute: '/hero-journey/',
            screenWakeLock: true
        }));
        assert.equal(getHapticsPreference(), false);
        assert.equal(getStartupRoutePreference(), '/hero-journey/');
        assert.equal(getWakeLockPreference(), true);

        setHapticsPreference(true);
        assert.equal(setStartupRoutePreference('/damage-calculator/?tab=cluster-planner'), true);
        await toggleWakeLock(false);
        persistStoredAppSettings({ hideProfileStats: true, cardLayout: 'compact0' });

        assert.equal(getHapticsPreference(), true);
        assert.equal(getStartupRoutePreference(), '/damage-calculator/?tab=cluster-planner');
        assert.equal(getWakeLockPreference(), false);

        const stored = loadStoredAppSettings();
        assert.equal(stored.hapticsEnabled, true);
        assert.equal(stored.startupRoute, '/damage-calculator/?tab=cluster-planner');
        assert.equal(stored.screenWakeLock, false);
        assert.equal(stored.hideProfileStats, true);
        assert.equal(stored.cardLayout, 'compact0');

        for (const key of DEVICE_LOCAL_UI_KEYS) {
            assert.equal(state.uiSettings[key], undefined);
        }
    });

    test('saveState preserves device-local keys in clashCalc_appSettings without exporting them to cloud payload', () => {
        persistStoredAppSettings({
            screenWakeLock: true,
            hapticsEnabled: false,
            startupRoute: '/ore-calculator/#planner',
            hideProfileStats: true,
            cardLayout: 'compact0'
        });

        state.savedPlayerTags = ['8PJYGUJC'];
        state.allPlayersData = { '8PJYGUJC': { heroes: {}, storedOres: {}, income: {}, planner: {} } };
        state.uiSettings = { theme: 'light', cloudSync: true };

        saveState(state, true);

        const persisted = loadStoredAppSettings();
        assert.equal(persisted.theme, 'light');
        assert.equal(persisted.screenWakeLock, true);
        assert.equal(persisted.hapticsEnabled, false);
        assert.equal(persisted.startupRoute, '/ore-calculator/#planner');
        assert.equal(persisted.hideProfileStats, true);
        assert.equal(persisted.cardLayout, 'compact0');

        const cloudPayload = buildSanitizedCloudStatePayload(state);
        assert.equal(cloudPayload.uiSettings.theme, 'light');
        for (const key of DEVICE_LOCAL_UI_KEYS) {
            assert.equal(cloudPayload.uiSettings[key], undefined);
        }
    });

    test('mergeAppStatesLWW strips legacy cloud device-local keys and avoids false UI diff flags', () => {
        const localData = {
            timestamp: '2026-12-01T10:00:00.000Z',
            savedPlayerTags: ['8PJYGUJC'],
            allPlayersData: {},
            uiSettings: {
                theme: 'dark',
                updatedAt: 1000,
                screenWakeLock: false,
                startupRoute: '/ore-calculator/'
            }
        };
        const cloudData = {
            timestamp: '2026-12-01T10:00:00.000Z',
            savedPlayerTags: ['8PJYGUJC'],
            allPlayersData: {},
            uiSettings: {
                theme: 'dark',
                updatedAt: 2000,
                screenWakeLock: true,
                hapticsEnabled: false,
                startupRoute: '/hero-journey/',
                hideProfileStats: true,
                cardLayout: 'compact0'
            }
        };

        const result = mergeAppStatesLWW(localData, cloudData, Date.parse(cloudData.timestamp) + 5000);
        assert.equal(result.hasCloudNewer, false);
        assert.equal(result.hasLocalNewer, false);
        assert.equal(result.mergedState.uiSettings.theme, 'dark');
        for (const key of DEVICE_LOCAL_UI_KEYS) {
            assert.equal(result.mergedState.uiSettings[key], undefined);
        }

        const extracted = extractDeviceLocalUiSettings(cloudData.uiSettings);
        assert.equal(extracted.screenWakeLock, true);
        assert.equal(extracted.cardLayout, 'compact0');
        const stripped = stripDeviceLocalUiSettings(cloudData.uiSettings);
        assert.equal(stripped.theme, 'dark');
        assert.equal(stripped.cardLayout, undefined);
    });

    test('purgeLocalDataOnLogin preserves device-local settings while clearing account preferences', () => {
        store.set('clashCalc_appSettings', JSON.stringify({
            theme: 'light',
            language: 'de',
            currency: { code: 'EUR' },
            screenWakeLock: true,
            hapticsEnabled: false,
            startupRoute: '/ore-calculator/#income',
            hideProfileStats: true,
            cardLayout: 'compact0',
            uiTimestamps: { tour: 44444 }
        }));

        purgeLocalDataOnLogin('user-uuid-next');

        const settings = loadStoredAppSettings();
        assert.equal(settings.theme, undefined);
        assert.equal(settings.language, undefined);
        assert.equal(settings.currency, undefined);
        assert.equal(settings.screenWakeLock, true);
        assert.equal(settings.hapticsEnabled, false);
        assert.equal(settings.startupRoute, '/ore-calculator/#income');
        assert.equal(settings.hideProfileStats, true);
        assert.equal(settings.cardLayout, 'compact0');
        assert.equal(settings.uiTimestamps.tour, 44444);
    });

    test('parseBackupPayload and isSupportedBackupFilename handle .json, .clashcalc, .txt, BOM, and legacy OreCalc files', () => {
        assert.equal(isSupportedBackupFilename('ClashCalc-Backup_user_2026-12-06.clashcalc'), true);
        assert.equal(isSupportedBackupFilename('OreCalc-Backup_user_2026-06-01.JSON'), true);
        assert.equal(isSupportedBackupFilename('custom-export.txt'), true);
        assert.equal(isSupportedBackupFilename('avatar.png'), false);

        const sampleBackup = JSON.stringify({
            savedPlayerTags: ['8PJYGUJC'],
            allPlayersData: { '8PJYGUJC': { heroes: {} } }
        });

        assert.ok(parseBackupPayload(sampleBackup, 'OreCalc-Data_uuid.json'));
        assert.ok(parseBackupPayload(sampleBackup, 'ClashCalc-Backup_user.clashcalc'));
        assert.ok(parseBackupPayload(`\uFEFF${sampleBackup}`, 'village-copy (1).txt'));
        assert.equal(parseBackupPayload(sampleBackup, 'wrong-extension.csv'), null);
        assert.equal(parseBackupPayload('plain text notes', 'notes.txt'), null);
        assert.equal(parseBackupPayload('{"unrelated": true}', 'other.json'), null);
    });

    test('saveState preserves pre-metadata stored appVersion into lastSeenReleaseVersion without fabricating missing prior versions', () => {
        // First visit with no existing settings leaves lastSeenReleaseVersion unset
        saveState(state, true);
        assert.equal(loadStoredAppSettings().lastSeenReleaseVersion, undefined);

        // Pre-metadata upgrade preserves prior semver & build metadata across saveState
        store.set('clashCalc_appSettings', JSON.stringify({
            appVersion: '3.1.0+oldbeef',
            theme: 'dark',
            language: 'en'
        }));
        saveState(state, true);

        const upgraded = loadStoredAppSettings();
        assert.equal(upgraded.lastSeenReleaseVersion, '3.1.0');
        assert.equal(upgraded.lastSeenBuildVersion, '3.1.0+oldbeef');

        // Existing lastSeenReleaseVersion is never overwritten on subsequent saves
        store.set('clashCalc_appSettings', JSON.stringify({
            appVersion: '3.1.0+oldbeef',
            lastSeenReleaseVersion: '3.1.5',
            lastSeenBuildVersion: '3.1.5+dead001'
        }));
        saveState(state, true);

        const preserved = loadStoredAppSettings();
        assert.equal(preserved.lastSeenReleaseVersion, '3.1.5');
        assert.equal(preserved.lastSeenBuildVersion, '3.1.5+dead001');
    });
});
