import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

if (typeof globalThis.window === 'undefined') {
    globalThis.window = /** @type {any} */ ({
        location: { origin: 'http://localhost', hostname: 'clashcalc.com', pathname: '/', search: '', hash: '' },
        addEventListener: () => {},
        removeEventListener: () => {},
        getComputedStyle: () => ({ display: 'block' }),
        matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })
    });
}
if (typeof globalThis.HTMLElement === 'undefined') globalThis.HTMLElement = class {};
if (typeof globalThis.customElements === 'undefined') globalThis.customElements = { get: () => null, define: () => {} };
if (typeof globalThis.Node === 'undefined') globalThis.Node = { TEXT_NODE: 3 };
if (typeof globalThis.document === 'undefined') {
    globalThis.document = /** @type {any} */ ({
        querySelectorAll: () => [],
        querySelector: () => null,
        getElementById: () => null,
        addEventListener: () => {},
        removeEventListener: () => {},
        documentElement: { lang: '' },
        dispatchEvent: () => {}
    });
}

const storageMap = new Map();
const mockStorage = {
    getItem: (key) => (storageMap.has(key) ? storageMap.get(key) : null),
    setItem: (key, val) => storageMap.set(key, String(val)),
    removeItem: (key) => storageMap.delete(key),
    clear: () => storageMap.clear(),
    key: (index) => Array.from(storageMap.keys())[index] || null,
    get length() {
        return storageMap.size;
    }
};
globalThis.localStorage = mockStorage;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '../..');
const require = createRequire(import.meta.url);

const { parseChangelogMarkdown, loadAndSyncChangelog } = require('../../scripts/build/changelogParser.js');
const { filterUserFacingCommits, resolveBuildMetadata } = require('../../scripts/build.js');
import { state } from '../../js/core/state.js';
import { isLanguageLoaded, loadTranslations } from '../../js/i18n/translator.js';
import {
    _setCachedCommitsForTesting,
    evaluateStartupReleaseNotification,
    extractMilestoneCommits,
    getChangelogHtml
} from '../../js/services/changelogService.js';
import { getRunningAppVersion, stripVersionBuildMetadata } from '../../js/utils/versionUtils.js';

const enJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'js/i18n/en.json'), 'utf8'));
const deJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'js/i18n/de.json'), 'utf8'));
const trJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'js/i18n/tr.json'), 'utf8'));

