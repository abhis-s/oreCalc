const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const {
    MAX_BAN_REASON_LENGTH,
    normalizeBanReason,
    getUuidBan,
    buildBannedResponse,
    rejectBannedUuid
} = require('../services/banService.js');
const { validateAuthSession } = require('../middleware/authMiddleware.js');
const { db } = require('../services/firebase.js');

/**
 * Creates a minimal in-memory Firestore stub supporting collection/doc lookups.
 *
 * @param {{ accounts?: Record<string, any>, bannedUuids?: Record<string, any>, throwOnBanned?: boolean }} seed
 */
function createMockDb(seed = {}) {
    const accounts = seed.accounts || {};
    const bannedUuids = seed.bannedUuids || {};

    return {
        collection: (name) => ({
            doc: (id) => ({
                get: async () => {
                    if (name === 'bannedUuids') {
                        if (seed.throwOnBanned) {
                            throw new Error('Firestore unavailable');
                        }
                        if (!Object.hasOwn(bannedUuids, id)) {
                            return { exists: false, data: () => null };
                        }
                        return { exists: true, data: () => bannedUuids[id] };
                    }
                    if (name === 'accounts') {
                        if (!Object.hasOwn(accounts, id)) {
                            return { exists: false, data: () => null };
                        }
                        return { exists: true, data: () => accounts[id] };
                    }
                    return { exists: false, data: () => null };
                }
            })
        })
    };
}

/**
 * Creates a lightweight Express response recorder.
 */
function createMockRes() {
    /** @type {{ statusCode: number | null, body: any }} */
    const state = { statusCode: null, body: null };
    return {
        state,
        status(code) {
            state.statusCode = code;
            return this;
        },
        json(payload) {
            state.body = payload;
            return this;
        }
    };
}

