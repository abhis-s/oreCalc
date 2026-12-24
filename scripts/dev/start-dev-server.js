const liveServer = require('live-server');
const os = require('os');
const fs = require('fs');
const path = require('path');

const verbose = process.env.VERBOSE === 'true';
const devApiBaseUrl = process.env.PUBLIC_API_BASE_URL || 'http://localhost:3000';
const devTurnstileSiteKey = process.env.PUBLIC_TURNSTILE_SITE_KEY || '';

/**
 * Searches the host OS network interfaces to find the external, non-loopback IPv4 address.
 * This is printed at server startup to allow testing from physical mobile devices on the same Wi-Fi.
 *
 * @returns {string} The local IPv4 address (e.g. '192.168.1.15') or 'localhost' if none found.
 */
function getLocalIpAddress() {
    const interfaces = os.networkInterfaces();
    for (const name in interfaces) {
        for (const iface of interfaces[name]) {
            if (iface.family === 'IPv4' && !iface.internal) {
                return iface.address;
            }
        }
    }
    return 'localhost';
}

const localIp = getLocalIpAddress();

/**
 * Recursively parses HTML content in development mode, resolving include comments.
 * E.g., `<!-- include: partials/navbar.html -->`.
 *
 * @param {string} htmlContent - Raw HTML input.
 * @param {string} rootDir - Root directory to resolve relative include paths against.
 * @returns {string} The fully compiled HTML with all recursively resolved inclusions.
 */
function processHtmlIncludes(htmlContent, rootDir) {
    return htmlContent.replace(/<!--\s*include:\s*(.*?)\s*-->/g, (match, filePath) => {
        const fullPath = path.join(rootDir, filePath.trim());
        if (fs.existsSync(fullPath)) {
            if (verbose) {
                console.log(`[Dev Server] Including: ${fullPath}`);
            }
            let content = fs.readFileSync(fullPath, 'utf8');
            return processHtmlIncludes(content, rootDir);
        } else {
            console.warn(`[Dev Server] Warning: Include file not found: ${fullPath}`);
            return match;
        }
    });
}

// In-memory HTML cache used by the live-server middleware to avoid reading and compiling
// index.html on every page request unless files actually change.
let cachedHtml = null;

/**
 * Watch callback function that invalidates the HTML cache when any source HTML file is modified,
 * while ignoring compiled production artifacts in dist/.
 *
 * @param {string} eventType - The fs.watch event type (e.g. 'change').
 * @param {string} filename - The name of the file that changed.
 */
const watchCallback = (eventType, filename) => {
    if (filename && filename.endsWith('.html')) {
        const normalized = filename.replace(/\\/g, '/');
        if (normalized.startsWith('dist/') || normalized === 'dist') {
            return;
        }
        cachedHtml = null;
        if (verbose) {
            console.log(`[Dev Server] HTML file changed (${filename}). Invalidating HTML cache.`);
        }
    }
};

const openBrowser = !process.argv.includes('--no-open') &&
                    !process.argv.includes('--no-browser') &&
                    process.env.npm_config_browser !== 'false' &&
                    process.env.npm_config_no_browser !== 'true';

let supportedLanguages = ['en', 'de', 'tr', 'zh'];
try {
    const languagesDataFile = fs.readFileSync(path.join(process.cwd(), 'js/data/languagesData.js'), 'utf8');
    const matches = [...languagesDataFile.matchAll(/code:\s*'([a-z0-9-]+)'[^}]*enabled:\s*true/g)].map(m => m[1]);
    if (matches.length > 0) {
        supportedLanguages = matches;
    }
} catch (e) {
    console.warn('[Dev Server] Could not parse languagesData.js dynamically');
}

let getDynamicTranslationArgs = () => ({});
import('../../js/i18n/i18nParams.js').then(mod => {
    getDynamicTranslationArgs = mod.getDynamicTranslationArgs;
}).catch(err => {
    console.warn('[Dev Server] Failed to load i18nParams.js:', err);
});

