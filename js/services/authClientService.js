/**
 * Client authentication and user identity service.
 * Manages dual-pathway authentication, session storage, and profile state.
 * Tier 3: Core Domain Service.
 */

import { buildReauthHeader, getApiBaseUrl } from './apiService.js';
import {
    getActiveAppSettingsKey,
    getActivePlayerTagsKey,
    getActiveUserIdKey,
    getStorageItem,
    isClashCalcHost,
    CANONICAL_HAS_PASSWORD_KEY,
    CANONICAL_IS_SUPPORTER_KEY
} from '../core/storageKeys.js';
import { setResettingState } from '../core/localStorageManager.js';
import { extractDeviceLocalUiSettings } from '../core/stateSliceSync.js';
import { syncPlayerTagToUrl } from '../core/playerUrlRouter.js';
import { state, getDefaultPlayerState } from '../core/state.js';
import { CLASSIC_AVATARS } from '../utils/avatarUtils.js';
import { detectOperatingSystem } from '../utils/devicePlatform.js';
import { generateUUID } from '../utils/uuidGenerator.js';
import { safeJsonParse } from '../utils/jsonUtils.js';

const AUTH_TOKEN_KEY = 'clashCalc_authToken';
const AUTH_USERNAME_KEY = 'clashCalc_username';
const AUTH_AVATAR_KEY = 'clashCalc_avatar';
const AUTH_HAS_PASSWORD_KEY = CANONICAL_HAS_PASSWORD_KEY;
const AUTH_IS_SUPPORTER_KEY = CANONICAL_IS_SUPPORTER_KEY;
const USER_ID_KEY = 'clashCalc_userId';

/** @type {string | null} */
let pendingNativePairReauthToken = null;
/** @type {number | null} */
let cachedPasskeysCount = null;
/** @type {number} */
let reauthGraceUntilMs = 0;

/**
 * Updates the in-memory step-up re-authentication grace window expiry from a
 * server-reported remaining millisecond duration (subtracting a small clock buffer).
 *
 * @param {number | null | undefined} remainingMs
 * @param {number} [nowMs=Date.now()]
 */
export function setReauthGraceWindow(remainingMs, nowMs = Date.now()) {
    if (typeof remainingMs !== 'number' || !Number.isFinite(remainingMs) || remainingMs <= 0) {
        reauthGraceUntilMs = 0;
        return;
    }
    const safetyBuffer = Math.min(5000, Math.floor(remainingMs * 0.1));
    reauthGraceUntilMs = nowMs + Math.max(0, remainingMs - safetyBuffer);
}

/**
 * Checks whether the current in-memory re-authentication grace window is active.
 *
 * @param {number} [nowMs=Date.now()]
 * @returns {boolean}
 */
export function hasActiveReauthGrace(nowMs = Date.now()) {
    return reauthGraceUntilMs > nowMs && isAuthenticated();
}

/**
 * Clears the in-memory re-authentication grace window immediately.
 */
export function clearReauthGraceWindow() {
    reauthGraceUntilMs = 0;
}

/**
 * Updates the in-memory known passkeys count for the active authenticated session.
 *
 * @param {number | null | undefined} count
 */
export function setCachedPasskeysCount(count) {
    cachedPasskeysCount = typeof count === 'number' && Number.isFinite(count)
        ? Math.max(0, Math.trunc(count))
        : null;
}

/**
 * Returns the cached passkeys count for the active session, or null when not yet known.
 *
 * @returns {number | null}
 */
export function getCachedPasskeysCount() {
    return cachedPasskeysCount;
}

/**
 * Reads and clears any single-use device pairing re-auth token minted during fresh primary auth.
 *
 * @returns {string | null}
 */
export function consumePendingPairReauthToken() {
    const token = pendingNativePairReauthToken;
    pendingNativePairReauthToken = null;
    return token;
}

/**
 * Returns a random avatar identifier from the canonical classic avatar keys.
 *
 * @returns {string}
 */
function getRandomAvatar() {
    return CLASSIC_AVATARS[Math.floor(Math.random() * CLASSIC_AVATARS.length)];
}

/**
 * Returns current authenticated session details if token and username exist.
 *
 * @returns {{ username: string, token: string, avatar: string, hasPassword?: boolean, isSupporter?: boolean }|null}
 */
