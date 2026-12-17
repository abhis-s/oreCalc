const { resolveEmailDomain } = require('./alertDiagnostics.js');
const {
    shouldSendAlertEmail,
    recordAlertSent,
    sendMailSafely,
    notify503RecoveryIfActive,
    outageState
} = require('./alertThrottle.js');

const BANNER_WINDOW_MS = 5 * 60 * 1000;
const STALE_CLEANUP_MS = 4 * 60 * 60 * 1000;
const FIRESTORE_SYNC_TTL_MS = 15 * 1000;
const STATUS_COLLECTION = 'systemStatus';
const STATUS_DOC_ID = 'clashApi';

const clashApiStatus = {
    isOffline: false,
    trippedAt: 0,
    tripDurationMs: 2 * 60 * 1000,
    consecutive503Failures: 0,
    lastFailureTime: 0,
    probeInFlight: false
};

const bannerMemoryState = {
    lastFailureAt: 0,
    outageStartedAt: 0
};

const firestoreSyncState = {
    fetchedAt: 0,
    trippedAt: 0,
    lastFailureAt: 0,
    outageStartedAt: 0,
    lastHealthyAt: 0,
    /** @type {Promise<void> | null} */
    syncPromise: null
};

/**
 * Lazily resolves Firestore client when running in a configured server runtime
 * (or returns an explicitly injected test/caller Firestore instance).
 *
 * @param {any} [explicitDb=null]
 * @returns {any}
 */
function getFirestoreDb(explicitDb = null) {
    if (explicitDb) return explicitDb;
    if (process.env.NODE_TEST_CONTEXT) {
        return null;
    }
    const hasSaKey = Boolean(typeof process.env.FIRESTORE_SA_KEY === 'string' && process.env.FIRESTORE_SA_KEY.trim());
    const hasCloudAdc = Boolean(
        process.env.K_SERVICE ||
        process.env.CLOUD_RUN_JOB ||
        process.env.GOOGLE_CLOUD_PROJECT ||
        process.env.GCLOUD_PROJECT ||
        process.env.FIRESTORE_PROJECT_ID
    );
    if (!hasSaKey && !hasCloudAdc) {
        return null;
    }
    try {
        const { db } = require('./firebase.js');
        return db || null;
    } catch {
        return null;
    }
}

/**
 * Synchronizes circuit breaker and sticky banner timestamps from Firestore (throttled by TTL).
 *
 * @param {{ db?: any, forceRefresh?: boolean }} [options={}]
 * @returns {Promise<void>}
 */
