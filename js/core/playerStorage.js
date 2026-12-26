/**
 * Player Profile Partition Operations and Multi-Account Storage Manager.
 * Tier 3: Core Service (Player Profile Storage).
 */

import { MAX_SAVED_PLAYERS, MAX_TOWN_HALL } from './constants.js';
import {
    DEFAULT_CUSTOM_CHIP_SETTINGS,
    getDefaultPlayerState as initializeDefaultPlayerState,
    state
} from './state.js';
import { safeJsonParse } from '../utils/jsonUtils.js';
import { calculateAutoPredictUpdate } from '../domain/equipment/storedOresPredictionDomain.js';
import {
    CANONICAL_PLAYER_PREFIX,
    PLAYER_PREFIX,
    CANONICAL_PLAYER_TAGS_KEY,
    PLAYER_TAGS_KEY,
    getActivePlayerPrefix,
    getActivePlayerTagsKey,
    getPlayerStorageKey,
    getStorageItem,
    normalizePlayerTag,
    formatDisplayTag,
    isClashCalcHost,
    getActiveUserId,
    rotateActiveUserId
} from './storageKeys.js';
import { sanitizePlayerProfile } from './playerStorageSanitizer.js';
import { toCamelCase } from '../utils/stringUtils.js';
import { persistStoredAppSettings, saveState } from './localStorageManager.js';
import { cancelCloudSaveTimer } from './stateManager.js';
import { cancelPreferencesSaveTimer, triggerCloudSave } from '../services/cloudSaveService.js';
import { deleteUserData } from '../services/apiService.js';
import { syncPlayerTagToUrl } from './playerUrlRouter.js';
import {
    cleanupRemovedStarBonusState,
    migrateLegacyShopOffersState,
    normalizeHeroesState,
    migrateHeroesToKeys
} from './stateCleanup.js';
import { heroData } from '../data/heroData.js';
import { heroMaxLevelsPerTH } from '../data/heroJourneyData.js';

/**
 * Deletes a player profile partition from memory and localStorage disk.
 *
 * @param {string} playerTagToDelete - Tag of player to remove.
 */