export function getAuthenticatedUser() {
    if (typeof localStorage === 'undefined') return null;
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    const username = localStorage.getItem(AUTH_USERNAME_KEY);
    const avatar = localStorage.getItem(AUTH_AVATAR_KEY) || getRandomAvatar();
    const rawHasPass = localStorage.getItem(AUTH_HAS_PASSWORD_KEY);
    const hasPassword = rawHasPass === null ? undefined : rawHasPass === 'true';
    const rawIsSupporter = localStorage.getItem(AUTH_IS_SUPPORTER_KEY);
    const isSupporter = rawIsSupporter === 'true';
    if (token && username) {
        return { username, token, avatar, hasPassword, isSupporter };
    }
    return null;
}

/**
 * Checks whether user is currently authenticated.
 *
 * @returns {boolean}
 */
export function isAuthenticated() {
    return getAuthenticatedUser() !== null;
}

/**
 * Resolves or generates the active user ID for the current client.
 *
 * @returns {string}
 */
export function resolveCurrentUserId() {
    if (isAuthenticated()) {
        const freshId = generateUUID();
        return freshId;
    }
    let uid = getStorageItem(USER_ID_KEY, 'oreCalc_userId');
    if (!uid) {
        uid = generateUUID();
        localStorage.setItem(getActiveUserIdKey(), uid);
    }
    return uid;
}

/**
 * Constructs standard headers including bearer authorization token when available.
 *
 * @param {Record<string, string>} [extraHeaders]
 * @returns {Record<string, string>}
 */
export function getRequestHeaders(extraHeaders = {}) {
    const headers = {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        ...extraHeaders
    };
    const user = getAuthenticatedUser();
    if (user?.token) {
        headers['Authorization'] = `Bearer ${user.token}`;
    }
    return headers;
}

/**
 * Parses a Retry-After or RateLimit-Reset HTTP header into bounded delta seconds.
 * Supports delta-seconds, Unix epoch seconds/ms, and HTTP-date formats.
 *
 * @param {string | null | undefined} retryHeader
 * @param {number} [nowMs=Date.now()]
 * @returns {number}
 */
function parseRetryAfterSeconds(retryHeader, nowMs = Date.now()) {
    if (typeof retryHeader !== 'string') return 900;
    const trimmed = retryHeader.trim();
    if (!trimmed) return 900;

    let deltaSeconds = NaN;
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
        const numeric = Number(trimmed);
        if (Number.isFinite(numeric)) {
            if (numeric >= 1_000_000_000_000) {
                deltaSeconds = Math.ceil((numeric - nowMs) / 1000);
            } else if (numeric >= 1_000_000_000) {
                deltaSeconds = Math.ceil(numeric - (nowMs / 1000));
            } else {
                deltaSeconds = Math.ceil(numeric);
            }
        }
    } else {
        const parsedDateMs = Date.parse(trimmed);
        if (Number.isFinite(parsedDateMs)) {
            deltaSeconds = Math.ceil((parsedDateMs - nowMs) / 1000);
        }
    }

    if (!Number.isFinite(deltaSeconds)) return 900;
    return Math.max(1, Math.min(86400, deltaSeconds));
}

/**
 * Parses and throws standard API error from failed response.
 *
 * @param {Response} response
 * @returns {Promise<never>}
 */
export async function throwApiError(response) {
    if (response.status === 429) {
        const retryHeader = response.headers?.get?.('Retry-After') || response.headers?.get?.('RateLimit-Reset');
        const seconds = parseRetryAfterSeconds(retryHeader);
        throw new Error(`apiErrors.rateLimitedWithTime:${seconds}`);
    }
    let errorData = null;
    try {
        errorData = await response.json();
    } catch (_) {}
    if (response.status === 503 && (!errorData?.reason || errorData.reason === 'serviceUnavailable' || errorData.reason === 'inMaintenance')) {
        const key = errorData?.reason === 'inMaintenance' ? 'apiErrors.inMaintenance' : 'apiErrors.serverOffline';
        const err = new Error(key);
        if (errorData?.message) {
            /** @type {any} */ (err).serverMessage = errorData.message;
        }
        throw err;
    }
    const reason = errorData?.reason || `http_${response.status}`;
    if (reason === 'reauthRequired') {
        clearReauthGraceWindow();
    }
    const err = new Error(reason);
    if (errorData?.message) {
        /** @type {any} */ (err).serverMessage = errorData.message;
    }
    if (errorData?.reason === 'accountBanned') {
        if (typeof errorData.banReason === 'string' && errorData.banReason.trim()) {
            /** @type {any} */ (err).banReason = errorData.banReason.trim();
        }
        if (typeof errorData.bannedUserId === 'string' && errorData.bannedUserId.trim()) {
            /** @type {any} */ (err).bannedUserId = errorData.bannedUserId.trim();
        }
        /** @type {any} */ (err).bannedScope = errorData.bannedScope === 'uuid' ? 'uuid' : 'account';
    }
    throw err;
}

