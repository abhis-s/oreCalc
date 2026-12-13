const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
    RATE_LIMIT_DEFAULTS,
    getClientIp
} = require('../constants.js');

test('getClientIp fails closed on CF-Connecting-IP unless explicitly trusted and rejects private/loopback headers', () => {
    const cfReq = {
        headers: { 'cf-connecting-ip': '203.0.113.195' },
        ip: '10.0.0.1'
    };
    // Default (unconfigured): ignores CF-Connecting-IP and uses Express req.ip
    assert.equal(getClientIp(cfReq, {}), '10.0.0.1');

    // Explicitly trusted via TRUST_CF_CONNECTING_IP=true
    assert.equal(getClientIp(cfReq, { TRUST_CF_CONNECTING_IP: 'true' }), '203.0.113.195');

    // Explicitly trusted via CF_ORIGIN_SECRET requires matching x-origin-secret header
    assert.equal(getClientIp(cfReq, { CF_ORIGIN_SECRET: 's3cr3t' }), '10.0.0.1');
    assert.equal(
        getClientIp({ ...cfReq, headers: { 'cf-connecting-ip': '203.0.113.195', 'x-origin-secret': 'wrong' } }, { CF_ORIGIN_SECRET: 's3cr3t' }),
        '10.0.0.1'
    );
    assert.equal(
        getClientIp({ ...cfReq, headers: { 'cf-connecting-ip': '203.0.113.195', 'x-origin-secret': 's3cr3t' } }, { CF_ORIGIN_SECRET: 's3cr3t' }),
        '203.0.113.195'
    );

    // Loopback / RFC1918 private IPs in CF-Connecting-IP are rejected even when trusted
    for (const privateIp of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '10.0.0.5', '192.168.1.10', '172.16.0.1']) {
        assert.equal(
            getClientIp({ headers: { 'cf-connecting-ip': privateIp }, ip: '198.51.100.42' }, { TRUST_CF_CONNECTING_IP: 'true' }),
            '198.51.100.42',
            privateIp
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
