import { isComingSoonEquipment } from '../../core/constants.js';
import { heroData } from '../../data/heroData.js';
import { CRAFT_PASS_PRELEVEL } from '../../data/incomeSources/craftPass.js';
import { isEquipmentServerUnowned } from '../income/heroJourneyResolution.js';
import { toCamelCase } from '../../utils/stringUtils.js';

const YEAR_MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])(?:-\d{2})?$/;

/**
 * Parses a Date or YYYY-MM string into a monotonic UTC month integer index.
 *
 * @param {Date | string | null | undefined} value - Reference Date or YYYY-MM string.
 * @returns {number | null} Linear month index or null when invalid.
 */
function parseYearMonthIndex(value) {
    if (value instanceof Date) {
        if (Number.isNaN(value.getTime())) return null;
        return value.getUTCFullYear() * 12 + (value.getUTCMonth() + 1);
    }
    if (typeof value === 'string') {
        const match = YEAR_MONTH_RE.exec(value.trim());
        if (!match) return null;
        return Number(match[1]) * 12 + Number(match[2]);
    }
    return null;
}

/**
 * Finds a canonical equipment definition matching an identifier in a hero registry.
 *
 * @param {string} equipKeyOrName - Equipment key or display name.
 * @param {Record<string, any>} [heroRegistry=heroData] - Hero registry map.
 * @returns {any | null} Matching equipment definition or null.
 */
function findEquipmentDefinition(equipKeyOrName, heroRegistry = heroData) {
    if (!equipKeyOrName || !heroRegistry || typeof heroRegistry !== 'object') return null;
    const trimmed = equipKeyOrName.trim();
    const camelTarget = toCamelCase(trimmed);
    for (const hero of Object.values(heroRegistry)) {
        const list = hero?.equipment;
        if (!Array.isArray(list)) continue;
        const match = list.find(e =>
            e.key === trimmed ||
            e.name === trimmed ||
            toCamelCase(e.name || '') === camelTarget ||
            toCamelCase(e.key || '') === camelTarget
        );
        if (match) return match;
    }
    return null;
}

/**
 * Checks whether an equipment item qualifies for Craft Pass Level 15 pre-leveling.
 *
 * @param {string} equipKeyOrName - Equipment identifier.
 * @param {string} rarity - Equipment rarity.
 * @param {import('../../core/types.js').AppState | any} [state=null] - Global state for ownership check.
 * @param {Date | string} [referenceDate=new Date()] - Reference Date or YYYY-MM string.
 * @param {Record<string, any>} [heroRegistry=heroData] - Hero registry map for Legendary release lookup.
 * @returns {boolean}
 */
export function isEligibleForCraftPassPrelevel(
    equipKeyOrName,
    rarity,
    state = null,
    referenceDate = new Date(),
    heroRegistry = heroData
) {
    if (!equipKeyOrName) return false;
    const isUnowned = isEquipmentServerUnowned(equipKeyOrName, state);
    if (!isUnowned) return false;

    const r = (rarity || '').toLowerCase();

    // 1. Custom Coming Soon Equipment with Legendary rarity (always eligible regardless of date)
    if (isComingSoonEquipment(equipKeyOrName) && r === 'legendary') {
        return true;
    }

    // 2. Registered Legendary equipment in hero registry
    const def = findEquipmentDefinition(equipKeyOrName, heroRegistry);
    if (!def || (def.type || '').toLowerCase() !== 'legendary' || (r && r !== 'legendary')) {
        return false;
    }

    // Official unreleased Legendaries qualify while unreleased regardless of date
    if (def.isUnreleased) {
        return true;
    }

    // Released Legendaries qualify through the end of their releaseMonth (YYYY-MM)
    const releaseYM = parseYearMonthIndex(def.releaseMonth);
    const currentYM = parseYearMonthIndex(referenceDate);
    return releaseYM !== null && currentYM !== null && currentYM <= releaseYM;
}

/**
 * Computes pure level update descriptors for eligible unowned equipment based on Craft Pass state.
 * Preserves user-edited levels above CRAFT_PASS_PRELEVEL on enable, and only resets items
 * sitting at CRAFT_PASS_PRELEVEL back to 1 on disable.
 *
 * @param {Record<string, any>} heroesState - Heroes dictionary in state (never mutated).
 * @param {boolean} isCraftPassBought - Whether Craft Pass is active.
 * @param {any} [appState=null] - Full application state.
 * @param {Date | string} [referenceDate=new Date()] - Reference Date or YYYY-MM string.
 * @param {Record<string, any>} [heroRegistry=heroData] - Hero registry map.
 * @returns {Array<{ heroKey: string, equipKey: string, nextLevel: number }>}
 */
export function getCraftPassPrelevelUpdates(
    heroesState,
    isCraftPassBought,
    appState = null,
    referenceDate = new Date(),
    heroRegistry = heroData
) {
    /** @type {Array<{ heroKey: string, equipKey: string, nextLevel: number }>} */
    const updates = [];
    if (!heroesState || typeof heroesState !== 'object') return updates;

    const seenItems = new Set();

    const maybeRecord = (heroKey, equipKey, item) => {
        if (!item || typeof item !== 'object' || seenItems.has(item)) return;
        seenItems.add(item);
        const currentLevel = Number(item.level) || 1;
        if (isCraftPassBought) {
            if (currentLevel < CRAFT_PASS_PRELEVEL) {
                updates.push({ heroKey, equipKey, nextLevel: CRAFT_PASS_PRELEVEL });
            }
        } else if (currentLevel === CRAFT_PASS_PRELEVEL) {
            updates.push({ heroKey, equipKey, nextLevel: 1 });
        }
    };

    for (const hKey of Object.keys(heroesState)) {
        const hero = heroesState[hKey];
        if (!hero?.equipment || typeof hero.equipment !== 'object') continue;
        for (const eqKey of Object.keys(hero.equipment)) {
            const item = hero.equipment[eqKey];
            if (!item) continue;
            const def = isComingSoonEquipment(eqKey) ? null : findEquipmentDefinition(eqKey, heroRegistry);
            const resolvedRarity = (def?.type || item?.type || '').toLowerCase();
            if (isEligibleForCraftPassPrelevel(eqKey, resolvedRarity, appState, referenceDate, heroRegistry)) {
                maybeRecord(hKey, eqKey, item);
            }
        }
    }

    return updates;
}
