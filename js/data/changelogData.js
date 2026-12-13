// Auto-generated from CHANGELOG.md. Edit CHANGELOG.md directly.

export const changelogData = [
    {
        version: "v3.3.0",
        date: "2026-12-13",
        changes: [
            { type: "feature", text: "<strong>Blizzard Axe (Legendary) &amp; Modern Cost Schedule</strong>: Released the Barbarian King's Legendary Blizzard Axe equipment with structured min/max stat range displays and a contextual cost-schedule info popover for modern upgrade curves." },
            { type: "feature", text: "<strong>One-Time Craft Pass &amp; Custom Shop Offers</strong>: Added one-time income modeling for the December 2026 Craft Pass using the official Town Hall 8–19 Ore Chest reward table (excluded from long-term recurring rates, with interactive chest breakdown and Level 15 pre-leveling savings popovers) and custom Shop Offers with optional tier pricing." },
            { type: "feature", text: "<strong>Native iOS SSO &amp; Apple App Attest</strong>: Added Apple App Attest verification, native iOS authentication handoff with a dedicated SSO consent view, cross-platform UI settings sync merging, and a backend health probe." },
            { type: "feature", text: "<strong>Unified Markdown Changelog &amp; PWA Update Lifecycle</strong>: Unified <code>CHANGELOG.md</code> as the single release-notes source synced into build-time bundles, added a centralized PWA update lifecycle toast with hard cache-bypass reload, and redesigned the startup initialization failure screen with a slow-network watchdog." },
            { type: "chore", text: "<strong>GCS &amp; Cloud CDN Asset Offload</strong>: Offloaded static game images to a GCS Backend Bucket with Cloud CDN and hash-versioned precaching (<code>asset-manifest.json</code>), updating icons and keeping production <code>dist/</code> lean." },
            { type: "chore", text: "<strong>Income Timeframe Grids &amp; Channel Cleanup</strong>: Modularized declarative timeframe grids (<code>Per Event</code>, <code>Monthly Avg.</code>, dynamic Prospector <code>Daily</code>/<code>Daily Avg.</code>), retired the deprecated Craft Pass Trader channel, and removed Earthquake Boots from the Damage Calculator." },
            { type: "chore", text: "<strong>Platform Modernization &amp; Node 26 CI</strong>: Upgraded runtimes and Docker builds to Node 26 LTS, modernized CSS scrollbar/checkbox styling and ES2024 JavaScript patterns, and added GitHub Actions CI with Modern Web Guidance auditing." },
            { type: "fix", text: "<strong>Navigation, Pull-to-Refresh &amp; Accessibility</strong>: Restored header, drawer, and bottom-nav tab switching without modal history URL rollbacks, hardened pull-to-refresh gesture physics and offline reload handling, and resolved Lighthouse accessibility issues." },
            { type: "fix", text: "<strong>Damage Calculator &amp; Multi-Village State</strong>: Resolved Cluster Planner, ZapQuake solver, and building editor defects, and guarded uninitialized state containers when switching active players." }
        ]
    },
    {
        version: "v3.2.0",
        date: "2026-11-28",
        changes: [
            { type: "feature", text: "<strong>Town Hall 19 &amp; Hero's Journey Expansion</strong>: Added Town Hall 19 support across equipment caps, Hero's Journey milestone tracks, hero level caps, and town-hall-scaled Star Bonus ore rewards with an interactive breakdown popover." },
            { type: "feature", text: "<strong>Legendary Rarity, Craft Pass &amp; Custom Equipment</strong>: Added Legendary rarity support, Craft Pass and Craft Pass Trader income modeling, custom equipment items, post-max ore storage goals, and confirmed Frost Flake equipment statistics." },
            { type: "feature", text: "<strong>Animated Emote Avatars, Prestige &amp; Supporter Fulfillment</strong>: Added animated WebP emote avatars, prestige progression milestones, and automated Buy Me a Coffee supporter code redemption in Account Center." },
            { type: "feature", text: "<strong>Hybrid Offline Pre-Hydration &amp; Localized Formatting</strong>: Implemented static structural skeletons, hybrid PWA offline asset caching, locale-aware decimal and thousands delimiters, and modularized header partials across all portals." },
            { type: "chore", text: "<strong>Slice-Level Last-Write-Wins Cloud Sync</strong>: Upgraded cloud synchronization with deterministic per-slice LWW merge conflict resolution, focus sync lifecycle management, QR device pairing improvements, and 90-day sliding session lifetimes." },
            { type: "chore", text: "<strong>Frontend Cloud Build &amp; Pipeline Acceleration</strong>: Upgraded frontend Cloud Build compute (<code>E2_HIGHCPU_8</code>), scaled <code>UV_THREADPOOL_SIZE</code> and image optimizer concurrency to host CPUs, added a local SHA-256 image cache (<code>--no-cache</code> / <code>build:no-cache</code> opt-out, disabled in container builds), eliminated redundant screenshot/OG/APNG transcoding while keeping AVIF <code>effort: 6</code>, consolidated Dart Sass into a single multi-entry invocation, and updated <code>.dockerignore</code>." },
            { type: "chore", text: "<strong>Test Universalization &amp; Freeze Gate</strong>: Replaced synthetic DOM mock engines with universal domain and contract tests (<code>1,145</code> tests across <code>181</code> suites) backed by a mechanical freeze manifest." },
            { type: "fix", text: "<strong>Mobile, Touch &amp; Navigation Stability</strong>: Resolved iOS virtual keyboard popover displacement, touch ghost-click triggers, WebKit transition flicker, SPA route mount listener lifecycles, and offline locale recovery." },
            { type: "fix", text: "<strong>State Persistence &amp; Sync Integrity</strong>: Hardened transactional <code>handleStateUpdate()</code> mutations, prevented optimistic avatar swaps on failure, and fixed startup timestamp corruption across devices." },
            { type: "security", text: "<strong>Authentication, Webhook &amp; Edge Hardening</strong>: Enforced strict JWT secrets and algorithm pinning, fail-closed Turnstile verification, Buy Me a Coffee webhook validation, revoked-session checks on cloud sync routes, DOM XSS escaping, and shared Cloudflare origin secret (<code>x-origin-secret</code>) proxy IP verification." }
        ]
    },
    {
        version: "v3.1.0",
        date: "2026-11-05",
        changes: [
            { type: "feature", text: "<strong>Dedicated Account Management Center</strong>: Introduced a standalone Account Center (<code>/account/</code>) featuring hero avatar customization, dual-mode credential management (passwords and biometric WebAuthn passkeys), active session tracking with remote device revocation, full profile data export, and self-service account deletion." },
            { type: "feature", text: "<strong>App Management &amp; Device Diagnostics</strong>: Added a dedicated diagnostics portal (<code>/app-management/</code>) providing live network telemetry, PWA installation status and platform guidance, service worker cache control, storage partition inspection, and client-side update controls." },
            { type: "feature", text: "<strong>Persistent App Shell &amp; Brand Switcher</strong>: Built a persistent client-side application shell across all tools (Hub, Ore Calculator, Hero's Journey, Damage Calculator, Account, App Management) with seamless view transitions, stationary header and drawer chrome, an accessible brand tool switcher dropdown, and responsive brand pill compaction." },
            { type: "feature", text: "<strong>Cloudflare Pages Staging Deployment</strong>: Configured direct automated staging deployments to <code>beta.clashcalc.com</code> via Cloudflare Wrangler with zero-downtime edge caching." },
            { type: "chore", text: "<strong>Default Branch Migration</strong>: Transitioned repository default branch to <code>main</code>, establishing <code>orecalc-legacy</code> for legacy OreCalc maintenance." },
            { type: "chore", text: "<strong>Google Cloud CI/CD Optimization</strong>: Configured path-isolated Cloud Build triggers (<code>server/**</code> for API vs frontend ignore rules), upgraded build compute to <code>E2_STANDARD_2</code> (2 vCPUs, 8 GB RAM) within Google Cloud's free tier, and modernized pipeline definitions to Google Artifact Registry." },
            { type: "chore", text: "<strong>UI State Standardization</strong>: Standardized <code>.is-active</code> state classes across component switches and navigation elements, retired legacy settings tab in favor of reactive troubleshooting, and unified Town Hall badges." },
            { type: "chore", text: "<strong>Package Manager Pinning</strong>: Pinned <code>pnpm@11.3.0</code> across workspace packages and container Dockerfiles to ensure deterministic reproducibility." },
            { type: "chore", text: "<strong>Crowdin Localization</strong>: Upgraded <code>@crowdin/cli</code> to <code>v5.6.0</code> and aligned multi-branch translation synchronization across English, German, Turkish, and Chinese." },
            { type: "fix", text: "<strong>Mobile Brand Compaction</strong>: Eliminated viewport boundary oscillation with a hysteresis buffer and preserved header element dimensions on small screens down to 350px." },
            { type: "fix", text: "<strong>Service Worker Lifecycle</strong>: Enforced root-absolute favicon and asset paths to prevent subroute 404 errors during progressive web app updates." },
            { type: "fix", text: "<strong>Test Suite Contracts</strong>: Pruned brittle regex tests, replaced synthetic DOM mocks with strict business logic and accessibility contract assertions, expanding test suite to 1,640 passing unit tests." }
        ]
    },
    {
        version: "v3.0.0",
        date: "2026-10-05",
        changes: [
            { type: "feature", text: "<strong>ClashCalc Rebranding &amp; Domain Transition</strong>: Established <code>clashcalc.com</code> as the canonical domain with dual-brand backward compatibility and automated state migration from <code>orecalc.tech</code>." },
            { type: "feature", text: "<strong>Multi-Tool Landing Portal</strong>: Added central landing portal (<code>/</code>) featuring active village overview, multi-account village switcher, and live progress indicators across all tools." },
            { type: "feature", text: "<strong>ZapQuake &amp; Hero Equipment Damage Calculator</strong>: Added tactical damage calculator (<code>/damage-calculator/</code>) with combinatorial and tactical building destruction solver, Pareto-optimal superset pruning, building HP and supercharge modeling, and the multi-defense Cluster Planner." },
            { type: "feature", text: "<strong>Hero's Journey Progression Tracker</strong>: Added standalone Hero's Journey tracker (<code>/hero-journey/</code>) with interactive milestone track, quest chest ore yield models, and deterministic equipment unlock level resolution." },
            { type: "feature", text: "<strong>Passkeys &amp; WebAuthn</strong>: Integrated passwordless authentication using FIDO2/WebAuthn passkeys alongside existing Firestore cloud synchronization and Cloudflare Turnstile bot protection." },
            { type: "feature", text: "<strong>Multi-Tenant Partitioned Persistence</strong>: Re-architected client storage into tag-partitioned storage keys for instantaneous zero-clone village switching." },
            { type: "feature", text: "<strong>Expanded Localization</strong>: Added Turkish (<code>tr</code>) and Simplified Chinese (<code>zh</code>) localization alongside English and German." },
            { type: "chore", text: "<strong>Backend Distributed Challenges &amp; Verification Suite</strong>: Added Firestore-backed WebAuthn challenge persistence with TTL expiry, 90-day inactivity pruning, dynamic CORS origin negotiation, and expanded automated test coverage to 1,312 passing tests." },
            { type: "fix", text: "<strong>Dual-Namespace Storage &amp; Responsive Mobile Layout</strong>: Prevented state collisions between <code>clashCalc_*</code> and <code>oreCalc_*</code> partitions with cross-tab event broadcasting, and enhanced header account popovers, modal backdrops, and toolbar controls down to 360px." }
        ]
    },
    {
        version: "v2.2.0",
        date: "2026-08-22",
        changes: [
            { type: "feature", text: "<strong>4-Tier Unidirectional Architecture &amp; Pure Domain Engine</strong>: Restructured the client into a strict 4-tier dependency architecture (<code>Data</code> -&gt; <code>Domain</code> -&gt; <code>Core</code> -&gt; <code>UI</code>), refactoring domain calculators into pure functions with zero side effects." },
            { type: "feature", text: "<strong>Display vs Input Controller Modularization</strong>: Decoupled UI components into pure DOM renderers (<code>*Display.js</code>) and interactive transactional controllers (<code>*Inputs.js</code>) with atomic <code>handleStateUpdate()</code> state mutations." },
            { type: "feature", text: "<strong>Profile Onboarding, Multi-Currency Pricing &amp; Legal Routes</strong>: Introduced an interactive setup wizard with Guest Mode, real-time multi-currency pricing across 11 currencies, and standalone pre-rendered <code>/privacy</code>, <code>/terms</code>, and <code>/licenses</code> routes." },
            { type: "feature", text: "<strong>New Epic Equipment &amp; Reliability Telemetry</strong>: Added Dragon Duke's epic equipment <em>Revenge Deck</em>, browser compatibility/storage notices, error alert throttling, Supercell outage recovery alerts, and compliance audit tombstones." },
            { type: "chore", text: "<strong>Static AST Verification &amp; Type Safety</strong>: Integrated ESLint-powered inline <code>&lt;script&gt;</code> AST validation, 100% JSDoc compile-time type checking (<code>tsc --noEmit</code>), and expanded automated testing to 563+ tests across 135 suites." },
            { type: "fix", text: "<strong>Equipment Progress, Planner &amp; Layout Repack</strong>: Fixed overall equipment progress percentage to use balanced arithmetic mean across ore tiers, resolved prediction timeline exhaustion crashes with memoized scheduling, and fixed compact card drag-and-drop reordering." }
        ]
    },
    {
        version: "v2.1.0",
        date: "2026-08-10",
        changes: [
            { type: "feature", text: "<strong>Hero Journey Track &amp; Equipment Details Modal</strong>: Introduced the Hero Journey progression track with automatic calculation engine deductions and an equipment details modal with stat scaling and recommendation badges." },
            { type: "feature", text: "<strong>Language Routing, Split Cloud Sync &amp; Security</strong>: Added localized URL routing (<code>/de/</code>, <code>/zh/</code>, <code>/tr/</code>), per-profile split cloud synchronization with sync version auto-updates, CSP/anti-clickjacking headers, key-based data lookups, and updated trader/event tables." },
            { type: "feature", text: "<strong>Stored Ores Badges &amp; UI Physics</strong>: Added pending ore popover badges, numeric Gem Trader pack inputs, swipe gesture physics, and Sass variable tokens." },
            { type: "fix", text: "<strong>Mobile Popovers &amp; Asset Optimization</strong>: Unified popover touch handling with boundary clamping, added conditional tab rendering, normalized asset canvases to 1:1 square aspect ratios, and added WebKit dynamic import recovery." }
        ]
    },
    {
        version: "v2.0.0",
        date: "2026-07-02",
        changes: [
            { type: "feature", text: "<strong>Core Architecture Overhaul</strong>: Modularized <code>index.html</code> into 27 partial templates, introduced an SVG sprite system, decoupled <code>localStorage</code> partitions with automatic state migration (<code>stateCleanup.js</code>), and split UI components into pure <code>*Display.js</code> and <code>*Inputs.js</code> modules." },
            { type: "feature", text: "<strong>Custom Chip System &amp; Priority Planner</strong>: Added custom planner chips (11 types with scheduling and assisted conversion), upgrade resource/bottleneck tooltips, and Town Hall-specific max level suggestions." },
            { type: "feature", text: "<strong>Supercell Events, Navigation &amp; Personalization</strong>: Added dynamic Supercell Event scheduling with CWL background fetching, customizable Cozy/Compact card layouts, drag-and-drop card reordering, and an accent color picker." },
            { type: "feature", text: "<strong>Security, GDPR &amp; Help Centers</strong>: Implemented player tag protection, API token verification, backend rate-limiting, GDPR data erasure, running costs transparency, open-source licenses, onboarding tour, and bug reporting." },
            { type: "chore", text: "<strong>Build &amp; Deployment Pipeline</strong>: Migrated to a <code>pnpm</code> workspace with Docker and Google Cloud Build integration, enabled PWA service worker update prompts, and pruned 19 obsolete files." },
            { type: "fix", text: "<strong>Calculations, Accessibility &amp; SEO</strong>: Batched state updates to eliminate calculation lag, fixed timezone offsets on Star Bonus events, resolved Prospector rounding drift, cleaned up Lighthouse accessibility warnings, and unified canonical URLs." }
        ]
    },
    {
        version: "v1.3.0",
        date: "2025-08-08",
        changes: [
            { type: "feature", text: "<strong>Cloud Save and Sync</strong>: Added user-controlled cloud data persistence using Firestore, allowing users to sync state across devices." },
            { type: "feature", text: "<strong>Grand Warden Epic Equipment</strong>: Added support for the new Grand Warden Epic Equipment." },
            { type: "fix", text: "<strong>UI Tweaks</strong>: Conditionally hide the player tag input <code>suggestions-separator</code> when only one player profile is saved." }
        ]
    },
    {
        version: "v1.2.0",
        date: "2025-08-02",
        changes: [
            { type: "fix", text: "<strong>Fetching &amp; Data Safety</strong>: Resolved data corruption issue following tag fetches, and unified player state deep cloning." }
        ]
    },
    {
        version: "v1.1.0",
        date: "2025-08-01",
        changes: [
            { type: "feature", text: "<strong>Free Supercell Medals</strong>: Track free weekly event medals claimed from the Supercell Store." },
            { type: "chore", text: "<strong>PWA Service Worker</strong>: Optimized service worker caching to prevent storage bloat and ensure immediate activation." },
            { type: "chore", text: "<strong>Storage Optimization</strong>: Streamlined JSON structures saved inside client localStorage." }
        ]
    },
    {
        version: "v1.0.0",
        date: "2025-07-30",
        changes: [
            { type: "feature", text: "<strong>PWA Stale-While-Revalidate</strong>: Configured service worker to use standard stale-while-revalidate caching and support force update reload loops." },
            { type: "feature", text: "<strong>Gem Trader Glowy Ores</strong>: Integrated the 10 free weekly Glowy Ores from the Gem Trader in calculations." },
            { type: "chore", text: "<strong>Cloud Build Injection</strong>: Injected client environment API endpoints dynamically during compile-time." },
            { type: "fix", text: "<strong>Calculations &amp; Equipment Tuning</strong>: Corrected the base values for <code>equipmentCost</code> in the main database, and removed redundant shop offer calls." },
            { type: "fix", text: "<strong>Data Isolation</strong>: Resolved tag data leakage when switching between multiple active accounts." }
        ]
    },
    {
        version: "v0.2.0",
        date: "2025-07-26",
        changes: [
            { type: "chore", text: "<strong>Core Project Setup</strong>: Configured workspace files and CI/CD pipelines." }
        ]
    },
    {
        version: "v0.1.0",
        date: "2025-07-25",
        changes: [
            { type: "chore", text: "<strong>Initial Commit</strong>: Structured initial repository setup." }
        ]
    }
];
