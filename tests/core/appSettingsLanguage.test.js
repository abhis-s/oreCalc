import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
    applyAppLanguage,
    initAppSettings,
    resetAppSettingsListenersForTesting
} from '../../js/components/common/appSettingsManager.js';
import { populateDropdowns } from '../../js/components/appSettings/appSettingsDisplay.js';
import { state } from '../../js/core/state.js';
import { STORAGE_KEY_MAP } from '../../js/core/constants.js';
import { loadTranslations } from '../../js/i18n/translator.js';

function mockGlobal(prop, value) {
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, prop);
    Object.defineProperty(globalThis, prop, {
        value,
        configurable: true,
        writable: true
    });
    return () => {
        if (originalDescriptor) {
            Object.defineProperty(globalThis, prop, originalDescriptor);
        } else {
            // @ts-ignore
            delete globalThis[prop];
        }
    };
}

describe('App Settings Language Synchronization Suite', () => {
    let cleanups = [];
    let storageMap = new Map();
    let pushedUrls = [];
    let replacedUrls = [];
    let dispatchedEvents = [];
    let hrefAssigned = false;

    beforeEach(() => {
        cleanups = [];
        storageMap = new Map();
        pushedUrls = [];
        replacedUrls = [];
        dispatchedEvents = [];
        hrefAssigned = false;
        resetAppSettingsListenersForTesting();
        state.uiSettings = {};

        cleanups.push(mockGlobal('fetch', async () => ({
            ok: true,
            json: async () => ({})
        })));

        cleanups.push(mockGlobal('localStorage', {
            getItem: (key) => storageMap.get(key) ?? null,
            setItem: (key, val) => storageMap.set(key, String(val)),
            removeItem: (key) => storageMap.delete(key),
            clear: () => storageMap.clear()
        }));

        let locationHref = 'https://clashcalc.com/damage-calculator/';
        const mockLocation = {
            origin: 'https://clashcalc.com',
            pathname: '/damage-calculator/',
            search: '',
            hash: '',
            get href() { return locationHref; },
            set href(val) {
                hrefAssigned = true;
                locationHref = val;
            }
        };

        cleanups.push(mockGlobal('history', {
            pushState: (_st, _ti, url) => pushedUrls.push(url),
            replaceState: (_st, _ti, url) => replacedUrls.push(url)
        }));

        cleanups.push(mockGlobal('window', {
            location: mockLocation,
            addEventListener: (type, handler) => {
                windowListeners[type] = handler;
            },
            removeEventListener: () => {}
        }));

        const windowListeners = {};
        cleanups.push(() => {
            for (const k of Object.keys(windowListeners)) {
                delete windowListeners[k];
            }
        });

        const selectAppLang = {
            id: 'app-language-select',
            value: 'en',
            options: [],
            replaceChildren() {
                this.options.length = 0;
            },
            appendChild(opt) {
                this.options.push(opt);
            },
            addEventListener: () => {}
        };
        const selectSettingsLang = { id: 'settings-language-select', value: 'en' };
        const selectWelcomeLang = { id: 'welcome-language-select', value: 'en' };

        const mockDoc = {
            documentElement: {
                lang: 'en',
                setAttribute: () => {},
                classList: { add: () => {}, remove: () => {}, toggle: () => {} },
                style: { setProperty: () => {}, getPropertyValue: () => '' }
            },
            body: {
                classList: { add: () => {}, remove: () => {}, toggle: () => {} },
                style: { setProperty: () => {}, getPropertyValue: () => '' }
            },
            head: { appendChild: () => {} },
            createElement: () => ({
                id: '',
                textContent: '',
                sheet: { insertRule: () => {} },
                setAttribute: () => {},
                getAttribute: () => null
            }),
            getElementById: (id) => {
                if (id === 'app-language-select') return selectAppLang;
                if (id === 'settings-language-select') return selectSettingsLang;
                if (id === 'welcome-language-select') return selectWelcomeLang;
                return null;
            },
            querySelector: () => null,
            querySelectorAll: () => [],
            addEventListener: (type, handler) => {
                if (!docListeners[type]) docListeners[type] = [];
                docListeners[type].push(handler);
            },
            removeEventListener: (type, handler) => {
                if (docListeners[type]) {
                    docListeners[type] = docListeners[type].filter(h => h !== handler);
                }
            },
            dispatchEvent: (evt) => {
                dispatchedEvents.push(evt.type);
                docListeners[evt.type]?.forEach(fn => fn(evt));
                return true;
            }
        };

        const docListeners = {};
        cleanups.push(() => {
            for (const k of Object.keys(docListeners)) {
                delete docListeners[k];
            }
        });

        cleanups.push(mockGlobal('document', mockDoc));
        cleanups.push(mockGlobal('CustomEvent', class CustomEvent {
            constructor(type, detail) {
                this.type = type;
                this.detail = detail;
            }
        }));
        cleanups.push(mockGlobal('Event', class Event {
            constructor(type) {
                this.type = type;
            }
        }));
    });

    afterEach(() => {
        cleanups.forEach(fn => fn());
        cleanups = [];
        resetAppSettingsListenersForTesting();
        state.uiSettings = {};
    });

    test('applyAppLanguage updates language in-place without page reload (no location.href mutation)', async () => {
        state.uiSettings = { language: 'en' };

        await applyAppLanguage('de', false);

        assert.equal(hrefAssigned, false);
        assert.equal(state.uiSettings.language, 'de');
        assert.equal(pushedUrls.length, 1);
        assert.equal(pushedUrls[0], '/de/damage-calculator/');

        const rawSettings = storageMap.get(STORAGE_KEY_MAP.appSettings.legacy);
        assert.ok(rawSettings);
        assert.ok(rawSettings.includes('"language":"de"'));

        const appSelect = globalThis.document.getElementById('app-language-select');
        assert.equal(appSelect.value, 'de');

        const settingsSelect = globalThis.document.getElementById('settings-language-select');
        assert.equal(settingsSelect.value, 'de');

        assert.ok(dispatchedEvents.includes('app:translate'));
        assert.ok(dispatchedEvents.includes('languageChanged'));
    });

    test('applyAppLanguage supports history replacement without reload when replaceUrl is true', async () => {
        state.uiSettings = { language: 'en' };

        await applyAppLanguage('tr', true);

        assert.equal(hrefAssigned, false);
        assert.equal(state.uiSettings.language, 'tr');
        assert.equal(replacedUrls.length, 1);
        assert.equal(replacedUrls[0], '/tr/damage-calculator/');
    });

    test('applyAppLanguage ignores unsupported language codes safely', async () => {
        state.uiSettings = { language: 'en' };

        await applyAppLanguage('unsupported');

        assert.equal(state.uiSettings.language, 'en');
        assert.equal(pushedUrls.length, 0);
    });

    test('cross-tab storage event updates language in-place without page reload', async () => {
        const windowListeners = {};
        globalThis.window.addEventListener = (type, handler) => {
            windowListeners[type] = handler;
        };

        state.uiSettings = { language: 'en' };
        initAppSettings();

        assert.ok(typeof windowListeners['storage'] === 'function');

        await windowListeners['storage']({
            key: STORAGE_KEY_MAP.appSettings.legacy,
            newValue: JSON.stringify({ language: 'zh', theme: 'dark', accentColor: 'blue' })
        });

        assert.equal(hrefAssigned, false);
        assert.equal(state.uiSettings.language, 'zh');
        assert.equal(pushedUrls.length, 1);
        assert.equal(pushedUrls[0], '/zh/damage-calculator/');
    });

    test('browser popstate event triggers in-place language update when path language changes', async () => {
        const windowListeners = {};
        globalThis.window.addEventListener = (type, handler) => {
            windowListeners[type] = handler;
        };

        state.uiSettings = { language: 'de' };
        initAppSettings();

        assert.ok(typeof windowListeners['popstate'] === 'function');

        // User pressed Back, browser location pathname reverted from /de/damage-calculator/ to /damage-calculator/
        globalThis.window.location.pathname = '/damage-calculator/';

        await windowListeners['popstate']();

        assert.equal(hrefAssigned, false);
        assert.equal(state.uiSettings.language, 'en');
        assert.equal(globalThis.document.documentElement.lang, 'en');
        assert.ok(dispatchedEvents.includes('languageChanged'));
    });

    test('initAppSettings prioritizes localized route path (/de/) over stored settings and initializes #app-language-select to de', () => {
        globalThis.window.location.pathname = '/de/ore-calculator/';
        storageMap.set(STORAGE_KEY_MAP.appSettings.legacy, JSON.stringify({ language: 'en', theme: 'dark' }));
        state.uiSettings = {};

        initAppSettings();

        const appSelect = globalThis.document.getElementById('app-language-select');
        assert.equal(appSelect.value, 'de');
    });

    test('populateDropdowns preserves active language selection without reverting to en', () => {
        globalThis.window.location.pathname = '/de/ore-calculator/';
        state.uiSettings = { language: 'de' };

        const appSelect = globalThis.document.getElementById('app-language-select');
        appSelect.value = 'de';

        populateDropdowns();

        assert.equal(appSelect.value, 'de');
    });

    test('app:translate event synchronizes #app-language-select value with state.uiSettings.language', () => {
        const appSelect = globalThis.document.getElementById('app-language-select');
        appSelect.value = 'en';
        state.uiSettings = { language: 'de' };
        globalThis.window.location.pathname = '/de/ore-calculator/';

        initAppSettings();

        globalThis.document.dispatchEvent(new CustomEvent('app:translate', { detail: { language: 'de' } }));

        assert.equal(appSelect.value, 'de');
    });

    test('applyAppLanguage dispatches languageChanged and app:translate once when locale dictionaries are loaded', async () => {
        globalThis.fetch = async () => ({
            ok: true,
            json: async () => ({
                actions: { save: 'Save' },
                entities: { ores: { shiny: 'Shiny' } }
            })
        });

        await loadTranslations('en');
        await loadTranslations('de');
        state.uiSettings = { language: 'en' };
        dispatchedEvents.length = 0;

        await applyAppLanguage('de', false);

        assert.equal(dispatchedEvents.filter(type => type === 'languageChanged').length, 1);
        assert.equal(dispatchedEvents.filter(type => type === 'app:translate').length, 1);
    });
});
