import { heroData } from '../data/heroData.js';
import { getEquipmentMaxLevel } from '../data/equipmentCommonData.js';
import { CRAFT_PASS_PRELEVEL } from '../data/incomeSources/craftPass.js';
import { getWarOreValue } from '../data/incomeSources/warOres.js';
import { translate } from '../i18n/translator.js';

import { MAX_TOWN_HALL } from '../core/constants.js';
import {
    CANONICAL_PLAYER_PREFIX,
    CANONICAL_PLAYER_TAGS_KEY,
    PLAYER_PREFIX,
    PLAYER_TAGS_KEY,
    getPlayerStorageKey,
    getStorageItem,
    normalizePlayerTag
} from '../core/storageKeys.js';
import { loadPlayerData, updateAllPlayersData, updateSavedPlayerTags } from '../core/playerStorage.js';
import { safeJsonParse } from '../utils/jsonUtils.js';
import { sanitizePlayerProfile } from '../core/playerStorageSanitizer.js';
import { getDefaultPlayerState, state } from '../core/state.js';
import { attachHeroStateAliases, enforceMaxEquipmentEnabled, migrateLegacyShopOffersState } from '../core/stateCleanup.js';
import { handleStateUpdate } from '../core/stateManager.js';
import { normalizeSliceTimestamps } from '../core/stateSliceSync.js';

import { isEligibleForCraftPassPrelevel } from '../domain/equipment/craftPassPrelevelDomain.js';
import { calculateAutoPredictUpdate } from '../domain/equipment/storedOresPredictionDomain.js';
import { getDefaultEquipmentUnlockLevel, isHeroJourneyFutureOrUnclaimedEquipment } from '../domain/income/heroJourneyResolution.js';
import { cleanupUpgradePlan, reindexGlobalPriority } from '../utils/plannerUtils.js';

import { fetchPlayerData, isMaintenanceFallbackPayload } from './apiService.js';
import { triggerCloudSave } from './cloudSaveService.js';

/**
 * Fetches remote player profile data and syncs equipment, heroes, and town hall state.
 *
 * @param {string} playerTag - Clash of Clans player tag.
 * @param {{ verifyToken?: string | null, timeoutMs?: number | null, updateOrder?: boolean, background?: boolean }} [options={}] - Request options.
 * @returns {Promise<import('../core/types.js').ServerResponseResult>} Execution status and error metadata.
 */
