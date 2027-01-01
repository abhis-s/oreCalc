import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
    resolveAppRoute,
    isNavigableLink,
    navigateTo,
    registerAppRoute,
    registerNavigatorUiHooks,
    initAppShellNavigator
} from '../../js/core/appShellNavigator.js';
import { computeSynchronizedBodyClasses } from '../../js/core/appShellDomSync.js';

describe('Persistent App Shell Navigator Suite', () => {

    describe('Canonical Route Resolution', () => {
        test('resolves root and localized landing hub paths', () => {
            assert.equal(resolveAppRoute('/'), 'hub');
            assert.equal(resolveAppRoute(''), 'hub');
            assert.equal(resolveAppRoute('/de'), 'hub');
            assert.equal(resolveAppRoute('/de/'), 'hub');
            assert.equal(resolveAppRoute('/tr'), 'hub');
            assert.equal(resolveAppRoute('/tr/'), 'hub');
            assert.equal(resolveAppRoute('/zh'), 'hub');
            assert.equal(resolveAppRoute('/zh/'), 'hub');
        });

        test('resolves ore-calculator paths across locales', () => {
            assert.equal(resolveAppRoute('/ore-calculator'), 'ore-calculator');
            assert.equal(resolveAppRoute('/ore-calculator/'), 'ore-calculator');
            assert.equal(resolveAppRoute('/de/ore-calculator'), 'ore-calculator');
            assert.equal(resolveAppRoute('/de/ore-calculator/'), 'ore-calculator');
            assert.equal(resolveAppRoute('/tr/ore-calculator/'), 'ore-calculator');
            assert.equal(resolveAppRoute('/zh/ore-calculator/'), 'ore-calculator');
        });

        test('resolves hero-journey paths across locales', () => {
            assert.equal(resolveAppRoute('/hero-journey'), 'hero-journey');
            assert.equal(resolveAppRoute('/hero-journey/'), 'hero-journey');
            assert.equal(resolveAppRoute('/de/hero-journey'), 'hero-journey');
            assert.equal(resolveAppRoute('/de/hero-journey/'), 'hero-journey');
            assert.equal(resolveAppRoute('/tr/hero-journey/'), 'hero-journey');
            assert.equal(resolveAppRoute('/zh/hero-journey/'), 'hero-journey');
        });

        test('resolves damage-calculator paths across locales', () => {
            assert.equal(resolveAppRoute('/damage-calculator'), 'damage-calculator');
            assert.equal(resolveAppRoute('/damage-calculator/'), 'damage-calculator');
            assert.equal(resolveAppRoute('/de/damage-calculator'), 'damage-calculator');
            assert.equal(resolveAppRoute('/de/damage-calculator/'), 'damage-calculator');
            assert.equal(resolveAppRoute('/tr/damage-calculator/'), 'damage-calculator');
            assert.equal(resolveAppRoute('/zh/damage-calculator/'), 'damage-calculator');
        });

        test('resolves account paths across locales', () => {
            assert.equal(resolveAppRoute('/account'), 'account');
            assert.equal(resolveAppRoute('/account/'), 'account');
            assert.equal(resolveAppRoute('/de/account'), 'account');
            assert.equal(resolveAppRoute('/de/account/'), 'account');
            assert.equal(resolveAppRoute('/tr/account/'), 'account');
            assert.equal(resolveAppRoute('/zh/account/'), 'account');
        });

        test('rejects legal pages and external paths as non-soft-navigable', () => {
            assert.equal(resolveAppRoute('/privacy'), null);
            assert.equal(resolveAppRoute('/privacy/'), null);
            assert.equal(resolveAppRoute('/de/privacy/'), null);
            assert.equal(resolveAppRoute('/terms'), null);
            assert.equal(resolveAppRoute('/terms/'), null);
            assert.equal(resolveAppRoute('/licenses'), null);
            assert.equal(resolveAppRoute('/licenses/'), null);
            assert.equal(resolveAppRoute('/about/'), null);
            assert.equal(resolveAppRoute('/unknown/path'), null);
            assert.equal(resolveAppRoute(null), null);
            assert.equal(resolveAppRoute(''), 'hub');
        });
    });

    describe('Link Eligibility & Interception Rules', () => {
        /**
         * Creates a mock anchor element for testing link criteria.
         * @param {Record<string, string>} [attributes={}]
         * @returns {HTMLAnchorElement}
         */
        function createMockAnchor(attributes = {}) {
            return /** @type {HTMLAnchorElement} */ ({
                getAttribute: (name) => attributes[name] || null,
                hasAttribute: (name) => Object.hasOwn(attributes, name)
            });
        }

        test('accepts valid internal tool links', () => {
            const anchor = createMockAnchor({ href: '/hero-journey/' });
            const result = isNavigableLink(anchor);
            assert.equal(result.isNavigable, true);
            assert.equal(result.route, 'hero-journey');

            const damageWithTag = createMockAnchor({ href: '/damage-calculator/?tag=8PJYGUJC' });
            const damageResult = isNavigableLink(damageWithTag);
            assert.equal(damageResult.isNavigable, true);
            assert.equal(damageResult.route, 'damage-calculator');

            const oreWithTag = createMockAnchor({ href: '/ore-calculator/?tag=8PJYGUJC' });
            assert.equal(isNavigableLink(oreWithTag).isNavigable, true);
            assert.equal(isNavigableLink(oreWithTag).route, 'ore-calculator');
        });

        test('rejects hash-only and scheme links', () => {
            assert.equal(isNavigableLink(createMockAnchor({ href: '#' })).isNavigable, false);
            assert.equal(isNavigableLink(createMockAnchor({ href: '#section' })).isNavigable, false);
            assert.equal(isNavigableLink(createMockAnchor({ href: 'javascript:void(0)' })).isNavigable, false);
            assert.equal(isNavigableLink(createMockAnchor({ href: 'mailto:info@clashcalc.com' })).isNavigable, false);
            assert.equal(isNavigableLink(createMockAnchor({ href: 'tel:+123456789' })).isNavigable, false);
        });

        test('rejects links with target other than _self', () => {
            const anchorBlank = createMockAnchor({ href: '/ore-calculator/', target: '_blank' });
            assert.equal(isNavigableLink(anchorBlank).isNavigable, false);

            const anchorSelf = createMockAnchor({ href: '/ore-calculator/', target: '_self' });
            assert.equal(isNavigableLink(anchorSelf).isNavigable, true);
        });

        test('rejects download links', () => {
            const anchorDownload = createMockAnchor({ href: '/account/', download: '' });
            assert.equal(isNavigableLink(anchorDownload).isNavigable, false);
        });

        test('rejects keyboard modifier events and non-primary mouse clicks', () => {
            const anchor = createMockAnchor({ href: '/damage-calculator/' });

            const metaEvent = /** @type {MouseEvent} */ ({ metaKey: true, button: 0 });
            assert.equal(isNavigableLink(anchor, metaEvent).isNavigable, false);

            const ctrlEvent = /** @type {MouseEvent} */ ({ ctrlKey: true, button: 0 });
            assert.equal(isNavigableLink(anchor, ctrlEvent).isNavigable, false);

            const shiftEvent = /** @type {MouseEvent} */ ({ shiftKey: true, button: 0 });
            assert.equal(isNavigableLink(anchor, shiftEvent).isNavigable, false);

            const altEvent = /** @type {MouseEvent} */ ({ altKey: true, button: 0 });
            assert.equal(isNavigableLink(anchor, altEvent).isNavigable, false);

            const rightClickEvent = /** @type {MouseEvent} */ ({ button: 2 });
            assert.equal(isNavigableLink(anchor, rightClickEvent).isNavigable, false);

            const normalClickEvent = /** @type {MouseEvent} */ ({ button: 0 });
            assert.equal(isNavigableLink(anchor, normalClickEvent).isNavigable, true);
        });

        test('rejects non-navigable legal routes', () => {
            const anchorPrivacy = createMockAnchor({ href: '/privacy/' });
            assert.equal(isNavigableLink(anchorPrivacy).isNavigable, false);

            const anchorTerms = createMockAnchor({ href: '/terms/' });
            assert.equal(isNavigableLink(anchorTerms).isNavigable, false);
        });

        test('allows standalone-required tool routes in soft navigation', () => {
            const anchor = createMockAnchor({ href: '/app-management/' });
            const result = isNavigableLink(anchor);
            assert.equal(result.isNavigable, true);
            assert.equal(result.route, 'app-management');

            const anchorLocalized = createMockAnchor({ href: '/de/app-management/' });
            const localizedResult = isNavigableLink(anchorLocalized);
            assert.equal(localizedResult.isNavigable, true);
            assert.equal(localizedResult.route, 'app-management');
        });

        test('rejects modal target triggers and modal dismissal links', () => {
            const anchorModal = createMockAnchor({
                href: '/about/',
                'data-modal-target': 'running-costs-modal'
            });
            assert.equal(isNavigableLink(anchorModal).isNavigable, false);

            const anchorDialog = createMockAnchor({
                href: '/about/',
                'data-dialog-target': 'changelog-modal'
            });
            assert.equal(isNavigableLink(anchorDialog).isNavigable, false);

            const anchorDismiss = createMockAnchor({
                href: '#',
                'data-modal-dismiss': 'true'
            });
            assert.equal(isNavigableLink(anchorDismiss).isNavigable, false);
        });
    });

    describe('Synchronized Body Class Calculations', () => {
        test('preserves dark mode and projects target tool namespaces', () => {
            assert.equal(
                computeSynchronizedBodyClasses('dark-mode landing-page', 'hero-journey'),
                'dark-mode hero-journey-page'
            );
            assert.equal(
                computeSynchronizedBodyClasses('dark-mode hero-journey-page', 'damage-calculator'),
                'dark-mode damage-calc-page'
            );
            assert.equal(
                computeSynchronizedBodyClasses('dark-mode damage-calc-page', 'account'),
                'dark-mode account-page'
            );
            assert.equal(
                computeSynchronizedBodyClasses('dark-mode account-page', 'hub'),
                'dark-mode landing-page'
            );
            assert.equal(
                computeSynchronizedBodyClasses('dark-mode landing-page', 'ore-calculator'),
                'dark-mode'
            );
        });

        test('preserves light mode theme during transitions', () => {
            assert.equal(
                computeSynchronizedBodyClasses('light-mode landing-page', 'hero-journey'),
                'light-mode hero-journey-page'
            );
            assert.equal(
                computeSynchronizedBodyClasses('light-mode hero-journey-page', 'ore-calculator'),
                'light-mode'
            );
        });

        test('preserves active has-player badge across view transitions', () => {
            assert.equal(
                computeSynchronizedBodyClasses('dark-mode landing-page has-player', 'ore-calculator', true),
                'dark-mode has-player'
            );
            assert.equal(
                computeSynchronizedBodyClasses('dark-mode', 'hero-journey', true),
                'dark-mode hero-journey-page has-player'
            );
        });
    });

    describe('Drawer Forward Navigation & Modal History Contract', () => {
        test('initAppShellNavigator closes drawer without fetching when clicking same-page drawer link', () => {
            const prevWin = globalThis.window;
            const prevDoc = globalThis.document;
            const prevFetch = globalThis.fetch;

            let clickHandler = null;
            let closedDrawer = null;
            let fetchCount = 0;
            const mockDrawerEl = { id: 'navigation-drawer' };

            globalThis.window = /** @type {any} */ ({
                location: {
                    href: 'http://localhost/hero-journey/?tag=8PJYGUJC',
                    origin: 'http://localhost',
                    pathname: '/hero-journey/',
                    search: '?tag=8PJYGUJC',
                    hash: ''
                },
                history: { state: null },
                addEventListener: () => {}
            });
            globalThis.document = /** @type {any} */ ({
                getElementById: (id) => (id === 'navigation-drawer' ? mockDrawerEl : null),
                querySelectorAll: () => [],
                addEventListener: (type, fn) => {
                    if (type === 'click') clickHandler = fn;
                }
            });
            globalThis.fetch = async () => {
                fetchCount++;
                throw new Error('Should not fetch on same-page drawer click');
            };

            try {
                registerNavigatorUiHooks({
                    onCloseDrawer: (el) => {
                        closedDrawer = el;
                    }
                });
                initAppShellNavigator();
                assert.equal(typeof clickHandler, 'function');

                const samePageAnchor = {
                    getAttribute: (name) => (name === 'href' ? '/hero-journey/?tag=8PJYGUJC' : null),
                    hasAttribute: () => false,
                    closest: (sel) => {
                        if (sel === 'a') return samePageAnchor;
                        if (sel === '.navigation-drawer') return mockDrawerEl;
                        return null;
                    }
                };

                let defaultPrevented = false;
                clickHandler({
                    target: samePageAnchor,
                    button: 0,
                    preventDefault: () => { defaultPrevented = true; }
                });

                assert.equal(defaultPrevented, true);
                assert.equal(closedDrawer, mockDrawerEl);
                assert.equal(fetchCount, 0);
            } finally {
                globalThis.window = prevWin;
                globalThis.document = prevDoc;
                globalThis.fetch = prevFetch;
            }
        });

        test('initAppShellNavigator uses replaceState when navigating from drawer and pushState for standard links', async () => {
            const prevWin = globalThis.window;
            const prevDoc = globalThis.document;
            const prevFetch = globalThis.fetch;
            const prevDOMParser = globalThis.DOMParser;

            let clickHandler = null;
            const historyCalls = [];
            const mockDrawerEl = { id: 'navigation-drawer' };

            globalThis.window = /** @type {any} */ ({
                location: {
                    href: 'http://localhost/',
                    origin: 'http://localhost',
                    pathname: '/',
                    search: '',
                    hash: ''
                },
                history: {
                    state: null,
                    pushState: (_state, _title, url) => {
                        historyCalls.push({ type: 'push', url });
                        const parsed = new URL(url, 'http://localhost');
                        globalThis.window.location.href = parsed.href;
                        globalThis.window.location.pathname = parsed.pathname;
                        globalThis.window.location.search = parsed.search;
                    },
                    replaceState: (_state, _title, url) => {
                        historyCalls.push({ type: 'replace', url });
                        const parsed = new URL(url, 'http://localhost');
                        globalThis.window.location.href = parsed.href;
                        globalThis.window.location.pathname = parsed.pathname;
                        globalThis.window.location.search = parsed.search;
                    }
                },
                scrollTo: () => {},
                addEventListener: () => {}
            });
            globalThis.document = /** @type {any} */ ({
                title: 'ClashCalc',
                head: { querySelectorAll: () => [], appendChild: () => {} },
                body: { className: 'dark-mode landing-page', classList: { remove: () => {} }, appendChild: () => {} },
                documentElement: { dataset: {}, removeAttribute: () => {}, classList: { contains: () => true } },
                getElementById: () => null,
                querySelector: () => null,
                querySelectorAll: () => [],
                addEventListener: (type, fn) => {
                    if (type === 'click') clickHandler = fn;
                }
            });
            globalThis.fetch = async () => /** @type {any} */ ({
                ok: true,
                text: async () => '<!DOCTYPE html><html><head><title>Dest</title></head><body><main id="main-content"></main></body></html>'
            });
            globalThis.DOMParser = /** @type {any} */ (class {
                parseFromString() {
                    return {
                        title: 'Dest',
                        querySelector: () => null,
                        querySelectorAll: () => [],
                        getElementById: () => null
                    };
                }
            });

            try {
                registerAppRoute('damage-calculator', { mount: () => {}, destroy: () => {} });
                registerAppRoute('hero-journey', { mount: () => {}, destroy: () => {} });
                initAppShellNavigator();

                const drawerAnchor = {
                    classList: { add: () => {}, remove: () => {} },
                    setAttribute: () => {},
                    getAttribute: (name) => (name === 'href' ? '/damage-calculator/?tag=8PJYGUJC' : null),
                    hasAttribute: () => false,
                    closest: (sel) => {
                        if (sel === 'a') return drawerAnchor;
                        if (sel === '.navigation-drawer') return mockDrawerEl;
                        return null;
                    }
                };

                clickHandler({
                    target: drawerAnchor,
                    button: 0,
                    preventDefault: () => {}
                });
                await new Promise(resolve => setTimeout(resolve, 20));

                assert.equal(historyCalls.length, 1);
                assert.equal(historyCalls[0].type, 'replace');
                assert.equal(historyCalls[0].url, 'http://localhost/damage-calculator/?tag=8PJYGUJC');

                const standardAnchor = {
                    getAttribute: (name) => (name === 'href' ? '/hero-journey/?tag=8PJYGUJC' : null),
                    hasAttribute: () => false,
                    closest: (sel) => (sel === 'a' ? standardAnchor : null)
                };

                clickHandler({
                    target: standardAnchor,
                    button: 0,
                    preventDefault: () => {}
                });
                await new Promise(resolve => setTimeout(resolve, 20));

                assert.equal(historyCalls.length, 2);
                assert.equal(historyCalls[1].type, 'push');
                assert.equal(historyCalls[1].url, 'http://localhost/hero-journey/?tag=8PJYGUJC');
            } finally {
                globalThis.window = prevWin;
                globalThis.document = prevDoc;
                globalThis.fetch = prevFetch;
                globalThis.DOMParser = prevDOMParser;
            }
        });

        test('performSwap commits history URL before onUpdateDrawer and mount execute', async () => {
            const prevWin = globalThis.window;
            const prevDoc = globalThis.document;
            const prevFetch = globalThis.fetch;
            const prevDOMParser = globalThis.DOMParser;

            let clickHandler = null;
            const observedPaths = [];
            const replacedUrls = [];

            globalThis.window = /** @type {any} */ ({
                location: {
                    href: 'http://localhost/ore-calculator/',
                    origin: 'http://localhost',
                    pathname: '/ore-calculator/',
                    search: '',
                    hash: '',
                    replace: (u) => { replacedUrls.push(u); }
                },
                history: {
                    state: null,
                    pushState: (_state, _title, url) => {
                        const parsed = new URL(url, 'http://localhost');
                        globalThis.window.location.href = parsed.href;
                        globalThis.window.location.pathname = parsed.pathname;
                        globalThis.window.location.search = parsed.search;
                    },
                    replaceState: (_state, _title, url) => {
                        const parsed = new URL(url, 'http://localhost');
                        globalThis.window.location.href = parsed.href;
                        globalThis.window.location.pathname = parsed.pathname;
                        globalThis.window.location.search = parsed.search;
                    }
                },
                scrollTo: () => {},
                addEventListener: () => {}
            });
            globalThis.document = /** @type {any} */ ({
                title: 'OreCalc',
                head: { querySelectorAll: () => [], appendChild: () => {} },
                body: { className: 'dark-mode', classList: { remove: () => {} }, appendChild: () => {} },
                documentElement: { dataset: {}, removeAttribute: () => {}, classList: { contains: () => true } },
                getElementById: () => null,
                querySelector: () => null,
                querySelectorAll: () => [],
                addEventListener: (type, fn) => {
                    if (type === 'click') clickHandler = fn;
                }
            });
            globalThis.fetch = async () => /** @type {any} */ ({
                ok: true,
                text: async () => '<!DOCTYPE html><html><head><title>Hero Journey</title></head><body><main id="main-content"></main></body></html>'
            });
            globalThis.DOMParser = /** @type {any} */ (class {
                parseFromString() {
                    return {
                        title: 'Hero Journey',
                        querySelector: () => null,
                        querySelectorAll: () => [],
                        getElementById: () => null
                    };
                }
            });

            try {
                registerNavigatorUiHooks({
                    onUpdateDrawer: (opts) => {
                        observedPaths.push(['drawer', opts.activeTool, globalThis.window.location.pathname]);
                    }
                });
                registerAppRoute('hero-journey', {
                    mount: () => {
                        observedPaths.push(['mount', globalThis.window.location.pathname]);
                    },
                    destroy: () => {}
                });
                initAppShellNavigator();

                const journeyAnchor = {
                    getAttribute: (name) => (name === 'href' ? '/hero-journey/?tag=8PJYGUJC' : null),
                    hasAttribute: () => false,
                    closest: (sel) => (sel === 'a' ? journeyAnchor : null)
                };

                clickHandler({
                    target: journeyAnchor,
                    button: 0,
                    preventDefault: () => {}
                });
                await new Promise(resolve => setTimeout(resolve, 20));

                assert.deepEqual(observedPaths, [
                    ['drawer', 'hero-journey', '/hero-journey/'],
                    ['mount', '/hero-journey/']
                ]);

                // Verify fallback after post-commit mount error uses location.replace rather than duplicating pushState
                registerAppRoute('damage-calculator', {
                    mount: () => { throw new Error('Simulated mount error'); },
                    destroy: () => {}
                });
                const dmgAnchor = {
                    getAttribute: (name) => (name === 'href' ? '/damage-calculator/?tag=8PJYGUJC' : null),
                    hasAttribute: () => false,
                    closest: (sel) => (sel === 'a' ? dmgAnchor : null)
                };
                clickHandler({
                    target: dmgAnchor,
                    button: 0,
                    preventDefault: () => {}
                });
                await new Promise(resolve => setTimeout(resolve, 20));

                assert.deepEqual(replacedUrls, ['http://localhost/damage-calculator/?tag=8PJYGUJC']);
            } finally {
                registerNavigatorUiHooks({ onUpdateDrawer: null, onAfterRouteSwap: null, onShowLoader: null });
                registerAppRoute('hero-journey', { mount: () => {}, destroy: () => {} });
                registerAppRoute('damage-calculator', { mount: () => {}, destroy: () => {} });
                globalThis.window = prevWin;
                globalThis.document = prevDoc;
                globalThis.fetch = prevFetch;
                globalThis.DOMParser = prevDOMParser;
            }
        });
    });

    describe('Intra-Route Popstate Immunity & Modal History Protection', () => {
        test('popstate on same tool route and pathname updates committed URL without triggering route fetch or transition', async () => {
            const prevWin = globalThis.window;
            const prevDoc = globalThis.document;
            const prevFetch = globalThis.fetch;

            let popstateHandler = null;
            let fetchCount = 0;
            const mockWindow = {
                location: {
                    href: 'http://localhost/ore-calculator/?tab=equipment&tag=8PJYGUJC',
                    origin: 'http://localhost',
                    pathname: '/ore-calculator/',
                    search: '?tab=equipment&tag=8PJYGUJC',
                    hash: ''
                },
                history: {
                    state: null,
                    pushState: () => {},
                    replaceState: () => {}
                },
                addEventListener: (type, fn) => {
                    if (type === 'popstate') popstateHandler = fn;
                },
                scrollTo: () => {}
            };

            globalThis.window = /** @type {any} */ (mockWindow);
            globalThis.document = /** @type {any} */ ({
                documentElement: { dataset: {} },
                getElementById: () => null,
                querySelectorAll: () => [],
                addEventListener: () => {}
            });
            globalThis.fetch = async () => {
                fetchCount++;
                return { ok: true, text: async () => '<div>Mock Content</div>' };
            };

            try {
                initAppShellNavigator();
                assert.equal(typeof popstateHandler, 'function');

                // Simulate popstate on same tool route popping back to home tab query (?tab=home&tag=8PJYGUJC)
                mockWindow.location.search = '?tab=home&tag=8PJYGUJC';
                mockWindow.location.href = 'http://localhost/ore-calculator/?tab=home&tag=8PJYGUJC';

                popstateHandler({ state: null });

                // Zero fetches must be made for intra-route query changes
                assert.equal(fetchCount, 0);

                // Simulate modal pop event with modalStateId in event.state
                popstateHandler({ state: { modalStateId: 'modal_test_123' } });
                assert.equal(fetchCount, 0);
            } finally {
                globalThis.window = prevWin;
                globalThis.document = prevDoc;
                globalThis.fetch = prevFetch;
            }
        });

        test('defers active route destroy() until fetch succeeds and invokes hard fallback only once on fetch failure', async () => {
            const prevWin = globalThis.window;
            const prevDoc = globalThis.document;
            const prevFetch = globalThis.fetch;

            let clickHandler = null;
            let destroyCount = 0;
            const hardNavigations = [];

            const mockLocation = {
                _href: 'http://localhost/ore-calculator/',
                origin: 'http://localhost',
                pathname: '/ore-calculator/',
                search: '',
                hash: '',
                get href() { return this._href; },
                set href(val) {
                    this._href = val;
                    hardNavigations.push(val);
                }
            };

            globalThis.window = /** @type {any} */ ({
                location: mockLocation,
                history: { state: null, pushState: () => {}, replaceState: () => {} },
                scrollTo: () => {},
                addEventListener: () => {}
            });
            globalThis.document = /** @type {any} */ ({
                documentElement: { dataset: {}, removeAttribute: () => {} },
                getElementById: () => null,
                querySelector: () => null,
                querySelectorAll: () => [],
                addEventListener: (type, fn) => {
                    if (type === 'click') clickHandler = fn;
                }
            });
            globalThis.fetch = async () => /** @type {any} */ ({ ok: false, status: 503 });

            try {
                registerAppRoute('ore-calculator', {
                    mount: () => {},
                    destroy: () => { destroyCount += 1; }
                });
                initAppShellNavigator();

                const targetAnchor = {
                    getAttribute: (name) => (name === 'href' ? '/hero-journey/' : null),
                    hasAttribute: () => false,
                    closest: (sel) => (sel === 'a' ? targetAnchor : null)
                };

                clickHandler({
                    target: targetAnchor,
                    button: 0,
                    preventDefault: () => {}
                });
                await new Promise(resolve => setTimeout(resolve, 20));

                assert.equal(destroyCount, 0);
                assert.deepEqual(hardNavigations, ['http://localhost/hero-journey/']);
            } finally {
                registerAppRoute('ore-calculator', { mount: () => {}, destroy: () => {} });
                globalThis.window = prevWin;
                globalThis.document = prevDoc;
                globalThis.fetch = prevFetch;
            }
        });
    });

    describe('Direct navigateTo Contract', () => {
        test('rejects non-app routes, skips redundant URLs, and honors replaceHistory option', async () => {
            const prevWin = globalThis.window;
            const prevDoc = globalThis.document;
            const prevFetch = globalThis.fetch;
            const prevDOMParser = globalThis.DOMParser;

            let fetchCount = 0;
            const historyCalls = [];

            globalThis.window = /** @type {any} */ ({
                location: {
                    href: 'http://localhost/account/',
                    origin: 'http://localhost',
                    pathname: '/account/',
                    search: '',
                    hash: ''
                },
                history: {
                    state: null,
                    pushState: (_state, _title, url) => {
                        historyCalls.push({ type: 'push', url });
                        const parsed = new URL(url, 'http://localhost');
                        globalThis.window.location.href = parsed.href;
                        globalThis.window.location.pathname = parsed.pathname;
                        globalThis.window.location.search = parsed.search;
                    },
                    replaceState: (_state, _title, url) => {
                        historyCalls.push({ type: 'replace', url });
                        const parsed = new URL(url, 'http://localhost');
                        globalThis.window.location.href = parsed.href;
                        globalThis.window.location.pathname = parsed.pathname;
                        globalThis.window.location.search = parsed.search;
                    }
                },
                scrollTo: () => {},
                addEventListener: () => {}
            });
            globalThis.document = /** @type {any} */ ({
                title: 'Account',
                head: { querySelectorAll: () => [], appendChild: () => {} },
                body: { className: 'dark-mode account-page', classList: { remove: () => {} }, appendChild: () => {} },
                documentElement: { dataset: {}, removeAttribute: () => {}, classList: { contains: () => false } },
                getElementById: () => null,
                querySelector: () => null,
                querySelectorAll: () => [],
                addEventListener: () => {}
            });
            globalThis.fetch = async () => {
                fetchCount++;
                return /** @type {any} */ ({
                    ok: true,
                    text: async () => '<!DOCTYPE html><html><head><title>Dest</title></head><body><main id="main-content"></main></body></html>'
                });
            };
            globalThis.DOMParser = /** @type {any} */ (class {
                parseFromString() {
                    return {
                        title: 'Dest',
                        querySelector: () => null,
                        querySelectorAll: () => [],
                        getElementById: () => null
                    };
                }
            });

            try {
                registerAppRoute('hub', { mount: () => {}, destroy: () => {} });
                registerAppRoute('app-management', { mount: () => {}, destroy: () => {} });
                initAppShellNavigator();

                assert.equal(await navigateTo('http://localhost/privacy/'), false);
                assert.equal(fetchCount, 0);

                assert.equal(await navigateTo('http://localhost/account/'), false);
                assert.equal(fetchCount, 0);

                assert.equal(await navigateTo('http://localhost/', { replaceHistory: true }), true);
                assert.equal(fetchCount, 1);
                assert.deepEqual(historyCalls, [{ type: 'replace', url: 'http://localhost/' }]);

                assert.equal(await navigateTo('http://localhost/app-management/'), true);
                assert.equal(fetchCount, 2);
                assert.deepEqual(historyCalls, [
                    { type: 'replace', url: 'http://localhost/' },
                    { type: 'push', url: 'http://localhost/app-management/' }
                ]);
            } finally {
                registerAppRoute('hub', { mount: () => {}, destroy: () => {} });
                registerAppRoute('app-management', { mount: () => {}, destroy: () => {} });
                globalThis.window = prevWin;
                globalThis.document = prevDoc;
                globalThis.fetch = prevFetch;
                globalThis.DOMParser = prevDOMParser;
            }
        });
    });
});
