const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const {
    generateETag,
    getCachedData,
    getRemainingTTL,
    setCachedData,
    memoryCache
} = require('../services/cacheService.js');

describe('Cache Service Suite', () => {
    beforeEach(() => {
        memoryCache.clear();
    });

    afterEach(() => {
        memoryCache.clear();
    });

    test('generateETag produces deterministic 32-char MD5 hex for strings and objects', () => {
        const strHash = generateETag('hello-clash');
        assert.match(strHash, /^[a-f0-9]{32}$/);
        assert.equal(strHash, generateETag('hello-clash'));
        assert.notEqual(strHash, generateETag('hello-other'));

        const objHash = generateETag({ a: 1, b: [2, 3] });
        assert.match(objHash, /^[a-f0-9]{32}$/);
        assert.equal(objHash, generateETag({ a: 1, b: [2, 3] }));
    });

    test('setCachedData and getCachedData handle hit, miss, expiration, and allowExpired recovery', () => {
        assert.equal(getCachedData('missing-key'), null);

        setCachedData('fresh-key', { name: 'Chief' }, 60);
        const hit = getCachedData('fresh-key');
        assert.ok(hit);
        assert.deepEqual(hit.data, { name: 'Chief' });
        assert.equal(hit.etag, generateETag({ name: 'Chief' }));
        assert.equal(hit.isExpired, false);
        assert.equal(hit.isPrivateWarLog, false);

        setCachedData('expired-key', { stale: true }, -5);
        assert.equal(getCachedData('expired-key'), null);

        const staleHit = getCachedData('expired-key', true);
        assert.ok(staleHit);
        assert.deepEqual(staleHit.data, { stale: true });
        assert.equal(staleHit.isExpired, true);
    });

    test('setCachedData unwraps legacy isPrivateWarLog wrapper and preserves options flag', () => {
        setCachedData('legacy-private', { isPrivateWarLog: true, data: { items: [] } }, 60);
        const legacyHit = getCachedData('legacy-private');
        assert.ok(legacyHit);
        assert.deepEqual(legacyHit.data, { items: [] });
        assert.equal(legacyHit.isPrivateWarLog, true);
        assert.equal(legacyHit.etag, generateETag({ items: [] }));

        setCachedData('opts-private', { items: [1] }, 60, { isPrivateWarLog: true });
        const optsHit = getCachedData('opts-private');
        assert.ok(optsHit);
        assert.deepEqual(optsHit.data, { items: [1] });
        assert.equal(optsHit.isPrivateWarLog, true);
    });

    test('setCachedData sets empty etag for null and undefined payloads', () => {
        setCachedData('null-key', null, 60);
        const nullHit = getCachedData('null-key');
        assert.ok(nullHit);
        assert.equal(nullHit.data, null);
        assert.equal(nullHit.etag, '');

        setCachedData('undef-key', undefined, 60);
        const undefHit = getCachedData('undef-key');
        assert.ok(undefHit);
        assert.equal(undefHit.data, undefined);
        assert.equal(undefHit.etag, '');
    });

    test('getRemainingTTL returns 0 for missing or expired keys and positive seconds for active keys', () => {
        assert.equal(getRemainingTTL('missing-ttl'), 0);

        setCachedData('expired-ttl', { a: 1 }, -10);
        assert.equal(getRemainingTTL('expired-ttl'), 0);

        setCachedData('active-ttl', { a: 1 }, 120);
        const remaining = getRemainingTTL('active-ttl');
        assert.ok(remaining >= 118 && remaining <= 120, `Expected remaining TTL near 120s, got ${remaining}`);
    });

    test('getCachedData promotes accessed keys for LRU ordering and evicts oldest entries past 1000', () => {
        for (let i = 0; i <= 1000; i++) {
            setCachedData(`k-${i}`, { i }, 300);
        }
        assert.equal(memoryCache.size, 1001);

        // Promote k-0 to most recently used before triggering eviction
        const promoted = getCachedData('k-0');
        assert.ok(promoted);

        // Trigger eviction (> 1000 triggers pruning down to 500 + 1 newly inserted)
        setCachedData('k-trigger', { trigger: true }, 300);
        assert.equal(memoryCache.size, 501);

        // k-1 (oldest unpromoted) must be evicted; k-0 (promoted) and k-trigger must survive
        assert.equal(getCachedData('k-1'), null);
        assert.ok(getCachedData('k-0'));
        assert.ok(getCachedData('k-trigger'));
    });
});
