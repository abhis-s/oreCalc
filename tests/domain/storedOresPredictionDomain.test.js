import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { FREE_WEEKLY_GLOWY, STORAGE_LIMITS, STORAGE_OVERFLOW_LIMITS } from '../../js/core/constants.js';
import { getEquipmentUpgradeCost, usesStarryOre } from '../../js/data/equipmentCommonData.js';
import { getStarBonusForTownHall } from '../../js/data/incomeSources/starBonus.js';
import { WAR_ORE_MAX_LIMITS, getWarOreValue } from '../../js/data/incomeSources/warOres.js';
import { getQuestChestReward } from '../../js/domain/income/heroJourneyIncome.js';
import { getEquipmentUnlockLevelForTH, getNodeTownHallLevel } from '../../js/domain/income/heroJourneyLevels.js';
import { convertOres, getStepValue } from '../../js/domain/income/prospectorManager.js';
import { shouldPromptStoredOresReminder } from '../../js/domain/equipment/storageGoalDomain.js';
import {
    AUTO_PREDICT_LIMITS,
    calculateAutoPredictUpdate,
    createInitialAutoPredictState,
    evaluateAutoPredictEligibility,
    getAutoPredictJitterTolerance,
    validateAutoPredictConfig
} from '../../js/domain/equipment/storedOresPredictionDomain.js';

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

/**
 * Computes exact upgrade cost from level `from` (exclusive) to `to` (inclusive) via canonical data.
 * @param {'common' | 'epic' | 'legendary'} rarity
 * @param {number} from
 * @param {number} to
 * @param {'classic' | 'modern'} [costSchedule='classic']
 */
function exactUpgradeCost(rarity, from, to, costSchedule = 'classic') {
    const cost = { shiny: 0, glowy: 0, starry: 0 };
    const starry = usesStarryOre(rarity);
    for (let lvl = from + 1; lvl <= to; lvl++) {
        const step = getEquipmentUpgradeCost(lvl, rarity, costSchedule);
        cost.shiny += step.shiny || 0;
        cost.glowy += step.glowy || 0;
        if (starry) cost.starry += step.starry || 0;
    }
    return cost;
}

/**
 * Creates a clean synced player fixture with Auto Predict enabled and anchored at `anchorMs`.
 */
function buildSyncedPlayer({
    tag = '8PJYGUJC',
    th = 16,
    stored = { shiny: 20000, glowy: 2000, starry: 300 },
    allowOverflow = false,
    equipment = { 'Barbarian Puppet': 10, 'Spiky Ball': 18 },
    ownedHeroes = { 'Barbarian King': { level: 50, maxLevel: 95, equipment: [] } },
    income = {},
    planner = {},
    heroJourney = { acceleratedRewards: false },
    anchorMs = Date.UTC(2026, 10, 18, 12, 0, 0) // Wed Nov 18, 2026 12:00 UTC (non-CWL, non-event month)
} = {}) {
    const playerProfile = {
        tag,
        name: 'Test Player',
        townHallLevel: th,
        ownedHeroes,
        ownedEquipment: { ...equipment }
    };
    const defaultIncome = {
        clanWar: {
            enabled: false,
            warsPerMonth: 0,
            winRate: 70,
            drawRate: 0,
            oresPerAttack: {
                shiny: getWarOreValue('shiny', th),
                glowy: getWarOreValue('glowy', th),
                starry: getWarOreValue('starry', th)
            }
        },
        cwl: {
            enabled: false,
            hitsPerSeason: 0,
            winRate: 50,
            drawRate: 0,
            oresPerAttack: { shiny: 0, glowy: 0, starry: 0 }
        },
        raidMedals: { enabled: false, earned: 1200, packs: { shiny: 0, glowy: 0, starry: 0 } },
        gems: { enabled: false, packs: { shiny: 0, glowy: 0, starry: 0 } },
        eventPass: { enabled: false, eventPass: false, includeEquipment: false, bonusTrackMedals: 0, purchasedMedals: 0, trader: { enabled: false, packs: { shiny: 0, glowy: 0, starry: 0 } } },
        eventTrader: { enabled: false, packs: { shiny: 0, glowy: 0, starry: 0 } },
        craftPass: { craftPass: false },
        shopOffers: { enabled: false, selectedSet: '0', purchases: {}, '0': {} },
        supercellEvents: { enabled: false, worldChampionship: false },
        prospector: { goldPass: false, assistedConversion: false, fromOre: 'shiny', toOre: 'glowy', fromAmount: 0 },
        starBonus: { '2x': { frequency: 2, duration: 5, lastEvent: '2026-05' }, thUpgrades: {} }
    };

    const mergedIncome = { ...defaultIncome, ...income };
    const autoPredictState = createInitialAutoPredictState(playerProfile, anchorMs);

    return {
        playerProfile,
        income: mergedIncome,
        planner: { calendar: { dates: {}, customChipData: {} }, ...planner },
        heroJourney,
        storedOres: {
            shiny: stored.shiny,
            glowy: stored.glowy,
            starry: stored.starry,
            allowOverflow,
            lastUpdated: anchorMs,
            autoPredict: true,
            autoPredictState
        }
    };
}

