const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { safeJsonParse } = require('../utils/jsonUtils.js');
const { SERVER_CONSTANTS } = require('../constants.js');
const { generateToken } = require('../services/authService.js');

/** @type {Map<string, any>} */
const mockUserStore = new Map();
/** @type {Map<string, any>} */
const mockAccountStore = new Map();
/** @type {Set<string>} */
const mockDeletedUuids = new Set();

const createMockDocRef = (collectionName, docId) => ({
    id: docId,
    get: async () => {
        if (collectionName === 'deletedUuids') {
            return { exists: mockDeletedUuids.has(docId) };
        }
        if (collectionName === 'accounts') {
            const acc = mockAccountStore.get(docId) || null;
            return {
                exists: acc !== null,
                id: docId,
                data: () => (acc ? safeJsonParse(JSON.stringify(acc), null) : null)
            };
        }
        const data = mockUserStore.get(docId) || null;
        return {
            exists: data !== null,
            id: docId,
            data: () => (data ? safeJsonParse(JSON.stringify(data), null) : null)
        };
    },
    set: async (update, options = {}) => {
        const existing = mockUserStore.get(docId) || {};
        const merged = options.merge ? { ...existing, ...update } : update;
        mockUserStore.set(docId, safeJsonParse(JSON.stringify(merged), {}));
    },
    collection: () => ({
        get: async () => ({
            empty: true,
            forEach: () => {}
        }),
        doc: () => ({
            set: async () => {},
            get: async () => ({ exists: false, data: () => null })
        })
    })
});

const mockDb = {
    collection: (name) => ({
        doc: (id) => createMockDocRef(name, id),
        get: async () => ({
            empty: true,
            forEach: () => {}
        })
    }),
    batch: () => ({
        set: (docRef, data, options) => docRef.set(data, options),
        delete: () => {},
        commit: async () => {}
    })
};

/** @type {any} */ (require.cache)[require.resolve('../services/firebase.js')] = /** @type {any} */ ({
    exports: {
        db: mockDb,
        FieldValue: {
            serverTimestamp: () => new Date().toISOString(),
            delete: () => undefined,
            arrayUnion: (...args) => args
        },
        Timestamp: {
            fromDate: (d) => d
        },
        isUserDeleted: async (id) => mockDeletedUuids.has(id)
    }
});

const userDataRouter = require('../routes/userDataRoutes.js');

/**
 * Dispatches a mock request to the router.
 * @param {Record<string, any>} req
 * @param {Record<string, any>} res
 * @param {Function} next
 */
function dispatchRoute(req, res, next) {
    /** @type {any} */ (userDataRouter).handle(req, res, next);
}

