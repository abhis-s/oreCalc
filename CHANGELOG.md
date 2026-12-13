# Changelog

All notable changes to this project are documented below.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [3.3.0] - 2026-12-13

### Added

- **Blizzard Axe (Legendary) & Modern Cost Schedule**: Released the Barbarian King's Legendary Blizzard Axe equipment with structured min/max stat range displays and a contextual cost-schedule info popover for modern upgrade curves.
- **One-Time Craft Pass & Custom Shop Offers**: Added one-time income modeling for the December 2026 Craft Pass using the official Town Hall 8–19 Ore Chest reward table (excluded from long-term recurring rates, with interactive chest breakdown and Level 15 pre-leveling savings popovers) and custom Shop Offers with optional tier pricing.
- **Native iOS SSO & Apple App Attest**: Added Apple App Attest verification, native iOS authentication handoff with a dedicated SSO consent view, cross-platform UI settings sync merging, and a backend health probe.
- **Unified Markdown Changelog & PWA Update Lifecycle**: Unified `CHANGELOG.md` as the single release-notes source synced into build-time bundles, added a centralized PWA update lifecycle toast with hard cache-bypass reload, and redesigned the startup initialization failure screen with a slow-network watchdog.

### Changed

- **GCS & Cloud CDN Asset Offload**: Offloaded static game images to a GCS Backend Bucket with Cloud CDN and hash-versioned precaching (`asset-manifest.json`), updating icons and keeping production `dist/` lean.
- **Income Timeframe Grids & Channel Cleanup**: Modularized declarative timeframe grids (`Per Event`, `Monthly Avg.`, dynamic Prospector `Daily`/`Daily Avg.`), retired the deprecated Craft Pass Trader channel, and removed Earthquake Boots from the Damage Calculator.
- **Platform Modernization & Node 26 CI**: Upgraded runtimes and Docker builds to Node 26 LTS, modernized CSS scrollbar/checkbox styling and ES2024 JavaScript patterns, and added GitHub Actions CI with Modern Web Guidance auditing.

### Fixed

- **Navigation, Pull-to-Refresh & Accessibility**: Restored header, drawer, and bottom-nav tab switching without modal history URL rollbacks, hardened pull-to-refresh gesture physics and offline reload handling, and resolved Lighthouse accessibility issues.
- **Damage Calculator & Multi-Village State**: Resolved Cluster Planner, ZapQuake solver, and building editor defects, and guarded uninitialized state containers when switching active players.

---

## [3.2.0] - 2026-11-28

### Added

- **Town Hall 19 & Hero's Journey Expansion**: Added Town Hall 19 support across equipment caps, Hero's Journey milestone tracks, hero level caps, and town-hall-scaled Star Bonus ore rewards with an interactive breakdown popover.
- **Legendary Rarity, Craft Pass & Custom Equipment**: Added Legendary rarity support, Craft Pass and Craft Pass Trader income modeling, custom equipment items, post-max ore storage goals, and confirmed Frost Flake equipment statistics.
- **Animated Emote Avatars, Prestige & Supporter Fulfillment**: Added animated WebP emote avatars, prestige progression milestones, and automated Buy Me a Coffee supporter code redemption in Account Center.
- **Hybrid Offline Pre-Hydration & Localized Formatting**: Implemented static structural skeletons, hybrid PWA offline asset caching, locale-aware decimal and thousands delimiters, and modularized header partials across all portals.

### Changed

- **Slice-Level Last-Write-Wins Cloud Sync**: Upgraded cloud synchronization with deterministic per-slice LWW merge conflict resolution, focus sync lifecycle management, QR device pairing improvements, and 90-day sliding session lifetimes.
- **Frontend Cloud Build & Pipeline Acceleration**: Upgraded frontend Cloud Build compute (`E2_HIGHCPU_8`), scaled `UV_THREADPOOL_SIZE` and image optimizer concurrency to host CPUs, added a local SHA-256 image cache (`--no-cache` / `build:no-cache` opt-out, disabled in container builds), eliminated redundant screenshot/OG/APNG transcoding while keeping AVIF `effort: 6`, consolidated Dart Sass into a single multi-entry invocation, and updated `.dockerignore`.
- **Test Universalization & Freeze Gate**: Replaced synthetic DOM mock engines with universal domain and contract tests (`1,145` tests across `181` suites) backed by a mechanical freeze manifest.

### Fixed

- **Mobile, Touch & Navigation Stability**: Resolved iOS virtual keyboard popover displacement, touch ghost-click triggers, WebKit transition flicker, SPA route mount listener lifecycles, and offline locale recovery.
- **State Persistence & Sync Integrity**: Hardened transactional `handleStateUpdate()` mutations, prevented optimistic avatar swaps on failure, and fixed startup timestamp corruption across devices.

### Security

- **Authentication, Webhook & Edge Hardening**: Enforced strict JWT secrets and algorithm pinning, fail-closed Turnstile verification, Buy Me a Coffee webhook validation, revoked-session checks on cloud sync routes, DOM XSS escaping, and shared Cloudflare origin secret (`x-origin-secret`) proxy IP verification.

