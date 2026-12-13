import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { state } from '../../js/core/state.js';
import { loadTranslations } from '../../js/i18n/translator.js';
import { getChangelogHtml, _setCachedCommitsForTesting } from '../../js/services/changelogService.js';
import { showChangelogModal } from '../../js/components/changelog/changelogModal.js';
import { dom } from '../../js/dom/domElements.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '../..');
const enJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'js/i18n/en.json'), 'utf8'));
const deJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'js/i18n/de.json'), 'utf8'));
const zhJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'js/i18n/zh.json'), 'utf8'));

describe('Changelog Modal & Commits Button Visibility Domain Suite', () => {
    let originalWindow;
    let originalDocument;
    let mockElements;

    beforeEach(() => {
        originalWindow = global.window;
        originalDocument = global.document;

        mockElements = {
            'changelog-modal': {
                id: 'changelog-modal',
                classList: {
                    _classes: new Set(),
                    add(c) { this._classes.add(c); },
                    remove(c) { this._classes.delete(c); },
                    contains(c) { return this._classes.has(c); }
                }
            },
            'changelog-modal-body': {
                id: 'changelog-modal-body',
                innerHTML: ''
            },
            'changelog-commits-btn': {
                id: 'changelog-commits-btn',
                style: { display: 'none' }
            }
        };

        dom.overlay = {
            classList: {
                _classes: new Set(),
                add(c) { this._classes.add(c); },
                remove(c) { this._classes.delete(c); },
                contains(c) { return this._classes.has(c); }
            }
        };

        global.document = {
            getElementById: (id) => mockElements[id] || null,
            querySelector: () => null
        };

        global.window = {
            __ENV__: {
                APP_VERSION: '3.1.0'
            },
            isAppStartingUp: false
        };

        _setCachedCommitsForTesting([
            { hash: 'a673992', subject: 'test: validate inline HTML script syntax' },
            { hash: '407d3e0', subject: 'feat: optimize error alerts' }
        ]);
    });

    afterEach(() => {
        _setCachedCommitsForTesting(null);
        global.window = originalWindow;
        global.document = originalDocument;
    });

    test('commits button is displayed as inline-flex when commits exist and changelog is non-empty', async () => {
        const sampleChangelog = '<div class="changelog-container"><h3>v2.2.0</h3><ul><li>Feature 1</li></ul></div>';
        showChangelogModal(sampleChangelog);
        await Promise.resolve();

        const commitsBtn = mockElements['changelog-commits-btn'];
        const modal = mockElements['changelog-modal'];

        assert.equal(commitsBtn.hidden, false);
        assert.equal(modal.classList.contains('show'), true);
        assert.equal(mockElements['changelog-modal-body'].innerHTML, sampleChangelog);
    });

    test('commits button is hidden when cached commits is empty', async () => {
        _setCachedCommitsForTesting([]);
        const sampleChangelog = '<div class="changelog-container"><h3>v2.2.0</h3></div>';
        showChangelogModal(sampleChangelog);
        await Promise.resolve();

        const commitsBtn = mockElements['changelog-commits-btn'];
        assert.equal(commitsBtn.hidden, true);
    });

    test('commits button stays hidden if modal closes before async commit fetch resolves', async () => {
        const originalFetch = globalThis.fetch;
        let resolveFetch;
        globalThis.fetch = async (url) => {
            if (String(url).includes('/commits.json')) {
                return new Promise((resolve) => {
                    resolveFetch = () => resolve({
                        ok: true,
                        json: async () => [{ hash: 'abc1234', subject: 'feat: visible update' }]
                    });
                });
            }
            return { ok: false, status: 404 };
        };

        try {
            _setCachedCommitsForTesting(null);
            mockElements['changelog-commits-btn'].hidden = true;
            showChangelogModal('<div class="changelog-container"><h3>v2.2.0</h3></div>');
            assert.equal(mockElements['changelog-modal'].classList.contains('show'), true);

            mockElements['changelog-modal'].classList.remove('show');
            resolveFetch();
            await new Promise((resolve) => setTimeout(resolve, 20));

            assert.equal(mockElements['changelog-commits-btn'].hidden, true);
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    test('commits button is hidden when changelog content is empty', async () => {
        showChangelogModal('');
        await Promise.resolve();

        const commitsBtn = mockElements['changelog-commits-btn'];
        assert.equal(commitsBtn.hidden, true);
    });

    test('getChangelogHtml formats release dates across English, German, and Simplified Chinese locales', async () => {
        const originalFetch = globalThis.fetch;
        try {
            globalThis.fetch = async (url) => {
                if (typeof url === 'string') {
                    if (url.includes('/en.json')) return { ok: true, json: async () => enJson };
                    if (url.includes('/de.json')) return { ok: true, json: async () => deJson };
                    if (url.includes('/zh.json')) return { ok: true, json: async () => zhJson };
                }
                return { ok: false, status: 404 };
            };

            state.uiSettings = { language: 'en' };
            await loadTranslations('en');
            assert.match(getChangelogHtml(), /<span class="changelog-date">August 22, 2026<\/span>/);

            state.uiSettings = { language: 'de' };
            await loadTranslations('de');
            assert.match(getChangelogHtml(), /<span class="changelog-date">22\. August 2026<\/span>/);

            state.uiSettings = { language: 'zh' };
            await loadTranslations('zh');
            assert.match(getChangelogHtml(), /<span class="changelog-date">2026年8月22日<\/span>/);
        } finally {
            globalThis.fetch = originalFetch;
        }
    });
});
