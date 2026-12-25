/**
 * Equipment Progress & Ore Investment Calculation Engine.
 * Tier 2: Pure Domain Math
 */

import { getEquipmentMaxLevel, getEquipmentUpgradeCost } from '../../data/equipmentCommonData.js';
import { heroData } from '../../data/heroData.js';

/**
 * Checks whether an equipment entry has reached its rarity's maximum level.
 *
 * @param {string | null | undefined} rarity - Equipment rarity ('common', 'epic', 'legendary').
 * @param {number | string | null | undefined} level - Current equipment level.
 * @returns {boolean} True when level has reached or exceeded the rarity max level.
 */
export function isEquipmentAtMaxLevel(rarity, level) {
    if (!rarity) return false;
    const maxLevel = getEquipmentMaxLevel(rarity);
    return (Number(level) || 1) >= maxLevel;
}

/**
 * Checks whether every officially released equipment item in heroData has reached its rarity's true max level.
 * Unreleased and custom placeholder equipment do not prevent returning true.
 *
 * @param {Record<string, import('../../core/types.js').HeroItem> | null | undefined} heroesState - Heroes state map.
 * @returns {boolean} True if all released equipment have reached max level.
 */
export function areAllReleasedEquipmentMaxed(heroesState) {
    if (!heroesState || typeof heroesState !== 'object') return false;

    let releasedCount = 0;
    for (const heroKey in heroData) {
        const heroDef = heroData[heroKey];
        const heroState = heroesState[heroDef.name] || heroesState[heroKey];
        const eqMap = heroState?.equipment;

        for (const equip of heroDef.equipment || []) {
            if (equip.isUnreleased) continue;
            releasedCount++;
            const equipState = eqMap?.[equip.key] || eqMap?.[equip.name];
            const currentLevel = Number(equipState?.level) || 1;
            if (currentLevel < getEquipmentMaxLevel(equip.type)) {
                return false;
            }
        }
    }
    return releasedCount > 0;
}

/**
 * Resolves the effective equipment level interaction mode for the active player profile.
 * Synced profiles default to 'readonly' and fall back from 'button' to 'readonly' when all
 * released equipment are maxed, while guest profiles fall back from 'readonly' to 'button'.
 *
 * @param {import('../../core/types.js').UISettingsState | Record<string, any> | null | undefined} uiSettings - UI preferences.
 * @param {boolean} isSynced - Whether the active player is synced (non-guest).
 * @param {boolean} [allEquipmentMaxed=false] - Whether all released equipment have reached max level.
 * @returns {'readonly' | 'button' | 'input'} Effective equipment level interaction mode.
 */
export function resolveEquipmentLevelMode(uiSettings, isSynced, allEquipmentMaxed = false) {
    const rawMode = uiSettings?.equipmentLevelMode;
    /** @type {'readonly' | 'button' | 'input'} */
    let mode;
    if (rawMode === 'readonly' || rawMode === 'button' || rawMode === 'input') {
        mode = rawMode;
    } else if (uiSettings?.enableLevelInput === true) {
        mode = 'input';
    } else {
        mode = 'readonly';
    }
    if (!isSynced && mode === 'readonly') {
        return 'button';
    }
    if (isSynced && allEquipmentMaxed && mode === 'button') {
        return 'readonly';
    }
    return mode;
}

/**
 * Rounds an ore investment percentage while reserving 100% strictly for completed totals.
 *
 * @param {number} spent - Amount spent so far.
 * @param {number} total - Total amount required.
 * @returns {number} Integer percentage in [0, 100].
 */
function calculateCappedPercentage(spent, total) {
    if (total <= 0) return 0;
    if (spent >= total) return 100;
    return Math.min(99, Math.round((spent / total) * 100));
}

/**
 * Averages component percentages while reserving 100% for when all components reach 100%.
 *
 * @param {number[]} pcts - Component percentage list.
 * @returns {number} Averaged percentage in [0, 100].
 */
function calculateAveragePercentage(pcts) {
    if (pcts.length === 0) return 0;
    if (pcts.every((val) => val >= 100)) return 100;
    return Math.min(99, Math.round(pcts.reduce((sum, val) => sum + val, 0) / pcts.length));
}

