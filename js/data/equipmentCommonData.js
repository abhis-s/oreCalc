import { MAX_TOWN_HALL } from '../core/constants.js';

export const EQUIPMENT_STATS_LAST_UPDATED = "2026-12-08";
export const EQUIPMENT_RECOMMENDATIONS_LAST_UPDATED = "2026-10-31";

const CLASSIC_UPGRADE_COSTS = Object.freeze({
    2: Object.freeze({ shiny: 120, glowy: 0, starry: 0 }), 3: Object.freeze({ shiny: 240, glowy: 20, starry: 0 }),
    4: Object.freeze({ shiny: 400, glowy: 0, starry: 0 }), 5: Object.freeze({ shiny: 600, glowy: 0, starry: 0 }),
    6: Object.freeze({ shiny: 840, glowy: 100, starry: 0 }), 7: Object.freeze({ shiny: 1120, glowy: 0, starry: 0 }),
    8: Object.freeze({ shiny: 1440, glowy: 0, starry: 0 }), 9: Object.freeze({ shiny: 1800, glowy: 200, starry: 10 }),
    10: Object.freeze({ shiny: 1900, glowy: 0, starry: 0 }), 11: Object.freeze({ shiny: 2000, glowy: 0, starry: 0 }),
    12: Object.freeze({ shiny: 2100, glowy: 400, starry: 20 }), 13: Object.freeze({ shiny: 2200, glowy: 0, starry: 0 }),
    14: Object.freeze({ shiny: 2300, glowy: 0, starry: 0 }), 15: Object.freeze({ shiny: 2400, glowy: 600, starry: 30 }),
    16: Object.freeze({ shiny: 2500, glowy: 0, starry: 0 }), 17: Object.freeze({ shiny: 2600, glowy: 0, starry: 0 }),
    18: Object.freeze({ shiny: 2700, glowy: 600, starry: 50 }), 19: Object.freeze({ shiny: 2800, glowy: 0, starry: 0 }),
    20: Object.freeze({ shiny: 2900, glowy: 0, starry: 0 }), 21: Object.freeze({ shiny: 3000, glowy: 600, starry: 100 }),
    22: Object.freeze({ shiny: 3100, glowy: 0, starry: 0 }), 23: Object.freeze({ shiny: 3200, glowy: 0, starry: 0 }),
    24: Object.freeze({ shiny: 3300, glowy: 600, starry: 120 }), 25: Object.freeze({ shiny: 3400, glowy: 0, starry: 0 }),
    26: Object.freeze({ shiny: 3500, glowy: 0, starry: 0 }), 27: Object.freeze({ shiny: 3600, glowy: 600, starry: 150 }),
});

const MODERN_UPGRADE_COSTS = Object.freeze({
    2: Object.freeze({ shiny: 120, glowy: 0, starry: 0 }), 3: Object.freeze({ shiny: 240, glowy: 20, starry: 0 }),
    4: Object.freeze({ shiny: 400, glowy: 0, starry: 0 }), 5: Object.freeze({ shiny: 600, glowy: 0, starry: 0 }),
    6: Object.freeze({ shiny: 840, glowy: 50, starry: 0 }), 7: Object.freeze({ shiny: 1120, glowy: 0, starry: 0 }),
    8: Object.freeze({ shiny: 1440, glowy: 0, starry: 0 }), 9: Object.freeze({ shiny: 1800, glowy: 100, starry: 10 }),
    10: Object.freeze({ shiny: 1900, glowy: 0, starry: 0 }), 11: Object.freeze({ shiny: 2000, glowy: 0, starry: 0 }),
    12: Object.freeze({ shiny: 2100, glowy: 250, starry: 15 }), 13: Object.freeze({ shiny: 2200, glowy: 0, starry: 0 }),
    14: Object.freeze({ shiny: 2300, glowy: 0, starry: 0 }), 15: Object.freeze({ shiny: 2400, glowy: 450, starry: 30 }),
    16: Object.freeze({ shiny: 2500, glowy: 0, starry: 0 }), 17: Object.freeze({ shiny: 2600, glowy: 0, starry: 0 }),
    18: Object.freeze({ shiny: 2700, glowy: 600, starry: 50 }), 19: Object.freeze({ shiny: 2800, glowy: 0, starry: 0 }),
    20: Object.freeze({ shiny: 2900, glowy: 0, starry: 0 }), 21: Object.freeze({ shiny: 3000, glowy: 650, starry: 90 }),
    22: Object.freeze({ shiny: 3100, glowy: 0, starry: 0 }), 23: Object.freeze({ shiny: 3200, glowy: 0, starry: 0 }),
    24: Object.freeze({ shiny: 3300, glowy: 700, starry: 110 }), 25: Object.freeze({ shiny: 3400, glowy: 0, starry: 0 }),
    26: Object.freeze({ shiny: 3500, glowy: 0, starry: 0 }), 27: Object.freeze({ shiny: 3600, glowy: 730, starry: 125 }),
    28: Object.freeze({ shiny: 3700, glowy: 0, starry: 0 }), 29: Object.freeze({ shiny: 3800, glowy: 0, starry: 0 }),
    30: Object.freeze({ shiny: 3900, glowy: 760, starry: 135 }), 31: Object.freeze({ shiny: 4000, glowy: 0, starry: 0 }),
    32: Object.freeze({ shiny: 4100, glowy: 0, starry: 0 }), 33: Object.freeze({ shiny: 4200, glowy: 790, starry: 140 }),
});

