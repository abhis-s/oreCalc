const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');

// Stub firebase.js before loading warScraperService so unit tests run without Firestore credentials
const firebaseModulePath = require.resolve('../services/firebase.js');
const hadFirebaseCache = Object.hasOwn(require.cache, firebaseModulePath);
const prevFirebaseCache = require.cache[firebaseModulePath];
if (!hadFirebaseCache) {
    require.cache[firebaseModulePath] = /** @type {any} */ ({
        id: firebaseModulePath,
        filename: firebaseModulePath,
        loaded: true,
        exports: { db: null, Timestamp: { fromDate: (d) => d } }
    });
}

const {
    parseCocDate,
    fetchWarFromApi,
    fetchClassicWarFromApi
} = require('../services/warScraperService.js');

describe('War Scraper Service Suite', () => {
    after(() => {
        if (!hadFirebaseCache) {
            delete require.cache[firebaseModulePath];
        } else {
            require.cache[firebaseModulePath] = prevFirebaseCache;
        }
    });

    test('parseCocDate parses standard CoC timestamps with fractional milliseconds', () => {
        const date = parseCocDate('20260815T143045.000Z');
        assert.ok(date instanceof Date);
        assert.equal(date.toISOString(), '2026-08-15T14:30:45.000Z');

        const withCustomMs = parseCocDate('20260102T030405.789Z');
        assert.ok(withCustomMs instanceof Date);
        assert.equal(withCustomMs.toISOString(), '2026-01-02T03:04:05.789Z');
    });

    test('parseCocDate defaults missing milliseconds to .000Z', () => {
        const date = parseCocDate('20260815T143045');
        assert.ok(date instanceof Date);
        assert.equal(date.toISOString(), '2026-08-15T14:30:45.000Z');
    });

    test('parseCocDate returns null for null, undefined, short, non-string, malformed, or calendar-rollover strings', () => {
        assert.equal(parseCocDate(null), null);
        assert.equal(parseCocDate(undefined), null);
        assert.equal(parseCocDate(''), null);
        assert.equal(parseCocDate('20260815T1430'), null);
        assert.equal(parseCocDate(/** @type {any} */ (20260815143045)), null);
        assert.equal(parseCocDate('INVALID_DATE_STRING_000Z'), null);
        assert.equal(parseCocDate('XXXXYYZZT123456.000Z'), null);
        assert.equal(parseCocDate('20269999T999999.000Z'), null);
        assert.equal(parseCocDate('20260231T120000.000Z'), null);
    });

    test('fetchWarFromApi rejects invalid war tags before making any network request', async () => {
        await assert.rejects(
            () => fetchWarFromApi('BAD'),
            /Invalid war tag format/
        );
        await assert.rejects(
            () => fetchWarFromApi(''),
            /Invalid war tag format/
        );
        await assert.rejects(
            () => fetchWarFromApi(/** @type {any} */ (null)),
            /Invalid war tag format/
        );
    });

    test('fetchClassicWarFromApi rejects invalid clan tags before making any network request', async () => {
        await assert.rejects(
            () => fetchClassicWarFromApi('INVALID!'),
            /Invalid clan tag format/
        );
        await assert.rejects(
            () => fetchClassicWarFromApi('2P'),
            /Invalid clan tag format/
        );
    });
});