/**
 * Decodes the JSON payload of a JWT string without verifying its signature.
 *
 * @param {string} token - Candidate JWT string.
 * @returns {Record<string, any>|null} Decoded payload or null when malformed.
 */
export function decodeJwtPayload(token) {
    if (typeof token !== 'string' || !token) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    try {
        let base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        while (base64.length % 4 !== 0) {
            base64 += '=';
        }
        if (typeof atob !== 'function') return null;
        const json = atob(base64);
        const parsed = safeJsonParse(json, null);
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
}

/**
 * Checks whether a JWT token carries a numeric expiration timestamp in the past.
 * Non-JWT tokens or tokens lacking an exp claim return false.
 *
 * @param {string} token - Candidate JWT token.
 * @param {number} [now=Date.now()] - Reference epoch timestamp in ms.
 * @returns {boolean} True if expired.
 */
export function isTokenLocallyExpired(token, now = Date.now()) {
    const payload = decodeJwtPayload(token);
    return Boolean(payload && typeof payload.exp === 'number' && now >= payload.exp * 1000);
}

/**
 * Applies an authenticated session locally and broadcasts state change.
 * Purges prior local guest/player data on login or new-device pairing claim.
 *
 * @param {{ token?: string, username?: string, userId?: string, avatar?: string, hasPassword?: boolean, passkeysCount?: number, isSupporter?: boolean, pairReauthToken?: string, reauthGraceRemainingMs?: number }} data
 * @param {'login' | 'register' | 'pairing-claim' | 'pairing-already-linked' | 'token-refresh'} [action='login']
 */
export function applyAuthSession(data, action = 'login') {
    if (!data || !data.token || !data.username) return;
    setResettingState(false);
    if (typeof data.passkeysCount === 'number') {
        setCachedPasskeysCount(data.passkeysCount);
    }
    if (typeof data.pairReauthToken === 'string' && data.pairReauthToken) {
        pendingNativePairReauthToken = data.pairReauthToken;
    } else if (action === 'login' || action === 'register') {
        pendingNativePairReauthToken = null;
    }
    if (typeof localStorage !== 'undefined') {
        const shouldPreserveLocalData = action === 'register' ||
            action === 'pairing-already-linked' ||
            action === 'token-refresh';
        if (!shouldPreserveLocalData && data.userId) {
            purgeLocalDataOnLogin(data.userId);
        }
        localStorage.setItem(AUTH_TOKEN_KEY, data.token);
        localStorage.setItem(AUTH_USERNAME_KEY, data.username);
        if (typeof data.hasPassword === 'boolean') {
            localStorage.setItem(AUTH_HAS_PASSWORD_KEY, String(data.hasPassword));
        }
        if (data.userId) {
            localStorage.setItem(getActiveUserIdKey(), data.userId);
        }
        if (data.avatar) {
            localStorage.setItem(AUTH_AVATAR_KEY, data.avatar);
        }
        if (data.isSupporter !== undefined) {
            localStorage.setItem(AUTH_IS_SUPPORTER_KEY, data.isSupporter ? 'true' : 'false');
        }
    }
    if (typeof data.reauthGraceRemainingMs === 'number') {
        setReauthGraceWindow(data.reauthGraceRemainingMs);
    } else if (action === 'login' || action === 'register' || action === 'pairing-claim') {
        clearReauthGraceWindow();
    }
    if (typeof sessionStorage !== 'undefined') {
        try {
            sessionStorage.setItem('clashCalc_sessionVerifiedAt', String(Date.now()));
        } catch (_) {}
    }
    if (typeof document !== 'undefined') {
        document.dispatchEvent(new CustomEvent('auth:state-change', { detail: { action, user: data } }));
    }
}

/**
 * Registers an account using standard username and password.
 *
 * @param {string} username - Desired username.
 * @param {string} password - Password (min 6 chars).
 * @param {string} [turnstileToken=''] - Optional Turnstile CAPTCHA response token.
 * @param {{ issuePairReauth?: boolean }} [options={}] - Optional registration behavior flags.
 * @returns {Promise<{ token: string, username: string, userId: string }>}
 */
export async function registerWithPassword(username, password, turnstileToken = '', options = {}) {
    const currentUserId = resolveCurrentUserId();
    const url = `${getApiBaseUrl()}/api/auth/register-password`;

    const response = await fetch(url, {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({
            username,
            password,
            currentUserId,
            turnstileToken,
            clientPlatform: detectOperatingSystem(),
            ...(options?.issuePairReauth ? { issuePairReauth: true } : {})
        })
    });

    if (!response.ok) {
        await throwApiError(response);
    }

    const data = await response.json();
    applyAuthSession(data, 'register');
    return data;
}

/**
 * Logs in with a username and password.
 *
 * @param {string} username
 * @param {string} password
 * @param {string} [turnstileToken=''] - Optional Turnstile CAPTCHA response token.
 * @param {{ issuePairReauth?: boolean }} [options={}] - Optional login behavior flags.
 * @returns {Promise<{ token: string, username: string, userId: string }>}
 */
export async function loginWithPassword(username, password, turnstileToken = '', options = {}) {
    const url = `${getApiBaseUrl()}/api/auth/login-password`;
    const response = await fetch(url, {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({
            username,
            password,
            turnstileToken,
            clientPlatform: detectOperatingSystem(),
            ...(options?.issuePairReauth ? { issuePairReauth: true } : {})
        })
    });

    if (!response.ok) {
        await throwApiError(response);
    }

    const data = await response.json();
    applyAuthSession(data, 'login');
    return data;
}

/**
 * Purges all local game data, transient session artifacts, and account-linked storage
 * prior to adopting cloud state for an incoming authenticated user.
 * Preserves only legal consent timestamps for compliance continuity.
 *
 * @param {string} incomingUserId - The userId from the server login response.
 */
export function purgeLocalDataOnLogin(incomingUserId) {
    if (state) {
        state.savedPlayerTags = ['DEFAULT0'];
        state.savedPlayerTagsUpdatedAt = 0;
        state.allPlayersData = {};
        state.playerProfile = null;
        state.heroes = null;
        state.storedOres = null;
        state.income = null;
        state.planner = null;
        state.heroJourney = { acceleratedRewards: false, revealBeyondTH: false, hidden: false };
        state.onboardingTimestamp = null;
        state.sliceTimestamps = {};
    }

    if (typeof localStorage === 'undefined') return;

    // Wipe all player partitions and sub-partitions
    const partitionKeys = [];
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && (
            key.startsWith('clashCalc_player_') ||
            key.startsWith('oreCalc_player_') ||
            key.startsWith('clashCalc_planner_') ||
            key.startsWith('oreCalc_planner_') ||
            key.startsWith('clashCalc_history_') ||
            key.startsWith('oreCalc_history_')
        )) {
            partitionKeys.push(key);
        }
    }
    partitionKeys.forEach(k => localStorage.removeItem(k));

    // Wipe player tag lists and active tag references
    localStorage.removeItem('clashCalc_playerTags');
    localStorage.removeItem('oreCalc_playerTags');
    localStorage.removeItem('clashCalc_activePlayerTag');
    localStorage.removeItem('oreCalc_activePlayerTag');

    // Wipe transient sync artifacts and tool states
    const transientKeys = [
        'clashCalc_stateResetEpoch',
        'oreCalc_stateResetEpoch',
        'clashCalc_activePasskeyId',
        'oreCalc_activePasskeyId',
        'clashCalc_damageCalcState',
        'oreCalc_damageCalcState',
        'clashCalc_custom_chip_draft',
        'oreCalc_custom_chip_draft',
        'oreCalculatorState',
        'OreCalculatorState'
    ];
    transientKeys.forEach(k => localStorage.removeItem(k));

    // Preserve tour consent timestamp and device-local preferences across account switch
    const settingsKey = getActiveAppSettingsKey();
    const rawSettings = safeJsonParse(localStorage.getItem(settingsKey)) || {};
    const preserved = {
        ...extractDeviceLocalUiSettings(rawSettings),
        uiTimestamps: {
            tour: rawSettings.uiTimestamps?.tour ?? null
        }
    };
    localStorage.setItem(settingsKey, JSON.stringify(preserved));

    // Stamp the incoming user as the active user
    localStorage.removeItem('clashCalc_userId');
    localStorage.removeItem('oreCalc_userId');
    localStorage.setItem(getActiveUserIdKey(), incomingUserId);

    if (typeof sessionStorage !== 'undefined') {
        try {
            sessionStorage.clear();
        } catch (_) {}
    }
}