/** @typedef {Object} OreProgressDetails
 * @property {number} shiny - Shiny ore percentage (0-100).
 * @property {number} glowy - Glowy ore percentage (0-100).
 * @property {number} [starry] - Starry ore percentage (0-100, epic/legendary only).
 * @property {number} avg - Combined average percentage (0-100).
 * @property {{ shiny: number, glowy: number, starry?: number }} spent - Raw ores spent.
 * @property {{ shiny: number, glowy: number, starry?: number }} total - Total ores required.
 */

/**
 * @typedef {Object} EquipmentProgressResult
 * @property {number} overall - Overall ore percentage completed (0-100).
 * @property {number} shiny - Shiny ore completion percentage (0-100).
 * @property {number} glowy - Glowy ore completion percentage (0-100).
 * @property {number} starry - Starry ore completion percentage (0-100).
 * @property {number} shinySpent - Total shiny ore invested.
 * @property {number} shinyTotal - Total shiny ore capacity for maxed equipment.
 * @property {number} glowySpent - Total glowy ore invested.
 * @property {number} glowyTotal - Total glowy ore capacity for maxed equipment.
 * @property {number} starrySpent - Total starry ore invested.
 * @property {number} starryTotal - Total starry ore capacity for maxed equipment.
 * @property {OreProgressDetails} common - Common equipment breakdown.
 * @property {OreProgressDetails} epic - Epic equipment breakdown.
 * @property {OreProgressDetails} [legendary] - Legendary equipment breakdown.
 */

/**
 * Calculates overall ore-cost-based progress percentage for common, epic, and legendary equipment.
 * Supports both explicit equipment/heroes maps and full player profile objects.
 *
 * @param {Record<string, number> | { ownedEquipment?: Record<string, number>, ownedHeroes?: Record<string, any> }} ownedEquipmentOrPlayerData
 * @param {Record<string, any> | null} [ownedHeroes=null]
 * @returns {EquipmentProgressResult} Progress statistics across all ore types.
 */
