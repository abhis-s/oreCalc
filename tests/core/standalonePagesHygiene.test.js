import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('Standalone Pages & Legal Decoupling Invariants', () => {
    const projectRoot = process.cwd();
    const decoupledLegalRoutes = ['privacy', 'terms', 'licenses', 'legal'];

    test('workbox-config.js explicitly excludes decoupled legal pages and heavy runtime sprites', () => {
        const wbContent = fs.readFileSync(path.join(projectRoot, 'workbox-config.js'), 'utf8');
        for (const route of decoupledLegalRoutes) {
            assert.match(wbContent, new RegExp(`['"]\\*\\*/${route}/\\*\\*['"]`), route);
        }
        assert.match(wbContent, /['"]\*\*\/assets\/buildings\/\*\*['"]/);
        assert.match(wbContent, /['"]\*\*\/assets\/guardians\/\*\*['"]/);
    });

    test('workbox-config.js includes core app shells for all tool suites', () => {
        const wbContent = fs.readFileSync(path.join(projectRoot, 'workbox-config.js'), 'utf8');
        assert.match(wbContent, /hero-journey\/index/);
        assert.match(wbContent, /damage-calculator\/index/);
        assert.match(wbContent, /account\/index/);
        assert.match(wbContent, /heroJourneyApp/);
        assert.match(wbContent, /damageApp/);
        assert.match(wbContent, /accountApp/);
        assert.match(wbContent, /qr-code-styling/);
    });

    test('service-worker-src.js explicitly bypasses fetch listener for decoupled legal routes', () => {
        const swContent = fs.readFileSync(path.join(projectRoot, 'service-worker-src.js'), 'utf8');
        for (const route of decoupledLegalRoutes) {
            assert.match(swContent, new RegExp(`url\\.pathname\\.includes\\('/${route}'\\)`), route);
        }
    });

    test('service-worker-src.js strips URL search query params during precache key lookup', () => {
        const swContent = fs.readFileSync(path.join(projectRoot, 'service-worker-src.js'), 'utf8');
        assert.match(swContent, /cleanUrl\.search\s*=\s*['"]['"]/);
    });

    test('_headers enforces strict zero-caching directives for all legal routes', () => {
        const headersContent = fs.readFileSync(path.join(projectRoot, '_headers'), 'utf8');
        const requiredRoutes = ['/privacy/*', '/terms/*', '/licenses/*', '/legal/*', '/de/privacy/*', '/de/terms/*'];
        for (const route of requiredRoutes) {
            assert.ok(headersContent.includes(route), route);
        }
        assert.match(headersContent, /Cache-Control:\s*no-cache,\s*no-store,\s*must-revalidate/);
        assert.match(headersContent, /Pragma:\s*no-cache/);
        assert.match(headersContent, /Expires:\s*0/);
    });

    test('_headers enforces 6-month static asset caching and zero-stale dynamic revalidation', () => {
        const headersContent = fs.readFileSync(path.join(projectRoot, '_headers'), 'utf8');
        assert.match(headersContent, /\/assets\/\*[\s\S]*?Cache-Control:\s*public,\s*max-age=15552000,\s*immutable/);
        assert.match(headersContent, /\/\*\.html[\s\S]*?Cache-Control:\s*public,\s*max-age=0,\s*must-revalidate/);
        assert.match(headersContent, /\/service-worker\.js[\s\S]*?Cache-Control:\s*no-cache,\s*no-store,\s*must-revalidate/);
        assert.match(headersContent, /\/manifest\.json[\s\S]*?Cache-Control:\s*public,\s*max-age=0,\s*must-revalidate/);
    });

    test('modal partials configure lazy about:blank iframes to prevent startup preload leaks', () => {
        const privacyModal = fs.readFileSync(path.join(projectRoot, 'partials/modals/privacy.html'), 'utf8');
        const termsModal = fs.readFileSync(path.join(projectRoot, 'partials/modals/terms.html'), 'utf8');

        assert.match(privacyModal, /<iframe[^>]*src="about:blank"[^>]*loading="lazy"/);
        assert.match(termsModal, /<iframe[^>]*src="about:blank"[^>]*loading="lazy"/);
    });

    test('legal templates declare lightweight safe-area and theme metadata with zero emojis', () => {
        const legalFiles = [
            'legal/privacy-en.html',
            'legal/privacy-de.html',
            'legal/terms-en.html',
            'legal/terms-de.html',
            'legal/licenses.html'
        ];

        for (const relFile of legalFiles) {
            const content = fs.readFileSync(path.join(projectRoot, relFile), 'utf8');
            assert.match(content, /viewport-fit=cover/, relFile);
            assert.match(content, /<meta name="color-scheme" content="light dark">/, relFile);
            const emojiPattern = /[\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FAFF}]/u;
            assert.ok(!emojiPattern.test(content), relFile);
        }
    });

    test('interactive application entry points maintain safe-area boundary without viewport-fit=cover', () => {
        const appPages = [
            'index.html',
            'ore-calculator/index.html',
            'hero-journey/index.html',
            'damage-calculator/index.html'
        ];

        for (const relFile of appPages) {
            const content = fs.readFileSync(path.join(projectRoot, relFile), 'utf8');
            assert.match(content, /<meta name="viewport" content="[^"]*width=device-width[^"]*">/, relFile);
            assert.match(content, /interactive-widget=resizes-content/, relFile);
            assert.ok(!content.includes('viewport-fit=cover'), relFile);
        }
    });
});