---

## [3.1.0] - 2026-11-05

### Added

- **Dedicated Account Management Center**: Introduced a standalone Account Center (`/account/`) featuring hero avatar customization, dual-mode credential management (passwords and biometric WebAuthn passkeys), active session tracking with remote device revocation, full profile data export, and self-service account deletion.
- **App Management & Device Diagnostics**: Added a dedicated diagnostics portal (`/app-management/`) providing live network telemetry, PWA installation status and platform guidance, service worker cache control, storage partition inspection, and client-side update controls.
- **Persistent App Shell & Brand Switcher**: Built a persistent client-side application shell across all tools (Hub, Ore Calculator, Hero's Journey, Damage Calculator, Account, App Management) with seamless view transitions, stationary header and drawer chrome, an accessible brand tool switcher dropdown, and responsive brand pill compaction.
- **Cloudflare Pages Staging Deployment**: Configured direct automated staging deployments to `beta.clashcalc.com` via Cloudflare Wrangler with zero-downtime edge caching.

### Changed

- **Default Branch Migration**: Transitioned repository default branch to `main`, establishing `orecalc-legacy` for legacy OreCalc maintenance.
- **Google Cloud CI/CD Optimization**: Configured path-isolated Cloud Build triggers (`server/**` for API vs frontend ignore rules), upgraded build compute to `E2_STANDARD_2` (2 vCPUs, 8 GB RAM) within Google Cloud's free tier, and modernized pipeline definitions to Google Artifact Registry.
- **UI State Standardization**: Standardized `.is-active` state classes across component switches and navigation elements, retired legacy settings tab in favor of reactive troubleshooting, and unified Town Hall badges.
- **Package Manager Pinning**: Pinned `pnpm@11.3.0` across workspace packages and container Dockerfiles to ensure deterministic reproducibility.
- **Crowdin Localization**: Upgraded `@crowdin/cli` to `v5.6.0` and aligned multi-branch translation synchronization across English, German, Turkish, and Chinese.

### Fixed

- **Mobile Brand Compaction**: Eliminated viewport boundary oscillation with a hysteresis buffer and preserved header element dimensions on small screens down to 350px.
- **Service Worker Lifecycle**: Enforced root-absolute favicon and asset paths to prevent subroute 404 errors during progressive web app updates.
- **Test Suite Contracts**: Pruned brittle regex tests, replaced synthetic DOM mocks with strict business logic and accessibility contract assertions, expanding test suite to 1,640 passing unit tests.

---

## [3.0.0] - 2026-10-05

### Added

- **ClashCalc Rebranding & Domain Transition**: Established `clashcalc.com` as the canonical domain with dual-brand backward compatibility and automated state migration from `orecalc.tech`.
- **Multi-Tool Landing Portal**: Added central landing portal (`/`) featuring active village overview, multi-account village switcher, and live progress indicators across all tools.
- **ZapQuake & Hero Equipment Damage Calculator**: Added tactical damage calculator (`/damage-calculator/`) with combinatorial and tactical building destruction solver, Pareto-optimal superset pruning, building HP and supercharge modeling, and the multi-defense Cluster Planner.
- **Hero's Journey Progression Tracker**: Added standalone Hero's Journey tracker (`/hero-journey/`) with interactive milestone track, quest chest ore yield models, and deterministic equipment unlock level resolution.
- **Passkeys & WebAuthn**: Integrated passwordless authentication using FIDO2/WebAuthn passkeys alongside existing Firestore cloud synchronization and Cloudflare Turnstile bot protection.
- **Multi-Tenant Partitioned Persistence**: Re-architected client storage into tag-partitioned storage keys for instantaneous zero-clone village switching.
- **Expanded Localization**: Added Turkish (`tr`) and Simplified Chinese (`zh`) localization alongside English and German.

### Changed

- **Backend Distributed Challenges & Verification Suite**: Added Firestore-backed WebAuthn challenge persistence with TTL expiry, 90-day inactivity pruning, dynamic CORS origin negotiation, and expanded automated test coverage to 1,312 passing tests.

### Fixed

- **Dual-Namespace Storage & Responsive Mobile Layout**: Prevented state collisions between `clashCalc_*` and `oreCalc_*` partitions with cross-tab event broadcasting, and enhanced header account popovers, modal backdrops, and toolbar controls down to 360px.

---

## [2.2.0] - 2026-08-22

### Added

- **4-Tier Unidirectional Architecture & Pure Domain Engine**: Restructured the client into a strict 4-tier dependency architecture (`Data` -> `Domain` -> `Core` -> `UI`), refactoring domain calculators into pure functions with zero side effects.
- **Display vs Input Controller Modularization**: Decoupled UI components into pure DOM renderers (`*Display.js`) and interactive transactional controllers (`*Inputs.js`) with atomic `handleStateUpdate()` state mutations.
- **Profile Onboarding, Multi-Currency Pricing & Legal Routes**: Introduced an interactive setup wizard with Guest Mode, real-time multi-currency pricing across 11 currencies, and standalone pre-rendered `/privacy`, `/terms`, and `/licenses` routes.
- **New Epic Equipment & Reliability Telemetry**: Added Dragon Duke's epic equipment *Revenge Deck*, browser compatibility/storage notices, error alert throttling, Supercell outage recovery alerts, and compliance audit tombstones.

### Changed

- **Static AST Verification & Type Safety**: Integrated ESLint-powered inline `<script>` AST validation, 100% JSDoc compile-time type checking (`tsc --noEmit`), and expanded automated testing to 563+ tests across 135 suites.

### Fixed

- **Equipment Progress, Planner & Layout Repack**: Fixed overall equipment progress percentage to use balanced arithmetic mean across ore tiers, resolved prediction timeline exhaustion crashes with memoized scheduling, and fixed compact card drag-and-drop reordering.

---

## [2.1.0] - 2026-08-10

### Added

- **Hero Journey Track & Equipment Details Modal**: Introduced the Hero Journey progression track with automatic calculation engine deductions and an equipment details modal with stat scaling and recommendation badges.
- **Language Routing, Split Cloud Sync & Security**: Added localized URL routing (`/de/`, `/zh/`, `/tr/`), per-profile split cloud synchronization with sync version auto-updates, CSP/anti-clickjacking headers, key-based data lookups, and updated trader/event tables.
- **Stored Ores Badges & UI Physics**: Added pending ore popover badges, numeric Gem Trader pack inputs, swipe gesture physics, and Sass variable tokens.

### Fixed

- **Mobile Popovers & Asset Optimization**: Unified popover touch handling with boundary clamping, added conditional tab rendering, normalized asset canvases to 1:1 square aspect ratios, and added WebKit dynamic import recovery.

---

## [2.0.0] - 2026-07-02

### Added

- **Core Architecture Overhaul**: Modularized `index.html` into 27 partial templates, introduced an SVG sprite system, decoupled `localStorage` partitions with automatic state migration (`stateCleanup.js`), and split UI components into pure `*Display.js` and `*Inputs.js` modules.
- **Custom Chip System & Priority Planner**: Added custom planner chips (11 types with scheduling and assisted conversion), upgrade resource/bottleneck tooltips, and Town Hall-specific max level suggestions.
- **Supercell Events, Navigation & Personalization**: Added dynamic Supercell Event scheduling with CWL background fetching, customizable Cozy/Compact card layouts, drag-and-drop card reordering, and an accent color picker.
- **Security, GDPR & Help Centers**: Implemented player tag protection, API token verification, backend rate-limiting, GDPR data erasure, running costs transparency, open-source licenses, onboarding tour, and bug reporting.

### Changed

- **Build & Deployment Pipeline**: Migrated to a `pnpm` workspace with Docker and Google Cloud Build integration, enabled PWA service worker update prompts, and pruned 19 obsolete files.

### Fixed

- **Calculations, Accessibility & SEO**: Batched state updates to eliminate calculation lag, fixed timezone offsets on Star Bonus events, resolved Prospector rounding drift, cleaned up Lighthouse accessibility warnings, and unified canonical URLs.

---

## [1.3.0] - 2025-08-08

### Added

- **Cloud Save and Sync**: Added user-controlled cloud data persistence using Firestore, allowing users to sync state across devices.
- **Grand Warden Epic Equipment**: Added support for the new Grand Warden Epic Equipment.

### Fixed

- **UI Tweaks**: Conditionally hide the player tag input `suggestions-separator` when only one player profile is saved.

---

## [1.2.0] - 2025-08-02

### Fixed

- **Fetching & Data Safety**: Resolved data corruption issue following tag fetches, and unified player state deep cloning.

---

## [1.1.0] - 2025-08-01

### Added

- **Free Supercell Medals**: Track free weekly event medals claimed from the Supercell Store.

### Changed

- **PWA Service Worker**: Optimized service worker caching to prevent storage bloat and ensure immediate activation.
- **Storage Optimization**: Streamlined JSON structures saved inside client localStorage.

---

## [1.0.0] - 2025-07-30

### Added

- **PWA Stale-While-Revalidate**: Configured service worker to use standard stale-while-revalidate caching and support force update reload loops.
- **Gem Trader Glowy Ores**: Integrated the 10 free weekly Glowy Ores from the Gem Trader in calculations.

### Changed

- **Cloud Build Injection**: Injected client environment API endpoints dynamically during compile-time.

### Fixed

- **Calculations & Equipment Tuning**: Corrected the base values for `equipmentCost` in the main database, and removed redundant shop offer calls.
- **Data Isolation**: Resolved tag data leakage when switching between multiple active accounts.

---

## [0.2.0] - 2025-07-26

### Changed

- **Core Project Setup**: Configured workspace files and CI/CD pipelines.

---

## [0.1.0] - 2025-07-25

### Changed

- **Initial Commit**: Structured initial repository setup.
