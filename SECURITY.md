# Security Policy

We take the security and privacy of ClashCalc (formerly OreCalc) seriously. This document outlines our security commitments, supported versions, implemented mitigations, secure deployment guidelines, and the process for reporting potential vulnerabilities.

---

## Security Commitments

- **Coordinated Disclosure**: We commit to working collaboratively with security researchers to resolve discovered vulnerabilities before public disclosure.
- **Rapid Response SLA**: We acknowledge all valid vulnerability reports within 24 to 48 hours and provide weekly progress updates until resolved.
- **Self-Contained UI Asset Architecture**: All core application assets (scripts, stylesheets, vector icons, game datasets, and fonts) are 100% self-hosted with zero third-party UI CDN dependencies (no Google Fonts, no external JS/CSS CDNs), eliminating third-party runtime script vectors.
- **Privacy-First Metrics & Anti-Abuse**: We operate zero advertising networks, zero tracking cookies, and zero cross-site behavioral tracking. Aggregate performance is measured using Cloudflare's privacy-first, cookie-free Web Analytics (no personal IP logging, no cross-site profiling); browser authentication forms use Cloudflare Turnstile without cookies, and native iOS/iPadOS builds use Apple App Attest.
- **Privacy-First Design**: No player tag data is collected on our servers unless cloud sync is explicitly enabled by the user.

---

## Supported Versions

We actively maintain and secure the following versions:

| Version | Security Support Status | Recommended Action |
| :--- | :---: | :--- |
| **v3.x.x** | Active Support | Current production release line. Upgrade to latest `v3.x`. |
| **v2.x.x** | Maintenance Support | Maintenance release line. Critical security patches only. |
| **v1.x.x** | End-of-Life (EOL) | EOL as of the release of v2.0.0. Upgrade to `v3.x`. |
| **< v1.0.0** | End-of-Life (EOL) | Legacy/development releases. Unsupported. |

---

## Implemented Security Hardening

ClashCalc employs defense-in-depth security principles across client and server tiers:

### 1. Client-Side XSS Mitigation (DOM Sanitization)

To support formatted player notices without exposing users to Cross-Site Scripting (XSS), ClashCalc does not insert unsanitized HTML. Notice and UI translation strings pass through a custom `DOMParser` allowlist sanitizer (`sanitizeHTML` in `js/utils/stringUtils.js`), complemented by `escapeHTML()` and `sanitizeImageUrl()` in `js/core/playerStorageSanitizer.js`.

- **Allowed Elements**: `span`, `strong`, `em`, `code`, `br`, `p`, `b`, `i`, and `a`.
- **Attribute & URI Filtering**: Dangerous elements (`script`, `style`, `iframe`, `object`, `embed`, `link`, `meta`, `svg`, `img`, `video`, `audio`) and inline event handlers (`onload`, `onerror`, etc.) are stripped; `id` and `class` attributes are filtered against explicit allowlists (`ALLOWED_HTML_IDS`, `ALLOWED_HTML_CLASSES`), and `<a>` links are restricted to `http://`, `https://`, `mailto:`, `/`, or `#` targets with enforced `rel="noopener noreferrer"`.

### 2. HTTP Security Headers (Helmet & Nginx)

