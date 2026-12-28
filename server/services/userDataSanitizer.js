const {
    SERVER_CONSTANTS,
    LAB_SCALING_TROOP_KEYS,
    VALID_LEAGUE_MODIFIERS,
    VALID_LANGUAGES
} = require('../constants.js');
const { compareVersions } = require('../utils/validation.js');
const { db } = require('./firebase.js');
const { resolveEmailDomain } = require('./alertDiagnostics.js');

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const MIN_VALID_TIMESTAMP_MS = Date.UTC(2025, 0, 1);
const MAX_PAST_SAVE_SKEW_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Parses an ISO string or epoch-millisecond number into a finite non-negative epoch timestamp.
 *
 * @param {any} val
 * @returns {number} Epoch milliseconds or NaN when malformed.
 */
function parseTimestampMs(val) {
    if (typeof val === 'number') {
        return Number.isFinite(val) && val >= 0 ? val : NaN;
    }
    if (typeof val === 'string') {
        const trimmed = val.trim();
        if (!trimmed) return NaN;
        const parsed = Date.parse(trimmed);
        return Number.isFinite(parsed) && parsed >= 0 ? parsed : NaN;
    }
    return NaN;
}

/**
 * Normalizes a CWL fetch timestamp (epoch ms or ISO-8601 string) into a canonical ISO-8601 string.
 * Drops malformed or pre-2025 values and clamps future-skewed timestamps.
 *
 * @param {any} val - Raw lastCwlFetchTime value.
 * @param {number} [nowMs=Date.now()] - Reference clock in ms.
 * @returns {string | null} Canonical ISO-8601 string, or null when invalid/unset.
 */
function sanitizeCwlFetchTime(val, nowMs = Date.now()) {
    const parsedMs = parseTimestampMs(val);
    if (!Number.isFinite(parsedMs) || parsedMs < MIN_VALID_TIMESTAMP_MS) {
        return null;
    }
    const clampedMs = Math.min(Math.trunc(parsedMs), nowMs + MAX_FUTURE_SKEW_MS);
    return new Date(clampedMs).toISOString();
}

/**
 * Returns true if a provided timestamp value is malformed, earlier than `minAllowedMs`,
 * or exceeds `maxAllowedMs`.
 *
 * @param {any} val - Raw client timestamp (ISO string or epoch ms).
 * @param {number} [maxAllowedMs=Date.now() + MAX_FUTURE_SKEW_MS] - Upper allowed epoch ms bound.
 * @param {number} [minAllowedMs=MIN_VALID_TIMESTAMP_MS] - Lower allowed epoch ms bound.
 * @returns {boolean} True when malformed or out of valid bounds.
 */
function isTimestampFutureSkewed(val, maxAllowedMs = Date.now() + MAX_FUTURE_SKEW_MS, minAllowedMs = MIN_VALID_TIMESTAMP_MS) {
    const ms = parseTimestampMs(val);
    return !Number.isFinite(ms) || ms > maxAllowedMs || ms < minAllowedMs;
}

/**
 * Checks whether an optional timestamp field is intentionally unset (nullish, empty, or numeric 0 sentinel).
 *
 * @param {any} val
 * @returns {boolean}
 */
function isUnsetTimestamp(val) {
    return val === undefined || val === null || val === '' || val === 0;
}

/**
 * Checks whether a single player payload contains malformed or future-skewed timestamps.
 *
 * @param {any} playerObj
 * @param {number} maxAllowedMs
 * @param {string} prefix
 * @returns {string | null} First offending field path, or null when valid.
 */
function findSkewedPlayerTimestampField(playerObj, maxAllowedMs, prefix = '') {
    if (!playerObj || typeof playerObj !== 'object' || Array.isArray(playerObj)) {
        return null;
    }
    if (!isUnsetTimestamp(playerObj.lastRefreshedAt)) {
        if (isTimestampFutureSkewed(playerObj.lastRefreshedAt, maxAllowedMs)) {
            return `${prefix}lastRefreshedAt`;
        }
    }
    if (playerObj.sliceTimestamps && typeof playerObj.sliceTimestamps === 'object' && !Array.isArray(playerObj.sliceTimestamps)) {
        for (const [sliceKey, tsVal] of Object.entries(playerObj.sliceTimestamps)) {
            if (isUnsetTimestamp(tsVal)) continue;
            if (isTimestampFutureSkewed(tsVal, maxAllowedMs)) {
                return `${prefix}sliceTimestamps.${sliceKey}`;
            }
        }
    }
    return null;
}

