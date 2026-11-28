import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { generateLocalizedHtml } = require('../../scripts/build/htmlLocalizer.js');

import {
    getLanguageFromPath,
    detectLanguage,
    syncLanguageUrl,
    getLocalizedPath,
    isValidRoute,
    normalizeRoutePath,
    findRouteByPath,
    findRouteById,
    buildLocalizedRouteHref
} from '../../js/core/languageRouter.js';
import { state } from '../../js/core/state.js';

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

describe('Language Router Domain Suite', () => {
    let cleanups = [];

    beforeEach(() => {
        cleanups = [];
        state.uiSettings = {};
    });

    afterEach(() => {
        cleanups.forEach(fn => fn());
        cleanups = [];
        state.uiSettings = {};
    });

    describe('getLanguageFromPath', () => {
        test('returns null on root or empty paths', () => {
            const cleanupWindow = mockGlobal('window', { location: { pathname: '/' } });
            cleanups.push(cleanupWindow);
            assert.equal(getLanguageFromPath(), null);
        });

        test('extracts supported language codes from path', () => {
            const paths = [
                { path: '/en', expected: 'en' },
                { path: '/en/', expected: 'en' },
                { path: '/en/planner', expected: 'en' },
                { path: '/de', expected: 'de' },
                { path: '/de/', expected: 'de' },
                { path: '/de/settings', expected: 'de' },
                { path: '/tr', expected: 'tr' },
                { path: '/tr/', expected: 'tr' },
                { path: '/zh', expected: 'zh' },
                { path: '/zh/equipment', expected: 'zh' }
            ];

            for (const { path, expected } of paths) {
                const cleanup = mockGlobal('window', { location: { pathname: path } });
                assert.equal(getLanguageFromPath(), expected, `Failed for path: ${path}`);
                cleanup();
            }
        });

        test('returns null for unknown language or non-language prefixes', () => {
            const paths = ['/fr', '/es', '/privacy', '/terms', '/licenses', '/some/nested/route'];
            for (const path of paths) {
                const cleanup = mockGlobal('window', { location: { pathname: path } });
                assert.equal(getLanguageFromPath(), null, `Should return null for: ${path}`);
                cleanup();
            }
        });
    });

    describe('detectLanguage', () => {
        test('prioritizes path language when present in URL', () => {
            cleanups.push(mockGlobal('window', { location: { pathname: '/de/' } }));
            cleanups.push(mockGlobal('localStorage', { getItem: () => 'tr' }));
            cleanups.push(mockGlobal('navigator', { languages: ['zh-CN', 'en'] }));
            state.uiSettings = { language: 'zh' };

            assert.equal(detectLanguage(), 'de');
        });

        test('falls back to saved state or localStorage when path has no language prefix', () => {
            cleanups.push(mockGlobal('window', { location: { pathname: '/' } }));
            cleanups.push(mockGlobal('localStorage', { getItem: (key) => key === 'oreCalc_appSettings' ? JSON.stringify({ language: 'tr' }) : null }));
            cleanups.push(mockGlobal('navigator', { languages: ['zh-CN', 'en'] }));
            state.uiSettings = {};

            assert.equal(detectLanguage(), 'tr');
        });

        test('falls back to clashCalc_appSettings when path has no language prefix', () => {
            cleanups.push(mockGlobal('window', { location: { pathname: '/' } }));
            cleanups.push(mockGlobal('localStorage', { getItem: (key) => key === 'clashCalc_appSettings' ? JSON.stringify({ language: 'de' }) : null }));
            cleanups.push(mockGlobal('navigator', { languages: ['en'] }));
            state.uiSettings = {};

            assert.equal(detectLanguage(), 'de');
        });

        test('respects localStorage saved language when state.uiSettings.language is auto', () => {
            cleanups.push(mockGlobal('window', { location: { pathname: '/' } }));
            cleanups.push(mockGlobal('localStorage', { getItem: (key) => key === 'clashCalc_appSettings' ? JSON.stringify({ language: 'de' }) : null }));
            cleanups.push(mockGlobal('navigator', { languages: ['tr', 'en'] }));
            state.uiSettings = { language: 'auto' };

            assert.equal(detectLanguage(), 'de');
        });

        test('falls back to navigator.languages when no saved preference exists', () => {
            cleanups.push(mockGlobal('window', { location: { pathname: '/' } }));
            cleanups.push(mockGlobal('localStorage', { getItem: () => null }));
            cleanups.push(mockGlobal('navigator', { languages: ['zh-CN', 'en'] }));
            state.uiSettings = {};

            assert.equal(detectLanguage(), 'zh');
        });

        test('defaults to English (en) when no matching language is detected', () => {
            cleanups.push(mockGlobal('window', { location: { pathname: '/' } }));
            cleanups.push(mockGlobal('localStorage', { getItem: () => null }));
            cleanups.push(mockGlobal('navigator', { languages: ['fr-FR', 'es-ES'] }));
            state.uiSettings = {};

            assert.equal(detectLanguage(), 'en');
        });
    });

    describe('syncLanguageUrl', () => {
        test('normalizes /en/ to clean root / on initial visit without full reload', () => {
            let replacedUrl = null;
            let pushedUrl = null;
            const mockCanonical = { href: '' };

            cleanups.push(mockGlobal('window', {
                location: { pathname: '/en/', hash: '' }
            }));
            cleanups.push(mockGlobal('document', {
                documentElement: { lang: '' },
                querySelector: (sel) => sel === 'link[rel="canonical"]' ? mockCanonical : null
            }));
            cleanups.push(mockGlobal('history', {
                replaceState: (_state, _title, url) => { replacedUrl = url; },
                pushState: (_state, _title, url) => { pushedUrl = url; }
            }));

            syncLanguageUrl('en', true);

            assert.equal(replacedUrl, '/');
            assert.equal(pushedUrl, null);
            assert.equal(globalThis.document.documentElement.lang, 'en');
            assert.equal(mockCanonical.href, 'https://clashcalc.com/');
        });

        test('normalizes /en/#planner to /#planner without duplicating /en/', () => {
            let replacedUrl = null;
            const mockCanonical = { href: '' };

            cleanups.push(mockGlobal('window', {
                location: { pathname: '/en/', hash: '#planner' }
            }));
            cleanups.push(mockGlobal('document', {
                documentElement: { lang: '' },
                querySelector: (sel) => sel === 'link[rel="canonical"]' ? mockCanonical : null
            }));
            cleanups.push(mockGlobal('history', {
                replaceState: (_state, _title, url) => { replacedUrl = url; },
                pushState: () => {}
            }));

            syncLanguageUrl('en', true);

            assert.equal(replacedUrl, '/#planner');
            assert.equal(globalThis.document.documentElement.lang, 'en');
            assert.equal(mockCanonical.href, 'https://clashcalc.com/');
        });

        test('switches language from /de/#equipment to English /#equipment cleanly', () => {
            let pushedUrl = null;
            const mockCanonical = { href: '' };

            cleanups.push(mockGlobal('window', {
                location: { pathname: '/de/', hash: '#equipment' }
            }));
            cleanups.push(mockGlobal('document', {
                documentElement: { lang: 'de' },
                querySelector: (sel) => sel === 'link[rel="canonical"]' ? mockCanonical : null
            }));
            cleanups.push(mockGlobal('history', {
                replaceState: () => {},
                pushState: (_state, _title, url) => { pushedUrl = url; }
            }));

            syncLanguageUrl('en', false);

            assert.equal(pushedUrl, '/#equipment');
            assert.equal(globalThis.document.documentElement.lang, 'en');
            assert.equal(mockCanonical.href, 'https://clashcalc.com/');
        });

        test('switches language from root /#planner to German /de/#planner', () => {
            let pushedUrl = null;
            const mockCanonical = { href: '' };

            cleanups.push(mockGlobal('window', {
                location: { pathname: '/', hash: '#planner' }
            }));
            cleanups.push(mockGlobal('document', {
                documentElement: { lang: 'en' },
                querySelector: (sel) => sel === 'link[rel="canonical"]' ? mockCanonical : null
            }));
            cleanups.push(mockGlobal('history', {
                replaceState: () => {},
                pushState: (_state, _title, url) => { pushedUrl = url; }
            }));

            syncLanguageUrl('de', false);

            assert.equal(pushedUrl, '/de/#planner');
            assert.equal(globalThis.document.documentElement.lang, 'de');
            assert.equal(mockCanonical.href, 'https://clashcalc.com/de/');
        });

        test('falls back to replaceState when userActivation hasBeenActive is false even if replace is false', () => {
            let pushedUrl = null;
            let replacedUrl = null;
            const mockCanonical = { href: '' };

            cleanups.push(mockGlobal('window', {
                location: { pathname: '/', hash: '#planner' }
            }));
            cleanups.push(mockGlobal('document', {
                documentElement: { lang: 'en' },
                querySelector: (sel) => sel === 'link[rel="canonical"]' ? mockCanonical : null
            }));
            cleanups.push(mockGlobal('history', {
                replaceState: (_state, _title, url) => { replacedUrl = url; },
                pushState: (_state, _title, url) => { pushedUrl = url; }
            }));

            const prevActivation = Object.getOwnPropertyDescriptor(globalThis.navigator, 'userActivation');
            Object.defineProperty(globalThis.navigator, 'userActivation', {
                configurable: true,
                get: () => ({ hasBeenActive: false, isActive: false })
            });
            cleanups.push(() => {
                if (prevActivation) {
                    Object.defineProperty(globalThis.navigator, 'userActivation', prevActivation);
                } else {
                    delete (/** @type {any} */ (globalThis.navigator)).userActivation;
                }
            });

            syncLanguageUrl('de', false);

            assert.equal(pushedUrl, null, 'Must NOT pushState without user activation');
            assert.equal(replacedUrl, '/de/#planner', 'Must replaceState when user activation is absent');
        });

        test('strips trailing index.html from localized URLs and canonicals', () => {
            let replacedUrl = null;
            const mockCanonical = { href: '' };

            cleanups.push(mockGlobal('window', {
                location: { pathname: '/index.html', search: '', hash: '' }
            }));
            cleanups.push(mockGlobal('document', {
                documentElement: { lang: '' },
                querySelector: (sel) => sel === 'link[rel="canonical"]' ? mockCanonical : null
            }));
            cleanups.push(mockGlobal('history', {
                replaceState: (_state, _title, url) => { replacedUrl = url; },
                pushState: () => {}
            }));

            syncLanguageUrl('en', true);
            assert.equal(replacedUrl, '/');
            assert.equal(mockCanonical.href, 'https://clashcalc.com/');

            globalThis.window.location.pathname = '/ore-calculator/index.html';
            syncLanguageUrl('de', true);
            assert.equal(replacedUrl, '/de/ore-calculator/');
            assert.equal(mockCanonical.href, 'https://clashcalc.com/de/ore-calculator/');
        });

        test('ignores unsupported language codes safely', () => {
            let pushedUrl = null;
            cleanups.push(mockGlobal('history', {
                pushState: (_s, _t, url) => { pushedUrl = url; },
                replaceState: () => {}
            }));

            syncLanguageUrl('unsupported');
            assert.equal(pushedUrl, null);
        });

        test('switches language on standalone tool sub-routes retaining trailing slash and query params', () => {
            let pushedUrl = null;
            const mockCanonical = { href: '' };

            cleanups.push(mockGlobal('window', {
                location: { pathname: '/hero-journey/', search: '?tag=8PJYGUJC', hash: '' }
            }));
            cleanups.push(mockGlobal('document', {
                documentElement: { lang: 'en' },
                querySelector: (sel) => sel === 'link[rel="canonical"]' ? mockCanonical : null
            }));
            cleanups.push(mockGlobal('history', {
                replaceState: () => {},
                pushState: (_state, _title, url) => { pushedUrl = url; }
            }));

            syncLanguageUrl('de', false);

            assert.equal(pushedUrl, '/de/hero-journey/?tag=8PJYGUJC');
            assert.equal(globalThis.document.documentElement.lang, 'de');
            assert.equal(mockCanonical.href, 'https://clashcalc.com/de/hero-journey/');
        });

        test('normalizes sub-route without trailing slash to include trailing slash', () => {
            let replacedUrl = null;
            const mockCanonical = { href: '' };

            cleanups.push(mockGlobal('window', {
                location: { pathname: '/de/hero-journey', search: '?tag=8PJYGUJC', hash: '' }
            }));
            cleanups.push(mockGlobal('document', {
                documentElement: { lang: 'de' },
                querySelector: (sel) => sel === 'link[rel="canonical"]' ? mockCanonical : null
            }));
            cleanups.push(mockGlobal('history', {
                replaceState: (_state, _title, url) => { replacedUrl = url; },
                pushState: () => {}
            }));

            syncLanguageUrl('de', true);

            assert.equal(replacedUrl, '/de/hero-journey/?tag=8PJYGUJC');
            assert.equal(globalThis.document.documentElement.lang, 'de');
            assert.equal(mockCanonical.href, 'https://clashcalc.com/de/hero-journey/');
        });
    });

    describe('getLocalizedPath', () => {
        test('constructs localized sub-routes for damage calculator preserving trailing slash', () => {
            assert.equal(getLocalizedPath('de', { pathname: '/damage-calculator/' }), '/de/damage-calculator/');
            assert.equal(getLocalizedPath('tr', { pathname: '/damage-calculator/' }), '/tr/damage-calculator/');
            assert.equal(getLocalizedPath('zh', { pathname: '/damage-calculator/' }), '/zh/damage-calculator/');
            assert.equal(getLocalizedPath('en', { pathname: '/damage-calculator/' }), '/damage-calculator/');
        });

        test('switches between localized sub-routes and English without duplicating language codes', () => {
            assert.equal(getLocalizedPath('en', { pathname: '/de/damage-calculator/' }), '/damage-calculator/');
            assert.equal(getLocalizedPath('tr', { pathname: '/de/damage-calculator/' }), '/tr/damage-calculator/');
            assert.equal(getLocalizedPath('zh', { pathname: '/tr/hero-journey/' }), '/zh/hero-journey/');
        });

        test('preserves search query parameters and hash fragments on sub-routes', () => {
            const loc = {
                pathname: '/hero-journey/',
                search: '?tag=8PJYGUJC',
                hash: '#milestones'
            };
            assert.equal(getLocalizedPath('de', loc), '/de/hero-journey/?tag=8PJYGUJC#milestones');
            assert.equal(getLocalizedPath('en', loc), '/hero-journey/?tag=8PJYGUJC#milestones');

            const localizedLoc = {
                pathname: '/de/damage-calculator/',
                search: '?_t=1789835700',
                hash: '#defense'
            };
            assert.equal(getLocalizedPath('en', localizedLoc), '/damage-calculator/?_t=1789835700#defense');
            assert.equal(getLocalizedPath('tr', localizedLoc), '/tr/damage-calculator/?_t=1789835700#defense');
        });

        test('normalizes root path between English and non-English locales', () => {
            assert.equal(getLocalizedPath('de', { pathname: '/' }), '/de/');
            assert.equal(getLocalizedPath('tr', { pathname: '/' }), '/tr/');
            assert.equal(getLocalizedPath('en', { pathname: '/' }), '/');
            assert.equal(getLocalizedPath('en', { pathname: '/de/' }), '/');
            assert.equal(getLocalizedPath('zh', { pathname: '/de/' }), '/zh/');
        });

        test('falls back safely to root path if location is missing or empty', () => {
            assert.equal(getLocalizedPath('de', null), '/de/');
            assert.equal(getLocalizedPath('en', null), '/');
        });

        test('falls back to English when target language is not supported on legal routes', () => {
            assert.equal(getLocalizedPath('zh', { pathname: '/privacy/' }), '/privacy/');
            assert.equal(getLocalizedPath('de', { pathname: '/privacy/' }), '/de/privacy/');
            assert.equal(getLocalizedPath('tr', { pathname: '/terms/' }), '/terms/');
            assert.equal(getLocalizedPath('de', { pathname: '/licenses/' }), '/licenses/');
        });
    });

    describe('isValidRoute', () => {
        test('recognizes standard application routes and root pages', () => {
            assert.equal(isValidRoute('/'), true);
            assert.equal(isValidRoute('/index.html'), true);
            assert.equal(isValidRoute('/404'), true);
            assert.equal(isValidRoute('/404.html'), true);
            assert.equal(isValidRoute('/hero-journey'), true);
            assert.equal(isValidRoute('/ore-calculator'), true);
            assert.equal(isValidRoute('/ore-calculator/'), true);
            assert.equal(isValidRoute('/damage-calculator'), true);
            assert.equal(isValidRoute('/damage-calculator/'), true);
            assert.equal(isValidRoute('/privacy'), true);
            assert.equal(isValidRoute('/terms'), true);
            assert.equal(isValidRoute('/licenses'), true);
        });

        test('recognizes valid localized routes and subroutes', () => {
            assert.equal(isValidRoute('/en'), true);
            assert.equal(isValidRoute('/en/'), true);
            assert.equal(isValidRoute('/en/hero-journey'), true);
            assert.equal(isValidRoute('/en/ore-calculator'), true);
            assert.equal(isValidRoute('/en/damage-calculator'), true);
            assert.equal(isValidRoute('/de'), true);
            assert.equal(isValidRoute('/de/'), true);
            assert.equal(isValidRoute('/de/hero-journey'), true);
            assert.equal(isValidRoute('/de/ore-calculator'), true);
            assert.equal(isValidRoute('/de/damage-calculator'), true);
            assert.equal(isValidRoute('/de/privacy'), true);
            assert.equal(isValidRoute('/de/terms'), true);
            assert.equal(isValidRoute('/tr/hero-journey'), true);
            assert.equal(isValidRoute('/tr/ore-calculator'), true);
            assert.equal(isValidRoute('/tr/damage-calculator'), true);
            assert.equal(isValidRoute('/zh/hero-journey'), true);
            assert.equal(isValidRoute('/zh/ore-calculator'), true);
            assert.equal(isValidRoute('/zh/damage-calculator'), true);
        });

        test('rejects unrecognized routes and fake path subroutes', () => {
            assert.equal(isValidRoute('/unknown-page'), false);
            assert.equal(isValidRoute('/de/unknown-subroute'), false);
            assert.equal(isValidRoute('/de/planner'), false);
            assert.equal(isValidRoute('/de/settings'), false);
            assert.equal(isValidRoute('/tr/income'), false);
            assert.equal(isValidRoute('/zh/equipment'), false);
            assert.equal(isValidRoute('/fr/planner'), false);
            assert.equal(isValidRoute('/hero-journey/random'), false);
        });
    });

    describe('Two-Tier Language Priority & SSR Brand Routing', () => {
        test('URL path language takes absolute precedence over saved local storage language', () => {
            cleanups.push(mockGlobal('window', { location: { pathname: '/tr/' } }));
            cleanups.push(mockGlobal('localStorage', {
                getItem: (key) => key === 'clashCalc_appSettings' ? JSON.stringify({ language: 'de' }) : null
            }));
            state.uiSettings = { language: 'en' };

            assert.equal(detectLanguage(), 'tr');
        });

        test('root path without language prefix falls back to saved local storage language and synchronizes URL', () => {
            let replacedUrl = null;
            cleanups.push(mockGlobal('window', { location: { pathname: '/' } }));
            cleanups.push(mockGlobal('localStorage', {
                getItem: (key) => key === 'clashCalc_appSettings' ? JSON.stringify({ language: 'de' }) : null
            }));
            cleanups.push(mockGlobal('document', {
                documentElement: { lang: '' },
                querySelector: () => null
            }));
            cleanups.push(mockGlobal('history', {
                replaceState: (_state, _title, url) => { replacedUrl = url; },
                pushState: () => {}
            }));
            state.uiSettings = {};

            const detected = detectLanguage();
            assert.equal(detected, 'de');

            syncLanguageUrl(detected, true);
            assert.equal(replacedUrl, '/de/');
        });

        test('SSR generateLocalizedHtml rewrites brand logo links to localized paths for non-English locales', () => {
            const rawHeaderHtml = [
                '<div class="header">',
                '    <a href="/" class="brand-title-link" aria-label="ClashCalc Home">ClashCalc</a>',
                '    <a href="/" class="landing-brand">Brand</a>',
                '</div>'
            ].join('\n');

            const deHtml = generateLocalizedHtml(rawHeaderHtml, 'de', ['en', 'de', 'tr', 'zh'], false);
            assert.ok(deHtml.includes('href="/de/" class="brand-title-link"'), 'Must rewrite brand-title-link to /de/');
            assert.ok(deHtml.includes('href="/de/" class="landing-brand"'), 'Must rewrite landing-brand to /de/');

            const trHtml = generateLocalizedHtml(rawHeaderHtml, 'tr', ['en', 'de', 'tr', 'zh'], false);
            assert.ok(trHtml.includes('href="/tr/" class="brand-title-link"'), 'Must rewrite brand-title-link to /tr/');
            assert.ok(trHtml.includes('href="/tr/" class="landing-brand"'), 'Must rewrite landing-brand to /tr/');

            const enHtml = generateLocalizedHtml(rawHeaderHtml, 'en', ['en', 'de', 'tr', 'zh'], true);
            assert.ok(enHtml.includes('href="/" class="brand-title-link"'), 'English must preserve root / for brand-title-link');
            assert.ok(enHtml.includes('href="/" class="landing-brand"'), 'English must preserve root / for landing-brand');
        });
    });

    describe('Canonical Route Resolution & Localized Href Builder', () => {
        test('normalizeRoutePath, findRouteByPath, and findRouteById resolve app routes cleanly', () => {
            assert.equal(normalizeRoutePath('/de/damage-calculator/index.html?tag=ABC#eq'), '/damage-calculator/');
            assert.equal(normalizeRoutePath('https://clashcalc.com/tr/hero-journey'), '/hero-journey/');
            assert.equal(normalizeRoutePath('/en/'), '/');
            assert.equal(findRouteByPath('/de/ore-calculator')?.id, 'ore-calculator');
            assert.equal(findRouteById('damage-calculator')?.path, '/damage-calculator/');
            assert.equal(findRouteByPath('/privacy/'), null);
            assert.equal(isValidRoute('/app-management/'), true);
            assert.equal(isValidRoute('/de/app-management/'), true);
            assert.equal(isValidRoute('/de/index.html'), true);
            assert.equal(isValidRoute('/ore-calculator/index.html'), true);
            assert.equal(isValidRoute('/de/privacy/index.html'), true);
            assert.equal(isValidRoute('/tr/privacy/index.html'), false);
            assert.equal(isValidRoute('/unknown/index.html'), false);
        });

        test('buildLocalizedRouteHref enforces locale availability and player tag eligibility', () => {
            assert.equal(buildLocalizedRouteHref('/ore-calculator/', { lang: 'de', playerTag: '#8pjygujc' }), '/de/ore-calculator/?tag=8PJYGUJC');
            assert.equal(buildLocalizedRouteHref('/damage-calculator/', { lang: 'en', playerTag: '8PJYGUJC', preserveTag: false }), '/damage-calculator/');
            assert.equal(buildLocalizedRouteHref('/', { lang: 'de', playerTag: '#8PJYGUJC' }), '/de/');
            assert.equal(buildLocalizedRouteHref('/account/', { lang: 'tr', playerTag: '#8PJYGUJC' }), '/tr/account/');
            assert.equal(buildLocalizedRouteHref('/licenses/', { lang: 'de', playerTag: '#8PJYGUJC' }), '/licenses/');
            assert.equal(buildLocalizedRouteHref('/privacy/', { lang: 'de' }), '/de/privacy/');
            assert.equal(buildLocalizedRouteHref('/privacy/', { lang: 'tr' }), '/privacy/');
        });
    });
});