export function removePlayerTag(playerTagToDelete) {
    const cleanTag = normalizePlayerTag(playerTagToDelete);
    if (!cleanTag || cleanTag === 'DEFAULT0') {
        if (cleanTag === 'DEFAULT0') {
            console.warn('Attempted to delete DEFAULT0. This tag cannot be removed.');
        }
        return;
    }
    try {
        const tagsKey = getActivePlayerTagsKey();
        const rawTags = localStorage.getItem(tagsKey);
        const list = safeJsonParse(rawTags, []);
        let isLastPlayer = false;
        if (Array.isArray(list)) {
            const pruned = list.map(normalizePlayerTag).filter(tag => tag && tag !== cleanTag && tag !== 'DEFAULT0');
            isLastPlayer = pruned.length === 0;
            localStorage.setItem(tagsKey, JSON.stringify(isLastPlayer ? ['DEFAULT0'] : pruned));
            if (typeof document !== 'undefined' && document?.documentElement?.classList) {
                if (isLastPlayer) {
                    document.documentElement.classList.remove('has-player');
                } else {
                    document.documentElement.classList.add('has-player');
                }
            }
        }

        // Purge player partitions and sub-partitions from disk
        localStorage.removeItem(getPlayerStorageKey(cleanTag, CANONICAL_PLAYER_PREFIX));
        localStorage.removeItem(getPlayerStorageKey(cleanTag, PLAYER_PREFIX));
        localStorage.removeItem(`${CANONICAL_PLAYER_PREFIX}#${cleanTag}`);
        localStorage.removeItem(`${PLAYER_PREFIX}#${cleanTag}`);
        localStorage.removeItem(`clashCalc_planner_${cleanTag}`);
        localStorage.removeItem(`oreCalc_planner_${cleanTag}`);
        localStorage.removeItem(`clashCalc_history_${cleanTag}`);
        localStorage.removeItem(`oreCalc_history_${cleanTag}`);

        try {
            const dmgRaw = localStorage.getItem('clashCalc_damageCalcState');
            if (dmgRaw) {
                const dmgParsed = safeJsonParse(dmgRaw, null);
                if (dmgParsed && dmgParsed.activeTag === cleanTag) {
                    const fallbackTag = (Array.isArray(state?.savedPlayerTags) ? state.savedPlayerTags.find(t => {
                        const n = normalizePlayerTag(t);
                        return n && n !== cleanTag && n !== 'DEFAULT0';
                    }) : null) || (Array.isArray(list) ? list.find(t => {
                        const n = normalizePlayerTag(t);
                        return n && n !== cleanTag && n !== 'DEFAULT0';
                    }) : null) || null;
                    dmgParsed.activeTag = fallbackTag ? normalizePlayerTag(fallbackTag) : null;
                    localStorage.setItem('clashCalc_damageCalcState', JSON.stringify(dmgParsed));
                }
            }
        } catch (_) {}

        // Synchronize in-memory monolithic state if present
        if (state.allPlayersData) {
            const wasActive = normalizePlayerTag(state.savedPlayerTags[0]) === cleanTag;

            delete state.allPlayersData[cleanTag];
            delete state.allPlayersData[playerTagToDelete];
            state.savedPlayerTags = state.savedPlayerTags
                .map(normalizePlayerTag)
                .filter(tag => tag !== cleanTag);
            state.savedPlayerTagsUpdatedAt = Date.now();

            if (state.savedPlayerTags.length === 0) {
                // Last remaining player deleted: re-seed DEFAULT0
                state.savedPlayerTags = ['DEFAULT0'];
                const defaultGuestState = initializeDefaultPlayerState();
                state.allPlayersData['DEFAULT0'] = defaultGuestState;
                state.heroes = defaultGuestState.heroes;
                state.storedOres = defaultGuestState.storedOres;
                state.income = defaultGuestState.income;
                state.planner = defaultGuestState.planner;
                state.playerProfile = null;
                state.heroJourney = defaultGuestState.heroJourney || { acceleratedRewards: false };
                state.sliceTimestamps = defaultGuestState.sliceTimestamps ? { ...defaultGuestState.sliceTimestamps } : {};
                if (state.uiSettings && defaultGuestState.currency?.code) {
                    state.uiSettings.currency = { code: defaultGuestState.currency.code };
                }
                localStorage.setItem(getPlayerStorageKey('DEFAULT0'), JSON.stringify(defaultGuestState));
            } else if (wasActive) {
                const nextTag = state.savedPlayerTags[0];
                const nextData = nextTag ? (state.allPlayersData[nextTag] || state.allPlayersData[normalizePlayerTag(nextTag)]) : null;

                const fallback = nextData || initializeDefaultPlayerState();
                state.heroes = fallback.heroes || {};
                state.storedOres = fallback.storedOres || {};
                state.income = fallback.income || {};
                state.planner = fallback.planner || {};
                state.heroJourney = fallback.heroJourney || { acceleratedRewards: false };
                state.playerProfile = fallback.playerProfile || null;
                state.onboardingTimestamp = fallback.onboardingTimestamp ?? null;
                state.sliceTimestamps = fallback.sliceTimestamps ? { ...fallback.sliceTimestamps } : {};
                if (state.uiSettings && fallback.currency?.code) {
                    state.uiSettings.currency = { code: fallback.currency.code };
                }
            }

            saveState(state, true);
        } else if (isLastPlayer) {
            const defaultKey = getPlayerStorageKey('DEFAULT0');
            if (!localStorage.getItem(defaultKey)) {
                localStorage.setItem(defaultKey, JSON.stringify(initializeDefaultPlayerState()));
            }
        }

        // Defuse cloud timers, rotate UUID, and strip URL when the last player is removed
        if (isLastPlayer) {
            cancelCloudSaveTimer();
            cancelPreferencesSaveTimer();
            syncPlayerTagToUrl(null);

            const isAuthed = typeof localStorage !== 'undefined' && Boolean(localStorage.getItem('clashCalc_authToken') && localStorage.getItem('clashCalc_username'));
            if (!isAuthed) {
                const oldUserId = getActiveUserId(false);
                if (oldUserId) {
                    deleteUserData(oldUserId).catch(() => {});
                }
                rotateActiveUserId();
            } else {
                triggerCloudSave({ silent: true }).catch(() => {});
            }
        } else {
            const isAuthed = typeof localStorage !== 'undefined' && Boolean(localStorage.getItem('clashCalc_authToken') && localStorage.getItem('clashCalc_username'));
            const shouldSync = isAuthed || state.uiSettings?.cloudSync !== false;
            if (shouldSync) {
                triggerCloudSave({ silent: true }).catch(() => {});
            }
        }
    } catch (error) {
        console.error(`Could not delete data for player ${playerTagToDelete} from localStorage`, error);
    }
}