async function syncCircuitBreakerFromFirestore({ db: explicitDb = null, forceRefresh = false } = {}) {
    const db = getFirestoreDb(explicitDb);
    if (!db) return;

    const now = Date.now();
    if (!forceRefresh && (now - firestoreSyncState.fetchedAt < FIRESTORE_SYNC_TTL_MS)) {
        return;
    }
    if (!explicitDb && firestoreSyncState.syncPromise) {
        return firestoreSyncState.syncPromise;
    }

    const runSync = async () => {
        try {
            const doc = await db.collection(STATUS_COLLECTION).doc(STATUS_DOC_ID).get();
            const syncedAt = Date.now();
            firestoreSyncState.fetchedAt = syncedAt;
            if (!doc?.exists) {
                firestoreSyncState.trippedAt = 0;
                firestoreSyncState.lastFailureAt = 0;
                firestoreSyncState.outageStartedAt = 0;
                return;
            }
            const data = doc.data() || {};
            const remoteTrippedAt = Number(data.trippedAt) || 0;
            const remoteLastFailureAt = Number(data.lastFailureAt) || remoteTrippedAt;
            const remoteOutageStartedAt = Number(data.outageStartedAt) || remoteLastFailureAt;

            firestoreSyncState.trippedAt = remoteTrippedAt;
            firestoreSyncState.lastFailureAt = remoteLastFailureAt;
            firestoreSyncState.outageStartedAt = remoteOutageStartedAt;

            if (remoteLastFailureAt > bannerMemoryState.lastFailureAt) {
                bannerMemoryState.lastFailureAt = remoteLastFailureAt;
            }
            if (remoteOutageStartedAt > 0 && (!bannerMemoryState.outageStartedAt || remoteOutageStartedAt < bannerMemoryState.outageStartedAt)) {
                bannerMemoryState.outageStartedAt = remoteOutageStartedAt;
            }

            const withinTripWindow = remoteTrippedAt > 0
                && (syncedAt - remoteTrippedAt) <= clashApiStatus.tripDurationMs
                && remoteTrippedAt > firestoreSyncState.lastHealthyAt;

            if (withinTripWindow && !clashApiStatus.isOffline && !clashApiStatus.probeInFlight) {
                clashApiStatus.isOffline = true;
                clashApiStatus.trippedAt = remoteTrippedAt;
                outageState.is503Active = true;
                if (!outageState.outageStartedAt) {
                    outageState.outageStartedAt = remoteOutageStartedAt || remoteTrippedAt;
                }
            }
        } catch (err) {
            firestoreSyncState.fetchedAt = Date.now();
            console.warn('[Circuit Breaker] Failed to sync status from Firestore:', err?.message || err);
        } finally {
            if (!explicitDb) {
                firestoreSyncState.syncPromise = null;
            }
        }
    };

    const promise = runSync();
    if (!explicitDb) {
        firestoreSyncState.syncPromise = promise;
    }
    return promise;
}

/**
 * Checks whether the Clash of Clans API circuit breaker is currently active.
 * Transitions to a single-probe half-open state when the cooldown period has expired.
 *
 * @returns {boolean} True if the breaker is open (API is considered offline).
 */
function checkCircuitBreaker() {
    if (Date.now() - firestoreSyncState.fetchedAt >= FIRESTORE_SYNC_TTL_MS) {
        syncCircuitBreakerFromFirestore().catch(() => {});
    }

    if (clashApiStatus.isOffline) {
        const elapsed = Date.now() - clashApiStatus.trippedAt;
        if (elapsed > clashApiStatus.tripDurationMs) {
            if (clashApiStatus.probeInFlight) {
                return true;
            }
            clashApiStatus.probeInFlight = true;
            console.log("[Circuit Breaker] Half-open probe permitted. Retrying single live fetch.");
            return false;
        }
        return true;
    }
    return false;
}

/**
 * Trips the circuit breaker, activating offline fallback mode, persisting 503 timestamps
 * in Firestore, and triggering throttled 503 alert email.
 *
 * @param {number} [statusCode=503] - HTTP status code triggering the breaker.
 * @param {Record<string, any>} [endpointContext={}] - Triggering route/URL context.
 * @returns {Promise<boolean>} True if breaker was tripped.
 */
