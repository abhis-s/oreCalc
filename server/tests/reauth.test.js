const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const { AUTH_CONSTANTS } = require('../constants.js');
const {
    generateToken,
    generateReauthPasskeyOptions,
    generateReauthToken,
    verifyAndConsumeReauthToken,
    maybeIssuePairReauthToken,
    setEphemeralChallenge,
    consumeEphemeralChallenge
} = require('../services/authService.js');
const {
    verifyReauthProof,
    requireReauth
} = require('../middleware/authMiddleware.js');
const { createSessionRecord } = require('../services/sessionService.js');
const { db } = require('../services/firebase.js');
const authRoutes = require('../routes/authRoutes.js');
const authReauthRoutes = require('../routes/authReauthRoutes.js');
const authPasswordRoutes = require('../routes/authPasswordRoutes.js');
const authPasskeyRoutes = require('../routes/authPasskeyRoutes.js');
const authSessionRoutes = require('../routes/authSessionRoutes.js');
const userDataRoutes = require('../routes/userDataRoutes.js');

/**
 * Finds the middleware/handler stack for a route on an Express router.
 *
 * @param {any} router
 * @param {'get'|'post'|'patch'|'delete'} method
 * @param {string} routePath
 * @returns {Function[]}
 */
function getRouteStack(router, method, routePath) {
    const layer = router.stack.find((entry) => {
        const route = entry.route;
        return route && route.path === routePath && route.methods?.[method];
    });
    assert.ok(layer, `Expected ${method.toUpperCase()} ${routePath} to be registered`);
    return layer.route.stack.map(item => item.handle);
}

let stackCallSeq = 0;

/**
 * Executes a route stack sequentially with a mock Express req/res pair.
 *
 * @param {Function[]} handlers
 * @param {Record<string, any>} req
 * @returns {Promise<{ statusCode: number | null, body: any, nextReached: boolean }>}
 */
async function runStack(handlers, req) {
    const state = { statusCode: null, body: null, nextReached: false };
    const responseHeaders = new Map();
    const requestObj = {
        ...req,
        headers: req.headers || {},
        ip: req.ip || `198.51.100.${(stackCallSeq++ % 250) + 1}`,
        app: req.app || { get: () => false }
    };
    const res = {
        headersSent: false,
        setHeader(name, value) {
            responseHeaders.set(String(name).toLowerCase(), value);
            return this;
        },
        getHeader(name) {
            return responseHeaders.get(String(name).toLowerCase());
        },
        set(name, value) {
            return this.setHeader(name, value);
        },
        header(name, value) {
            return this.setHeader(name, value);
        },
        status(code) {
            state.statusCode = code;
            return this;
        },
        json(payload) {
            this.headersSent = true;
            state.body = payload;
            return this;
        }
    };

    let idx = 0;
    async function step() {
        if (idx >= handlers.length) {
            state.nextReached = true;
            return;
        }
        const fn = handlers[idx++];
        let nextPromise = null;
        await fn(requestObj, res, () => {
            nextPromise = step();
            return nextPromise;
        });
        if (nextPromise) {
            await nextPromise;
        }
        if (!nextPromise && state.statusCode === null && idx < handlers.length) {
            state.nextReached = false;
        }
    }

    await step();
    return state;
}

/**
 * Creates a lightweight in-memory Firestore stub supporting collections, docs, and runTransaction.
 *
 * @param {Record<string, Record<string, any>>} [seed={}]
 */
