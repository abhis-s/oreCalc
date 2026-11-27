import { heroData } from '../../data/heroData.js';
import { translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';

import { formatNumber } from '../../utils/numberFormatter.js';
import { toCamelCase } from '../../utils/stringUtils.js';

/** @type {Map<string, Object | null>} */
const equipmentDataCache = new Map();

/** @type {Set<string>} */
const dismissedNotes = new Set();

/** @type {Object | null} */
let recommendationsCache = null;

let activeEquipmentName = null;

let sessionActiveModifierTab = null;
let sessionViewModePreference = 'overview';
let sessionRecommendationHidden = null;
let sessionTableExpanded = false;

/**
 * Resets modal transient session state when closing.
 */
export function resetModalSessionState() {
    sessionActiveModifierTab = null;
    sessionViewModePreference = 'overview';
    sessionRecommendationHidden = null;
    sessionTableExpanded = false;
}

/**
 * Returns current modal session preferences.
 *
 * @returns {{
 *   activeModifierTab: string | null,
 *   viewModePreference: string,
 *   recommendationHidden: boolean | null,
 *   tableExpanded: boolean,
 *   activeEquipmentName: string | null
 * }}
 */
export function getModalSessionState() {
    return {
        activeModifierTab: sessionActiveModifierTab,
        viewModePreference: sessionViewModePreference,
        recommendationHidden: sessionRecommendationHidden,
        tableExpanded: sessionTableExpanded,
        activeEquipmentName
    };
}

/**
 * Updates transient modal session state properties.
 *
 * @param {Object} updates
 * @param {string} [updates.activeModifierTab]
 * @param {string} [updates.viewModePreference]
 * @param {boolean | null} [updates.recommendationHidden]
 * @param {boolean} [updates.tableExpanded]
 * @param {string} [updates.activeEquipmentName]
 */
export function setModalSessionState(updates = {}) {
    if (updates.activeModifierTab !== undefined) sessionActiveModifierTab = updates.activeModifierTab;
    if (updates.viewModePreference !== undefined) sessionViewModePreference = updates.viewModePreference;
    if (updates.recommendationHidden !== undefined) sessionRecommendationHidden = updates.recommendationHidden;
    if (updates.tableExpanded !== undefined) sessionTableExpanded = updates.tableExpanded;
    if (updates.activeEquipmentName !== undefined) activeEquipmentName = updates.activeEquipmentName;
}

/**
 * Checks if an equipment note has been dismissed in the current session.
 *
 * @param {string} equipId - Equipment unique identifier.
 * @returns {boolean} True if the equipment note is dismissed.
 */
export function isNoteDismissed(equipId) {
    return dismissedNotes.has(equipId);
}

/**
 * Adds an equipment ID to the session dismissed equipment notes set.
 * @param {string} equipId - Equipment unique identifier.
 */
export function dismissNote(equipId) {
    dismissedNotes.add(equipId);
}

/**
 * Removes an equipment ID from the session dismissed equipment notes set.
 * @param {string} equipId - Equipment unique identifier.
 */
export function undismissNote(equipId) {
    dismissedNotes.delete(equipId);
}

/**
 * Converts equipment identifier or display name to filename slug.
 *
 * @param {string} equipmentIdentifier
 * @returns {string}
 */
function getEquipmentSlug(equipmentIdentifier) {
    if (!equipmentIdentifier) return '';
    return equipmentIdentifier
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
}

/**
 * Checks whether JSON dataset exists for the specified equipment.
 *
 * @param {string} equipmentName
 * @returns {Promise<boolean>}
 */
function hasEquipmentData(equipmentName) {
    if (!equipmentName) return Promise.resolve(false);
    const slug = getEquipmentSlug(equipmentName);
    if (equipmentDataCache.has(slug)) {
        return Promise.resolve(Boolean(equipmentDataCache.get(slug)));
    }
    return fetch(`/js/data/equipment/${slug}.json`)
        .then(response => {
            const contentType = response.headers.get('content-type');
            if (response.ok && contentType && contentType.includes('application/json')) {
                return response.json().then(data => {
                    equipmentDataCache.set(slug, data);
                    return true;
                });
            } else {
                if (response.status === 404) {
                    equipmentDataCache.set(slug, null);
                }
                return false;
            }
        })
        .catch(() => {
            return false;
        });
}

/**
 * Fetches JSON dataset for the specified equipment.
 *
 * @param {string} equipmentName
 * @returns {Promise<Object | null>}
 */
export function fetchEquipmentData(equipmentName) {
    if (!equipmentName) return Promise.resolve(null);
    const slug = getEquipmentSlug(equipmentName);
    if (equipmentDataCache.has(slug)) {
        return Promise.resolve(equipmentDataCache.get(slug));
    }
    return fetch(`/js/data/equipment/${slug}.json`)
        .then(response => {
            const contentType = response.headers.get('content-type');
            if (response.ok && contentType && contentType.includes('application/json')) {
                return response.json().then(data => {
                    equipmentDataCache.set(slug, data);
                    return data;
                });
            } else {
                if (response.status === 404) {
                    equipmentDataCache.set(slug, null);
                }
                return null;
            }
        })
        .catch(e => {
            console.warn(`Could not load details for ${equipmentName}:`, e);
            return null;
        });
}

/**
 * Loads equipment recommendations dataset.
 *
 * @returns {Promise<Object>}
 */
export function getRecommendationsData() {
    if (recommendationsCache) return Promise.resolve(recommendationsCache);
    return fetch('/js/data/equipmentRecommendations.json')
        .then(response => {
            if (response.ok) {
                return response.json().then(data => {
                    recommendationsCache = data;
                    return data;
                });
            }
            return {};
        })
        .catch(e => {
            console.warn('Could not load equipment recommendations dataset:', e);
            return {};
        });
}

/**
 * Finds adjacent valid equipment index in navigation list.
 *
 * @param {Array<Object>} list
 * @param {number} currentIdx
 * @param {'next' | 'prev'} direction
 * @returns {Promise<number>}
 */
export async function findValidEquipmentIndex(list, currentIdx, direction) {
    if (direction === 'next') {
        for (let i = currentIdx + 1; i < list.length; i++) {
            if (await hasEquipmentData(list[i].key || list[i].name)) return i;
        }
    } else if (direction === 'prev') {
        for (let i = currentIdx - 1; i >= 0; i--) {
            if (await hasEquipmentData(list[i].key || list[i].name)) return i;
        }
    }
    return -1;
}

/**
 * Computes difference / delta between current level stat value and previous level stat value.
 *
 * @param {number} [currentVal]
 * @param {number} [prevVal]
 * @param {'flat' | 'percent' | 'decrease'} [deltaType]
 * @param {string} [valueUnit='number']
 * @param {string} [category='ability']
 * @returns {string} Formatted difference tag (e.g. '+20%', '+0.5s', '+120') or empty string.
 */
export function computeStatDelta(currentVal, prevVal, deltaType, valueUnit = 'number', category = 'ability') {
    if (prevVal === undefined || prevVal === null || prevVal === 0 || currentVal === undefined || currentVal === null) {
        return '';
    }
    const rawDiff = currentVal - prevVal;
    if (rawDiff === 0) return '';
    if (rawDiff < 0 && deltaType !== 'decrease') return '';

    // Clean floating point precision issues (e.g. 0.20000000000000018 -> 0.2)
    const diff = Math.round(rawDiff * 1000) / 1000;
    const sign = diff < 0 ? '-' : '+';
    const absDiff = Math.abs(diff);

    let effectiveDeltaType = deltaType;
    if (!effectiveDeltaType) {
        effectiveDeltaType = category === 'heroBoost' ? 'percent' : 'flat';
    }

    if (effectiveDeltaType === 'flat' || effectiveDeltaType === 'decrease') {
        return `${sign}${formatNumber(absDiff)}`;
    } else {
        const pct = Math.round((Math.abs(rawDiff) / prevVal) * 100);
        if (pct > 99) {
            return `${sign}${formatNumber(absDiff)}`;
        }
        return `${sign}${formatNumber(pct)}%`;
    }
}

/**
 * Returns a flattened array of all equipment items with hero ownership info.
 *
 * @returns {Array<{key: string, name: string, displayName: string, id: string, heroKey: string, heroName: string, heroDisplayName: string}>}
 */
export function getFlatEquipmentsList() {
    const list = [];
    for (const hKey in heroData) {
        const heroName = heroData[hKey].name;
        const heroDisplayName = translate(`entities.heroes.${hKey}`) || heroName;
        const equips = heroData[hKey].equipment || heroData[hKey].equipments || [];
        equips.forEach(eq => {
            list.push({
                key: eq.key,
                name: eq.name,
                displayName: translate(`entities.equipment.${eq.key}`) || eq.name,
                id: eq.key || eq.id,
                heroKey: hKey,
                heroName: heroName,
                heroDisplayName: heroDisplayName
            });
        });
    }
    return list;
}

/**
 * Resolves current level of an equipment item from application state.
 *
 * @param {string} equipName
 * @param {string} [heroName=null]
 * @param {string} [heroKey=null]
 * @returns {number}
 */
export function getEquipLevel(equipName, heroName = null, heroKey = null) {
    if (!equipName) return 1;
    const targetNorm = equipName.replace(/[^a-z0-9]/gi, '').toLowerCase();

    if (state && state.heroes) {
        const keysToTry = [heroName, heroKey].filter(Boolean);
        for (const k of keysToTry) {
            let heroObj = state.heroes[k];
            if (!heroObj) {
                const kNorm = k.replace(/[^a-z0-9]/gi, '').toLowerCase();
                for (const stateHero in state.heroes) {
                    if (stateHero.replace(/[^a-z0-9]/gi, '').toLowerCase() === kNorm) {
                        heroObj = state.heroes[stateHero];
                        break;
                    }
                }
            }
            const eqMap = heroObj?.equipment;
            if (eqMap) {
                const directLevel = eqMap[equipName]?.level;
                if (typeof directLevel === 'number') return directLevel;
                for (const eqKey in eqMap) {
                    if (eqKey.replace(/[^a-z0-9]/gi, '').toLowerCase() === targetNorm && typeof eqMap[eqKey]?.level === 'number') {
                        return eqMap[eqKey].level;
                    }
                }
            }
        }

        for (const h in state.heroes) {
            const eqMap = state.heroes[h]?.equipment;
            if (eqMap) {
                if (typeof eqMap[equipName]?.level === 'number') {
                    return eqMap[equipName].level;
                }
                for (const eqKey in eqMap) {
                    if (eqKey.replace(/[^a-z0-9]/gi, '').toLowerCase() === targetNorm && typeof eqMap[eqKey]?.level === 'number') {
                        return eqMap[eqKey].level;
                    }
                }
            }
        }
    }
    const slug = getEquipmentSlug(equipName);
    const camel = toCamelCase(slug);
    const userLevels = (state && state.equipmentLevels) || {};
    return userLevels[camel] || userLevels[slug] || userLevels[equipName] || 1;
}
