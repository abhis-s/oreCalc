import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

if (typeof globalThis.window === 'undefined') {
    globalThis.window = {
        location: { origin: 'http://localhost' },
        addEventListener: () => {},
        removeEventListener: () => {},
        getComputedStyle: () => ({ display: 'block' }),
        matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })
    };
}
if (typeof globalThis.HTMLElement === 'undefined') {
    globalThis.HTMLElement = class {};
}
if (typeof globalThis.customElements === 'undefined') {
    globalThis.customElements = { get: () => null, define: () => {} };
}
if (typeof globalThis.Node === 'undefined') {
    globalThis.Node = { TEXT_NODE: 3 };
}
if (typeof globalThis.document === 'undefined') {
    globalThis.document = {
        querySelectorAll: () => [],
        querySelector: () => null,
        getElementById: () => null,
        addEventListener: () => {},
        removeEventListener: () => {},
        documentElement: { lang: '' },
        dispatchEvent: () => {}
    };
}

import { state } from '../../js/core/state.js';
import { translate, loadTranslations, hasAnyTranslations } from '../../js/i18n/translator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '../..');

const enJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'js/i18n/en.json'), 'utf8'));
const deJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'js/i18n/de.json'), 'utf8'));

globalThis.fetch = async (url) => {
    if (String(url).includes('/en.json')) return { ok: true, json: async () => enJson };
    if (String(url).includes('/de.json')) return { ok: true, json: async () => deJson };
    return { ok: false, status: 404 };
};

test('loadTranslations recovers from transient TypeError network failures', async () => {
    state.uiSettings = { language: 'en' };
    const origFetch = globalThis.fetch;
    const retryEn = JSON.parse(JSON.stringify(enJson));
    retryEn.entities.ores.shiny = 'Recovered Shiny Ore';
    let attempts = 0;

    globalThis.fetch = async (url) => {
        if (url.includes('/en.json')) {
            attempts += 1;
            if (attempts === 1) {
                throw new TypeError('Failed to fetch');
            }
            return { ok: true, json: async () => retryEn };
        }
        return { ok: false, status: 404 };
    };

    try {
        await loadTranslations('en');
        assert.equal(hasAnyTranslations(), true);
        assert.equal(translate('entities.ores.shiny'), 'Recovered Shiny Ore');
    } finally {
        globalThis.fetch = origFetch;
    }
});

test('loadTranslations falls back to CacheStorage when network fetches fail', async () => {
    state.uiSettings = { language: 'en' };
    const origFetch = globalThis.fetch;
    const origCaches = globalThis.caches;
    const cachedEn = JSON.parse(JSON.stringify(enJson));
    cachedEn.entities.ores.shiny = 'Cached Shiny Ore';

    globalThis.fetch = async () => {
        throw new TypeError('Failed to fetch');
    };
    globalThis.caches = {
        match: async (url) => (String(url).includes('/en.json')
            ? { ok: true, json: async () => cachedEn }
            : null)
    };

    try {
        await loadTranslations('en');
        assert.equal(translate('entities.ores.shiny'), 'Cached Shiny Ore');
    } finally {
        globalThis.fetch = origFetch;
        globalThis.caches = origCaches;
    }
});

test('translate resolves keys, switches active language, and interpolates placeholders with synthetic dictionaries', async () => {
    const origFetch = globalThis.fetch;
    const synthEn = {
        entities: { ores: { shiny: 'Synthetic Shiny EN' } },
        actions: { upgradeToLevel: 'EN {name} -> {level}' }
    };
    const synthDe = {
        entities: { ores: { shiny: 'Synthetisch Glanz DE' } },
        actions: { upgradeToLevel: 'DE {name} -> {level}' }
    };

    globalThis.fetch = async (url) => {
        if (String(url).includes('/en.json')) return { ok: true, json: async () => synthEn };
        if (String(url).includes('/de.json')) return { ok: true, json: async () => synthDe };
        return { ok: false, status: 404 };
    };

    try {
        state.uiSettings = { language: 'en' };
        await loadTranslations('en');
        assert.equal(translate('entities.ores.shiny'), 'Synthetic Shiny EN');
        assert.equal(translate('actions.upgradeToLevel', { name: 'Item', level: 18 }), 'EN Item -> 18');

        state.uiSettings = { language: 'de' };
        await loadTranslations('de');
        assert.equal(translate('entities.ores.shiny'), 'Synthetisch Glanz DE');
        assert.equal(translate('actions.upgradeToLevel', { name: 'Item', level: 18 }), 'DE Item -> 18');
    } finally {
        globalThis.fetch = origFetch;
    }
});

test('translate falls back to English with [EN] prefix when missing in non-English language', async () => {
    state.uiSettings = { language: 'de' };
    const origFetch = globalThis.fetch;
    const tempDe = JSON.parse(JSON.stringify(deJson));
    delete tempDe.views.settings.about.github; // remove a key from German to simulate missing translation

    globalThis.fetch = async (url) => {
        if (url.includes('/en.json')) return { ok: true, json: async () => enJson };
        if (url.includes('/de.json')) return { ok: true, json: async () => tempDe };
        return { ok: false, status: 404 };
    };

    try {
        await loadTranslations('en');
        await loadTranslations('de');

        const result = translate('views.settings.about.github');
        assert.equal(result, `[EN] ${enJson.views.settings.about.github}`);
    } finally {
        globalThis.fetch = origFetch;
    }
});

test('translate handles parameterized apiErrors.rateLimitedWithTime', async () => {
    state.uiSettings = { language: 'en' };
    await loadTranslations('en');

    const result = translate('apiErrors.rateLimitedWithTime:180');
    assert.ok(result.includes('3'));
});

test('translate falls back to raw key when translation does not exist', async () => {
    state.uiSettings = { language: 'en' };
    const missingKey = 'nonExistent.nested.key.name';
    assert.equal(translate(missingKey), missingKey);
});
