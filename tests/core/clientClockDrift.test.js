import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const TEST_USER_ID = '00000000-0000-4000-8000-000000000000';
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

function makeResponse(body, dateHeader) {
    return {
        ok: true,
        status: 200,
        headers: {
            get(name) {
                return name.toLowerCase() === 'date' ? dateHeader : null;
            }
        },
        async json() { return body; }
    };
}

describe('apiService - client clock drift detection', () => {
    test('skips cached endpoints and sleep-wake stalls while alerting once on genuine /api/user-data drift', async () => {
        const originalDocument = globalThis.document;
        const originalWindow = globalThis.window;
        const originalLocalStorage = globalThis.localStorage;
        const originalFetch = globalThis.fetch;
        const originalDateNow = Date.now;

        const dispatched = [];
        globalThis.document = {
            dispatchEvent(event) {
                dispatched.push(event);
                return true;
            }
        };
        globalThis.window = { location: { hostname: 'clashcalc.com' } };
        globalThis.localStorage = {
            getItem() { return null; },
            setItem() {},
            removeItem() {}
        };

        try {
            const {
                fetchClashApiStatus,
                fetchPlayerData,
                loadUserData,
                saveUserData
            } = await import('../../js/services/apiService.js');

            const baseNow = originalDateNow();
            const staleDate = new Date(baseNow - TWO_HOURS_MS).toUTCString();

            let statusOptions = null;
            globalThis.fetch = async (_url, options) => {
                statusOptions = options;
                return makeResponse({ clashApiMaintenance: false }, staleDate);
            };
            await fetchClashApiStatus();
            assert.equal(statusOptions?.cache, 'no-store');
            assert.equal(dispatched.length, 0);

            globalThis.fetch = async () => makeResponse({ name: 'Test', townHallLevel: 17 }, staleDate);
            await fetchPlayerData('8PJYGUJC');
            assert.equal(dispatched.length, 0);

            // Simulate device sleep/tab suspension spanning 10 minutes mid-request
            let nowCalls = 0;
            Date.now = () => (nowCalls++ === 0 ? baseNow : baseNow + 10 * 60 * 1000);
            globalThis.fetch = async () => makeResponse({}, new Date(baseNow).toUTCString());
            await loadUserData(TEST_USER_ID);
            assert.equal(dispatched.length, 0);

            // Simulate backward OS clock adjustment mid-request (negative RTT)
            nowCalls = 0;
            Date.now = () => (nowCalls++ === 0 ? baseNow : baseNow - 10 * 1000);
            globalThis.fetch = async () => makeResponse({}, staleDate);
            await loadUserData(TEST_USER_ID);
            assert.equal(dispatched.length, 0);

            // Genuine >5m drift on normal RTT (<30s) alerts exactly once per session
            nowCalls = 0;
            Date.now = () => (nowCalls++ === 0 ? baseNow : baseNow + 250);
            globalThis.fetch = async () => makeResponse({ message: 'ok' }, staleDate);
            await saveUserData(TEST_USER_ID, { timestamp: new Date(baseNow).toISOString() });
            assert.equal(dispatched.length, 1);
            assert.equal(dispatched[0].type, 'app:system-clock-skew');

            nowCalls = 0;
            await saveUserData(TEST_USER_ID, { timestamp: new Date(baseNow).toISOString() });
            assert.equal(dispatched.length, 1);
        } finally {
            globalThis.document = originalDocument;
            globalThis.window = originalWindow;
            globalThis.localStorage = originalLocalStorage;
            globalThis.fetch = originalFetch;
            Date.now = originalDateNow;
        }
    });
});
