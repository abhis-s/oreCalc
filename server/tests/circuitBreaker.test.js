const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const {
    clashApiStatus,
    checkCircuitBreaker,
    tripCircuitBreaker,
    markClashApiHealthy
} = require('../services/circuitBreaker.js');
const { outageState } = require('../services/alertThrottle.js');

describe('Circuit Breaker Suite', () => {
    const savedEnv = {
        RECIPIENT_EMAIL_ALERTS: process.env.RECIPIENT_EMAIL_ALERTS
    };

    function resetState() {
        clashApiStatus.isOffline = false;
        clashApiStatus.trippedAt = 0;
        clashApiStatus.tripDurationMs = 2 * 60 * 1000;
        clashApiStatus.consecutive503Failures = 0;
        clashApiStatus.lastFailureTime = 0;
        clashApiStatus.probeInFlight = false;

        outageState.is503Active = false;
        outageState.outageStartedAt = 0;
        outageState.failingRoute = '';
        outageState.failingUrl = '';
        outageState.outageDomain = '';
    }

    beforeEach(() => {
        delete process.env.RECIPIENT_EMAIL_ALERTS;
        resetState();
    });

    afterEach(() => {
        if (savedEnv.RECIPIENT_EMAIL_ALERTS === undefined) {
            delete process.env.RECIPIENT_EMAIL_ALERTS;
        } else {
            process.env.RECIPIENT_EMAIL_ALERTS = savedEnv.RECIPIENT_EMAIL_ALERTS;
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
});