/**
 * Validates incoming client timestamps against server time + MAX_FUTURE_SKEW_MS.
 * Legitimate past/offline timestamps and unset `0` sentinels are allowed; malformed or skewed values are rejected.
 *
 * @param {Record<string, any>} payload
 * @param {{ nowMs?: number, scope?: 'save' | 'save-player' | 'preferences' }} [options={}]
 * @returns {{ valid: true } | { valid: false, field: string }}
 */
function validateClientClock(payload, { nowMs = Date.now(), scope = 'save' } = {}) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return { valid: true };
    }
    const maxAllowedMs = nowMs + MAX_FUTURE_SKEW_MS;

    if (scope === 'preferences') {
        if (!isUnsetTimestamp(payload.updatedAt)) {
            if (isTimestampFutureSkewed(payload.updatedAt, maxAllowedMs)) {
                return { valid: false, field: 'preferences.updatedAt' };
            }
        }
        return { valid: true };
    }

    if (scope === 'save-player') {
        const badField = findSkewedPlayerTimestampField(payload, maxAllowedMs, 'playerData.');
        return badField ? { valid: false, field: badField } : { valid: true };
    }

    if (payload.timestamp !== undefined && payload.timestamp !== null && payload.timestamp !== '') {
        const minSaveTimestampMs = Math.max(MIN_VALID_TIMESTAMP_MS, nowMs - MAX_PAST_SAVE_SKEW_MS);
        if (isTimestampFutureSkewed(payload.timestamp, maxAllowedMs, minSaveTimestampMs)) {
            return { valid: false, field: 'data.timestamp' };
        }
    }
    if (!isUnsetTimestamp(payload.savedPlayerTagsUpdatedAt)) {
        if (isTimestampFutureSkewed(payload.savedPlayerTagsUpdatedAt, maxAllowedMs)) {
            return { valid: false, field: 'data.savedPlayerTagsUpdatedAt' };
        }
    }
    if (payload.uiSettings && typeof payload.uiSettings === 'object' && !Array.isArray(payload.uiSettings)) {
        const uiUpdatedAt = payload.uiSettings.updatedAt;
        if (!isUnsetTimestamp(uiUpdatedAt)) {
            if (isTimestampFutureSkewed(uiUpdatedAt, maxAllowedMs)) {
                return { valid: false, field: 'data.uiSettings.updatedAt' };
            }
        }
    }
    if (payload.allPlayersData && typeof payload.allPlayersData === 'object' && !Array.isArray(payload.allPlayersData)) {
        for (const [tagKey, playerObj] of Object.entries(payload.allPlayersData)) {
            const badField = findSkewedPlayerTimestampField(playerObj, maxAllowedMs, `data.allPlayersData.${tagKey}.`);
            if (badField) {
                return { valid: false, field: badField };
            }
        }
    }

    return { valid: true };
}

/**
 * Self-heals stored root timestamps that were previously poisoned with a future or malformed value.
 *
 * @param {any} existingTimestamp
 * @param {number} [nowMs=Date.now()]
 * @returns {string} Valid ISO timestamp no later than `nowMs`.
 */
function resolveSafeStoredTimestamp(existingTimestamp, nowMs = Date.now()) {
    const parsed = parseTimestampMs(existingTimestamp);
    if (!Number.isFinite(parsed) || parsed > nowMs || parsed < MIN_VALID_TIMESTAMP_MS) {
        return new Date(nowMs).toISOString();
    }
    return typeof existingTimestamp === 'string' ? existingTimestamp : new Date(parsed).toISOString();
}

