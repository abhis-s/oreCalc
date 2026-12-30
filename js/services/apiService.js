import { formatDisplayTag, getActiveUserId, normalizePlayerTag } from '../core/storageKeys.js';
import { logger } from '../utils/logger.js';
import { getRunningAppVersion } from '../utils/versionUtils.js';

/**
 * Resolves the appropriate backend API base URL based on the active origin.
 *
 * @param {string} [hostname] - Optional hostname override for testing or SSR contexts.
 * @returns {string} Fully qualified backend API origin.
 */
export function getApiBaseUrl(hostname) {
    const currentHost = hostname || (typeof window !== 'undefined' ? window.location?.hostname : '');
    if (currentHost) {
        if (currentHost === 'clashcalc.com' ||
            currentHost === 'www.clashcalc.com' ||
            currentHost.endsWith('.clashcalc.com')) {
            return 'https://api.clashcalc.com';
        }
        if (currentHost === 'orecalc.tech' ||
            currentHost === 'www.orecalc.tech' ||
            currentHost.endsWith('.orecalc.tech')) {
            return 'https://api.orecalc.tech';
        }
    }
    return (typeof window !== 'undefined' && window.__ENV__?.PUBLIC_API_BASE_URL) || 'https://api.clashcalc.com';
}

const BASE_URL = getApiBaseUrl();

/**
 * Injects Authorization header if a session token is present.
 * @param {Record<string, string>} [baseHeaders]
 * @returns {Record<string, string>}
 */
function getAuthHeaders(baseHeaders = {}) {
    const headers = { ...baseHeaders };
    if (typeof localStorage !== 'undefined') {
        const token = localStorage.getItem('clashCalc_authToken');
        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }
    }
    return headers;
}

let apiBlockedUntil = 0;
let clashApiBlockedUntil = 0;
const maintenanceFallbackPayloads = new WeakSet();
const CLOCK_SKEW_THRESHOLD_MS = 5 * 60 * 1000;
const CLOCK_SKEW_MAX_RTT_MS = 30 * 1000;
let hasNotifiedClockSkew = false;

/**
 * Inspects the HTTP Date response header on uncached /api/user-data/* responses for device clock
 * drift (> 5 minutes fast or slow) and broadcasts a once-per-session event.
 *
 * @param {Response} response - Fetch API Response object.
 * @param {number | null} [requestStartedAt=null] - Local epoch ms recorded immediately before fetch().
 */
function checkServerClockDrift(response, requestStartedAt = null) {
    if (hasNotifiedClockSkew) return;
    const serverDateHeader = response?.headers?.get?.('date');
    if (!serverDateHeader) return;
    const serverTimeMs = Date.parse(serverDateHeader);
    if (!Number.isFinite(serverTimeMs)) return;
    const now = Date.now();
    if (Number.isFinite(requestStartedAt)) {
        const rttMs = now - requestStartedAt;
        if (rttMs < 0 || rttMs > CLOCK_SKEW_MAX_RTT_MS) return;
    }
    const skewMs = now - serverTimeMs;
    if (Math.abs(skewMs) > CLOCK_SKEW_THRESHOLD_MS) {
        hasNotifiedClockSkew = true;
        if (typeof document !== 'undefined' && typeof CustomEvent !== 'undefined') {
            document.dispatchEvent(new CustomEvent('app:system-clock-skew', {
                detail: { serverTimeMs, skewMs }
            }));
        }
    }
}

/**
 * Checks whether a proxy JSON payload was served as a stale/cached fallback
 * during a Supercell 503 maintenance outage.
 *
 * @param {any} payload - Parsed response payload returned by a proxy fetch helper.
 * @returns {boolean} True when the server indicated upstream 503 maintenance fallback.
 */
export function isMaintenanceFallbackPayload(payload) {
    return Boolean(payload && typeof payload === 'object' && maintenanceFallbackPayloads.has(payload));
}