/**
 * Surgically purges all account-linked data on logout. Preserves only true
 * device/browser preferences and legal consent timestamps.
 *
 * @param {{ keepResetLock?: boolean }} [options={}] - Keep reset lock active for reload-bound logouts; release and restore guest defaults for in-place expiry.
 */
export function purgeAccountDataOnLogout({ keepResetLock = true } = {}) {
    setResettingState(true);
    pendingNativePairReauthToken = null;
    cachedPasskeysCount = null;
    clearReauthGraceWindow();

    try {
        if (state) {
            state.savedPlayerTags = ['DEFAULT0'];
            state.savedPlayerTagsUpdatedAt = 0;
            state.allPlayersData = {};
            state.playerProfile = null;
            state.onboardingTimestamp = null;
            state.sliceTimestamps = {};
            if (keepResetLock) {
                state.heroes = null;
                state.storedOres = null;
                state.income = null;
                state.planner = null;
                state.heroJourney = { acceleratedRewards: false, revealBeyondTH: false, hidden: false };
            } else {
                const defaults = getDefaultPlayerState();
                state.heroes = defaults.heroes;
                state.storedOres = defaults.storedOres;
                state.income = defaults.income;
                state.planner = defaults.planner;
                state.heroJourney = defaults.heroJourney || { acceleratedRewards: false, revealBeyondTH: false, hidden: false };
            }
        }

        if (typeof localStorage === 'undefined') return;

        localStorage.removeItem(AUTH_TOKEN_KEY);
        localStorage.removeItem(AUTH_USERNAME_KEY);
        localStorage.removeItem(AUTH_AVATAR_KEY);
        localStorage.removeItem(AUTH_HAS_PASSWORD_KEY);
        localStorage.removeItem(AUTH_IS_SUPPORTER_KEY);

        const keysToRemove = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && (
                key.startsWith('clashCalc_player_') ||
                key.startsWith('oreCalc_player_') ||
                key.startsWith('clashCalc_planner_') ||
                key.startsWith('oreCalc_planner_') ||
                key.startsWith('clashCalc_history_') ||
                key.startsWith('oreCalc_history_')
            )) {
                keysToRemove.push(key);
            }
        }
        keysToRemove.forEach(k => localStorage.removeItem(k));

        localStorage.removeItem('clashCalc_playerTags');
        localStorage.removeItem('oreCalc_playerTags');
        localStorage.setItem(getActivePlayerTagsKey(), JSON.stringify(['DEFAULT0']));

        localStorage.removeItem('clashCalc_activePlayerTag');
        localStorage.removeItem('oreCalc_activePlayerTag');

        const newGuestUserId = generateUUID();
        localStorage.setItem(getActiveUserIdKey(), newGuestUserId);
        const altUserIdKey = isClashCalcHost() ? 'oreCalc_userId' : 'clashCalc_userId';
        localStorage.removeItem(altUserIdKey);

        const syncKeys = [
            'clashCalc_stateResetEpoch',
            'oreCalc_stateResetEpoch',
            'clashCalc_activePasskeyId',
            'oreCalc_activePasskeyId',
            'clashCalc_damageCalcState',
            'oreCalc_damageCalcState',
            'clashCalc_custom_chip_draft',
            'oreCalc_custom_chip_draft',
            'oreCalculatorState',
            'OreCalculatorState'
        ];
        syncKeys.forEach(k => localStorage.removeItem(k));

        const settingsKey = getActiveAppSettingsKey();
        const rawSettings = safeJsonParse(localStorage.getItem(settingsKey)) || {};
        const sanitizedSettings = {
            ...extractDeviceLocalUiSettings(rawSettings),
            theme: rawSettings.theme || 'dark',
            accentColor: rawSettings.accentColor || 'blue',
            language: rawSettings.language || 'en',
            uiTimestamps: {
                tour: rawSettings.uiTimestamps?.tour ?? null
            },
            appVersion: rawSettings.appVersion || '3.3.0',
            timestamp: new Date().toISOString()
        };
        localStorage.setItem(settingsKey, JSON.stringify(sanitizedSettings));

        if (typeof sessionStorage !== 'undefined') {
            try {
                sessionStorage.clear();
            } catch (_) {}
        }
    } finally {
        if (!keepResetLock) {
            setResettingState(false);
        }
    }
}