async function tripCircuitBreaker(statusCode = 503, endpointContext = {}) {
    const now = Date.now();

    if (statusCode === 503) {
        const isExplicitMaintenance = endpointContext.reason === 'inMaintenance'
            || endpointContext.isExplicit
            || clashApiStatus.probeInFlight;
        if (!isExplicitMaintenance) {
            if (now - clashApiStatus.lastFailureTime < 30000) {
                clashApiStatus.consecutive503Failures++;
            } else {
                clashApiStatus.consecutive503Failures = 1;
            }
            clashApiStatus.lastFailureTime = now;

            if (clashApiStatus.consecutive503Failures < 2) {
                console.warn(`[Circuit Breaker] Transient 503 recorded for ${endpointContext.endpoint || 'proxy'}. Failures: 1/2. Not opening breaker yet.`);
                return false;
            }
        }
    }

    clashApiStatus.isOffline = true;
    clashApiStatus.trippedAt = now;
    clashApiStatus.probeInFlight = false;
    if (statusCode === 503) {
        const existingOutageStart = bannerMemoryState.outageStartedAt || firestoreSyncState.outageStartedAt;
        const isStaleStart = existingOutageStart > 0 && (now - Math.max(bannerMemoryState.lastFailureAt, firestoreSyncState.lastFailureAt)) > STALE_CLEANUP_MS;
        const resolvedOutageStart = (!existingOutageStart || isStaleStart) ? now : existingOutageStart;

        outageState.is503Active = true;
        outageState.outageStartedAt = resolvedOutageStart;
        outageState.failingRoute = endpointContext.endpoint || '/api/proxy/players/:tag';
        outageState.failingUrl = endpointContext.url || '';
        outageState.outageDomain = resolveEmailDomain(endpointContext.environment, endpointContext.host, endpointContext.url);

        bannerMemoryState.lastFailureAt = now;
        bannerMemoryState.outageStartedAt = resolvedOutageStart;
        firestoreSyncState.fetchedAt = now;
        firestoreSyncState.trippedAt = now;
        firestoreSyncState.lastFailureAt = now;
        firestoreSyncState.outageStartedAt = resolvedOutageStart;

        const db = getFirestoreDb(endpointContext.db || null);
        if (db) {
            try {
                await db.collection(STATUS_COLLECTION).doc(STATUS_DOC_ID).set({
                    is503Active: true,
                    trippedAt: now,
                    lastFailureAt: now,
                    outageStartedAt: resolvedOutageStart,
                    updatedAt: new Date(now).toISOString()
                }, { merge: true });
            } catch (dbErr) {
                console.warn('[Circuit Breaker] Failed to persist 503 outage status to Firestore:', dbErr?.message || dbErr);
            }
        }
    }

    console.warn(`[Circuit Breaker] Tripped due to HTTP ${statusCode}. Offline mode active for 2 minutes.`);

    if (statusCode === 503) {
        const alertDecision = shouldSendAlertEmail({
            userId: 'server_proxy',
            environment: outageState.outageDomain,
            message: 'Supercell Clash of Clans API returned 503 Maintenance Break'
        });

        if (alertDecision.shouldSend) {
            // Immediate mutex claim before SMTP network await to eliminate race condition
            recordAlertSent(alertDecision.signature);

            const recipientEmail = process.env.RECIPIENT_EMAIL_ALERTS;
            if (recipientEmail) {
                const nowIso = new Date(now).toISOString().replace('T', ' ').substring(0, 19) + ' UTC';
                const domain = outageState.outageDomain;
                const route = endpointContext.endpoint || '/v1/players/{tag}';
                const targetProxy = process.env.COC_API_BASE_URL || 'cocproxy.royaleapi.dev';

                const mailOptions = {
                    from: `"ClashCalc Alert" <${process.env.EMAIL_FROM || 'noreply@clashcalc.com'}>`,
                    to: recipientEmail,
                    subject: `[${domain}] Supercell 503 Outage: ${route} (API Offline)`,
                    text: [
                        '================================================================================',
                        'SUPERCELL API OUTAGE DETECTED (HTTP 503)',
                        '================================================================================',
                        '',
                        'INCIDENT DETAILS',
                        '--------------------------------------------------------------------------------',
                        `Environment     : ${domain} (Cloud Run API)`,
                        `Detected At     : ${nowIso}`,
                        `Failing Route   : ${route}`,
                        `Target Proxy    : ${targetProxy}`,
                        `Upstream URL    : ${endpointContext.url || 'N/A'}`,
                        `Upstream Status : HTTP 503 (${endpointContext.reason || 'inMaintenance'})`,
                        '',
                        'SYSTEM ACTION',
                        '--------------------------------------------------------------------------------',
                        'Circuit breaker activated for 2 minutes.',
                        'Subsequent requests will serve cached local memory or Firestore snapshots.',
                        '',
                        'A follow-up resolution email will be sent automatically once the API recovers.',
                        '',
                        '================================================================================',
                        'Notification managed by ClashCalc Error Monitoring'
                    ].join('\n')
                };

                const sent = await sendMailSafely(mailOptions);
                if (sent) {
                    console.log(`[Circuit Breaker] 503 Outage alert email dispatched to ${recipientEmail}.`);
                }
            }
        }
    }
    return true;
}