/**
 * Retrieves partitioned player state from memory or disk.
 * @param {string} playerTag - Normalized player tag identifier.
 * @returns {Partial<import('./types.js').PlayerData> | null} Player state or null.
 */
export function loadPlayerData(playerTag) {
    if (!playerTag) return null;
    const cleanTag = normalizePlayerTag(playerTag);
    let playerState = (state.allPlayersData && (state.allPlayersData[cleanTag] || state.allPlayersData[playerTag])) || null;

    if (!playerState || !playerState.heroes) {
        const activePrefix = getActivePlayerPrefix();
        const inactivePrefix = isClashCalcHost() ? PLAYER_PREFIX : CANONICAL_PLAYER_PREFIX;
        const primaryKey = getPlayerStorageKey(cleanTag, activePrefix);
        const fallbackKey = getPlayerStorageKey(cleanTag, inactivePrefix);
        let playerStr = localStorage.getItem(primaryKey) || localStorage.getItem(fallbackKey);
        if (!playerStr && cleanTag !== 'DEFAULT0') {
            const legacyKey1 = `${activePrefix}#${cleanTag}`;
            const legacyKey2 = `${inactivePrefix}#${cleanTag}`;
            playerStr = localStorage.getItem(legacyKey1) || localStorage.getItem(legacyKey2);
            if (playerStr) {
                try {
                    localStorage.setItem(primaryKey, playerStr);
                    localStorage.removeItem(legacyKey1);
                    localStorage.removeItem(legacyKey2);
                } catch (e) {}
            }
        }
        const diskPlayer = safeJsonParse(playerStr, null);
        if (diskPlayer) {
            playerState = playerState ? { ...diskPlayer, ...playerState } : diskPlayer;
        }
    }

    if (playerState) {
        const isGuest = cleanTag === 'DEFAULT0';
        const defaultState = initializeDefaultPlayerState();
        // Handle migration/fallback for nested currency
        let currencyCode = 'USD';
        /** @type {Record<string, any>} */
        let globalPricing = {};

        if (playerState.currency && typeof playerState.currency === 'object') {
            currencyCode = playerState.currency.code || 'USD';
            globalPricing = playerState.currency.globalPricing || {};
        } else {
            currencyCode = playerState.currency !== undefined ? playerState.currency : (state.uiSettings?.currency?.code || 'USD');
        }

        const rawProfile = playerState.playerProfile || null;
        const isProfileMatch = !rawProfile?.tag || isGuest || normalizePlayerTag(rawProfile.tag) === cleanTag;
        const resolvedProfile = isProfileMatch ? rawProfile : null;

        if (playerState.heroes) {
            normalizeHeroesState(playerState.heroes);
        }

        if (playerState.income?.starBonus?.league) {
            delete playerState.income.starBonus.league;
        }
        cleanupRemovedStarBonusState(playerState, DEFAULT_CUSTOM_CHIP_SETTINGS.starBonus);
        migrateLegacyShopOffersState(playerState);

        return {
            heroes: playerState.heroes || (isGuest ? defaultState.heroes : undefined),
            storedOres: playerState.storedOres || (isGuest ? defaultState.storedOres : undefined),
            income: playerState.income || (isGuest ? defaultState.income : undefined),
            planner: playerState.planner || (isGuest ? defaultState.planner : undefined),
            heroJourney: playerState.heroJourney || (isGuest ? defaultState.heroJourney : undefined),
            playerProfile: resolvedProfile,
            onboardingTimestamp: typeof playerState.onboardingTimestamp === 'number' ? playerState.onboardingTimestamp : null,
            currency: {
                code: currencyCode,
                globalPricing: globalPricing
            }
        };
    }
    return null;
}