/**
 * Clears authentication credentials without rotating the active userId.
 * Used when a UUID is banned so the client does not auto-generate a fresh unbanned ID.
 */
export function clearAuthCredentialsOnly() {
    pendingNativePairReauthToken = null;
    cachedPasskeysCount = null;
    clearReauthGraceWindow();
    if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(AUTH_TOKEN_KEY);
        localStorage.removeItem(AUTH_USERNAME_KEY);
        localStorage.removeItem(AUTH_AVATAR_KEY);
        localStorage.removeItem(AUTH_HAS_PASSWORD_KEY);
        localStorage.removeItem(AUTH_IS_SUPPORTER_KEY);
    }
    if (typeof document !== 'undefined') {
        document.dispatchEvent(new CustomEvent('auth:state-change', { detail: { action: 'logout' } }));
    }
}

/**
 * Logs out the active user, clears authentication tokens, and dispatches logout event.
 *
 * @param {{ keepResetLock?: boolean }} [options={}]
 */
export function logout(options = {}) {
    purgeAccountDataOnLogout(options);
    if (typeof document !== 'undefined') {
        document.dispatchEvent(new CustomEvent('auth:state-change', { detail: { action: 'logout' } }));
    }
}

/**
 * Canonical Application Reset & Logout.
 * Purges active user credentials, player partitions, and caches while preserving device
 * accessibility preferences (theme, accent color, language). Rotates to a clean guest UUID
 * and reloads the application to a clean state.
 */