/**
 * Checks whether an object key is safe to assign onto a plain object.
 * @param {string} key
 * @returns {boolean}
 */
function isSafeKey(key) {
    return typeof key === 'string' && key.length > 0 && !UNSAFE_OBJECT_KEYS.has(key);
}

/**
 * Strips auto-placed calendar chips from dates.
 * @param {Record<string, Record<string, string[]>>} [dates]
 * @returns {Record<string, Record<string, string[]>>}
 */
function sanitizeCalendarDates(dates) {
    if (!dates || typeof dates !== 'object' || Array.isArray(dates)) return {};
    const cleanDates = {};
    for (const monthKey of Object.keys(dates)) {
        if (!isSafeKey(monthKey)) continue;
        const monthDays = dates[monthKey];
        if (!monthDays || typeof monthDays !== 'object' || Array.isArray(monthDays)) continue;
        const cleanDays = {};
        for (const dayKey of Object.keys(monthDays)) {
            if (!isSafeKey(dayKey)) continue;
            const chips = monthDays[dayKey];
            if (Array.isArray(chips)) {
                const cleanChips = chips.filter(id => typeof id === 'string' && !id.endsWith('-cal-auto'));
                if (cleanChips.length > 0) cleanDays[dayKey] = cleanChips;
            }
        }
        if (Object.keys(cleanDays).length > 0) cleanDates[monthKey] = cleanDays;
    }
    return cleanDates;
}

/**
 * Extracts a lowercase hostname from a URL or raw host header value.
 * @param {string} rawValue
 * @returns {string}
 */
function extractHostname(rawValue) {
    if (!rawValue || typeof rawValue !== 'string') return '';
    const trimmed = rawValue.trim();
    if (!trimmed) return '';
    try {
        const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
        return new URL(candidate).hostname.toLowerCase();
    } catch (_) {
        return '';
    }
}

/**
 * Checks whether a parsed hostname belongs to the legacy OreCalc domain.
 * @param {string} host
 * @returns {boolean}
 */
function isLegacyOreCalcHostname(host) {
    return host === 'orecalc.tech' ||
        host.endsWith('.orecalc.tech') ||
        host === 'orecalc-beta.pages.dev' ||
        host.endsWith('.orecalc-beta.pages.dev');
}

/**
 * Detects whether an incoming request originated from the legacy OreCalc domain.
 * @param {import('express').Request} req
 * @returns {boolean}
 */
function isLegacyOreCalcOrigin(req) {
    const originHost = extractHostname(String(req.headers.origin || ''));
    const refererHost = extractHostname(String(req.headers.referer || ''));
    const clientHost = extractHostname(String(req.headers['x-client-domain'] || ''));

    return isLegacyOreCalcHostname(originHost) ||
        isLegacyOreCalcHostname(refererHost) ||
        isLegacyOreCalcHostname(clientHost);
}

/**
 * Checks whether an account is restricted from being accessed on the legacy OreCalc domain.
 * @param {Record<string, any>|null|undefined} docData
 * @returns {boolean}
 */
function isRestrictedFromOreCalc(docData) {
    if (!docData) return false;
    return Boolean(
        docData.isMigratedToClashCalc ||
        docData.ownerAccount ||
        docData.authRequired
    );
}

/**
 * Sanitizes a player payload for Firestore persistence and retrieval.
 * @param {Record<string, any>} playerData
 * @returns {Record<string, any>}
 */