describe('Stored Ores Auto Predict Domain Engine', () => {

    test('evaluateAutoPredictEligibility disables Guest (DEFAULT0) and synced TH <= 7, enables synced TH >= 8', () => {
        assert.deepEqual(
            evaluateAutoPredictEligibility({ savedPlayerTags: ['DEFAULT0'], playerProfile: null }),
            { eligible: false, hardBlockReason: 'guest', townHallLevel: 0 }
        );
        assert.deepEqual(
            evaluateAutoPredictEligibility({ playerProfile: { tag: 'DEFAULT0', townHallLevel: 16, ownedEquipment: {} } }),
            { eligible: false, hardBlockReason: 'guest', townHallLevel: 0 }
        );
        assert.deepEqual(
            evaluateAutoPredictEligibility({ playerProfile: { tag: '8PJYGUJC', townHallLevel: 7, ownedEquipment: {} } }),
            { eligible: false, hardBlockReason: 'low_th', townHallLevel: 7 }
        );
        assert.deepEqual(
            evaluateAutoPredictEligibility({ playerProfile: { tag: '8PJYGUJC', townHallLevel: 8, ownedEquipment: {} } }),
            { eligible: true, hardBlockReason: null, townHallLevel: 8 }
        );
        assert.deepEqual(
            evaluateAutoPredictEligibility({ playerProfile: { tag: '8PJYGUJC', townHallLevel: 19, ownedEquipment: {} } }),
            { eligible: true, hardBlockReason: null, townHallLevel: 19 }
        );
    });

    test('validateAutoPredictConfig requires non-zero Blacksmith ores and Clan War yields while allowing 0 for CWL', () => {
        const allZeroStored = validateAutoPredictConfig({
            storedOres: { shiny: 0, glowy: 0, starry: 0 },
            clanWar: { warsPerMonth: 8, oresPerAttack: { shiny: 1110, glowy: 39, starry: 6 } },
            cwl: { hitsPerSeason: 0, oresPerAttack: { shiny: 0, glowy: 0, starry: 0 } }
        }, 16);
        assert.equal(allZeroStored.valid, false);
        assert.ok(allZeroStored.errors.includes('storedOresRequired'));

        const negativeStored = validateAutoPredictConfig({
            storedOres: { shiny: -10, glowy: 500, starry: 0 },
            clanWar: { warsPerMonth: 8, oresPerAttack: { shiny: 1110, glowy: 39, starry: 6 } },
            cwl: { hitsPerSeason: 0, oresPerAttack: { shiny: 0, glowy: 0, starry: 0 } }
        }, 16);
        assert.equal(negativeStored.valid, false);
        assert.ok(negativeStored.errors.includes('storedOresRequired'));

        const singleNonZeroStored = validateAutoPredictConfig({
            storedOres: { shiny: 0, glowy: 0, starry: 1 },
            clanWar: { warsPerMonth: 8, oresPerAttack: { shiny: 1110, glowy: 39, starry: 6 } },
            cwl: { hitsPerSeason: 0, oresPerAttack: { shiny: 0, glowy: 0, starry: 0 } }
        }, 16);
        assert.equal(singleNonZeroStored.valid, true);

        const missingWar = validateAutoPredictConfig({
            storedOres: { shiny: 1000, glowy: 0, starry: 0 },
            clanWar: { warsPerMonth: 8, oresPerAttack: { shiny: 0, glowy: 39, starry: 6 } },
            cwl: { hitsPerSeason: 0, oresPerAttack: { shiny: 0, glowy: 0, starry: 0 } }
        }, 16);
        assert.equal(missingWar.valid, false);
        assert.ok(missingWar.errors.includes('clanWarYieldsRequired'));
        assert.deepEqual(missingWar.missingWarOres, ['shiny']);

        // TH8 has 0 starry war yield, so starry: 0 is valid for TH8 Clan War
        const th8Valid = validateAutoPredictConfig({
            storedOres: { shiny: 500, glowy: 20, starry: 0 },
            clanWar: { warsPerMonth: 4, oresPerAttack: { shiny: 380, glowy: 15, starry: 0 } },
            cwl: { hitsPerSeason: 0, oresPerAttack: { shiny: 0, glowy: 0, starry: 0 } }
        }, 8);
        assert.equal(th8Valid.valid, true);

        // TH16 requires starry > 0 for Clan War, while CWL allows 0 hits and 0 yields
        const th16MissingStarry = validateAutoPredictConfig({
            storedOres: { shiny: 500, glowy: 0, starry: 0 },
            clanWar: { warsPerMonth: 8, oresPerAttack: { shiny: 1110, glowy: 39, starry: 0 } },
            cwl: { hitsPerSeason: 7, oresPerAttack: { shiny: 0, glowy: 0, starry: 0 } }
        }, 16);
        assert.equal(th16MissingStarry.valid, false);
        assert.deepEqual(th16MissingStarry.missingWarOres, ['starry']);

        const th16ValidWithZeroCwl = validateAutoPredictConfig({
            storedOres: { shiny: 100, glowy: 0, starry: 0 },
            clanWar: { warsPerMonth: 8, oresPerAttack: { shiny: 1110, glowy: 39, starry: 6 } },
            cwl: { hitsPerSeason: 0, oresPerAttack: { shiny: 0, glowy: 0, starry: 0 } }
        }, 16);
        assert.equal(th16ValidWithZeroCwl.valid, true);

        const invalidBlankCwl = validateAutoPredictConfig({
            storedOres: { shiny: 100, glowy: 0, starry: 0 },
            clanWar: { warsPerMonth: 8, oresPerAttack: { shiny: 1110, glowy: 39, starry: 6 } },
            cwl: { hitsPerSeason: 7, oresPerAttack: { shiny: '', glowy: 0, starry: 0 } }
        }, 16);
        assert.equal(invalidBlankCwl.valid, false);
        assert.ok(invalidBlankCwl.errors.includes('cwlYieldsInvalid'));
    });

    test('deducts exact Common, Epic, and Legendary upgrade spend on same-day sync without advancing accrual cursor', () => {
        const anchorMs = Date.UTC(2026, 10, 18, 10, 0, 0);
        const prevState = buildSyncedPlayer({
            th: 18,
            stored: { shiny: 30000, glowy: 3000, starry: 500 },
            equipment: {
                'Barbarian Puppet': 11, // common: 11 -> 12 (level 12 has starry in classic table, must NOT deduct starry!)
                'Spiky Ball': 17,       // epic classic: 17 -> 18
                'Blizzard Axe': 15      // legendary modern: 15 -> 18
            },
            anchorMs
        });

        const nextProfile = {
            ...prevState.playerProfile,
            ownedEquipment: {
                'Barbarian Puppet': 12,
                'Spiky Ball': 18,
                'Blizzard Axe': 18
            }
        };

        const res = calculateAutoPredictUpdate(prevState, nextProfile, anchorMs + 3 * MS_PER_HOUR);
        assert.equal(res.status, 'ok');
        assert.equal(res.mutated, true);

        const commonCost = exactUpgradeCost('common', 11, 12, 'classic');
        const epicCost = exactUpgradeCost('epic', 17, 18, 'classic');
        const legCost = exactUpgradeCost('legendary', 15, 18, 'modern');
        const expectedSpent = {
            shiny: commonCost.shiny + epicCost.shiny + legCost.shiny,
            glowy: commonCost.glowy + epicCost.glowy + legCost.glowy,
            starry: epicCost.starry + legCost.starry // common must contribute 0 starry
        };

        assert.equal(commonCost.starry, 0);
        assert.deepEqual(res.summary.spent, expectedSpent);
        assert.equal(res.nextStoredOres.shiny, 30000 - expectedSpent.shiny);
        assert.equal(res.nextStoredOres.glowy, 3000 - expectedSpent.glowy);
        assert.equal(res.nextStoredOres.starry, 500 - expectedSpent.starry);
        // Sub-24h refresh keeps lastAccruedAt anchored to avoid Zeno's paradox
        assert.equal(res.nextStoredOres.autoPredictState.lastAccruedAt, anchorMs);

        // Next refresh 25 hours after original anchor accrues exactly 1 full day of TH18 Star Bonus
        const nextDayState = {
            ...prevState,
            playerProfile: nextProfile,
            storedOres: res.nextStoredOres
        };
        const resDay1 = calculateAutoPredictUpdate(nextDayState, nextProfile, anchorMs + 25 * MS_PER_HOUR);
        const sb18 = getStarBonusForTownHall(18);
        assert.equal(resDay1.status, 'ok');
        assert.equal(resDay1.summary.daysAccrued, 1);
        assert.equal(resDay1.nextStoredOres.shiny, res.nextStoredOres.shiny + sb18.shiny);
        assert.equal(resDay1.nextStoredOres.glowy, res.nextStoredOres.glowy + sb18.glowy);
        assert.equal(resDay1.nextStoredOres.starry, res.nextStoredOres.starry + sb18.starry);
        assert.equal(resDay1.nextStoredOres.autoPredictState.lastAccruedAt, anchorMs + MS_PER_DAY);
    });

    test('handles Hero Journey milestone crossings, pre-leveled Hero Journey unlock, and Craft Pass Lv15 unlock', () => {
        const anchorMs = Date.UTC(2026, 11, 15, 12, 0, 0); // Dec 15, 2026 (Blizzard Axe releaseMonth 2026-12)
        // Start at cumulative hero level 48 (TH12) -> cross Node 50 (Archer Queen Frozen Arrow unlock)
        const prevState = buildSyncedPlayer({
            th: 12,
            stored: { shiny: 20000, glowy: 2000, starry: 200 },
            equipment: { 'Barbarian Puppet': 10 },
            ownedHeroes: {
                'Barbarian King': { level: 24, maxLevel: 65, equipment: [] },
                'Archer Queen': { level: 24, maxLevel: 65, equipment: [] }
            },
            income: { craftPass: { craftPass: true } },
            anchorMs
        });

        const node50TH = getNodeTownHallLevel(50);
        const expectedFreeUnlockLevel = getEquipmentUnlockLevelForTH(node50TH);

        // Player reaches cumulative 50 (crosses Node 50), unlocks Frozen Arrow at freeUnlockLevel + 1,
        // and unlocks Blizzard Axe at Lv 16 via paid Craft Pass (Lv 15 free pre-level -> only pays Lv 16).
        const nextProfile = {
            ...prevState.playerProfile,
            ownedHeroes: {
                'Barbarian King': { level: 25, maxLevel: 65, equipment: [] },
                'Archer Queen': { level: 25, maxLevel: 65, equipment: [] }
            },
            ownedEquipment: {
                'Barbarian Puppet': 10,
                'Frozen Arrow': expectedFreeUnlockLevel + 1,
                'Blizzard Axe': 16
            }
        };

        const res = calculateAutoPredictUpdate(prevState, nextProfile, anchorMs + 2 * MS_PER_HOUR);
        assert.equal(res.status, 'ok');
        const faPaidCost = exactUpgradeCost('epic', expectedFreeUnlockLevel, expectedFreeUnlockLevel + 1, 'classic');
        const baPaidCost = exactUpgradeCost('legendary', 15, 16, 'modern');
        assert.deepEqual(res.summary.spent, {
            shiny: faPaidCost.shiny + baPaidCost.shiny,
            glowy: faPaidCost.glowy + baPaidCost.glowy,
            starry: faPaidCost.starry + baPaidCost.starry
        });

        // Also test crossing an Ore node (29: +2500 shiny) + Quest node (35) in normal mode
        const prevOreNode = buildSyncedPlayer({
            th: 10,
            stored: { shiny: 1000, glowy: 100, starry: 10 },
            equipment: { 'Barbarian Puppet': 10 },
            ownedHeroes: { 'Barbarian King': { level: 28, maxLevel: 40, equipment: [] } },
            anchorMs
        });
        const nextOreProfile = {
            ...prevOreNode.playerProfile,
            ownedHeroes: { 'Barbarian King': { level: 36, maxLevel: 40, equipment: [] } }
        };
        const oreRes = calculateAutoPredictUpdate(prevOreNode, nextOreProfile, anchorMs + MS_PER_HOUR);
        const quest35 = getQuestChestReward(Math.max(10, getNodeTownHallLevel(35)), 'normal');
        assert.equal(oreRes.status, 'ok');
        assert.equal(oreRes.summary.heroJourneyGains.shiny, 2500 + quest35.shiny);
        assert.equal(oreRes.summary.heroJourneyGains.glowy, quest35.glowy);
        assert.equal(oreRes.summary.heroJourneyGains.starry, quest35.starry);
    });

    test('accrues Tuesday 08:00 UTC trader reset, CWL window vs non-CWL, and TH upgrade 4x boost accurately', () => {
        // Monday Nov 16, 2026 12:00 UTC -> Wednesday Nov 18, 2026 12:00 UTC (2 full days, crosses Tue 08:00 UTC once)
        const monMs = Date.UTC(2026, 10, 16, 12, 0, 0);
        const prevState = buildSyncedPlayer({
            th: 16,
            stored: { shiny: 5000, glowy: 500, starry: 50 },
            income: {
                raidMedals: { enabled: true, earned: 1200, packs: { shiny: 0, glowy: 1, starry: 2 } },
                gems: { enabled: false, packs: { shiny: 0, glowy: 0, starry: 0 } },
                cwl: { enabled: true, hitsPerSeason: 7, winRate: 100, drawRate: 0, oresPerAttack: { shiny: 1110, glowy: 39, starry: 6 } }
            },
            anchorMs: monMs
        });

        const res = calculateAutoPredictUpdate(prevState, prevState.playerProfile, monMs + 2 * MS_PER_DAY);
        const sb16 = getStarBonusForTownHall(16);
        assert.equal(res.status, 'ok');
        assert.equal(res.summary.daysAccrued, 2);
        // Nov 17-18 is outside CWL (days 3-9) so CWL contributes 0; Tuesday reset adds raid (50 glowy, 10 starry) + free 10 glowy
        assert.equal(res.summary.accrued.shiny, 2 * sb16.shiny);
        assert.equal(res.summary.accrued.glowy, 2 * sb16.glowy + 50 + FREE_WEEKLY_GLOWY);
        assert.equal(res.summary.accrued.starry, 2 * sb16.starry + 10);

        // Verify TH upgrade detected on refresh (TH15 -> TH16) credits 4x Star Bonus boost
        const th15State = buildSyncedPlayer({
            th: 15,
            stored: { shiny: 1000, glowy: 100, starry: 10 },
            anchorMs: Date.UTC(2026, 10, 18, 12, 0, 0) // Wed -> Thu (no Tuesday reset)
        });
        const th16Profile = { ...th15State.playerProfile, townHallLevel: 16 };
        const thRes = calculateAutoPredictUpdate(th15State, th16Profile, Date.UTC(2026, 10, 19, 12, 0, 0));
        assert.equal(thRes.status, 'ok');
        assert.equal(thRes.summary.accrued.shiny, 4 * sb16.shiny);
        assert.equal(thRes.summary.accrued.glowy, 4 * sb16.glowy);
        assert.equal(thRes.summary.accrued.starry, 4 * sb16.starry);
    });

    test('never invalidates just because prediction hits storage cap on one ore type, and preserves paid overflow', () => {
        const anchorMs = Date.UTC(2026, 10, 18, 12, 0, 0);
        // Shiny is near 50,000 cap; player earns 3 days of Star Bonus (pushing Shiny past cap) and spends on a Common to dump overflow
        const prevState = buildSyncedPlayer({
            th: 19,
            stored: { shiny: STORAGE_LIMITS.shiny - 500, glowy: 1200, starry: 100 },
            equipment: { 'Barbarian Puppet': 15 },
            anchorMs
        });
        const nextProfile = {
            ...prevState.playerProfile,
            ownedEquipment: { 'Barbarian Puppet': 17 } // Lv 16 + Lv 17 common spend (shiny only)
        };
        const res = calculateAutoPredictUpdate(prevState, nextProfile, anchorMs + 3 * MS_PER_DAY);
        assert.equal(res.status, 'ok');
        assert.equal(res.justPaused, false);
        assert.ok(res.nextStoredOres.shiny <= STORAGE_LIMITS.shiny);
        assert.equal(res.nextStoredOres.autoPredictState.status, 'ok');

        // Paid overflow (65,000 Shiny) is preserved on free income accrual without inflating overflow
        const overflowState = buildSyncedPlayer({
            th: 19,
            stored: { shiny: 65000, glowy: 2000, starry: 200 },
            allowOverflow: true,
            anchorMs
        });
        const ovRes = calculateAutoPredictUpdate(overflowState, overflowState.playerProfile, anchorMs + 2 * MS_PER_DAY);
        assert.equal(ovRes.status, 'ok');
        assert.equal(ovRes.nextStoredOres.shiny, 65000);
    });

    test('hard invalidates on 100% spend cap, absence (>14d), drift (>30d), unaccounted spend, and regression', () => {
        const anchorMs = Date.UTC(2026, 10, 1, 12, 0, 0);

        // 1. Sync absence > 14 days
        const absenceState = buildSyncedPlayer({ th: 16, anchorMs });
        const absRes = calculateAutoPredictUpdate(absenceState, absenceState.playerProfile, anchorMs + 15 * MS_PER_DAY);
        assert.equal(absRes.status, 'paused_stale_absence');
        assert.equal(absRes.justPaused, true);
        assert.equal(absRes.nextStoredOres.shiny, absenceState.storedOres.shiny);

        // 2. Manual verification drift > 30 days (even with recent lastSyncedAt)
        const driftState = buildSyncedPlayer({ th: 16, anchorMs });
        driftState.storedOres.autoPredictState.lastManualVerifiedAt = anchorMs - 25 * MS_PER_DAY;
        const driftRes = calculateAutoPredictUpdate(driftState, driftState.playerProfile, anchorMs + 6 * MS_PER_DAY);
        assert.equal(driftRes.status, 'paused_drift');
        assert.equal(driftRes.justPaused, true);

        // 3. Hard 100% storage cap spend in one gap (spending >= 50,000 Shiny across multiple epics)
        const bigCapState = buildSyncedPlayer({
            th: 19,
            stored: { shiny: STORAGE_LIMITS.shiny, glowy: STORAGE_LIMITS.glowy, starry: STORAGE_LIMITS.starry },
            equipment: { 'Spiky Ball': 1, 'Giant Gauntlet': 1 },
            anchorMs
        });
        const bigCapNext = {
            ...bigCapState.playerProfile,
            ownedEquipment: { 'Spiky Ball': 27, 'Giant Gauntlet': 18 }
        };
        const spendCapRes = calculateAutoPredictUpdate(bigCapState, bigCapNext, anchorMs + 2 * MS_PER_HOUR);
        assert.equal(spendCapRes.status, 'needs_manual_update');
        assert.equal(spendCapRes.pausedReason, 'spend_cap_exceeded');
        assert.equal(spendCapRes.justPaused, true);
        assert.equal(spendCapRes.nextStoredOres.shiny, STORAGE_LIMITS.shiny);

        // 4. Unaccounted spend exceeding jitter tolerance vs within jitter tolerance
        const tol16 = getAutoPredictJitterTolerance(16);
        const epicLvl24Cost = exactUpgradeCost('epic', 23, 24, 'classic'); // 3300 shiny, 600 glowy, 120 starry
        const lowBalState = buildSyncedPlayer({
            th: 16,
            stored: { shiny: 500, glowy: 0, starry: 0 },
            equipment: { 'Spiky Ball': 23 },
            anchorMs
        });
        const lowBalNext = { ...lowBalState.playerProfile, ownedEquipment: { 'Spiky Ball': 24 } };
        const unaccRes = calculateAutoPredictUpdate(lowBalState, lowBalNext, anchorMs + MS_PER_HOUR);
        assert.equal(unaccRes.status, 'needs_manual_update');
        assert.equal(unaccRes.pausedReason, 'unaccounted_spend');

        // Within jitter tolerance (shortfall < tolerance) clamps cleanly to 0 without pausing
        const minorShortfallState = buildSyncedPlayer({
            th: 16,
            stored: {
                shiny: Math.max(0, epicLvl24Cost.shiny - Math.floor(tol16.shiny / 2)),
                glowy: Math.max(0, epicLvl24Cost.glowy - Math.floor(tol16.glowy / 2)),
                starry: Math.max(0, epicLvl24Cost.starry - Math.floor(tol16.starry / 2))
            },
            equipment: { 'Spiky Ball': 23 },
            anchorMs
        });
        const minorRes = calculateAutoPredictUpdate(minorShortfallState, lowBalNext, anchorMs + MS_PER_HOUR);
        assert.equal(minorRes.status, 'ok');
        assert.equal(minorRes.summary.clampedToZero, true);
        assert.equal(minorRes.nextStoredOres.shiny, 0);

        // 5. Equipment level regression anomaly
        const regNext = { ...lowBalState.playerProfile, ownedEquipment: { 'Spiky Ball': 20 } };
        const regRes = calculateAutoPredictUpdate(lowBalState, regNext, anchorMs + MS_PER_HOUR);
        assert.equal(regRes.status, 'needs_manual_update');
        assert.equal(regRes.pausedReason, 'anomaly_regression');
    });

    test('triggers gentle reminder (NO invalidation) when >= 70% of storage cap spent in >= 2 ore types', () => {
        const anchorMs = Date.UTC(2026, 10, 18, 12, 0, 0);
        // Spiky Ball 6 -> 27: shiny=54,460 (too big!). Pick exact levels staying < 100% cap on all 3 ores while >= 70% on 2+ ores:
        // Two epics 15 -> 24: each is shiny 26,100, glowy 1,800, starry 270; wait check 2x shiny=52,200.
        // Try Spiky Ball 11 -> 24 + Giant Gauntlet 17 -> 21: let's compute exact costs dynamically!
        // Spiky Ball 11 -> 27: let's pick levels so 35,000 <= shiny < 50,000 AND 3,500 <= glowy < 5,000 AND starry < 1,000!
        // Each epic 11 -> 21: shiny 24,500, glowy 2,200, starry 200; plus 11 -> 18 on second epic: shiny 15,600, glowy 1,600, starry 100.
        // Sum: shiny = 40,100 (80.2% of 50k), glowy = 3,800 (76.0% of 5k), starry = 300 (30% of 1k)!
        const heavyState = buildSyncedPlayer({
            th: 19,
            stored: { shiny: 48000, glowy: 4800, starry: 800 },
            equipment: { 'Spiky Ball': 11, 'Giant Gauntlet': 11 },
            anchorMs
        });
        const heavyNext = {
            ...heavyState.playerProfile,
            ownedEquipment: { 'Spiky Ball': 21, 'Giant Gauntlet': 18 }
        };
        const res = calculateAutoPredictUpdate(heavyState, heavyNext, anchorMs + MS_PER_HOUR);
        assert.equal(res.status, 'ok');
        assert.equal(res.justPaused, false);
        assert.equal(res.summary.heavySpendOreCount, 2);
        assert.equal(res.nextStoredOres.autoPredictState.softReminder, 'heavy_spend');

        // Only 1 ore >= 70% cap (shiny >= 35,000 & < 50,000; glowy < 3,500; starry = 0 on Commons) -> NO soft reminder!
        const singleHeavyState = buildSyncedPlayer({
            th: 19,
            stored: { shiny: 48000, glowy: 4800, starry: 800 },
            equipment: { 'Barbarian Puppet': 1, 'Rage Vial': 9 },
            anchorMs
        });
        const singleHeavyNext = {
            ...singleHeavyState.playerProfile,
            ownedEquipment: { 'Barbarian Puppet': 17, 'Rage Vial': 17 }
        };
        const singleCost1 = exactUpgradeCost('common', 1, 17, 'classic');
        const singleCost2 = exactUpgradeCost('common', 9, 17, 'classic');
        assert.ok(singleCost1.shiny + singleCost2.shiny >= STORAGE_LIMITS.shiny * AUTO_PREDICT_LIMITS.HEAVY_SPEND_RATIO);
        assert.ok(singleCost1.shiny + singleCost2.shiny < STORAGE_LIMITS.shiny);
        assert.ok(singleCost1.glowy + singleCost2.glowy < STORAGE_LIMITS.glowy * AUTO_PREDICT_LIMITS.HEAVY_SPEND_RATIO);

        const singleRes = calculateAutoPredictUpdate(singleHeavyState, singleHeavyNext, anchorMs + MS_PER_HOUR);
        assert.equal(singleRes.status, 'ok');
        assert.equal(singleRes.summary.heavySpendOreCount, 1);
        assert.equal(singleRes.nextStoredOres.autoPredictState.softReminder, null);
    });

    test('shouldPromptStoredOresReminder relaxes healthy Auto Predict to 14d, prompts on pause/heavy spend, and honors snooze', () => {
        const now = Date.UTC(2026, 10, 20, 12, 0, 0);

        const healthyAuto = {
            shiny: 10000,
            glowy: 1000,
            starry: 100,
            allowOverflow: false,
            autoPredict: true,
            autoPredictState: { status: 'ok', softReminder: null, lastManualVerifiedAt: now - 5 * MS_PER_DAY }
        };
        // 5 days elapsed -> suppressed (unlike 48h manual reminder)
        assert.equal(shouldPromptStoredOresReminder({ storedOres: healthyAuto, lastUpdated: now - 5 * MS_PER_DAY, now }), false);

        // 15 days since manual verification -> triggers 14-day gentle check-in
        const staleCheckin = {
            ...healthyAuto,
            autoPredictState: { status: 'ok', softReminder: null, lastManualVerifiedAt: now - 15 * MS_PER_DAY }
        };
        assert.equal(shouldPromptStoredOresReminder({ storedOres: staleCheckin, lastUpdated: now - 15 * MS_PER_DAY, now }), true);

        // Paused Auto Predict -> prompts immediately
        const pausedAuto = {
            ...healthyAuto,
            autoPredictState: { status: 'needs_manual_update', pausedReason: 'spend_cap_exceeded', lastManualVerifiedAt: now - MS_PER_HOUR }
        };
        assert.equal(shouldPromptStoredOresReminder({ storedOres: pausedAuto, lastUpdated: now - MS_PER_HOUR, now }), true);

        // Gentle heavy spend reminder -> prompts check-in
        const heavyAuto = {
            ...healthyAuto,
            autoPredictState: { status: 'ok', softReminder: 'heavy_spend', lastManualVerifiedAt: now - MS_PER_HOUR }
        };
        assert.equal(shouldPromptStoredOresReminder({ storedOres: heavyAuto, lastUpdated: now - MS_PER_HOUR, now }), true);

        // Explicit 2-month snooze (lastUpdated in the future) suppresses even paused/heavy prompts
        assert.equal(shouldPromptStoredOresReminder({ storedOres: pausedAuto, lastUpdated: now + 60 * MS_PER_DAY, now }), false);

        // Dismissing check-in updates lastUpdated to suppress 14d nag while keeping lastManualVerifiedAt intact
        const dismissedHealthy = {
            ...healthyAuto,
            autoPredictState: { status: 'ok', softReminder: null, lastManualVerifiedAt: now - 16 * MS_PER_DAY }
        };
        assert.equal(shouldPromptStoredOresReminder({ storedOres: dismissedHealthy, lastUpdated: now - MS_PER_DAY, now }), false);

        // Meanwhile 30d hard drift still enforces strict pause against lastManualVerifiedAt even when synced recently
        const agedProfile = buildSyncedPlayer({ anchorMs: now - 31 * MS_PER_DAY });
        agedProfile.storedOres.autoPredictState.lastSyncedAt = now - MS_PER_DAY;
        const driftCheck = calculateAutoPredictUpdate(agedProfile, agedProfile.playerProfile, now);
        assert.equal(driftCheck.status, 'paused_drift');
    });

    test('persists 4x TH upgrade boost across same-day sync and consumes exact 6-day countdown', () => {
        const anchorMs = Date.UTC(2026, 10, 12, 12, 0, 0); // Thu Nov 12, 2026 (avoids snack days 10/24 & 2x window)
        const baseIncome = { starBonus: { '2x': { duration: 0, frequency: 2 } } };
        let player = buildSyncedPlayer({
            th: 15,
            stored: { shiny: 5000, glowy: 500, starry: 50 },
            income: baseIncome,
            anchorMs
        });

        // 1. Same-day sync upgrades TH 15 -> 16 before a 24h day boundary -> wholeDaysElapsed=0, preserves all 6 boost days
        const sameDayProfile = { ...player.playerProfile, townHallLevel: 16 };
        const step1 = calculateAutoPredictUpdate(player, sameDayProfile, anchorMs + 6 * MS_PER_HOUR);
        assert.equal(step1.mutated, true);
        assert.equal(step1.nextStoredOres.autoPredictState.thBoostDaysRemaining, 6);
        assert.equal(step1.nextStoredOres.autoPredictState.lastAccruedAt, anchorMs);

        // 2. Sync 2 whole days later -> accrues 2 days at 4x TH 16 Star Bonus, leaving 4 boost days
        player = { ...player, playerProfile: sameDayProfile, storedOres: step1.nextStoredOres };
        const sb16 = getStarBonusForTownHall(16);
        const step2 = calculateAutoPredictUpdate(player, sameDayProfile, anchorMs + 2 * MS_PER_DAY);
        assert.equal(step2.summary.accrued.shiny, sb16.shiny * 8);
        assert.equal(step2.summary.accrued.glowy, sb16.glowy * 8);
        assert.equal(step2.nextStoredOres.autoPredictState.thBoostDaysRemaining, 4);

        // 3. Sync 5 more days later (4 remaining at 4x + 1 normal day at 1x) -> 17x Star Bonus, boost hits 0
        player = { ...player, storedOres: step2.nextStoredOres };
        const step3 = calculateAutoPredictUpdate(player, sameDayProfile, anchorMs + 7 * MS_PER_DAY);
        assert.equal(step3.summary.accrued.shiny, sb16.shiny * 17);
        assert.equal(step3.nextStoredOres.autoPredictState.thBoostDaysRemaining, 0);
    });

    test('accrues scheduled 2x Star Bonus event windows and monthly Star Bonus Snack days', () => {
        const sb16 = getStarBonusForTownHall(16);
        const income2x = { starBonus: { '2x': { duration: 5, frequency: 2, lastEvent: '2026-05' } } }; // May->Jul->Sep->Nov 2026

        // Snack day 10 outside 2x window -> 1x base + 1x snack = 2x
        const nov9 = Date.UTC(2026, 10, 9, 12, 0, 0);
        const snackPlayer = buildSyncedPlayer({ stored: { shiny: 1000, glowy: 100, starry: 10 }, income: income2x, anchorMs: nov9 });
        const snackStep = calculateAutoPredictUpdate(snackPlayer, snackPlayer.playerProfile, nov9 + MS_PER_DAY);
        assert.equal(snackStep.summary.accrued.shiny, sb16.shiny * 2);

        // Nov 23..24 crosses Nov 23 (2x window start) and Nov 24 (Tuesday trader +10 glowy + 2x window + Snack day -> 3x) = 5x over 2 days
        const nov22 = Date.UTC(2026, 10, 22, 12, 0, 0);
        const eventPlayer = buildSyncedPlayer({ stored: { shiny: 1000, glowy: 100, starry: 10 }, income: income2x, anchorMs: nov22 });
        const eventStep = calculateAutoPredictUpdate(eventPlayer, eventPlayer.playerProfile, nov22 + 2 * MS_PER_DAY);
        assert.equal(eventStep.summary.accrued.shiny, sb16.shiny * 5);
        assert.equal(eventStep.summary.accrued.glowy, sb16.glowy * 5 + FREE_WEEKLY_GLOWY);
    });

    test('separates wasted free inflows from Prospector outflows during overflow and runs Assisted Prospector on background profiles', () => {
        const anchorMs = Date.UTC(2026, 10, 12, 12, 0, 0); // non-2x, non-snack day
        const sb16 = getStarBonusForTownHall(16);
        const stepSize = getStepValue('shiny', 'glowy');
        const requestedFrom = stepSize * 2 + 5; // unaligned; snaps down to stepSize * 2
        const snappedFrom = stepSize * 2;
        const convertedGlowy = convertOres('shiny', 'glowy', snappedFrom);

        const overflowPlayer = buildSyncedPlayer({
            stored: { shiny: STORAGE_LIMITS.shiny + 2000, glowy: 500, starry: 100 },
            allowOverflow: true,
            income: {
                starBonus: { '2x': { duration: 0 } },
                prospector: { goldPass: true, assisted: false, fromOre: 'shiny', toOre: 'glowy', fromAmount: requestedFrom }
            },
            anchorMs
        });
        const overflowRes = calculateAutoPredictUpdate(overflowPlayer, overflowPlayer.playerProfile, anchorMs + MS_PER_DAY);
        assert.equal(overflowRes.status, 'ok');
        // Free Star Bonus shiny (> cap) is discarded; Prospector still deducts snappedFrom from overflow reserve
        assert.equal(overflowRes.nextStoredOres.shiny, STORAGE_LIMITS.shiny + 2000 - snappedFrom);
        assert.equal(overflowRes.nextStoredOres.glowy, 500 + sb16.glowy + convertedGlowy);

        // Assisted Prospector works cleanly on background state without derived state & respects pure equipment deficit
        const assistedPlayer = buildSyncedPlayer({
            stored: { shiny: 5000, glowy: 500, starry: 100 },
            equipment: { 'Barbarian Puppet': 1 },
            ownedHeroes: { 'Barbarian King': { level: 50, maxLevel: 95, equipment: [] } },
            planner: { storageGoal: { active: true, mode: 'maxed' } },
            income: {
                starBonus: { '2x': { duration: 0 } },
                prospector: { goldPass: true, assisted: true }
            },
            anchorMs
        });
        assistedPlayer.heroes = {
            'Barbarian King': { enabled: true, equipment: { 'Barbarian Puppet': { level: 1, checked: true } } }
        };
        const assistedRes = calculateAutoPredictUpdate(assistedPlayer, assistedPlayer.playerProfile, anchorMs + MS_PER_DAY);
        assert.equal(assistedRes.status, 'ok');
        assert.equal(assistedRes.mutated, true);
    });

    test('preserves softReminderSpent across subsequent normal syncs and catches regressions/month-crossing Craft Pass', () => {
        const dec28 = Date.UTC(2026, 11, 28, 12, 0, 0);
        const jan3 = Date.UTC(2027, 0, 3, 12, 0, 0);

        // Heavy spend (>= 70% cap in >= 2 ores) sets softReminderSpent and keeps it across 0-spend follow-up sync
        const highCapShiny = Math.ceil(STORAGE_LIMITS.shiny * AUTO_PREDICT_LIMITS.HEAVY_SPEND_RATIO);
        const spendAnchor = Date.UTC(2026, 10, 12, 12, 0, 0);
        let player = buildSyncedPlayer({
            stored: { shiny: STORAGE_LIMITS.shiny - 500, glowy: STORAGE_LIMITS.glowy - 100, starry: 900 },
            equipment: { 'Spiky Ball': 11, 'Giant Gauntlet': 11 },
            anchorMs: spendAnchor
        });
        const nextEquip = { 'Spiky Ball': 21, 'Giant Gauntlet': 18 };
        const heavySpent = [
            exactUpgradeCost('epic', 11, 21),
            exactUpgradeCost('epic', 11, 18)
        ].reduce((acc, c) => ({ shiny: acc.shiny + c.shiny, glowy: acc.glowy + c.glowy, starry: acc.starry + c.starry }), { shiny: 0, glowy: 0, starry: 0 });
        assert.ok(heavySpent.shiny >= highCapShiny && heavySpent.shiny < STORAGE_LIMITS.shiny);

        const heavyRes = calculateAutoPredictUpdate(player, { ...player.playerProfile, ownedEquipment: nextEquip }, spendAnchor + MS_PER_DAY);
        assert.equal(heavyRes.status, 'ok');
        assert.equal(heavyRes.nextStoredOres.autoPredictState.softReminder, 'heavy_spend');
        assert.deepEqual(heavyRes.nextStoredOres.autoPredictState.softReminderSpent, heavySpent);

        player = { ...player, playerProfile: { ...player.playerProfile, ownedEquipment: nextEquip }, storedOres: heavyRes.nextStoredOres };
        const idleFollowup = calculateAutoPredictUpdate(player, player.playerProfile, spendAnchor + 2 * MS_PER_DAY);
        assert.equal(idleFollowup.status, 'ok');
        assert.equal(idleFollowup.nextStoredOres.autoPredictState.softReminder, 'heavy_spend');
        assert.deepEqual(idleFollowup.nextStoredOres.autoPredictState.softReminderSpent, heavySpent);

        // Equipment disappearance triggers anomaly_regression
        const missingEquipProfile = { ...player.playerProfile, ownedEquipment: { 'Spiky Ball': 21 } };
        const regressionRes = calculateAutoPredictUpdate(player, missingEquipProfile, spendAnchor + 3 * MS_PER_DAY);
        assert.equal(regressionRes.status, 'needs_manual_update');
        assert.equal(regressionRes.pausedReason, 'anomaly_regression');

        // Craft Pass Lv 15 pre-level honored across Dec -> Jan rollover when lastSyncedAt was in Dec 2026
        const craftStart = buildSyncedPlayer({
            stored: { shiny: 5000, glowy: 500, starry: 100 },
            equipment: { 'Barbarian Puppet': 18 },
            income: { craftPass: { craftPass: true } },
            anchorMs: dec28
        });
        const expectedDelta = exactUpgradeCost('legendary', 15, 16, 'modern');
        const craftProfile = { ...craftStart.playerProfile, ownedEquipment: { 'Barbarian Puppet': 18, 'Blizzard Axe': 16 } };
        const craftRes = calculateAutoPredictUpdate(craftStart, craftProfile, jan3);
        assert.equal(craftRes.status, 'ok');
        assert.deepEqual(craftRes.summary.spent, expectedDelta);
    });

    test('validateAutoPredictConfig enforces storage cap, overflow toggle, win/draw rates, and war ore upper limits', () => {
        const validBase = {
            storedOres: { shiny: 1000, glowy: 100, starry: 10 },
            clanWar: { warsPerMonth: 8, winRate: 70, drawRate: 10, oresPerAttack: { shiny: 1110, glowy: 39, starry: 6 } },
            cwl: { hitsPerSeason: 7, winRate: 50, drawRate: 20, oresPerAttack: { shiny: 1110, glowy: 39, starry: 6 } }
        };
        assert.equal(validateAutoPredictConfig(validBase, 16, false).valid, true);

        const overCap = { ...validBase, storedOres: { shiny: STORAGE_LIMITS.shiny + 1, glowy: 100, starry: 10 } };
        const overCapResult = validateAutoPredictConfig(overCap, 16, false);
        assert.equal(overCapResult.valid, false);
        assert.ok(overCapResult.errors.includes('storedOresExceeded'));
        assert.equal(validateAutoPredictConfig(overCap, 16, true).valid, true);

        const overOverflowCap = { ...validBase, storedOres: { shiny: STORAGE_OVERFLOW_LIMITS.shiny + 1, glowy: 100, starry: 10 } };
        assert.ok(validateAutoPredictConfig(overOverflowCap, 16, true).errors.includes('storedOresExceeded'));

        const badRates = {
            ...validBase,
            clanWar: { ...validBase.clanWar, winRate: 80, drawRate: 30 },
            cwl: { ...validBase.cwl, winRate: -5, drawRate: 10 }
        };
        const rateResult = validateAutoPredictConfig(badRates, 16, false);
        assert.ok(rateResult.errors.includes('invalidClanWarRates'));
        assert.ok(rateResult.errors.includes('invalidCwlRates'));

        const overMaxWar = {
            ...validBase,
            clanWar: { ...validBase.clanWar, oresPerAttack: { shiny: WAR_ORE_MAX_LIMITS.shiny + 1, glowy: 39, starry: 6 } }
        };
        assert.ok(validateAutoPredictConfig(overMaxWar, 16, false).errors.includes('clanWarYieldsRequired'));
    });

});
