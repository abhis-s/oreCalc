const os = require('os');

/**
 * Resolves effective CPU concurrency, preferring os.availableParallelism() for container quotas.
 *
 * @returns {number}
 */
function resolveAvailableParallelism() {
    if (typeof os.availableParallelism === 'function') {
        return os.availableParallelism() || 4;
    }
    return os.cpus().length || 4;
}

if (require.main === module && !process.env.UV_THREADPOOL_SIZE) {
    const targetThreads = Math.max(4, Math.min(16, resolveAvailableParallelism()));
    process.env.UV_THREADPOOL_SIZE = String(targetThreads);
}

const fs = require('fs');
const path = require('path');
const { execFileSync, execSync } = require('child_process');
const esbuild = require('esbuild');
const { replaceInFile } = require('replace-in-file');

const { generateLocalizedHtml } = require('./build/htmlLocalizer.js');
const { generateSitemapXml } = require('./build/sitemapGenerator.js');
const { loadAndSyncChangelog } = require('./build/changelogParser.js');
const { syncSvgArtifacts } = require('./build/iconSpriteBuilder.js');
const { syncLlmsDocuments } = require('./build/llmsGenerator.js');

const USER_FACING_COMMIT_TYPES = new Set([
    'milestone',
    'announcement',
    'feat',
    'fix',
    'perf',
    'security',
    'revert'
]);

const CONVENTIONAL_COMMIT_REGEX = /^([a-z-]+)(?:\(([^)]+)\))?(!)?:\s*(.*)$/i;

/**
 * Filters raw git commits down to user-facing entries for the in-app Minor Updates modal.
 * Drops CI, chore, refactor, test, docs, build, style, i18n sync, release, and merge noise.
 *
 * @param {Array<{ hash: string, subject: string }>} commits
 * @param {number} [limit=25]
 * @returns {Array<{ hash: string, subject: string }>}
 */