export function resetApplication() {
    setResettingState(true);
    syncPlayerTagToUrl(null);
    if (isAuthenticated() && typeof fetch === 'function') {
        try {
            Promise.resolve(fetch(`${getApiBaseUrl()}/api/auth/logout`, {
                method: 'POST',
                headers: getRequestHeaders(),
                keepalive: true
            })).catch(() => {});
        } catch (_) {}
    }
    logout();
    if (typeof window !== 'undefined' && window.location) {
        if (window.location.hash || window.location.search) {
            try {
                const preservedState = window.history?.state ? { ...window.history.state } : null;
                history.replaceState(preservedState, '', window.location.pathname);
            } catch (_) {}
        }
        window.location.href = window.location.origin + window.location.pathname;
    }
}

if (typeof window !== 'undefined') {
    window.resetApplication = resetApplication;
}

/**
 * Updates the user's avatar on the backend and updates local session storage.
 *
 * @param {string} avatar - Desired avatar identifier ('archer', 'builder', etc.).
 * @returns {Promise<{ message: string, avatar: string }>}
 */
export async function updateAvatar(avatar) {
    const url = `${getApiBaseUrl()}/api/auth/profile`;
    const response = await fetch(url, {
        method: 'PATCH',
        headers: getRequestHeaders(),
        body: JSON.stringify({ avatar })
    });

    if (!response.ok) {
        await throwApiError(response);
    }

    const data = await response.json();
    const resolvedAvatar = data.avatar || avatar;
    localStorage.setItem(AUTH_AVATAR_KEY, resolvedAvatar);
    const user = getAuthenticatedUser();
    document.dispatchEvent(new CustomEvent('auth:state-change', { detail: { action: 'profile-update', user } }));
    return data;
}

/**
 * Permanently deletes the authenticated user's account and associated cloud data.
 *
 * @param {{ reauthToken?: string }} [options={}]
 * @returns {Promise<boolean>}
 */
export async function deleteAccount({ reauthToken = '' } = {}) {
    const url = `${getApiBaseUrl()}/api/auth/account`;
    const response = await fetch(url, {
        method: 'DELETE',
        headers: getRequestHeaders(buildReauthHeader(reauthToken))
    });

    if (!response.ok) {
        await throwApiError(response);
    }

    logout();
    return true;
}