export function calculateEquipmentProgress(ownedEquipmentOrPlayerData = {}, ownedHeroes = null) {
    let ownedEquip = {};
    let heroesFilter = ownedHeroes;

    if (ownedEquipmentOrPlayerData && typeof ownedEquipmentOrPlayerData === 'object') {
        const dataObj = /** @type {any} */ (ownedEquipmentOrPlayerData);
        if ('ownedEquipment' in dataObj || 'ownedHeroes' in dataObj) {
            ownedEquip = dataObj.ownedEquipment || {};
            if (heroesFilter === null) {
                heroesFilter = dataObj.ownedHeroes || null;
            }
        } else {
            ownedEquip = /** @type {Record<string, number>} */ (ownedEquipmentOrPlayerData);
        }
    }

    const commonSpent = { shiny: 0, glowy: 0 };
    const commonTotal = { shiny: 0, glowy: 0 };
    const epicSpent = { shiny: 0, glowy: 0, starry: 0 };
    const epicTotal = { shiny: 0, glowy: 0, starry: 0 };
    const legendarySpent = { shiny: 0, glowy: 0, starry: 0 };
    const legendaryTotal = { shiny: 0, glowy: 0, starry: 0 };

    for (const heroKey in heroData) {
        const heroInfo = heroData[heroKey];

        // If explicit ownedHeroes object is passed, filter to only unlocked heroes.
        // If ownedHeroes is null/undefined, evaluate across all heroes in heroData.
        if (heroesFilter !== null) {
            if (!heroesFilter[heroInfo.name] && !heroesFilter[heroKey]) continue;
        }

        for (const equip of heroInfo.equipment) {
            const isLegendary = equip.type === 'legendary';
            const isEpic = equip.type === 'epic';
            const equipKey = equip.key;
            const isExplicitlyOwned = ownedEquip[equipKey] !== undefined || ownedEquip[equip.name] !== undefined;

            if (equip.isUnreleased && !isExplicitlyOwned) {
                continue;
            }

            const rawLevel = ownedEquip[equipKey] !== undefined
                ? ownedEquip[equipKey]
                : (ownedEquip[equip.name] !== undefined ? ownedEquip[equip.name] : 1);
            const maxLevel = getEquipmentMaxLevel(equip.type);
            const currentLevel = Math.max(1, Math.min(maxLevel, Math.floor(Number(rawLevel)) || 1));
            const costSchedule = equip.costSchedule || 'classic';

            if (isExplicitlyOwned || heroesFilter === null) {
                for (let lvl = 2; lvl <= currentLevel; lvl++) {
                    const cost = getEquipmentUpgradeCost(lvl, equip.type, costSchedule);
                    if (isLegendary) {
                        legendarySpent.shiny += cost.shiny || 0;
                        legendarySpent.glowy += cost.glowy || 0;
                        legendarySpent.starry += cost.starry || 0;
                    } else if (isEpic) {
                        epicSpent.shiny += cost.shiny || 0;
                        epicSpent.glowy += cost.glowy || 0;
                        epicSpent.starry += cost.starry || 0;
                    } else {
                        commonSpent.shiny += cost.shiny || 0;
                        commonSpent.glowy += cost.glowy || 0;
                    }
                }
            }

            for (let lvl = 2; lvl <= maxLevel; lvl++) {
                const cost = getEquipmentUpgradeCost(lvl, equip.type, costSchedule);
                if (isLegendary) {
                    legendaryTotal.shiny += cost.shiny || 0;
                    legendaryTotal.glowy += cost.glowy || 0;
                    legendaryTotal.starry += cost.starry || 0;
                } else if (isEpic) {
                    epicTotal.shiny += cost.shiny || 0;
                    epicTotal.glowy += cost.glowy || 0;
                    epicTotal.starry += cost.starry || 0;
                } else {
                    commonTotal.shiny += cost.shiny || 0;
                    commonTotal.glowy += cost.glowy || 0;
                }
            }
        }
    }

    const commonShinyPct = calculateCappedPercentage(commonSpent.shiny, commonTotal.shiny);
    const commonGlowyPct = calculateCappedPercentage(commonSpent.glowy, commonTotal.glowy);
    const commonAvgPct = calculateAveragePercentage([commonShinyPct, commonGlowyPct]);

    const epicShinyPct = calculateCappedPercentage(epicSpent.shiny, epicTotal.shiny);
    const epicGlowyPct = calculateCappedPercentage(epicSpent.glowy, epicTotal.glowy);
    const epicStarryPct = calculateCappedPercentage(epicSpent.starry, epicTotal.starry);
    const epicAvgPct = calculateAveragePercentage([epicShinyPct, epicGlowyPct, epicStarryPct]);

    const legendaryShinyPct = calculateCappedPercentage(legendarySpent.shiny, legendaryTotal.shiny);
    const legendaryGlowyPct = calculateCappedPercentage(legendarySpent.glowy, legendaryTotal.glowy);
    const legendaryStarryPct = calculateCappedPercentage(legendarySpent.starry, legendaryTotal.starry);
    const legendaryAvgPct = calculateAveragePercentage([legendaryShinyPct, legendaryGlowyPct, legendaryStarryPct]);

    const shinySpent = commonSpent.shiny + epicSpent.shiny + legendarySpent.shiny;
    const shinyTotal = commonTotal.shiny + epicTotal.shiny + legendaryTotal.shiny;
    const shiny = calculateCappedPercentage(shinySpent, shinyTotal);

    const glowySpent = commonSpent.glowy + epicSpent.glowy + legendarySpent.glowy;
    const glowyTotal = commonTotal.glowy + epicTotal.glowy + legendaryTotal.glowy;
    const glowy = calculateCappedPercentage(glowySpent, glowyTotal);

    const starrySpent = epicSpent.starry + legendarySpent.starry;
    const starryTotal = epicTotal.starry + legendaryTotal.starry;
    const starry = calculateCappedPercentage(starrySpent, starryTotal);

    const orePcts = [];
    if (shinyTotal > 0) orePcts.push(shiny);
    if (glowyTotal > 0) orePcts.push(glowy);
    if (starryTotal > 0) orePcts.push(starry);

    const overall = calculateAveragePercentage(orePcts);

    return {
        overall,
        shiny,
        glowy,
        starry,
        shinySpent,
        shinyTotal,
        glowySpent,
        glowyTotal,
        starrySpent,
        starryTotal,
        common: {
            shiny: commonShinyPct,
            glowy: commonGlowyPct,
            avg: commonAvgPct,
            spent: commonSpent,
            total: commonTotal
        },
        epic: {
            shiny: epicShinyPct,
            glowy: epicGlowyPct,
            starry: epicStarryPct,
            avg: epicAvgPct,
            spent: epicSpent,
            total: epicTotal
        },
        legendary: {
            shiny: legendaryShinyPct,
            glowy: legendaryGlowyPct,
            starry: legendaryStarryPct,
            avg: legendaryAvgPct,
            spent: legendarySpent,
            total: legendaryTotal
        }
    };
}

