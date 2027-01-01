# ClashCalc — Clash of Clans Tactical & Progression Suite

[**Live Application: https://clashcalc.com**](https://clashcalc.com)

![ClashCalc Suite Overview](https://clashcalc.com/assets/screenshot_desktop.png)

A high-performance, privacy-first web application suite engineered for Clash of Clans planning, upgrade forecasting, and tactical attack calculation. Completely ad-free, open-source, and fully functional offline as a Progressive Web App (PWA).

---

## Capabilities

| Tool | Focus & Mechanics | Key Capabilities |
| :--- | :--- | :--- |
| **Landing Portal** | Multi-village hub & suite launchpad | Instant village switching, live progress metrics, Town Hall level and league tracking, and direct navigation across tools. |
| **Ore Calculator** | Upgrade scheduling & inventory modeling | Exact ore requirements (Shiny, Glowy, Starry) across hero equipment, stored blacksmith inventory deductions, customizable target level caps, and time-to-max forecasts. |
| **Income Engine** | Recurring & event resource modeling | 11 modeled income channels (Star Bonus multiplier events, Clan Wars, CWL, Raid Medals, Gem Trader, Event Pass, Event Trader, one-time Craft Pass with schedule-aware forecast adjustments, custom Shop Offers, Supercell Tournaments, Prospector conversion optimizer). |
| **Calendar Planner** | Visual timeline & upgrade ordering | Draggable income chips across daily, weekly, monthly, and bimonthly schedules, one-click auto-placement across month or year, and a priority upgrade queue with bottleneck interleaving. |
| **Damage Calculator** | ZapQuake & hero ability destruction solver | Minimal spell and active ability combinations required to destroy target structures, Pareto-optimal superset pruning, damage profiles for active abilities, building HP & supercharge tier modeling. |
| **Cluster Planner** | Multi-target area tactical planning | Select up to 5 target defenses (typically 2 to 5) to calculate combined burst damage solutions and spell thresholds across defense clusters. |
| **Hero's Journey** | Milestone progression & reward resolver | Milestone track visualization, quest chest yield models across Town Hall levels, and deterministic equipment unlock and Starry Ore fallback resolution. |
| **Account Center** | Credential management & security | Profile avatar customization, dual-mode authentication (passwords & biometric WebAuthn passkeys), active session tracking with remote revocation, and self-service account deletion. |
| **App Management** | Device diagnostics & PWA controls | Real-time network telemetry, offline service worker cache inspector, local storage partition inspector, and PWA installation management. |

---

## Visual Showcase

<details>
<summary><strong>Expand Interface Gallery (Tool Previews & Mobile Layout)</strong></summary>
<br>

| Multi-Village Portal (Desktop) | Mobile Responsive Layout |
| :---: | :---: |
| ![ClashCalc Desktop Hub](https://clashcalc.com/assets/screenshot_desktop.png) | ![ClashCalc Mobile Overview](https://clashcalc.com/assets/screenshot_mobile.png) |

| Ore Calculator & Upgrade Forecasting |
| :---: |
| ![Ore Calculator Interface](https://clashcalc.com/assets/screenshot_ore_calc.png) |

| Hero's Journey Milestone Tracker | Damage Calculator & Cluster Planner |
| :---: | :---: |
| ![Hero's Journey Interface](https://clashcalc.com/assets/screenshot_hero_journey.png) | ![Damage Calculator Interface](https://clashcalc.com/assets/screenshot_damage_calc.png) |

</details>

---

## Interface, Customization & Privacy

- **Themes & Accent Colors**: Full Dark theme and Light theme support, paired with 5 cohesive accent color palettes (Blue, Gold, Purple, Green, Red) and an optional session Randomizer.
- **Card Layout Modes**: Switch between Cozy and Compact display density depending on your device and preference.
- **Multi-Currency Pricing**: Real-time cost calculations across 11 currencies (EUR, USD, GBP, AUD, CAD, CHF, CNY, INR, JPY, NZD, TRY) with custom regional price overrides.
- **Multilingual Localization**: Native support for English, Deutsch, Türkçe, and Chinese (Simplified), with automatic browser locale detection.
- **Privacy & Security**: Zero tracking cookies, 100% self-hosted zero-CDN UI assets, privacy-preserving cookie-free Cloudflare analytics & Turnstile bot defense, client-side DOM sanitization, Passkeys / WebAuthn passwordless authentication, Google Cloud Firestore cloud synchronization, QR code device linking, and self-service cloud data erasure and account deletion.

---

## Local Development

### Prerequisites

- [Node.js](https://nodejs.org/) (v26+ LTS recommended)
- [pnpm](https://pnpm.io/) (v11+ required)
- [Git](https://git-scm.com/)

### Setup Instructions

1. **Clone the repository:**

   ```bash
   git clone https://github.com/abhis-s/oreCalc.git
   cd oreCalc
   ```

2. **Install workspace dependencies:**

   ClashCalc uses a `pnpm` monorepo workspace (`pnpm-workspace.yaml`). A single command installs all frontend and backend dependencies:

   ```bash
   pnpm install
   ```

3. **Configure environment variables:**

   Copy the template environment files:

   ```bash
   cp .env.example .env
   cp server/.env.example server/.env
   ```

   Key configuration settings in `server/.env`:
   - `CLASH_OF_CLANS_API_TOKEN`: Your API token from the [Clash of Clans Developer Portal](https://developer.clashofclans.com/).
   - `COC_API_BASE_URL`: *(Optional)* API base URL override. Defaults to the [RoyaleAPI proxy](https://cocproxy.royaleapi.dev), which removes the need for a static IP address.
   - `FIRESTORE_SA_KEY`: *(Optional)* Google Cloud Firestore service account JSON string for cross-device cloud sync (omitted when Application Default Credentials are configured).
   - `JWT_SECRET`, `RP_ID`, `RP_ORIGIN`: Authentication session signing key and WebAuthn Relying Party settings (see `server/.env.example` for Turnstile, Cloudflare origin trust, and webhook variables).

4. **Start the development servers:**

   - **Frontend & Watchers** (runs live dev server, SCSS compilation, and JS syntax watcher on `http://localhost:8080`):

     ```bash
     pnpm dev
     ```

     On headless Linux, SSH, or WSL environments without a GUI browser, pass `--no-browser`:

     ```bash
     pnpm dev -- --no-browser
     ```

   - **Backend API Server** (runs Express proxy on `http://localhost:3000`):

     ```bash
     pnpm --filter clashcalc-server start
     ```

5. **Execute verification test suites:**

   ```bash
   pnpm test
   ```

6. **Build for production:**

   ```bash
   pnpm run build
   ```

   To sync newly added or updated static assets to Cloudflare R2, run `pnpm run assets:sync`; to pre-populate the local dev cache for offline work, run `pnpm run assets:pull`.

---

## Deployment

### Continuous Deployment (Cloudflare Workers & Google Cloud Run)

ClashCalc's frontend and static media run on **Cloudflare Workers + Static Assets** and **Cloudflare R2**, while the Express API backend runs on Google Cloud Run:

- **Frontend Worker (`clashcalc-prod` / `clashcalc-beta`)**: Deployed via GitHub Actions (`.github/workflows/deploy-frontend.yml`) using `pnpm exec wrangler deploy` (`wrangler.jsonc`). Pulls optimized assets from R2 (`pnpm run assets:stage`, cached by `asset-manifest.json` hash) into `dist/assets/` at deploy time so `pnpm run build` keeps `dist/` asset-free by default.
- **Static Assets (`/assets/*`)**: Canonical source masters and pre-generated variants live in Cloudflare R2 (`clashcalc-assets`), indexed and integrity-checked via `asset-manifest.json` with automatic `?v=<hash>` versioning.
- **Backend Service (`clashcalc-api`)**: Triggered strictly on changes in `server/`, executes on Cloud Build's default pool (with `machineType` omitted so it defaults to `e2-standard-2`, aligned with the reference trigger snapshot in `server/cloudbuild.backend.yaml`) to containerize the Express API, inject secrets from Google Cloud Secret Manager, and deploy the Cloud Run service plus hourly/weekly Cloud Run maintenance jobs (`clashcalc-hourly-maintenance`, `clashcalc-weekly-user-prune`). Mapped to `api.clashcalc.com`.
- **Secret Manager Bindings**: Production backend deployments bind secrets dynamically (`CLASH_OF_CLANS_API_TOKEN`, `JWT_SECRET`, `TURNSTILE_SECRET_KEY`, `CF_ORIGIN_SECRET`, `BMC_WEBHOOK_SECRET`, `SMTP_PASS`), while Firestore authenticates via Cloud Run IAM Application Default Credentials (with optional `FIRESTORE_SA_KEY` fallback).

### Staging Deployment (Cloudflare Workers Beta)

The beta staging portal (`beta.clashcalc.com`) runs as the `beta` Wrangler environment (`clashcalc-beta`) and can be deployed from `.github/workflows/deploy-frontend.yml` (`push` to `beta` / `beta/*`, or `workflow_dispatch` -> `beta` with an optional `branch` ref) or manually with R2 credentials configured:

```bash
pnpm run build
pnpm run assets:stage
pnpm run deploy:beta
```

`pnpm run deploy:beta` applies staging crawl protection (`Disallow: /` in `dist/robots.txt` and `X-Robots-Tag: noindex, nofollow` in `dist/_headers`) via `stage:beta` for the `--env beta` deploy and automatically restores canonical production files in `dist/` afterward via `stage:prod`.

### Manual CLI Deployment (Self-Hosting)

For standalone environments or manual deployments without automated triggers (building Docker images from the repository root so workspace files `package.json`, `pnpm-workspace.yaml`, and `pnpm-lock.yaml` are in context):

1. **Build frontend assets (for static hosting / verification):**

   ```bash
   pnpm run build
   pnpm run assets:stage
   ```

2. **Deploy backend service:**

   Build `server/Dockerfile` from the repository root, push the image to Artifact Registry, and deploy to Cloud Run with your required secrets (`CLASH_OF_CLANS_API_TOKEN`, `JWT_SECRET`) and custom WebAuthn settings (`RP_ID`, `RP_ORIGIN`):

   ```bash
   docker build -f server/Dockerfile -t europe-west1-docker.pkg.dev/YOUR_PROJECT_ID/clashcalc/clashcalc-api:latest .
   docker push europe-west1-docker.pkg.dev/YOUR_PROJECT_ID/clashcalc/clashcalc-api:latest
   gcloud run deploy clashcalc-api \
     --image europe-west1-docker.pkg.dev/YOUR_PROJECT_ID/clashcalc/clashcalc-api:latest \
     --region europe-west1 \
     --allow-unauthenticated \
     --platform managed \
     --port 8080 \
     --update-secrets CLASH_OF_CLANS_API_TOKEN=clash-of-clans-api-token:latest,JWT_SECRET=jwt-secret:latest \
     --set-env-vars RP_ID=yourdomain.com,RP_ORIGIN=https://yourdomain.com
   ```

3. **Deploy frontend Worker (Cloudflare):**

   Restores canonical `dist/` headers/`robots.txt` and deploys `dist/` (including staged assets and `_redirects`) to the top-level production Worker:

   ```bash
   pnpm run deploy:prod
   ```

   *(Equivalent to `pnpm run stage:prod && pnpm exec wrangler deploy --env ""`.)*

---

## Architecture

The application is structured into a multi-tool Progressive Web App suite powered by a Node.js Express API gateway and a 4-tier unidirectional client architecture (`Data -> Domain -> Core -> UI`):

```mermaid
flowchart TD
    subgraph Client ["Client Tier (Browser / PWA)"]
        Landing["Landing Portal (/)\nlandingApp.js"]
        OreCalc["Ore Calculator (/ore-calculator/)\napp.js"]
        HeroJourney["Hero's Journey (/hero-journey/)\nheroJourneyApp.js"]
        DamageCalc["Damage Calculator (/damage-calculator/)\ndamageApp.js"]
        Account["Account Center (/account/)\naccountApp.js"]
        AppManagement["App Management (/app-management/)\nappManagementApp.js"]

        StateEngine["Transactional State Engine\n(js/core/state.js)"]
        PartitionManager["Tag-Partitioned Storage\n(js/core/playerStorage.js & storageKeys.js)"]

        Landing --> StateEngine
        OreCalc --> StateEngine
        HeroJourney --> StateEngine
        DamageCalc --> StateEngine
        Account --> StateEngine
        AppManagement --> StateEngine

        StateEngine <--> PartitionManager
    end

    subgraph ServiceWorker ["Offline & Edge Caching"]
        SW["Workbox Service Worker\nPrecached Static Shell + Runtime Cache"]
        AssetCDN["Cloudflare Workers Static Assets\n(Staged from R2 + Edge Cached)"]
    end

    subgraph Server ["Backend API Gateway (server/main.js)"]
        Express["Express 5 Gateway\nHelmet + Origin Secret + Rate Limits"]
        ProxyRouter["Clash API Proxy & Cache\nCircuit Breaker + Ban Guard"]
        AuthRouter["WebAuthn, Passkeys & App Attest\n@simplewebauthn + JWT"]
        SyncRouter["Cloud Persistence & Support\nFirestore Client SDK"]
    end

    subgraph External ["External Services"]
        CoCAPI["Official Clash of Clans API / RoyaleAPI"]
        Firestore["Google Cloud Firestore"]
    end

    Client <--> SW
    SW <--> AssetCDN
    Client <--> Express
    ProxyRouter <--> CoCAPI
    SyncRouter <--> Firestore
    AuthRouter <--> Firestore
```

### Repository Layout

```text
clashCalc/
├── asset-manifest.json  # Canonical R2/Static Assets manifest & Workbox precache list
├── css/                 # Sass design system (palette tokens, components, pages)
├── icons/               # Declarative icon registry & SVG sources compiled into external sprite
├── js/
│   ├── landingApp.js    # Multi-tool landing portal and village switcher
│   ├── app.js           # Ore Calculator single-page application
│   ├── heroJourneyApp.js# Hero's Journey tracker
│   ├── damageApp.js     # ZapQuake & damage solver
│   ├── accountApp.js    # User account center & credential management
│   ├── appManagementApp.js # Device diagnostics, PWA controls & storage inspect
│   ├── components/      # UI components (Display renderers & Input controllers)
│   ├── core/            # State management, storage partitioning, migrations
│   ├── domain/          # Pure calculation algorithms and combinatorial solvers
│   ├── data/            # Static game metadata, levels, and pricing data
│   ├── i18n/            # Localization dictionaries (en, de, tr, zh)
│   ├── services/        # Clash API client, WebAuthn passkeys, Firestore sync
│   └── utils/           # Shared utilities (math, dates, SVG sprite loader, popovers)
├── partials/            # Compile-time HTML partials and modal templates
├── server/              # Express API server (proxy, caching, rate limiting, auth)
├── tests/               # Core and domain unit test suites
└── pnpm-workspace.yaml  # Workspace configuration
```

### Combinatorial Solvers & Tactical Algorithms

- **ZapQuake & Hero Ability Solver (`js/domain/damage/zapQuakeSolver.js`)**: Computes minimal spell and hero ability investments to destroy defensive targets:
  1. **Candidate Generation**: Evaluates player-enabled spells (Lightning, Earthquake, donated Clan Castle spells) and the 6 active damaging hero abilities (`Fireball`, `Giant Arrow`, `Spiky Ball`, `Seeking Shield`, `Flame Blower`, `Rocket Backpack`).
  2. **Diminishing Returns Modeling**: Computes consecutive Earthquake strikes using the in-game formula:
     $$\text{Damage}(N) = \left\lfloor \text{MaxHP} \times \frac{\text{BasePct}}{2N - 1} \right\rfloor$$
  3. **Pareto-Optimal Superset Pruning**: Discards redundant combinations; if combination $A$ destroys structure $T$, any strict superset $B \supset A$ is eliminated as overkill.
  4. **Dominance Partitioning**: Ranks viable solutions by spell housing space, ability usage, and total strikes.
- **Cluster Planner (`js/domain/damage/zapQuakeBatchSolver.js`)**: Evaluates spatial clusters of up to 5 high-value defenses (typically 2 to 5, e.g., Monolith, Clan Castle, and Super Wizard Towers) to find unified multi-target destruction solutions combining area damage abilities (such as Grand Warden Fireball) with residual ZapQuake strikes.

---

## Community & Contributing

Contributions, bug reports, and suggestions are welcome:

- [Open an Issue](https://github.com/abhis-s/oreCalc/issues) for bug reports and feature requests.
- [Crowdin Project](https://crowdin.com/project/orecalc) to help translate the application into new languages.
- Read [CONTRIBUTING.md](CONTRIBUTING.md) for architectural guidelines, component conventions, and testing requirements.
- Review [SECURITY.md](SECURITY.md) for vulnerability disclosure procedures and supported releases.

---

## License

This project is licensed under the MIT License — see the [LICENSE](LICENSE) file for details.
