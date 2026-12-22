const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const {
    clashApiStatus,
    checkCircuitBreaker,
    tripCircuitBreaker,
    markClashApiHealthy,
    probeUpstreamClashApi,
    getClashApiBannerStatus,
    resetCircuitBreakerState
} = require('../services/circuitBreaker.js');
const { outageState } = require('../services/alertThrottle.js');

describe('Circuit Breaker Suite', () => {
    const savedEnv = {
        RECIPIENT_EMAIL_ALERTS: process.env.RECIPIENT_EMAIL_ALERTS,
        CLASH_OF_CLANS_API_TOKEN: process.env.CLASH_OF_CLANS_API_TOKEN,
        COC_API_BASE_URL: process.env.COC_API_BASE_URL
    };

    function resetState() {
        resetCircuitBreakerState();

        outageState.is503Active = false;
        outageState.outageStartedAt = 0;
        outageState.failingRoute = '';
        outageState.failingUrl = '';
        outageState.outageDomain = '';
    }

    function createMockFirestore(initialDoc = null) {
        let docData = initialDoc ? { ...initialDoc } : null;
        return {
            getData: () => docData,
            collection: () => ({
                doc: () => ({
                    get: async () => ({
                        exists: Boolean(docData),
                        data: () => (docData ? { ...docData } : undefined)
                    }),
                    set: async (payload, options = {}) => {
                        docData = options.merge && docData ? { ...docData, ...payload } : { ...payload };
                    },
                    delete: async () => {
                        docData = null;
                    }
                })
            })
        };
    }

    beforeEach(() => {
        delete process.env.RECIPIENT_EMAIL_ALERTS;
        delete process.env.CLASH_OF_CLANS_API_TOKEN;
        delete process.env.COC_API_BASE_URL;
        resetState();
    });

    afterEach(() => {
        for (const [key, val] of Object.entries(savedEnv)) {
            if (val === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = val;
            }
        }
        resetState();
    });

    test('requires 2 consecutive transient 503 failures within 30s before opening breaker', async () => {
        assert.equal(checkCircuitBreaker(), false);

        const firstTrip = await tripCircuitBreaker(503, { endpoint: '/v1/players/test' });
        assert.equal(firstTrip, false);
        assert.equal(clashApiStatus.isOffline, false);
        assert.equal(clashApiStatus.consecutive503Failures, 1);
        assert.equal(outageState.is503Active, false);

        const secondTrip = await tripCircuitBreaker(503, { endpoint: '/v1/players/test' });
        assert.equal(secondTrip, true);
        assert.equal(clashApiStatus.isOffline, true);
        assert.equal(clashApiStatus.consecutive503Failures, 2);
        assert.equal(outageState.is503Active, true);
        assert.equal(checkCircuitBreaker(), true);
    });

    test('resets transient 503 failure count when failures are more than 30s apart', async () => {
        const firstTrip = await tripCircuitBreaker(503, { endpoint: '/v1/players/a' });
        assert.equal(firstTrip, false);
        assert.equal(clashApiStatus.consecutive503Failures, 1);

        // Simulate 31 seconds elapsing since first failure
        clashApiStatus.lastFailureTime = Date.now() - 31000;

        const delayedSecond = await tripCircuitBreaker(503, { endpoint: '/v1/players/b' });
        assert.equal(delayedSecond, false);
        assert.equal(clashApiStatus.consecutive503Failures, 1);
        assert.equal(clashApiStatus.isOffline, false);
    });

    test('trips immediately on explicit inMaintenance 503 without waiting for second strike', async () => {
        const tripped = await tripCircuitBreaker(503, {
            endpoint: '/v1/players/test',
            reason: 'inMaintenance'
        });
        assert.equal(tripped, true);
        assert.equal(clashApiStatus.isOffline, true);
        assert.equal(outageState.is503Active, true);
        assert.equal(checkCircuitBreaker(), true);
    });

    test('transitions to single-probe HALF_OPEN after cooldown expires and blocks concurrent probes', async () => {
        await tripCircuitBreaker(503, { isExplicit: true });
        assert.equal(checkCircuitBreaker(), true);

        // Expire cooldown
        clashApiStatus.trippedAt = Date.now() - clashApiStatus.tripDurationMs - 1000;

        // First call permits a single live probe
        assert.equal(checkCircuitBreaker(), false);
        assert.equal(clashApiStatus.probeInFlight, true);

        // Concurrent callers remain blocked while probe is in flight
        assert.equal(checkCircuitBreaker(), true);
    });

    test('non-503 trips open breaker without activating 503 outageState', async () => {
        const tripped = await tripCircuitBreaker(429, { endpoint: '/v1/clans/test' });
        assert.equal(tripped, true);
        assert.equal(clashApiStatus.isOffline, true);
        assert.equal(outageState.is503Active, false);
    });

    test('markClashApiHealthy resets offline, failure counter, probeInFlight, and outageState', async () => {
        await tripCircuitBreaker(503, { isExplicit: true });
        clashApiStatus.probeInFlight = true;
        clashApiStatus.consecutive503Failures = 2;

        await markClashApiHealthy({ endpoint: '/v1/players/test' });

        assert.equal(clashApiStatus.isOffline, false);
        assert.equal(clashApiStatus.consecutive503Failures, 0);
        assert.equal(clashApiStatus.probeInFlight, false);
        assert.equal(outageState.is503Active, false);
        assert.equal(checkCircuitBreaker(), false);
    });

    test('probeUpstreamClashApi is a no-op when CLASH_OF_CLANS_API_TOKEN is unset', async () => {
        let fetchCalls = 0;
        const mockFetch = async () => {
            fetchCalls++;
            return { ok: true, status: 200 };
        };

        await probeUpstreamClashApi({ fetchFn: mockFetch });
        assert.equal(fetchCalls, 0);
    });

    test('probeUpstreamClashApi queries goldpass endpoint, trips on 503, and clears maintenance immediately on 200', async () => {
        process.env.CLASH_OF_CLANS_API_TOKEN = 'test-token-123';
        process.env.COC_API_BASE_URL = 'https://cocproxy.example.test/v1';
        const mockDb = createMockFirestore();

        /** @type {Array<{ url: string, auth: string }>} */
        const requests = [];
        let nextStatus = 503;
        const mockFetch = async (url, init) => {
            requests.push({ url: String(url), auth: init?.headers?.Authorization || '' });
            return {
                ok: nextStatus >= 200 && nextStatus < 300,
                status: nextStatus,
                body: { cancel: async () => {} }
            };
        };

        await probeUpstreamClashApi({ db: mockDb, fetchFn: mockFetch });

        assert.equal(requests.length, 1);
        assert.equal(requests[0].url, 'https://cocproxy.example.test/v1/goldpass/seasons/current');
        assert.equal(requests[0].auth, 'Bearer test-token-123');
        assert.equal(clashApiStatus.isOffline, true);

        const duringOutage = await getClashApiBannerStatus({ db: mockDb, forceRefresh: true, skipActiveProbe: true });
        assert.equal(duringOutage.clashApiMaintenance, true);

        // Now simulate recovery on next probe
        nextStatus = 200;
        await probeUpstreamClashApi({ db: mockDb, fetchFn: mockFetch });

        assert.equal(clashApiStatus.isOffline, false);
        assert.equal(outageState.is503Active, false);
        assert.equal(mockDb.getData().is503Active, false);
        assert.ok(mockDb.getData().lastHealthyAt > mockDb.getData().lastFailureAt);

        const afterRecovery = await getClashApiBannerStatus({ db: mockDb, forceRefresh: true, skipActiveProbe: true });
        assert.equal(afterRecovery.clashApiMaintenance, false);
    });

    test('getClashApiBannerStatus triggers active probe at most once per 2-minute window', async () => {
        process.env.CLASH_OF_CLANS_API_TOKEN = 'test-token-123';
        const mockDb = createMockFirestore();

        let fetchCalls = 0;
        const mockFetch = async () => {
            fetchCalls++;
            return { ok: true, status: 200, body: { cancel: async () => {} } };
        };

        // Repeated calls within 2m window must only trigger 1 outbound probe
        await getClashApiBannerStatus({ db: mockDb, fetchFn: mockFetch });
        await getClashApiBannerStatus({ db: mockDb, fetchFn: mockFetch });
        await getClashApiBannerStatus({ db: mockDb, fetchFn: mockFetch });
        await new Promise((resolve) => setTimeout(resolve, 10));

        assert.equal(fetchCalls, 1);
        assert.ok(mockDb.getData().lastProbedAt > 0);

        // Fresh instance syncing a recent Firestore lastProbedAt must also skip probing
        resetCircuitBreakerState();
        await getClashApiBannerStatus({ db: mockDb, forceRefresh: true, fetchFn: mockFetch });
        await new Promise((resolve) => setTimeout(resolve, 10));

        assert.equal(fetchCalls, 1);
    });
});