/**
 * Counts maxed and total releasable equipment items against owned levels.
 * Excludes unreleased items unless explicitly present in ownedEquipment.
 *
 * @param {Record<string, number>} ownedEquipment - Owned equipment levels keyed by name or key.
 * @returns {{ maxedCount: number, totalCount: number }} Maxed and total releasable equipment counts.
 */
export function calculateMaxedEquipmentCount(ownedEquipment) {
    let maxedCount = 0;
    let totalCount = 0;
    for (const heroKey in heroData) {
        for (const equip of heroData[heroKey].equipment) {
            const currentLevel = ownedEquipment?.[equip.key] ?? ownedEquipment?.[equip.name];
            if (equip.isUnreleased && currentLevel === undefined) {
                continue;
            }
            totalCount++;
            const maxLevel = getEquipmentMaxLevel(equip.type);
            if (currentLevel !== undefined && currentLevel >= maxLevel) {
                maxedCount++;
            }
        }
    }
    return { maxedCount, totalCount };
}

/**
 * Generates the mathematical gradient background for the overall progress bar,
 * dynamically adapting color stops to reflect active ore progress.
 *
 * @param {{ overall: number, shiny: number, glowy: number, starry: number }} progress - Equipment progress numbers.
 * @returns {string} CSS background gradient string.
 */
export function getOverallGradient(progress) {
    if (progress.overall >= 100) {
        return '';
    }
    const s = Math.max(0, progress.shiny || 0);
    const g = Math.max(0, progress.glowy || 0);
    const st = Math.max(0, progress.starry || 0);
    const total = s + g + st;
    if (total === 0) {
        return 'linear-gradient(90deg, #00b0ff 0%, #aa00ff 50%, #ffd700 100%)';
    }

    const hasS = s > 0;
    const hasG = g > 0;
    const hasSt = st > 0;

    // Single active ore: use cohesive tonal palettes matching individual ore fills
    if (hasS && !hasG && !hasSt) {
        return 'linear-gradient(90deg, #0091ea 0%, #00b0ff 50%, #80d8ff 100%)';
    }
    if (hasG && !hasS && !hasSt) {
        return 'linear-gradient(90deg, #7b1fa2 0%, #aa00ff 50%, #e040fb 100%)';
    }
    if (hasSt && !hasS && !hasG) {
        return 'linear-gradient(90deg, #ff8f00 0%, #ffab00 50%, #ffd700 100%)';
    }

    // Two active ores: drop the inactive ore and blend the active pair with proportional runway
    if (hasS && hasG && !hasSt) {
        const ratio = Math.round((s / (s + g)) * 100);
        const stop = Math.min(85, Math.max(15, ratio));
        return `linear-gradient(90deg, #00b0ff 0%, #00b0ff ${Math.max(0, stop - 15)}%, #aa00ff ${Math.min(100, stop + 15)}%, #e040fb 100%)`;
    }
    if (hasS && hasSt && !hasG) {
        const ratio = Math.round((s / (s + st)) * 100);
        const stop = Math.min(85, Math.max(15, ratio));
        return `linear-gradient(90deg, #00b0ff 0%, #00b0ff ${Math.max(0, stop - 15)}%, #ffab00 ${Math.min(100, stop + 15)}%, #ffd700 100%)`;
    }
    if (hasG && hasSt && !hasS) {
        const ratio = Math.round((g / (g + st)) * 100);
        const stop = Math.min(85, Math.max(15, ratio));
        return `linear-gradient(90deg, #aa00ff 0%, #aa00ff ${Math.max(0, stop - 15)}%, #ffab00 ${Math.min(100, stop + 15)}%, #ffd700 100%)`;
    }

    // All three ores active: dynamically weight the Purple centroid
    const purpleCenter = Math.round(((s + (g / 2)) / total) * 100);
    const stop = Math.min(85, Math.max(15, purpleCenter));
    return `linear-gradient(90deg, #00b0ff 0%, #aa00ff ${stop}%, #ffd700 100%)`;
}