function sanitizePlayerData(playerData) {
    if (!playerData || typeof playerData !== 'object') return playerData;
    const clean = { ...playerData };
    if (clean.playerProfile && typeof clean.playerProfile === 'object') {
        const p = clean.playerProfile;
        const cleanTag = (typeof p.tag === 'string' ? p.tag : '').toUpperCase().replace(/^#+/, '');
        let spells = null;
        if (p.spells && typeof p.spells === 'object' && !Array.isArray(p.spells)) {
            spells = {
                lightning: Number(p.spells.lightning) || 1,
                earthquake: Number(p.spells.earthquake) || 1
            };
        } else if (Array.isArray(p.spells)) {
            let zapLvl = 1;
            let eqLvl = 1;
            for (const sp of p.spells) {
                if (!sp || typeof sp.name !== 'string' || !sp.name) continue;
                const spClean = sp.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
                if (spClean === 'lightning_spell' || spClean === 'lightning') zapLvl = Number(sp.level) || 1;
                else if (spClean === 'earthquake_spell' || spClean === 'earthquake') eqLvl = Number(sp.level) || 1;
            }
            spells = { lightning: zapLvl, earthquake: eqLvl };
        }

        const homeHeroes = Array.isArray(p.heroes)
            ? p.heroes.filter(h => h && (h.village === 'home' || !h.village))
            : [];
        const ownedHeroes = p.ownedHeroes && typeof p.ownedHeroes === 'object'
            ? p.ownedHeroes
            : Object.fromEntries(homeHeroes.map(h => [h.name, {
                level: h.level,
                maxLevel: h.maxLevel,
                equipment: h.equipment?.map(eq => ({ name: eq.name, level: eq.level })) || []
            }]));

        const homeEquipment = Array.isArray(p.heroEquipment)
            ? p.heroEquipment.filter(e => e && (e.village === 'home' || !e.village))
            : [];
        const ownedEquipment = p.ownedEquipment && typeof p.ownedEquipment === 'object'
            ? p.ownedEquipment
            : Object.fromEntries(homeEquipment.map(e => [e.name, e.level]));

        const labTroops = p.labTroops && typeof p.labTroops === 'object'
            ? p.labTroops
            : Object.fromEntries(
                (Array.isArray(p.troops) ? p.troops.filter(t => t && t.village === 'home') : [])
                    .filter(t => t?.name && LAB_SCALING_TROOP_KEYS[t.name])
                    .map(t => [LAB_SCALING_TROOP_KEYS[t.name], t.level])
            );

        const clan = p.clan ? {
            tag: p.clan.tag || '',
            name: p.clan.name || '',
            badgeUrls: {
                small: p.clan.badgeUrls?.small || '',
                medium: p.clan.badgeUrls?.medium || '',
                large: p.clan.badgeUrls?.large || ''
            }
        } : null;

        const leagueTier = p.leagueTier ? {
            id: p.leagueTier.id,
            name: p.leagueTier.name,
            iconUrls: {
                small: p.leagueTier.iconUrls?.small || '',
                large: p.leagueTier.iconUrls?.large || ''
            }
        } : (p.league ? {
            id: p.league.id,
            name: p.league.name,
            iconUrls: {
                small: p.league.iconUrls?.small || '',
                large: p.league.iconUrls?.large || ''
            }
        } : null);

        clean.playerProfile = {
            tag: cleanTag,
            name: p.name || cleanTag,
            townHallLevel: Number(p.townHallLevel) || 1,
            clanBadgeUrl: p.clanBadgeUrl || p.clan?.badgeUrls?.small || '',
            clan,
            role: p.role || null,
            leagueTier,
            trophies: Number(p.trophies) || 0,
            warStars: Number(p.warStars) || 0,
            ownedHeroes,
            ownedEquipment,
            labTroops: labTroops || {},
            spells: spells || { lightning: 1, earthquake: 1 }
        };
        if (p.clanWarStats) clean.playerProfile.clanWarStats = p.clanWarStats;
        if (p.cwlSeasons) clean.playerProfile.cwlSeasons = p.cwlSeasons;
        if (p.lastCwlFetchTime) {
            const cleanCwlFetchTime = sanitizeCwlFetchTime(p.lastCwlFetchTime);
            if (cleanCwlFetchTime) {
                clean.playerProfile.lastCwlFetchTime = cleanCwlFetchTime;
            }
        }
    }
    if (clean.planner?.calendar?.dates) {
        clean.planner = {
            ...clean.planner,
            calendar: {
                ...clean.planner.calendar,
                dates: sanitizeCalendarDates(clean.planner.calendar.dates)
            }
        };
    }
    if (clean.sliceTimestamps && typeof clean.sliceTimestamps === 'object' && !Array.isArray(clean.sliceTimestamps)) {
        const cleanTimestamps = {};
        const maxAllowedTs = Date.now() + MAX_FUTURE_SKEW_MS;
        for (const key of LWW_PLAYER_SLICES) {
            if (clean.sliceTimestamps[key] !== undefined) {
                const ts = Number(clean.sliceTimestamps[key]);
                if (Number.isFinite(ts) && ts >= 0) {
                    cleanTimestamps[key] = Math.min(Math.trunc(ts), maxAllowedTs);
                }
            }
        }
        clean.sliceTimestamps = cleanTimestamps;
    }
    return clean;
}

const LWW_PLAYER_SLICES = Object.freeze([
    'heroes',
    'storedOres',
    'income',
    'planner',
    'currency',
    'heroJourney'
]);

const PRESERVED_PLAYER_SLICES = Object.freeze([
    'heroes',
    'storedOres',
    'income',
    'planner',
    'currency',
    'onboardingTimestamp',
    'heroJourney'
]);

/**
 * Preserves existing Ore Calculator domain slices (heroes, income, storedOres, planner, etc.)
 * when a partial player payload (such as a standalone Hero Journey partition) is saved,
 * and enforces slice-level Last-Write-Wins (LWW) protection when sliceTimestamps are present.
 *
 * @param {Record<string, any>} sanitizedPlayer - Incoming sanitized player object.
 * @param {Record<string, any>|null|undefined} existingDocData - Existing Firestore player document data.
 * @returns {Record<string, any>} Merged player document preserving unprovided or newer domain slices.
 */
function preserveExistingPlayerSlices(sanitizedPlayer, existingDocData) {
    if (!sanitizedPlayer || typeof sanitizedPlayer !== 'object' || !existingDocData || typeof existingDocData !== 'object') {
        return sanitizedPlayer;
    }
    const existingTimestamps = (existingDocData.sliceTimestamps && typeof existingDocData.sliceTimestamps === 'object')
        ? existingDocData.sliceTimestamps
        : {};
    const incomingTimestamps = (sanitizedPlayer.sliceTimestamps && typeof sanitizedPlayer.sliceTimestamps === 'object')
        ? { ...sanitizedPlayer.sliceTimestamps }
        : {};
    let hasTimestampEntry = Object.keys(incomingTimestamps).length > 0;

    for (const sliceKey of PRESERVED_PLAYER_SLICES) {
        const existingSliceTs = Number(existingTimestamps[sliceKey]) || 0;
        const incomingSliceTs = Number(incomingTimestamps[sliceKey]) || 0;

        if (sanitizedPlayer[sliceKey] === undefined && existingDocData[sliceKey] !== undefined) {
            sanitizedPlayer[sliceKey] = existingDocData[sliceKey];
            if (existingSliceTs > 0 && LWW_PLAYER_SLICES.includes(sliceKey)) {
                incomingTimestamps[sliceKey] = existingSliceTs;
                hasTimestampEntry = true;
            }
        } else if (
            LWW_PLAYER_SLICES.includes(sliceKey) &&
            existingDocData[sliceKey] !== undefined &&
            existingSliceTs > incomingSliceTs
        ) {
            sanitizedPlayer[sliceKey] = existingDocData[sliceKey];
            incomingTimestamps[sliceKey] = existingSliceTs;
            hasTimestampEntry = true;
        }
    }

    if (hasTimestampEntry) {
        sanitizedPlayer.sliceTimestamps = incomingTimestamps;
    }

    if (typeof existingDocData.onboardingTimestamp === 'number') {
        const incomingOnboard = typeof sanitizedPlayer.onboardingTimestamp === 'number' ? sanitizedPlayer.onboardingTimestamp : 0;
        if (existingDocData.onboardingTimestamp > incomingOnboard) {
            sanitizedPlayer.onboardingTimestamp = existingDocData.onboardingTimestamp;
        }
    }

    if (typeof existingDocData.lastRefreshedAt === 'number' && Number.isFinite(existingDocData.lastRefreshedAt)) {
        const incomingRefresh = Number(sanitizedPlayer.lastRefreshedAt) || 0;
        if (existingDocData.lastRefreshedAt > incomingRefresh) {
            sanitizedPlayer.lastRefreshedAt = existingDocData.lastRefreshedAt;
        }
    }

    return sanitizedPlayer;
}

/**
 * Hydrates a sanitized playerProfile from the global playersCache collection when missing.
 *
 * @param {string} cleanedTag - Normalized tag without leading hash.
 * @param {string} logPrefix - Context label for error logging.
 * @returns {Promise<Record<string, any>|null>}
 */
async function hydratePlayerProfileFromCache(cleanedTag, logPrefix) {
    try {
        const cacheDoc = await db.collection('playersCache').doc(cleanedTag.toUpperCase()).get();
        if (cacheDoc.exists) {
            const cached = cacheDoc.data();
            if (cached && cached.playerData) {
                const healed = sanitizePlayerData({ playerProfile: cached.playerData });
                if (healed && healed.playerProfile) {
                    return healed.playerProfile;
                }
            }
        }
    } catch (e) {
        console.error(`[${logPrefix}] Failed to hydrate playerProfile for ${cleanedTag}:`, e);
    }
    return null;
}

/**
 * Sanitizes and whitelists user preferences.
 *
 * @param {Record<string, any>} prefs
 * @returns {Record<string, any>}
 */
function sanitizePreferences(prefs) {
    if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) return {};
    const sanitized = {};

    if (typeof prefs.theme === 'string' && ['dark', 'light', 'system'].includes(prefs.theme)) {
        sanitized.theme = prefs.theme;
    }
    if (typeof prefs.accentColor === 'string') {
        const allowedColors = ['blue', 'gold', 'purple', 'green', 'red', 'random'];
        if (allowedColors.includes(prefs.accentColor)) {
            sanitized.accentColor = prefs.accentColor;
        }
    }
    if (typeof prefs.language === 'string') {
        if (VALID_LANGUAGES.includes(prefs.language)) {
            sanitized.language = prefs.language;
        }
    }
    if (prefs.currency && typeof prefs.currency === 'object' && !Array.isArray(prefs.currency)) {
        /** @type {Record<string, Record<string, number>>} */
        const cleanGlobalPricing = {};
        if (prefs.currency.globalPricing && typeof prefs.currency.globalPricing === 'object' && !Array.isArray(prefs.currency.globalPricing)) {
            for (const [currKey, tierMap] of Object.entries(prefs.currency.globalPricing)) {
                if (!isSafeKey(currKey) || currKey.length > 5 || !tierMap || typeof tierMap !== 'object' || Array.isArray(tierMap)) continue;
                /** @type {Record<string, number>} */
                const cleanTiers = {};
                for (const [tierKey, priceVal] of Object.entries(tierMap)) {
                    if (!isSafeKey(tierKey) || tierKey.length > 32) continue;
                    const num = Number(priceVal);
                    if (Number.isFinite(num) && num >= 0) {
                        cleanTiers[tierKey] = num;
                    }
                }
                if (Object.keys(cleanTiers).length > 0) {
                    cleanGlobalPricing[currKey.toUpperCase()] = cleanTiers;
                }
            }
        }
        sanitized.currency = {
            code: typeof prefs.currency.code === 'string' ? prefs.currency.code.slice(0, 5).toUpperCase() : 'USD',
            ...(typeof prefs.currency.auto === 'boolean' ? { auto: prefs.currency.auto } : {}),
            ...(Object.keys(cleanGlobalPricing).length > 0 ? { globalPricing: cleanGlobalPricing } : {})
        };
    } else if (typeof prefs.currency === 'string') {
        sanitized.currency = { code: prefs.currency.slice(0, 5).toUpperCase() };
    }
    if (typeof prefs.cardLayout === 'string' && ['cozy', 'compact0', 'compact1', 'quilt'].includes(prefs.cardLayout)) {
        sanitized.cardLayout = prefs.cardLayout;
    }
    if (typeof prefs.summaryTimeframe === 'string' && ['daily', 'weekly', 'monthly', 'bimonthly'].includes(prefs.summaryTimeframe)) {
        sanitized.summaryTimeframe = prefs.summaryTimeframe;
    }
    if (typeof prefs.leagueModifier === 'string' && VALID_LEAGUE_MODIFIERS.includes(prefs.leagueModifier)) {
        sanitized.leagueModifier = prefs.leagueModifier;
    }
    if (typeof prefs.equipmentLevelMode === 'string' && ['readonly', 'button', 'input'].includes(prefs.equipmentLevelMode)) {
        sanitized.equipmentLevelMode = prefs.equipmentLevelMode;
    }
    if (typeof prefs.startupRoute === 'string' && /^\/[a-zA-Z0-9_\/-]{0,64}$/.test(prefs.startupRoute)) {
        sanitized.startupRoute = prefs.startupRoute;
    }
    const booleanFields = [
        'enableLevelInput',
        'hideMaxedEquipment',
        'hideLockedEquipment',
        'hideProfileStats',
        'cloudSync',
        'screenWakeLock',
        'hapticsEnabled',
        'currencyAuto'
    ];
    for (const field of booleanFields) {
        if (typeof prefs[field] === 'boolean') {
            sanitized[field] = prefs[field];
        }
    }
    if (Array.isArray(prefs.settingsCardOrder)) {
        sanitized.settingsCardOrder = prefs.settingsCardOrder.filter(item => typeof item === 'string').slice(0, 20);
    }
    const ALLOWED_HEROES = ['barbarianKing', 'archerQueen', 'grandWarden', 'royalChampion', 'minionPrince', 'dragonDuke'];
    if (Array.isArray(prefs.heroOrder)) {
        const cleanedHeroes = prefs.heroOrder
            .filter(item => typeof item === 'string' && ALLOWED_HEROES.includes(item));
        if (cleanedHeroes.length > 0) {
            sanitized.heroOrder = [...new Set(cleanedHeroes)].slice(0, 20);
        }
    }
    if (prefs.uiTimestamps && typeof prefs.uiTimestamps === 'object' && !Array.isArray(prefs.uiTimestamps)) {
        sanitized.uiTimestamps = {};
        let count = 0;
        for (const [key, val] of Object.entries(prefs.uiTimestamps)) {
            if (!isSafeKey(key) || key.length > 64 || count >= 50) continue;
            if (typeof val === 'number' || typeof val === 'string') {
                sanitized.uiTimestamps[key] = val;
                count++;
            }
        }
    }
    if (typeof prefs.stateResetEpoch === 'number') {
        sanitized.stateResetEpoch = prefs.stateResetEpoch;
    }
    if (typeof prefs.updatedAt === 'number' && Number.isFinite(prefs.updatedAt) && prefs.updatedAt >= 0) {
        sanitized.updatedAt = Math.min(Math.trunc(prefs.updatedAt), Date.now() + MAX_FUTURE_SKEW_MS);
    }
    return sanitized;
}