/**
 * Marks upstream Clash API as healthy and dispatches recovery notification if an outage was active.
 * Preserves Firestore `lastFailureAt` so the 5-minute sticky status banner does not disappear after a one-off probe success.
 *
 * @param {Record<string, any>} [endpointContext={}] - Recovery route/domain context.
 */
async function markClashApiHealthy(endpointContext = {}) {
    clashApiStatus.consecutive503Failures = 0;
    clashApiStatus.probeInFlight = false;
    if (clashApiStatus.isOffline) {
        clashApiStatus.isOffline = false;
    }
    firestoreSyncState.lastHealthyAt = Date.now();
    await notify503RecoveryIfActive(endpointContext);
}

/**
 * Resolves the public 5-minute sticky outage banner status for clients.
 *
 * @param {{ db?: any, forceRefresh?: boolean }} [options={}]
 * @returns {Promise<{ ok: true, clashApiMaintenance: boolean, lastFailureAt: number | null, outageStartedAt: number | null, bannerExpiresAt: number | null }>}
 */
async function getClashApiBannerStatus({ db: explicitDb = null, forceRefresh = false } = {}) {
    await syncCircuitBreakerFromFirestore({ db: explicitDb, forceRefresh });
    const now = Date.now();
    const effectiveLastFailureAt = Math.max(bannerMemoryState.lastFailureAt || 0, firestoreSyncState.lastFailureAt || 0);
    const effectiveOutageStartedAt = bannerMemoryState.outageStartedAt || firestoreSyncState.outageStartedAt || effectiveLastFailureAt;
    const isActive = effectiveLastFailureAt > 0 && (now - effectiveLastFailureAt) < BANNER_WINDOW_MS;

    return {
        ok: true,
        clashApiMaintenance: isActive,
        lastFailureAt: isActive ? effectiveLastFailureAt : null,
        outageStartedAt: isActive ? (effectiveOutageStartedAt || effectiveLastFailureAt) : null,
        bannerExpiresAt: isActive ? (effectiveLastFailureAt + BANNER_WINDOW_MS) : null
    };
}

/**
 * Deletes the shared Firestore `systemStatus/clashApi` entry if its latest failure is older than 4 hours.
 *
 * @param {any} [firestoreInstance=null]
 * @returns {Promise<{ pruned: boolean }>}
 */
async function pruneStaleCircuitBreakerStatus(firestoreInstance = null) {
    const now = Date.now();
    const db = getFirestoreDb(firestoreInstance);

    if (!db) {
        if (bannerMemoryState.lastFailureAt > 0 && (now - bannerMemoryState.lastFailureAt) > STALE_CLEANUP_MS) {
            bannerMemoryState.lastFailureAt = 0;
            bannerMemoryState.outageStartedAt = 0;
        }
        return { pruned: false };
    }

    const docRef = db.collection(STATUS_COLLECTION).doc(STATUS_DOC_ID);
    const doc = await docRef.get();
    if (!doc?.exists) {
        return { pruned: false };
    }

    const data = doc.data() || {};
    const lastFailureAt = Number(data.lastFailureAt || data.trippedAt || 0);
    if (lastFailureAt > 0 && (now - lastFailureAt) > STALE_CLEANUP_MS) {
        await docRef.delete();
        bannerMemoryState.lastFailureAt = 0;
        bannerMemoryState.outageStartedAt = 0;
        firestoreSyncState.fetchedAt = now;
        firestoreSyncState.trippedAt = 0;
        firestoreSyncState.lastFailureAt = 0;
        firestoreSyncState.outageStartedAt = 0;
        return { pruned: true };
    }

    return { pruned: false };
}

module.exports = {
    clashApiStatus,
    checkCircuitBreaker,
    tripCircuitBreaker,
    markClashApiHealthy,
    getClashApiBannerStatus,
    pruneStaleCircuitBreakerStatus
};
