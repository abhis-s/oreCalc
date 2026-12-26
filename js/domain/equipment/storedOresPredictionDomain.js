/**
 * Stored Ores Auto Predict — Eligibility, Snapshot Diff & Guardrail Engine.
 * Tier 2: Pure Domain Math (Zero DOM dependencies, zero side effects).
 */

import { ORE_TYPES, STORAGE_LIMITS, STORAGE_OVERFLOW_LIMITS } from '../../core/constants.js';
import { getEquipmentUpgradeCost, usesStarryOre } from '../../data/equipmentCommonData.js';
import { heroData } from '../../data/heroData.js';
import { heroJourneyNodes } from '../../data/heroJourneyData.js';
import { CRAFT_PASS_PRELEVEL } from '../../data/incomeSources/craftPass.js';
import { MIN_ORE_TOWN_HALL, TH_UPGRADE_4X_BOOST_DAYS, getStarBonusForTownHall } from '../../data/incomeSources/starBonus.js';
import { WAR_ORE_MAX_LIMITS, getWarOreValue } from '../../data/incomeSources/warOres.js';
import { CLAN_WAR_DEFAULTS } from '../income/clanWarIncome.js';
import { CWL_DEFAULTS } from '../income/cwlIncome.js';
import { isEligibleForCraftPassPrelevel } from './craftPassPrelevelDomain.js';
import { computeElapsedIncomeAccrual } from './storedOresAccrualDomain.js';
import { getQuestChestReward } from '../income/heroJourneyIncome.js';
import {
    getCumulativeHeroLevel,
    getEquipmentUnlockLevelForTH,
    getNodeTownHallLevel,
    isDefaultOrGuestPlayer
} from '../income/heroJourneyLevels.js';
import { resolveHeroJourneyTrack } from '../income/heroJourneyResolution.js';

const MS_PER_DAY = 86_400_000;

export const AUTO_PREDICT_LIMITS = Object.freeze({
    MIN_TOWN_HALL: MIN_ORE_TOWN_HALL,
    MAX_SYNC_GAP_DAYS: 14,
    MAX_UNVERIFIED_DAYS: 30,
    REMINDER_CHECKIN_DAYS: 14,
    HEAVY_SPEND_RATIO: 0.7,
    HEAVY_SPEND_MIN_ORE_TYPES: 2,
    MIN_JITTER_TOLERANCE: Object.freeze({ shiny: 500, glowy: 40, starry: 5 })
});

const normalizeEquipId = (str) => String(str || '').toLowerCase().replace(/[\s_-]+/g, '');
const createZeroOres = () => ({ shiny: 0, glowy: 0, starry: 0 });
const addOres = (target, delta) => {
    if (!delta) return;
    target.shiny += Number(delta.shiny) || 0;
    target.glowy += Number(delta.glowy) || 0;
    target.starry += Number(delta.starry) || 0;
};

/**
 * Evaluates hard eligibility for Auto Predict (disabled for Guest DEFAULT0 and TH <= 7).
 *
 * @param {import('../../core/types.js').AppState | any} appState - Global or player state.
 * @returns {{ eligible: boolean, hardBlockReason: 'guest' | 'low_th' | null, townHallLevel: number }}
 */
export function evaluateAutoPredictEligibility(appState) {
    const profile = appState?.playerProfile;
    if (!profile || isDefaultOrGuestPlayer(appState)) {
        return { eligible: false, hardBlockReason: 'guest', townHallLevel: 0 };
    }
    const hasOwnedEquipment = profile.ownedEquipment && typeof profile.ownedEquipment === 'object';
    if (!hasOwnedEquipment && !Array.isArray(profile.heroEquipment)) {
        return { eligible: false, hardBlockReason: 'guest', townHallLevel: 0 };
    }
    const townHallLevel = Math.max(0, Math.floor(Number(profile.townHallLevel) || 0));
    if (townHallLevel < AUTO_PREDICT_LIMITS.MIN_TOWN_HALL) {
        return { eligible: false, hardBlockReason: 'low_th', townHallLevel };
    }
    return { eligible: true, hardBlockReason: null, townHallLevel };
}