function filterUserFacingCommits(commits, limit = 25) {
    if (!Array.isArray(commits) || commits.length === 0) {
        return [];
    }

    const filtered = [];
    for (const commit of commits) {
        const subject = typeof commit?.subject === 'string' ? commit.subject.trim() : '';
        const hash = typeof commit?.hash === 'string' ? commit.hash.trim() : '';
        if (!subject || !hash) continue;

        if (/^(?:Merge (?:pull request|branch)\b|Revert "Merge |Initial commit\b|i18n:\s|chore\(release\):|chore\(changelog\):)/i.test(subject)) {
            continue;
        }

        const match = subject.match(CONVENTIONAL_COMMIT_REGEX);
        if (!match) continue;

        const commitType = match[1].toLowerCase();
        const messageBody = (match[4] || '').trim();
        if (!messageBody || !USER_FACING_COMMIT_TYPES.has(commitType)) {
            continue;
        }

        filtered.push({ hash, subject });
        if (filtered.length >= limit) {
            break;
        }
    }

    return filtered;
}

const projectRoot = process.cwd();
const distDir = path.join(projectRoot, 'dist');
const verbose = process.argv.includes('--verbose') || process.env.VERBOSE === 'true';

// Project-owned files carrying a copyright year (third-party license texts are excluded).
const COPYRIGHT_FILES = [
    'LICENSE',
    '404.html',
    'partials/navigation-drawer.html',
    'legal/licenses.html',
    'legal/privacy-en.html',
    'legal/privacy-de.html',
    'legal/terms-en.html',
    'legal/terms-de.html'
];
const COPYRIGHT_YEAR_REGEX = /(?:&copy;|\u00A9|\(c\))\s*(\d{4})(?:\s*[-\u2013]\s*(\d{4}))?/i;

/**
 * Warns for every project-owned copyright notice whose end year differs from the system year.
 *
 * @param {string} rootDir - Project root containing the copyright files.
 * @param {number} [currentYear] - Year to compare against (defaults to the system year).
 * @returns {string[]} The warning messages that were emitted.
 */
function checkCopyrightYears(rootDir, currentYear = new Date().getFullYear()) {
    const warnings = [];
    for (const relPath of COPYRIGHT_FILES) {
        const filePath = path.join(rootDir, relPath);
        if (!fs.existsSync(filePath)) continue;
        const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
        lines.forEach((line, index) => {
            const match = COPYRIGHT_YEAR_REGEX.exec(line);
            if (!match) return;
            const endYear = Number(match[2] || match[1]);
            if (endYear !== currentYear) {
                warnings.push(`${relPath}:${index + 1} copyright year ${endYear} does not match current year ${currentYear}.`);
            }
        });
    }
    warnings.forEach(message => console.warn(`[WARN] ${message}`));
    return warnings;
}

/**
 * Recursively parses HTML content to locate and resolve custom include directives.
 * Replaces comments of format `<!-- include: partials/file.html -->` with actual contents.
 *
 * @param {string} htmlContent - The raw HTML content containing potential include tags.
 * @returns {string} The fully compiled HTML content with all includes recursively injected.
 */
function processHtmlIncludes(htmlContent, visited = new Set()) {
    const rootWithSep = projectRoot.endsWith(path.sep) ? projectRoot : `${projectRoot}${path.sep}`;
    return htmlContent.replace(/<!--\s*include:\s*(.*?)\s*-->/g, (match, filePath) => {
        const fullPath = path.resolve(projectRoot, filePath.trim());
        if (!fullPath.startsWith(rootWithSep)) {
            console.warn(`Warning: Blocked out-of-root include path: ${filePath}`);
            return match;
        }
        if (visited.has(fullPath)) {
            console.warn(`Warning: Circular include detected: ${fullPath}`);
            return '';
        }
        if (fs.existsSync(fullPath)) {
            if (verbose) {
                console.log(`Including: ${fullPath}`);
            }
            const nextVisited = new Set(visited);
            nextVisited.add(fullPath);
            let content = fs.readFileSync(fullPath, 'utf8');
            return processHtmlIncludes(content, nextVisited);
        } else {
            console.warn(`Warning: Include file not found: ${fullPath}`);
            return match;
        }
    });
}

/**
 * Resolves Git versioning metadata and commit list.
 *
 * @param {Object} packageJson - Package configuration object.
 * @returns {Promise<{ appVersion: string, commitsSinceTag: Array<{ hash: string, subject: string }> }>}
 */
async function resolveBuildMetadata(packageJson) {
    const explicitCommitSha = typeof process.env.COMMIT_SHA === 'string' ? process.env.COMMIT_SHA.trim() : '';
    let gitHash = explicitCommitSha ? explicitCommitSha.slice(0, 7) : 'dev';
    let isTagged = false;
    let commitsSinceTag = [];
    let gitSuccess = false;

    try {
        if (process.env.SIMULATE_NO_GIT === 'true') {
            throw new Error('Simulated git unavailable');
        }
        gitHash = execSync('git rev-parse --short HEAD').toString().trim();

        if (process.env.TAG_NAME || process.env.STABLE === 'true') {
            isTagged = true;
        } else {
            try {
                const gitTag = execSync('git describe --tags --exact-match HEAD', { stdio: ['pipe', 'pipe', 'ignore'] }).toString().trim();
                isTagged = !!gitTag;
            } catch (e) {}
        }

        let lastTag = '';
        try {
            const excludeTagOption = isTagged ? 'HEAD~1' : 'HEAD';
            lastTag = execSync(`git describe --tags --abbrev=0 ${excludeTagOption}`).toString().trim();
        } catch (e) {}

        const range = lastTag ? `${lastTag}..HEAD` : '';
        const logCmd = range
            ? `git log ${range} -n 50 --pretty=format:"%h|%at|%s"`
            : `git log -n 10 --pretty=format:"%h|%at|%s"`;
        const logOutput = execSync(logCmd).toString().trim();

        if (logOutput) {
            const lines = logOutput.split('\n');
            const commits = lines.map(line => {
                const parts = line.split('|');
                const hash = parts[0];
                const timestamp = (Number(parts[1]) || 0) * 1000;
                const subject = parts.slice(2).join('|');
                return { hash, timestamp, subject };
            });

            let selectedCommits = [];
            if (lastTag) {
                selectedCommits = commits;
            } else {
                const oneWeekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
                const commitsInLastWeek = commits.filter(c => c.timestamp >= oneWeekAgo);
                if (commitsInLastWeek.length >= 3) {
                    selectedCommits = commitsInLastWeek;
                } else {
                    selectedCommits = commits.slice(0, Math.min(3, commits.length));
                }
            }
            commitsSinceTag = selectedCommits.map(c => ({ hash: c.hash, subject: c.subject }));
        }
        gitSuccess = true;
    } catch (localGitError) {
        console.log('[INFO] Local git metadata unavailable, querying GitHub API...');
    }

    if (!gitSuccess) {
        try {
            const commitsEndpoint = 'https://api.github.com/repos/abhis-s/oreCalc/commits';
            const headers = { 'User-Agent': 'oreCalc-build-script' };

            let ghCommits = null;
            if (explicitCommitSha) {
                const shaResponse = await fetch(`${commitsEndpoint}?sha=${encodeURIComponent(explicitCommitSha)}&per_page=30`, { headers });
                if (shaResponse.ok) {
                    const data = await shaResponse.json().catch(() => null);
                    if (Array.isArray(data) && data.length > 0) {
                        ghCommits = data;
                    }
                } else {
                    console.warn(`[WARN] GitHub API request for COMMIT_SHA '${explicitCommitSha}' failed with status: ${shaResponse.status}`);
                }
            }

            if (!explicitCommitSha && !ghCommits) {
                const primaryResponse = await fetch(`${commitsEndpoint}?sha=main&per_page=30`, { headers });
                if (primaryResponse.ok) {
                    const data = await primaryResponse.json().catch(() => null);
                    if (Array.isArray(data) && data.length > 0) {
                        ghCommits = data;
                    }
                }

                if (!ghCommits) {
                    console.log(`[INFO] Branch 'main' not found on remote (status: ${primaryResponse.status}), falling back to 'orecalc-legacy'...`);
                    const fallbackResponse = await fetch(`${commitsEndpoint}?sha=orecalc-legacy&per_page=30`, { headers });
                    if (fallbackResponse.ok) {
                        const data = await fallbackResponse.json().catch(() => null);
                        if (Array.isArray(data) && data.length > 0) {
                            ghCommits = data;
                        }
                    } else {
                        console.warn(`[WARN] GitHub API fallback request for 'orecalc-legacy' failed with status: ${fallbackResponse.status}`);
                    }
                }
            }

            if (ghCommits && ghCommits.length > 0) {
                gitHash = explicitCommitSha
                    ? explicitCommitSha.slice(0, 7)
                    : ghCommits[0].sha.substring(0, 7);

                const parsedCommits = ghCommits.map(c => ({
                    fullSha: String(c.sha || '').toLowerCase(),
                    hash: c.sha.substring(0, 7),
                    timestamp: new Date(c.commit.committer.date).getTime(),
                    subject: c.commit.message.split('\n')[0]
                }));

                let latestTagSha = '';
                let prevTagSha = '';
                try {
                    const tagsResponse = await fetch('https://api.github.com/repos/abhis-s/oreCalc/tags?per_page=100', { headers });
                    if (tagsResponse.ok) {
                        const tags = await tagsResponse.json();
                        if (Array.isArray(tags) && tags.length > 0) {
                            latestTagSha = tags[0]?.commit?.sha || '';
                            prevTagSha = tags[1]?.commit?.sha || '';
                        }
                    }
                } catch (tagError) {
                    console.warn('[WARN] Failed to fetch tags from GitHub API:', tagError);
                }

                if (latestTagSha && ghCommits[0]?.sha && latestTagSha.toLowerCase() === ghCommits[0].sha.toLowerCase()) {
                    isTagged = true;
                }

                const targetTagSha = (isTagged ? prevTagSha : latestTagSha).toLowerCase();
                let selectedCommits = [];
                if (targetTagSha) {
                    const tagIndex = parsedCommits.findIndex(
                        c => c.fullSha === targetTagSha || c.hash === targetTagSha.substring(0, 7)
                    );
                    if (tagIndex !== -1) {
                        selectedCommits = parsedCommits.slice(0, tagIndex);
                    }
                }

                if (selectedCommits.length === 0) {
                    const oneWeekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
                    const commitsInLastWeek = parsedCommits.filter(c => c.timestamp >= oneWeekAgo);
                    if (commitsInLastWeek.length >= 3) {
                        selectedCommits = commitsInLastWeek;
                    } else {
                        selectedCommits = parsedCommits.slice(0, Math.min(3, parsedCommits.length));
                    }
                }

                commitsSinceTag = selectedCommits.map(c => ({ hash: c.hash, subject: c.subject }));
            }
        } catch (apiError) {
            console.warn('[WARN] Failed to fetch versioning and commit data from GitHub API:', apiError);
        }
    }

    if (process.env.TAG_NAME || process.env.STABLE === 'true') {
        isTagged = true;
    }
    const appVersion = isTagged ? packageJson.version : `${packageJson.version}+${gitHash}`;
    return { appVersion, commitsSinceTag };
}

let cachedAssetVersionsMtimeMs = -1;
let cachedAssetVersionsContent = '';

/**
 * Resolves an asset version hash from js/data/assetVersionsData.js, cached by file mtime.
 *
 * @param {string} assetKey - Canonical asset key without extension (e.g. '/assets/heroes/emblemArcherQueen').
 * @returns {string | null} Short hex hash or null when unavailable.
 */
function resolveAssetVersionHash(assetKey) {
    try {
        const filePath = path.join(projectRoot, 'js/data/assetVersionsData.js');
        const stat = fs.statSync(filePath);
        if (stat.mtimeMs !== cachedAssetVersionsMtimeMs) {
            cachedAssetVersionsContent = fs.readFileSync(filePath, 'utf8');
            cachedAssetVersionsMtimeMs = stat.mtimeMs;
        }
        const escapedKey = assetKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const match = cachedAssetVersionsContent.match(new RegExp(`['"]${escapedKey}['"]\\s*:\\s*['"]([a-f0-9]+)['"]`));
        return match ? match[1] : null;
    } catch (_) {
        return null;
    }
}

/**
 * Synchronizes version query hashes on static HTML image preload links from js/data/assetVersionsData.js.
 *
 * @param {string} html - HTML document string.
 * @returns {string} Updated HTML string.
 */
function syncPreloadAssetVersions(html) {
    const aqEmblemVersion = resolveAssetVersionHash('/assets/heroes/emblemArcherQueen');
    if (!aqEmblemVersion) return html;
    return html.replace(
        /(href="\/assets\/heroes\/emblemArcherQueen-200\.avif)(?:\?v=[^"]+)?"/g,
        `$1?v=${aqEmblemVersion}"`
    );
}

