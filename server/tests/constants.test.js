const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
    COC_TAG_REGEX,
    USER_ID_REGEX,
    BILLING_MONTH_REGEX,
    ALLOWED_ORIGINS,
    RATE_LIMIT_DEFAULTS,
    SERVER_CONSTANTS,
    getClientIp
} = require('../constants.js');

test('SERVER_CONSTANTS is deeply frozen and defines valid operational parameters', () => {
    assert.ok(Object.isFrozen(SERVER_CONSTANTS));
    assert.equal(SERVER_CONSTANTS.PORT_DEFAULT, 3000);
    assert.equal(SERVER_CONSTANTS.INACTIVE_USER_DAYS_THRESHOLD, 90);
    assert.equal(SERVER_CONSTANTS.PRUNE_BATCH_LIMIT, 25);
    assert.equal(SERVER_CONSTANTS.MAX_HISTORICAL_BILLING_MONTHS, 6);
    assert.equal(SERVER_CONSTANTS.NEGLIGIBLE_COST_THRESHOLD, 0.01);
});

test('ALLOWED_ORIGINS is deeply frozen and contains production and local development origins', () => {
    assert.ok(Object.isFrozen(ALLOWED_ORIGINS));
    assert.ok(ALLOWED_ORIGINS.includes('https://orecalc.tech'));
    assert.ok(ALLOWED_ORIGINS.includes('https://www.orecalc.tech'));
    assert.ok(ALLOWED_ORIGINS.includes('https://beta.orecalc.tech'));
    assert.ok(ALLOWED_ORIGINS.includes('https://clashcalc.com'));
    assert.ok(ALLOWED_ORIGINS.includes('https://www.clashcalc.com'));
    assert.ok(ALLOWED_ORIGINS.includes('https://beta.clashcalc.com'));
    assert.ok(ALLOWED_ORIGINS.includes('https://clashcalc-beta.pages.dev'));
    assert.ok(ALLOWED_ORIGINS.includes('https://orecalc-beta.pages.dev'));
    assert.ok(ALLOWED_ORIGINS.includes('http://localhost:8080'));
});

test('RATE_LIMIT_DEFAULTS is deeply frozen and defines windows and max counts', () => {
    assert.ok(Object.isFrozen(RATE_LIMIT_DEFAULTS));
    assert.equal(RATE_LIMIT_DEFAULTS.general.max, 500);
    assert.equal(RATE_LIMIT_DEFAULTS.sensitive.max, 5);
    assert.equal(RATE_LIMIT_DEFAULTS.proxy.max, 250);
});

test('Regular expression patterns validate expected formats correctly', () => {
    assert.ok(COC_TAG_REGEX.test('8PJYGUJC'));
    assert.ok(COC_TAG_REGEX.test('0289CGJLOPQRUV'));
    assert.equal(COC_TAG_REGEX.test('INVALID_TAG_S'), false);

    assert.ok(USER_ID_REGEX.test('usr_1234567890abcdef'));
    assert.equal(USER_ID_REGEX.test('short'), false);

    assert.ok(BILLING_MONTH_REGEX.test('2026-08'));
    assert.equal(BILLING_MONTH_REGEX.test('2026-13'), false);
    assert.equal(BILLING_MONTH_REGEX.test('2026/08'), false);
});

test('getClientIp fails closed on CF-Connecting-IP unless explicitly trusted and rejects private/loopback headers', () => {
    const cfReq = {
        headers: { 'cf-connecting-ip': '203.0.113.195' },
        ip: '10.0.0.1'
    };
    // Default (unconfigured): ignores CF-Connecting-IP and uses Express req.ip
    assert.equal(getClientIp(cfReq, {}), '10.0.0.1');

    // Explicitly trusted via TRUST_CF_CONNECTING_IP=true
    assert.equal(getClientIp(cfReq, { TRUST_CF_CONNECTING_IP: 'true' }), '203.0.113.195');

    // Explicitly trusted via CF_ORIGIN_SECRET requires matching x-cf-origin-secret header
    assert.equal(getClientIp(cfReq, { CF_ORIGIN_SECRET: 's3cr3t' }), '10.0.0.1');
    assert.equal(
        getClientIp({ ...cfReq, headers: { 'cf-connecting-ip': '203.0.113.195', 'x-cf-origin-secret': 'wrong' } }, { CF_ORIGIN_SECRET: 's3cr3t' }),
        '10.0.0.1'
    );
    assert.equal(
        getClientIp({ ...cfReq, headers: { 'cf-connecting-ip': '203.0.113.195', 'x-cf-origin-secret': 's3cr3t' } }, { CF_ORIGIN_SECRET: 's3cr3t' }),
        '203.0.113.195'
    );

    // Loopback / RFC1918 private IPs in CF-Connecting-IP are rejected even when trusted
    for (const privateIp of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '10.0.0.5', '192.168.1.10', '172.16.0.1']) {
        assert.equal(
            getClientIp({ headers: { 'cf-connecting-ip': privateIp }, ip: '198.51.100.42' }, { TRUST_CF_CONNECTING_IP: 'true' }),
            '198.51.100.42',
            `Private/loopback CF-Connecting-IP ${privateIp} must be ignored`
        );
    }

    const directReq = {
        headers: {},
        ip: '198.51.100.42'
    };
    assert.equal(getClientIp(directReq, {}), '198.51.100.42');

    const fallbackReq = {};
    assert.equal(getClientIp(fallbackReq, {}), '127.0.0.1');

    const spoofedCfReq = {
        headers: { 'cf-connecting-ip': 'not-an-ip-address<script>' },
        ip: '198.51.100.42'
    };
    assert.equal(getClientIp(spoofedCfReq, { TRUST_CF_CONNECTING_IP: 'true' }), '198.51.100.42');
});

test('RATE_LIMIT_DEFAULTS keyGenerator normalizes IPv6 /56 subnets while preserving IPv4', () => {
    const keyGenerator = RATE_LIMIT_DEFAULTS.general.keyGenerator;
    const savedTrust = process.env.TRUST_CF_CONNECTING_IP;
    const savedSecret = process.env.CF_ORIGIN_SECRET;
    try {
        delete process.env.CF_ORIGIN_SECRET;
        process.env.TRUST_CF_CONNECTING_IP = 'true';

        assert.equal(keyGenerator({ headers: {}, ip: '198.51.100.42' }), '198.51.100.42');
        assert.equal(keyGenerator({ headers: { 'cf-connecting-ip': '203.0.113.195' }, ip: '10.0.0.1' }), '203.0.113.195');

        const ipv6A = keyGenerator({ headers: { 'cf-connecting-ip': '2001:db8:85a3:123::1' }, ip: '10.0.0.1' });
        const ipv6B = keyGenerator({ headers: { 'cf-connecting-ip': '2001:db8:85a3:1ff::99' }, ip: '10.0.0.2' });
        assert.ok(ipv6A.endsWith('/56'));
        assert.equal(ipv6A, ipv6B);
    } finally {
        if (savedTrust === undefined) delete process.env.TRUST_CF_CONNECTING_IP;
        else process.env.TRUST_CF_CONNECTING_IP = savedTrust;
        if (savedSecret === undefined) delete process.env.CF_ORIGIN_SECRET;
        else process.env.CF_ORIGIN_SECRET = savedSecret;
    }
});