/**
 * Validates Auto Predict configuration prior to enabling or saving setup changes.
 * Requires non-empty within-cap Blacksmith stored ores, positive Clan War yields for active TH ores,
 * valid CWL yields (0 allowed), and valid win/draw rate bounds.
 *
 * @param {Record<string, any>} config - Candidate setup configuration.
 * @param {number} townHallLevel - Active synced Town Hall level.
 * @param {boolean} [allowOverflow=false] - Whether overflow Blacksmith limits apply.
 * @returns {{ valid: boolean, errors: string[], missingWarOres: string[], invalidStoredOres: string[] }}
 */
export function validateAutoPredictConfig(config, townHallLevel, allowOverflow = false) {
    const errors = [];
    const missingWarOres = [];
    const invalidStoredOres = [];
    const th = Math.max(AUTO_PREDICT_LIMITS.MIN_TOWN_HALL, Math.floor(Number(townHallLevel) || AUTO_PREDICT_LIMITS.MIN_TOWN_HALL));
    const maxLimits = allowOverflow ? STORAGE_OVERFLOW_LIMITS : STORAGE_LIMITS;

    const storedOres = config?.storedOres || {};
    let totalStoredOres = 0;
    let hasNegativeOrNaNStored = false;
    for (const ore of ORE_TYPES) {
        const raw = storedOres[ore];
        const val = raw === '' || raw === null || raw === undefined ? 0 : Number(raw);
        if (!Number.isFinite(val) || val < 0) {
            hasNegativeOrNaNStored = true;
            invalidStoredOres.push(ore);
            continue;
        }
        const intVal = Math.trunc(val);
        if (intVal > maxLimits[ore]) {
            invalidStoredOres.push(ore);
            continue;
        }
        totalStoredOres += intVal;
    }
    if (invalidStoredOres.length > 0 && !hasNegativeOrNaNStored) errors.push('storedOresExceeded');
    else if (hasNegativeOrNaNStored || totalStoredOres <= 0) errors.push('storedOresRequired');

    const validateWarSection = (section, maxCount, requirePositiveYield) => {
        const count = Number(section?.warsPerMonth ?? section?.hitsPerSeason);
        const countErr = requirePositiveYield ? 'invalidClanWarCount' : 'invalidCwlHits';
        if (!Number.isFinite(count) || count < 0 || count > maxCount) errors.push(countErr);

        if (section?.winRate !== undefined || section?.drawRate !== undefined) {
            const win = section.winRate === '' ? NaN : Number(section.winRate ?? 0);
            const draw = section.drawRate === '' ? NaN : Number(section.drawRate ?? 0);
            if (!Number.isFinite(win) || !Number.isFinite(draw) || win < 0 || draw < 0 || win + draw > 100) {
                errors.push(requirePositiveYield ? 'invalidClanWarRates' : 'invalidCwlRates');
            }
        }

        const ores = section?.oresPerAttack || {};
        const reqStarry = getWarOreValue('starry', th) > 0;
        for (const ore of ORE_TYPES) {
            const raw = ores[ore];
            const val = raw === '' || raw === null || raw === undefined ? NaN : Number(raw);
            const exceeded = !Number.isFinite(val) || val < 0 || val > WAR_ORE_MAX_LIMITS[ore];
            if (exceeded || (requirePositiveYield && (ore !== 'starry' || reqStarry) && val <= 0)) {
                if (requirePositiveYield) missingWarOres.push(ore);
                else {
                    errors.push('cwlYieldsInvalid');
                    break;
                }
            }
        }
    };

    validateWarSection(config?.clanWar, CLAN_WAR_DEFAULTS.MAX_WARS, true);
    if (missingWarOres.length > 0) errors.push('clanWarYieldsRequired');
    validateWarSection(config?.cwl, CWL_DEFAULTS.MAX_HITS, false);

    return { valid: errors.length === 0, errors, missingWarOres, invalidStoredOres };
}

/**
 * Extracts a canonically sorted map of home equipment levels from a player profile.
 * @param {import('../../core/types.js').PlayerProfile | Record<string, any> | null | undefined} profile
 * @returns {Record<string, number>}
 */