export async function loadAndProcessPlayerData(playerTag, { verifyToken = null, timeoutMs = null, updateOrder = true, background = false } = {}) {
    if (!playerTag || playerTag.trim() === '') {
        return { success: false, message: translate('errors.playerTagRequired'), isNetworkError: false };
    }

    try {
        const playerData = await fetchPlayerData(playerTag, verifyToken, timeoutMs);

        if (!playerData || !playerData.tag) {
            throw new Error('errors.invalidServerData');
        }

        const isMaintenanceFallback = isMaintenanceFallbackPayload(playerData);
        const cleanedServerTag = normalizePlayerTag(playerData.tag);
        /** @type {{ status: string, mutated: boolean, justPaused: boolean, pausedReason: string | null } | null} */
        let autoPredictOutcome = null;

        const isExistingBefore = Boolean(state.allPlayersData?.[cleanedServerTag]?.heroes)
            || (Array.isArray(state.savedPlayerTags) && state.savedPlayerTags.includes(cleanedServerTag));
        const updateOptions = background
            ? { skipSave: true }
            : ((isExistingBefore && !updateOrder) ? { allowedSlices: ['heroes', 'storedOres'] } : {});

        handleStateUpdate(() => {
            if (normalizePlayerTag(playerTag) !== cleanedServerTag) {
                console.warn(`Player tag corrected: Original '${playerTag}', Corrected '${cleanedServerTag}'`);
            }
            autoPredictOutcome = processPlayerDataResponse(playerData, { updateOrder, isMaintenanceFallback });
        }, false, updateOptions);

        if (background && autoPredictOutcome?.mutated && cleanedServerTag !== 'DEFAULT0') {
            state.timestamp = new Date().toISOString();
            const isAuthed = typeof localStorage !== 'undefined' && Boolean(localStorage.getItem('clashCalc_authToken') && localStorage.getItem('clashCalc_username'));
            if (isAuthed || state.uiSettings?.cloudSync !== false) {
                triggerCloudSave({ silent: true, targetTag: cleanedServerTag }).catch(() => {});
            }
        }

        return {
            success: true,
            cleanTag: cleanedServerTag,
            playerData,
            ...(isMaintenanceFallback ? { isMaintenanceFallback: true } : {}),
            ...(autoPredictOutcome ? { autoPredictOutcome } : {})
        };
    } catch (error) {
        console.error('Failed to load player data:', error);

        let errorKey = error.message;
        if (error.name === 'TypeError' || errorKey === 'Failed to fetch' || (typeof errorKey === 'string' && errorKey.includes('Failed to fetch'))) {
            errorKey = 'apiErrors.serverOffline';
        }
        const cleanBanReason = errorKey === 'apiErrors.accountBanned' && typeof error.banReason === 'string'
            ? error.banReason.trim()
            : '';
        const errorMessage = cleanBanReason
            ? `${translate('apiErrors.accountBanned')} ${translate('auth.accessSuspendedReasonLabel')}: ${cleanBanReason}`
            : translate(errorKey);

        // Network-level failures: timeout, server errors (5xx), or no network at all.
        // These indicate the API itself may be down — count toward circuit-breaker.
        // 4xx errors mean the API is healthy but rejected this specific request.
        const isNetworkError =
            errorKey === 'apiErrors.timeout' ||
            errorKey === 'apiErrors.500' ||
            errorKey === 'apiErrors.inMaintenance' ||
            errorKey === 'apiErrors.serverOffline' ||
            errorKey === 'apiErrors.offline' ||
            error.name === 'TypeError';

        if (errorKey === 'apiErrors.accountBanned') {
            if (typeof document !== 'undefined') {
                document.dispatchEvent(new CustomEvent('auth:account-banned', {
                    detail: {
                        bannedScope: error.bannedScope === 'uuid' ? 'uuid' : 'account',
                        banReason: typeof error.banReason === 'string' ? error.banReason.trim() : '',
                        bannedUserId: typeof error.bannedUserId === 'string' ? error.bannedUserId.trim() : ''
                    }
                }));
            }
            return { success: false, message: errorMessage, errorType: errorKey, isNetworkError: false };
        }

        // Special handling for protected tags found during refresh/load
        if (errorKey === 'apiErrors.protectedTag' || errorKey === 'apiErrors.invalidToken') {
            return { success: false, message: errorMessage, errorType: errorKey, isNetworkError: false };
        }

        return {
            success: false,
            message: translate('errors.fetchPlayerFailed', { error: errorMessage }),
            errorType: errorKey,
            isNetworkError
        };
    }
}

/**
 * Merges raw Supercell API response data into the active player state and allPlayersData cache.
 * @param {Record<string, any>} playerData - Raw player payload from Clash API proxy.
 * @param {{ updateOrder?: boolean, isMaintenanceFallback?: boolean }} [options={}] - Options controlling tag prioritization and maintenance fallback state.
 */
