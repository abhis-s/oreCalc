/**
 * Player Data API Refresh Throttler & Stale Cache Evaluator.
 * Tracks partition refresh timestamps and prevents redundant network requests on page loads and cross-app navigation.
 * Tier 3: Core Service (Refresh Throttling & Cache Lifecycle).
 */

import { state } from './state.js';
import { safeJsonParse } from '../utils/jsonUtils.js';
import {
    CANONICAL_PLAYER_PREFIX,
    PLAYER_PREFIX,
    getPlayerStorageKey,
    isClashCalcHost,
    normalizePlayerTag
} from './storageKeys.js';

/** Default cooldown duration: 10 minutes (600,000 ms) */
export const ACCOUNT_REFRESH_COOLDOWN_MS = 10 * 60 * 1000;

const REFRESH_TIMESTAMPS_KEY = 'clashCalc_refreshTimestamps';

/**
 * Reads the lightweight fallback refresh timestamp map from localStorage.
 * @returns {Record<string, number>}
 */
function readFallbackRefreshMap() {
    try {
        const raw = localStorage.getItem(REFRESH_TIMESTAMPS_KEY);
        const parsed = safeJsonParse(raw, null);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

/**
 * Writes a fallback refresh timestamp without creating a partial player partition stub.
 * @param {string} cleanTag
 * @param {number} timestamp
 */
function writeFallbackRefreshTimestamp(cleanTag, timestamp) {
    try {
        const map = readFallbackRefreshMap();
        map[cleanTag] = timestamp;
        localStorage.setItem(REFRESH_TIMESTAMPS_KEY, JSON.stringify(map));
    } catch {}
}

/**
 * Retrieves the timestamp (epoch ms) when player profile data was last refreshed from the API.
 *
 * @param {string} playerTag - Player tag identifier.
 * @returns {number} Timestamp in milliseconds, or 0 if never refreshed.
 */
export function getPlayerLastRefreshed(playerTag) {
    const cleanTag = normalizePlayerTag(playerTag);
    if (!cleanTag || cleanTag === 'DEFAULT0') return 0;

    if (state?.allPlayersData?.[cleanTag]?.lastRefreshedAt) {
        const val = Number(state.allPlayersData[cleanTag].lastRefreshedAt);
        if (Number.isFinite(val) && val > 0) return val;
    }

    try {
        const activeKey = getPlayerStorageKey(cleanTag);
        let playerStr = localStorage.getItem(activeKey);
        if (!playerStr) {
            const fallbackKey = isClashCalcHost()
                ? getPlayerStorageKey(cleanTag, PLAYER_PREFIX)
                : getPlayerStorageKey(cleanTag, CANONICAL_PLAYER_PREFIX);
            playerStr = localStorage.getItem(fallbackKey);
        }
        if (playerStr) {
            const parsed = safeJsonParse(playerStr, null);
            const val = Number(parsed?.lastRefreshedAt);
            if (Number.isFinite(val) && val > 0) return val;
        }
    } catch {}

    const fallbackVal = Number(readFallbackRefreshMap()[cleanTag]);
    if (Number.isFinite(fallbackVal) && fallbackVal > 0) return fallbackVal;

    return 0;
}

/**
 * Sets the last refreshed timestamp for a player profile in state and local storage.
 *
 * @param {string} playerTag - Player tag identifier.
 * @param {number} [timestamp=Date.now()] - Epoch timestamp in milliseconds.
 */
export function setPlayerLastRefreshed(playerTag, timestamp = Date.now()) {
    const cleanTag = normalizePlayerTag(playerTag);
    if (!cleanTag || cleanTag === 'DEFAULT0') return;

    let updatedPartition = false;
    if (state?.allPlayersData && typeof state.allPlayersData === 'object' && state.allPlayersData[cleanTag]) {
        state.allPlayersData[cleanTag].lastRefreshedAt = timestamp;
        updatedPartition = true;
    }

    try {
        const activePrefix = isClashCalcHost() ? CANONICAL_PLAYER_PREFIX : PLAYER_PREFIX;
        const inactivePrefix = isClashCalcHost() ? PLAYER_PREFIX : CANONICAL_PLAYER_PREFIX;
        const activeKey = getPlayerStorageKey(cleanTag, activePrefix);
        const fallbackKey = getPlayerStorageKey(cleanTag, inactivePrefix);
        let playerStr = localStorage.getItem(activeKey);
        let targetKey = activeKey;
        if (!playerStr && localStorage.getItem(fallbackKey)) {
            playerStr = localStorage.getItem(fallbackKey);
            targetKey = fallbackKey;
        }
        if (playerStr) {
            const parsed = safeJsonParse(playerStr, null);
            if (parsed && typeof parsed === 'object') {
                parsed.lastRefreshedAt = timestamp;
                localStorage.setItem(targetKey, JSON.stringify(parsed));
                updatedPartition = true;
            }
        }
    } catch {}

    if (!updatedPartition) {
        writeFallbackRefreshTimestamp(cleanTag, timestamp);
    }
}

/**
 * Determines whether a player's cached data is stale and requires refreshing from the API.
 *
 * @param {string} playerTag - Player tag identifier.
 * @param {number} [cooldownMs=ACCOUNT_REFRESH_COOLDOWN_MS] - Cooldown duration in milliseconds.
 * @returns {boolean} True if data is stale or uninitialized, false if fresh.
 */
export function isPlayerRefreshStale(playerTag, cooldownMs = ACCOUNT_REFRESH_COOLDOWN_MS) {
    const cleanTag = normalizePlayerTag(playerTag);
    if (!cleanTag || cleanTag === 'DEFAULT0') return false;

    const lastRefreshed = getPlayerLastRefreshed(cleanTag);
    if (!lastRefreshed || !Number.isFinite(lastRefreshed) || lastRefreshed <= 0) return true;

    const effectiveCooldown = Number.isFinite(cooldownMs) && cooldownMs > 0
        ? cooldownMs
        : ACCOUNT_REFRESH_COOLDOWN_MS;

    const now = Date.now();
    // Clock anomaly guard: if timestamp is significantly in the future (> 60s), treat as stale
    if (lastRefreshed > now + 60000) return true;

    return (now - lastRefreshed) >= effectiveCooldown;
}

/**
 * Filters a list of player tags down to only those whose cache is stale.
 *
 * @param {string[]} tags - Player tags to evaluate.
 * @param {number} [cooldownMs=ACCOUNT_REFRESH_COOLDOWN_MS] - Cooldown duration in milliseconds.
 * @returns {string[]} Filtered list of stale player tags.
 */
export function getStaleTagsForRefresh(tags, cooldownMs = ACCOUNT_REFRESH_COOLDOWN_MS) {
    if (!Array.isArray(tags)) return [];
    return tags.filter(tag => isPlayerRefreshStale(tag, cooldownMs));
}
