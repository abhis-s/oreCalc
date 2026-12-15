const assetManifest = require('./asset-manifest.json');

module.exports = {
    globDirectory: 'dist/',
    globPatterns: [
        // Core App Shell HTML routes
        '{index,ore-calculator/index,hero-journey/index,damage-calculator/index,account/index,app-management/index}.html',
        '{de,tr,zh}/{index,ore-calculator/index,hero-journey/index,damage-calculator/index,account/index,app-management/index}.html',
        // Core App Shell Stylesheets
        'css/{main,landing,hero-journey,damage-calculator,account,management}.min.css',
        // Core App Shell JavaScript, shared chunks, and code-split dynamic imports
        'js/{app,landingApp,heroJourneyApp,damageApp,accountApp}.js',
        'js/*.js',
        'js/workbox-window.js',
        'js/qr-code-styling.js',
        // Canonical dictionaries, progression data, and damage target matrices
        'js/i18n/*.json',
        'js/data/equipment/*.json',
        'js/data/equipmentRecommendations.json',
        'js/data/targets/*.json',
        'manifest.json',
        // Versioned external SVG sprite sheet precached once across all routes and locales
        'icons/sprite.*.svg'
    ],
    dontCacheBustURLsMatching: /(?:^|\/)icons\/sprite\.[0-9a-f]{8}\.svg$/,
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