export const heroUnlockTownHallMap = Object.freeze({
    barbarianKing: 4,
    archerQueen: 8,
    minionPrince: 9,
    grandWarden: 11,
    royalChampion: 13,
    dragonDuke: 15
});

// Maps Town Hall level (aligned with Blacksmith levels 1-11 across TH 8-18; TH 19 adds no new Blacksmith level) to equipment level caps.
const townHallCapsMap = Object.freeze({
    8: Object.freeze({ commonMax: 9, epicMax: 12, legendaryMax: 15, unlocks: Object.freeze(['Earthquake Boots', 'Blizzard Axe']) }),
    9: Object.freeze({ commonMax: 9, epicMax: 12, legendaryMax: 15, unlocks: Object.freeze(['Giant Arrow']) }),
    10: Object.freeze({ commonMax: 12, epicMax: 15, legendaryMax: 18, unlocks: Object.freeze(['Vampstache', 'Metal Pants']) }),
    11: Object.freeze({ commonMax: 12, epicMax: 15, legendaryMax: 18, unlocks: Object.freeze(['Rage Gem']) }),
    12: Object.freeze({ commonMax: 15, epicMax: 18, legendaryMax: 21, unlocks: Object.freeze(['Healer Puppet', 'Noble Iron']) }),
    13: Object.freeze({ commonMax: 15, epicMax: 18, legendaryMax: 21, unlocks: Object.freeze(['Healing Tome']) }),
    14: Object.freeze({ commonMax: 18, epicMax: 21, legendaryMax: 24, unlocks: Object.freeze(['Hog Rider Puppet']) }),
    15: Object.freeze({ commonMax: 18, epicMax: 24, legendaryMax: 27, unlocks: Object.freeze(['Haste Vial']) }),
    16: Object.freeze({ commonMax: 18, epicMax: 27, legendaryMax: 30, unlocks: Object.freeze(['Stun Blaster']) }),
    17: Object.freeze({ commonMax: 18, epicMax: 27, legendaryMax: 30, unlocks: Object.freeze(['Electro Fangs']) }),
    18: Object.freeze({ commonMax: 18, epicMax: 27, legendaryMax: 33, unlocks: Object.freeze([]) }),
    19: Object.freeze({ commonMax: 18, epicMax: 27, legendaryMax: 33, unlocks: Object.freeze([]) }),
});

const TOWN_HALL_CAP_LEVELS = Object.freeze(
    Object.keys(townHallCapsMap).map(Number).sort((a, b) => a - b)
);

export const EQUIPMENT_MAX_LEVELS = Object.freeze({
    common: 18,
    epic: 27,
    legendary: 33
});