/**
 * Updates player tag ordering in memory and localStorage.
 * @param {string} playerTag - Normalized player tag to prioritize.
 * @param {{ skipSave?: boolean }} [options={}]
 */
export function updateSavedPlayerTags(playerTag, { skipSave = false } = {}) {
    const cleanTag = normalizePlayerTag(playerTag);
    if (!cleanTag) return;
    if (!state.allPlayersData || typeof state.allPlayersData !== 'object') {
        state.allPlayersData = {};
    }
    if (!Array.isArray(state.savedPlayerTags)) {
        state.savedPlayerTags = [];
    }
    try {
        if (cleanTag !== 'DEFAULT0') {
            if (typeof document !== 'undefined' && document?.documentElement?.classList) {
                document.documentElement.classList.add('has-player');
            }
            state.savedPlayerTags = state.savedPlayerTags
                .map(normalizePlayerTag)
                .filter(tag => tag !== 'DEFAULT0');
            if (state.allPlayersData['DEFAULT0']) {
                delete state.allPlayersData['DEFAULT0'];
            }
            try {
                localStorage.removeItem(getPlayerStorageKey('DEFAULT0', CANONICAL_PLAYER_PREFIX));
                localStorage.removeItem(getPlayerStorageKey('DEFAULT0', PLAYER_PREFIX));
            } catch (e) {}
        }

        state.savedPlayerTags = state.savedPlayerTags
            .map(normalizePlayerTag)
            .filter(tag => tag !== cleanTag);
        state.savedPlayerTags.unshift(cleanTag);
        if (state.savedPlayerTags.length > MAX_SAVED_PLAYERS) {
            const poppedTag = state.savedPlayerTags.pop();
            if (poppedTag) {
                const cleanPopped = normalizePlayerTag(poppedTag);
                delete state.allPlayersData[cleanPopped];
                delete state.allPlayersData[poppedTag];
                localStorage.removeItem(getPlayerStorageKey(cleanPopped, CANONICAL_PLAYER_PREFIX));
                localStorage.removeItem(getPlayerStorageKey(cleanPopped, PLAYER_PREFIX));
                localStorage.removeItem(`${CANONICAL_PLAYER_PREFIX}#${cleanPopped}`);
                localStorage.removeItem(`${PLAYER_PREFIX}#${cleanPopped}`);
            }
        }
        if (!skipSave) {
            saveState(state, true);
        }
    } catch (error) {
        console.error(`Could not update saved player tags for ${playerTag} in localStorage`, error);
    }
}

/**
 * Updates or sets a player profile partition into memory and localStorage.
 * @param {string} playerTag - Normalized player tag identifier.
 * @param {any} playerState - Player data payload.
 */