/**
 * Broadcasts a global live status event when any proxy call observes Clash API 503 maintenance.
 * Intentionally never clears on a single 200 OK so the 5-minute sticky banner window applies.
 *
 * @param {number} [lastFailureAt=Date.now()] - Epoch milliseconds of the observed failure.
 */
function notifyClashApiMaintenance(lastFailureAt = Date.now()) {
    if (typeof document === 'undefined' || typeof CustomEvent === 'undefined') return;
    document.dispatchEvent(new CustomEvent('app:clash-api-status', {
        detail: { maintenance: true, lastFailureAt }
    }));
}

/**
 * Parses JSON from a Clash proxy response and records maintenance fallback headers if present.
 *
 * @param {Response} response - Fetch API Response object.
 * @returns {Promise<any>} Parsed response JSON payload.
 */
async function parseProxyResponseJson(response) {
    const data = await response.json();
    if (response.headers?.get?.('X-Clash-Api-Status') === 'inMaintenance') {
        notifyClashApiMaintenance();
        if (data && typeof data === 'object') {
            maintenanceFallbackPayloads.add(data);
        }
    }
    return data;
}

/**
 * Detects intentional AbortController cancellations across browser implementations.
 *
 * @param {any} error - Caught error value.
 * @returns {boolean} True when the error represents an aborted request/signal.
 */
function isAbortError(error) {
    if (!error) return false;
    return error.name === 'AbortError' || /signal is aborted without reason/i.test(String(error.message || error));
}

/**
 * Checks if the general API is blocked due to rate limiting (429).
 * Throws an error immediately if blocked.
 */
function checkApiBlock() {
    if (apiBlockedUntil && Date.now() < apiBlockedUntil) {
        const secondsLeft = Math.ceil((apiBlockedUntil - Date.now()) / 1000);
        throw new Error(`apiErrors.rateLimitedWithTime:${secondsLeft}`);
    }
}

/**
 * Checks if Clash of Clans API proxy requests are blocked due to maintenance (503).
 * Throws an error immediately if blocked.
 */
function checkClashApiBlock() {
    if (clashApiBlockedUntil && Date.now() < clashApiBlockedUntil) {
        throw new Error('apiErrors.inMaintenance');
    }
}

/**
 * Sets a block on general API requests for a specified duration.
 * @param {number} seconds - The duration in seconds (minimum 60).
 */
function setApiBlock(seconds) {
    const blockDurationMs = Math.max(seconds, 60) * 1000;
    apiBlockedUntil = Date.now() + blockDurationMs;
}

/**
 * Sets a block on Clash of Clans API requests for 60 seconds.
 */
function setClashApiBlock() {
    clashApiBlockedUntil = Date.now() + 60 * 1000;
}

const HTTP_STATUS_ERROR_MAP = Object.freeze({
    400: 'badRequest',
    403: 'accessDenied',
    404: 'notFound',
    503: 'inMaintenance'
});

/**
 * Helper to construct standard and rate-limiting error objects from HTTP responses.
 * Preserves optional `banReason` and `bannedScope` metadata for suspended responses.
 *
 * @param {Response} response - The Fetch API Response object.
 * @param {{ isClashProxy?: boolean }} [options={}] - Request classification options.
 * @returns {Promise<Error>} The constructed error carrying a translation key message.
 */