function extractOwnedEquipmentMap(profile) {
    /** @type {Array<[string, number]>} */
    const entries = [];
    if (!profile || typeof profile !== 'object') return {};

    if (profile.ownedEquipment && typeof profile.ownedEquipment === 'object' && !Array.isArray(profile.ownedEquipment)) {
        for (const [name, rawLevel] of Object.entries(profile.ownedEquipment)) {
            const lvl = Math.floor(Number(rawLevel) || 0);
            if (name && lvl > 0) entries.push([name, lvl]);
        }
    } else if (Array.isArray(profile.heroEquipment)) {
        for (const eq of profile.heroEquipment) {
            if (!eq || (eq.village && eq.village !== 'home')) continue;
            const lvl = Math.floor(Number(eq.level) || 0);
            if (eq.name && lvl > 0) entries.push([eq.name, lvl]);
        }
    }
    entries.sort(([a], [b]) => a.localeCompare(b));
    return Object.fromEntries(entries);
}

/**
 * Builds a minimal, self-contained village snapshot for Auto Predict delta tracking.
 * @param {import('../../core/types.js').PlayerProfile | Record<string, any> | null | undefined} playerProfile
 * @returns {import('../../core/types.js').AutoPredictSnapshot}
 */
function createAutoPredictSnapshot(playerProfile) {
    return {
        equipment: extractOwnedEquipmentMap(playerProfile),
        cumulativeHeroLevel: playerProfile ? getCumulativeHeroLevel({ playerProfile }) : 0,
        townHallLevel: Math.max(1, Math.floor(Number(playerProfile?.townHallLevel) || 1))
    };
}

/**
 * Creates a freshly anchored active Auto Predict state object.
 *
 * @param {import('../../core/types.js').PlayerProfile | Record<string, any> | null | undefined} playerProfile
 * @param {number} [nowMs=Date.now()]
 * @returns {import('../../core/types.js').AutoPredictState}
 */
export function createInitialAutoPredictState(playerProfile, nowMs = Date.now()) {
    const safeNow = Number.isFinite(nowMs) && nowMs > 0 ? Math.trunc(nowMs) : Date.now();
    return {
        status: 'ok',
        pausedReason: null,
        pausedDetails: null,
        softReminder: null,
        softReminderSpent: null,
        thBoostDaysRemaining: 0,
        lastManualVerifiedAt: safeNow,
        lastAccruedAt: safeNow,
        lastSyncedAt: safeNow,
        lastPredictedAt: null,
        lastSummary: null,
        snapshot: createAutoPredictSnapshot(playerProfile)
    };
}

/**
 * Computes Town-Hall-grounded timing jitter tolerance (1 Star Bonus + 1 Clan War win, floored).
 *
 * @param {number} townHallLevel
 * @returns {import('../../core/types.js').OreQuantity}
 */
export function getAutoPredictJitterTolerance(townHallLevel) {
    const th = Math.max(AUTO_PREDICT_LIMITS.MIN_TOWN_HALL, Math.floor(Number(townHallLevel) || AUTO_PREDICT_LIMITS.MIN_TOWN_HALL));
    const starBonus = getStarBonusForTownHall(th);
    return {
        shiny: Math.max(AUTO_PREDICT_LIMITS.MIN_JITTER_TOLERANCE.shiny, (starBonus.shiny || 0) + 2 * getWarOreValue('shiny', th)),
        glowy: Math.max(AUTO_PREDICT_LIMITS.MIN_JITTER_TOLERANCE.glowy, (starBonus.glowy || 0) + 2 * getWarOreValue('glowy', th)),
        starry: Math.max(AUTO_PREDICT_LIMITS.MIN_JITTER_TOLERANCE.starry, (starBonus.starry || 0) + 2 * getWarOreValue('starry', th))
    };
}

/**
 * Looks up an equipment's level in a snapshot map using exact or normalized key matching.
 * @param {Record<string, number>} equipMap
 * @param {{ name: string, key: string }} equipDef
 * @returns {number}
 */
function lookupEquipmentLevel(equipMap, equipDef) {
    if (!equipMap) return 0;
    if (Object.hasOwn(equipMap, equipDef.name)) return Number(equipMap[equipDef.name]) || 0;
    if (Object.hasOwn(equipMap, equipDef.key)) return Number(equipMap[equipDef.key]) || 0;
    const targetNorm = normalizeEquipId(equipDef.key || equipDef.name);
    for (const [k, v] of Object.entries(equipMap)) {
        if (normalizeEquipId(k) === targetNorm) return Number(v) || 0;
    }
    return 0;
}

