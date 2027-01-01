import { test } from 'node:test';
import assert from 'node:assert/strict';

import { getApiBaseUrl } from '../../js/services/apiService.js';

test('getApiBaseUrl resolves api.clashcalc.com for clashcalc.com origins', () => {
    assert.equal(getApiBaseUrl('clashcalc.com'), 'https://api.clashcalc.com');
    assert.equal(getApiBaseUrl('www.clashcalc.com'), 'https://api.clashcalc.com');
    assert.equal(getApiBaseUrl('beta.clashcalc.com'), 'https://api.clashcalc.com');
    assert.equal(getApiBaseUrl('staging.clashcalc.com'), 'https://api.clashcalc.com');
});

test('getApiBaseUrl falls back safely to api.clashcalc.com for localhost, other, or empty hosts', () => {
    assert.equal(getApiBaseUrl('localhost'), 'https://api.clashcalc.com');
    assert.equal(getApiBaseUrl('example.test'), 'https://api.clashcalc.com');
    assert.equal(getApiBaseUrl(''), 'https://api.clashcalc.com');
    assert.equal(getApiBaseUrl(undefined), 'https://api.clashcalc.com');
});

test('getApiBaseUrl applies window.__ENV__.PUBLIC_API_BASE_URL for non-canonical hosts and locks clashcalc.com origins to production API', () => {
    const originalWindow = globalThis.window;
    globalThis.window = /** @type {any} */ ({
        location: { hostname: 'localhost' },
        __ENV__: { PUBLIC_API_BASE_URL: 'http://localhost:3000' }
    });

    try {
        assert.equal(getApiBaseUrl(), 'http://localhost:3000');
        assert.equal(getApiBaseUrl('localhost'), 'http://localhost:3000');
        assert.equal(getApiBaseUrl('clashcalc.com'), 'https://api.clashcalc.com');
        assert.equal(getApiBaseUrl('beta.clashcalc.com'), 'https://api.clashcalc.com');
    } finally {
        if (originalWindow === undefined) {
            delete globalThis.window;
        } else {
            globalThis.window = originalWindow;
        }
    }
});