export function updateAllPlayersData(playerTag, playerState) {
    const cleanTag = normalizePlayerTag(playerTag);
    if (!state.allPlayersData || typeof state.allPlayersData !== 'object') {
        state.allPlayersData = {};
    }
    if (!Array.isArray(state.savedPlayerTags)) {
        state.savedPlayerTags = [];
    }
    try {
        state.allPlayersData[cleanTag] = playerState;
        let storagePayload = playerState;
        if (playerState?.planner?.calendar) {
            const cleanCalendar = { ...playerState.planner.calendar };
            delete cleanCalendar.isHydrated;
            delete cleanCalendar.isDirty;
            storagePayload = {
                ...playerState,
                planner: {
                    ...playerState.planner,
                    calendar: cleanCalendar
                }
            };
        }
        const targetPrefix = getActivePlayerPrefix();
        const inactivePrefix = isClashCalcHost() ? PLAYER_PREFIX : CANONICAL_PLAYER_PREFIX;
        localStorage.setItem(getPlayerStorageKey(cleanTag, targetPrefix), JSON.stringify(storagePayload));
        localStorage.removeItem(getPlayerStorageKey(cleanTag, inactivePrefix));
        localStorage.removeItem(`${PLAYER_PREFIX}#${cleanTag}`);
        localStorage.removeItem(`${CANONICAL_PLAYER_PREFIX}#${cleanTag}`);

        const newAllPlayersData = {};
        const tagsToRemove = [];
        let count = 0;

        for (const tag of state.savedPlayerTags) {
            const clean = normalizePlayerTag(tag);
            if (state.allPlayersData[clean] && count < MAX_SAVED_PLAYERS) {
                newAllPlayersData[clean] = state.allPlayersData[clean];
                count++;
            } else {
                tagsToRemove.push(clean);
            }
        }

        state.allPlayersData = newAllPlayersData;
        for (const tag of tagsToRemove) {
            const clean = normalizePlayerTag(tag);
            localStorage.removeItem(getPlayerStorageKey(clean, CANONICAL_PLAYER_PREFIX));
            localStorage.removeItem(getPlayerStorageKey(clean, PLAYER_PREFIX));
            localStorage.removeItem(`${CANONICAL_PLAYER_PREFIX}#${clean}`);
            localStorage.removeItem(`${PLAYER_PREFIX}#${clean}`);
        }

        saveState(state, true);
    } catch (error) {
        console.error(`Could not update all players data for ${playerTag} in localStorage`, error);
    }
}

/**
 * Returns clean list of saved player tags from state or localStorage.
 * @returns {string[]} Clean saved player tags.
 */
export function getSavedPlayerTagsList() {
    if (state && Array.isArray(state.savedPlayerTags) && state.savedPlayerTags.length > 0) {
        const realTags = state.savedPlayerTags.map(normalizePlayerTag).filter(t => t && t !== 'DEFAULT0');
        if (realTags.length > 0) {
            return realTags;
        }
    }
    try {
        const str = getStorageItem(CANONICAL_PLAYER_TAGS_KEY, PLAYER_TAGS_KEY);
        const list = safeJsonParse(str, []);
        if (Array.isArray(list)) {
            return list.map(normalizePlayerTag).filter(t => t && t !== 'DEFAULT0');
        }
    } catch {}
    return [];
}

/**
 * @typedef {Object} SavedProfileSummary
 * @property {string} tag
 * @property {string} cleanTag
 * @property {string} name
 * @property {number} townHallLevel
 * @property {number} trophies
 * @property {any} [cachedData]
 * @property {any} [heroJourney]
 * @property {number} [lastRefreshedAt]
 */

/**
 * Infers a reasonable Town Hall level fallback from partition heroes or war settings
 * when a structured player profile snapshot is absent or missing townHallLevel.
 *
 * @param {Record<string, any> | null} playerData
 * @returns {number} Inferred Town Hall level (defaults to MAX_TOWN_HALL).
 */