/**
 * Returns the maximum level cap based on equipment rarity (Common = 18, Epic = 27, Legendary = 33).
 *
 * @param {string} [rarity='Common'] - Equipment rarity ('Common', 'Epic', or 'Legendary').
 * @returns {number} Maximum level cap.
 */
export function getEquipmentMaxLevel(rarity = 'Common') {
    if (!rarity) return EQUIPMENT_MAX_LEVELS.common;
    const r = rarity.toLowerCase();
    return EQUIPMENT_MAX_LEVELS[r] ?? EQUIPMENT_MAX_LEVELS.common;
}

/**
 * Returns true if equipment of the given rarity requires Starry Ore for upgrades.
 *
 * @param {string | null | undefined} rarity - Equipment rarity ('common', 'epic', or 'legendary').
 * @returns {boolean} True for epic and legendary equipment.
 */
export function usesStarryOre(rarity) {
    const r = (rarity || '').toLowerCase();
    return r === 'epic' || r === 'legendary';
}

/**
 * Returns the upgrade cost object { shiny, glowy, starry } for a given equipment level,
 * rarity, and pricing schedule.
 *
 * @param {number} level - Target equipment upgrade level.
 * @param {string} [rarity='common'] - Equipment rarity ('common', 'epic', or 'legendary').
 * @param {string} [costSchedule='classic'] - Pricing schedule ('classic' or 'modern').
 * @returns {{ shiny: number, glowy: number, starry: number }} Upgrade cost breakdown.
 */
export function getEquipmentUpgradeCost(level, rarity = 'common', costSchedule = 'classic') {
    const isModern = costSchedule === 'modern' || rarity?.toLowerCase() === 'legendary';
    const schedule = isModern ? MODERN_UPGRADE_COSTS : CLASSIC_UPGRADE_COSTS;
    return schedule[level] || { shiny: 0, glowy: 0, starry: 0 };
}

/**
 * Returns the minimum Town Hall level required for a given equipment level, rarity, and hero.
 * Derives Blacksmith/Town Hall cap thresholds directly from townHallCapsMap.
 *
 * @param {number} level - Equipment level.
 * @param {string} [rarity='Common'] - Equipment rarity ('Common', 'Epic', or 'Legendary').
 * @param {string|null} [heroKey=null] - Hero identifier key.
 * @returns {number} Required Town Hall level.
 */
export function getRequiredTownHall(level, rarity = 'Common', heroKey = null) {
    const r = rarity ? rarity.toLowerCase() : 'common';
    const capKey = r === 'legendary' ? 'legendaryMax' : (r === 'epic' ? 'epicMax' : 'commonMax');
    const targetLevel = Math.max(1, Number(level) || 1);

    let levelTH = TOWN_HALL_CAP_LEVELS[0];
    let maxUnlockTH = levelTH;
    let prevCap = -1;
    let matched = false;

    for (const th of TOWN_HALL_CAP_LEVELS) {
        const cap = townHallCapsMap[th][capKey];
        if (cap > prevCap) {
            maxUnlockTH = th;
            prevCap = cap;
        }
        if (targetLevel <= cap) {
            levelTH = th;
            matched = true;
            break;
        }
    }

    if (!matched) {
        levelTH = maxUnlockTH;
    }

    const heroUnlockTH = heroKey && heroUnlockTownHallMap[heroKey] ? heroUnlockTownHallMap[heroKey] : 8;

    return Math.max(heroUnlockTH, levelTH);
}

/**
 * Returns the Town Hall equipment caps ({ commonMax, epicMax, legendaryMax, unlocks }) for a given Town Hall level.
 * Falls back to TH 8 caps for TH < 8, and the highest available TH caps for TH > 19.
 *
 * @param {number} [townHallLevel=8] - Target Town Hall level.
 * @returns {{ commonMax: number, epicMax: number, legendaryMax: number, unlocks: readonly string[] }} Town Hall equipment caps.
 */
export function getTownHallCaps(townHallLevel = 8) {
    const th = Math.floor(Number(townHallLevel)) || 8;
    if (th < 8) {
        return townHallCapsMap[8];
    }
    return townHallCapsMap[th] || townHallCapsMap[MAX_TOWN_HALL] || townHallCapsMap[8];
}