let getSupercellEquipmentBlogUrl = () => '';
import('../../js/data/languagesData.js').then(mod => {
    getSupercellEquipmentBlogUrl = mod.getSupercellEquipmentBlogUrl;
}).catch(err => {
    console.warn('[Dev Server] Failed to load languagesData.js:', err);
});

const { generateLocalizedHtml } = require('../build/htmlLocalizer.js');
const { filterUserFacingCommits, syncPreloadAssetVersions } = require('../build.js');
const { formatChangelogModule, loadAndSyncChangelog } = require('../build/changelogParser.js');
const { buildSvgSprite, syncSvgArtifacts } = require('../build/iconSpriteBuilder.js');
const { generateSitemapXml } = require('../build/sitemapGenerator.js');
const { syncLlmsDocuments } = require('../build/llmsGenerator.js');

function getDevEnvironmentData() {
    const packageJson = require(path.join(process.cwd(), 'package.json'));
    let gitHash = 'dev';
    try {
        const { execSync } = require('child_process');
        gitHash = execSync('git rev-parse --short HEAD').toString().trim();
    } catch (e) {}
    const appVersion = `${packageJson.version}+${gitHash}`;

    let commitsSinceTag = [];
    try {
        const { execSync } = require('child_process');
        let lastTag = '';
        let isTagged = false;
        try {
            execSync('git describe --tags --exact-match HEAD', { stdio: 'ignore' });
            isTagged = true;
        } catch (e) {}
        try {
            const describeTarget = isTagged ? 'HEAD~1' : 'HEAD';
            lastTag = execSync(`git describe --tags --abbrev=0 ${describeTarget}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
        } catch (e) {}

        const range = lastTag ? `${lastTag}..HEAD` : '';
        const logCmd = range
            ? `git log ${range} -n 50 --pretty=format:"%h|%at|%s"`
            : `git log -n 50 --pretty=format:"%h|%at|%s"`;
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
            commitsSinceTag = filterUserFacingCommits(
                selectedCommits.map(c => ({ hash: c.hash, subject: c.subject }))
            );
        }
    } catch (error) {}

    const buildTime = process.env.BUILD_TIME || new Date().toISOString();
    return { appVersion, buildTime, commitsSinceTag };
}

function getDevEnvScript(appVersion, buildTime) {
    const envPayload = JSON.stringify({
        PUBLIC_API_BASE_URL: devApiBaseUrl,
        PUBLIC_TURNSTILE_SITE_KEY: devTurnstileSiteKey,
        APP_VERSION: appVersion,
        BUILD_TIME: buildTime,
        SVG_SPRITE_URL: '/icons/sprite.svg'
    }).replace(/</g, '\\u003c');
    const safeVersionAttr = String(appVersion).replace(/"/g, '&quot;');
    return `<meta charset="UTF-8">\n    <meta name="build-version" content="${safeVersionAttr}">\n    <script>window.__ENV__ = ${envPayload};</script>`;
}

function getCompiledIndexHtml(lang = 'en') {
    if (!cachedHtml) {
        const indexPath = path.join(process.cwd(), 'index.html');
        let content = fs.readFileSync(indexPath, 'utf8');
        content = processHtmlIncludes(content, process.cwd());

        const { appVersion, buildTime } = getDevEnvironmentData();

        // Inject global environment context into index.html head for runtime API endpoint resolving
        content = content.replace('<meta charset="UTF-8">', getDevEnvScript(appVersion, buildTime));
        cachedHtml = content;
    }
    return generateLocalizedHtml(cachedHtml, lang, supportedLanguages, lang === 'en', getDynamicTranslationArgs, process.cwd(), '', getSupercellEquipmentBlogUrl);
}

function getCompiledHeroJourneyHtml(lang = 'en') {
    const hjPath = path.join(process.cwd(), 'hero-journey/index.html');
    if (!fs.existsSync(hjPath)) return '';
    let content = fs.readFileSync(hjPath, 'utf8');
    content = processHtmlIncludes(content, process.cwd());

    const { appVersion, buildTime } = getDevEnvironmentData();
    content = syncPreloadAssetVersions(
        content.replace('<meta charset="UTF-8">', getDevEnvScript(appVersion, buildTime))
    );

    return generateLocalizedHtml(content, lang, supportedLanguages, lang === 'en', getDynamicTranslationArgs, process.cwd(), 'hero-journey', getSupercellEquipmentBlogUrl);
}

function getCompiledClashCalcHtml(lang = 'en') {
    const calcPath = path.join(process.cwd(), 'ore-calculator/index.html');
    if (!fs.existsSync(calcPath)) return '';
    let content = fs.readFileSync(calcPath, 'utf8');
    content = processHtmlIncludes(content, process.cwd());

    const { appVersion, buildTime } = getDevEnvironmentData();
    content = syncPreloadAssetVersions(
        content.replace('<meta charset="UTF-8">', getDevEnvScript(appVersion, buildTime))
    );

    return generateLocalizedHtml(content, lang, supportedLanguages, lang === 'en', getDynamicTranslationArgs, process.cwd(), 'ore-calculator', getSupercellEquipmentBlogUrl);
}

function getCompiledDamageCalcHtml(lang = 'en') {
    const calcPath = path.join(process.cwd(), 'damage-calculator/index.html');
    if (!fs.existsSync(calcPath)) return '';
    let content = fs.readFileSync(calcPath, 'utf8');
    content = processHtmlIncludes(content, process.cwd());

    const { appVersion, buildTime } = getDevEnvironmentData();
    content = content.replace('<meta charset="UTF-8">', getDevEnvScript(appVersion, buildTime));

    return generateLocalizedHtml(content, lang, supportedLanguages, lang === 'en', getDynamicTranslationArgs, process.cwd(), 'damage-calculator', getSupercellEquipmentBlogUrl);
}

function getCompiledAccountHtml(lang = 'en') {
    const accountPath = path.join(process.cwd(), 'account/index.html');
    if (!fs.existsSync(accountPath)) return '';
    let content = fs.readFileSync(accountPath, 'utf8');
    content = processHtmlIncludes(content, process.cwd());

    const { appVersion, buildTime } = getDevEnvironmentData();
    content = content.replace('<meta charset="UTF-8">', getDevEnvScript(appVersion, buildTime));

    return generateLocalizedHtml(content, lang, supportedLanguages, lang === 'en', getDynamicTranslationArgs, process.cwd(), 'account', getSupercellEquipmentBlogUrl);
}

function getCompiledAppManagementHtml(lang = 'en') {
    const appManagementPath = path.join(process.cwd(), 'app-management/index.html');
    if (!fs.existsSync(appManagementPath)) return '';
    let content = fs.readFileSync(appManagementPath, 'utf8');
    content = processHtmlIncludes(content, process.cwd());

    const { appVersion, buildTime } = getDevEnvironmentData();
    content = content.replace('<meta charset="UTF-8">', getDevEnvScript(appVersion, buildTime));

    return generateLocalizedHtml(content, lang, supportedLanguages, lang === 'en', getDynamicTranslationArgs, process.cwd(), 'app-management', getSupercellEquipmentBlogUrl);
}

/**
 * Constructs the configuration parameters for live-server.
 *
 * @param {Object} [overrides={}] - Optional configuration overrides for testing.
 * @returns {Object} Full live-server options object.
 */
function createDevServerParams(overrides = {}) {
    return {
        port: Number(process.env.PORT) || 8080,
        host: process.env.DEV_HOST || "127.0.0.1",
        root: ".",
        open: openBrowser,
        wait: 1000,
        logLevel: 2,
        ignore: [
            'dist',
            'dist/**',
            '**/dist/**',
            path.join(process.cwd(), 'dist'),
            'node_modules',
            'scratch',
            'tests',
            '.cache',
            '.cache/**'
        ],
        ignorePattern: /(?:^|[\\/])(dist|node_modules|scratch|tests|\.cache)(?:[\\/]|$)/,
        ...overrides,
        middleware: [
        function(req, res, next) {
            const langPatternStr = supportedLanguages.join('|');
            const langAssetRegex = new RegExp(`^\\/(${langPatternStr})\\/(.+)$`);
            const exactLangRegex = new RegExp(`^\\/(${langPatternStr})\\/?$`);
            const exactLangNoSlash = supportedLanguages.map(l => `/${l}`);

            const normalizeRedirectPath = (p) => '/' + String(p || '').replace(/^\/+/, '');
            const isWithinDir = (rootDir, targetPath) => {
                const resolvedRoot = path.resolve(rootDir);
                const resolvedTarget = path.resolve(targetPath);
                return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(resolvedRoot + path.sep);
            };

            // Strip language prefix (/en/, /de/, /tr/, /zh/) for static asset requests if present
            const langPrefixMatch = req.url.match(langAssetRegex);
            if (langPrefixMatch) {
                const candidateRel = langPrefixMatch[2].split('?')[0];
                const potentialAssetPath = path.resolve(process.cwd(), candidateRel);
                if (
                    candidateRel.startsWith('assets/') ||
                    candidateRel === 'icons/sprite.svg' ||
                    (isWithinDir(process.cwd(), potentialAssetPath) && fs.existsSync(potentialAssetPath) && fs.statSync(potentialAssetPath).isFile())
                ) {
                    req.url = '/' + langPrefixMatch[2];
                }
            }

            let pathname = req.url;
            let query = '';
            const qIdx = req.url.indexOf('?');
            if (qIdx !== -1) {
                pathname = req.url.substring(0, qIdx);
                query = req.url.substring(qIdx);
            }

            const isRoot = pathname === '/' || pathname === '/index.html';
            const isExactLangNoSlash = exactLangNoSlash.includes(pathname);
            const exactLangMatch = pathname.match(exactLangRegex);

            if (pathname === '/commits.json') {
                const { commitsSinceTag } = getDevEnvironmentData();
                res.writeHead(200, {
                    'Content-Type': 'application/json; charset=utf-8',
                    'Cache-Control': 'no-cache'
                });
                return res.end(JSON.stringify(commitsSinceTag, null, 2) + '\n');
            }

            if (pathname === '/sitemap.xml') {
                res.writeHead(200, {
                    'Content-Type': 'application/xml; charset=utf-8',
                    'Cache-Control': 'no-cache'
                });
                return res.end(generateSitemapXml(supportedLanguages));
            }

            if (pathname === '/llms.txt' || pathname === '/llms-full.txt') {
                syncLlmsDocuments(process.cwd(), { writeRepoFiles: false })
                    .then(({ llmsTxt, llmsFullTxt }) => {
                        res.writeHead(200, {
                            'Content-Type': 'text/plain; charset=utf-8',
                            'Cache-Control': 'no-cache'
                        });
                        res.end(pathname === '/llms.txt' ? llmsTxt : llmsFullTxt);
                    })
                    .catch(next);
                return;
            }

            if (pathname === '/icons/sprite.svg') {
                const { svgContent } = buildSvgSprite(process.cwd());
                res.writeHead(200, {
                    'Content-Type': 'image/svg+xml; charset=utf-8',
                    'Cache-Control': 'no-cache'
                });
                return res.end(svgContent);
            }

            if (pathname === '/js/data/svgIconIdsData.js') {
                const { iconIdsModuleContent } = syncSvgArtifacts(process.cwd(), { writeFiles: false });
                res.writeHead(200, {
                    'Content-Type': 'application/javascript; charset=utf-8',
                    'Cache-Control': 'no-cache'
                });
                return res.end(iconIdsModuleContent);
            }

            if (pathname === '/js/data/changelogData.js') {
                const releases = loadAndSyncChangelog(process.cwd(), { writeModule: false });
                if (releases.length > 0) {
                    res.writeHead(200, {
                        'Content-Type': 'application/javascript; charset=utf-8',
                        'Cache-Control': 'no-cache'
                    });
                    return res.end(formatChangelogModule(releases));
                }
            }

            if (pathname.endsWith('.html') && pathname !== '/index.html' && pathname !== '/404.html') {
                const cleanPath = normalizeRedirectPath(pathname.substring(0, pathname.length - 5));
                res.writeHead(301, { Location: `${cleanPath}/${query}` });
                return res.end();
            }

            if (['/privacy', '/terms', '/licenses', '/de/privacy', '/de/terms'].includes(pathname)) {
                res.writeHead(301, { Location: `${pathname}/${query}` });
                return res.end();
            }

            if (['/hero-journey', '/de/hero-journey', '/tr/hero-journey', '/zh/hero-journey'].includes(pathname)) {
                res.writeHead(301, { Location: `${pathname}/${query}` });
                return res.end();
            }

            if (pathname === '/hero-journey/') {
                const html = getCompiledHeroJourneyHtml('en');
                res.setHeader('Content-Type', 'text/html');
                return res.end(html);
            }
            const hjLangMatch = pathname.match(/^\/([a-z-]+)\/hero-journey\/$/);
            if (hjLangMatch && supportedLanguages.includes(hjLangMatch[1])) {
                const html = getCompiledHeroJourneyHtml(hjLangMatch[1]);
                res.setHeader('Content-Type', 'text/html');
                return res.end(html);
            }

            if (['/ore-calculator', '/de/ore-calculator', '/tr/ore-calculator', '/zh/ore-calculator'].includes(pathname)) {
                res.writeHead(301, { Location: `${pathname}/${query}` });
                return res.end();
            }

            if (pathname === '/ore-calculator/') {
                const html = getCompiledClashCalcHtml('en');
                res.setHeader('Content-Type', 'text/html');
                return res.end(html);
            }
            const oreCalcLangMatch = pathname.match(/^\/([a-z-]+)\/ore-calculator\/$/);
            if (oreCalcLangMatch && supportedLanguages.includes(oreCalcLangMatch[1])) {
                const html = getCompiledClashCalcHtml(oreCalcLangMatch[1]);
                res.setHeader('Content-Type', 'text/html');
                return res.end(html);
            }

            if (['/damage-calculator', '/de/damage-calculator', '/tr/damage-calculator', '/zh/damage-calculator'].includes(pathname)) {
                res.writeHead(301, { Location: `${pathname}/${query}` });
                return res.end();
            }

            if (pathname === '/damage-calculator/') {
                const html = getCompiledDamageCalcHtml('en');
                res.setHeader('Content-Type', 'text/html');
                return res.end(html);
            }
            const damageCalcLangMatch = pathname.match(/^\/([a-z-]+)\/damage-calculator\/$/);
            if (damageCalcLangMatch && supportedLanguages.includes(damageCalcLangMatch[1])) {
                const html = getCompiledDamageCalcHtml(damageCalcLangMatch[1]);
                res.setHeader('Content-Type', 'text/html');
                return res.end(html);
            }

            if (['/account', '/de/account', '/tr/account', '/zh/account'].includes(pathname)) {
                res.writeHead(301, { Location: `${pathname}/${query}` });
                return res.end();
            }

            if (pathname === '/account/') {
                const html = getCompiledAccountHtml('en');
                res.setHeader('Content-Type', 'text/html');
                return res.end(html);
            }
            const accountLangMatch = pathname.match(/^\/([a-z-]+)\/account\/$/);
            if (accountLangMatch && supportedLanguages.includes(accountLangMatch[1])) {
                const html = getCompiledAccountHtml(accountLangMatch[1]);
                res.setHeader('Content-Type', 'text/html');
                return res.end(html);
            }

            if (['/app-management', '/de/app-management', '/tr/app-management', '/zh/app-management'].includes(pathname)) {
                res.writeHead(301, { Location: `${pathname}/${query}` });
                return res.end();
            }

            if (pathname === '/app-management/') {
                const html = getCompiledAppManagementHtml('en');
                res.setHeader('Content-Type', 'text/html');
                return res.end(html);
            }
            const appManagementLangMatch = pathname.match(/^\/([a-z-]+)\/app-management\/$/);
            if (appManagementLangMatch && supportedLanguages.includes(appManagementLangMatch[1])) {
                const html = getCompiledAppManagementHtml(appManagementLangMatch[1]);
                res.setHeader('Content-Type', 'text/html');
                return res.end(html);
            }

            if (pathname === '/css/hero-journey.css' || pathname === '/hero-journey/css/hero-journey.css') {
                const scssPath = path.join(process.cwd(), 'css/hero-journey.scss');
                if (fs.existsSync(scssPath)) {
                    try {
                        const sass = require('sass');
                        const result = sass.compile(scssPath);
                        res.setHeader('Content-Type', 'text/css');
                        return res.end(result.css);
                    } catch (e) {
                        return next();
                    }
                }
            }

            if (pathname === '/css/damage-calculator.css' || pathname === '/damage-calculator/css/damage-calculator.css') {
                const scssPath = path.join(process.cwd(), 'css/damage-calculator.scss');
                if (fs.existsSync(scssPath)) {
                    try {
                        const sass = require('sass');
                        const result = sass.compile(scssPath);
                        res.setHeader('Content-Type', 'text/css');
                        return res.end(result.css);
                    } catch (e) {
                        return next();
                    }
                }
            }

            if (pathname === '/css/account.css' || pathname === '/account/css/account.css') {
                const scssPath = path.join(process.cwd(), 'css/account.scss');
                if (fs.existsSync(scssPath)) {
                    try {
                        const sass = require('sass');
                        const result = sass.compile(scssPath);
                        res.setHeader('Content-Type', 'text/css');
                        return res.end(result.css);
                    } catch (e) {
                        return next();
                    }
                }
            }

            if (pathname === '/css/landing.css') {
                const scssPath = path.join(process.cwd(), 'css/landing.scss');
                if (fs.existsSync(scssPath)) {
                    try {
                        const sass = require('sass');
                        const result = sass.compile(scssPath);
                        res.setHeader('Content-Type', 'text/css');
                        return res.end(result.css);
                    } catch (e) {
                        return next();
                    }
                }
            }

            if (pathname === '/js/workbox-window.js') {
                const workboxPath = path.join(process.cwd(), 'node_modules/workbox-window/build/workbox-window.prod.umd.js');
                if (fs.existsSync(workboxPath)) {
                    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
                    return res.end(fs.readFileSync(workboxPath));
                }
            }

            if (pathname === '/js/workbox-window.prod.umd.js.map') {
                const mapPath = path.join(process.cwd(), 'node_modules/workbox-window/build/workbox-window.prod.umd.js.map');
                if (fs.existsSync(mapPath)) {
                    res.setHeader('Content-Type', 'application/json; charset=utf-8');
                    return res.end(fs.readFileSync(mapPath));
                }
            }

            if (pathname === '/de/licenses' || pathname === '/de/licenses/') {
                res.writeHead(301, { Location: `/licenses/${query}` });
                return res.end();
            }

            if (pathname === '/en' || pathname === '/en/') {
                res.writeHead(301, { Location: `/${query}` });
                return res.end();
            } else if (pathname.startsWith('/en/')) {
                res.writeHead(301, { Location: normalizeRedirectPath(pathname.replace(/^\/en/, '')) + query });
                return res.end();
            }

            if (['/privacy/', '/terms/', '/licenses/'].includes(pathname) ||
                ['/de/privacy/', '/de/terms/'].includes(pathname)) {
                let file = '';
                if (pathname.includes('privacy')) {
                    file = pathname.startsWith('/de') ? 'legal/privacy-de.html' : 'legal/privacy-en.html';
                } else if (pathname.includes('terms')) {
                    file = pathname.startsWith('/de') ? 'legal/terms-de.html' : 'legal/terms-en.html';
                } else if (pathname.includes('licenses')) {
                    file = 'legal/licenses.html';
                }
                const filePath = path.join(process.cwd(), file);
                if (fs.existsSync(filePath)) {
                    res.setHeader('Content-Type', 'text/html');
                    return res.end(fs.readFileSync(filePath, 'utf8'));
                } else {
                    return next();
                }
            } else if (pathname === '/404' || pathname === '/404/' || pathname === '/404.html') {
                const filePath = path.join(process.cwd(), '404.html');
                if (fs.existsSync(filePath)) {
                    res.writeHead(404, { 'Content-Type': 'text/html' });
                    return res.end(fs.readFileSync(filePath, 'utf8'));
                }
                return next();
            } else if (pathname.startsWith('/licenses/') && pathname.endsWith('.txt')) {
                const licensesRoot = path.resolve(process.cwd(), 'legal', 'licenses');
                const textPath = path.resolve(process.cwd(), 'legal', pathname.replace(/^\/+/, ''));
                if (isWithinDir(licensesRoot, textPath) && fs.existsSync(textPath) && fs.statSync(textPath).isFile()) {
                    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
                    return res.end(fs.readFileSync(textPath, 'utf8'));
                } else {
                    return next();
                }
            } else if (pathname === '/legal/legal.css') {
                const cssPath = path.join(process.cwd(), 'legal/legal.css');
                const scssPath = path.join(process.cwd(), 'legal/legal.scss');
                if (fs.existsSync(cssPath)) {
                    res.setHeader('Content-Type', 'text/css');
                    return res.end(fs.readFileSync(cssPath, 'utf8'));
                } else if (fs.existsSync(scssPath)) {
                    try {
                        const sass = require('sass');
                        const result = sass.compile(scssPath);
                        res.setHeader('Content-Type', 'text/css');
                        return res.end(result.css);
                    } catch (e) {
                        return next();
                    }
                } else {
                    return next();
                }
            } else if (pathname === '/legal/legal.js') {
                const jsPath = path.join(process.cwd(), 'legal/legal.js');
                if (fs.existsSync(jsPath)) {
                    res.setHeader('Content-Type', 'text/javascript');
                    return res.end(fs.readFileSync(jsPath, 'utf8'));
                } else {
                    return next();
                }
            } else if (isExactLangNoSlash) {
                res.writeHead(301, { Location: `${pathname}/${query}` });
                return res.end();
            } else if (isRoot) {
                const html = getCompiledIndexHtml('en');
                res.setHeader('Content-Type', 'text/html');
                return res.end(html);
            } else if (exactLangMatch) {
                const lang = exactLangMatch[1];
                const html = getCompiledIndexHtml(lang);
                res.setHeader('Content-Type', 'text/html');
                return res.end(html);
            }

            let decodedPathname = pathname;
            try {
                decodedPathname = decodeURIComponent(pathname);
            } catch (_) {
                res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
                return res.end('Bad Request');
            }

            if (decodedPathname.startsWith('/assets/')) {
                const ASSET_MIME_TYPES = {
                    '.avif': 'image/avif',
                    '.webp': 'image/webp',
                    '.png': 'image/png',
                    '.ico': 'image/x-icon',
                    '.svg': 'image/svg+xml'
                };
                const workspaceRoot = path.resolve(process.cwd());
                const localAssetsRoot = path.resolve(workspaceRoot, 'assets');
                const devCacheRoot = path.resolve(workspaceRoot, '.cache', 'assets-dev');
                const relAsset = decodedPathname.replace(/^\/+assets\/+/, '');
                const ext = path.extname(relAsset).toLowerCase();
                const contentType = ASSET_MIME_TYPES[ext] || 'application/octet-stream';

                // 1. Exact local file in assets/ (reject path traversal immediately)
                const exactLocalPath = path.resolve(localAssetsRoot, relAsset);
                if (!isWithinDir(localAssetsRoot, exactLocalPath)) {
                    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
                    return res.end('Bad Request');
                }
                if (fs.existsSync(exactLocalPath) && fs.statSync(exactLocalPath).isFile()) {
                    res.writeHead(200, {
                        'Content-Type': contentType,
                        'Cache-Control': 'no-cache'
                    });
                    return res.end(fs.readFileSync(exactLocalPath));
                }

                // 2. Preview brand-new local raw PNGs before running assets:sync
                if (ext === '.avif' || ext === '.webp') {
                    const rawPngCandidates = [];
                    if (relAsset.startsWith('avatars/emotes/')) {
                        const baseName = relAsset.slice('avatars/emotes/'.length).replace(/-(?:100|200)(?:-static)?\.(?:avif|webp)$/, '');
                        if (relAsset.includes('-static.')) {
                            rawPngCandidates.push(`avatars/emotes/static/${baseName}.png`);
                        }
                        rawPngCandidates.push(`avatars/emotes/${baseName}.png`);
                    } else {
                        const rawRel = relAsset.replace(/(?:-(?:100|200))?\.(?:avif|webp)$/, '.png');
                        rawPngCandidates.push(rawRel);
                    }
                    for (const candidateRel of rawPngCandidates) {
                        const rawCandidatePath = path.resolve(localAssetsRoot, candidateRel);
                        if (isWithinDir(localAssetsRoot, rawCandidatePath) && fs.existsSync(rawCandidatePath) && fs.statSync(rawCandidatePath).isFile()) {
                            res.writeHead(200, {
                                'Content-Type': 'image/png',
                                'Cache-Control': 'no-cache'
                            });
                            return res.end(fs.readFileSync(rawCandidatePath));
                        }
                    }
                }

                // 3. Cached optimized asset in .cache/assets-dev/ (honoring ?v=<hash> sidecar)
                const cachedPath = path.resolve(devCacheRoot, relAsset);
                const versionParam = query ? new URLSearchParams(query.slice(1)).get('v') : null;
                if (isWithinDir(devCacheRoot, cachedPath) && fs.existsSync(cachedPath) && fs.statSync(cachedPath).isFile()) {
                    const cachedVersion = fs.existsSync(`${cachedPath}.v`) ? fs.readFileSync(`${cachedPath}.v`, 'utf8').trim() : null;
                    if (!versionParam || cachedVersion === versionParam) {
                        res.writeHead(200, {
                            'Content-Type': contentType,
                            'Cache-Control': 'public, max-age=3600'
                        });
                        return res.end(fs.readFileSync(cachedPath));
                    }
                }

                // 4. Write-through proxy fallback to production CDN
                const upstreamOrigin = process.env.ASSETS_PROXY_ORIGIN || 'https://clashcalc.com';
                const upstreamUrl = `${upstreamOrigin}${pathname}${query}`;
                fetch(upstreamUrl)
                    .then(async (upstreamRes) => {
                        if (!upstreamRes.ok) {
                            res.writeHead(upstreamRes.status, { 'Content-Type': 'text/plain; charset=utf-8' });
                            return res.end('Asset not found');
                        }
                        const body = Buffer.from(await upstreamRes.arrayBuffer());
                        const upstreamType = upstreamRes.headers.get('content-type') || contentType;
                        if (isWithinDir(devCacheRoot, cachedPath)) {
                            try {
                                fs.mkdirSync(path.dirname(cachedPath), { recursive: true });
                                fs.writeFileSync(cachedPath, body);
                                if (versionParam) {
                                    fs.writeFileSync(`${cachedPath}.v`, versionParam, 'utf8');
                                }
                            } catch (_) {}
                        }
                        res.writeHead(200, {
                            'Content-Type': upstreamType,
                            'Cache-Control': 'public, max-age=3600'
                        });
                        return res.end(body);
                    })
                    .catch(() => {
                        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
                        return res.end('Upstream asset fetch failed');
                    });
                return;
            }

            // Check if the requested path corresponds to an existing static file on disk
            const workspaceRoot = path.resolve(process.cwd());
            const staticFilePath = path.resolve(workspaceRoot, decodedPathname.replace(/^\/+/, ''));
            if (isWithinDir(workspaceRoot, staticFilePath) && fs.existsSync(staticFilePath) && fs.statSync(staticFilePath).isFile()) {
                return next();
            }

            // All unrecognized routes serve 404.html with true HTTP 404 status
            const errorFilePath = path.join(process.cwd(), '404.html');
            if (fs.existsSync(errorFilePath)) {
                res.writeHead(404, { 'Content-Type': 'text/html' });
                return res.end(fs.readFileSync(errorFilePath, 'utf8'));
            }

            next();
        }
    ]
    };
}

if (require.main === module) {
    fs.watch(process.cwd(), watchCallback);
    const partialsDir = path.join(process.cwd(), 'partials');
    if (fs.existsSync(partialsDir)) {
        fs.watch(partialsDir, { recursive: true }, watchCallback);
    }

    const params = createDevServerParams();
    liveServer.start(params);
    console.log(`Serving on your local network IP as well (accessible from other devices on the network): http://${localIp}:${params.port}`);
}

module.exports = {
    createDevServerParams,
    watchCallback
};
