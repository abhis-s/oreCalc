const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
    sanitizePreferences,
    sanitizePlayerData,
    preserveExistingPlayerSlices,
    isRestrictedFromOreCalc,
    requireMinAppVersion
} = require('../services/userDataSanitizer.js');
const { SERVER_CONSTANTS } = require('../constants.js');

test('sanitizePreferences preserves all supported league modifiers', () => {
    const modifiers = ['standard', 'legend3', 'legend2', 'legend1', 'esports'];
    for (const mod of modifiers) {
        const result = sanitizePreferences({ leagueModifier: mod });
        assert.equal(result.leagueModifier, mod);
    }

    const invalidResult = sanitizePreferences({ leagueModifier: 'invalidLeague' });
    assert.equal(invalidResult.leagueModifier, undefined);
});

test('sanitizePreferences preserves auto and supported languages', () => {
    const langs = ['auto', 'en', 'de', 'tr', 'zh'];
    for (const lang of langs) {
        const result = sanitizePreferences({ language: lang });
        assert.equal(result.language, lang);
    }

    const invalidResult = sanitizePreferences({ language: 'fr' });
    assert.equal(invalidResult.language, undefined);
});

test('sanitizePreferences preserves modern UI settings and route preferences', () => {
    const result = sanitizePreferences({
        screenWakeLock: true,
        hapticsEnabled: false,
        startupRoute: '/planner',
        enableLevelInput: true,
        hideMaxedEquipment: true,
        hideLockedEquipment: false,
        hideProfileStats: false,
        cloudSync: true
    });

    assert.equal(result.screenWakeLock, true);
    assert.equal(result.hapticsEnabled, false);
    assert.equal(result.startupRoute, '/planner');
    assert.equal(result.enableLevelInput, true);
    assert.equal(result.hideMaxedEquipment, true);
    assert.equal(result.hideLockedEquipment, false);
    assert.equal(result.cloudSync, true);
});

test('sanitizePreferences rejects malformed or oversized startupRoute', () => {
    const invalidChars = sanitizePreferences({ startupRoute: '<script>alert(1)</script>' });
    assert.equal(invalidChars.startupRoute, undefined);

    const tooLong = sanitizePreferences({ startupRoute: '/' + 'a'.repeat(70) });
    assert.equal(tooLong.startupRoute, undefined);
});

test('sanitizePlayerData normalizes lab troops using canonical scaling keys', () => {
    const rawData = {
        playerProfile: {
            tag: '#8PJYGUJC',
            name: 'TestPlayer',
            troops: [
                { name: 'Barbarian', village: 'home', level: 12 },
                { name: 'Archer', village: 'home', level: 11 },
                { name: 'Sneaky Goblin', village: 'home', level: 8 },
                { name: 'Barbarian', village: 'builderBase', level: 20 }
            ]
        }
    };

    const sanitized = sanitizePlayerData(rawData);
    assert.deepEqual(sanitized.playerProfile.labTroops, {
        barbarian: 12,
        archer: 11
    });
});

test('preserveExistingPlayerSlices retains existing income, raidMedals, heroes, storedOres, and planner when saving partial Hero Journey payload', () => {
    const existingDocData = {
        playerProfile: { tag: '8PJYGUJC', name: 'Chief', townHallLevel: 16 },
        heroes: { barbarianKing: { level: 95, enabled: true, equipment: {} } },
        storedOres: { shiny: 5000, glowy: 400, starry: 50 },
        income: {
            raidMedals: { enabled: true, earned: 1300, packs: { shiny: 0, glowy: 2, starry: 2 } }
        },
        planner: { calendar: { dates: {} } },
        currency: { code: 'EUR', globalPricing: {} },
        onboardingTimestamp: 1781000000000,
        heroJourney: { acceleratedRewards: false, revealBeyondTH: false, hidden: false }
    };

    const incomingPartialHjPayload = sanitizePlayerData({
        lastRefreshedAt: 1795000000000,
        playerProfile: { tag: '#8PJYGUJC', name: 'Chief', townHallLevel: 16 },
        heroJourney: { acceleratedRewards: true, revealBeyondTH: true, hidden: false }
    });

    const merged = preserveExistingPlayerSlices(incomingPartialHjPayload, existingDocData);
    assert.deepEqual(merged.income.raidMedals, {
        enabled: true,
        earned: 1300,
        packs: { shiny: 0, glowy: 2, starry: 2 }
    });
    assert.deepEqual(merged.storedOres, { shiny: 5000, glowy: 400, starry: 50 });
    assert.deepEqual(merged.heroes, existingDocData.heroes);
    assert.deepEqual(merged.planner, existingDocData.planner);
    assert.deepEqual(merged.currency, existingDocData.currency);
    assert.equal(merged.onboardingTimestamp, 1781000000000);
    assert.deepEqual(merged.heroJourney, {
        acceleratedRewards: true,
        revealBeyondTH: true,
        hidden: false
    });
});