async function handleResponseError(response, { isClashProxy = false } = {}) {
    if (response.status === 429) {
        const retryAfter = response.headers.get('retry-after');
        let seconds = 60;
        if (retryAfter) {
            const parsedSeconds = Number(retryAfter);
            if (!isNaN(parsedSeconds)) {
                seconds = Math.max(parsedSeconds, 60);
            }
        }
        setApiBlock(seconds);
        return new Error(`apiErrors.rateLimitedWithTime:${seconds}`);
    }

    if (response.status === 503) {
        if (isClashProxy) {
            setClashApiBlock();
            notifyClashApiMaintenance();
            return new Error('apiErrors.inMaintenance');
        }
        try {
            const errorData = await response.json();
            if (errorData?.reason === 'inMaintenance') {
                setClashApiBlock();
                notifyClashApiMaintenance();
                return new Error('apiErrors.inMaintenance');
            }
        } catch {
            // Non-JSON backend 503 falls back to backend unavailable status
        }
        return new Error('apiErrors.serverOffline');
    }

    if (response.status === 410) {
        return new Error('apiErrors.deletedUser');
    }

    if (response.status === 426) {
        if (!sessionStorage.getItem('oreCalcUpdateDetectedAt')) {
            sessionStorage.setItem('oreCalcUpdateDetectedAt', Date.now().toString());
        }
        document.dispatchEvent(new CustomEvent('app:api-version-force-update'));
        return new Error('apiErrors.updateRequired');
    }

    let errorKey = `apiErrors.${HTTP_STATUS_ERROR_MAP[response.status] || response.status}`;
    let errorData = null;
    try {
        errorData = await response.json();
        if (errorData.reason) {
            if (errorData.reason === 'inMaintenance') {
                setClashApiBlock();
                errorKey = 'apiErrors.inMaintenance';
            } else {
                errorKey = `apiErrors.${errorData.reason}`;
            }
        } else if (errorData.message) {
            errorKey = errorData.message;
        }
    } catch (jsonErr) {
        // Keep default status key if not JSON
    }
    const err = new Error(errorKey);
    if (errorData?.reason === 'accountBanned') {
        if (typeof errorData.banReason === 'string' && errorData.banReason.trim()) {
            /** @type {any} */ (err).banReason = errorData.banReason.trim();
        }
        if (typeof errorData.bannedUserId === 'string' && errorData.bannedUserId.trim()) {
            /** @type {any} */ (err).bannedUserId = errorData.bannedUserId.trim();
        }
        /** @type {any} */ (err).bannedScope = errorData.bannedScope === 'uuid' ? 'uuid' : 'account';
    }
    return err;
}

/**
 * Fetches player data for a given player tag, automatically stripping all '#' hashes.
 * The request is proxied through the API server to avoid CORS or auth issues.
 *
 * @param {string} playerTag - The player tag to query (e.g. "#8PJYGUJC", "#####8PJYGUJC", or "8PJYGUJC").
 * @param {string | null} [token=null] - Optional Clash of Clans API verification token for protected tag access.
 * @param {number | null} [timeoutMs=null] - Request timeout duration in milliseconds.
 * @returns {Promise<any>} The parsed player data from the API response.
 * @throws {Error} Throws if the API request fails or returns a non-OK HTTP status.
 */
export async function fetchPlayerData(playerTag, token = null, timeoutMs = null) {
    checkApiBlock();
    checkClashApiBlock();

    const cleanTag = normalizePlayerTag(playerTag);
    const url = `${BASE_URL}/proxy/players/${encodeURIComponent(cleanTag)}`;

    const headers = { 'Accept': 'application/json' };
    if (token) {
        headers['x-verify-token'] = token;
    }
    const userId = getActiveUserId();
    if (userId) {
        headers['x-user-id'] = userId;
    }

    let controller = null;
    let timeoutId = null;
    if (timeoutMs) {
        controller = new AbortController();
        timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    }

    try {
        const response = await fetch(url, { headers, signal: controller?.signal });

        if (!response.ok) {
            throw await handleResponseError(response, { isClashProxy: true });
        }

        return await parseProxyResponseJson(response);
    } catch (error) {
        if (isAbortError(error)) {
            throw new Error('apiErrors.timeout');
        }
        logger.error("Error fetching player data:", error);
        throw error;
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }
}

export const REAUTH_GRACE_ACTIVE_TOKEN = '__reauth_grace_active__';

/**
 * Resolves the optional X-Reauth-Token header for protected requests,
 * omitting it when the caller relies on an active server grace window.
 *
 * @param {string | null | undefined} [reauthToken='']
 * @returns {Record<string, string>}
 */
export function buildReauthHeader(reauthToken = '') {
    if (typeof reauthToken === 'string' && reauthToken && reauthToken !== REAUTH_GRACE_ACTIVE_TOKEN) {
        return { 'X-Reauth-Token': reauthToken };
    }
    return {};
}