export function inferTownHallLevel(playerData) {
    if (!playerData) return MAX_TOWN_HALL;

    let inferredHeroTH = 0;
    const heroes = playerData.heroes;
    if (heroes && typeof heroes === 'object') {
        for (const heroKey in heroData) {
            const heroInfo = heroData[heroKey];
            const heroEntry = heroes[heroKey] ?? heroes[heroInfo.name];
            if (!heroEntry || heroEntry.enabled === false) continue;

            const thCaps = heroMaxLevelsPerTH[heroKey];
            if (!thCaps) continue;

            const sortedTHs = Object.keys(thCaps).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
            if (sortedTHs.length === 0) continue;

            const level = Number(heroEntry.level) || 1;
            const requiredTH = sortedTHs.find(th => thCaps[th] >= level) ?? sortedTHs.at(-1) ?? 0;
            if (requiredTH > inferredHeroTH) {
                inferredHeroTH = requiredTH;
            }
        }
    }

    const warThRaw = Number(playerData.income?.clanWar?.warPerformance?.thLevel);
    const validWarTH = (warThRaw >= 1 && warThRaw <= MAX_TOWN_HALL) ? warThRaw : 0;
    const resolvedTH = Math.max(inferredHeroTH, validWarTH);
    return resolvedTH > 0 ? Math.min(MAX_TOWN_HALL, resolvedTH) : MAX_TOWN_HALL;
}

/**
 * Retrieves list of saved player profile summaries from localStorage or in-memory state.
 * @returns {SavedProfileSummary[]} Array of saved profiles.
 */
export function getSavedProfiles() {
    try {
        const tagsStr = getStorageItem(CANONICAL_PLAYER_TAGS_KEY, PLAYER_TAGS_KEY);
        const tags = safeJsonParse(tagsStr, []);
        let tagList = Array.isArray(tags) ? [...tags] : [];
        if (tagList.length === 0 && state && Array.isArray(state.savedPlayerTags) && state.savedPlayerTags.length > 0) {
            tagList = state.savedPlayerTags.filter(t => t && t !== 'DEFAULT0');
        }
        const seenTags = new Set();
        const summaries = [];
        const orphanedTags = [];
        for (const rawTag of tagList) {
            if (!rawTag || rawTag === 'DEFAULT0') continue;
            const cleanTag = normalizePlayerTag(rawTag);
            if (!cleanTag || cleanTag === 'DEFAULT0' || seenTags.has(cleanTag)) continue;
            seenTags.add(cleanTag);

            const activeKey = getPlayerStorageKey(cleanTag);
            let playerStr = localStorage.getItem(activeKey);
            if (!playerStr) {
                const fallbackKey = isClashCalcHost()
                    ? getPlayerStorageKey(cleanTag, PLAYER_PREFIX)
                    : getPlayerStorageKey(cleanTag, CANONICAL_PLAYER_PREFIX);
                playerStr = localStorage.getItem(fallbackKey);
                if (!playerStr) {
                    const legacyHashKey = `${PLAYER_PREFIX}#${cleanTag}`;
                    playerStr = localStorage.getItem(legacyHashKey);
                    if (playerStr) {
                        try {
                            localStorage.setItem(activeKey, playerStr);
                            localStorage.removeItem(legacyHashKey);
                        } catch {}
                    }
                }
            }
            const playerData = safeJsonParse(playerStr, null) || (state?.allPlayersData && (state.allPlayersData[cleanTag] || state.allPlayersData[rawTag])) || null;
            const rawProfile = playerData?.playerProfile || playerData?.playerData || null;
            const isMismatch = Boolean(rawProfile?.tag && normalizePlayerTag(rawProfile.tag) !== cleanTag);
            const profile = isMismatch ? null : rawProfile;

            // If neither partition state nor profile exists, skip dummy skeleton creation and prune orphan
            if (!playerData && !profile) {
                orphanedTags.push(cleanTag);
                continue;
            }

            summaries.push({
                tag: formatDisplayTag(cleanTag),
                cleanTag,
                name: profile?.name || formatDisplayTag(cleanTag),
                townHallLevel: Number(profile?.townHallLevel) || inferTownHallLevel(playerData),
                trophies: Number(profile?.trophies) || 0,
                cachedData: profile || null,
                heroJourney: playerData?.heroJourney || null,
                lastRefreshedAt: Number(playerData?.lastRefreshedAt) || 0
            });
        }

        if (orphanedTags.length > 0) {
            const tagsKey = getActivePlayerTagsKey();
            const rawTags = localStorage.getItem(tagsKey);
            const list = safeJsonParse(rawTags, []);
            if (Array.isArray(list)) {
                const pruned = list.filter(t => !orphanedTags.includes(normalizePlayerTag(t)));
                localStorage.setItem(tagsKey, JSON.stringify(pruned.length > 0 ? pruned : ['DEFAULT0']));
            }
            if (state && Array.isArray(state.savedPlayerTags)) {
                state.savedPlayerTags = state.savedPlayerTags.filter(t => !orphanedTags.includes(normalizePlayerTag(t)));
            }
        }

        return summaries;
    } catch {
        return [];
    }
}