describe('Changelog Parsing, Build Pinning & Startup Notification Pipeline', () => {
    let origFetch;
    let origEnv;
    let origBundleVersion;
    let origBundleCommits;
    let origChangelogData;

    beforeEach(() => {
        storageMap.clear();
        origFetch = globalThis.fetch;
        origEnv = globalThis.window.__ENV__;
        origBundleVersion = globalThis.__APP_BUNDLE_VERSION__;
        origBundleCommits = globalThis.__APP_BUNDLE_COMMITS__;
        origChangelogData = globalThis.__APP_CHANGELOG_DATA__;

        _setCachedCommitsForTesting(null);
        delete globalThis.__APP_BUNDLE_VERSION__;
        delete globalThis.__APP_BUNDLE_COMMITS__;
        delete globalThis.__APP_CHANGELOG_DATA__;
        globalThis.window.__ENV__ = {};
        state.uiSettings = { language: 'en' };

        globalThis.fetch = async (url) => {
            const urlStr = String(url);
            if (urlStr.includes('/en.json')) return { ok: true, json: async () => enJson };
            if (urlStr.includes('/de.json')) return { ok: true, json: async () => deJson };
            if (urlStr.includes('/tr.json')) return { ok: true, json: async () => trJson };
            return { ok: false, status: 404 };
        };
    });

    afterEach(() => {
        _setCachedCommitsForTesting(null);
        globalThis.fetch = origFetch;
        globalThis.window.__ENV__ = origEnv;
        if (origBundleVersion === undefined) delete globalThis.__APP_BUNDLE_VERSION__;
        else globalThis.__APP_BUNDLE_VERSION__ = origBundleVersion;
        if (origBundleCommits === undefined) delete globalThis.__APP_BUNDLE_COMMITS__;
        else globalThis.__APP_BUNDLE_COMMITS__ = origBundleCommits;
        if (origChangelogData === undefined) delete globalThis.__APP_CHANGELOG_DATA__;
        else globalThis.__APP_CHANGELOG_DATA__ = origChangelogData;
    });

    test('parseChangelogMarkdown maps multi-word headings, warns on unknown sections, and sanitizes markup', () => {
        const warnings = [];
        const markdown = [
            '## [Unreleased]',
            '- Ignore pending work',
            '',
            '## [9.4.0] - 2026-12-20',
            '### New Features',
            '- Added **Bold Item** with *emphasis* and `inlineCode` [Docs](https://clashcalc.com/docs)',
            '### Bug Fixes',
            '- Fixed `<script>alert(1)</script>` escaping and <img src=x onerror=alert(1)>',
            '### Security Updates',
            '- Blocked [unsafe](javascript:alert(1)) links and allowed [portal](/hero-journey/)',
            '### Breaking Changes',
            '- Updated storage format',
            '### Unrecognized Section',
            '- Triggered fallback warning'
        ].join('\n');

        const releases = parseChangelogMarkdown(markdown, { onWarning: (w) => warnings.push(w) });
        assert.equal(releases.length, 1);
        assert.equal(releases[0].version, 'v9.4.0');
        assert.equal(releases[0].date, '2026-12-20');
        assert.deepEqual(releases[0].changes.map(c => c.type), ['feature', 'fix', 'security', 'chore', 'chore']);

        assert.match(releases[0].changes[0].text, /<strong>Bold Item<\/strong>.*<em>emphasis<\/em>.*<code>inlineCode<\/code>/);
        assert.match(releases[0].changes[0].text, /<a href="https:\/\/clashcalc\.com\/docs" target="_blank" rel="noopener noreferrer">Docs<\/a>/);
        assert.doesNotMatch(releases[0].changes[1].text, /<img|<script>/);
        assert.match(releases[0].changes[1].text, /&lt;img src=x onerror=alert\(1\)&gt;/);
        assert.doesNotMatch(releases[0].changes[2].text, /javascript:/);
        assert.match(releases[0].changes[2].text, /href="\/hero-journey\/"/);

        assert.equal(warnings.length, 1);
        assert.equal(warnings[0].heading, 'Unrecognized Section');
        assert.equal(warnings[0].release, 'v9.4.0');
    });

    test('parseChangelogMarkdown handles query ampersands, URL underscores, balanced parens, code labels, section resets, and empty sync', () => {
        const markdown = [
            '## [Unreleased] - 2026-01-01',
            '- Ignored dated unreleased entry',
            '',
            '## [9.5.0] - 2026-12-21',
            '### Features',
            '- Query [Docs](https://example.com/v1_a/b_c?x=1&y=2) and [Wiki](https://en.wikipedia.org/wiki/Foo_(bar))',
            '- Code [`saveState()`](https://example.com/api) and blocked [phish](//evil.com/path)',
            '  - Indented nested fix item',
            '',
            '## Contributing',
            '- Non-release section item should not leak into v9.5.0'
        ].join('\n');

        const releases = parseChangelogMarkdown(markdown);
        assert.equal(releases.length, 1);
        assert.equal(releases[0].version, 'v9.5.0');
        assert.deepEqual(
            releases[0].changes.map(c => c.text),
            [
                'Query <a href="https://example.com/v1_a/b_c?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">Docs</a> and <a href="https://en.wikipedia.org/wiki/Foo_(bar)" target="_blank" rel="noopener noreferrer">Wiki</a>',
                'Code <a href="https://example.com/api" target="_blank" rel="noopener noreferrer"><code>saveState()</code></a> and blocked phish',
                'Indented nested fix item'
            ]
        );

        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clashcalc-changelog-sync-'));
        try {
            const outDir = path.join(tmpDir, 'js', 'data');
            const outPath = path.join(outDir, 'changelogData.js');
            fs.mkdirSync(outDir, { recursive: true });
            fs.writeFileSync(path.join(tmpDir, 'CHANGELOG.md'), '# Changelog\n\n## [Unreleased]\n- Pending\n', 'utf8');
            fs.writeFileSync(outPath, 'export const changelogData = [{ version: "1.0.0" }];\n', 'utf8');
            const synced = loadAndSyncChangelog(tmpDir, { writeModule: true });
            assert.deepEqual(synced, []);
            assert.match(fs.readFileSync(outPath, 'utf8'), /export const changelogData = \[\];/);
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    test('filterUserFacingCommits keeps user-visible types, drops internal noise, and respects limit', () => {
        const commits = [
            { hash: 'a111111', subject: 'Merge pull request #12 from dev/fix' },
            { hash: 'b222222', subject: 'chore(release): bump version to 9.4.0' },
            { hash: 'c333333', subject: 'i18n: sync translations from Crowdin' },
            { hash: 'd444444', subject: 'test(core): add coverage' },
            { hash: 'e555555', subject: 'FEAT(income): support Craft Pass tiers' },
            { hash: 'f666666', subject: 'fix(damage): guard null building HP' },
            { hash: 'g777777', subject: 'security(auth): enforce origin token check' },
            { hash: 'h888888', subject: 'perf(build): parallelize sharp worker' },
            { hash: 'i999999', subject: 'milestone(th19): launch TH19 toolkit' },
            { hash: 'j000000', subject: 'revert: undo temporary toggle' }
        ];

        const limited = filterUserFacingCommits(commits, 4);
        assert.deepEqual(limited.map(c => c.hash), ['e555555', 'f666666', 'g777777', 'h888888']);

        const allUserFacing = filterUserFacingCommits(commits, 25);
        assert.deepEqual(allUserFacing.map(c => c.hash), ['e555555', 'f666666', 'g777777', 'h888888', 'i999999', 'j000000']);
    });

    test('resolveBuildMetadata pins COMMIT_SHA when local git is unavailable', async () => {
        const prevNoGit = process.env.SIMULATE_NO_GIT;
        const prevCommitSha = process.env.COMMIT_SHA;
        process.env.SIMULATE_NO_GIT = 'true';
        process.env.COMMIT_SHA = '9876543abcdef0123456789';

        const requestedUrls = [];
        globalThis.fetch = async (url) => {
            const urlStr = String(url);
            requestedUrls.push(urlStr);
            if (urlStr.includes('sha=9876543abcdef0123456789')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => [
                        {
                            sha: '9876543abcdef0123456789',
                            commit: {
                                committer: { date: new Date().toISOString() },
                                message: 'feat(changelog): pin commit hash'
                            }
                        }
                    ]
                };
            }
            if (urlStr.includes('/tags')) {
                return { ok: true, status: 200, json: async () => [] };
            }
            return { ok: false, status: 404 };
        };

        try {
            const result = await resolveBuildMetadata({ version: '9.4.0' });
            assert.equal(result.appVersion, '9.4.0+9876543');
            assert.equal(result.commitsSinceTag[0].hash, '9876543');
            assert.ok(requestedUrls.some(u => u.includes('sha=9876543abcdef0123456789')));
            assert.ok(requestedUrls.some(u => u.includes('/tags?per_page=100')));
            assert.ok(!requestedUrls.some(u => u.includes('sha=main')));

            // Failed explicit COMMIT_SHA must not fall back to main/orecalc-legacy
            requestedUrls.length = 0;
            process.env.COMMIT_SHA = 'deadbeefcafebabe';
            globalThis.fetch = async (url) => {
                requestedUrls.push(String(url));
                return { ok: false, status: 404, json: async () => ({ message: 'Not Found' }) };
            };
            const failedPin = await resolveBuildMetadata({ version: '9.4.0' });
            assert.deepEqual(failedPin.commitsSinceTag, []);
            assert.ok(!requestedUrls.some(u => u.includes('sha=main') || u.includes('sha=orecalc-legacy')));

            // Tagged HEAD slices commits up to previous tag rather than overflowing into fallback branches
            delete process.env.COMMIT_SHA;
            globalThis.fetch = async (url) => {
                const u = String(url);
                if (u.includes('/commits')) {
                    return {
                        ok: true,
                        status: 200,
                        json: async () => [
                            { sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', commit: { committer: { date: new Date().toISOString() }, message: 'chore(release): 9.4.0' } },
                            { sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', commit: { committer: { date: new Date().toISOString() }, message: 'feat(ui): highlight' } },
                            { sha: 'cccccccccccccccccccccccccccccccccccccccc', commit: { committer: { date: new Date().toISOString() }, message: 'chore(release): 9.3.0' } }
                        ]
                    };
                }
                if (u.includes('/tags?per_page=100')) {
                    return {
                        ok: true,
                        status: 200,
                        json: async () => [
                            { name: 'v9.4.0', commit: { sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' } },
                            { name: 'v9.3.0', commit: { sha: 'cccccccccccccccccccccccccccccccccccccccc' } }
                        ]
                    };
                }
                return { ok: false, status: 404 };
            };
            const taggedResult = await resolveBuildMetadata({ version: '9.4.0' });
            assert.equal(taggedResult.appVersion, '9.4.0');
            assert.deepEqual(taggedResult.commitsSinceTag.map(c => c.hash), ['aaaaaaa', 'bbbbbbb']);
        } finally {
            if (prevNoGit === undefined) delete process.env.SIMULATE_NO_GIT;
            else process.env.SIMULATE_NO_GIT = prevNoGit;
            if (prevCommitSha === undefined) delete process.env.COMMIT_SHA;
            else process.env.COMMIT_SHA = prevCommitSha;
        }
    });

    test('getRunningAppVersion locks version to bundle metadata and evaluateStartupReleaseNotification tracks state transitions', async () => {
        globalThis.__APP_BUNDLE_VERSION__ = '9.2.0+aaa1111';
        globalThis.window.__ENV__ = { APP_VERSION: '9.3.0+zzz9999' };
        assert.equal(getRunningAppVersion('0.0.0'), '9.2.0+aaa1111');
        assert.equal(stripVersionBuildMetadata(' v9.2.0+aaa1111 '), '9.2.0');

        globalThis.__APP_BUNDLE_COMMITS__ = [{ hash: 'aaa1111', subject: 'fix(ui): adjust spacing' }];

        // 1. First-time user: seeds silently without popup
        const firstVisit = await evaluateStartupReleaseNotification({ hasSavedState: false });
        assert.equal(firstVisit.type, 'none');
        assert.deepEqual(extractMilestoneCommits([
            { hash: 'm1', subject: 'milestone(ui): launch dark theme' },
            { hash: 'm2', subject: 'announcement: maintenance notice' },
            { hash: 'c1', subject: 'fix: minor tweak' }
        ]), [
            { hash: 'm1', scope: 'ui', text: 'launch dark theme' },
            { hash: 'm2', scope: '', text: 'maintenance notice' }
        ]);

        // 2. Existing user upgrading curated semver: opens changelog once, then stays silent
        storageMap.set('clashCalc_appSettings', JSON.stringify({
            lastSeenReleaseVersion: '9.1.0',
            lastSeenBuildVersion: '9.1.0+old0000',
            lastSeenMilestoneHash: ''
        }));
        const semverUpgrade = await evaluateStartupReleaseNotification({ hasSavedState: true });
        assert.equal(semverUpgrade.type, 'changelog');
        const postUpgradeRepeat = await evaluateStartupReleaseNotification({ hasSavedState: true });
        assert.equal(postUpgradeRepeat.type, 'none');

        // 3. Routine same-semver build hash change stays silent; unseen milestone shows once
        globalThis.__APP_BUNDLE_VERSION__ = '9.2.0+bbb2222';
        const routinePatch = await evaluateStartupReleaseNotification({ hasSavedState: true });
        assert.equal(routinePatch.type, 'none');

        globalThis.__APP_BUNDLE_VERSION__ = '9.2.0+ccc3333';
        globalThis.__APP_BUNDLE_COMMITS__ = [{ hash: 'ccc3333', subject: 'milestone(th19): new release' }];
        _setCachedCommitsForTesting(null);
        const milestonePush = await evaluateStartupReleaseNotification({ hasSavedState: true });
        assert.equal(milestonePush.type, 'milestone');
        assert.equal(milestonePush.commits[0].hash, 'ccc3333');
    });

    test('getChangelogHtml styles security entries, strips [EN] fallback on partial locales, and guards unknown types', async () => {
        globalThis.__APP_CHANGELOG_DATA__ = [
            {
                version: 'v9.4.0',
                date: '2026-12-20',
                changes: [
                    { type: 'feature', text: 'Added feature' },
                    { type: 'security', text: 'Hardened auth' },
                    { type: 'balancing', text: 'Tuned levels' }
                ]
            }
        ];

        const partialTr = JSON.parse(JSON.stringify(trJson));
        delete partialTr.views.changelog.type.security;
        const origFetch = globalThis.fetch;
        globalThis.fetch = async (url) => {
            const urlStr = String(url);
            if (urlStr.includes('/en.json')) return { ok: true, json: async () => enJson };
            if (urlStr.includes('/de.json')) return { ok: true, json: async () => deJson };
            if (urlStr.includes('/tr.json')) return { ok: true, json: async () => partialTr };
            return { ok: false, status: 404 };
        };

        try {
            state.uiSettings = { language: 'tr' };
            await loadTranslations('tr');
            const trHtml = getChangelogHtml();
            assert.match(trHtml, /changelog-item change-security/);
            assert.match(trHtml, new RegExp(`<span class="change-badge">${enJson.views.changelog.type.security}</span>`));
            assert.doesNotMatch(trHtml, /\[EN\]/);
            assert.match(trHtml, /<span class="change-badge" data-i18n="views\.changelog\.type\.feature">/);
            assert.match(trHtml, /changelog-item change-default/);
            assert.match(trHtml, /<span class="change-badge">Balancing<\/span>/);
            assert.doesNotMatch(trHtml, /data-i18n="views\.changelog\.type\.balancing"/);

            state.uiSettings = { language: 'de' };
            await loadTranslations('de');
            assert.equal(isLanguageLoaded('de'), true);
            assert.equal(isLanguageLoaded('auto'), isLanguageLoaded('en'));
            const deHtml = getChangelogHtml();
            assert.match(deHtml, /<span class="change-badge" data-i18n="views\.changelog\.type\.security">/);
        } finally {
            globalThis.fetch = origFetch;
        }
    });
});