/**
 * Retrieves the authenticated user's account details and security metadata.
 *
 * @returns {Promise<{ username: string, userId: string, avatar: string, hasPassword: boolean, passkeysCount: number, isSupporter?: boolean, createdAt: number, reauthGraceRemainingMs?: number }>}
 */
export async function fetchAccountDetails() {
    const url = `${getApiBaseUrl()}/api/auth/account`;
    const response = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        headers: getRequestHeaders()
    });

    if (!response.ok) {
        await throwApiError(response);
    }

    const data = await response.json();
    if (typeof data.passkeysCount === 'number') {
        setCachedPasskeysCount(data.passkeysCount);
    }
    if (typeof data.reauthGraceRemainingMs === 'number') {
        setReauthGraceWindow(data.reauthGraceRemainingMs);
    }
    let supporterChanged = false;
    let avatarChanged = false;
    if (typeof localStorage !== 'undefined') {
        if (typeof data.hasPassword === 'boolean') {
            localStorage.setItem(AUTH_HAS_PASSWORD_KEY, String(data.hasPassword));
        }
        if (typeof data.isSupporter === 'boolean') {
            const prevSupporter = localStorage.getItem(AUTH_IS_SUPPORTER_KEY);
            const nextSupporter = String(data.isSupporter);
            supporterChanged = prevSupporter !== nextSupporter;
            localStorage.setItem(AUTH_IS_SUPPORTER_KEY, nextSupporter);
        }
        if (typeof data.avatar === 'string' && data.avatar) {
            const prevAvatar = localStorage.getItem(AUTH_AVATAR_KEY);
            avatarChanged = prevAvatar !== data.avatar;
            localStorage.setItem(AUTH_AVATAR_KEY, data.avatar);
        }
    }
    if ((supporterChanged || avatarChanged) && typeof document !== 'undefined' && typeof document.dispatchEvent === 'function') {
        const action = avatarChanged ? 'profile-update' : 'supporter-update';
        document.dispatchEvent(new CustomEvent('auth:state-change', {
            detail: { action, user: getAuthenticatedUser() }
        }));
    }
    return data;
}

/**
 * Redeems a supporter code to unlock supporter status and exclusive bonus avatars.
 *
 * @param {string} code - Supporter activation code.
 * @returns {Promise<{ message?: string, isSupporter: boolean }>}
 */
export async function redeemSupporterCode(code) {
    const url = `${getApiBaseUrl()}/api/auth/redeem-supporter`;
    const response = await fetch(url, {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({ code })
    });

    if (!response.ok) {
        await throwApiError(response);
    }

    const data = await response.json();
    if (typeof localStorage !== 'undefined' && data?.isSupporter) {
        localStorage.setItem(AUTH_IS_SUPPORTER_KEY, 'true');
    }
    const user = getAuthenticatedUser();
    if (typeof document !== 'undefined') {
        document.dispatchEvent(new CustomEvent('auth:state-change', { detail: { action: 'supporter-redeemed', user } }));
    }
    return data;
}

/**
 * Configures an initial password for a passkey-only account.
 *
 * @param {string} newPassword
 * @param {{ reauthToken?: string }} [options={}]
 * @returns {Promise<{ success: boolean, message: string }>}
 */
export async function setPassword(newPassword, { reauthToken = '' } = {}) {
    const url = `${getApiBaseUrl()}/api/auth/password/set`;
    const response = await fetch(url, {
        method: 'POST',
        headers: getRequestHeaders(buildReauthHeader(reauthToken)),
        body: JSON.stringify({ newPassword })
    });

    if (!response.ok) {
        await throwApiError(response);
    }

    const data = await response.json();
    if (typeof localStorage !== 'undefined') {
        localStorage.setItem(AUTH_HAS_PASSWORD_KEY, 'true');
    }
    const user = getAuthenticatedUser();
    document.dispatchEvent(new CustomEvent('auth:state-change', { detail: { action: 'password-set', user } }));
    return data;
}

/**
 * Changes an existing account password after verifying the current password.
 *
 * @param {string} currentPassword
 * @param {string} newPassword
 * @param {{ reauthToken?: string }} [options={}]
 * @returns {Promise<{ success: boolean, message: string }>}
 */
