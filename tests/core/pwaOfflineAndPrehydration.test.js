import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { sweepObsoleteStorageKeys } from '../../js/core/storageMigrations.js';
import { removePlayerTag } from '../../js/core/playerStorage.js';
import { state } from '../../js/core/state.js';

describe('PWA Offline, Zero-Flash Startup & Pre-Hydration Contracts', () => {
    // Mock DOM and localStorage for unit test execution
    const mockStorage = new Map();
    const originalLocalStorage = globalThis.localStorage;
    const originalDocument = globalThis.document;

    beforeEach(() => {
        mockStorage.clear();
        globalThis.localStorage = {
            getItem: (key) => mockStorage.get(key) || null,
            setItem: (key, val) => mockStorage.set(key, String(val)),
            removeItem: (key) => mockStorage.delete(key),
            clear: () => mockStorage.clear(),
            get length() { return mockStorage.size; },
            key: (i) => Array.from(mockStorage.keys())[i] || null
        };
    });

    afterEach(() => {
        globalThis.localStorage = originalLocalStorage;
        globalThis.document = originalDocument;
    });

    test('sweepObsoleteStorageKeys purges legacy cached home snapshots and player names from localStorage', () => {
        globalThis.localStorage.setItem('clashCalc_cachedHomeProfile_8PJYGUJC', 'card-html');
        globalThis.localStorage.setItem('clashCalc_cachedPlayerName_8PJYGUJC', 'Player');
        globalThis.localStorage.setItem('clashCalc_cachedHomeOres_8PJYGUJC', '{"shiny":100}');
        globalThis.localStorage.setItem('clashCalc_playerTags', JSON.stringify(['8PJYGUJC']));
        globalThis.localStorage.setItem('clashCalc_player_8PJYGUJC', JSON.stringify({ playerProfile: { tag: '8PJYGUJC' } }));

        const deleted = sweepObsoleteStorageKeys(['8PJYGUJC']);

        assert.strictEqual(globalThis.localStorage.getItem('clashCalc_cachedHomeProfile_8PJYGUJC'), null);
        assert.strictEqual(globalThis.localStorage.getItem('clashCalc_cachedPlayerName_8PJYGUJC'), null);
        assert.strictEqual(globalThis.localStorage.getItem('clashCalc_cachedHomeOres_8PJYGUJC'), null);
        assert.ok(deleted.includes('clashCalc_cachedHomeProfile_8PJYGUJC'));
        assert.ok(deleted.includes('clashCalc_cachedPlayerName_8PJYGUJC'));
        assert.ok(deleted.includes('clashCalc_cachedHomeOres_8PJYGUJC'));
    });

    test('removePlayerTag purges player partition from disk', () => {
        globalThis.localStorage.setItem('clashCalc_player_8PJYGUJC', JSON.stringify({ playerProfile: { tag: '8PJYGUJC' } }));
        globalThis.localStorage.setItem('clashCalc_playerTags', JSON.stringify(['8PJYGUJC', '2PP']));

        state.savedPlayerTags = ['8PJYGUJC', '2PP'];
        removePlayerTag('8PJYGUJC');

        assert.strictEqual(globalThis.localStorage.getItem('clashCalc_player_8PJYGUJC'), null);
    });
});