/**
 * Persists freshly fetched player data into local storage and updates saved player tags.
 * Ensures the stored partition is a complete canonical structure containing heroes,
 * storedOres, income, planner, heroJourney, and playerProfile to prevent loadState wipeouts.
 *
 * @param {any} data - Raw player API response object.
 * @param {boolean} [updateOrder=true] - Whether to move this tag to the beginning of saved tags.
 * @returns {string} Normalized clean server tag.
 */
export function savePlayerProfileToStorage(data, updateOrder = true) {
    if (!data || !data.tag) return '';
    const serverTag = normalizePlayerTag(data.tag);
    if (!serverTag || serverTag === 'DEFAULT0') return '';

    const activePrefix = getActivePlayerPrefix();
    const inactivePrefix = isClashCalcHost() ? PLAYER_PREFIX : CANONICAL_PLAYER_PREFIX;
    const canonicalKey = getPlayerStorageKey(serverTag, activePrefix);
    const fallbackKey = getPlayerStorageKey(serverTag, inactivePrefix);
    const existingStr = localStorage.getItem(canonicalKey) || localStorage.getItem(fallbackKey);
    const existing = safeJsonParse(existingStr, null);
    const partition = (existing && typeof existing === 'object')
        ? { ...initializeDefaultPlayerState(), ...existing }
        : initializeDefaultPlayerState();
    if (!partition.heroes || typeof partition.heroes !== 'object') {
        partition.heroes = initializeDefaultPlayerState().heroes;
    }

    const homeHeroes = data.heroes?.filter(h => h.village === 'home' || !h.village) || [];

    partition.lastRefreshedAt = Date.now();
    const sanitizedProfile = sanitizePlayerProfile(data);
    if (sanitizedProfile && existing?.playerProfile && existing.playerProfile.clan?.tag === sanitizedProfile.clan?.tag) {
        if (!sanitizedProfile.clanWarStats && existing.playerProfile.clanWarStats) {
            sanitizedProfile.clanWarStats = existing.playerProfile.clanWarStats;
        }
        if (!sanitizedProfile.cwlSeasons && existing.playerProfile.cwlSeasons) {
            sanitizedProfile.cwlSeasons = existing.playerProfile.cwlSeasons;
        }
        if (!sanitizedProfile.lastCwlFetchTime && existing.playerProfile.lastCwlFetchTime) {
            sanitizedProfile.lastCwlFetchTime = existing.playerProfile.lastCwlFetchTime;
        }
    }
    const prevAutoPredict = existing?.storedOres?.autoPredict === true;
    const isExistingWithProfile = Boolean(existing?.heroes && existing?.playerProfile?.tag);
    if (isExistingWithProfile && prevAutoPredict && sanitizedProfile) {
        const prediction = calculateAutoPredictUpdate(existing, sanitizedProfile, partition.lastRefreshedAt);
        if (prediction.mutated && prediction.nextStoredOres) {
            partition.storedOres = prediction.nextStoredOres;
            partition.sliceTimestamps = {
                ...(partition.sliceTimestamps && typeof partition.sliceTimestamps === 'object' ? partition.sliceTimestamps : {}),
                storedOres: partition.lastRefreshedAt
            };
        }
    }
    partition.playerProfile = sanitizedProfile;

    if (partition.heroes && typeof partition.heroes === 'object') {
        normalizeHeroesState(partition.heroes);
        for (const hero of homeHeroes) {
            const heroState = partition.heroes[hero.name];
            if (heroState?.equipment && Array.isArray(hero.equipment)) {
                for (const eq of hero.equipment) {
                    const eqObj = heroState.equipment[eq.name] || heroState.equipment[toCamelCase(eq.name)];
                    if (eqObj) {
                        eqObj.level = eq.level;
                    }
                }
            }
        }
        migrateHeroesToKeys(partition.heroes);
        if (homeHeroes.length > 0) {
            partition.sliceTimestamps = {
                ...(partition.sliceTimestamps && typeof partition.sliceTimestamps === 'object' ? partition.sliceTimestamps : {}),
                heroes: Date.now()
            };
        }
    }

    localStorage.setItem(canonicalKey, JSON.stringify(partition));

    const tagsKey = getActivePlayerTagsKey();
    const rawTags = localStorage.getItem(tagsKey);
    const list = safeJsonParse(rawTags, []);
    const tags = Array.isArray(list) ? list.map(normalizePlayerTag).filter(t => t && t !== 'DEFAULT0') : [];

    let updatedTags;
    if (updateOrder) {
        updatedTags = tags.filter(t => t !== serverTag);
        updatedTags.unshift(serverTag);
    } else {
        updatedTags = tags.includes(serverTag) ? tags : [...tags, serverTag];
    }
    localStorage.setItem(tagsKey, JSON.stringify(updatedTags));
    const tagsChanged = JSON.stringify(tags) !== JSON.stringify(updatedTags);
    const tagsUpdatedAt = tagsChanged ? Date.now() : 0;

    if (state && Array.isArray(state.savedPlayerTags)) {
        state.savedPlayerTags = updatedTags;
        if (tagsUpdatedAt > 0) {
            state.savedPlayerTagsUpdatedAt = tagsUpdatedAt;
        }
    }
    if (tagsUpdatedAt > 0) {
        persistStoredAppSettings({ savedPlayerTagsUpdatedAt: tagsUpdatedAt });
    }
    if (state && state.allPlayersData) {
        state.allPlayersData[serverTag] = partition;
    }

    return serverTag;
}