export async function changePassword(currentPassword, newPassword, { reauthToken = '' } = {}) {
    const url = `${getApiBaseUrl()}/api/auth/password/change`;
    const response = await fetch(url, {
        method: 'POST',
        headers: getRequestHeaders(buildReauthHeader(reauthToken)),
        body: JSON.stringify({ currentPassword, newPassword })
    });

    if (!response.ok) {
        await throwApiError(response);
    }

    const data = await response.json();
    if (typeof localStorage !== 'undefined') {
        localStorage.setItem(AUTH_HAS_PASSWORD_KEY, 'true');
    }
    const user = getAuthenticatedUser();
    document.dispatchEvent(new CustomEvent('auth:state-change', { detail: { action: 'password-change', user } }));
    return data;
}

/**
 * Removes the configured password transitioning account to passkey-only mode.
 *
 * @param {string} [currentPassword=''] - Optional current password fallback.
 * @param {{ reauthToken?: string }} [options={}]
 * @returns {Promise<{ success: boolean, message: string }>}
 */
export async function removePassword(currentPassword = '', { reauthToken = '' } = {}) {
    const url = `${getApiBaseUrl()}/api/auth/password/remove`;
    const response = await fetch(url, {
        method: 'POST',
        headers: getRequestHeaders(buildReauthHeader(reauthToken)),
        body: JSON.stringify({ currentPassword })
    });

    if (!response.ok) {
        await throwApiError(response);
    }

    const data = await response.json();
    if (typeof localStorage !== 'undefined') {
        localStorage.setItem(AUTH_HAS_PASSWORD_KEY, 'false');
    }
    const user = getAuthenticatedUser();
    document.dispatchEvent(new CustomEvent('auth:state-change', { detail: { action: 'password-remove', user } }));
    return data;
}

let isCrossTabAuthSyncInitialized = false;
/** @type {((event: any) => void) | null} */
let storageHandler = null;

/**
 * Initializes cross-tab authentication synchronization listener.
 * Reactively detects login, logout, and profile updates across browser tabs on the same origin.
 */
export function initCrossTabAuthSync() {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function' || isCrossTabAuthSyncInitialized) return;
    isCrossTabAuthSyncInitialized = true;

    if (!storageHandler) {
        storageHandler = (event) => {
            if (!event || !event.key) return;

            if (event.key === AUTH_TOKEN_KEY) {
                const hasNewToken = Boolean(event.newValue);
                if (!hasNewToken) {
                    // Another tab logged out
                    if (state) {
                        state.savedPlayerTags = ['DEFAULT0'];
                        state.savedPlayerTagsUpdatedAt = 0;
                        state.allPlayersData = {};
                        state.playerProfile = null;
                        state.heroes = null;
                        state.storedOres = null;
                        state.income = null;
                        state.planner = null;
                        state.heroJourney = { acceleratedRewards: false, revealBeyondTH: false, hidden: false };
                        state.onboardingTimestamp = null;
                        state.sliceTimestamps = {};
                    }
                    if (typeof document?.dispatchEvent === 'function') {
                        document.dispatchEvent(new CustomEvent('auth:state-change', { detail: { action: 'logout' } }));
                    }
                } else {
                    // Another tab logged in or silently renewed its token
                    const user = getAuthenticatedUser();
                    const syncAction = event.oldValue ? 'token-refresh' : 'login';
                    if (typeof document?.dispatchEvent === 'function') {
                        document.dispatchEvent(new CustomEvent('auth:state-change', { detail: { action: syncAction, user } }));
                    }
                }
            } else if (
                event.key === AUTH_AVATAR_KEY ||
                event.key === AUTH_USERNAME_KEY ||
                event.key === AUTH_IS_SUPPORTER_KEY
            ) {
                const user = getAuthenticatedUser();
                const action = event.key === AUTH_IS_SUPPORTER_KEY ? 'supporter-update' : 'profile-update';
                if (typeof document?.dispatchEvent === 'function') {
                    document.dispatchEvent(new CustomEvent('auth:state-change', { detail: { action, user } }));
                }
            }
        };
        window.addEventListener('storage', storageHandler);
    }
}

/**
 * Resets cross-tab authentication sync initialization guard for testing.
 */
export function resetCrossTabAuthSyncForTesting() {
    if (storageHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('storage', storageHandler);
        storageHandler = null;
    }
    isCrossTabAuthSyncInitialized = false;
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    initCrossTabAuthSync();
}