function createStubFirestore(seed = {}) {
    /** @type {Map<string, Map<string, any>>} */
    const collections = new Map();
    for (const [colName, docs] of Object.entries(seed)) {
        const colMap = new Map();
        for (const [docId, docData] of Object.entries(docs)) {
            colMap.set(docId, structuredClone(docData));
        }
        collections.set(colName, colMap);
    }

    function getCollectionMap(name) {
        if (!collections.has(name)) {
            collections.set(name, new Map());
        }
        return collections.get(name);
    }

    function makeDocRef(colName, docId) {
        const subCollections = new Map();
        const docRef = {
            id: docId,
            path: `${colName}/${docId}`,
            async get() {
                const data = getCollectionMap(colName).get(docId);
                return {
                    id: docId,
                    ref: docRef,
                    exists: data !== undefined,
                    data: () => (data !== undefined ? structuredClone(data) : undefined)
                };
            },
            async set(payload, options = {}) {
                const colMap = getCollectionMap(colName);
                if (options?.merge && colMap.has(docId)) {
                    colMap.set(docId, { ...colMap.get(docId), ...structuredClone(payload) });
                } else {
                    colMap.set(docId, structuredClone(payload));
                }
            },
            async update(patch) {
                const colMap = getCollectionMap(colName);
                const prev = colMap.get(docId) || {};
                colMap.set(docId, { ...prev, ...structuredClone(patch) });
            },
            async delete() {
                getCollectionMap(colName).delete(docId);
            },
            collection(subName) {
                if (!subCollections.has(subName)) {
                    subCollections.set(subName, `${colName}/${docId}/${subName}`);
                }
                const fullSub = subCollections.get(subName);
                return {
                    doc: (subId) => makeDocRef(fullSub, subId),
                    async get() {
                        const map = getCollectionMap(fullSub);
                        const docs = Array.from(map.entries()).map(([id, data]) => ({
                            id,
                            ref: makeDocRef(fullSub, id),
                            data: () => structuredClone(data)
                        }));
                        return { empty: docs.length === 0, size: docs.length, docs, forEach: (fn) => docs.forEach(fn) };
                    }
                };
            }
        };
        return docRef;
    }

    const stub = {
        _collections: collections,
        collection: (name) => ({
            doc: (id) => makeDocRef(name, id)
        }),
        batch() {
            const ops = [];
            return {
                set: (ref, data, opts) => ops.push(() => ref.set(data, opts)),
                delete: (ref) => ops.push(() => ref.delete()),
                async commit() {
                    for (const op of ops) {
                        await op();
                    }
                }
            };
        },
        async runTransaction(fn) {
            const tx = {
                get: (ref) => ref.get(),
                set: (ref, data, opts) => ref.set(data, opts),
                update: (ref, patch) => ref.update(patch),
                delete: (ref) => ref.delete()
            };
            return fn(tx);
        }
    };

    return stub;
}

/**
 * Temporarily swaps `db.collection`, `db.batch`, and `db.runTransaction` with a stub Firestore.
 *
 * @param {any} stubDb
 * @param {() => Promise<void>} fn
 */
async function withStubDb(stubDb, fn) {
    const origCollection = db.collection;
    const origBatch = db.batch;
    const origTx = db.runTransaction;
    const prevSmtpUser = process.env.SMTP_USER;
    const prevSmtpHost = process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_HOST;
    db.collection = stubDb.collection;
    db.batch = stubDb.batch;
    db.runTransaction = stubDb.runTransaction;
    try {
        await fn();
    } finally {
        db.collection = origCollection;
        db.batch = origBatch;
        db.runTransaction = origTx;
        if (prevSmtpUser === undefined) delete process.env.SMTP_USER;
        else process.env.SMTP_USER = prevSmtpUser;
        if (prevSmtpHost === undefined) delete process.env.SMTP_HOST;
        else process.env.SMTP_HOST = prevSmtpHost;
    }
}