- **API Gateway (`Helmet`)**: Configures standard security headers across Express routes, including Content Security Policy (CSP), `X-Frame-Options: SAMEORIGIN`, and `X-Content-Type-Options: nosniff`.
- **Frontend Origin (`nginx.conf`)**: Enforces `Strict-Transport-Security` (`max-age=31536000; includeSubDomains; preload`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and strict `no-cache, no-store, must-revalidate` directives on standalone legal pages and `/service-worker.js`.

### 3. Strict CORS Scope & Cloudflare Origin Verification

- **API CORS Allowlist**: Express CORS rules in `server/constants.js` permit trusted production origins (`https://clashcalc.com`, `https://www.clashcalc.com`, `https://orecalc.tech`, `https://www.orecalc.tech`) and local development origins (`localhost` / `127.0.0.1` on ports `8080` and `8081`). WebAuthn Relying Party validation (`server/services/authService.js`) additionally covers `https://beta.clashcalc.com`, `https://beta.orecalc.tech`, and local port `3000`.
- **Fail-Closed Origin Secret**: When `CF_ORIGIN_SECRET` is configured, `server/main.js` rejects any request missing a constant-time matching `x-origin-secret` header with `HTTP 403`, blocking direct origin bypass.
- **Proxy-Safe IP Resolution**: `CF-Connecting-IP` is honored only when explicitly authorized (`CF_ORIGIN_SECRET` or `TRUST_CF_CONNECTING_IP=true`), and private, loopback, RFC1918, CGNAT, and link-local IP addresses are rejected via `isPrivateOrLoopbackIp`.

### 4. Per-Endpoint Rate Limiting & Proxy Protection

To prevent Denial of Service (DoS) and brute-force abuse (`RATE_LIMIT_DEFAULTS` in `server/constants.js`):

- **General API (`general`)**: **500 requests per 15 minutes** per IP globally.
- **Clash API Proxy (`proxy`)**: **250 requests per 15 minutes** per IP across `/proxy/*` routes.
- **Auth Mutations (`auth`)**: **20 requests per 15 minutes** per IP on unauthenticated sign-in, registration, and passkey challenge flows.
- **App Attest Challenges (`challengeLimiter`)**: **60 requests per 15 minutes** per IP on `/api/auth/app-attest/*` endpoints (`POST /attest` is additionally covered by `auth`).
- **Self-Service Account Management (`authManage`)**: **100 requests per 15 minutes** per IP for authenticated profile, session, pairing, and access-status calls.
- **Sensitive Operations (`sensitive`)**: **5 requests per hour** per IP on destructive erasure (`DELETE /api/user-data/delete/:userId`, `DELETE /api/auth/account`), supporter code redemption (`POST /api/auth/redeem-supporter`), support submissions (`POST /api/support/submit` and legacy alias `POST /api/support/bug-report`), and client error logging (`POST /api/support/client-error`).
- **Upstream Resilience & Circuit Breaker**: Outbound Clash of Clans API requests are wrapped in an in-memory TTL cache, throttled upstream status probes (`/api/status`), and an automated circuit breaker (`server/services/circuitBreaker.js`) to mitigate upstream outages and rate limits.

### 5. Authentication, Sessions, Bot Defense & Webhook Integrity

- **Passkeys / WebAuthn & 90-Day Sliding Sessions**: FIDO2 passwordless authentication is implemented using `@simplewebauthn/server` and `@simplewebauthn/browser`. Production deployments enforce `JWT_SECRET` (minimum 32 characters) and pin verification to `HS256`. Active sessions carry unique session IDs (`sid`) stored in Firestore, support individual and bulk device revocation (`DELETE /api/auth/sessions/:sessionId`, `POST /api/auth/sessions/revoke-others`), and are checked on cloud sync routes via `rejectRevokedSession` and `isAuthorizedForUser`.
- **Cloudflare Turnstile & Apple App Attest**: Browser authentication endpoints verify Cloudflare Turnstile tokens; native iOS/iPadOS clients verify hardware-backed Apple App Attest keys (`GET /api/auth/app-attest/challenge`, `POST /api/auth/app-attest/attest`) with single-use challenges, Apple Root CA certificate chain checks, and monotonic assertion counters (`server/services/appAttestService.js`).
- **Webhook Signature Verification**: Buy Me a Coffee webhooks (`POST /api/webhooks/bmc`) verify raw-body HMAC-SHA256 signatures (`x-signature-sha256` against `BMC_WEBHOOK_SECRET`) prior to JSON parsing.

### 6. Abuse Enforcement, Sync Integrity & Client Diagnostics

- **Permanent Account & UUID Bans**: Accounts (`accounts.banned`) and device UUIDs (`bannedUuids`) can be suspended server-side (`HTTP 403 accountBanned`) across auth, sync, and `/proxy/*` routes (`server/services/banService.js`, `server/scripts/ban-account.js`), while `GET /api/auth/access-status` supports recovery checks after unbanning and support appeal paths remain open.
- **Client Clock & Version Integrity**: Cloud sync routes (`POST /api/user-data/save`, `POST /api/user-data/save-player`, `PATCH`/`POST /api/user-data/preferences`) reject malformed, future-skewed (>5 minutes), pre-2025, or stale (>30 days) root timestamps with `HTTP 400 invalidSystemClock`, and reject client version downgrades with `HTTP 426`.
- **Support & Diagnostic Retention**: `POST /api/support/submit` restricts `attachData` state payloads strictly to bug reports, and server-side `clientErrors` diagnostic documents expire automatically via a 15-day time-to-live (`expireAt`).

### 7. Self-Service Data Erasure & Account Deletion

ClashCalc provides granular, self-service data erasure across both local device storage and backend cloud tiers:

- **On-Device Data Reset**: Users can purge locally cached player profiles, equipment progress, and custom planner configurations from browser `localStorage` and offline caches directly on-device without network requests.
- **Anonymous Cloud Sync Deletion**: Anonymous sync profiles can be purged at any time via `DELETE /api/user-data/delete/:userId`. This executes batched Firestore deletes across `userStates/{userId}` and its `players` subcollection documents, locks the UUID in `deletedUuids/{userId}` to prevent orphan resurrection, and dispatches an automated internal compliance notice to `RECIPIENT_EMAIL_LEGAL` via SMTP.
- **Registered Account Deletion**: Registered users can immediately delete their account via `DELETE /api/auth/account`. This requires active session authentication (`requireAuth`), removes account credentials from `accounts/{username}`, deletes registered `passkeyCredentials` entries, cascades deletion to `userStates/{userId}` and its `players` subcollection, and locks the UUID in `deletedUuids/{userId}`.

### 8. Dependency & Supply Chain Safety (pnpm Workspace)

To eliminate dependency confusion and phantom dependency vulnerabilities, ClashCalc enforces a strict, symlink-isolated development tree using `pnpm`. Unlike flattened package trees, this prevents transitive dependencies from executing or resolving during build time unless explicitly declared.

---

## Reporting a Vulnerability

If you discover a security vulnerability, **please do not open a public GitHub Issue**. Instead, report it through our secure channel:

- **Email**: <security@clashcalc.com>
- **Preferred Language**: English or German
- **PGP Key**: Please email us if you require an encrypted exchange, and we will provide our current PGP public key.

### What to Include in Your Report

To help us triage and resolve the issue quickly, please provide:

1. **Vulnerability Description**: Detailed explanation of the vulnerability and its potential impact.
2. **Proof of Concept (PoC)**: Step-by-step instructions, screenshots, or scripts demonstrating how to reproduce the issue.
3. **Target Components**: Specify whether the issue lies in the client web application, backend server, or API integrations.
4. **Environment**: Browser version, OS details, and server configuration.

---

## Disclosure and Resolution Process

1. **Acknowledgment**: We confirm receipt of your report within 48 hours.
2. **Triage**: We verify the reproduction steps and assess the severity.
3. **Patching**: We develop and test a fix in a private branch.
4. **Deployment & Release**: The patch is deployed to production immediately.
5. **Advisory**: A security advisory is published, with researcher credit (if desired).

---

## Safe Harbor

Any security research conducted in good faith, in compliance with this policy, and without intent to disrupt or exploit the application or its users will be met with:

- **No Legal Action**: We will not initiate legal action or report research to law enforcement.
- **No Service Bans**: We will not ban your IP address for security research, provided testing adheres to rate limits and does not degrade service availability for others.

---

## Secure Self-Hosting Guidelines

If you choose to self-host ClashCalc:

1. **Secret Management**:
   Never commit or hardcode `CLASH_OF_CLANS_API_TOKEN`, `FIRESTORE_SA_KEY`, `JWT_SECRET`, `TURNSTILE_SECRET_KEY`, `CF_ORIGIN_SECRET`, or `BMC_WEBHOOK_SECRET` directly to source code. Use environment variables or service provider secret managers (such as Google Cloud Secret Manager). When running on Cloud Run or with configured Application Default Credentials (ADC), `FIRESTORE_SA_KEY` may be omitted.
2. **Enforce HTTPS & Origin Trust**:
   Configure your hosting provider or reverse proxy to enforce TLS 1.3 for all HTTP traffic. When placing Cloudflare in front of the Express API server, set `CF_ORIGIN_SECRET` (with a matching `x-origin-secret` transform rule) or restrict origin ingress to Cloudflare IPs with `TRUST_CF_CONNECTING_IP=true`.
3. **WebAuthn & App Attest Configuration**:
   Ensure `RP_NAME`, `RP_ID`, and `RP_ORIGIN` match your hosting domain (e.g. `RP_ID=yourdomain.com`, `RP_ORIGIN=https://yourdomain.com`). If serving native iOS/iPadOS clients, set `APP_ATTEST_APP_IDS` (or `APP_ATTEST_ENABLED=false` to disable App Attest).
4. **VPC & Outbound IP Binding**:
   When communicating with the official Clash of Clans developer API directly, bind outbound requests to a static IP address registered with your Clash Developer Portal profile, or route traffic via a proxy such as RoyaleAPI (`COC_API_BASE_URL`).
5. **Database Access Rules**:
   If hosting your own Firestore instance, ensure rules restrict read and write access to authenticated User IDs and service accounts.
