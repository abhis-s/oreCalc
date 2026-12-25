const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const express = require('express');

const { AUTH_CONSTANTS, SERVER_CONSTANTS } = require('../constants.js');
const {
    generateToken,
    generateReauthToken,
    verifyAndConsumeReauthToken,
    maybeIssuePairReauthToken,
    setEphemeralChallenge,
    consumeEphemeralChallenge
} = require('../services/authService.js');
const { requireReauth } = require('../middleware/authMiddleware.js');
const { createSessionRecord } = require('../services/sessionService.js');
const { db } = require('../services/firebase.js');
const authRoutes = require('../routes/authRoutes.js');
const userDataRoutes = require('../routes/userDataRoutes.js');

const TEST_APP = express();
TEST_APP.set('trust proxy', true);
TEST_APP.use('/api/auth', authRoutes);
TEST_APP.use('/api/user-data', userDataRoutes);

let dispatchSeq = 0;

/**
 * Dispatches an in-memory HTTP request through the Express test app without opening network sockets.
 *
 * @param {{
 *   method: string,
 *   path: string,
 *   authUser?: { username: string, userId: string, sid?: string } | null,
 *   headers?: Record<string, string>,
 *   body?: Record<string, any>
 * }} opts
 * @returns {Promise<{ statusCode: number, body: any, headers: Map<string, any> }>}
 */