describe('banService', () => {
    test('normalizeBanReason collapses newlines, trims, and enforces max length', () => {
        assert.equal(normalizeBanReason(null), '');
        assert.equal(normalizeBanReason('  spam\r\nabuse  '), 'spam abuse');
        assert.equal(normalizeBanReason('x'.repeat(MAX_BAN_REASON_LENGTH + 50)).length, MAX_BAN_REASON_LENGTH);
    });

    test('getUuidBan returns unbanned for invalid IDs, missing docs, and non-true flags', async () => {
        const mockDb = createMockDb({
            bannedUuids: {
                'valid-unbanned-id-1': { banned: false, reason: 'old note' },
                'valid-malformed-id-2': { reason: 'missing flag' },
                'valid-banned-id-0001': { banned: true, reason: 'Repeated abuse' },
                'valid-banned-id-0002': { banned: true }
            }
        });

        assert.deepEqual(await getUuidBan('short', mockDb), { banned: false, reason: '' });
        assert.deepEqual(await getUuidBan(null, mockDb), { banned: false, reason: '' });
        assert.deepEqual(await getUuidBan('valid-missing-id-0000', mockDb), { banned: false, reason: '' });
        assert.deepEqual(await getUuidBan('valid-unbanned-id-1', mockDb), { banned: false, reason: '' });
        assert.deepEqual(await getUuidBan('valid-malformed-id-2', mockDb), { banned: false, reason: '' });
        assert.deepEqual(await getUuidBan('valid-banned-id-0001', mockDb), { banned: true, reason: 'Repeated abuse' });
        assert.deepEqual(await getUuidBan('valid-banned-id-0002', mockDb), { banned: true, reason: '' });
    });

    test('buildBannedResponse sets scope, reason omission, and support contact', () => {
        const accountNoReason = buildBannedResponse('account');
        assert.equal(accountNoReason.reason, 'accountBanned');
        assert.equal(accountNoReason.bannedScope, 'account');
        assert.equal(Object.hasOwn(accountNoReason, 'banReason'), false);
        assert.equal(Object.hasOwn(accountNoReason, 'bannedUserId'), false);
        assert.equal(typeof accountNoReason.message, 'string');
        assert.ok(accountNoReason.message.length > 0);

        const uuidWithReason = buildBannedResponse('uuid', '  Automated scraping  ', 'banned-uuid-12345678');
        assert.equal(uuidWithReason.reason, 'accountBanned');
        assert.equal(uuidWithReason.bannedScope, 'uuid');
        assert.equal(uuidWithReason.banReason, 'Automated scraping');
        assert.equal(uuidWithReason.bannedUserId, 'banned-uuid-12345678');
        assert.equal(typeof uuidWithReason.message, 'string');
        assert.ok(uuidWithReason.message.length > 0);

        const invalidUidOmitted = buildBannedResponse('uuid', '', 'short');
        assert.equal(Object.hasOwn(invalidUidOmitted, 'bannedUserId'), false);
    });

    test('validateAuthSession blocks banned accounts and banned UUIDs with HTTP 403', async () => {
        const now = Date.now();
        const activeSession = [{ sessionId: 'sess_live', createdAt: now - 1000, lastActiveAt: now }];
        const mockDb = createMockDb({
            accounts: {
                cleanuser: { sessions: activeSession },
                bannedacc: { banned: true, banReason: 'ToS violation', sessions: activeSession }
            },
            bannedUuids: {
                'banned-uuid-12345678': { banned: true, reason: 'Abuse' }
            }
        });
        const notDeleted = async () => false;

        const cleanRes = await validateAuthSession(
            { username: 'cleanuser', userId: 'clean-uuid-12345678', sid: 'sess_live' },
            mockDb,
            notDeleted
        );
        assert.equal(cleanRes.valid, true);

        const accountBanRes = await validateAuthSession(
            { username: 'bannedacc', userId: 'clean-uuid-12345678', sid: 'sess_live' },
            mockDb,
            notDeleted
        );
        assert.equal(accountBanRes.valid, false);
        assert.equal(accountBanRes.status, 403);
        assert.equal(accountBanRes.reason, 'accountBanned');
        assert.equal(accountBanRes.bannedScope, 'account');
        assert.equal(accountBanRes.banReason, 'ToS violation');
        assert.equal(accountBanRes.bannedUserId, 'clean-uuid-12345678');

        const uuidBanRes = await validateAuthSession(
            { username: 'cleanuser', userId: 'banned-uuid-12345678', sid: 'sess_live' },
            mockDb,
            notDeleted
        );
        assert.equal(uuidBanRes.valid, false);
        assert.equal(uuidBanRes.status, 403);
        assert.equal(uuidBanRes.reason, 'accountBanned');
        assert.equal(uuidBanRes.bannedScope, 'uuid');
        assert.equal(uuidBanRes.banReason, 'Abuse');
        assert.equal(uuidBanRes.bannedUserId, 'banned-uuid-12345678');
    });

    test('rejectBannedUuid allows unbanned or anonymous callers, blocks banned UUIDs, and fails closed', async () => {
        const originalCollection = db.collection;
        const dbAny = /** @type {any} */ (db);
        try {
            // Anonymous caller without UUID passes without touching Firestore
            let nextCalled = false;
            const anonRes = /** @type {any} */ (createMockRes());
            await rejectBannedUuid(/** @type {any} */ ({ headers: {} }), anonRes, () => { nextCalled = true; });
            assert.equal(nextCalled, true);
            assert.equal(anonRes.state.statusCode, null);

            // Banned UUID returns 403
            dbAny.collection = createMockDb({
                bannedUuids: {
                    'banned-proxy-uuid-01': { banned: true, reason: 'Quota abuse' }
                }
            }).collection;
            nextCalled = false;
            const bannedRes = /** @type {any} */ (createMockRes());
            await rejectBannedUuid(/** @type {any} */ ({ headers: { 'x-user-id': 'banned-proxy-uuid-01' } }), bannedRes, () => { nextCalled = true; });
            assert.equal(nextCalled, false);
            assert.equal(bannedRes.state.statusCode, 403);
            assert.equal(bannedRes.state.body.reason, 'accountBanned');
            assert.equal(bannedRes.state.body.bannedScope, 'uuid');
            assert.equal(bannedRes.state.body.banReason, 'Quota abuse');
            assert.equal(bannedRes.state.body.bannedUserId, 'banned-proxy-uuid-01');

            // Unbanned UUID passes
            nextCalled = false;
            const okRes = /** @type {any} */ (createMockRes());
            await rejectBannedUuid(/** @type {any} */ ({ headers: { 'x-user-id': 'clean-proxy-uuid-001' } }), okRes, () => { nextCalled = true; });
            assert.equal(nextCalled, true);
            assert.equal(okRes.state.statusCode, null);

            // Firestore error fails closed with 503
            dbAny.collection = createMockDb({ throwOnBanned: true }).collection;
            nextCalled = false;
            const errRes = /** @type {any} */ (createMockRes());
            const originalError = console.error;
            console.error = () => {};
            try {
                await rejectBannedUuid(/** @type {any} */ ({ headers: { 'x-user-id': 'any-valid-uuid-12345' } }), errRes, () => { nextCalled = true; });
            } finally {
                console.error = originalError;
            }
            assert.equal(nextCalled, false);
            assert.equal(errRes.state.statusCode, 503);
            assert.equal(errRes.state.body.reason, 'serviceUnavailable');
        } finally {
            db.collection = originalCollection;
        }
    });
});
