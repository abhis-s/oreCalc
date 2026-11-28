import { test, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

if (typeof globalThis.localStorage === 'undefined') {
    const store = new Map();
    globalThis.localStorage = {
        getItem: (key) => store.has(key) ? store.get(key) : null,
        setItem: (key, val) => store.set(key, String(val)),
        removeItem: (key) => store.delete(key),
        clear: () => store.clear(),
        get length() { return store.size; },
        key: (i) => Array.from(store.keys())[i] || null
    };
}

if (typeof globalThis.sessionStorage === 'undefined') {
    const sessionStore = new Map();
    globalThis.sessionStorage = {
        getItem: (key) => sessionStore.has(key) ? sessionStore.get(key) : null,
        setItem: (key, val) => sessionStore.set(key, String(val)),
        removeItem: (key) => sessionStore.delete(key),
        clear: () => sessionStore.clear(),
        get length() { return sessionStore.size; },
        key: (i) => Array.from(sessionStore.keys())[i] || null
    };
}

if (typeof globalThis.window === 'undefined') {
    globalThis.window = {
        addEventListener: () => {},
        removeEventListener: () => {},
        __ENV__: { APP_VERSION: '2.2.0' },
        location: { hostname: 'localhost', reload: () => {} }
    };
}

if (typeof globalThis.document === 'undefined') {
    globalThis.document = {
        dispatchEvent: () => true,
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => []
    };
}

const stateModule = await import('../../js/core/state.js');
const { state, initializeState } = stateModule;
const { mergeAppStatesLWW, mergePlayerPartitionsLWW } = await import('../../js/core/stateSliceSync.js');
const {
    buildSanitizedCloudStatePayload,
    buildSanitizedPlayerPayload,
    triggerCloudSave,
    initializeAppData,
    triggerPreferencesSave,
    cancelPreferencesSaveTimer
} = await import('../../js/services/cloudSaveService.js');
const { handleStateUpdate, hasPendingCloudSave, cancelCloudSaveTimer } = await import('../../js/core/stateManager.js');

describe('cloudSaveService - Defensive State & Guest Profile Invariants', () => {
    beforeEach(() => {
        globalThis.localStorage.clear();
        globalThis.sessionStorage.clear();
        globalThis.localStorage.setItem('clashCalc_userId', 'test-uuid-1234');
        delete state.savedPlayerTags;
        delete state.allPlayersData;
        state.uiSettings = { cloudSync: true };
    });

    test('triggerCloudSave returns false without throwing when savedPlayerTags is undefined', async () => {
        state.savedPlayerTags = undefined;
        state.allPlayersData = undefined;

        let result;
        await assert.doesNotReject(async () => {
            result = await triggerCloudSave({ silent: true });
        });

        assert.equal(result, false);
    });

    test('triggerCloudSave returns false without throwing when allPlayersData is missing', async () => {
        state.savedPlayerTags = ['8PJYGUJC'];
        state.allPlayersData = undefined;

        let result;
        await assert.doesNotReject(async () => {
            result = await triggerCloudSave({ silent: true });
        });

        assert.equal(result, false);
    });

    test('triggerCloudSave returns false when savedPlayerTags is empty array', async () => {
        state.savedPlayerTags = [];
        state.allPlayersData = {};

        const result = await triggerCloudSave({ silent: true });
        assert.equal(result, false);
    });

    test('triggerCloudSave returns false when operating solely on a guest profile (DEFAULT0)', async () => {
        state.savedPlayerTags = ['DEFAULT0'];
        state.allPlayersData = {
            DEFAULT0: {
                playerProfile: { tag: 'DEFAULT0', name: 'Guest' }
            }
        };

        const result = await triggerCloudSave({ silent: true });
        assert.equal(result, false);
    });

    test('triggerCloudSave skips execution when cloudSync is disabled in uiSettings', async () => {
        state.savedPlayerTags = ['8PJYGUJC'];
        state.allPlayersData = {
            '8PJYGUJC': { playerProfile: { tag: '8PJYGUJC', name: 'Chief' } }
        };
        state.uiSettings = { cloudSync: false };

        const result = await triggerCloudSave({ silent: true });
        assert.equal(result, false);
    });

    test('initializeAppData does not crash when local storage has only guest profile', async () => {
        globalThis.localStorage.setItem('clashCalc_playerTags', JSON.stringify(['DEFAULT0']));

        let result;
        await assert.doesNotReject(async () => {
            result = await initializeAppData();
        });

        assert.equal(result, null);
    });

    test('handleStateUpdate does not schedule cloud save when player state is uninitialized', () => {
        state.savedPlayerTags = undefined;
        state.allPlayersData = undefined;
        state.uiSettings = { cloudSync: true, theme: 'dark' };

        assert.doesNotThrow(() => {
            handleStateUpdate(() => {
                state.uiSettings.theme = 'light';
            });
        });
        assert.equal(state.uiSettings.theme, 'light');
    });

    test('triggerCloudSave strips saveError and auto-placed calendar chips and sanitizes profiles before upload', async () => {
        let sentPayload = null;
        const originalFetch = globalThis.fetch;
        globalThis.fetch = async (url, options) => {
            sentPayload = JSON.parse(options.body);
            return {
                ok: true,
                status: 200,
                json: async () => ({ message: 'Data saved successfully.' })
            };
        };

        try {
            state.savedPlayerTags = ['REAL1'];
            state.allPlayersData = {
                REAL1: {
                    playerProfile: {
                        tag: '#REAL1',
                        name: 'Cloud Chief',
                        townHallLevel: 16,
                        achievements: [{ name: 'Bloat' }],
                        troops: [{ name: 'Giant', level: 10 }],
                        spells: [{ name: 'Lightning Spell', level: 11 }, { name: 'Earthquake Spell', level: 6 }]
                    },
                    planner: {
                        calendar: {
                            dates: {
                                '2026-03': {
                                    '2026-03-20': ['manual-event', 'event-boost-cal-auto']
                                }
                            }
                        }
                    }
                }
            };
            state.uiSettings = {
                cloudSync: true,
                theme: 'dark',
                saveError: true
            };

            const result = await triggerCloudSave({ silent: true });
            assert.equal(result, true);
            assert.ok(sentPayload);
            assert.equal(sentPayload.data.uiSettings.saveError, undefined, 'saveError must be stripped from cloud upload');
            const p = sentPayload.data.allPlayersData.REAL1;
            assert.equal(p.playerProfile.achievements, undefined, 'achievements must be stripped before cloud upload');
            assert.equal(p.playerProfile.troops, undefined, 'troops must be stripped before cloud upload');
            assert.deepEqual(p.playerProfile.spells, { lightning: 11, earthquake: 6 }, 'spells must be normalized before cloud upload');
            assert.deepEqual(p.planner.calendar.dates, {
                '2026-03': { '2026-03-20': ['manual-event'] }
            }, '-cal-auto chips must be stripped before cloud upload');
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    test('initializeAppData automatically adopts pruned cloud state when cloudResetEpoch > localResetEpoch', async () => {
        const originalFetch = globalThis.fetch;
        const cloudEpoch = 1720000000000;
        const localEpoch = 1710000000000;

        // Local state has older reset epoch but newer timestamp
        const localSettings = {
            theme: 'light',
            cloudSync: true,
            stateResetEpoch: localEpoch,
            appVersion: '2.2.0',
            timestamp: new Date('2026-06-01T00:00:00Z').toISOString()
        };
        localStorage.setItem('clashCalc_appSettings', JSON.stringify(localSettings));
        localStorage.setItem('clashCalc_playerTags', JSON.stringify(['TAG_LOCAL']));
        localStorage.setItem('clashCalc_player_TAG_LOCAL', JSON.stringify({
            heroes: { BK: { level: 90 } },
            playerProfile: { tag: '#TAG_LOCAL', name: 'Local Chief' }
        }));

        globalThis.fetch = async () => ({
            ok: true,
            status: 200,
            json: async () => ({
                appVersion: '2.2.0',
                stateResetEpoch: cloudEpoch,
                timestamp: new Date('2026-01-01T00:00:00Z').toISOString(),
                savedPlayerTags: ['TAG_LOCAL'],
                uiSettings: { theme: 'dark', currency: { code: 'USD' } },
                allPlayersData: {
                    TAG_LOCAL: {
                        playerProfile: { tag: '#TAG_LOCAL', name: 'Cloud Chief' }
                    }
                }
            })
        });

        try {
            const adoptedState = await initializeAppData();
            assert.ok(adoptedState, 'Must return cloudData when server state was reset');
            assert.equal(adoptedState.uiSettings.stateResetEpoch, cloudEpoch);
            assert.equal(adoptedState.allPlayersData.TAG_LOCAL.playerProfile.name, 'Cloud Chief');
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    test('initializeAppData automatically decouples unauthenticated client holding protected account userId', async () => {
        globalThis.localStorage.setItem('clashCalc_userId', 'protected-account-id');
        globalThis.localStorage.setItem('clashCalc_playerTags', JSON.stringify(['REALTAG']));
        globalThis.localStorage.setItem('clashCalc_player_REALTAG', JSON.stringify({ name: 'Secret' }));
        globalThis.localStorage.setItem('clashCalc_appSettings', JSON.stringify({ theme: 'light', language: 'de' }));

        const originalFetch = globalThis.fetch;
        globalThis.fetch = async (url) => {
            if (String(url).includes('/api/user-data/load/')) {
                return {
                    ok: false,
                    status: 403,
                    json: async () => ({ reason: 'unauthorizedAccess', message: 'Authentication required to access this account.' })
                };
            }
            return { ok: true, status: 200, json: async () => ({}) };
        };

        try {
            const result = await initializeAppData();
            assert.equal(result, null, 'Should return null without error modal');

            const newUid = globalThis.localStorage.getItem('clashCalc_userId');
            assert.ok(newUid);
            assert.notEqual(newUid, 'protected-account-id');

            // Unauthorized account data must be purged and reset to default guest state
            assert.equal(globalThis.localStorage.getItem('clashCalc_player_REALTAG'), null);
            assert.equal(globalThis.localStorage.getItem('clashCalc_playerTags'), JSON.stringify(['DEFAULT0']));

            const settings = JSON.parse(globalThis.localStorage.getItem('clashCalc_appSettings'));
            assert.equal(settings.theme, 'light');
            assert.equal(settings.language, 'de');
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    test('initializeAppData does not invoke markUserMigrated for fresh unauthenticated visitor without real player tags', async () => {
        let migrationPings = 0;
        const originalFetch = globalThis.fetch;
        globalThis.fetch = async (url) => {
            if (String(url).includes('/api/user-data/mark-migrated')) {
                migrationPings++;
            }
            return { ok: true, status: 200, json: async () => ({}) };
        };

        try {
            globalThis.localStorage.setItem('clashCalc_playerTags', JSON.stringify(['DEFAULT0']));
            const result = await initializeAppData();
            assert.equal(result, null);
            assert.equal(migrationPings, 0, 'Must not send mark-migrated ping for guest profile without real tags');
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    test('handleStateUpdate does not schedule cloud save when operating solely on guest DEFAULT0 profile', async () => {
        let saveCalls = 0;
        const originalFetch = globalThis.fetch;
        globalThis.fetch = async (url) => {
            if (String(url).includes('/api/user-data/save')) {
                saveCalls++;
            }
            return { ok: true, status: 200, json: async () => ({}) };
        };

        try {
            state.savedPlayerTags = ['DEFAULT0'];
            state.allPlayersData = { DEFAULT0: { heroes: {} } };
            state.uiSettings = { cloudSync: true };

            handleStateUpdate(() => {
                state.uiSettings.theme = 'dark';
            });

            await new Promise(r => setTimeout(r, 50));
            assert.equal(saveCalls, 0);
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    test('initializeAppData discards stale 410 deletedUser when active userId has already changed', async () => {
        const originalFetch = globalThis.fetch;

        globalThis.fetch = async (url) => {
            if (String(url).includes('/api/user-data/load/')) {
                // Simulate that while load request was in-flight, a new user authenticated
                globalThis.localStorage.setItem('clashCalc_userId', 'new-auth-user-5678');
                return {
                    ok: false,
                    status: 410,
                    json: async () => ({ reason: 'deletedUser', message: 'This user account has been permanently deleted.' })
                };
            }
            return { ok: true, status: 200, json: async () => ({}) };
        };

        try {
            globalThis.localStorage.setItem('clashCalc_userId', 'stale-deleted-user-1234');
            globalThis.localStorage.setItem('clashCalc_playerTags', JSON.stringify(['8PJYGUJC']));
            const result = await initializeAppData();
            assert.equal(result, null, 'Stale 410 load must return null gracefully');
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    test('triggerCloudSave discards stale 410 deletedUser when active session has changed', async () => {
        const originalFetch = globalThis.fetch;
        globalThis.fetch = async (url) => {
            if (String(url).includes('/api/user-data/save')) {
                // Simulate that session rotated or logged in while save was in flight
                globalThis.localStorage.setItem('clashCalc_userId', 'new-session-user-9999');
                return {
                    ok: false,
                    status: 410,
                    json: async () => ({ reason: 'deletedUser', message: 'This user account has been permanently deleted.' })
                };
            }
            return { ok: true, status: 200, json: async () => ({}) };
        };

        try {
            globalThis.localStorage.setItem('clashCalc_userId', 'old-deleted-user-0000');
            state.savedPlayerTags = ['8PJYGUJC'];
            state.allPlayersData = { '8PJYGUJC': { heroes: {} } };
            state.uiSettings = { cloudSync: true };

            const result = await triggerCloudSave({ silent: true });
            assert.equal(result, false, 'Stale 410 save must return false gracefully without throwing');
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    test('cancelPreferencesSaveTimer cleanly resolves pending save promises with false', async () => {
        globalThis.localStorage.setItem('clashCalc_userId', 'test-uuid-preferences');
        state.savedPlayerTags = ['8PJYGUJC'];
        state.uiSettings = { cloudSync: true };

        const savePromise = triggerPreferencesSave({ silent: true });
        cancelPreferencesSaveTimer();

        const result = await savePromise;
        assert.equal(result, false, 'Cancelled preferences save must resolve with false');
    });

    test('initializeAppData automatically adopts newer cloud state for authenticated users even within 5-second window and hydrates existing partitions', async () => {
        const originalFetch = globalThis.fetch;
        globalThis.localStorage.setItem('clashCalc_authToken', 'header.eyJ1c2VySWQiOiJ0ZXN0LXV1aWQtMTIzNCJ9.sig');
        globalThis.localStorage.setItem('clashCalc_username', 'TestChief');
        globalThis.localStorage.setItem('clashCalc_appSettings', JSON.stringify({
            theme: 'dark',
            cloudSync: true,
            appVersion: '2.2.0',
            timestamp: '2026-11-22T12:54:27.426Z'
        }));
        globalThis.localStorage.setItem('clashCalc_playerTags', JSON.stringify(['8PJYGUJC']));
        globalThis.localStorage.setItem('clashCalc_player_8PJYGUJC', JSON.stringify({
            heroes: {},
            income: {
                raidMedals: { enabled: false, earned: 700, packs: { shiny: 0, glowy: 0, starry: 2 } }
            },
            playerProfile: { tag: '8PJYGUJC', name: 'Chief', townHallLevel: 16 },
            lastRefreshedAt: 1700000000000
        }));

        globalThis.fetch = async (url) => {
            if (String(url).includes('/api/user-data/load/')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        appVersion: '2.2.0',
                        timestamp: '2026-11-22T12:54:29.000Z',
                        savedPlayerTags: ['8PJYGUJC'],
                        uiSettings: { theme: 'dark', cloudSync: true },
                        allPlayersData: {
                            '8PJYGUJC': {
                                heroes: {},
                                income: {
                                    raidMedals: { enabled: false, earned: 700, packs: { shiny: 0, glowy: 2, starry: 2 } }
                                },
                                playerProfile: { tag: '8PJYGUJC', name: 'Chief', townHallLevel: 16 },
                                lastRefreshedAt: 1700000050000
                            }
                        }
                    })
                };
            }
            return { ok: true, status: 200, json: async () => ({}) };
        };

        try {
            const synced = await initializeAppData();
            assert.ok(synced, 'Authenticated user must adopt newer cloud state automatically');
            assert.deepEqual(synced.allPlayersData['8PJYGUJC'].income.raidMedals.packs, {
                shiny: 0,
                glowy: 2,
                starry: 2
            });

            const rawPartition = globalThis.localStorage.getItem('clashCalc_player_8PJYGUJC') || globalThis.localStorage.getItem('oreCalc_player_8PJYGUJC');
            assert.ok(rawPartition);
            const storedPartition = JSON.parse(rawPartition);
            assert.deepEqual(storedPartition.income.raidMedals.packs, {
                shiny: 0,
                glowy: 2,
                starry: 2
            });
            assert.equal(storedPartition.lastRefreshedAt, 1700000050000);

            initializeState(synced);
            Object.assign(state, stateModule.state);
            assert.equal(stateModule.state.allPlayersData['8PJYGUJC'].lastRefreshedAt, 1700000050000, 'initializeState must preserve lastRefreshedAt');
            assert.deepEqual(stateModule.state.income.raidMedals.packs, {
                shiny: 0,
                glowy: 2,
                starry: 2
            });
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    test('handleStateUpdate with skipSave preserves state.timestamp and does not schedule cloud save', () => {
        const initialTimestamp = '2026-11-22T12:00:00.000Z';
        state.timestamp = initialTimestamp;
        state.savedPlayerTags = ['8PJYGUJC'];
        state.allPlayersData = { '8PJYGUJC': { heroes: {} } };
        cancelCloudSaveTimer();

        handleStateUpdate(() => {
            state.activeTab = 'income-tab';
        }, true, { skipSave: true });

        assert.equal(state.timestamp, initialTimestamp, 'skipSave must not mutate state.timestamp');
        assert.equal(hasPendingCloudSave(), false, 'skipSave must not schedule a cloud save timer');
    });

    test('handleStateUpdate advances only the modified slice timestamp in sliceTimestamps', () => {
        initializeState({
            appVersion: '3.1.0',
            timestamp: '2026-11-22T12:00:00.000Z',
            savedPlayerTags: ['8PJYGUJC'],
            allPlayersData: {
                '8PJYGUJC': {
                    heroes: {},
                    storedOres: { shiny: 100, glowy: 10, starry: 1, allowOverflow: false },
                    income: {
                        raidMedals: { enabled: false, earned: 700, packs: { shiny: 0, glowy: 0, starry: 2 } }
                    },
                    sliceTimestamps: {
                        heroes: 1700000000000,
                        storedOres: 1700000000000,
                        income: 1700000000000,
                        planner: 1700000000000,
                        heroJourney: 1700000000000,
                        currency: 1700000000000
                    }
                }
            }
        });
        Object.assign(state, stateModule.state);

        handleStateUpdate(() => {
            state.income.raidMedals.earned = 1300;
            state.income.raidMedals.packs.glowy = 2;
        }, true);
        cancelCloudSaveTimer();

        const ts = state.allPlayersData['8PJYGUJC'].sliceTimestamps;
        assert.ok(ts.income > 1700000000000, 'Modified income slice timestamp must advance');
        assert.equal(ts.heroes, 1700000000000, 'Unmodified heroes slice timestamp must remain unchanged');
        assert.equal(ts.storedOres, 1700000000000, 'Unmodified storedOres slice timestamp must remain unchanged');
        assert.equal(ts.planner, 1700000000000, 'Unmodified planner slice timestamp must remain unchanged');
        assert.equal(ts.heroJourney, 1700000000000, 'Unmodified heroJourney slice timestamp must remain unchanged');
        assert.equal(ts.currency, 1700000000000, 'Unmodified currency slice timestamp must remain unchanged');
    });

    test('mergePlayerPartitionsLWW and initializeAppData converge concurrent slice edits across devices without clobbering', async () => {
        const originalFetch = globalThis.fetch;
        let pushedConvergedPayload = null;

        globalThis.localStorage.setItem('clashCalc_authToken', 'header.eyJ1c2VySWQiOiJ0ZXN0LXV1aWQtMTIzNCJ9.sig');
        globalThis.localStorage.setItem('clashCalc_username', 'TestChief');
        globalThis.localStorage.setItem('clashCalc_appSettings', JSON.stringify({
            theme: 'dark',
            cloudSync: true,
            appVersion: '2.2.0',
            timestamp: '2026-11-22T12:55:00.000Z'
        }));
        globalThis.localStorage.setItem('clashCalc_playerTags', JSON.stringify(['8PJYGUJC']));

        // Device A (Local): Edited income at T=1750000000000, heroes untouched since T=1700000000000
        globalThis.localStorage.setItem('clashCalc_player_8PJYGUJC', JSON.stringify({
            heroes: { barbarianKing: { enabled: true, level: 90, equipment: { giantGauntlet: { level: 24, checked: true } } } },
            storedOres: { shiny: 5000, glowy: 300, starry: 40, allowOverflow: false },
            income: {
                raidMedals: { enabled: true, earned: 1300, packs: { shiny: 0, glowy: 2, starry: 2 } }
            },
            playerProfile: { tag: '8PJYGUJC', name: 'Chief', townHallLevel: 16 },
            sliceTimestamps: {
                heroes: 1700000000000,
                storedOres: 1700000000000,
                income: 1750000000000,
                planner: 1700000000000,
                heroJourney: 1700000000000,
                currency: 1700000000000
            }
        }));

        // Device B (Cloud): Edited heroes at T=1760000000000, income untouched at T=1700000000000 (or 0)
        globalThis.fetch = async (url, options) => {
            if (String(url).includes('/api/user-data/load/')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        appVersion: '2.2.0',
                        timestamp: '2026-11-22T12:56:00.000Z',
                        savedPlayerTags: ['8PJYGUJC'],
                        uiSettings: { theme: 'dark', cloudSync: true },
                        allPlayersData: {
                            '8PJYGUJC': {
                                heroes: { barbarianKing: { enabled: true, level: 95, equipment: { giantGauntlet: { level: 27, checked: true } } } },
                                storedOres: { shiny: 5000, glowy: 300, starry: 40, allowOverflow: false },
                                income: {
                                    raidMedals: { enabled: false, earned: 700, packs: { shiny: 0, glowy: 0, starry: 0 } }
                                },
                                playerProfile: { tag: '8PJYGUJC', name: 'Chief', townHallLevel: 16 },
                                sliceTimestamps: {
                                    heroes: 1760000000000,
                                    storedOres: 1700000000000,
                                    income: 0,
                                    planner: 1700000000000,
                                    heroJourney: 1700000000000,
                                    currency: 1700000000000
                                }
                            }
                        }
                    })
                };
            }
            if (String(url).includes('/api/user-data/save')) {
                pushedConvergedPayload = JSON.parse(options.body);
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ message: 'Data saved successfully.' })
                };
            }
            return { ok: true, status: 200, json: async () => ({}) };
        };

        try {
            const DirectMergeCheck = mergePlayerPartitionsLWW(
                { income: { raidMedals: { earned: 1300 } }, sliceTimestamps: { income: 1750000000000, heroes: 0 } },
                { heroes: { barbarianKing: { level: 95 } }, sliceTimestamps: { income: 0, heroes: 1760000000000 } }
            );
            assert.equal(DirectMergeCheck.hasLocalNewer, true);
            assert.equal(DirectMergeCheck.hasCloudNewer, true);

            const synced = await initializeAppData();
            assert.ok(synced, 'Must return converged state when cloud has newer heroes and local has newer income');

            const player = synced.allPlayersData['8PJYGUJC'];
            assert.equal(player.heroes.barbarianKing.equipment.giantGauntlet.level, 27, 'Cloud heroes edit must win for heroes slice');
            assert.deepEqual(player.income.raidMedals, {
                enabled: true,
                earned: 1300,
                packs: { shiny: 0, glowy: 2, starry: 2 }
            }, 'Local income edit must win over untouched cloud income slice');
            assert.equal(player.sliceTimestamps.heroes, 1760000000000);
            assert.equal(player.sliceTimestamps.income, 1750000000000);

            assert.ok(pushedConvergedPayload, 'Converged state must be pushed back to cloud so all devices converge');
            assert.deepEqual(pushedConvergedPayload.data.allPlayersData['8PJYGUJC'].income.raidMedals, {
                enabled: true,
                earned: 1300,
                packs: { shiny: 0, glowy: 2, starry: 2 }
            });
            assert.equal(
                pushedConvergedPayload.data.allPlayersData['8PJYGUJC'].heroes.barbarianKing.equipment.giantGauntlet.level,
                27
            );
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    test('mergeAppStatesLWW preserves newer savedPlayerTagsUpdatedAt against unrelated ore edits and clamps future clock skew', () => {
        const nowMs = 1_795_000_000_000;
        const localData = {
            timestamp: new Date(nowMs - 60_000).toISOString(),
            savedPlayerTags: ['TAGA', 'TAGB'],
            savedPlayerTagsUpdatedAt: nowMs - 30_000,
            allPlayersData: {
                TAGA: { storedOres: { shiny: 100 }, sliceTimestamps: { storedOres: nowMs - 60_000 } },
                TAGB: { storedOres: { shiny: 200 }, sliceTimestamps: { storedOres: nowMs - 30_000 } }
            }
        };
        const cloudData = {
            timestamp: new Date(nowMs - 5_000).toISOString(),
            savedPlayerTags: ['TAGA'],
            savedPlayerTagsUpdatedAt: nowMs - 120_000,
            allPlayersData: {
                TAGA: { storedOres: { shiny: 999 }, sliceTimestamps: { storedOres: nowMs - 5_000 } }
            }
        };

        const { mergedState, hasLocalNewer, hasCloudNewer } = mergeAppStatesLWW(localData, cloudData, nowMs);
        assert.deepEqual(mergedState.savedPlayerTags, ['TAGA', 'TAGB']);
        assert.equal(mergedState.allPlayersData.TAGA.storedOres.shiny, 999);
        assert.equal(mergedState.allPlayersData.TAGB.storedOres.shiny, 200);
        assert.equal(hasLocalNewer, true);
        assert.equal(hasCloudNewer, true);

        // Future clock skew (>5 min ahead) is clamped to nowMs + 5m
        const skewedCloud = {
            timestamp: new Date(nowMs + 365 * 86400_000).toISOString(),
            savedPlayerTags: ['TAGA'],
            allPlayersData: {
                TAGA: { storedOres: { shiny: 1 }, sliceTimestamps: { storedOres: nowMs + 365 * 86400_000 } }
            }
        };
        const skewedRes = mergeAppStatesLWW(localData, skewedCloud, nowMs);
        assert.equal(skewedRes.mergedState.allPlayersData.TAGA.sliceTimestamps.storedOres, nowMs + 5 * 60 * 1000);
    });

    test('handleStateUpdate with preferencesOnly updates uiSettings.updatedAt without inflating root state.timestamp', () => {
        const baselineTs = '2026-11-22T12:00:00.000Z';
        stateModule.state.timestamp = baselineTs;
        stateModule.state.savedPlayerTags = ['8PJYGUJC'];
        stateModule.state.allPlayersData = { '8PJYGUJC': { heroes: {} } };
        stateModule.state.uiSettings = { theme: 'dark', cloudSync: false };

        handleStateUpdate(() => {
            stateModule.state.uiSettings.theme = 'light';
        }, true, { preferencesOnly: true });

        assert.equal(stateModule.state.timestamp, baselineTs);
        assert.ok(stateModule.state.uiSettings.updatedAt > 0);
    });

    test('server reset epoch overwrites stale local fields and purges removed local partitions', async () => {
        const originalFetch = globalThis.fetch;
        stateModule.state.uiSettings = { cloudSync: true };
        localStorage.setItem('clashCalc_appSettings', JSON.stringify({
            theme: 'dark',
            cloudSync: true,
            stateResetEpoch: 1000,
            appVersion: '2.2.0',
            timestamp: '2026-11-25T00:00:00.000Z'
        }));
        localStorage.setItem('clashCalc_playerTags', JSON.stringify(['8PJYGUJC', 'STALE99']));
        localStorage.setItem('clashCalc_player_8PJYGUJC', JSON.stringify({
            heroes: { barbarianKing: { enabled: true, equipment: {} } },
            staleField: 'must-be-discarded',
            playerProfile: { tag: '#8PJYGUJC', name: 'Old Local' }
        }));
        localStorage.setItem('clashCalc_player_STALE99', JSON.stringify({
            heroes: {},
            playerProfile: { tag: '#STALE99', name: 'Removed Player' }
        }));

        globalThis.fetch = async () => ({
            ok: true,
            status: 200,
            json: async () => ({
                appVersion: '2.2.0',
                stateResetEpoch: 2000,
                timestamp: '2026-11-24T00:00:00.000Z',
                savedPlayerTags: ['8PJYGUJC'],
                uiSettings: { theme: 'dark', cloudSync: true },
                allPlayersData: {
                    '8PJYGUJC': {
                        heroes: { barbarianKing: { enabled: true, equipment: {} } },
                        playerProfile: { tag: '#8PJYGUJC', name: 'Reset Cloud' }
                    }
                }
            })
        });

        try {
            const adopted = await initializeAppData();
            assert.ok(adopted);
            assert.equal(adopted.allPlayersData['8PJYGUJC'].staleField, undefined, 'Reset overwrite must not resurrect stale local fields');
            assert.equal(localStorage.getItem('clashCalc_player_STALE99'), null, 'Reset overwrite must purge removed local player partitions');
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    test('buildSanitizedCloudStatePayload and buildSanitizedPlayerPayload strip transient fields and DEFAULT0', () => {
        const sanitizedPlayer = buildSanitizedPlayerPayload({
            playerProfile: { tag: '#8PJYGUJC', name: 'Chief', townHallLevel: 18, achievements: [{ name: 'Bloat' }] },
            planner: {
                calendar: {
                    isHydrated: true,
                    isDirty: true,
                    dates: { '2026-11': { '2026-11-20': ['manual-1', 'star-cal-auto'] } }
                }
            }
        });
        assert.equal(sanitizedPlayer.playerProfile.achievements, undefined);
        assert.equal(sanitizedPlayer.planner.calendar.isHydrated, undefined);
        assert.equal(sanitizedPlayer.planner.calendar.isDirty, undefined);
        assert.deepEqual(sanitizedPlayer.planner.calendar.dates, { '2026-11': { '2026-11-20': ['manual-1'] } });

        const payload = buildSanitizedCloudStatePayload({
            appVersion: '3.1.0',
            timestamp: '2026-11-26T00:00:00.000Z',
            savedPlayerTags: ['DEFAULT0', '#8pjygujc'],
            savedPlayerTagsUpdatedAt: 1_795_000_000_000,
            uiSettings: { theme: 'dark', saveError: true },
            allPlayersData: {
                DEFAULT0: { heroes: {} },
                '8PJYGUJC': { heroes: {} }
            }
        });
        assert.deepEqual(payload.savedPlayerTags, ['8PJYGUJC']);
        assert.equal(payload.savedPlayerTagsUpdatedAt, 1_795_000_000_000);
        assert.equal(payload.uiSettings.saveError, undefined);
        assert.equal(payload.allPlayersData.DEFAULT0, undefined);
    });
});