export function processPlayerDataResponse(playerData, { updateOrder = true, isMaintenanceFallback = false } = {}) {
    if (!playerData || typeof playerData !== 'object' || !playerData.tag) {
        console.warn('processPlayerDataResponse: Invalid or missing player data payload');
        return;
    }
    const cleanedTag = normalizePlayerTag(playerData.tag);

    if (!state.allPlayersData || typeof state.allPlayersData !== 'object') {
        state.allPlayersData = {};
    }
    if (!Array.isArray(state.savedPlayerTags)) {
        state.savedPlayerTags = [];
    }

    if (state.savedPlayerTags.length === 0 || state.savedPlayerTags.every(t => !t || normalizePlayerTag(t) === 'DEFAULT0')) {
        try {
            if (typeof localStorage !== 'undefined') {
                const storedTagsRaw = getStorageItem(CANONICAL_PLAYER_TAGS_KEY, PLAYER_TAGS_KEY);
                const storedTags = safeJsonParse(storedTagsRaw, []);
                if (Array.isArray(storedTags) && storedTags.some(t => t && normalizePlayerTag(t) !== 'DEFAULT0')) {
                    state.savedPlayerTags = storedTags.map(normalizePlayerTag).filter(Boolean);
                }
            }
        } catch {}
    }

    const hasOnlyGuest = !state.savedPlayerTags || state.savedPlayerTags.length === 0 ||
        state.savedPlayerTags.every(t => !t || normalizePlayerTag(t) === 'DEFAULT0');

    const guestData = hasOnlyGuest ? (
        state.allPlayersData['DEFAULT0']
            ? structuredClone(state.allPlayersData['DEFAULT0'])
            : (state.savedPlayerTags.includes('DEFAULT0') && state.storedOres ? {
                storedOres: structuredClone(state.storedOres),
                income: structuredClone(state.income),
                planner: structuredClone(state.planner),
                heroJourney: structuredClone(state.heroJourney || {}),
                currency: { code: state.uiSettings?.currency?.code || 'USD' }
            } : null)
    ) : null;

    if (cleanedTag !== 'DEFAULT0') {
        state.savedPlayerTags = state.savedPlayerTags.filter(tag => tag !== 'DEFAULT0');
        if (state.allPlayersData['DEFAULT0']) {
            delete state.allPlayersData['DEFAULT0'];
        }
        try {
            localStorage.removeItem(getPlayerStorageKey('DEFAULT0', CANONICAL_PLAYER_PREFIX));
            localStorage.removeItem(getPlayerStorageKey('DEFAULT0', PLAYER_PREFIX));
        } catch (e) {}
    }

    let basePlayerState;
    if (!state.allPlayersData[cleanedTag]?.heroes && typeof localStorage !== 'undefined') {
        try {
            const diskPlayer = loadPlayerData(cleanedTag);
            if (diskPlayer?.heroes) {
                state.allPlayersData[cleanedTag] = diskPlayer;
            }
        } catch {}
    }
    const isExistingPlayer = Boolean(state.allPlayersData[cleanedTag]?.heroes);
    const prevHeroesJson = isExistingPlayer ? JSON.stringify(state.allPlayersData[cleanedTag].heroes) : '';
    if (isExistingPlayer) {
        basePlayerState = structuredClone(state.allPlayersData[cleanedTag]);
    } else if (guestData) {
        // Migrate non-API configurations from guest state
        basePlayerState = getDefaultPlayerState();
        if (guestData.storedOres) {
            basePlayerState.storedOres = structuredClone(guestData.storedOres);
        }
        if (guestData.income) {
            basePlayerState.income = structuredClone(guestData.income);
        }
        if (guestData.planner) {
            basePlayerState.planner = structuredClone(guestData.planner);
        }
        if (guestData.currency) {
            basePlayerState.currency = structuredClone(guestData.currency);
        }
    } else {
        basePlayerState = getDefaultPlayerState();
    }

    let initialHeroJourney;
    if (isExistingPlayer) {
        initialHeroJourney = {
            acceleratedRewards: Boolean(basePlayerState.heroJourney?.acceleratedRewards),
            revealBeyondTH: Boolean(basePlayerState.heroJourney?.revealBeyondTH),
            hidden: Boolean(basePlayerState.heroJourney?.hidden)
        };
    } else if (guestData?.heroJourney) {
        initialHeroJourney = {
            acceleratedRewards: Boolean(guestData.heroJourney.acceleratedRewards ?? (guestData.heroJourney.rewardMode === 'accelerated')),
            revealBeyondTH: Boolean(guestData.heroJourney.revealBeyondTH),
            hidden: Boolean(guestData.heroJourney.hidden)
        };
    } else {
        initialHeroJourney = {
            acceleratedRewards: false,
            revealBeyondTH: false,
            hidden: false
        };
    }

    const newPlayerState = {
        ...basePlayerState,
        heroJourney: initialHeroJourney,
        playerProfile: null,
        onboardingTimestamp: typeof basePlayerState.onboardingTimestamp === 'number'
            ? basePlayerState.onboardingTimestamp
            : null
    };

    const rawOwnedHeroes = basePlayerState.playerProfile?.ownedHeroes;
    let previousSyncedHeroes;
    if (Array.isArray(rawOwnedHeroes)) {
        previousSyncedHeroes = new Set(rawOwnedHeroes);
    } else if (rawOwnedHeroes && typeof rawOwnedHeroes === 'object') {
        previousSyncedHeroes = new Set(Object.keys(rawOwnedHeroes));
    } else {
        previousSyncedHeroes = new Set();
    }

    let previousSyncedEquipment;
    const rawOwned = basePlayerState.playerProfile?.ownedEquipment;
    if (Array.isArray(rawOwned)) {
        previousSyncedEquipment = new Set(rawOwned);
    } else if (rawOwned && typeof rawOwned === 'object') {
        previousSyncedEquipment = new Set(Object.keys(rawOwned));
    } else {
        previousSyncedEquipment = new Set();
    }

    const isInitialLoadForBase = !basePlayerState.playerProfile || !basePlayerState.heroes || previousSyncedEquipment.size === 0;

    const homeHeroes = playerData.heroes?.filter(h => h.village === 'home') || [];
    const homeEquipment = playerData.heroEquipment?.filter(e => e.village === 'home') || [];

    const sanitizedProfile = sanitizePlayerProfile(playerData);
    if (sanitizedProfile && basePlayerState.playerProfile && basePlayerState.playerProfile.clan?.tag === sanitizedProfile.clan?.tag) {
        if (!sanitizedProfile.clanWarStats && basePlayerState.playerProfile.clanWarStats) {
            sanitizedProfile.clanWarStats = basePlayerState.playerProfile.clanWarStats;
        }
        if (!sanitizedProfile.cwlSeasons && basePlayerState.playerProfile.cwlSeasons) {
            sanitizedProfile.cwlSeasons = basePlayerState.playerProfile.cwlSeasons;
        }
        if (!sanitizedProfile.lastCwlFetchTime && basePlayerState.playerProfile.lastCwlFetchTime) {
            sanitizedProfile.lastCwlFetchTime = basePlayerState.playerProfile.lastCwlFetchTime;
        }
    }
    newPlayerState.playerProfile = sanitizedProfile;

    const serverHeroMap = new Map(homeHeroes.map(hero => [hero.name, hero]));
    const serverEquipMap = new Map(homeEquipment.map(eq => [eq.name, eq]));

    for (const heroKey in heroData) {
        const heroName = heroData[heroKey].name;
        const serverHero = serverHeroMap.get(heroName);
        const wasHeroPreviouslySynced = previousSyncedHeroes.has(heroName);

        if (!newPlayerState.heroes[heroKey]) {
            newPlayerState.heroes[heroKey] = { equipment: {} };
        }
        const heroState = newPlayerState.heroes[heroKey];

        if (serverHero) {
            heroState.level = serverHero.level;
            heroState.maxLevel = serverHero.maxLevel;
            if (isInitialLoadForBase || !wasHeroPreviouslySynced) {
                heroState.enabled = true;
            } else {
                heroState.enabled = basePlayerState.heroes?.[heroKey]?.enabled ?? basePlayerState.heroes?.[heroName]?.enabled ?? true;
            }
        } else {
            if (isInitialLoadForBase) {
                heroState.enabled = false;
            } else {
                heroState.enabled = basePlayerState.heroes?.[heroKey]?.enabled ?? basePlayerState.heroes?.[heroName]?.enabled ?? false;
            }
        }

        const heroInfo = heroData[heroKey];
        for (const equip of heroInfo.equipment) {
            const equipKey = equip.key;
            const equipName = equip.name;
            const serverEquip = serverEquipMap.get(equipName) || serverEquipMap.get(equipKey);
            const wasEquipPreviouslySynced = previousSyncedEquipment.has(equipName) || previousSyncedEquipment.has(equipKey);

            if (!heroState.equipment[equipKey]) {
                heroState.equipment[equipKey] = {};
            }
            const equipState = heroState.equipment[equipKey];

            if (serverEquip) {
                equipState.level = serverEquip.level;

                if (Number(equipState.level) >= getEquipmentMaxLevel(equip.type) || isInitialLoadForBase || !wasEquipPreviouslySynced) {
                    equipState.checked = true;
                } else {
                    equipState.checked = basePlayerState.heroes?.[heroKey]?.equipment?.[equipKey]?.checked
                        ?? basePlayerState.heroes?.[heroName]?.equipment?.[equipName]?.checked
                        ?? true;
                }
            } else {
                const wasChecked = basePlayerState.heroes?.[heroKey]?.equipment?.[equipKey]?.checked
                    ?? basePlayerState.heroes?.[heroName]?.equipment?.[equipName]?.checked;
                equipState.checked = isInitialLoadForBase ? false : (wasChecked ?? false);

                const isFutureOrUnclaimed = isHeroJourneyFutureOrUnclaimedEquipment(heroKey, equipName, newPlayerState)
                    || isHeroJourneyFutureOrUnclaimedEquipment(heroKey, equipKey, newPlayerState);
                if (isFutureOrUnclaimed) {
                    equipState.level = getDefaultEquipmentUnlockLevel(heroKey, equipName, newPlayerState);
                } else if (Boolean(newPlayerState.income?.craftPass?.craftPass) && isEligibleForCraftPassPrelevel(equipKey, equip.type, newPlayerState)) {
                    equipState.level = CRAFT_PASS_PRELEVEL;
                } else {
                    equipState.level = 1;
                }
            }
        }

        for (const eKey in heroState.equipment) {
            cleanupUpgradePlan(heroState.equipment[eKey]);
        }
    }

    attachHeroStateAliases(newPlayerState.heroes);
    enforceMaxEquipmentEnabled(newPlayerState.heroes);

    const defaultIncome = getDefaultPlayerState().income;
    const existingCustomShopOffers = newPlayerState.income?.shopOffers?.custom;
    newPlayerState.income = {
        ...defaultIncome,
        ...(newPlayerState.income || {}),
        shopOffers: {
            ...defaultIncome.shopOffers,
            ...(newPlayerState.income?.shopOffers || {}),
            purchases: { ...(newPlayerState.income?.shopOffers?.purchases || {}) },
            ...(existingCustomShopOffers ? { custom: { ...existingCustomShopOffers } } : {})
        },
        raidMedals: {
            ...defaultIncome.raidMedals,
            ...(newPlayerState.income?.raidMedals || {}),
            packs: { ...defaultIncome.raidMedals.packs, ...(newPlayerState.income?.raidMedals?.packs || {}) }
        },
        gems: {
            ...defaultIncome.gems,
            ...(newPlayerState.income?.gems || {}),
            packs: { ...defaultIncome.gems.packs, ...(newPlayerState.income?.gems?.packs || {}) }
        },
        eventPass: {
            ...defaultIncome.eventPass,
            ...(newPlayerState.income?.eventPass || {}),
            trader: {
                ...defaultIncome.eventPass.trader,
                ...(newPlayerState.income?.eventPass?.trader || {}),
                packs: { ...defaultIncome.eventPass.trader.packs, ...(newPlayerState.income?.eventPass?.trader?.packs || {}) }
            }
        },
        eventTrader: {
            ...defaultIncome.eventTrader,
            ...(newPlayerState.income?.eventTrader || {}),
            packs: { ...defaultIncome.eventTrader.packs, ...(newPlayerState.income?.eventTrader?.packs || {}) }
        },
        craftPass: {
            ...defaultIncome.craftPass,
            ...(newPlayerState.income?.craftPass || {})
        },
        clanWar: {
            ...defaultIncome.clanWar,
            ...(newPlayerState.income?.clanWar || newPlayerState.income?.clanWars || {}),
            oresPerAttack: (() => {
                const incoming = newPlayerState.income?.clanWar?.oresPerAttack || newPlayerState.income?.clanWars?.oresPerAttack || {};
                const shiny = incoming.shiny ?? (defaultIncome.clanWar.oresPerAttack?.shiny || 0);
                const glowy = incoming.glowy ?? (defaultIncome.clanWar.oresPerAttack?.glowy || 0);
                const starry = incoming.starry ?? (defaultIncome.clanWar.oresPerAttack?.starry || 0);
                if (!shiny && !glowy && !starry) {
                    const th = newPlayerState.playerProfile?.townHallLevel || MAX_TOWN_HALL;
                    return {
                        shiny: getWarOreValue('shiny', th),
                        glowy: getWarOreValue('glowy', th),
                        starry: getWarOreValue('starry', th)
                    };
                }
                return { shiny, glowy, starry };
            })()
        },
        cwl: {
            ...defaultIncome.cwl,
            ...(newPlayerState.income?.cwl || {}),
            oresPerAttack: (() => {
                const incoming = newPlayerState.income?.cwl?.oresPerAttack || {};
                const shiny = incoming.shiny ?? (defaultIncome.cwl.oresPerAttack?.shiny || 0);
                const glowy = incoming.glowy ?? (defaultIncome.cwl.oresPerAttack?.glowy || 0);
                const starry = incoming.starry ?? (defaultIncome.cwl.oresPerAttack?.starry || 0);
                if (!shiny && !glowy && !starry) {
                    const th = newPlayerState.playerProfile?.townHallLevel || MAX_TOWN_HALL;
                    return {
                        shiny: getWarOreValue('shiny', th),
                        glowy: getWarOreValue('glowy', th),
                        starry: getWarOreValue('starry', th)
                    };
                }
                return { shiny, glowy, starry };
            })()
        },
        supercellEvents: {
            ...defaultIncome.supercellEvents,
            ...(newPlayerState.income?.supercellEvents || {})
        },
        starBonus: {
            ...defaultIncome.starBonus,
            ...(newPlayerState.income?.starBonus || {})
        },
        prospector: {
            ...defaultIncome.prospector,
            ...(newPlayerState.income?.prospector || {})
        }
    };

    migrateLegacyShopOffersState(newPlayerState);

    const isFallback = Boolean(isMaintenanceFallback || isMaintenanceFallbackPayload(playerData));
    const nowMs = Date.now();
    const prevLastRefreshed = typeof basePlayerState.lastRefreshedAt === 'number' ? basePlayerState.lastRefreshedAt : 0;
    newPlayerState.lastRefreshedAt = isFallback ? prevLastRefreshed : nowMs;
    const sliceTimestamps = normalizeSliceTimestamps(basePlayerState.sliceTimestamps || guestData?.sliceTimestamps, 0);
    if (!isFallback && (!isExistingPlayer || JSON.stringify(newPlayerState.heroes) !== prevHeroesJson)) {
        sliceTimestamps.heroes = newPlayerState.lastRefreshedAt;
    }

    /** @type {{ status: string, mutated: boolean, justPaused: boolean, pausedReason: string | null } | null} */
    let autoPredictOutcome = null;
    if (
        !isFallback
        && !isInitialLoadForBase
        && cleanedTag !== 'DEFAULT0'
        && basePlayerState.storedOres?.autoPredict === true
    ) {
        const prediction = calculateAutoPredictUpdate(basePlayerState, sanitizedProfile, nowMs);
        autoPredictOutcome = {
            status: prediction.status,
            mutated: prediction.mutated,
            justPaused: prediction.justPaused,
            pausedReason: prediction.pausedReason
        };
        if (prediction.mutated && prediction.nextStoredOres) {
            newPlayerState.storedOres = prediction.nextStoredOres;
            sliceTimestamps.storedOres = nowMs;
        }
    }
    newPlayerState.sliceTimestamps = sliceTimestamps;

    if (updateOrder) {
        state.heroes = newPlayerState.heroes;
        state.storedOres = newPlayerState.storedOres;
        state.income = newPlayerState.income;
        state.planner = newPlayerState.planner;
        state.playerProfile = newPlayerState.playerProfile;
        state.heroJourney = newPlayerState.heroJourney;
        state.sliceTimestamps = newPlayerState.sliceTimestamps;
        reindexGlobalPriority();
        updateSavedPlayerTags(cleanedTag, { skipSave: true });
    } else {
        const activePlayerTag = state.savedPlayerTags[0];
        if (cleanedTag === activePlayerTag) {
            state.heroes = newPlayerState.heroes;
            state.storedOres = newPlayerState.storedOres;
            state.income = newPlayerState.income;
            state.planner = newPlayerState.planner;
            state.playerProfile = newPlayerState.playerProfile;
            state.heroJourney = newPlayerState.heroJourney;
            state.sliceTimestamps = newPlayerState.sliceTimestamps;
            reindexGlobalPriority();
        }
        if (!state.savedPlayerTags.includes(cleanedTag)) {
            state.savedPlayerTags.push(cleanedTag);
        }
    }
    updateAllPlayersData(cleanedTag, newPlayerState);
    return autoPredictOutcome;
}
