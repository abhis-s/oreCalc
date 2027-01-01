const assetManifest = require('./asset-manifest.json');

module.exports = {
    globDirectory: 'dist/',
    globPatterns: [
        // Core App Shell HTML routes
        '{index,ore-calculator/index,hero-journey/index,damage-calculator/index,account/index,app-management/index}.html',
        '{de,tr,zh}/{index,ore-calculator/index,hero-journey/index,damage-calculator/index,account/index,app-management/index}.html',
        // Core App Shell Stylesheets
        'css/{main,landing,hero-journey,damage-calculator,account,management}.min.css',
        // Core App Shell JavaScript, vendored libraries, and code-split chunks
        'js/*.js',
        'js/chunks/*.js',
        // Canonical dictionaries, progression data, and damage target matrices
        'js/i18n/*.json',
        'js/data/equipment/*.json',
        'js/data/equipmentRecommendations.json',
        'js/data/targets/*.json',
        'manifest.json',
        // Versioned external SVG sprite sheet precached once across all routes and locales
        'icons/sprite.*.svg'
    ],
    dontCacheBustURLsMatching: /(?:^|\/)(?:icons\/sprite\.[0-9a-f]{8}\.svg|js\/chunks\/.+-[A-Z0-9]{8}\.js)$/,
    // Rewrite HTML precache URLs to canonical trailing-slash paths so Cloudflare Workers
    // Static Assets (html_handling: "auto-trailing-slash") serves HTTP 200 directly without 307 redirects.
    manifestTransforms: [
        (manifestEntries) => ({
            manifest: manifestEntries.map(entry => {
                if (entry.url === 'index.html') {
                    return { ...entry, url: '/' };
                }
                if (entry.url.endsWith('/index.html')) {
                    return { ...entry, url: `/${entry.url.slice(0, -'index.html'.length)}` };
                }
                return entry;
            })
        })
    ],
    // Core visual game assets and root icons are injected from asset-manifest.json.
    // The service worker (service-worker-src.js) probes AVIF support at install time
    // and drops the unsupported format before caching anything.
    additionalManifestEntries: assetManifest.precache || [],
    globIgnores: [
        '**/404.html',
        '**/privacy/**',
        '**/terms/**',
        '**/licenses/**',
        '**/legal/**',
        '**/assets/buildings/**',
        '**/assets/skins/**',
        '**/assets/guardians/**',
        '**/assets/supercharge/**',
        '**/assets/*_og.*',
        '**/assets/screenshot_*.*'
    ],
    // injectManifest: workbox-cli injects self.__WB_MANIFEST into our custom SW template.
    // All routing + runtime caching logic lives in service-worker-src.js.
    swSrc: './service-worker-src.js',
    swDest: 'dist/service-worker.js',
};