/**
 * Saves/persists the user's progress or application data (like levels, calculations) to the server.
 *
 * @param {string} userId - The unique identifier of the user.
 * @param {Object} data - The data object to be saved/persisted.
 * @param {{ reauthToken?: string }} [options={}] - Optional request options.
 * @returns {Promise<Object|undefined>} The API response payload on success, or undefined on failure.
 */
export async function saveUserData(userId, data, { reauthToken = '' } = {}) {
    checkApiBlock();

    const url = `${BASE_URL}/api/user-data/save`;
    const requestStartedAt = Date.now();
    const response = await fetch(url, {
        method: 'POST',
        headers: getAuthHeaders({
            'Content-Type': 'application/json',
            'x-app-version': getRunningAppVersion('3.3.0'),
            ...buildReauthHeader(reauthToken)
        }),
        body: JSON.stringify({ userId, data })
    });
    checkServerClockDrift(response, requestStartedAt);

    if (!response.ok) {
        throw await handleResponseError(response);
    }

    return await response.json();
}

/**
 * Saves/persists a single player profile data payload to the server.
 *
 * @param {string} userId - The unique identifier of the user.
 * @param {string} tag - The player tag being saved.
 * @param {Object} playerData - The single player data object.
 * @returns {Promise<Object|undefined>} The API response payload on success.
 */
export async function saveSinglePlayerData(userId, tag, playerData) {
    checkApiBlock();

    const url = `${BASE_URL}/api/user-data/save-player`;
    const requestStartedAt = Date.now();
    const response = await fetch(url, {
        method: 'POST',
        headers: getAuthHeaders({
            'Content-Type': 'application/json',
            'x-app-version': getRunningAppVersion('3.3.0')
        }),
        body: JSON.stringify({ userId, tag, playerData })
    });
    checkServerClockDrift(response, requestStartedAt);

    if (!response.ok) {
        throw await handleResponseError(response);
    }

    return await response.json();
}

/**
 * Saves/persists decoupled user preferences to the server.
 *
 * @param {string} userId - The unique identifier of the user.
 * @param {Object} preferences - The decoupled uiSettings preferences object.
 * @returns {Promise<Object|undefined>} The API response payload on success.
 */
export async function saveUserPreferences(userId, preferences) {
    checkApiBlock();

    const url = `${BASE_URL}/api/user-data/preferences`;
    const requestStartedAt = Date.now();
    const response = await fetch(url, {
        method: 'PATCH',
        headers: getAuthHeaders({
            'Content-Type': 'application/json',
            'x-app-version': getRunningAppVersion('3.3.0')
        }),
        body: JSON.stringify({ userId, preferences })
    });
    checkServerClockDrift(response, requestStartedAt);

    if (!response.ok) {
        throw await handleResponseError(response);
    }

    return await response.json();
}

/**
 * Explicitly marks a user ID as migrated to ClashCalc in Firestore.
 *
 * @param {string} userId - The unique identifier of the user.
 * @returns {Promise<Object|null>} Server response or null on error.
 */
export async function markUserMigrated(userId) {
    if (!userId) return null;
    checkApiBlock();

    const url = `${BASE_URL}/api/user-data/mark-migrated`;
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: getAuthHeaders({
                'Content-Type': 'application/json',
                'x-app-version': getRunningAppVersion('3.3.0')
            }),
            body: JSON.stringify({ userId })
        });

        if (!response.ok) {
            return null;
        }

        return await response.json();
    } catch (error) {
        logger.warn('Failed to mark user migrated:', error);
        return null;
    }
}

/**
 * Loads/retrieves the user's previously saved progress or data from the server.
 * Gracefully handles 404 (user doesn't exist/no saved data yet) by returning null.
 *
 * @param {string} userId - The unique identifier of the user.
 * @returns {Promise<Object|null>} The loaded data payload, or null if not found (404) or on error.
 */