/**
 * Promotes a player tag to the active position (index 0) in localStorage and state.
 *
 * @param {string} playerTag - Normalized or raw player tag to set as active.
 */
export function setActivePlayerTag(playerTag) {
    const cleanTag = normalizePlayerTag(playerTag);
    if (!cleanTag || cleanTag === 'DEFAULT0') return;

    if (typeof document !== 'undefined' && document?.documentElement?.classList) {
        document.documentElement.classList.add('has-player');
    }

    const tagsKey = getActivePlayerTagsKey();
    const rawTags = localStorage.getItem(tagsKey);
    const list = safeJsonParse(rawTags, []);
    const tags = Array.isArray(list) ? list.map(normalizePlayerTag).filter(t => t && t !== 'DEFAULT0') : [];

    if (tags[0] === cleanTag) return;

    const remaining = tags.filter(t => t !== cleanTag);
    const updatedTags = [cleanTag, ...remaining];
    const tagsUpdatedAt = Date.now();
    localStorage.setItem(tagsKey, JSON.stringify(updatedTags));
    persistStoredAppSettings({ savedPlayerTagsUpdatedAt: tagsUpdatedAt });

    if (state && Array.isArray(state.savedPlayerTags)) {
        state.savedPlayerTags = updatedTags;
        state.savedPlayerTagsUpdatedAt = tagsUpdatedAt;
    }
}