describe('Step-Up Re-Authentication Service & Enforcement Suite', () => {

    test('generateReauthToken and verifyAndConsumeReauthToken enforce scope, identity, sid, and single-use consumption', async () => {
        const authUser = { username: 'ChiefUser', userId: 'uid_reauth_1', sid: 'sess_active_1' };

        const { reauthToken, expiresIn } = await generateReauthToken({
            username: authUser.username,
            userId: authUser.userId,
            sid: authUser.sid,
            method: 'password',
            scope: 'deleteAccount'
        }, null);

        assert.equal(typeof reauthToken, 'string');
        assert.equal(expiresIn, Math.floor(AUTH_CONSTANTS.REAUTH_TTL_MS / 1000));

        // Scope mismatch must fail without consuming token
        const wrongScope = await verifyAndConsumeReauthToken(reauthToken, authUser, 'pairDevice', null);
        assert.equal(wrongScope.valid, false);
        assert.equal(wrongScope.reason, 'reauthRequired');

        // User mismatch must fail without consuming token
        const wrongUser = await verifyAndConsumeReauthToken(
            reauthToken,
            { username: 'ChiefUser', userId: 'uid_other', sid: 'sess_active_1' },
            'deleteAccount',
            null
        );
        assert.equal(wrongUser.valid, false);

        // Session ID mismatch must fail without consuming token
        const wrongSid = await verifyAndConsumeReauthToken(
            reauthToken,
            { username: 'ChiefUser', userId: 'uid_reauth_1', sid: 'sess_other' },
            'deleteAccount',
            null
        );
        assert.equal(wrongSid.valid, false);

        // Primary session JWT must be rejected as a reauth token
        const sessionJwt = generateToken({ username: authUser.username, userId: authUser.userId }, authUser.sid);
        const primaryAsReauth = await verifyAndConsumeReauthToken(sessionJwt, authUser, 'deleteAccount', null);
        assert.equal(primaryAsReauth.valid, false);

        // Exact match succeeds once
        const ok = await verifyAndConsumeReauthToken(reauthToken, { ...authUser, username: 'chiefuser' }, 'deleteAccount', null);
        assert.equal(ok.valid, true);
        assert.equal(ok.method, 'password');
        assert.equal(ok.scope, 'deleteAccount');

        // Replay of the exact same token fails
        const replay = await verifyAndConsumeReauthToken(reauthToken, authUser, 'deleteAccount', null);
        assert.equal(replay.valid, false);
        assert.equal(replay.reason, 'reauthRequired');
    });

    test('consumeEphemeralChallenge rejects cross-instance replay when persisted to Firestore', async () => {
        const stubDb = createStubFirestore();
        const key = 'reauth_jti_cross_instance_test';

        await setEphemeralChallenge(key, {
            challenge: 'rjt_1',
            expiresAt: Date.now() + 60_000
        }, stubDb);

        // Simulate a remote instance consuming and deleting the Firestore document
        await stubDb.collection('authChallenges').doc(key).delete();

        // Original instance must NOT resurrect the deleted Firestore challenge from local memory
        const replayResult = await consumeEphemeralChallenge(key, stubDb);
        assert.equal(replayResult, null);
    });

    test('generateReauthPasskeyOptions requires userVerification and non-empty registered credentials', async () => {
        await assert.rejects(
            () => generateReauthPasskeyOptions([]),
            /At least one registered passkey is required/
        );

        const options = await generateReauthPasskeyOptions([
            { credentialID: 'cred_abc_123', transports: ['internal'] }
        ], 'https://clashcalc.com');

        assert.equal(options.userVerification, 'required');
        assert.equal(options.rpId, 'clashcalc.com');
        assert.equal(options.allowCredentials.length, 1);
        assert.equal(options.allowCredentials[0].id, 'cred_abc_123');
    });

    test('verifyReauthProof and requireReauth reject missing/invalid tokens with 403 reauthRequired', async () => {
        const authUser = { username: 'alice', userId: 'uid_alice_1', sid: 'sess_a' };
        const middleware = requireReauth('setPassword');

        const missingRes = await runStack([middleware], { authUser, headers: {} });
        assert.equal(missingRes.statusCode, 403);
        assert.equal(missingRes.body.reason, 'reauthRequired');
        assert.equal(missingRes.body.scope, 'setPassword');

        const { reauthToken } = await generateReauthToken({
            ...authUser,
            method: 'passkey',
            scope: 'setPassword'
        }, null);

        const directReq = /** @type {any} */ ({ authUser, headers: { 'x-reauth-token': reauthToken } });
        const directRes = /** @type {any} */ ({ status: () => directRes, json: () => directRes });
        const verified = await verifyReauthProof(directReq, directRes, 'setPassword', null);
        assert.equal(verified, true);
        assert.equal(directReq.reauthMethod, 'passkey');
    });

    test('authReauthRoutes verifies password and enforces passkey/scope invariants', async () => {
        const now = Date.now();
        const passwordHash = await bcrypt.hash('CorrectHorseBattery1!', 4);
        const stubDb = createStubFirestore({
            accounts: {
                passonly: {
                    username: 'PassOnly',
                    userId: 'uid_passonly',
                    passwordHash: null,
                    passkeys: [{ credentialID: 'cred_1', publicKey: 'AQID', counter: 0, transports: ['internal'] }],
                    sessions: [{ sessionId: 'sess_p', createdAt: now, lastActiveAt: now }]
                },
                pwonly: {
                    username: 'PwOnly',
                    userId: 'uid_pwonly',
                    passwordHash,
                    passkeys: [],
                    sessions: [{ sessionId: 'sess_w', createdAt: now, lastActiveAt: now }]
                }
            }
        });

        const passkeyOptsHandler = getRouteStack(authReauthRoutes, 'post', '/reauth/passkey-options').at(-1);
        const passkeyVerifyHandler = getRouteStack(authReauthRoutes, 'post', '/reauth/passkey-verify').at(-1);
        const passwordReauthHandler = getRouteStack(authReauthRoutes, 'post', '/reauth/password').at(-1);

        await withStubDb(stubDb, async () => {
            // Invalid scope rejected
            const badScope = await runStack([passkeyOptsHandler], {
                authUser: { username: 'PassOnly', userId: 'uid_passonly', sid: 'sess_p' },
                body: { scope: 'restoreBackup' }
            });
            assert.equal(badScope.statusCode, 400);

            // Account without passkeys gets reauthNoPasskey
            const noPasskey = await runStack([passkeyOptsHandler], {
                authUser: { username: 'PwOnly', userId: 'uid_pwonly', sid: 'sess_w' },
                body: { scope: 'deleteAccount' }
            });
            assert.equal(noPasskey.statusCode, 400);
            assert.equal(noPasskey.body.reason, 'reauthNoPasskey');

            // Account with passkey receives userVerification='required' options
            const pkOpts = await runStack([passkeyOptsHandler], {
                authUser: { username: 'PassOnly', userId: 'uid_passonly', sid: 'sess_p' },
                headers: { origin: 'https://clashcalc.com' },
                body: { scope: 'setPassword' }
            });
            assert.equal(pkOpts.statusCode, 200);
            assert.equal(pkOpts.body.options.userVerification, 'required');
            assert.ok(pkOpts.body.challengeId.startsWith('reauth_'));

            // Cross-flow challengeId rejected on passkey-verify
            const crossChallenge = await runStack([passkeyVerifyHandler], {
                authUser: { username: 'PassOnly', userId: 'uid_passonly', sid: 'sess_p' },
                body: { challengeId: 'login_fake', scope: 'setPassword', assertionResponse: { id: 'cred_1' } }
            });
            assert.equal(crossChallenge.statusCode, 400);

            // Password reauth: passkey-only account returns noPasswordSet
            const noPwRes = await runStack([passwordReauthHandler], {
                authUser: { username: 'PassOnly', userId: 'uid_passonly', sid: 'sess_p' },
                body: { scope: 'addPasskey', password: 'CorrectHorseBattery1!' }
            });
            assert.equal(noPwRes.statusCode, 400);
            assert.equal(noPwRes.body.reason, 'noPasswordSet');

            // Password reauth: wrong password returns 401 invalidCurrentPassword
            const wrongPwRes = await runStack([passwordReauthHandler], {
                authUser: { username: 'PwOnly', userId: 'uid_pwonly', sid: 'sess_w' },
                body: { scope: 'addPasskey', password: 'WrongPassword!' }
            });
            assert.equal(wrongPwRes.statusCode, 401);
            assert.equal(wrongPwRes.body.reason, 'invalidCurrentPassword');

            // Password reauth: correct password returns single-use reauthToken
            const validPwRes = await runStack([passwordReauthHandler], {
                authUser: { username: 'PwOnly', userId: 'uid_pwonly', sid: 'sess_w' },
                body: { scope: 'addPasskey', password: 'CorrectHorseBattery1!' }
            });
            assert.equal(validPwRes.statusCode, 200);
            assert.equal(validPwRes.body.method, 'password');
            assert.equal(validPwRes.body.scope, 'addPasskey');

            const verified = await verifyAndConsumeReauthToken(
                validPwRes.body.reauthToken,
                { username: 'PwOnly', userId: 'uid_pwonly', sid: 'sess_w' },
                'addPasskey',
                stubDb
            );
            assert.equal(verified.valid, true);
        });
    });

    test('sensitive route stacks block requests missing valid X-Reauth-Token with 403 reauthRequired', async () => {
        const now = Date.now();
        const passwordHash = await bcrypt.hash('ValidPass123!', 4);
        const stubDb = createStubFirestore({
            accounts: {
                tester: {
                    username: 'Tester',
                    userId: 'uid_tester_1',
                    passwordHash,
                    passkeys: [{ credentialID: 'cred_t1', publicKey: 'AQID', counter: 0, transports: ['internal'] }],
                    sessions: [{ sessionId: 'sess_t1', createdAt: now, lastActiveAt: now }]
                }
            }
        });
        const authUser = { username: 'Tester', userId: 'uid_tester_1', sid: 'sess_t1' };

        const guardedRoutes = [
            { router: authRoutes, method: /** @type {const} */ ('delete'), path: '/account', body: {} },
            { router: authPasswordRoutes, method: /** @type {const} */ ('post'), path: '/password/set', body: { newPassword: 'NewPassword123!' } },
            { router: authPasswordRoutes, method: /** @type {const} */ ('post'), path: '/password/remove', body: {} },
            { router: authPasskeyRoutes, method: /** @type {const} */ ('post'), path: '/passkey/add-options', body: {} },
            { router: authPasskeyRoutes, method: /** @type {const} */ ('delete'), path: '/passkeys/:credentialId', body: {}, params: { credentialId: 'cred_t1' } },
            { router: authSessionRoutes, method: /** @type {const} */ ('post'), path: '/pairing/token', body: {} }
        ];

        await withStubDb(stubDb, async () => {
            for (const entry of guardedRoutes) {
                const stack = getRouteStack(entry.router, entry.method, entry.path);
                const res = await runStack(stack, {
                    authUser,
                    headers: {},
                    body: entry.body,
                    params: entry.params || {}
                });
                assert.equal(res.statusCode, 403, `${entry.method.toUpperCase()} ${entry.path} should enforce step-up`);
                assert.equal(res.body.reason, 'reauthRequired');
            }

            // add-verify rejects challenge without reauthVerified === true
            await setEphemeralChallenge('add_tester', {
                challenge: 'ch_123',
                userId: 'uid_tester_1',
                username: 'Tester',
                expiresAt: Date.now() + 60_000
            }, stubDb);

            const addVerifyHandler = getRouteStack(authPasskeyRoutes, 'post', '/passkey/add-verify').at(-1);
            const unverifiedAdd = await runStack([addVerifyHandler], {
                authUser,
                headers: {},
                body: { attestationResponse: {} }
            });
            assert.equal(unverifiedAdd.statusCode, 403);
            assert.equal(unverifiedAdd.body.reason, 'reauthRequired');
        });
    });

    test('password/remove accepts valid X-Reauth-Token without requiring inline currentPassword', async () => {
        const now = Date.now();
        const passwordHash = await bcrypt.hash('ValidPass123!', 4);
        const stubDb = createStubFirestore({
            accounts: {
                tester: {
                    username: 'Tester',
                    userId: 'uid_tester_pwrm',
                    passwordHash,
                    passkeys: [{ credentialID: 'cred_t1', publicKey: 'AQID', counter: 0, transports: ['internal'] }],
                    sessions: [{ sessionId: 'sess_pwrm', createdAt: now, lastActiveAt: now }]
                }
            }
        });
        const authUser = { username: 'Tester', userId: 'uid_tester_pwrm', sid: 'sess_pwrm' };

        await withStubDb(stubDb, async () => {
            const { reauthToken } = await generateReauthToken({
                ...authUser,
                method: 'passkey',
                scope: 'removePassword'
            }, stubDb);

            const removeHandler = getRouteStack(authPasswordRoutes, 'post', '/password/remove').at(-1);
            const res = await runStack([removeHandler], {
                authUser,
                headers: { 'x-reauth-token': reauthToken },
                body: {}
            });

            assert.equal(res.statusCode, 200);
            assert.equal(res.body.success, true);
            const updatedDoc = await stubDb.collection('accounts').doc('tester').get();
            assert.equal(updatedDoc.data().passwordHash, null);
        });
    });

    test('userDataRoutes enforces step-up on authenticated resets and deletes while allowing normal saves and guest resets', async () => {
        const now = Date.now();
        const validIso = new Date(now).toISOString();
        const authedUserId = '11111111-1111-4111-8111-111111111111';
        const guestUserId = '22222222-2222-4222-8222-222222222222';
        const stubDb = createStubFirestore({
            accounts: {
                authedchief: {
                    username: 'AuthedChief',
                    userId: authedUserId,
                    sessions: [{ sessionId: 'sess_u1', createdAt: now, lastActiveAt: now }]
                }
            },
            userStates: {
                [authedUserId]: {
                    appVersion: '3.3.0',
                    authRequired: true,
                    ownerAccount: 'authed',
                    stateResetEpoch: 100
                },
                [guestUserId]: {
                    appVersion: '3.3.0',
                    authRequired: false,
                    stateResetEpoch: 100
                }
            }
        });

        const authUser = { username: 'AuthedChief', userId: authedUserId, sid: 'sess_u1' };
        const saveHandler = getRouteStack(userDataRoutes, 'post', '/save').at(-1);
        const deleteHandler = getRouteStack(userDataRoutes, 'delete', '/delete/:userId').at(-1);

        await withStubDb(stubDb, async () => {
            // 1. Authenticated normal save (no stateResetEpoch bump) works without X-Reauth-Token
            const normalSaveRes = await runStack([saveHandler], {
                authUser,
                headers: { 'x-app-version': '3.3.0', host: 'clashcalc.com' },
                body: {
                    userId: authedUserId,
                    data: {
                        appVersion: '3.3.0',
                        savedPlayerTags: ['8PJYGUJC'],
                        allPlayersData: {},
                        uiSettings: {},
                        timestamp: validIso
                    }
                }
            });
            assert.equal(normalSaveRes.statusCode, 200);

            // 2. Authenticated village reset (stateResetEpoch bump) without X-Reauth-Token -> 403 reauthRequired
            const blockedResetRes = await runStack([saveHandler], {
                authUser,
                headers: { 'x-app-version': '3.3.0', host: 'clashcalc.com' },
                body: {
                    userId: authedUserId,
                    data: {
                        appVersion: '3.3.0',
                        savedPlayerTags: ['DEFAULT0'],
                        allPlayersData: {},
                        stateResetEpoch: 500,
                        uiSettings: { stateResetEpoch: 500 },
                        timestamp: validIso
                    }
                }
            });
            assert.equal(blockedResetRes.statusCode, 403);
            assert.equal(blockedResetRes.body.reason, 'reauthRequired');
            assert.equal(blockedResetRes.body.scope, 'resetVillageData');

            // 3. Authenticated village reset WITH valid X-Reauth-Token -> 200
            const { reauthToken: resetToken } = await generateReauthToken({
                ...authUser,
                method: 'passkey',
                scope: 'resetVillageData'
            }, stubDb);
            const allowedResetRes = await runStack([saveHandler], {
                authUser,
                headers: {
                    'x-app-version': '3.3.0',
                    host: 'clashcalc.com',
                    'x-reauth-token': resetToken
                },
                body: {
                    userId: authedUserId,
                    data: {
                        appVersion: '3.3.0',
                        savedPlayerTags: ['DEFAULT0'],
                        allPlayersData: {},
                        stateResetEpoch: 500,
                        uiSettings: { stateResetEpoch: 500 },
                        timestamp: validIso
                    }
                }
            });
            assert.equal(allowedResetRes.statusCode, 200);

            // 4. Guest village reset works without X-Reauth-Token
            const guestResetRes = await runStack([saveHandler], {
                authUser: null,
                headers: { 'x-app-version': '3.3.0', host: 'clashcalc.com' },
                body: {
                    userId: guestUserId,
                    data: {
                        appVersion: '3.3.0',
                        savedPlayerTags: ['8PJYGUJC'],
                        allPlayersData: {},
                        stateResetEpoch: 500,
                        uiSettings: { stateResetEpoch: 500 },
                        timestamp: validIso
                    }
                }
            });
            assert.equal(guestResetRes.statusCode, 200);

            // 5. Authenticated DELETE /delete/:userId without X-Reauth-Token -> 403 reauthRequired
            const blockedDeleteRes = await runStack([deleteHandler], {
                authUser,
                headers: { host: 'clashcalc.com' },
                params: { userId: authedUserId }
            });
            assert.equal(blockedDeleteRes.statusCode, 403);
            assert.equal(blockedDeleteRes.body.reason, 'reauthRequired');
            assert.equal(blockedDeleteRes.body.scope, 'deleteUserData');

            // 6. Authenticated DELETE /delete/:userId WITH valid X-Reauth-Token -> 200
            const { reauthToken: deleteDataToken } = await generateReauthToken({
                ...authUser,
                method: 'password',
                scope: 'deleteUserData'
            }, stubDb);
            const allowedDeleteRes = await runStack([deleteHandler], {
                authUser,
                headers: { host: 'clashcalc.com', 'x-reauth-token': deleteDataToken },
                params: { userId: authedUserId }
            });
            assert.equal(allowedDeleteRes.statusCode, 200);

            // 7. Guest DELETE /delete/:userId works without X-Reauth-Token
            const guestDeleteRes = await runStack([deleteHandler], {
                authUser: null,
                headers: { host: 'clashcalc.com' },
                params: { userId: guestUserId }
            });
            assert.equal(guestDeleteRes.statusCode, 200);
        });
    });

    test('maybeIssuePairReauthToken mints single-use pairDevice token only when explicitly requested', async () => {
        const ctx = { username: 'Chief', userId: 'uid_pair_sso', sid: 'sess_sso', method: /** @type {const} */ ('passkey') };

        const omitted = await maybeIssuePairReauthToken({ body: {} }, ctx, null);
        assert.deepEqual(omitted, {});

        const issued = await maybeIssuePairReauthToken({ body: { issuePairReauth: true } }, ctx, null);
        assert.equal(typeof issued.pairReauthToken, 'string');

        const verified = await verifyAndConsumeReauthToken(issued.pairReauthToken, ctx, 'pairDevice', null);
        assert.equal(verified.valid, true);
        assert.equal(verified.scope, 'pairDevice');

        const replayed = await verifyAndConsumeReauthToken(issued.pairReauthToken, ctx, 'pairDevice', null);
        assert.equal(replayed.valid, false);
    });

    test('5-minute session grace window authorizes non-deletion actions after explicit step-up while Delete Account always ignores timer', async () => {
        assert.equal(AUTH_CONSTANTS.REAUTH_WINDOW_MS, 5 * 60 * 1000);

        const now = Date.now();
        const passwordHash = await bcrypt.hash('GracePass123!', 4);
        const authedUserId = '33333333-3333-4333-8333-333333333333';
        const stubDb = createStubFirestore({
            accounts: {
                gracechief: {
                    username: 'GraceChief',
                    userId: authedUserId,
                    avatar: 'archer',
                    passwordHash,
                    passkeys: [{ credentialID: 'cred_grace_1', publicKey: 'AQID', counter: 0, transports: ['internal'] }],
                    sessions: [{ sessionId: 'sess_g1', createdAt: now - 10_000, lastActiveAt: now - 10_000 }]
                }
            },
            userStates: {
                [authedUserId]: {
                    appVersion: '3.3.0',
                    authRequired: true,
                    ownerAccount: 'gracechief',
                    stateResetEpoch: 10
                }
            }
        });

        const authUser = { username: 'GraceChief', userId: authedUserId, sid: 'sess_g1' };
        const getAccountHandler = getRouteStack(authRoutes, 'get', '/account').at(-1);
        const passwordReauthHandler = getRouteStack(authReauthRoutes, 'post', '/reauth/password').at(-1);
        const addOptsMiddleware = getRouteStack(authPasskeyRoutes, 'post', '/passkey/add-options');
        const removePwHandler = getRouteStack(authPasswordRoutes, 'post', '/password/remove').at(-1);
        const saveHandler = getRouteStack(userDataRoutes, 'post', '/save').at(-1);
        const deleteAccountStack = getRouteStack(authRoutes, 'delete', '/account');
        const deleteUserDataHandler = getRouteStack(userDataRoutes, 'delete', '/delete/:userId').at(-1);

        await withStubDb(stubDb, async () => {
            // 1. Sessions without lastReauthAt (e.g. QR-claimed session) report 0 grace remaining, while
            // regular credentialed web sign-in/registration stamps lastReauthAt via createSessionRecord(..., { withReauthGrace: true })
            const claimedSession = createSessionRecord({ headers: {}, ip: '127.0.0.1' }, 'sess_claim_only');
            assert.equal(claimedSession.lastReauthAt, undefined);
            const webLoginSession = createSessionRecord({ headers: {}, ip: '127.0.0.1' }, 'sess_web_login', { withReauthGrace: true });
            assert.equal(typeof webLoginSession.lastReauthAt, 'number');

            const loginHandler = getRouteStack(authRoutes, 'post', '/login-password').at(-1);
            const loginRes = await runStack([loginHandler], {
                headers: {},
                ip: '127.0.0.1',
                body: { username: 'GraceChief', password: 'GracePass123!' }
            });
            assert.equal(loginRes.statusCode, 200);
            assert.equal(loginRes.body.reauthGraceRemainingMs, AUTH_CONSTANTS.REAUTH_WINDOW_MS);

            // Reset sessions back to clean un-verified sess_g1 before explicit reauth check
            await stubDb.collection('accounts').doc('gracechief').update({
                sessions: [{ sessionId: 'sess_g1', createdAt: now - 10_000, lastActiveAt: now - 10_000 }]
            });
            const beforeAccount = await runStack([getAccountHandler], { authUser, headers: {} });
            assert.equal(beforeAccount.statusCode, 200);
            assert.equal(beforeAccount.body.reauthGraceRemainingMs, 0);

            // 2. Explicit password step-up verification stamps lastReauthAt on the active session
            const reauthRes = await runStack([passwordReauthHandler], {
                authUser,
                headers: {},
                body: { scope: 'pairDevice', password: 'GracePass123!' }
            });
            assert.equal(reauthRes.statusCode, 200);
            assert.equal(reauthRes.body.reauthGraceRemainingMs, AUTH_CONSTANTS.REAUTH_WINDOW_MS);

            const midAccount = await runStack([getAccountHandler], { authUser, headers: {} });
            assert.equal(midAccount.statusCode, 200);
            assert.ok(midAccount.body.reauthGraceRemainingMs > 0);
            assert.ok(midAccount.body.reauthGraceRemainingMs <= AUTH_CONSTANTS.REAUTH_WINDOW_MS);

            // 3. Consecutive non-deletion actions succeed without an X-Reauth-Token header within 5 min
            const addPasskeyOk = await runStack(addOptsMiddleware, { authUser, headers: {}, body: {} });
            assert.equal(addPasskeyOk.statusCode, 200);

            const resetOk = await runStack([saveHandler], {
                authUser,
                headers: { 'x-app-version': '3.3.0', host: 'clashcalc.com' },
                body: {
                    userId: authedUserId,
                    data: {
                        appVersion: '3.3.0',
                        savedPlayerTags: ['DEFAULT0'],
                        allPlayersData: {},
                        stateResetEpoch: 25,
                        uiSettings: { stateResetEpoch: 25 },
                        timestamp: new Date().toISOString()
                    }
                }
            });
            assert.equal(resetOk.statusCode, 200);

            const removePwOk = await runStack([removePwHandler], { authUser, headers: {}, body: {} });
            assert.equal(removePwOk.statusCode, 200);

            // 4. An explicitly supplied invalid X-Reauth-Token must STILL be rejected even during an active grace window
            const forgedHeaderRes = await runStack(
                [requireReauth('pairDevice', { allowGraceWindow: true })],
                { authUser, headers: { 'x-reauth-token': 'forged.invalid.jwt' }, body: {} }
            );
            assert.equal(forgedHeaderRes.statusCode, 403);
            assert.equal(forgedHeaderRes.body.reason, 'reauthRequired');

            // 5. Delete Account & Delete Cloud User Data ALWAYS ignore the grace window and reject 403 without a fresh token
            const deleteBlocked = await runStack(deleteAccountStack, { authUser, headers: {}, body: {} });
            assert.equal(deleteBlocked.statusCode, 403);
            assert.equal(deleteBlocked.body.reason, 'reauthRequired');
            assert.equal(deleteBlocked.body.scope, 'deleteAccount');

            const deleteDataBlocked = await runStack([deleteUserDataHandler], {
                authUser,
                headers: { host: 'clashcalc.com' },
                params: { userId: authedUserId }
            });
            assert.equal(deleteDataBlocked.statusCode, 403);
            assert.equal(deleteDataBlocked.body.scope, 'deleteUserData');

            // 6. Expired grace window (> 5 min) rejects non-deletion action again and reports 0 on GET /account
            const accDoc = await stubDb.collection('accounts').doc('gracechief').get();
            const expiredSessions = accDoc.data().sessions.map(s => ({
                ...s,
                lastReauthAt: Date.now() - AUTH_CONSTANTS.REAUTH_WINDOW_MS - 1000
            }));
            await stubDb.collection('accounts').doc('gracechief').update({ sessions: expiredSessions });

            const expiredAccount = await runStack([getAccountHandler], { authUser, headers: {} });
            assert.equal(expiredAccount.body.reauthGraceRemainingMs, 0);

            const expiredAdd = await runStack(addOptsMiddleware, { authUser, headers: {}, body: {} });
            assert.equal(expiredAdd.statusCode, 403);
            assert.equal(expiredAdd.body.reason, 'reauthRequired');
        });
    });
});