function dispatchApp({ method, path, authUser = null, headers = {}, body = {} }) {
    return new Promise((resolve, reject) => {
        const seqIp = `198.51.100.${(dispatchSeq++ % 250) + 1}`;
        const normalizedHeaders = {};
        for (const [k, v] of Object.entries(headers)) {
            normalizedHeaders[k.toLowerCase()] = v;
        }
        if (authUser && !normalizedHeaders.authorization) {
            const token = generateToken({ username: authUser.username, userId: authUser.userId }, authUser.sid);
            normalizedHeaders.authorization = `Bearer ${token}`;
        }
        if (!normalizedHeaders['x-forwarded-for']) {
            normalizedHeaders['x-forwarded-for'] = seqIp;
        }

        const req = {
            method: method.toUpperCase(),
            url: path,
            originalUrl: path,
            headers: normalizedHeaders,
            body,
            socket: { remoteAddress: '127.0.0.1' },
            unpipe: () => {},
            on: () => {},
            resume: () => {}
        };

        const responseHeaders = new Map();
        const res = {
            statusCode: 200,
            headersSent: false,
            locals: {},
            setHeader(name, value) {
                responseHeaders.set(String(name).toLowerCase(), value);
                return this;
            },
            getHeader(name) {
                return responseHeaders.get(String(name).toLowerCase());
            },
            removeHeader(name) {
                responseHeaders.delete(String(name).toLowerCase());
            },
            get(name) {
                return this.getHeader(name);
            },
            set(name, value) {
                if (typeof name === 'object' && name !== null) {
                    for (const [k, v] of Object.entries(name)) {
                        this.setHeader(k, v);
                    }
                } else {
                    this.setHeader(name, value);
                }
                return this;
            },
            header(name, value) {
                return this.set(name, value);
            },
            status(code) {
                this.statusCode = code;
                return this;
            },
            json(payload) {
                this.headersSent = true;
                resolve({ statusCode: this.statusCode, body: payload, headers: responseHeaders });
                return this;
            },
            send(payload) {
                this.headersSent = true;
                resolve({ statusCode: this.statusCode, body: payload, headers: responseHeaders });
                return this;
            },
            end(payload) {
                this.headersSent = true;
                resolve({ statusCode: this.statusCode, body: payload ?? null, headers: responseHeaders });
            }
        };

        /** @type {any} */ (TEST_APP).handle(/** @type {any} */ (req), /** @type {any} */ (res), (err) => {
            if (err) {
                reject(err);
                return;
            }
            if (!res.headersSent) {
                resolve({ statusCode: 404, body: null, headers: responseHeaders });
            }
        });
    });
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
    const prevTurnstile = process.env.TURNSTILE_SECRET_KEY;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_HOST;
    delete process.env.TURNSTILE_SECRET_KEY;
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
        if (prevTurnstile === undefined) delete process.env.TURNSTILE_SECRET_KEY;
        else process.env.TURNSTILE_SECRET_KEY = prevTurnstile;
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

    test('auth reauth routes verify password and enforce passkey/scope invariants', async () => {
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

        await withStubDb(stubDb, async () => {
            // Invalid scope rejected
            const badScope = await dispatchApp({
                method: 'POST',
                path: '/api/auth/reauth/passkey-options',
                authUser: { username: 'PassOnly', userId: 'uid_passonly', sid: 'sess_p' },
                body: { scope: 'restoreBackup' }
            });
            assert.equal(badScope.statusCode, 400);

            // Account without passkeys gets reauthNoPasskey
            const noPasskey = await dispatchApp({
                method: 'POST',
                path: '/api/auth/reauth/passkey-options',
                authUser: { username: 'PwOnly', userId: 'uid_pwonly', sid: 'sess_w' },
                body: { scope: 'deleteAccount' }
            });
            assert.equal(noPasskey.statusCode, 400);
            assert.equal(noPasskey.body.reason, 'reauthNoPasskey');

            // Account with passkey receives userVerification='required' options
            const pkOpts = await dispatchApp({
                method: 'POST',
                path: '/api/auth/reauth/passkey-options',
                authUser: { username: 'PassOnly', userId: 'uid_passonly', sid: 'sess_p' },
                headers: { origin: 'https://clashcalc.com' },
                body: { scope: 'setPassword' }
            });
            assert.equal(pkOpts.statusCode, 200);
            assert.equal(pkOpts.body.options.userVerification, 'required');
            assert.equal(pkOpts.body.options.rpId, 'clashcalc.com');
            assert.equal(pkOpts.body.options.allowCredentials[0].id, 'cred_1');
            assert.ok(pkOpts.body.challengeId.startsWith('reauth_'));

            // Cross-flow challengeId rejected on passkey-verify
            const crossChallenge = await dispatchApp({
                method: 'POST',
                path: '/api/auth/reauth/passkey-verify',
                authUser: { username: 'PassOnly', userId: 'uid_passonly', sid: 'sess_p' },
                body: { challengeId: 'login_fake', scope: 'setPassword', assertionResponse: { id: 'cred_1' } }
            });
            assert.equal(crossChallenge.statusCode, 400);

            // Password reauth: passkey-only account returns noPasswordSet
            const noPwRes = await dispatchApp({
                method: 'POST',
                path: '/api/auth/reauth/password',
                authUser: { username: 'PassOnly', userId: 'uid_passonly', sid: 'sess_p' },
                body: { scope: 'addPasskey', password: 'CorrectHorseBattery1!' }
            });
            assert.equal(noPwRes.statusCode, 400);
            assert.equal(noPwRes.body.reason, 'noPasswordSet');

            // Password reauth: wrong password returns 401 invalidCurrentPassword
            const wrongPwRes = await dispatchApp({
                method: 'POST',
                path: '/api/auth/reauth/password',
                authUser: { username: 'PwOnly', userId: 'uid_pwonly', sid: 'sess_w' },
                body: { scope: 'addPasskey', password: 'WrongPassword!' }
            });
            assert.equal(wrongPwRes.statusCode, 401);
            assert.equal(wrongPwRes.body.reason, 'invalidCurrentPassword');

            // Password reauth: correct password returns single-use reauthToken
            const validPwRes = await dispatchApp({
                method: 'POST',
                path: '/api/auth/reauth/password',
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

    test('sensitive auth routes block requests missing valid X-Reauth-Token with 403 reauthRequired', async () => {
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
            { method: 'DELETE', path: '/api/auth/account', body: {} },
            { method: 'POST', path: '/api/auth/password/set', body: { newPassword: 'NewPassword123!' } },
            { method: 'POST', path: '/api/auth/password/remove', body: {} },
            { method: 'POST', path: '/api/auth/passkey/add-options', body: {} },
            { method: 'DELETE', path: '/api/auth/passkeys/cred_t1', body: {} },
            { method: 'POST', path: '/api/auth/pairing/token', body: {} }
        ];

        await withStubDb(stubDb, async () => {
            for (const entry of guardedRoutes) {
                const res = await dispatchApp({
                    method: entry.method,
                    path: entry.path,
                    authUser,
                    body: entry.body
                });
                assert.equal(res.statusCode, 403, `${entry.method} ${entry.path} should enforce step-up`);
                assert.equal(res.body.reason, 'reauthRequired');
            }

            // add-verify rejects challenge without reauthVerified === true
            await setEphemeralChallenge('add_tester', {
                challenge: 'ch_123',
                userId: 'uid_tester_1',
                username: 'Tester',
                expiresAt: Date.now() + 60_000
            }, stubDb);

            const unverifiedAdd = await dispatchApp({
                method: 'POST',
                path: '/api/auth/passkey/add-verify',
                authUser,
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

            const res = await dispatchApp({
                method: 'POST',
                path: '/api/auth/password/remove',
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
        const minVer = SERVER_CONSTANTS.MIN_SUPPORTED_APP_VERSION;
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
                    appVersion: minVer,
                    authRequired: true,
                    ownerAccount: 'authed',
                    stateResetEpoch: 100
                },
                [guestUserId]: {
                    appVersion: minVer,
                    authRequired: false,
                    stateResetEpoch: 100
                }
            }
        });

        const authUser = { username: 'AuthedChief', userId: authedUserId, sid: 'sess_u1' };

        await withStubDb(stubDb, async () => {
            // 1. Authenticated normal save (no stateResetEpoch bump) works without X-Reauth-Token
            const normalSaveRes = await dispatchApp({
                method: 'POST',
                path: '/api/user-data/save',
                authUser,
                headers: { 'x-app-version': minVer, host: 'clashcalc.com' },
                body: {
                    userId: authedUserId,
                    data: {
                        appVersion: minVer,
                        savedPlayerTags: ['8PJYGUJC'],
                        allPlayersData: {},
                        uiSettings: {},
                        timestamp: validIso
                    }
                }
            });
            assert.equal(normalSaveRes.statusCode, 200);

            // 2. Authenticated village reset (stateResetEpoch bump) without X-Reauth-Token -> 403 reauthRequired
            const blockedResetRes = await dispatchApp({
                method: 'POST',
                path: '/api/user-data/save',
                authUser,
                headers: { 'x-app-version': minVer, host: 'clashcalc.com' },
                body: {
                    userId: authedUserId,
                    data: {
                        appVersion: minVer,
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
            const allowedResetRes = await dispatchApp({
                method: 'POST',
                path: '/api/user-data/save',
                authUser,
                headers: {
                    'x-app-version': minVer,
                    host: 'clashcalc.com',
                    'x-reauth-token': resetToken
                },
                body: {
                    userId: authedUserId,
                    data: {
                        appVersion: minVer,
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
            const guestResetRes = await dispatchApp({
                method: 'POST',
                path: '/api/user-data/save',
                headers: { 'x-app-version': minVer, host: 'clashcalc.com' },
                body: {
                    userId: guestUserId,
                    data: {
                        appVersion: minVer,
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
            const blockedDeleteRes = await dispatchApp({
                method: 'DELETE',
                path: `/api/user-data/delete/${authedUserId}`,
                authUser,
                headers: { host: 'clashcalc.com' }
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
            const allowedDeleteRes = await dispatchApp({
                method: 'DELETE',
                path: `/api/user-data/delete/${authedUserId}`,
                authUser,
                headers: { host: 'clashcalc.com', 'x-reauth-token': deleteDataToken }
            });
            assert.equal(allowedDeleteRes.statusCode, 200);

            // 7. Guest DELETE /delete/:userId works without X-Reauth-Token
            const guestDeleteRes = await dispatchApp({
                method: 'DELETE',
                path: `/api/user-data/delete/${guestUserId}`,
                headers: { host: 'clashcalc.com' }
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

    test('web login stamps 5-minute grace window whereas QR pairing claims omit it', async () => {
        assert.equal(AUTH_CONSTANTS.REAUTH_WINDOW_MS, 5 * 60 * 1000);

        const claimedSession = createSessionRecord({ headers: {}, ip: '127.0.0.1' }, 'sess_claim_only');
        assert.equal(claimedSession.lastReauthAt, undefined);
        const webLoginSession = createSessionRecord({ headers: {}, ip: '127.0.0.1' }, 'sess_web_login', { withReauthGrace: true });
        assert.equal(typeof webLoginSession.lastReauthAt, 'number');

        const now = Date.now();
        const passwordHash = await bcrypt.hash('GracePass123!', 4);
        const stubDb = createStubFirestore({
            accounts: {
                gracechief: {
                    username: 'GraceChief',
                    userId: '33333333-3333-4333-8333-333333333333',
                    avatar: 'archer',
                    passwordHash,
                    passkeys: [],
                    sessions: [{ sessionId: 'sess_g1', createdAt: now - 10_000, lastActiveAt: now - 10_000 }]
                }
            }
        });

        await withStubDb(stubDb, async () => {
            const loginRes = await dispatchApp({
                method: 'POST',
                path: '/api/auth/login-password',
                body: { username: 'GraceChief', password: 'GracePass123!' }
            });
            assert.equal(loginRes.statusCode, 200);
            assert.equal(loginRes.body.reauthGraceRemainingMs, AUTH_CONSTANTS.REAUTH_WINDOW_MS);
        });
    });

    test('explicit step-up activates grace across non-deletion routes while rejecting forged X-Reauth-Token headers', async () => {
        const now = Date.now();
        const minVer = SERVER_CONSTANTS.MIN_SUPPORTED_APP_VERSION;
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
                    appVersion: minVer,
                    authRequired: true,
                    ownerAccount: 'gracechief',
                    stateResetEpoch: 10
                }
            }
        });
        const authUser = { username: 'GraceChief', userId: authedUserId, sid: 'sess_g1' };

        await withStubDb(stubDb, async () => {
            const beforeAccount = await dispatchApp({ method: 'GET', path: '/api/auth/account', authUser });
            assert.equal(beforeAccount.statusCode, 200);
            assert.equal(beforeAccount.body.reauthGraceRemainingMs, 0);

            const reauthRes = await dispatchApp({
                method: 'POST',
                path: '/api/auth/reauth/password',
                authUser,
                body: { scope: 'pairDevice', password: 'GracePass123!' }
            });
            assert.equal(reauthRes.statusCode, 200);
            assert.equal(reauthRes.body.reauthGraceRemainingMs, AUTH_CONSTANTS.REAUTH_WINDOW_MS);

            const midAccount = await dispatchApp({ method: 'GET', path: '/api/auth/account', authUser });
            assert.equal(midAccount.statusCode, 200);
            assert.ok(midAccount.body.reauthGraceRemainingMs > 0);
            assert.ok(midAccount.body.reauthGraceRemainingMs <= AUTH_CONSTANTS.REAUTH_WINDOW_MS);

            // Consecutive non-deletion actions succeed without an X-Reauth-Token header within 5 min
            const addPasskeyOk = await dispatchApp({ method: 'POST', path: '/api/auth/passkey/add-options', authUser });
            assert.equal(addPasskeyOk.statusCode, 200);

            const resetOk = await dispatchApp({
                method: 'POST',
                path: '/api/user-data/save',
                authUser,
                headers: { 'x-app-version': minVer, host: 'clashcalc.com' },
                body: {
                    userId: authedUserId,
                    data: {
                        appVersion: minVer,
                        savedPlayerTags: ['DEFAULT0'],
                        allPlayersData: {},
                        stateResetEpoch: 25,
                        uiSettings: { stateResetEpoch: 25 },
                        timestamp: new Date().toISOString()
                    }
                }
            });
            assert.equal(resetOk.statusCode, 200);

            const removePwOk = await dispatchApp({ method: 'POST', path: '/api/auth/password/remove', authUser });
            assert.equal(removePwOk.statusCode, 200);

            // Explicitly supplied invalid X-Reauth-Token must still fail even during active grace window
            let nextCalled = false;
            const forgedMiddleware = requireReauth('pairDevice', { allowGraceWindow: true });
            const forgedRes = await new Promise((resolve) => {
                const resMock = {
                    statusCode: 200,
                    status(code) { this.statusCode = code; return this; },
                    json(body) { resolve({ statusCode: this.statusCode, body }); }
                };
                forgedMiddleware(
                    /** @type {any} */ ({ authUser, headers: { 'x-reauth-token': 'forged.invalid.jwt' } }),
                    /** @type {any} */ (resMock),
                    () => { nextCalled = true; }
                );
            });
            assert.equal(nextCalled, false);
            assert.equal(forgedRes.statusCode, 403);
            assert.equal(forgedRes.body.reason, 'reauthRequired');
        });
    });

    test('account deletion and cloud erasure ignore active grace window and expired grace rejects non-deletion routes', async () => {
        const now = Date.now();
        const authedUserId = '33333333-3333-4333-8333-333333333333';
        const stubDb = createStubFirestore({
            accounts: {
                gracechief: {
                    username: 'GraceChief',
                    userId: authedUserId,
                    avatar: 'archer',
                    passkeys: [{ credentialID: 'cred_grace_1', publicKey: 'AQID', counter: 0, transports: ['internal'] }],
                    sessions: [{ sessionId: 'sess_g1', createdAt: now - 10_000, lastActiveAt: now - 10_000, lastReauthAt: now }]
                }
            },
            userStates: {
                [authedUserId]: {
                    appVersion: SERVER_CONSTANTS.MIN_SUPPORTED_APP_VERSION,
                    authRequired: true,
                    ownerAccount: 'gracechief',
                    stateResetEpoch: 10
                }
            }
        });
        const authUser = { username: 'GraceChief', userId: authedUserId, sid: 'sess_g1' };

        await withStubDb(stubDb, async () => {
            // Active grace window still blocks destructive deletion endpoints
            const deleteBlocked = await dispatchApp({ method: 'DELETE', path: '/api/auth/account', authUser });
            assert.equal(deleteBlocked.statusCode, 403);
            assert.equal(deleteBlocked.body.reason, 'reauthRequired');
            assert.equal(deleteBlocked.body.scope, 'deleteAccount');

            const deleteDataBlocked = await dispatchApp({
                method: 'DELETE',
                path: `/api/user-data/delete/${authedUserId}`,
                authUser,
                headers: { host: 'clashcalc.com' }
            });
            assert.equal(deleteDataBlocked.statusCode, 403);
            assert.equal(deleteDataBlocked.body.scope, 'deleteUserData');

            // Expired grace window (> REAUTH_WINDOW_MS) resets grace to 0 and rejects non-deletion action
            await stubDb.collection('accounts').doc('gracechief').update({
                sessions: [{
                    sessionId: 'sess_g1',
                    createdAt: now - 10_000,
                    lastActiveAt: now - 10_000,
                    lastReauthAt: Date.now() - AUTH_CONSTANTS.REAUTH_WINDOW_MS - 1000
                }]
            });

            const expiredAccount = await dispatchApp({ method: 'GET', path: '/api/auth/account', authUser });
            assert.equal(expiredAccount.body.reauthGraceRemainingMs, 0);

            const expiredAdd = await dispatchApp({ method: 'POST', path: '/api/auth/passkey/add-options', authUser });
            assert.equal(expiredAdd.statusCode, 403);
            assert.equal(expiredAdd.body.reason, 'reauthRequired');
        });
    });
});