export async function loadUserData(userId) {
    checkApiBlock();

    const url = `${BASE_URL}/api/user-data/load/${encodeURIComponent(userId)}`;
    const requestStartedAt = Date.now();
    const response = await fetch(url, {
        cache: 'no-store',
        headers: getAuthHeaders({
            'x-app-version': getRunningAppVersion('3.3.0')
        })
    });
    checkServerClockDrift(response, requestStartedAt);

    if (!response.ok) {
        if (response.status === 404) {
            return null;
        }
        throw await handleResponseError(response);
    }

    return await response.json();
}

/**
 * Deletes a user's cloud data from Firestore.
 *
 * @param {string} userId - The unique identifier of the user to delete.
 * @param {{ reauthToken?: string }} [options={}] - Optional request options.
 * @returns {Promise<Object>} The server response.
 * @throws {Error} If the API request fails.
 */
export async function deleteUserData(userId, { reauthToken = '' } = {}) {
    checkApiBlock();

    const url = `${BASE_URL}/api/user-data/delete/${encodeURIComponent(userId)}`;
    try {
        const response = await fetch(url, {
            method: 'DELETE',
            headers: getAuthHeaders({
                'x-user-id': userId,
                ...buildReauthHeader(reauthToken)
            })
        });

        if (!response.ok) {
            throw await handleResponseError(response, { isClashProxy: true });
        }

        return await parseProxyResponseJson(response);
    } catch (error) {
        if (!isAbortError(error)) {
            logger.error("Error deleting user data:", error);
        }
        throw error;
    }
}

/**
 * Submits a support request (bug report, feedback, or contact message) to the server.
 *
 * @param {string} email - Contact email of the user (required for 'contact', optional otherwise).
 * @param {string} message - The detailed message or bug description.
 * @param {Object | null} [attachData=null] - Optional serialized state data (attached only for 'bug').
 * @param {string | null} [userId=null] - The user's ID.
 * @param {'bug'|'feedback'|'contact'} [type='bug'] - Submission type ('bug', 'feedback', or 'contact').
 * @returns {Promise<Object>} The server response.
 * @throws {Error} If submission fails.
 */
export async function submitSupportRequest(email, message, attachData = null, userId = null, type = 'bug') {
    checkApiBlock();

    const url = `${BASE_URL}/api/support/submit`;
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ email, message, attachData, userId, type })
        });

        if (!response.ok) {
            throw await handleResponseError(response, { isClashProxy: true });
        }

        return await parseProxyResponseJson(response);
    } catch (error) {
        if (!isAbortError(error)) {
            logger.error("Error submitting support request:", error);
        }
        throw error;
    }
}

/**
 * Fetches the clan war log for a specific clan tag.
 *
 * @param {string} clanTag - The clan tag to query.
 * @returns {Promise<Object>} The parsed war log data.
 */
export async function fetchClanWarLog(clanTag) {
    checkApiBlock();
    checkClashApiBlock();

    const cleanTag = normalizePlayerTag(clanTag);
    const url = `${BASE_URL}/proxy/clans/${encodeURIComponent(cleanTag)}/warlog`;

    const headers = { 'Accept': 'application/json' };
    const userId = getActiveUserId();
    if (userId) {
        headers['x-user-id'] = userId;
    }

    try {
        const response = await fetch(url, { headers });
        if (!response.ok) {
            throw await handleResponseError(response, { isClashProxy: true });
        }
        return await parseProxyResponseJson(response);
    } catch (error) {
        logger.debug("Error fetching clan war log:", error);
        throw error;
    }
}

/**
 * Fetches the clan war league group information for a specific clan tag.
 *
 * @param {string} clanTag - The clan tag to query.
 * @returns {Promise<Object>} The parsed league group data.
 */
export async function fetchCwlLeagueGroup(clanTag) {
    checkApiBlock();
    checkClashApiBlock();

    const cleanTag = normalizePlayerTag(clanTag);
    const url = `${BASE_URL}/proxy/clans/${encodeURIComponent(cleanTag)}/currentwar/leaguegroup`;

    const headers = { 'Accept': 'application/json' };
    const userId = getActiveUserId();
    if (userId) {
        headers['x-user-id'] = userId;
    }

    try {
        const response = await fetch(url, { headers });
        if (!response.ok) {
            throw await handleResponseError(response, { isClashProxy: true });
        }
        return await parseProxyResponseJson(response);
    } catch (error) {
        if (!isAbortError(error)) {
            logger.error("Error fetching CWL league group:", error);
        }
        throw error;
    }
}