/**
 * Sums upgrade ore costs strictly between startLevel (exclusive) and targetLevel (inclusive).
 * @param {number} startLevel
 * @param {number} targetLevel
 * @param {string} rarity
 * @param {string} [costSchedule='classic']
 * @returns {import('../../core/types.js').OreQuantity}
 */
function sumEquipmentUpgradeRange(startLevel, targetLevel, rarity, costSchedule = 'classic') {
    const cost = createZeroOres();
    const needsStarry = usesStarryOre(rarity);
    for (let lvl = Math.max(2, startLevel + 1); lvl <= targetLevel; lvl++) {
        const step = getEquipmentUpgradeCost(lvl, rarity, costSchedule);
        if (!step) continue;
        cost.shiny += step.shiny || 0;
        cost.glowy += step.glowy || 0;
        if (needsStarry) cost.starry += step.starry || 0;
    }
    return cost;
}

/**
 * Diffs equipment upgrades and Hero's Journey milestone crossings between two snapshots.
 *
 * @param {import('../../core/types.js').AutoPredictSnapshot} prevSnapshot
 * @param {import('../../core/types.js').AutoPredictSnapshot} nextSnapshot
 * @param {Record<string, any>} prevPlayerState
 * @param {number} nowMs
 */
function computeSnapshotProgressDelta(prevSnapshot, nextSnapshot, prevPlayerState, nowMs, prevSyncedAt = nowMs) {
    const spent = createZeroOres();
    const heroJourneyGains = createZeroOres();
    let levelsGained = 0;
    let itemsUpgraded = 0;
    let hasRegression = false;
    let nodesCrossed = 0;

    const prevCumulative = Number(prevSnapshot.cumulativeHeroLevel) || 0;
    const nextCumulative = Number(nextSnapshot.cumulativeHeroLevel) || 0;
    const prevProfileForTrack = { ...(prevPlayerState?.playerProfile || {}), townHallLevel: prevSnapshot.townHallLevel, ownedEquipment: prevSnapshot.equipment };
    const prevStateForTrack = { ...prevPlayerState, playerProfile: prevProfileForTrack };
    const prevTrackResolution = nextCumulative > prevCumulative ? resolveHeroJourneyTrack(prevStateForTrack) : null;

    /** @type {Map<string, number>} */
    const heroJourneyUnlockLevels = new Map();
    if (prevTrackResolution) {
        const isAccelerated = Boolean(
            prevPlayerState?.heroJourney?.acceleratedRewards
            ?? prevPlayerState?.heroJourney?.accelerated
            ?? (prevPlayerState?.heroJourney?.rewardMode === 'accelerated')
        );
        const mode = isAccelerated ? 'accelerated' : 'normal';

        for (const node of heroJourneyNodes) {
            if (node.level <= prevCumulative || node.level > nextCumulative) continue;
            nodesCrossed++;
            if (node.type === 'ore' && node.resourceType && Object.hasOwn(heroJourneyGains, node.resourceType)) {
                heroJourneyGains[node.resourceType] += Number(node.amount) || 0;
            } else if (node.type === 'quest') {
                const effectiveTH = Math.max(nextSnapshot.townHallLevel, getNodeTownHallLevel(node.level));
                addOres(heroJourneyGains, getQuestChestReward(effectiveTH, mode));
            } else if (node.type === 'equipment') {
                const resolved = prevTrackResolution[node.level];
                if (resolved?.isFallbackStarry) {
                    heroJourneyGains.starry += Number(node.fallbackStarry) || 50;
                } else if (resolved) {
                    const unlockLvl = resolved.equipmentLevel || getEquipmentUnlockLevelForTH(getNodeTownHallLevel(node.level));
                    if (resolved.resolvedKey) heroJourneyUnlockLevels.set(normalizeEquipId(resolved.resolvedKey), unlockLvl);
                    if (resolved.resolvedName) heroJourneyUnlockLevels.set(normalizeEquipId(resolved.resolvedName), unlockLvl);
                }
            }
        }
    }

    const hasPaidCraftPass = Boolean(prevPlayerState?.income?.craftPass?.craftPass);
    const refDate = new Date(nowMs);
    const prevDate = new Date(prevSyncedAt);

    for (const hero of Object.values(heroData)) {
        for (const eq of hero.equipment || []) {
            const prevLevel = lookupEquipmentLevel(prevSnapshot.equipment, eq);
            const nextLevel = lookupEquipmentLevel(nextSnapshot.equipment, eq);

            if (prevLevel > 0 && nextLevel < prevLevel) {
                hasRegression = true;
                break;
            }
            if (nextLevel <= prevLevel) continue;

            let effectiveStart = prevLevel;
            if (prevLevel === 0) {
                const hjUnlock = heroJourneyUnlockLevels.get(normalizeEquipId(eq.key))
                    || heroJourneyUnlockLevels.get(normalizeEquipId(eq.name));
                const isCraftPrelevel = eq.type === 'legendary'
                    && hasPaidCraftPass
                    && (
                        isEligibleForCraftPassPrelevel(eq.key, 'legendary', prevStateForTrack, refDate)
                        || isEligibleForCraftPassPrelevel(eq.key, 'legendary', prevStateForTrack, prevDate)
                    );
                if (hjUnlock && hjUnlock > 1) {
                    effectiveStart = hjUnlock;
                } else if (isCraftPrelevel) {
                    effectiveStart = CRAFT_PASS_PRELEVEL;
                } else {
                    effectiveStart = 1;
                }
            }

            if (nextLevel > effectiveStart) {
                const eqCost = sumEquipmentUpgradeRange(effectiveStart, nextLevel, eq.type, eq.costSchedule || 'classic');
                addOres(spent, eqCost);
                levelsGained += (nextLevel - effectiveStart);
                itemsUpgraded++;
            }
        }
        if (hasRegression) break;
    }

    return { spent, heroJourneyGains, levelsGained, itemsUpgraded, hasRegression, nodesCrossed };
}