test('preserveExistingPlayerSlices enforces slice-level Last-Write-Wins so stale or default slices do not clobber newer cloud slices', () => {
    const existingDocData = {
        playerProfile: { tag: '8PJYGUJC', name: 'Chief', townHallLevel: 16 },
        heroes: { barbarianKing: { level: 90, enabled: true, equipment: {} } },
        storedOres: { shiny: 5000, glowy: 400, starry: 50 },
        income: {
            raidMedals: { enabled: true, earned: 1300, packs: { shiny: 0, glowy: 2, starry: 2 } }
        },
        sliceTimestamps: {
            heroes: 1700000000000,
            storedOres: 1700000000000,
            income: 1750000000000,
            planner: 1700000000000,
            heroJourney: 1700000000000,
            currency: 1700000000000
        }
    };

    // Incoming payload from another device has newer heroes (1760000000000) but untouched/stale income (0)
    const incomingPayload = sanitizePlayerData({
        playerProfile: { tag: '#8PJYGUJC', name: 'Chief', townHallLevel: 16 },
        heroes: { barbarianKing: { level: 95, enabled: true, equipment: {} } },
        storedOres: { shiny: 0, glowy: 0, starry: 0 },
        income: {
            raidMedals: { enabled: false, earned: 1200, packs: { shiny: 0, glowy: 0, starry: 0 } }
        },
        sliceTimestamps: {
            heroes: 1760000000000,
            storedOres: 0,
            income: 0,
            planner: 0,
            heroJourney: 0,
            currency: 0
        }
    });

    const merged = preserveExistingPlayerSlices(incomingPayload, existingDocData);
    assert.equal(merged.heroes.barbarianKing.level, 95);
    assert.equal(merged.sliceTimestamps.heroes, 1760000000000);
    assert.deepEqual(merged.income.raidMedals, {
        enabled: true,
        earned: 1300,
        packs: { shiny: 0, glowy: 2, starry: 2 }
    });
    assert.equal(merged.sliceTimestamps.income, 1750000000000);
    assert.deepEqual(merged.storedOres, { shiny: 5000, glowy: 400, starry: 50 });
    assert.equal(merged.sliceTimestamps.storedOres, 1700000000000);
});

test('isLegacyOreCalcOrigin matches exact hostnames and rejects query-string spoofing', () => {
    const { isLegacyOreCalcOrigin } = require('../services/userDataSanitizer.js');

    assert.equal(isLegacyOreCalcOrigin(/** @type {any} */ ({ headers: { origin: 'https://orecalc.tech' } })), true);
    assert.equal(isLegacyOreCalcOrigin(/** @type {any} */ ({ headers: { origin: 'https://beta.orecalc.tech' } })), true);
    assert.equal(isLegacyOreCalcOrigin(/** @type {any} */ ({ headers: { referer: 'https://clashcalc.com/?ref=orecalc.tech' } })), false);
    assert.equal(isLegacyOreCalcOrigin(/** @type {any} */ ({ headers: { origin: 'https://orecalc.tech.evil.com' } })), false);
});

test('sanitizePreferences strips prototype pollution keys from globalPricing and uiTimestamps', () => {
    const { safeJsonParse } = require('../utils/jsonUtils.js');
    const payload = safeJsonParse('{"currency":{"code":"USD","globalPricing":{"__proto__":{"polluted":1},"USD":{"tier5":499}}},"uiTimestamps":{"__proto__":1,"tour":123}}', {});
    const clean = sanitizePreferences(payload);
    assert.equal(Object.hasOwn(clean.currency.globalPricing, '__proto__'), false);
    assert.equal(clean.currency.globalPricing.USD.tier5, 499);
    assert.equal(Object.hasOwn(clean.uiTimestamps, '__proto__'), false);
    assert.equal(clean.uiTimestamps.tour, 123);
});

test('isRestrictedFromOreCalc flags migrated, owned, or authRequired documents', () => {
    assert.equal(isRestrictedFromOreCalc(null), false);
    assert.equal(isRestrictedFromOreCalc(undefined), false);
    assert.equal(isRestrictedFromOreCalc({}), false);
    assert.equal(isRestrictedFromOreCalc({ isMigratedToClashCalc: true }), true);
    assert.equal(isRestrictedFromOreCalc({ ownerAccount: 'chief_1' }), true);
    assert.equal(isRestrictedFromOreCalc({ authRequired: true }), true);
});