describe('Cross-Domain Migration Protection & Stamping Suite', () => {
    beforeEach(() => {
        mockUserStore.clear();
        mockAccountStore.clear();
        mockDeletedUuids.clear();
    });

    test('POST /api/user-data/mark-migrated marks existing user doc as migrated', async () => {
        const testUserId = 'valid-user-id-12345';
        mockUserStore.set(testUserId, {
            appVersion: '3.0.0',
            savedPlayerTags: ['#8PJYGUJC'],
            uiSettings: {}
        });

        // Simulated in-memory express call
        const responsePromise = new Promise((resolve) => {
            const req = {
                method: 'POST',
                url: '/mark-migrated',
                headers: { 'content-type': 'application/json' },
                body: { userId: testUserId }
            };
            const mockRes = {
                statusCode: 200,
                headers: {},
                status(code) {
                    this.statusCode = code;
                    return this;
                },
                json(payload) {
                    resolve({ status: this.statusCode, body: payload });
                }
            };
            dispatchRoute(req, mockRes, () => {});
        });

        const result = await responsePromise;
        assert.equal(result.status, 200);
        assert.equal(result.body.message, 'Account marked as migrated to ClashCalc.');

        const savedDoc = mockUserStore.get(testUserId);
        assert.equal(savedDoc.isMigratedToClashCalc, true);
        assert.ok(typeof savedDoc.migratedAt === 'string');
    });

    test('POST /api/user-data/mark-migrated does not create stub doc when user does not exist', async () => {
        const testUserId = 'brand-new-uuid-99999';

        const responsePromise = new Promise((resolve) => {
            const req = {
                method: 'POST',
                url: '/mark-migrated',
                headers: { 'content-type': 'application/json' },
                body: { userId: testUserId }
            };
            const mockRes = {
                statusCode: 200,
                status(code) {
                    this.statusCode = code;
                    return this;
                },
                json(payload) {
                    resolve({ status: this.statusCode, body: payload });
                }
            };
            dispatchRoute(req, mockRes, () => {});
        });

        const result = await responsePromise;
        assert.equal(result.status, 200);
        assert.equal(result.body.migrated, false);
        assert.equal(mockUserStore.has(testUserId), false);
    });

    test('POST /api/user-data/save automatically includes isMigratedToClashCalc: true', async () => {
        const testUserId = 'save-target-uuid-1234';

        const responsePromise = new Promise((resolve) => {
            const req = {
                method: 'POST',
                url: '/save',
                headers: {
                    'content-type': 'application/json',
                    'origin': 'https://clashcalc.com',
                    'x-app-version': '3.0.0'
                },
                body: {
                    userId: testUserId,
                    data: {
                        appVersion: '3.0.0',
                        savedPlayerTags: ['8PJYGUJC'],
                        uiSettings: { theme: 'dark' }
                    }
                }
            };
            const mockRes = {
                statusCode: 200,
                status(code) {
                    this.statusCode = code;
                    return this;
                },
                json(payload) {
                    resolve({ status: this.statusCode, body: payload });
                }
            };
            dispatchRoute(req, mockRes, () => {});
        });

        const result = await responsePromise;
        assert.equal(result.status, 200);

        const savedDoc = mockUserStore.get(testUserId);
        assert.equal(savedDoc.isMigratedToClashCalc, true);
        assert.ok(typeof savedDoc.migratedAt === 'string');
    });

    test('GET /api/user-data/load/:userId rejects legacy orecalc.tech origin for migrated account with HTTP 423', async () => {
        const testUserId = 'migrated-user-uuid-1111';
        mockUserStore.set(testUserId, {
            appVersion: '3.0.0',
            savedPlayerTags: ['8PJYGUJC'],
            isMigratedToClashCalc: true,
            uiSettings: {}
        });

        const responsePromise = new Promise((resolve) => {
            const req = {
                method: 'GET',
                url: `/load/${testUserId}`,
                params: { userId: testUserId },
                headers: {
                    'origin': 'https://orecalc.tech',
                    'x-app-version': '3.0.0'
                }
            };
            const mockRes = {
                statusCode: 200,
                status(code) {
                    this.statusCode = code;
                    return this;
                },
                json(payload) {
                    resolve({ status: this.statusCode, body: payload });
                }
            };
            dispatchRoute(req, mockRes, () => {});
        });

        const result = await responsePromise;
        assert.equal(result.status, 423);
        assert.equal(result.body.reason, 'accountMigratedToClashCalc');
        assert.equal(result.body.isMigratedToClashCalc, true);
    });

    test('GET /api/user-data/load/:userId allows clashcalc.com origin to load migrated account with HTTP 200', async () => {
        const testUserId = 'clashcalc-user-uuid-3333';
        mockUserStore.set(testUserId, {
            appVersion: '3.0.0',
            savedPlayerTags: ['8PJYGUJC'],
            isMigratedToClashCalc: true,
            uiSettings: { theme: 'light' }
        });

        const responsePromise = new Promise((resolve) => {
            const req = {
                method: 'GET',
                url: `/load/${testUserId}`,
                params: { userId: testUserId },
                headers: {
                    'origin': 'https://clashcalc.com',
                    'x-app-version': '3.0.0'
                }
            };
            const mockRes = {
                statusCode: 200,
                status(code) {
                    this.statusCode = code;
                    return this;
                },
                json(payload) {
                    resolve({ status: this.statusCode, body: payload });
                }
            };
            dispatchRoute(req, mockRes, () => {});
        });

        const result = await responsePromise;
        assert.equal(result.status, 200);
        assert.equal(result.body.isMigratedToClashCalc, true);
        assert.equal(result.body.uiSettings.theme, 'light');
    });

    test('POST /api/user-data/save rejects legacy orecalc.tech origin modifying migrated account with HTTP 423', async () => {
        const testUserId = 'locked-user-uuid-4444';
        mockUserStore.set(testUserId, {
            appVersion: '3.0.0',
            savedPlayerTags: ['8PJYGUJC'],
            isMigratedToClashCalc: true,
            uiSettings: {}
        });

        const responsePromise = new Promise((resolve) => {
            const req = {
                method: 'POST',
                url: '/save',
                headers: {
                    'content-type': 'application/json',
                    'origin': 'https://beta.orecalc.tech',
                    'x-app-version': '3.0.0'
                },
                body: {
                    userId: testUserId,
                    data: {
                        appVersion: '3.0.0',
                        savedPlayerTags: ['8PJYGUJC'],
                        uiSettings: { theme: 'dark' }
                    }
                }
            };
            const mockRes = {
                statusCode: 200,
                status(code) {
                    this.statusCode = code;
                    return this;
                },
                json(payload) {
                    resolve({ status: this.statusCode, body: payload });
                }
            };
            dispatchRoute(req, mockRes, () => {});
        });

        const result = await responsePromise;
        assert.equal(result.status, 423);
        assert.equal(result.body.reason, 'accountMigratedToClashCalc');
    });

    test('DELETE /api/user-data/delete/:userId rejects legacy orecalc.tech origin for migrated account with HTTP 423', async () => {
        const testUserId = 'locked-delete-uuid-5555';
        mockUserStore.set(testUserId, {
            appVersion: '3.0.0',
            savedPlayerTags: ['8PJYGUJC'],
            isMigratedToClashCalc: true,
            uiSettings: {}
        });

        const responsePromise = new Promise((resolve, reject) => {
            const req = {
                method: 'DELETE',
                url: `/delete/${testUserId}`,
                params: { userId: testUserId },
                ip: '127.0.0.1',
                headers: {
                    'origin': 'https://www.orecalc.tech'
                }
            };
            const mockRes = {
                statusCode: 200,
                setHeader() {},
                getHeader() { return undefined; },
                status(code) {
                    this.statusCode = code;
                    return this;
                },
                json(payload) {
                    resolve({ status: this.statusCode, body: payload });
                }
            };
            dispatchRoute(req, mockRes, (err) => {
                if (err) reject(err);
            });
        });

        const result = await responsePromise;
        assert.equal(result.status, 423);
        assert.equal(result.body.reason, 'accountMigratedToClashCalc');
        assert.equal(result.body.isMigratedToClashCalc, true);
    });

    test('POST /api/user-data/save rejects unauthenticated requests with empty player tags on new doc with HTTP 400', async () => {
        const testUserId = 'empty-tags-uuid-0001';

        const responsePromise = new Promise((resolve) => {
            const req = {
                method: 'POST',
                url: '/save',
                headers: {
                    'content-type': 'application/json',
                    'x-app-version': '3.0.0'
                },
                body: {
                    userId: testUserId,
                    data: {
                        appVersion: '3.0.0',
                        savedPlayerTags: [],
                        uiSettings: { theme: 'dark' }
                    }
                }
            };
            const mockRes = {
                statusCode: 200,
                status(code) {
                    this.statusCode = code;
                    return this;
                },
                json(payload) {
                    resolve({ status: this.statusCode, body: payload });
                }
            };
            dispatchRoute(req, mockRes, () => {});
        });

        const result = await responsePromise;
        assert.equal(result.status, 400);
        assert.equal(result.body.reason, 'noPlayerTags');
        assert.equal(mockUserStore.has(testUserId), false);
    });

    test('POST /api/user-data/save allows authenticated requests even with empty player tags', async () => {
        const testUserId = 'authed-empty-uuid-0004';
        mockAccountStore.set('testuser', {
            username: 'TestUser',
            userId: testUserId,
            sessions: [{ sessionId: 'sess_save_1', createdAt: Date.now(), lastActiveAt: Date.now() }]
        });
        const token = generateToken({ username: 'TestUser', userId: testUserId }, 'sess_save_1');

        const responsePromise = new Promise((resolve) => {
            const req = {
                method: 'POST',
                url: '/save',
                headers: {
                    'content-type': 'application/json',
                    'authorization': `Bearer ${token}`,
                    'x-app-version': '3.0.0'
                },
                body: {
                    userId: testUserId,
                    data: {
                        appVersion: '3.0.0',
                        savedPlayerTags: [],
                        uiSettings: { theme: 'light' }
                    }
                }
            };
            const mockRes = {
                statusCode: 200,
                status(code) {
                    this.statusCode = code;
                    return this;
                },
                json(payload) {
                    resolve({ status: this.statusCode, body: payload });
                }
            };
            dispatchRoute(req, mockRes, () => {});
        });

        const result = await responsePromise;
        assert.equal(result.status, 200);
        assert.equal(mockUserStore.has(testUserId), true);
    });

    test('POST /api/user-data/preferences rejects unauthenticated requests for non-existent doc with HTTP 404', async () => {
        const testUserId = 'anon-prefs-uuid-0005';

        const responsePromise = new Promise((resolve) => {
            const req = {
                method: 'POST',
                url: '/preferences',
                headers: {
                    'content-type': 'application/json',
                    'x-app-version': '3.0.0'
                },
                body: {
                    userId: testUserId,
                    preferences: { theme: 'dark' }
                }
            };
            const mockRes = {
                statusCode: 200,
                status(code) {
                    this.statusCode = code;
                    return this;
                },
                json(payload) {
                    resolve({ status: this.statusCode, body: payload });
                }
            };
            dispatchRoute(req, mockRes, () => {});
        });

        const result = await responsePromise;
        assert.equal(result.status, 404);
        assert.equal(result.body.reason, 'notFound');
        assert.equal(mockUserStore.has(testUserId), false);
    });

    test('POST /api/user-data/preferences allows authenticated requests for new doc with HTTP 200', async () => {
        const testUserId = 'authed-prefs-uuid-0006';
        mockAccountStore.set('prefuser', {
            username: 'PrefUser',
            userId: testUserId,
            sessions: [{ sessionId: 'sess_pref_1', createdAt: Date.now(), lastActiveAt: Date.now() }]
        });
        const token = generateToken({ username: 'PrefUser', userId: testUserId }, 'sess_pref_1');

        const responsePromise = new Promise((resolve) => {
            const req = {
                method: 'POST',
                url: '/preferences',
                headers: {
                    'content-type': 'application/json',
                    'authorization': `Bearer ${token}`,
                    'x-app-version': '3.0.0'
                },
                body: {
                    userId: testUserId,
                    preferences: { theme: 'dark' }
                }
            };
            const mockRes = {
                statusCode: 200,
                status(code) {
                    this.statusCode = code;
                    return this;
                },
                json(payload) {
                    resolve({ status: this.statusCode, body: payload });
                }
            };
            dispatchRoute(req, mockRes, () => {});
        });

        const result = await responsePromise;
        assert.equal(result.status, 200);
        assert.equal(mockUserStore.has(testUserId), true);
        const doc = mockUserStore.get(testUserId);
        assert.equal(doc.ownerAccount, 'prefuser');
        assert.equal(doc.authRequired, true);
    });

    test('POST /api/user-data/save rejects revoked session JWT with HTTP 401 sessionRevoked', async () => {
        const testUserId = 'revoked-sess-uuid-0007';
        mockAccountStore.set('revokeduser', {
            username: 'RevokedUser',
            userId: testUserId,
            sessions: [{ sessionId: 'sess_other_device', createdAt: Date.now(), lastActiveAt: Date.now() }]
        });
        const revokedToken = generateToken({ username: 'RevokedUser', userId: testUserId }, 'sess_revoked_device');

        const responsePromise = new Promise((resolve) => {
            const req = {
                method: 'POST',
                url: '/save',
                headers: {
                    'content-type': 'application/json',
                    'authorization': `Bearer ${revokedToken}`,
                    'x-app-version': '3.0.0'
                },
                body: {
                    userId: testUserId,
                    data: {
                        appVersion: '3.0.0',
                        savedPlayerTags: [],
                        uiSettings: { theme: 'light' }
                    }
                }
            };
            const mockRes = {
                statusCode: 200,
                status(code) {
                    this.statusCode = code;
                    return this;
                },
                json(payload) {
                    resolve({ status: this.statusCode, body: payload });
                }
            };
            dispatchRoute(req, mockRes, () => {});
        });

        const result = await responsePromise;
        assert.equal(result.status, 401);
        assert.equal(result.body.reason, 'sessionRevoked');
        assert.equal(mockUserStore.has(testUserId), false);
    });

    test('POST /api/user-data/save preserves newer savedPlayerTagsUpdatedAt and PATCH /preferences preserves root timestamp', async () => {
        const testUserId = 'lww-tags-uuid-0008';
        const baselineTimestamp = '2026-11-20T10:00:00.000Z';
        mockAccountStore.set('lwwuser', {
            username: 'LwwUser',
            userId: testUserId,
            sessions: [{ sessionId: 'sess_lww', createdAt: Date.now(), lastActiveAt: Date.now() }]
        });
        mockUserStore.set(testUserId, {
            appVersion: '3.1.0',
            savedPlayerTags: ['8PJYGUJC', '2QQ'],
            savedPlayerTagsUpdatedAt: 1_795_000_200_000,
            timestamp: baselineTimestamp,
            ownerAccount: 'LwwUser',
            authRequired: true,
            uiSettings: { theme: 'dark' }
        });
        const token = generateToken({ username: 'LwwUser', userId: testUserId }, 'sess_lww');

        const recentSaveTimestamp = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
        const saveRes = await new Promise((resolve) => {
            dispatchRoute({
                method: 'POST',
                url: '/save',
                headers: {
                    'content-type': 'application/json',
                    'authorization': `Bearer ${token}`,
                    'x-app-version': '3.1.0'
                },
                body: {
                    userId: testUserId,
                    data: {
                        appVersion: '3.1.0',
                        savedPlayerTags: ['8PJYGUJC'],
                        savedPlayerTagsUpdatedAt: 1_795_000_100_000,
                        timestamp: recentSaveTimestamp,
                        uiSettings: { theme: 'dark' }
                    }
                }
            }, {
                statusCode: 200,
                status(code) { this.statusCode = code; return this; },
                json(payload) { resolve({ status: this.statusCode, body: payload }); }
            }, () => {});
        });

        assert.equal(saveRes.status, 200);
        const afterSave = mockUserStore.get(testUserId);
        assert.deepEqual(afterSave.savedPlayerTags, ['8PJYGUJC', '2QQ']);
        assert.equal(afterSave.savedPlayerTagsUpdatedAt, 1_795_000_200_000);

        const prefRes = await new Promise((resolve) => {
            dispatchRoute({
                method: 'PATCH',
                url: '/preferences',
                headers: {
                    'content-type': 'application/json',
                    'authorization': `Bearer ${token}`,
                    'x-app-version': '3.1.0'
                },
                body: {
                    userId: testUserId,
                    preferences: { theme: 'light' }
                }
            }, {
                statusCode: 200,
                status(code) { this.statusCode = code; return this; },
                json(payload) { resolve({ status: this.statusCode, body: payload }); }
            }, () => {});
        });

        assert.equal(prefRes.status, 200);
        const afterPref = mockUserStore.get(testUserId);
        assert.equal(afterPref.timestamp, recentSaveTimestamp);
        assert.equal(afterPref.uiSettings.theme, 'light');
    });

    test('write routes reject skewed client timestamps with 400 invalidSystemClock and self-heal stored future docs', async () => {
        const testUserId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee9';
        const minVer = SERVER_CONSTANTS.MIN_SUPPORTED_APP_VERSION;
        const futureIso = new Date(Date.now() + 4 * 86400_000).toISOString();
        const futureMs = Date.now() + 4 * 86400_000;

        mockUserStore.set(testUserId, {
            appVersion: minVer,
            savedPlayerTags: ['8PJYGUJC'],
            timestamp: futureIso,
            ownerAccount: null,
            authRequired: false,
            uiSettings: { theme: 'dark' }
        });

        const sendReq = (method, url, body) => new Promise((resolve) => {
            dispatchRoute({
                method,
                url,
                headers: { 'content-type': 'application/json', 'x-app-version': minVer },
                body
            }, {
                statusCode: 200,
                status(code) { this.statusCode = code; return this; },
                json(payload) { resolve({ status: this.statusCode, body: payload }); }
            }, () => {});
        });

        const skewedSave = await sendReq('POST', '/save', {
            userId: testUserId,
            data: { appVersion: minVer, savedPlayerTags: ['8PJYGUJC'], timestamp: futureIso }
        });
        assert.equal(skewedSave.status, 400);
        assert.equal(skewedSave.body.reason, 'invalidSystemClock');

        const stalePastSave = await sendReq('POST', '/save', {
            userId: testUserId,
            data: {
                appVersion: minVer,
                savedPlayerTags: ['8PJYGUJC'],
                timestamp: new Date(Date.now() - 31 * 86400_000).toISOString()
            }
        });
        assert.equal(stalePastSave.status, 400);
        assert.equal(stalePastSave.body.reason, 'invalidSystemClock');

        const skewedPlayer = await sendReq('POST', '/save-player', {
            userId: testUserId,
            tag: '8PJYGUJC',
            playerData: { sliceTimestamps: { heroes: futureMs } }
        });
        assert.equal(skewedPlayer.status, 400);
        assert.equal(skewedPlayer.body.reason, 'invalidSystemClock');

        const skewedPrefs = await sendReq('PATCH', '/preferences', {
            userId: testUserId,
            preferences: { theme: 'light', updatedAt: futureMs }
        });
        assert.equal(skewedPrefs.status, 400);
        assert.equal(skewedPrefs.body.reason, 'invalidSystemClock');

        // Valid preferences save self-heals the poisoned future root timestamp
        const healedPrefs = await sendReq('PATCH', '/preferences', {
            userId: testUserId,
            preferences: { theme: 'light', updatedAt: Date.now() }
        });
        assert.equal(healedPrefs.status, 200);
        const healedDoc = mockUserStore.get(testUserId);
        assert.ok(Date.parse(healedDoc.timestamp) <= Date.now() + 1000);
        assert.notEqual(healedDoc.timestamp, futureIso);
    });
});