/**
 * Fetches data for an individual CWL war tag.
 *
 * @param {string} warTag - The war tag to query.
 * @returns {Promise<Object>} The parsed war data.
 */
export async function fetchCwlWar(warTag) {
    checkApiBlock();
    checkClashApiBlock();

    const cleanTag = normalizePlayerTag(warTag);
    const url = `${BASE_URL}/proxy/clanwarleagues/wars/${encodeURIComponent(cleanTag)}`;

    const headers = { 'Accept': 'application/json' };
    const userId = getActiveUserId();
    if (userId) {
        headers['x-user-id'] = userId;
    }

    try {
        const response = await fetch(url, { headers });
        if (!response.ok) {
            throw await handleResponseError(response, { isClashProxy: true });
        }
        return await parseProxyResponseJson(response);
    } catch (error) {
        if (!isAbortError(error)) {
            logger.error("Error fetching CWL war info:", error);
        }
        throw error;
    }
}

/**
 * Fetches cached historical CWL wars from our Firestore database for a specific clan tag.
 *
 * @param {string} clanTag - The clan tag to query.
 * @returns {Promise<Array>} List of cached CWL war objects.
 */
export async function fetchCwlWarsFromServer(clanTag) {
    checkApiBlock();

    const cleanTag = normalizePlayerTag(clanTag);
    const requestTag = formatDisplayTag(cleanTag);
    const url = `${BASE_URL}/api/cwl/wars?clanTag=${encodeURIComponent(requestTag)}`;

    const headers = { 'Accept': 'application/json' };
    const userId = getActiveUserId();
    if (userId) {
        headers['x-user-id'] = userId;
    }

    try {
        const response = await fetch(url, { headers });
        if (!response.ok) {
            throw await handleResponseError(response);
        }
        return await response.json();
    } catch (error) {
        if (!isAbortError(error)) {
            logger.error("Error fetching cached CWL wars from server:", error);
        }
        throw error;
    }
}

/**
 * Fetches the live/cached running costs data from the server.
 *
 * @returns {Promise<Object>} The running costs data.
 */
export async function fetchRunningCosts() {
    checkApiBlock();
    const url = `${BASE_URL}/api/billing/costs`;
    try {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        return await response.json();
    } catch (error) {
        if (!isAbortError(error)) {
            logger.error("Error fetching running costs from server:", error);
        }
        throw error;
    }
}

/**
 * Fetches global Clash of Clans API availability/maintenance banner status from the backend.
 * Silent on failure so startup and routing remain non-blocking.
 *
 * @param {number} [timeoutMs=4000] - Request timeout in milliseconds.
 * @returns {Promise<{ clashApiMaintenance: boolean, lastFailureAt: number | null, outageStartedAt: number | null, bannerExpiresAt: number | null }>}
 */
export async function fetchClashApiStatus(timeoutMs = 4000) {
    const fallback = {
        clashApiMaintenance: false,
        lastFailureAt: null,
        outageStartedAt: null,
        bannerExpiresAt: null
    };
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
        const response = controller
            ? await fetch(`${BASE_URL}/api/status`, { cache: 'no-store', signal: controller.signal })
            : await fetch(`${BASE_URL}/api/status`, { cache: 'no-store' });
        if (!response.ok) return fallback;
        const data = await response.json();
        return {
            clashApiMaintenance: Boolean(data?.clashApiMaintenance),
            lastFailureAt: Number(data?.lastFailureAt) || null,
            outageStartedAt: Number(data?.outageStartedAt) || null,
            bannerExpiresAt: Number(data?.bannerExpiresAt) || null
        };
    } catch {
        return fallback;
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }
}