const PRESERVED_IF_OMITTED_UI_KEYS = [
    'theme',
    'accentColor',
    'language',
    'heroOrder',
    'currencyAuto',
    'cardLayout',
    'settingsCardOrder',
    'startupRoute',
    'summaryTimeframe',
    'leagueModifier',
    'equipmentLevelMode',
    'enableLevelInput',
    'hideMaxedEquipment',
    'hideLockedEquipment',
    'hideProfileStats',
    'cloudSync',
    'screenWakeLock',
    'hapticsEnabled',
    'uiTimestamps',
    'stateResetEpoch'
];

/**
 * Sanitizes incoming UI settings and applies LWW merge against existing stored preferences,
 * preserving stored cross-platform keys if omitted by client while allowing explicit
 * globalPricing resets.
 *
 * @param {any} incomingPrefs
 * @param {any} existingUiSettings
 * @returns {Record<string, any>}
 */
function mergeIncomingUiSettings(incomingPrefs, existingUiSettings) {
    let merged = sanitizePreferences(incomingPrefs);
    if (existingUiSettings && typeof existingUiSettings === 'object') {
        const existingUiTs = Number(existingUiSettings.updatedAt) || 0;
        const incomingUiTs = Number(merged.updatedAt) || 0;
        if (existingUiTs > incomingUiTs) {
            merged = { ...existingUiSettings };
            delete merged.saveError;
        } else {
            const existingSanitized = sanitizePreferences(existingUiSettings);
            for (const key of PRESERVED_IF_OMITTED_UI_KEYS) {
                if (merged[key] === undefined && existingSanitized[key] !== undefined) {
                    merged[key] = existingSanitized[key];
                }
            }
            if (merged.currency === undefined && existingSanitized.currency !== undefined) {
                merged.currency = existingSanitized.currency;
            } else if (
                merged.currency &&
                merged.currency.auto === undefined &&
                existingSanitized.currency?.auto !== undefined
            ) {
                merged.currency = { ...merged.currency, auto: existingSanitized.currency.auto };
            }
        }
    }
    return merged;
}