/**
 * Compiles an HTML entrypoint by resolving includes, injecting build metadata,
 * and attaching cache-busting query versions to script, stylesheet, and manifest URLs.
 *
 * @param {string} relPath - Path relative to projectRoot.
 * @param {string} envScript - Serialized runtime metadata script tag.
 * @param {string} appVersion - Semantic version with optional commit SHA suffix.
 * @returns {string} Compiled HTML markup.
 */
function compileHtmlEntrypoint(relPath, envScript, appVersion) {
    const encodedVersion = encodeURIComponent(appVersion);
    const html = processHtmlIncludes(fs.readFileSync(path.join(projectRoot, relPath), 'utf8'))
        .replace('<meta charset="UTF-8">', envScript)
        .replace(
            /(src="\/js\/(?:landingApp|app|heroJourneyApp|damageApp|accountApp|appManagementApp|workbox-window|qr-code-styling)\.js)(?:\?v=[^"]+)?"/g,
            `$1?v=${encodedVersion}"`
        )
        .replace(
            /href="\/css\/(main|landing|hero-journey|damage-calculator|account|management)(?:\.min)?\.css(?:\?v=[^"]+)?"/g,
            `href="/css/$1.min.css?v=${encodedVersion}"`
        )
        .replace(/(href="\/manifest\.json)(?:\?v=[^"]+)?"/g, `$1?v=${encodedVersion}"`);
    return syncPreloadAssetVersions(html);
}

/**
 * Resolves the target backend API base URL from environment overrides or CLI build mode.
 *
 * @param {{ dev?: boolean }} [options={}]
 * @returns {string}
 */
function resolveApiBaseUrl(options = {}) {
    const explicitUrl = typeof process.env.PUBLIC_API_BASE_URL === 'string'
        ? process.env.PUBLIC_API_BASE_URL.trim()
        : '';
    if (explicitUrl) {
        return explicitUrl;
    }
    return options.dev ? 'http://localhost:3000' : 'https://api.clashcalc.com';
}

/**
 * Orchestrates the production build pipeline.
 *
 * @param {Object} [options={}] - Build execution options.
 * @param {boolean} [options.dev=false] - Target local development API base URL when PUBLIC_API_BASE_URL is unset.
 * @returns {Promise<void>}
 */
async function build(options = {}) {
    try {
        console.log('--- Cleaning dist directory ---');
        if (fs.existsSync(distDir)) {
            fs.rmSync(distDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        }
        fs.mkdirSync(distDir, { recursive: true });
        console.log('[OK] dist directory cleaned.');

        checkCopyrightYears(projectRoot);

        console.log('\n--- Copying and compiling files ---');

        const packageJson = require('../package.json');
        const parsedChangelog = loadAndSyncChangelog(projectRoot, {
            writeModule: true,
            onWarning: ({ line, heading, release }) => {
                console.warn(`[WARN] Unrecognized CHANGELOG.md heading "### ${heading}" (${release} line ${line}); falling back to "chore".`);
            }
        });
        console.log(`[OK] Parsed CHANGELOG.md (${parsedChangelog.length} releases).`);
        const svgSpriteResult = syncSvgArtifacts(projectRoot, { writeFiles: true });
        console.log(`[OK] Built SVG sprite (${svgSpriteResult.iconIds.length} icons -> ${svgSpriteResult.spriteFilename}).`);
        const llmsResult = await syncLlmsDocuments(projectRoot, { writeRepoFiles: true, distDir });
        console.log(`[OK] Synced llms.txt & llms-full.txt (${llmsResult.summary.releasedCount} released, ${llmsResult.summary.upcomingCount} upcoming equipment).`);
        const { appVersion, commitsSinceTag } = await resolveBuildMetadata(packageJson);
        const userFacingCommits = filterUserFacingCommits(commitsSinceTag);
        const baseUrl = resolveApiBaseUrl(options);
        const turnstileSiteKey = process.env.PUBLIC_TURNSTILE_SITE_KEY || '';
        const buildTime = process.env.BUILD_TIME || new Date().toISOString();
        const escapedVersionAttr = String(appVersion).replace(/"/g, '&quot;');
        const serializedEnv = JSON.stringify({
            PUBLIC_API_BASE_URL: baseUrl,
            PUBLIC_TURNSTILE_SITE_KEY: turnstileSiteKey,
            APP_VERSION: appVersion,
            BUILD_TIME: buildTime,
            SVG_SPRITE_URL: svgSpriteResult.spriteUrl
        }).replace(/</g, '\\u003c');
        const envScript = `<meta charset="UTF-8">\n    <meta name="build-version" content="${escapedVersionAttr}">\n    <script>window.__ENV__ = ${serializedEnv};</script>`;

        fs.writeFileSync(path.join(distDir, 'commits.json'), JSON.stringify(userFacingCommits, null, 2) + '\n', 'utf8');
        console.log(`[OK] Generated commits.json (${userFacingCommits.length} user-facing commits from ${commitsSinceTag.length}) in dist/.`);

        const landingHtml = compileHtmlEntrypoint('index.html', envScript, appVersion);
        const clashCalcHtml = compileHtmlEntrypoint('ore-calculator/index.html', envScript, appVersion);
        const hjHtml = compileHtmlEntrypoint('hero-journey/index.html', envScript, appVersion);
        const damageCalcHtml = compileHtmlEntrypoint('damage-calculator/index.html', envScript, appVersion);
        const accountHtml = compileHtmlEntrypoint('account/index.html', envScript, appVersion);
        const appManagementHtml = compileHtmlEntrypoint('app-management/index.html', envScript, appVersion);

        console.log(`[OK] Injected build parameters (v${appVersion}) into HTML heads.`);

        const copyEntries = [
            { src: 'js/i18n', dest: 'js/i18n' },
            { src: 'js/data', dest: 'js/data' },
            { src: 'robots.txt', dest: 'robots.txt' },
            { src: '404.html', dest: '404.html' },
            { src: 'legal/legal.js', dest: 'legal/legal.js' },
            { src: 'legal/licenses', dest: 'licenses' },
            { src: '.well-known', dest: '.well-known' },
            { src: '_redirects', dest: '_redirects' },
            { src: '_headers', dest: '_headers' }
        ];

        for (const entry of copyEntries) {
            const srcPath = path.join(projectRoot, entry.src);
            const destPath = path.join(distDir, entry.dest);
            if (fs.existsSync(srcPath)) {
                fs.cpSync(srcPath, destPath, { recursive: true, force: true });
                if (verbose) {
                    console.log(`Copied: ${srcPath} -> ${destPath}`);
                }
            }
        }

        const manifestSrcPath = path.join(projectRoot, 'manifest.json');
        if (fs.existsSync(manifestSrcPath)) {
            let manifestRaw = fs.readFileSync(manifestSrcPath, 'utf8');
            manifestRaw = manifestRaw.replace(/("src":\s*"assets\/screenshot_[^"]*?)(\?v=[^"]*)?(")/g, `$1?v=${encodeURIComponent(appVersion)}$3`);
            fs.writeFileSync(path.join(distDir, 'manifest.json'), manifestRaw, 'utf8');
            if (verbose) {
                console.log(`Versioned manifest written to ${path.join(distDir, 'manifest.json')}`);
            }
        }

        const iconsDestDir = path.join(distDir, 'icons');
        fs.mkdirSync(iconsDestDir, { recursive: true });
        fs.writeFileSync(path.join(iconsDestDir, svgSpriteResult.spriteFilename), svgSpriteResult.svgContent, 'utf8');

        for (const standaloneRel of ['404.html', 'legal/legal.js']) {
            const distFile = path.join(distDir, standaloneRel);
            if (fs.existsSync(distFile)) {
                const rawStandalone = fs.readFileSync(distFile, 'utf8');
                const versionedStandalone = rawStandalone.replace(/\/icons\/sprite\.svg/g, svgSpriteResult.spriteUrl);
                if (versionedStandalone !== rawStandalone) {
                    fs.writeFileSync(distFile, versionedStandalone, 'utf8');
                }
            }
        }

        const jsDestDir = path.join(distDir, 'js');
        if (!fs.existsSync(jsDestDir)) {
            fs.mkdirSync(jsDestDir, { recursive: true });
        }

        console.log('--- Bundling JS with esbuild ---');
        const bundleDefine = {
            'globalThis.__APP_BUNDLE_VERSION__': JSON.stringify(appVersion),
            'globalThis.__APP_BUNDLE_TIME__': JSON.stringify(buildTime),
            'globalThis.__APP_BUNDLE_COMMITS__': JSON.stringify(userFacingCommits),
            'globalThis.__APP_CHANGELOG_DATA__': JSON.stringify(parsedChangelog),
            'globalThis.__SVG_SPRITE_URL__': JSON.stringify(svgSpriteResult.spriteUrl)
        };
        await esbuild.build({
            entryPoints: [
                path.join(projectRoot, 'js/app.js'),
                path.join(projectRoot, 'js/heroJourneyApp.js'),
                path.join(projectRoot, 'js/damageApp.js'),
                path.join(projectRoot, 'js/landingApp.js'),
                path.join(projectRoot, 'js/accountApp.js'),
                path.join(projectRoot, 'js/appManagementApp.js')
            ],
            bundle: true,
            outdir: jsDestDir,
            format: 'esm',
            splitting: true,
            minify: true,
            define: bundleDefine,
            logLevel: verbose ? 'info' : 'warning'
        });

        await esbuild.build({
            entryPoints: [path.join(projectRoot, 'js/qr-code-styling.js')],
            minify: true,
            outfile: path.join(jsDestDir, 'qr-code-styling.js'),
            logLevel: verbose ? 'info' : 'warning'
        });

        const { getDynamicTranslationArgs } = await import('../js/i18n/i18nParams.js');
        const { getSupercellEquipmentBlogUrl } = await import('../js/data/languagesData.js');

        let supportedLanguages = ['en', 'de', 'tr', 'zh'];
        try {
            const languagesDataFile = fs.readFileSync(path.join(projectRoot, 'js/data/languagesData.js'), 'utf8');
            const matches = [...languagesDataFile.matchAll(/code:\s*'([a-z0-9-]+)'[^}]*enabled:\s*true/g)].map(m => m[1]);
            if (matches.length > 0) {
                supportedLanguages = matches;
            }
        } catch (e) {
            console.warn('Could not parse languagesData.js dynamically, using fallback supported languages');
        }

        const defaultLandingHtml = generateLocalizedHtml(landingHtml, 'en', supportedLanguages, true, getDynamicTranslationArgs, projectRoot, '', getSupercellEquipmentBlogUrl);
        fs.writeFileSync(path.join(distDir, 'index.html'), defaultLandingHtml, 'utf8');
        console.log('Compiled and bundled index.html for root landing portal.');

        for (const lang of supportedLanguages) {
            if (lang === 'en') continue;
            const langDir = path.join(distDir, lang);
            if (!fs.existsSync(langDir)) {
                fs.mkdirSync(langDir, { recursive: true });
            }
            const localizedLandingHtml = generateLocalizedHtml(landingHtml, lang, supportedLanguages, false, getDynamicTranslationArgs, projectRoot, '', getSupercellEquipmentBlogUrl);
            fs.writeFileSync(path.join(langDir, 'index.html'), localizedLandingHtml, 'utf8');
            console.log(`Generated localized route: dist/${lang}/index.html`);
        }

        const oreCalcDestDir = path.join(distDir, 'ore-calculator');
        fs.mkdirSync(oreCalcDestDir, { recursive: true });
        const defaultClashCalcHtml = generateLocalizedHtml(clashCalcHtml, 'en', supportedLanguages, true, getDynamicTranslationArgs, projectRoot, 'ore-calculator', getSupercellEquipmentBlogUrl);
        fs.writeFileSync(path.join(oreCalcDestDir, 'index.html'), defaultClashCalcHtml, 'utf8');
        console.log('Generated root tool route: dist/ore-calculator/index.html');

        for (const lang of supportedLanguages) {
            if (lang === 'en') continue;
            const langOreCalcDir = path.join(distDir, lang, 'ore-calculator');
            fs.mkdirSync(langOreCalcDir, { recursive: true });
            const localizedClashCalcHtml = generateLocalizedHtml(clashCalcHtml, lang, supportedLanguages, false, getDynamicTranslationArgs, projectRoot, 'ore-calculator', getSupercellEquipmentBlogUrl);
            fs.writeFileSync(path.join(langOreCalcDir, 'index.html'), localizedClashCalcHtml, 'utf8');
            console.log(`Generated localized tool route: dist/${lang}/ore-calculator/index.html`);
        }

        const hjDestDir = path.join(distDir, 'hero-journey');
        fs.mkdirSync(hjDestDir, { recursive: true });
        const defaultHjHtml = generateLocalizedHtml(hjHtml, 'en', supportedLanguages, true, getDynamicTranslationArgs, projectRoot, 'hero-journey', getSupercellEquipmentBlogUrl);
        fs.writeFileSync(path.join(hjDestDir, 'index.html'), defaultHjHtml, 'utf8');
        console.log('Generated root tool route: dist/hero-journey/index.html');

        for (const lang of supportedLanguages) {
            if (lang === 'en') continue;
            const langHjDir = path.join(distDir, lang, 'hero-journey');
            fs.mkdirSync(langHjDir, { recursive: true });
            const localizedHjHtml = generateLocalizedHtml(hjHtml, lang, supportedLanguages, false, getDynamicTranslationArgs, projectRoot, 'hero-journey', getSupercellEquipmentBlogUrl);
            fs.writeFileSync(path.join(langHjDir, 'index.html'), localizedHjHtml, 'utf8');
            console.log(`Generated localized tool route: dist/${lang}/hero-journey/index.html`);
        }

        const damageCalcDestDir = path.join(distDir, 'damage-calculator');
        fs.mkdirSync(damageCalcDestDir, { recursive: true });
        const defaultDamageCalcHtml = generateLocalizedHtml(damageCalcHtml, 'en', supportedLanguages, true, getDynamicTranslationArgs, projectRoot, 'damage-calculator', getSupercellEquipmentBlogUrl);
        fs.writeFileSync(path.join(damageCalcDestDir, 'index.html'), defaultDamageCalcHtml, 'utf8');
        console.log('Generated root tool route: dist/damage-calculator/index.html');

        for (const lang of supportedLanguages) {
            if (lang === 'en') continue;
            const langDamageCalcDir = path.join(distDir, lang, 'damage-calculator');
            fs.mkdirSync(langDamageCalcDir, { recursive: true });
            const localizedDamageCalcHtml = generateLocalizedHtml(damageCalcHtml, lang, supportedLanguages, false, getDynamicTranslationArgs, projectRoot, 'damage-calculator', getSupercellEquipmentBlogUrl);
            fs.writeFileSync(path.join(langDamageCalcDir, 'index.html'), localizedDamageCalcHtml, 'utf8');
            console.log(`Generated localized tool route: dist/${lang}/damage-calculator/index.html`);
        }

        const accountDestDir = path.join(distDir, 'account');
        fs.mkdirSync(accountDestDir, { recursive: true });
        const defaultAccountHtml = generateLocalizedHtml(accountHtml, 'en', supportedLanguages, true, getDynamicTranslationArgs, projectRoot, 'account', getSupercellEquipmentBlogUrl);
        fs.writeFileSync(path.join(accountDestDir, 'index.html'), defaultAccountHtml, 'utf8');
        console.log('Generated root tool route: dist/account/index.html');

        for (const lang of supportedLanguages) {
            if (lang === 'en') continue;
            const langAccountDir = path.join(distDir, lang, 'account');
            fs.mkdirSync(langAccountDir, { recursive: true });
            const localizedAccountHtml = generateLocalizedHtml(accountHtml, lang, supportedLanguages, false, getDynamicTranslationArgs, projectRoot, 'account', getSupercellEquipmentBlogUrl);
            fs.writeFileSync(path.join(langAccountDir, 'index.html'), localizedAccountHtml, 'utf8');
            console.log(`Generated localized tool route: dist/${lang}/account/index.html`);
        }

        const appManagementDestDir = path.join(distDir, 'app-management');
        fs.mkdirSync(appManagementDestDir, { recursive: true });
        const defaultAppManagementHtml = generateLocalizedHtml(appManagementHtml, 'en', supportedLanguages, true, getDynamicTranslationArgs, projectRoot, 'app-management', getSupercellEquipmentBlogUrl);
        fs.writeFileSync(path.join(appManagementDestDir, 'index.html'), defaultAppManagementHtml, 'utf8');
        console.log('Generated root tool route: dist/app-management/index.html');

        for (const lang of supportedLanguages) {
            if (lang === 'en') continue;
            const langAppManagementDir = path.join(distDir, lang, 'app-management');
            fs.mkdirSync(langAppManagementDir, { recursive: true });
            const localizedAppManagementHtml = generateLocalizedHtml(appManagementHtml, lang, supportedLanguages, false, getDynamicTranslationArgs, projectRoot, 'app-management', getSupercellEquipmentBlogUrl);
            fs.writeFileSync(path.join(langAppManagementDir, 'index.html'), localizedAppManagementHtml, 'utf8');
            console.log(`Generated localized tool route: dist/${lang}/app-management/index.html`);
        }

        const legalPages = [
            { name: 'privacy', srcEn: 'legal/privacy-en.html', srcDe: 'legal/privacy-de.html' },
            { name: 'terms', srcEn: 'legal/terms-en.html', srcDe: 'legal/terms-de.html' },
            { name: 'licenses', srcEn: 'legal/licenses.html', srcDe: null }
        ];

        for (const page of legalPages) {
            const srcPathEn = path.join(projectRoot, page.srcEn);
            if (fs.existsSync(srcPathEn)) {
                let htmlEn = fs.readFileSync(srcPathEn, 'utf8')
                    .replace(/\/icons\/sprite\.svg/g, svgSpriteResult.spriteUrl);
                const canonicalUrlEn = `https://clashcalc.com/${page.name}/`;
                if (htmlEn.includes('<link rel="canonical"')) {
                    htmlEn = htmlEn.replace(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${canonicalUrlEn}">`);
                } else {
                    htmlEn = htmlEn.replace('</head>', `    <link rel="canonical" href="${canonicalUrlEn}">\n</head>`);
                }
                const pageDestDirEn = path.join(distDir, page.name);
                fs.mkdirSync(pageDestDirEn, { recursive: true });
                fs.writeFileSync(path.join(pageDestDirEn, 'index.html'), htmlEn, 'utf8');
                console.log(`Generated root legal page route: dist/${page.name}/index.html`);
            }

            if (page.srcDe) {
                const srcPathDe = path.join(projectRoot, page.srcDe);
                if (fs.existsSync(srcPathDe)) {
                    let htmlDe = fs.readFileSync(srcPathDe, 'utf8')
                        .replace(/\/icons\/sprite\.svg/g, svgSpriteResult.spriteUrl);
                    const canonicalUrlDe = `https://clashcalc.com/de/${page.name}/`;
                    if (htmlDe.includes('<link rel="canonical"')) {
                        htmlDe = htmlDe.replace(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${canonicalUrlDe}">`);
                    } else {
                        htmlDe = htmlDe.replace('</head>', `    <link rel="canonical" href="${canonicalUrlDe}">\n</head>`);
                    }
                    const pageDestDirDe = path.join(distDir, 'de', page.name);
                    fs.mkdirSync(pageDestDirDe, { recursive: true });
                    fs.writeFileSync(path.join(pageDestDirDe, 'index.html'), htmlDe, 'utf8');
                    console.log(`Generated German legal page route: dist/de/${page.name}/index.html`);
                }
            }
        }

        const sitemapXml = generateSitemapXml(supportedLanguages);
        fs.writeFileSync(path.join(distDir, 'sitemap.xml'), sitemapXml, 'utf8');
        console.log('Generated dynamic dist/sitemap.xml for enabled languages.');

        const libsDestDir = path.join(distDir, 'js');
        const libsSource = path.join(projectRoot, 'node_modules/workbox-window/build/workbox-window.prod.umd.js');
        const libsDest = path.join(libsDestDir, 'workbox-window.js');
        fs.copyFileSync(libsSource, libsDest);

        const mapSource = path.join(projectRoot, 'node_modules/workbox-window/build/workbox-window.prod.umd.js.map');
        const mapDest = path.join(libsDestDir, 'workbox-window.prod.umd.js.map');
        if (fs.existsSync(mapSource)) {
            fs.copyFileSync(mapSource, mapDest);
        }

        if (verbose) {
            console.log(`Copied: ${libsSource} -> ${libsDest}`);
        }
        console.log('File copying complete.');

        console.log('\n--- Updating HTML for production ---');
        await replaceInFile({
            files: [path.join(distDir, 'index.html'), path.join(distDir, '**/index.html')],
            from: /css\/main\.css/g,
            to: 'css/main.min.css',
        });
        await replaceInFile({
            files: [path.join(distDir, 'index.html'), path.join(distDir, '**/index.html')],
            from: /css\/landing\.css/g,
            to: 'css/landing.min.css',
        });
        await replaceInFile({
            files: [path.join(distDir, 'index.html'), path.join(distDir, '**/index.html')],
            from: /css\/hero-journey\.css/g,
            to: 'css/hero-journey.min.css',
        });
        await replaceInFile({
            files: [path.join(distDir, 'index.html'), path.join(distDir, '**/index.html')],
            from: /css\/damage-calculator\.css/g,
            to: 'css/damage-calculator.min.css',
        });
        await replaceInFile({
            files: [path.join(distDir, 'index.html'), path.join(distDir, '**/index.html')],
            from: /css\/management\.css/g,
            to: 'css/management.min.css',
        });
        await replaceInFile({
            files: [path.join(distDir, 'index.html'), path.join(distDir, '**/index.html')],
            from: /css\/account\.css/g,
            to: 'css/account.min.css',
        });
        console.log('[OK] Production stylesheet references updated.');

        console.log('\n[SUCCESS] Production build completed successfully.\n');

    } catch (error) {
        console.error('\n[ERROR] Production build failed:');
        console.error(error);
        process.exit(1);
    }
}

/**
 * CLI entrypoint parsing mode flags and orchestrating optional full pipeline steps.
 *
 * @returns {Promise<void>}
 */
async function runBuildCli() {
    const runPipeline = process.argv.includes('--pipeline');
    const runDev = process.argv.includes('--dev');

    if (runPipeline) {
        execFileSync(process.execPath, [path.join(projectRoot, 'scripts/fetch-billing-costs.js')], { stdio: 'inherit' });
        execFileSync(process.execPath, [path.join(projectRoot, 'scripts/validate-i18n.js')], { stdio: 'inherit' });
    }

    await build({ dev: runDev });

    if (runPipeline) {
        execSync('pnpm run build:css', { stdio: 'inherit' });
        execSync('pnpm run build:sw', { stdio: 'inherit' });
    }
}

if (require.main === module) {
    runBuildCli().catch(error => {
        console.error('\n[ERROR] Build execution failed:');
        console.error(error);
        process.exit(1);
    });
}

module.exports = {
    resolveApiBaseUrl,
    resolveAvailableParallelism,
    resolveBuildMetadata,
    filterUserFacingCommits,
    checkCopyrightYears,
    syncPreloadAssetVersions,
    build
};
