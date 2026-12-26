# Contributing to ClashCalc

We welcome contributions to ClashCalc (formerly OreCalc)! To maintain code quality, architectural integrity, and reliability across our multi-tool suite, please follow these guidelines.

---

## Development Setup

> [!IMPORTANT]
> **pnpm is Required**: ClashCalc uses a monorepo workspace configuration (`pnpm-workspace.yaml`). Running `npm` or `yarn` is blocked by repository guardrails to preserve workspace bindings and lockfile integrity.

1. **Prerequisites**: Ensure you have [Node.js](https://nodejs.org/) (v26+ LTS) and [pnpm](https://pnpm.io/) (v11+) installed.

2. **Installation**: Clone the repository and install workspace dependencies:

   ```bash
   pnpm install
   ```

3. **Running the Development Server**: Start the local development server (live-reload at `http://localhost:8080` with SCSS compilation and JS watchers):

   ```bash
   pnpm dev
   ```

   Static requests under `/assets/*` are served local-first (`assets/` -> `.cache/assets-dev/`) with automatic write-through proxy fallback to `clashcalc.com`; run `pnpm run assets:pull` anytime to pre-populate `.cache/assets-dev/` for offline local development.

   To run the backend API server concurrently (at `http://localhost:3000`):

   ```bash
   pnpm --filter clashcalc-server start
   ```

4. **Running Verification Suites**:

   ```bash
   pnpm test
   ```

5. **Building for Production**:

   ```bash
   pnpm run build
   ```

---

## Git & Branching Workflow

1. Create a descriptive branch from `main`:
   - `feat/your-feature-name` for new features or capabilities.
   - `fix/bug-description` for bug fixes.
   - `chore/task-name` for build, dependencies, or maintenance.
2. Use **Conventional Commits** for commit messages (e.g. `feat(damage): add supercharge tier calculation` or `fix(storage): resolve partition normalization`).

---

## Architectural & Coding Standards

### 1. Four-Tier Unidirectional Dependency Architecture

Code in ClashCalc flows unidirectionally across four distinct tiers:

$$\text{Data} \longrightarrow \text{Domain} \longrightarrow \text{Core} \longrightarrow \text{UI / Components}$$

- **Data (`js/data/`)**: Static game metadata, equipment progression curves, defense hitpoints, spells, routes, and constants (`equipmentCommonData.js`, `defenseTargetsData.js`, `spellsData.js`, `heroData.js`, `assetVersionsData.js`, `incomeSourceRegistry.js`, `appRoutesData.js`). Pure data exports with zero dynamic dependencies, DOM queries, or runtime mutations.
- **Domain (`js/domain/`)**: Pure, referentially transparent mathematical algorithms and solvers (`zapQuakeSolver.js`, `zapQuakeBatchSolver.js`, `damageFormulas.js`, `equipmentProgressDomain.js`, `storageForecastDomain.js`, `heroJourneyResolution.js`, `craftPassIncome.js`, `eventPassSchedule.js`, `prospectorManager.js`, `calendarDayIncome.js`, `comingSoonEquipmentDomain.js`). Domain functions must never reference the DOM, `localStorage`, or external network APIs; given identical inputs, they produce identical outputs.
- **Core (`js/core/`)**: Transactional state management (`state.js`), ore deficit calculations (`oreCalculator.js`), multi-tenant storage partitioning (`playerStorage.js`, `localStorageManager.js`, `storageKeys.js`), schema migrations (`stateCleanup.js`), theme management (`themeManager.js` `ThemeController` driving root CSS `@property` color tokens), and cross-tab reactive synchronization.
- **UI / Components (`js/components/`)**: Modular user interface renderers and input controllers.

### 2. Component Split & Suffix Conventions

- **Strict UI and Logic Separation**: Components should separate rendering from event handling into:
  - `*Display.js`: Pure DOM construction modules that take data objects and return markup strings or DOM trees. Never attach event listeners in display modules.
  - `*Inputs.js`: User input listeners, click handlers, validation, and state dispatchers calling `handleStateUpdate()`.
- **Naming Conventions**: Presentation modules must follow the `*Display.js` suffix (legacy `*Renderer.js` suffixes are disallowed except `js/core/renderer.js`), alongside `*Inputs.js` and feature coordinator modules using lower camelCase filenames.
- **HTML Templates**: Entry templates (`index.html`, `ore-calculator/index.html`, `hero-journey/index.html`, `damage-calculator/index.html`, `account/index.html`, `app-management/index.html`) are minimal shells using compile-time includes under `partials/` (injected via `<!-- include: partials/... -->`).

### 3. State & Data Management

- **Single Source of Truth**: All runtime state lives in the reactive `state` object exported from `js/core/state.js`. Update state and dispatch subscriber re-renders using `handleStateUpdate()`.
- **Partitioned Storage**: Never access `localStorage` directly. Player state is partitioned by sanitized player tag through `js/core/playerStorage.js`, `js/core/localStorageManager.js`, and `js/core/storageKeys.js`, enabling $O(1)$ village switching without cloning the full state tree and cross-tab synchronization via the native `StorageEvent` listener:

  ```text
  localStorage Key Schema:
  ├── clashCalc_playerTags         -> Array<string> (Registered player tags)
  ├── clashCalc_player_<TAG>       -> JSON Object (Heroes, equipment levels, income, and planner state)
  ├── clashCalc_appSettings        -> JSON Object (Theme, accent color, currency, locale, layout)
  ├── clashCalc_damageCalcState    -> JSON Object (Damage Calculator offense, cluster & active tag)
  ├── clashCalc_userId             -> UUID string (Cloud sync identifier)
  ├── clashCalc_authToken          -> Signed JWT session token (when signed in)
  └── clashCalc_banStatus          -> JSON Object (Persisted account/UUID suspension state)
  ```

  *(Legacy `clashCalc_planner_<TAG>` and `clashCalc_history_<TAG>` partition keys are cleaned up automatically on player deletion in `playerStorage.js`.)*
- **Schema Migrations**: Schema modifications must include an idempotent migration block inside `js/core/stateCleanup.js`.

### 4. UI Constraints & Safety

- **No Native Dialogs**: Do not call `alert()`, `confirm()`, or `prompt()`. Import modal controllers from `js/ui/noticeModal.js`.
- **Zero Inline Styles in HTML**: All presentation rules belong in SCSS stylesheets. Elements should be hidden using the boolean `hidden` attribute or declarative CSS classes (`.is-hidden`).
- **Number & Currency Formatting**: Use `formatCurrency()` or `formatNumber()` from `js/utils/numberFormatter.js` rather than raw `toLocaleString()`.
- **Offline Self-Containment**: External third-party script or style tags are strictly prohibited. All JS/CSS dependencies are bundled locally, icons are compiled from `icons/icons-registry.json` into a content-hashed external SVG sprite, and static game images are served same-origin from Cloudflare Workers Static Assets (staged from Cloudflare R2) and precached offline from `asset-manifest.json`.

---

## CSS & Sass Variable System

ClashCalc enforces a three-tier variable hierarchy to maintain visual consistency across themes:

1. **Primitive Palette (`$palette-*` / `--palette-*`)**: Core color scales defined in `css/abstracts/_palette.scss`. Never reference these directly in component styles.
2. **Semantic Tokens (`$text-primary`, `$bg-surface-primary`, `$border-primary`, `$accent-primary`)**: Functional design tokens defined in `css/abstracts/_variables.scss`. Component stylesheets must exclusively reference these tokens.
3. **Component Overrides**: Local CSS variables used only for scoped, instance-specific overrides.

Never reuse semantic tokens for unrelated properties (e.g. do not use `$text-primary` for borders; use `$border-primary`).

---

## Localization & Internationalization

- **Zero Hardcoded Visible Strings**: Every user-facing string must route through the translation engine (`js/i18n/translator.js`).
- **Reference Locale**: Add canonical keys in alphabetical order to `js/i18n/en.json` (English).
- **German (`de.json`)**: Maintainer-managed. External contributors do **not** need to add or translate German strings; missing keys automatically fall back to English and do not block contributor tests, builds, or PR checks. If you are fluent in German and include `de.json` entries, keep keys sorted alphabetically and preserve `{placeholder}` variables.
- **Community Locales**: Community translations for Turkish (`tr.json`) and Chinese (`zh.json`) are managed via Crowdin. Do not create machine-translated strings for community locales directly.

---

## Pull Request Checklist

Before submitting a pull request, verify:

- [ ] `pnpm test` passes cleanly (asserts variable scopes, unused exports, TypeScript checks, feature suites, and i18n dictionary parity).
- [ ] `pnpm run build` compiles with exit code 0 and generates the production Service Worker precache.
- [ ] All project text files terminate with a single trailing newline (`\n`) and contain zero trailing whitespace or consecutive blank lines.
- [ ] All user-facing strings are defined in `en.json` (with `de.json` optional for external contributors).
- [ ] No prohibited emojis, dingbats, or hardcoded inline styles have been added.
