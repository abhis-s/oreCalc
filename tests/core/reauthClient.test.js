import { test, describe, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

function mockGlobal(prop, value) {
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, prop);
    Object.defineProperty(globalThis, prop, {
        value,
        configurable: true,
        writable: true
    });
    return () => {
        if (originalDescriptor) {
            Object.defineProperty(globalThis, prop, originalDescriptor);
        } else {
            delete /** @type {any} */ (globalThis)[prop];
        }
    };
}

describe('Step-Up Re-Authentication Client Services Suite', () => {
    const store = new Map();
    const sessionStore = new Map();
    /** @type {Array<() => void>} */
    let globalCleanups = [];
    /** @type {typeof globalThis.fetch} */
    let originalFetch;

    /** @type {any} */ let applyAuthSession;
    /** @type {any} */ let clearAuthCredentialsOnly;
    /** @type {any} */ let clearReauthGraceWindow;
    /** @type {any} */ let consumePendingPairReauthToken;
    /** @type {any} */ let deleteAccount;
    /** @type {any} */ let fetchAccountDetails;
    /** @type {any} */ let getCachedPasskeysCount;
    /** @type {any} */ let hasActiveReauthGrace;
    /** @type {any} */ let loginWithPassword;
    /** @type {any} */ let logout;
    /** @type {any} */ let registerWithPassword;
    /** @type {any} */ let removePassword;
    /** @type {any} */ let setCachedPasskeysCount;
    /** @type {any} */ let setPassword;
    /** @type {any} */ let setReauthGraceWindow;
    /** @type {any} */ let deletePasskey;
    /** @type {any} */ let fetchPasskeys;
    /** @type {any} */ let createPairingToken;
    /** @type {any} */ let buildReauthHeader;
    /** @type {any} */ let deleteUserData;
    /** @type {any} */ let REAUTH_GRACE_ACTIVE_TOKEN;
    /** @type {any} */ let saveUserData;
    /** @type {any} */ let verifyReauthWithPassword;
    /** @type {any} */ let setResettingState;

    before(async () => {
        globalCleanups.push(mockGlobal('localStorage', {
            getItem: (key) => store.get(key) ?? null,
            setItem: (key, val) => store.set(key, String(val)),
            removeItem: (key) => store.delete(key),
            clear: () => store.clear(),
            key: (index) => Array.from(store.keys())[index] ?? null,
            get length() { return store.size; }
        }));

        globalCleanups.push(mockGlobal('sessionStorage', {
            getItem: (key) => sessionStore.get(key) ?? null,
            setItem: (key, val) => sessionStore.set(key, String(val)),
            removeItem: (key) => sessionStore.delete(key),
            clear: () => sessionStore.clear(),
            key: (index) => Array.from(sessionStore.keys())[index] ?? null,
            get length() { return sessionStore.size; }
        }));

        globalCleanups.push(mockGlobal('window', {
            location: {
                hostname: 'localhost',
                origin: 'http://localhost:8080',
                pathname: '/account/',
                search: '',
                hash: '',
                href: 'http://localhost:8080/account/'
            },
            __ENV__: { APP_VERSION: '3.3.0', PUBLIC_API_BASE_URL: 'http://localhost:3000' }
        }));

        const listeners = new Map();
        globalCleanups.push(mockGlobal('document', {
            addEventListener: (event, cb) => {
                if (!listeners.has(event)) listeners.set(event, []);
                listeners.get(event).push(cb);
            },
            removeEventListener: (event, cb) => {
                const arr = listeners.get(event) || [];
                const idx = arr.indexOf(cb);
                if (idx >= 0) arr.splice(idx, 1);
            },
            dispatchEvent: (event) => {
                const arr = listeners.get(event.type) || [];
                arr.forEach(cb => cb(event));
                return true;
            }
        }));

        globalCleanups.push(mockGlobal('CustomEvent', class CustomEvent {
            constructor(type, eventInitDict = {}) {
                this.type = type;
                this.detail = eventInitDict.detail || null;
            }
        }));

        ({
            applyAuthSession,
            clearAuthCredentialsOnly,
            clearReauthGraceWindow,
            consumePendingPairReauthToken,
            deleteAccount,
            fetchAccountDetails,
            getCachedPasskeysCount,
            hasActiveReauthGrace,
            loginWithPassword,
            logout,
            registerWithPassword,
            removePassword,
            setCachedPasskeysCount,
            setPassword,
            setReauthGraceWindow
        } = await import('../../js/services/authClientService.js'));
        ({ deletePasskey, fetchPasskeys } = await import('../../js/services/authPasskeyClientService.js'));
        ({ createPairingToken } = await import('../../js/services/authSessionClientService.js'));
        ({
            buildReauthHeader,
            deleteUserData,
            REAUTH_GRACE_ACTIVE_TOKEN,
            saveUserData
        } = await import('../../js/services/apiService.js'));
        ({ verifyReauthWithPassword } = await import('../../js/services/authReauthClientService.js'));
        ({ setResettingState } = await import('../../js/core/localStorageManager.js'));
    });

    after(() => {
        while (globalCleanups.length > 0) {
            const restore = globalCleanups.pop();
            restore?.();
        }
    });

    beforeEach(() => {
        originalFetch = globalThis.fetch;
        store.clear();
        sessionStore.clear();
        setResettingState(false);
        setCachedPasskeysCount(null);
        clearReauthGraceWindow();
        consumePendingPairReauthToken();
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    test('applyAuthSession keeps pairReauthToken strictly in memory, single-use, and cleared on logout', () => {
        applyAuthSession({
            token: 'jwt.sso.1',
            username: 'Chief',
            userId: 'uid_sso_1',
            hasPassword: true,
            passkeysCount: 2,
            pairReauthToken: 'reauth.pair.jwt'
        }, 'login');

        assert.equal(getCachedPasskeysCount(), 2);
        // Must never be persisted to localStorage or sessionStorage
        for (const val of store.values()) {
            assert.equal(val.includes('reauth.pair.jwt'), false);
        }
        for (const val of sessionStore.values()) {
            assert.equal(val.includes('reauth.pair.jwt'), false);
        }

        // Consumed exactly once
        assert.equal(consumePendingPairReauthToken(), 'reauth.pair.jwt');
        assert.equal(consumePendingPairReauthToken(), null);

        // Logout clears cached passkeys count and any pending pairing reauth token
        applyAuthSession({
            token: 'jwt.sso.2',
            username: 'Chief',
            userId: 'uid_sso_1',
            passkeysCount: 1,
            pairReauthToken: 'reauth.pair.jwt2'
        }, 'login');
        logout();
        assert.equal(getCachedPasskeysCount(), null);
        assert.equal(consumePendingPairReauthToken(), null);

        applyAuthSession({
            token: 'jwt.sso.3',
            username: 'Chief',
            userId: 'uid_sso_1',
            passkeysCount: 3,
            pairReauthToken: 'reauth.pair.jwt3'
        }, 'login');
        clearAuthCredentialsOnly();
        assert.equal(getCachedPasskeysCount(), null);
        assert.equal(consumePendingPairReauthToken(), null);
    });

    test('loginWithPassword and registerWithPassword forward issuePairReauth flag only when requested', async () => {
        /** @type {Array<{ url: string, body: any }>} */
        const calls = [];
        globalThis.fetch = async (url, init) => {
            calls.push({
                url: String(url),
                body: JSON.parse(String(init?.body || '{}'))
            });
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    token: 'jwt.test.ok',
                    username: 'Chief',
                    userId: 'uid_1234567890',
                    hasPassword: true,
                    passkeysCount: 0,
                    ...(JSON.parse(String(init?.body || '{}')).issuePairReauth ? { pairReauthToken: 'reauth.pair.fresh' } : {})
                })
            };
        };

        await loginWithPassword('Chief', 'secret123', '');
        assert.equal(calls[0].body.issuePairReauth, undefined);
        assert.equal(consumePendingPairReauthToken(), null);

        await loginWithPassword('Chief', 'secret123', '', { issuePairReauth: true });
        assert.equal(calls[1].body.issuePairReauth, true);
        assert.equal(consumePendingPairReauthToken(), 'reauth.pair.fresh');

        await registerWithPassword('NewChief', 'secret123', '', { issuePairReauth: true });
        assert.equal(calls[2].body.issuePairReauth, true);
        assert.equal(consumePendingPairReauthToken(), 'reauth.pair.fresh');
    });

    test('fetchAccountDetails and fetchPasskeys keep cached passkeys count synchronized', async () => {
        store.set('clashCalc_authToken', 'jwt.test');
        store.set('clashCalc_username', 'Chief');

        globalThis.fetch = async (url) => {
            if (String(url).includes('/api/auth/account')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        username: 'Chief',
                        userId: 'uid_1',
                        avatar: 'archer',
                        hasPassword: true,
                        passkeysCount: 2,
                        createdAt: 1700000000000
                    })
                };
            }
            if (String(url).includes('/api/auth/passkeys')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        passkeys: [{ credentialID: 'pk_1', deviceName: 'iCloud', createdAt: 1 }]
                    })
                };
            }
            return { ok: false, status: 404, json: async () => ({}) };
        };

        await fetchAccountDetails();
        assert.equal(getCachedPasskeysCount(), 2);

        await fetchPasskeys();
        assert.equal(getCachedPasskeysCount(), 1);
    });

    test('sensitive client actions transmit X-Reauth-Token header when provided', async () => {
        store.set('clashCalc_authToken', 'jwt.session');
        store.set('clashCalc_username', 'Chief');

        /** @type {Array<{ url: string, method: string, headers: Record<string, string> }>} */
        const requests = [];
        globalThis.fetch = async (url, init = {}) => {
            requests.push({
                url: String(url),
                method: init.method || 'GET',
                headers: /** @type {Record<string, string>} */ (init.headers || {})
            });
            return {
                ok: true,
                status: 200,
                headers: { get: () => null },
                json: async () => ({ success: true, pairingToken: 'ptk_1', expiresIn: 90 })
            };
        };

        await setPassword('NewPassword1!', { reauthToken: 'rt_set' });
        await removePassword('', { reauthToken: 'rt_rm_pw' });
        await deletePasskey('cred_1', { reauthToken: 'rt_del_pk' });
        await createPairingToken({ reauthToken: 'rt_pair' });
        await saveUserData('11111111-1111-4111-8111-111111111111', { stateResetEpoch: 999 }, { reauthToken: 'rt_reset' });
        await deleteUserData('11111111-1111-4111-8111-111111111111', { reauthToken: 'rt_del_data' });
        await deleteAccount({ reauthToken: 'rt_del_acc' });

        assert.equal(requests[0].headers['X-Reauth-Token'], 'rt_set');
        assert.equal(requests[1].headers['X-Reauth-Token'], 'rt_rm_pw');
        assert.equal(requests[2].headers['X-Reauth-Token'], 'rt_del_pk');
        assert.equal(requests[3].headers['X-Reauth-Token'], 'rt_pair');
        assert.equal(requests[4].headers['X-Reauth-Token'], 'rt_reset');
        assert.equal(requests[5].headers['X-Reauth-Token'], 'rt_del_data');
        assert.equal(requests[6].headers['X-Reauth-Token'], 'rt_del_acc');
    });

    test('verifyReauthWithPassword returns reauth payload and surfaces normalized API errors', async () => {
        store.set('clashCalc_authToken', 'jwt.session');
        store.set('clashCalc_username', 'Chief');

        globalThis.fetch = async () => ({
            ok: true,
            status: 200,
            json: async () => ({
                reauthToken: 'rt_pw_verified',
                method: 'password',
                scope: 'deleteAccount',
                expiresIn: 120
            })
        });

        const ok = await verifyReauthWithPassword('MySecret123!', 'deleteAccount');
        assert.equal(ok.reauthToken, 'rt_pw_verified');
        assert.equal(ok.method, 'password');

        globalThis.fetch = async () => ({
            ok: false,
            status: 401,
            json: async () => ({ reason: 'invalidCurrentPassword', message: 'Current password is incorrect.' })
        });

        await assert.rejects(
            () => verifyReauthWithPassword('WrongPassword', 'deleteAccount'),
            { message: 'invalidCurrentPassword' }
        );
    });

    test('in-memory reauth grace window syncs from reauth/account responses, omits synthetic sentinel header, and clears on logout or 403 reauthRequired', async () => {
        store.set('clashCalc_authToken', 'jwt.session');
        store.set('clashCalc_username', 'Chief');

        assert.equal(hasActiveReauthGrace(), false);
        assert.deepEqual(buildReauthHeader(REAUTH_GRACE_ACTIVE_TOKEN), {});
        assert.deepEqual(buildReauthHeader('rt_real'), { 'X-Reauth-Token': 'rt_real' });

        globalThis.fetch = async (url, init = {}) => {
            if (String(url).includes('/api/auth/reauth/password')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        reauthToken: 'rt_grace_start',
                        method: 'password',
                        scope: 'pairDevice',
                        expiresIn: 120,
                        reauthGraceRemainingMs: 300_000
                    })
                };
            }
            if (String(url).includes('/api/auth/pairing/token')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        sentReauthHeader: init.headers?.['X-Reauth-Token'] ?? null,
                        pairingToken: 'ptk_grace',
                        expiresIn: 90
                    })
                };
            }
            if (String(url).includes('/api/auth/passkeys/')) {
                return {
                    ok: false,
                    status: 403,
                    json: async () => ({ reason: 'reauthRequired', message: 'Verification required.' })
                };
            }
            if (String(url).includes('/api/auth/account')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        username: 'Chief',
                        userId: 'uid_1',
                        avatar: 'archer',
                        hasPassword: true,
                        passkeysCount: 0,
                        reauthGraceRemainingMs: 180_000
                    })
                };
            }
            return { ok: false, status: 404, json: async () => ({}) };
        };

        await verifyReauthWithPassword('MySecret123!', 'pairDevice');
        assert.equal(hasActiveReauthGrace(), true);

        // Passing REAUTH_GRACE_ACTIVE_TOKEN must omit X-Reauth-Token so the server validates session grace
        const pairRes = await createPairingToken({ reauthToken: REAUTH_GRACE_ACTIVE_TOKEN });
        assert.equal(/** @type {any} */ (pairRes).sentReauthHeader, null);

        // 403 reauthRequired clears the local grace cache automatically
        await assert.rejects(
            () => deletePasskey('cred_stale', { reauthToken: REAUTH_GRACE_ACTIVE_TOKEN }),
            { message: 'reauthRequired' }
        );
        assert.equal(hasActiveReauthGrace(), false);

        // Account refresh restores valid server grace window; logout wipes it completely
        await fetchAccountDetails();
        assert.equal(hasActiveReauthGrace(), true);
        logout();
        assert.equal(hasActiveReauthGrace(), false);

        // Regular web login/register starting grace window activates client cache; pairing-claim clears it
        applyAuthSession({
            token: 'jwt.web.login',
            username: 'Chief',
            userId: 'uid_1',
            reauthGraceRemainingMs: 300_000
        }, 'login');
        assert.equal(hasActiveReauthGrace(), true);

        applyAuthSession({
            token: 'jwt.qr.claim',
            username: 'Chief',
            userId: 'uid_1'
        }, 'pairing-claim');
        assert.equal(hasActiveReauthGrace(), false);

        setReauthGraceWindow(0);
        assert.equal(hasActiveReauthGrace(), false);
    });
});
