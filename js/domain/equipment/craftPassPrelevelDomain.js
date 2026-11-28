import { isComingSoonEquipment } from '../../core/constants.js';
import { CRAFT_PASS_PRELEVEL } from '../../data/incomeSources/craftPass.js';
import { isEquipmentServerUnowned } from '../income/heroJourneyResolution.js';
import { toCamelCase } from '../../utils/stringUtils.js';

/**
 * Checks whether an equipment item qualifies for Craft Pass Level 15 pre-leveling.
 *
 * @param {string} equipKeyOrName - Equipment identifier.
 * @param {string} rarity - Equipment rarity.
 * @param {import('../../core/types.js').AppState | any} [state=null] - Global state for ownership check.
 * @param {number} [currentYear=new Date().getUTCFullYear()] - Year check (Blizzard Axe exception active in < 2027).
 * @returns {boolean}
 */
export function isEligibleForCraftPassPrelevel(equipKeyOrName, rarity, state = null, currentYear = new Date().getUTCFullYear()) {
    if (!equipKeyOrName) return false;
    const isUnowned = isEquipmentServerUnowned(equipKeyOrName, state);
    if (!isUnowned) return false;

    const key = toCamelCase(equipKeyOrName.trim());
    const r = (rarity || '').toLowerCase();

    // 1. Blizzard Axe exception valid strictly while currentYear < 2027
    if ((key === 'blizzardAxe' || equipKeyOrName === 'Blizzard Axe') && currentYear < 2027) {
        return true;
    }

    // 2. Custom Coming Soon Equipment with Legendary rarity
    if (isComingSoonEquipment(equipKeyOrName) && r === 'legendary') {
        return true;
    }

    return false;
}

/**
 * Computes pure level update descriptors for eligible unowned equipment based on Craft Pass state.
 * Preserves user-edited levels above CRAFT_PASS_PRELEVEL on enable, and only resets items
 * sitting at CRAFT_PASS_PRELEVEL back to 1 on disable.
 *
 * @param {Record<string, any>} heroesState - Heroes dictionary in state (never mutated).
 * @param {boolean} isCraftPassBought - Whether Craft Pass is active.
 * @param {any} [appState=null] - Full application state.
 * @param {number} [currentYear=new Date().getUTCFullYear()] - Year check.
 * @returns {Array<{ heroKey: string, equipKey: string, nextLevel: number }>}
 */
export function getCraftPassPrelevelUpdates(heroesState, isCraftPassBought, appState = null, currentYear = new Date().getUTCFullYear()) {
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

    // Check Barbarian King Blizzard Axe
    const bkKey = Object.hasOwn(heroesState, 'barbarianKing')
        ? 'barbarianKing'
        : (Object.hasOwn(heroesState, 'Barbarian King') ? 'Barbarian King' : null);
    const bk = bkKey ? heroesState[bkKey] : null;
    if (bk?.equipment) {
        const axeKey = Object.hasOwn(bk.equipment, 'blizzardAxe')
            ? 'blizzardAxe'
            : (Object.hasOwn(bk.equipment, 'Blizzard Axe') ? 'Blizzard Axe' : null);
        if (axeKey && isEligibleForCraftPassPrelevel('blizzardAxe', 'legendary', appState, currentYear)) {
            maybeRecord(bkKey, axeKey, bk.equipment[axeKey]);
        }
    }

    // Check custom coming soon items across all heroes
    for (const hKey of Object.keys(heroesState)) {
        const hero = heroesState[hKey];
        if (!hero?.equipment) continue;
        for (const eqKey of Object.keys(hero.equipment)) {
            if (isComingSoonEquipment(eqKey)) {
                const item = hero.equipment[eqKey];
                const normalizedRarity = (item?.type || '').toLowerCase();
                if (item && normalizedRarity === 'legendary' && isEligibleForCraftPassPrelevel(eqKey, 'legendary', appState, currentYear)) {
                    maybeRecord(hKey, eqKey, item);
                }
            }
        }
    }

    return updates;
}