test('sanitizePlayerData handles null, primitives, and arrays safely without throwing', () => {
    assert.equal(sanitizePlayerData(/** @type {any} */ (null)), null);
    assert.equal(sanitizePlayerData(/** @type {any} */ (undefined)), undefined);
    assert.equal(sanitizePlayerData(/** @type {any} */ ('raw-string')), 'raw-string');
    assert.equal(sanitizePlayerData(/** @type {any} */ (42)), 42);
    assert.deepEqual(sanitizePlayerData(/** @type {any} */ ([1, 2])), { 0: 1, 1: 2 });
});

test('preserveExistingPlayerSlices accepts incoming slice on exact LWW timestamp tie', () => {
    const ts = 1750000000000;
    const existingDocData = {
        storedOres: { shiny: 100, glowy: 10, starry: 1 },
        sliceTimestamps: { storedOres: ts }
    };
    const incomingPayload = {
        storedOres: { shiny: 999, glowy: 99, starry: 9 },
        sliceTimestamps: { storedOres: ts }
    };
    const merged = preserveExistingPlayerSlices(incomingPayload, existingDocData);
    assert.deepEqual(merged.storedOres, { shiny: 999, glowy: 99, starry: 9 });
    assert.equal(merged.sliceTimestamps.storedOres, ts);
});

test('requireMinAppVersion enforces MIN_SUPPORTED_APP_VERSION for missing, below, equal, and above versions', () => {
    const runMiddleware = (req) => {
        let nextCalled = false;
        let statusCode = null;
        let jsonBody = null;
        const res = {
            status(code) {
                statusCode = code;
                return {
                    json(body) {
                        jsonBody = body;
                        return res;
                    }
                };
            }
        };
        requireMinAppVersion(/** @type {any} */ (req), /** @type {any} */ (res), () => {
            nextCalled = true;
        });
        return { nextCalled, statusCode, jsonBody };
    };

    const missing = runMiddleware({ headers: {}, body: {} });
    assert.equal(missing.nextCalled, false);
    assert.equal(missing.statusCode, 426);
    assert.equal(missing.jsonBody?.reason, 'updateRequired');

    const below = runMiddleware({ headers: { 'x-app-version': '1.9.9' }, body: {} });
    assert.equal(below.nextCalled, false);
    assert.equal(below.statusCode, 426);

    const equal = runMiddleware({ headers: { 'x-app-version': SERVER_CONSTANTS.MIN_SUPPORTED_APP_VERSION }, body: {} });
    assert.equal(equal.nextCalled, true);
    assert.equal(equal.statusCode, null);

    const above = runMiddleware({ headers: {}, body: { data: { appVersion: '9.9.9' } } });
    assert.equal(above.nextCalled, true);
    assert.equal(above.statusCode, null);
});

test('sanitizePreferences accepts system theme, currencyAuto, currency.auto, and deduplicated heroOrder', () => {
    const clean = sanitizePreferences({
        theme: 'system',
        currencyAuto: true,
        currency: { code: 'eur', auto: true },
        heroOrder: ['archerQueen', 'barbarianKing', 'archerQueen', 'invalidHero', 42]
    });

    assert.equal(clean.theme, 'system');
    assert.equal(clean.currencyAuto, true);
    assert.deepEqual(clean.currency, { code: 'EUR', auto: true });
    assert.deepEqual(clean.heroOrder, ['archerQueen', 'barbarianKing']);
});

test('sanitizePreferences preserves omitted theme/accentColor as undefined and mergeIncomingUiSettings retains existing values', () => {
    const { mergeIncomingUiSettings } = require('../services/userDataSanitizer.js');
    const clean = sanitizePreferences({
        language: 'de',
        currencyAuto: false
    });

    assert.equal(Object.hasOwn(clean, 'theme'), false);
    assert.equal(Object.hasOwn(clean, 'accentColor'), false);
    assert.equal(clean.language, 'de');
    assert.equal(clean.currencyAuto, false);

    const merged = mergeIncomingUiSettings(
        { language: 'de', updatedAt: 2000 },
        {
            theme: 'dark',
            accentColor: 'random',
            language: 'en',
            heroOrder: ['archerQueen', 'barbarianKing'],
            cardLayout: 'compact0',
            currency: { code: 'USD', auto: true, globalPricing: { USD: { pack1: 99 } } },
            updatedAt: 1000
        }
    );
    assert.equal(merged.theme, 'dark');
    assert.equal(merged.accentColor, 'random');
    assert.equal(merged.language, 'de');
    assert.deepEqual(merged.heroOrder, ['archerQueen', 'barbarianKing']);
    assert.equal(merged.cardLayout, 'compact0');
    assert.deepEqual(merged.currency, { code: 'USD', auto: true, globalPricing: { USD: { pack1: 99 } } });

    const resetPricing = mergeIncomingUiSettings(
        { currency: { code: 'EUR' }, updatedAt: 3000 },
        merged
    );
    assert.deepEqual(resetPricing.currency, { code: 'EUR', auto: true });
});