/**
 * Enforces that the client request meets the minimum supported application version.
 * Checks x-app-version header first, falling back to body payload version.
 * Rejects outdated versions with HTTP 426 Upgrade Required.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function requireMinAppVersion(req, res, next) {
    const clientVersion = String(
        req.headers['x-app-version'] ||
        req.body?.data?.appVersion ||
        req.body?.appVersion ||
        '1.0.0'
    );
    if (compareVersions(clientVersion, SERVER_CONSTANTS.MIN_SUPPORTED_APP_VERSION) < 0) {
        return res.status(426).json({
            reason: 'updateRequired',
            message: `Application version ${SERVER_CONSTANTS.MIN_SUPPORTED_APP_VERSION} or higher is required. Please update or reload the app.`
        });
    }
    next();
}

/**
 * Dispatches a legal/compliance notification email when a user account is deleted.
 *
 * @param {string} userId
 * @param {import('express').Request} req
 * @returns {Promise<boolean>}
 */
async function sendAccountDeletionNotice(userId, req) {
    if (!process.env.SMTP_USER || !process.env.SMTP_HOST) return false;
    try {
        const nodemailer = require('nodemailer');
        const transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port: parseInt(process.env.SMTP_PORT || '587', 10),
            secure: process.env.SMTP_SECURE === 'true',
            auth: {
                user: process.env.SMTP_USER,
                pass: process.env.SMTP_PASS
            }
        });

        const domain = resolveEmailDomain('', req.headers.host, req.headers.origin);
        const shortUserId = userId ? userId.substring(0, 8) : 'anon';

        const mailOptions = {
            from: `"ClashCalc System" <${process.env.EMAIL_FROM || 'noreply@clashcalc.com'}>`,
            to: process.env.RECIPIENT_EMAIL_LEGAL || 'legal@clashcalc.com',
            subject: `[${domain}] Account Deletion: User ${shortUserId}`,
            text: [
                'Account Deletion Confirmation',
                '',
                `Env: ${domain}`,
                `User ID: ${userId}`,
                `Time: ${new Date().toISOString()}`,
                '',
                'Deleted from userStates and locked in deletedUuids.'
            ].join('\n')
        };

        await transporter.sendMail(mailOptions);
        console.log(`[DELETION] Notification email sent successfully for UserID: ${userId}`);
        return true;
    } catch (mailError) {
        console.error('[DELETION] Failed to send notification email:', mailError);
        return false;
    }
}

module.exports = {
    MAX_FUTURE_SKEW_MS,
    MIN_VALID_TIMESTAMP_MS,
    MAX_PAST_SAVE_SKEW_MS,
    isTimestampFutureSkewed,
    validateClientClock,
    resolveSafeStoredTimestamp,
    isLegacyOreCalcOrigin,
    isRestrictedFromOreCalc,
    sanitizePlayerData,
    preserveExistingPlayerSlices,
    hydratePlayerProfileFromCache,
    sanitizePreferences,
    mergeIncomingUiSettings,
    requireMinAppVersion,
    sendAccountDeletionNotice
};