/**
 * Evaluates and computes an Auto Predict stored-ores update for a verified Supercell API refresh.
 * Never mutates inputs. Returns next storedOres state, pause transitions, and diagnostics.
 *
 * @param {Record<string, any>} prevPlayerState - Prior player partition before API merge.
 * @param {import('../../core/types.js').PlayerProfile | Record<string, any>} nextPlayerProfile - Fresh sanitized API profile.
 * @param {number} [nowMs=Date.now()] - Current epoch timestamp in milliseconds.
 * @returns {{
 *   status: 'disabled' | 'ineligible' | 'ok' | 'paused_stale_absence' | 'paused_drift' | 'needs_manual_update',
 *   mutated: boolean,
 *   justPaused: boolean,
 *   pausedReason: string | null,
 *   nextStoredOres: import('../../core/types.js').StoredOres | null,
 *   summary: import('../../core/types.js').AutoPredictSummary | null
 * }}
 */
export function calculateAutoPredictUpdate(prevPlayerState, nextPlayerProfile, nowMs = Date.now()) {
    const storedOres = prevPlayerState?.storedOres;
    /**
     * @param {'disabled' | 'ineligible' | 'ok' | 'paused_stale_absence' | 'paused_drift' | 'needs_manual_update'} [status='ok']
     * @param {string | null} [pausedReason=null]
     */
    const noOp = (status = 'ok', pausedReason = null) => ({
        status, mutated: false, justPaused: false, pausedReason, nextStoredOres: null, summary: null
    });

    if (!storedOres?.autoPredict) return noOp('disabled');
    const nextEligibility = evaluateAutoPredictEligibility({ playerProfile: nextPlayerProfile });
    if (!nextEligibility.eligible) return noOp('ineligible');

    const safeNow = Number.isFinite(nowMs) && nowMs > 0 ? Math.trunc(nowMs) : Date.now();
    const nextSnapshot = createAutoPredictSnapshot(nextPlayerProfile);
    const prevAutoState = storedOres.autoPredictState;

    // Missing snapshot or upgrading from pre-Blacksmith TH (<8) -> establish baseline cleanly
    if (!prevAutoState?.snapshot || (Number(prevAutoState.snapshot.townHallLevel) || 0) < AUTO_PREDICT_LIMITS.MIN_TOWN_HALL) {
        return {
            status: 'ok',
            mutated: true,
            justPaused: false,
            pausedReason: null,
            nextStoredOres: { ...storedOres, autoPredictState: createInitialAutoPredictState(nextPlayerProfile, safeNow) },
            summary: null
        };
    }

    const syncSnapshotOnly = (status, pausedReason = null) => ({
        status, mutated: true, justPaused: false, pausedReason, summary: null,
        nextStoredOres: { ...storedOres, autoPredictState: { ...prevAutoState, lastSyncedAt: safeNow, snapshot: nextSnapshot } }
    });

    // Already paused -> keep snapshot synced silently until user verifies manually
    if (prevAutoState.status !== 'ok') {
        const reason = prevAutoState.pausedReason || null;
        if (JSON.stringify(prevAutoState.snapshot) === JSON.stringify(nextSnapshot)) {
            return noOp(/** @type {any} */ (prevAutoState.status), reason);
        }
        return syncSnapshotOnly(/** @type {any} */ (prevAutoState.status), reason);
    }

    const lastSyncedAt = Number(prevAutoState.lastSyncedAt) || safeNow;
    const lastManualVerifiedAt = Number(prevAutoState.lastManualVerifiedAt) || lastSyncedAt;
    const lastAccruedAt = Number(prevAutoState.lastAccruedAt) || lastSyncedAt;
    if (safeNow < lastSyncedAt) return noOp('ok');

    const buildPauseOutcome = (status, pausedReason, pausedDetails = null) => ({
        status,
        mutated: true,
        justPaused: true,
        pausedReason,
        nextStoredOres: {
            ...storedOres,
            autoPredictState: { ...prevAutoState, status, pausedReason, pausedDetails, lastSyncedAt: safeNow, snapshot: nextSnapshot }
        },
        summary: null
    });

    // Guardrail 1: Long absence (> 14 days since last sync)
    const daysSinceLastSync = (safeNow - lastSyncedAt) / MS_PER_DAY;
    if (daysSinceLastSync > AUTO_PREDICT_LIMITS.MAX_SYNC_GAP_DAYS) {
        return buildPauseOutcome('paused_stale_absence', 'stale_absence', { daysAway: Math.floor(daysSinceLastSync) });
    }
    // Guardrail 2: Unverified drift (> 30 days since last manual verification)
    const daysSinceVerified = (safeNow - lastManualVerifiedAt) / MS_PER_DAY;
    if (daysSinceVerified > AUTO_PREDICT_LIMITS.MAX_UNVERIFIED_DAYS) {
        return buildPauseOutcome('paused_drift', 'drift', { daysAway: Math.floor(daysSinceVerified) });
    }

    const progress = computeSnapshotProgressDelta(prevAutoState.snapshot, nextSnapshot, prevPlayerState, safeNow, lastSyncedAt);
    if (progress.hasRegression) return buildPauseOutcome('needs_manual_update', 'anomaly_regression', null);

    // Guardrail 4: Hard 100% storage cap spend in a single sync gap -> always invalidate & trigger check-in
    if (ORE_TYPES.some(ore => progress.spent[ore] >= STORAGE_LIMITS[ore])) {
        return buildPauseOutcome('needs_manual_update', 'spend_cap_exceeded', {
            spent: progress.spent, levelsGained: progress.levelsGained, itemsUpgraded: progress.itemsUpgraded
        });
    }

    const wholeDaysElapsed = Math.max(0, Math.floor((safeNow - lastAccruedAt) / MS_PER_DAY));
    const thUpgradeDetected = nextSnapshot.townHallLevel > (Number(prevAutoState.snapshot.townHallLevel) || 0);
    const activeBoostDays = thUpgradeDetected
        ? TH_UPGRADE_4X_BOOST_DAYS
        : Math.max(0, Number(prevAutoState.thBoostDaysRemaining) || 0);

    // Zero-activity no-op refresh
    if (wholeDaysElapsed === 0 && progress.levelsGained === 0 && progress.nodesCrossed === 0 && !thUpgradeDetected) {
        return JSON.stringify(prevAutoState.snapshot) === JSON.stringify(nextSnapshot)
            ? noOp('ok')
            : syncSnapshotOnly('ok');
    }

    const baseline = {
        shiny: Math.max(0, Math.round(Number(storedOres.shiny) || 0)),
        glowy: Math.max(0, Math.round(Number(storedOres.glowy) || 0)),
        starry: Math.max(0, Math.round(Number(storedOres.starry) || 0))
    };

    const { freeInflow, prospectorDelta } = computeElapsedIncomeAccrual(
        prevPlayerState, lastAccruedAt, wholeDaysElapsed, baseline, nextSnapshot.townHallLevel, activeBoostDays
    );
    const accrued = {
        shiny: freeInflow.shiny + prospectorDelta.shiny,
        glowy: freeInflow.glowy + prospectorDelta.glowy,
        starry: freeInflow.starry + prospectorDelta.starry
    };

    const tolerance = getAutoPredictJitterTolerance(nextSnapshot.townHallLevel);
    const nextBalances = createZeroOres();
    let clampedToZero = false;

    // Unified Cap & Overflow formula (keeps overflow outflows separate from wasted free inflows)
    for (const ore of ORE_TYPES) {
        const cap = STORAGE_LIMITS[ore];
        const B = baseline[ore];
        const totalPositiveInflow = freeInflow[ore] + progress.heroJourneyGains[ore] + Math.max(0, prospectorDelta[ore]);
        const prospectorOutflow = Math.max(0, -prospectorDelta[ore]);
        const S = progress.spent[ore];

        let net;
        if (B > cap && storedOres.allowOverflow) {
            const afterOutflow = B - S - prospectorOutflow;
            if (S + prospectorOutflow === 0) {
                nextBalances[ore] = B;
                continue;
            }
            if (afterOutflow >= cap) {
                nextBalances[ore] = Math.round(afterOutflow);
                continue;
            }
            net = afterOutflow + totalPositiveInflow;
        } else {
            net = B + totalPositiveInflow - prospectorOutflow - S;
        }

        if (net < -tolerance[ore]) {
            return buildPauseOutcome('needs_manual_update', 'unaccounted_spend', {
                spent: progress.spent, levelsGained: progress.levelsGained, itemsUpgraded: progress.itemsUpgraded
            });
        }
        if (net < 0) clampedToZero = true;
        nextBalances[ore] = Math.min(cap, Math.max(0, Math.round(net)));
    }

    // Gentle Reminder Cap: >= 70% of storage cap spent in at least 2 ore types (NO invalidation)
    const heavySpendOreCount = ORE_TYPES.filter(
        ore => progress.spent[ore] >= Math.round(STORAGE_LIMITS[ore] * AUTO_PREDICT_LIMITS.HEAVY_SPEND_RATIO)
    ).length;
    const isHeavyTrigger = heavySpendOreCount >= AUTO_PREDICT_LIMITS.HEAVY_SPEND_MIN_ORE_TYPES;
    const nextSoftReminder = isHeavyTrigger ? 'heavy_spend' : (prevAutoState.softReminder || null);
    let nextSoftReminderSpent = null;
    if (nextSoftReminder === 'heavy_spend') {
        nextSoftReminderSpent = { ...createZeroOres(), ...(prevAutoState.softReminderSpent || {}) };
        if (isHeavyTrigger) addOres(nextSoftReminderSpent, progress.spent);
    }

    const nextAccruedAt = wholeDaysElapsed > 0
        ? (lastAccruedAt + wholeDaysElapsed * MS_PER_DAY)
        : lastAccruedAt;
    const remainingBoostDays = Math.max(0, activeBoostDays - wholeDaysElapsed);

    /** @type {import('../../core/types.js').AutoPredictSummary} */
    const summary = {
        daysAccrued: wholeDaysElapsed,
        accrued,
        heroJourneyGains: progress.heroJourneyGains,
        spent: progress.spent,
        levelsGained: progress.levelsGained,
        itemsUpgraded: progress.itemsUpgraded,
        clampedToZero,
        heavySpendOreCount
    };

    return {
        status: 'ok',
        mutated: true,
        justPaused: false,
        pausedReason: null,
        nextStoredOres: {
            ...storedOres,
            shiny: nextBalances.shiny,
            glowy: nextBalances.glowy,
            starry: nextBalances.starry,
            autoPredictState: {
                ...prevAutoState,
                status: 'ok',
                pausedReason: null,
                pausedDetails: null,
                softReminder: nextSoftReminder,
                softReminderSpent: nextSoftReminderSpent,
                thBoostDaysRemaining: remainingBoostDays,
                lastAccruedAt: nextAccruedAt,
                lastSyncedAt: safeNow,
                lastPredictedAt: safeNow,
                lastSummary: summary,
                snapshot: nextSnapshot
            }
        },
        summary
    };
}
