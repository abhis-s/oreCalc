import { normalizeStarBonusMultiplier } from '../domain/income/starBonusIncome.js';
import { findHeroEquipment } from '../domain/equipment/comingSoonEquipmentDomain.js';
import { isEquipmentAtMaxLevel } from '../domain/equipment/equipmentProgressDomain.js';
import { safeJsonParse } from '../utils/jsonUtils.js';
import { heroData } from '../data/heroData.js';
import { shopOfferData } from '../data/incomeSources/shopOffers.js';
import {
    CANONICAL_PLAYER_PREFIX,
    COMING_SOON_EQUIPMENT_MAPPINGS,
    isComingSoonEquipment,
    LEGACY_PLAYER_PREFIX
} from './constants.js';
import { normalizePlayerTag } from './storageKeys.js';

/**
 * Cleans up and sorts upgrade plan steps against the equipment current level.
 * @param {Record<string, any>} equipment - Target equipment state object.
 * @returns {boolean} True if upgradePlan was modified or removed.
 */
function cleanupEquipmentUpgradePlan(equipment) {
    if (!equipment?.upgradePlan) return false;
    const currentLevel = equipment.level || 1;
    const existingEntries = Object.entries(equipment.upgradePlan);
    const remainingSteps = [];
    for (const [, step] of existingEntries) {
        if (step?.enabled && (step.targetLevel || step.target) > currentLevel) {
            remainingSteps.push({
                targetLevel: Number(step.targetLevel || step.target),
                enabled: true,
                priorityIndex: Number(step.priorityIndex) || 0
            });
        }
    }
    if (remainingSteps.length === 0) {
        delete equipment.upgradePlan;
        return true;
    }
    remainingSteps.sort((a, b) => a.targetLevel - b.targetLevel);
    const isAlreadyNormalized = existingEntries.length === remainingSteps.length &&
        remainingSteps.every((step, index) => {
            const cur = equipment.upgradePlan[String(index + 1)];
            return Boolean(
                cur &&
                cur.enabled === true &&
                Number(cur.targetLevel) === step.targetLevel &&
                (Number(cur.priorityIndex) || 0) === step.priorityIndex
            );
        });
    if (isAlreadyNormalized) {
        return false;
    }
    const newUpgradePlan = {};
    remainingSteps.forEach((step, index) => {
        newUpgradePlan[String(index + 1)] = step;
    });
    equipment.upgradePlan = newUpgradePlan;
    return true;
}

/**
 * Normalizes sparse or stale equipment upgrade plan step keys across all heroes in-place.
 *
 * @param {Record<string, any> | null | undefined} heroes - Heroes state slice to normalize in-place.
 * @returns {boolean} True if any upgrade plan was normalized or removed.
 */
export function normalizeHeroUpgradePlans(heroes) {
    if (!heroes || typeof heroes !== 'object') return false;
    let modified = false;
    for (const heroKey of Object.keys(heroes)) {
        const eqMap = heroes[heroKey]?.equipment;
        if (!eqMap || typeof eqMap !== 'object') continue;
        for (const equipKey of Object.keys(eqMap)) {
            const eqState = eqMap[equipKey];
            if (eqState?.upgradePlan && cleanupEquipmentUpgradePlan(eqState)) {
                modified = true;
            }
        }
    }
    return modified;
}

/**
 * Migrates obsolete "Coming Soon" equipment in player hero state to newly added equipment.
 * Invariants:
 * 1. ONLY priority list planning (upgradePlan) is migrated to the replacement equipment.
 * 2. If the replacement equipment already has an active upgradePlan, migration is NOT made.
 * 3. Equipment levels and checked states are strictly preserved / untouched.
 * 4. Obsolete "Coming Soon" equipment entries are purged from hero.equipment.
 *
 * @param {Record<string, any>} heroes - Player hero state slice.
 * @returns {boolean} True if any changes were made.
 */
export function migrateComingSoonEquipment(heroes) {
    if (!heroes || typeof heroes !== 'object') return false;
    let modified = false;

    for (const heroKey in heroes) {
        const hero = heroes[heroKey];
        if (!hero || !hero.equipment || typeof hero.equipment !== 'object') continue;

        const comingSoonKeys = Object.keys(hero.equipment).filter(isComingSoonEquipment);
        if (comingSoonKeys.length === 0) continue;

        const heroObj = heroData[heroKey] || Object.values(heroData).find(h => h.name === heroKey || h.key === heroKey);
        const officialSoonEquip = heroObj?.equipment?.find(e => isComingSoonEquipment(e.key || e.name));

        if (officialSoonEquip) {
            const canonicalKey = officialSoonEquip.key || officialSoonEquip.name;
            for (const sKey of comingSoonKeys) {
                if (hero.equipment[sKey]?.isCustom) {
                    const sourcePlan = hero.equipment[sKey].upgradePlan;
                    if (sKey !== canonicalKey) {
                        const targetEquip = hero.equipment[canonicalKey];
                        const targetHasProgress = targetEquip && (
                            targetEquip.level > 1 ||
                            (targetEquip.upgradePlan && Object.keys(targetEquip.upgradePlan).length > 0)
                        );
                        if (!targetHasProgress) {
                            hero.equipment[canonicalKey] = {
                                level: hero.equipment[sKey].level || 1,
                                checked: hero.equipment[sKey].checked !== false,
                                ...(sourcePlan ? { upgradePlan: structuredClone(sourcePlan) } : {})
                            };
                        } else if (!targetEquip.upgradePlan && sourcePlan) {
                            targetEquip.upgradePlan = structuredClone(sourcePlan);
                        }
                        delete hero.equipment[sKey];
                    } else {
                        delete hero.equipment[sKey].isCustom;
                        delete hero.equipment[sKey].type;
                    }
                    if (hero.equipment[canonicalKey]?.upgradePlan) {
                        cleanupEquipmentUpgradePlan(hero.equipment[canonicalKey]);
                    }
                    modified = true;
                }
            }
            continue;
        }

        const mapping = COMING_SOON_EQUIPMENT_MAPPINGS.find(m =>
            m.heroKeys.includes(heroKey)
        );

        if (mapping) {
            /** @type {string} */
            let targetKey = mapping.targetName;
            if (!hero.equipment[targetKey] && hero.equipment[mapping.targetKey]) {
                targetKey = mapping.targetKey;
            }

            if (!hero.equipment[targetKey]) {
                hero.equipment[targetKey] = {
                    level: 1,
                    checked: true
                };
                modified = true;
            }

            const targetEquip = hero.equipment[targetKey];
            const targetHasPlan = Boolean(targetEquip.upgradePlan && Object.keys(targetEquip.upgradePlan).length > 0);

            let sourceWithPlan = null;
            for (const sKey of comingSoonKeys) {
                const sEquip = hero.equipment[sKey];
                if (sEquip?.upgradePlan && Object.keys(sEquip.upgradePlan).length > 0) {
                    sourceWithPlan = sEquip;
                    break;
                }
            }

            // Invariant: Only migrate priority planning if target has no plan and source has one
            if (!targetHasPlan && sourceWithPlan) {
                targetEquip.upgradePlan = structuredClone(sourceWithPlan.upgradePlan);
                cleanupEquipmentUpgradePlan(targetEquip);
                modified = true;
            }

            // Purge coming-soon equipment when mapped to replacement
            for (const sKey of comingSoonKeys) {
                delete hero.equipment[sKey];
                modified = true;
            }
        } else {
            // Purge unmapped coming-soon equipment unless marked as custom
            for (const sKey of comingSoonKeys) {
                if (!hero.equipment[sKey]?.isCustom) {
                    delete hero.equipment[sKey];
                    modified = true;
                }
            }
        }
    }

    return modified;
}

/**
 * Migrates a heroes state object from legacy display names ('Barbarian King', 'Giant Gauntlet')
 * to canonical programmatic keys ('barbarianKing', 'giantGauntlet').
 * Preserves all levels, checked states, and upgrade plans. Idempotent.
 *
 * @param {Record<string, any>} heroes - Heroes state slice to migrate in-place.
 * @returns {Record<string, any>} The mutated heroes object for convenience.
 */
export function migrateHeroesToKeys(heroes) {
    if (!heroes || typeof heroes !== 'object') return heroes;

    for (const heroKey in heroData) {
        const hero = heroData[heroKey];
        const heroName = hero.name;

        // Check if legacy name exists as an own value property (not an accessor getter)
        if (heroName !== heroKey) {
            const desc = Object.getOwnPropertyDescriptor(heroes, heroName);
            if (desc && !desc.get && desc.value !== undefined) {
                const legacyVal = desc.value;
                if (!heroes[heroKey]) {
                    heroes[heroKey] = legacyVal;
                } else if (typeof heroes[heroKey] === 'object' && typeof legacyVal === 'object') {
                    const mergedEq = { ...(heroes[heroKey].equipment || {}), ...(legacyVal.equipment || {}) };
                    heroes[heroKey] = { ...heroes[heroKey], ...legacyVal, equipment: mergedEq };
                }
                delete heroes[heroName];
            }
        }

        const heroObj = heroes[heroKey];
        if (heroObj && heroObj.equipment && typeof heroObj.equipment === 'object') {
            const eqMap = heroObj.equipment;
            if (hero.equipment && Array.isArray(hero.equipment)) {
                for (const eq of hero.equipment) {
                    const eqKey = eq.key;
                    const eqName = eq.name;
                    if (eqName !== eqKey) {
                        const eqDesc = Object.getOwnPropertyDescriptor(eqMap, eqName);
                        if (eqDesc && !eqDesc.get && eqDesc.value !== undefined) {
                            const legacyEq = eqDesc.value;
                            if (!eqMap[eqKey]) {
                                eqMap[eqKey] = legacyEq;
                            } else if (typeof eqMap[eqKey] === 'object' && typeof legacyEq === 'object') {
                                eqMap[eqKey] = { ...eqMap[eqKey], ...legacyEq };
                            }
                            delete eqMap[eqName];
                        }
                    }
                }
            }
        }
    }

    return heroes;
}

/**
 * Attaches non-enumerable fallback getters and setters to a heroes state object
 * so that legacy display names resolve transparently to canonical keys.
 *
 * @param {Record<string, any>} heroes - Heroes state slice to augment in-place.
 * @returns {Record<string, any>} The augmented heroes object.
 */
export function attachHeroStateAliases(heroes) {
    if (!heroes || typeof heroes !== 'object') return heroes;

    for (const heroKey in heroData) {
        const hero = heroData[heroKey];
        const heroName = hero.name;

        if (heroName !== heroKey && heroes[heroKey]) {
            const desc = Object.getOwnPropertyDescriptor(heroes, heroName);
            if (!desc || (desc.configurable && !desc.get)) {
                Object.defineProperty(heroes, heroName, {
                    get() { return this[heroKey]; },
                    set(val) { this[heroKey] = val; },
                    enumerable: false,
                    configurable: true
                });
            }
        }

        const heroObj = heroes[heroKey];
        if (heroObj && heroObj.equipment && typeof heroObj.equipment === 'object') {
            const eqMap = heroObj.equipment;
            if (hero.equipment && Array.isArray(hero.equipment)) {
                for (const eq of hero.equipment) {
                    const eqKey = eq.key;
                    const eqName = eq.name;
                    if (eqName !== eqKey && eqMap[eqKey]) {
                        const eqDesc = Object.getOwnPropertyDescriptor(eqMap, eqName);
                        if (!eqDesc || (eqDesc.configurable && !eqDesc.get)) {
                            Object.defineProperty(eqMap, eqName, {
                                get() { return this[eqKey]; },
                                set(val) { this[eqKey] = val; },
                                enumerable: false,
                                configurable: true
                            });
                        }
                    }
                }
            }
            if (eqMap.comingSoon) {
                const csDesc = Object.getOwnPropertyDescriptor(eqMap, 'Coming Soon');
                if (!csDesc || (csDesc.configurable && !csDesc.get)) {
                    Object.defineProperty(eqMap, 'Coming Soon', {
                        get() { return this.comingSoon; },
                        set(val) { this.comingSoon = val; },
                        enumerable: false,
                        configurable: true
                    });
                }
            }
        }
    }

    return heroes;
}

/**
 * Forces all maxed equipment entries in a heroes state slice to remain enabled (checked: true).
 *
 * @param {Record<string, any> | null | undefined} heroes - Heroes state slice to normalize in-place.
 * @returns {boolean} True if any equipment checked state was corrected.
 */
export function enforceMaxEquipmentEnabled(heroes) {
    if (!heroes || typeof heroes !== 'object') return false;
    let modified = false;

    for (const heroKey of Object.keys(heroes)) {
        const heroEntry = heroes[heroKey];
        if (!heroEntry?.equipment || typeof heroEntry.equipment !== 'object') continue;

        const heroDef = heroData[heroKey] || Object.values(heroData).find(h => h.name === heroKey || h.key === heroKey);
        if (!heroDef) continue;

        for (const equipKey of Object.keys(heroEntry.equipment)) {
            const equipState = heroEntry.equipment[equipKey];
            if (!equipState || typeof equipState !== 'object') continue;

            const equipMeta = findHeroEquipment(heroDef, equipKey, equipState);
            if (!equipMeta) continue;

            if (isEquipmentAtMaxLevel(equipMeta.type, equipState.level) && equipState.checked !== true) {
                equipState.checked = true;
                modified = true;
            }
        }
    }

    return modified;
}

/**
 * Normalizes and secures a heroes state slice by migrating legacy names to canonical keys,
 * attaching non-enumerable backward-compatibility accessors, and forcing maxed equipment enabled.
 *
 * @param {Record<string, any>} heroes - Heroes state slice.
 * @returns {Record<string, any>} The normalized heroes state slice.
 */
export function normalizeHeroesState(heroes) {
    if (!heroes || typeof heroes !== 'object') return heroes;
    migrateHeroesToKeys(heroes);
    attachHeroStateAliases(heroes);
    enforceMaxEquipmentEnabled(heroes);
    normalizeHeroUpgradePlans(heroes);
    return heroes;
}

/**
 * Scans localStorage for orphaned or legacy player partition keys and deletes or migrates them.
 * Also sanitizes the heroJourney schema on valid retained partitions.
 * @param {any} [stateObj=null] - Optional application state object to prune in-memory.
 * @returns {string[]} Array of deleted orphaned player partition keys.
 */
export function cleanupOrphanedPlayerPartitions(stateObj = null) {
    /** @type {string[]} */
    const deletedKeys = [];
    if (typeof localStorage === 'undefined') return deletedKeys;

    try {
        const allowedTags = new Set();

        const collectTags = (key) => {
            const savedTagsStr = localStorage.getItem(key);
            const savedTagsList = safeJsonParse(savedTagsStr, []);
            if (Array.isArray(savedTagsList)) {
                savedTagsList.forEach(t => {
                    const clean = normalizePlayerTag(t);
                    if (clean) allowedTags.add(clean);
                });
            }
        };

        collectTags('clashCalc_playerTags');
        collectTags('oreCalc_playerTags');

        if (allowedTags.size === 0 && Array.isArray(stateObj?.savedPlayerTags)) {
            stateObj.savedPlayerTags.forEach(t => {
                const clean = normalizePlayerTag(t);
                if (clean) allowedTags.add(clean);
            });
        }

        const isGuestAllowed = allowedTags.has('DEFAULT0') || allowedTags.size === 0;

        const allKeys = typeof localStorage.key === 'function'
            ? Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(Boolean)
            : Object.keys(localStorage);

        for (const key of allKeys) {
            if (!key) continue;
            try {
                let activePrefix = null;
                if (key.startsWith(CANONICAL_PLAYER_PREFIX)) {
                    activePrefix = CANONICAL_PLAYER_PREFIX;
                } else if (key.startsWith(LEGACY_PLAYER_PREFIX)) {
                    activePrefix = LEGACY_PLAYER_PREFIX;
                }

                if (activePrefix) {
                    const rawSuffix = key.slice(activePrefix.length);
                    const cleanTag = normalizePlayerTag(rawSuffix);
                    const canonicalKey = `${activePrefix}${cleanTag}`;

                    const isAllowed = cleanTag && (
                        allowedTags.has(cleanTag) ||
                        (cleanTag === 'DEFAULT0' && isGuestAllowed)
                    );

                    const isLegacy = key.startsWith(LEGACY_PLAYER_PREFIX);
                    const canonicalCounterpart = `${CANONICAL_PLAYER_PREFIX}${cleanTag}`;
                    const canonicalExists = isLegacy && localStorage.getItem(canonicalCounterpart) !== null;
                    const isLegacyHost = typeof window !== 'undefined' && Boolean(window.location?.hostname?.toLowerCase().includes('orecalc.tech'));

                    if (isLegacy && canonicalExists && !isLegacyHost) {
                        localStorage.removeItem(key);
                        deletedKeys.push(key);
                    } else if (!isAllowed) {
                        localStorage.removeItem(key);
                        deletedKeys.push(key);
                        if (stateObj?.allPlayersData && cleanTag && stateObj.allPlayersData[cleanTag]) {
                            delete stateObj.allPlayersData[cleanTag];
                        }
                    } else if (key !== canonicalKey) {
                        const canonicalExists = localStorage.getItem(canonicalKey) !== null;
                        if (canonicalExists) {
                            localStorage.removeItem(key);
                            deletedKeys.push(key);
                        } else {
                            const raw = localStorage.getItem(key);
                            if (raw) {
                                const parsed = safeJsonParse(raw, null);
                                if (parsed && typeof parsed === 'object') {
                                    if (parsed.heroJourney && typeof parsed.heroJourney === 'object') {
                                        parsed.heroJourney = {
                                            acceleratedRewards: Boolean(parsed.heroJourney.acceleratedRewards ?? parsed.heroJourney.accelerated ?? (parsed.heroJourney.rewardMode === 'accelerated')),
                                            revealBeyondTH: Boolean(parsed.heroJourney.revealBeyondTH),
                                            hidden: Boolean(parsed.heroJourney.hidden)
                                        };
                                    }
                                    if (parsed.heroes && typeof parsed.heroes === 'object') {
                                        migrateComingSoonEquipment(parsed.heroes);
                                        normalizeHeroUpgradePlans(parsed.heroes);
                                    }
                                    migrateLegacyShopOffersState(parsed);
                                    localStorage.setItem(canonicalKey, JSON.stringify(parsed));
                                } else {
                                    localStorage.setItem(canonicalKey, raw);
                                }
                            }
                            localStorage.removeItem(key);
                            deletedKeys.push(key);
                        }
                    } else {
                        const raw = localStorage.getItem(canonicalKey);
                        const parsed = safeJsonParse(raw, null);
                        if (parsed && typeof parsed === 'object') {
                            let shouldWrite = false;
                            if (parsed.heroJourney && typeof parsed.heroJourney === 'object') {
                                const prevHj = parsed.heroJourney;
                                const nextHj = {
                                    acceleratedRewards: Boolean(prevHj.acceleratedRewards ?? prevHj.accelerated ?? (prevHj.rewardMode === 'accelerated')),
                                    revealBeyondTH: Boolean(prevHj.revealBeyondTH),
                                    hidden: Boolean(prevHj.hidden)
                                };
                                if (prevHj.acceleratedRewards !== nextHj.acceleratedRewards ||
                                    prevHj.revealBeyondTH !== nextHj.revealBeyondTH ||
                                    prevHj.hidden !== nextHj.hidden ||
                                    prevHj.accelerated !== undefined ||
                                    prevHj.rewardMode !== undefined) {
                                    parsed.heroJourney = nextHj;
                                    shouldWrite = true;
                                }
                            }
                            if (parsed.heroes && typeof parsed.heroes === 'object') {
                                if (migrateComingSoonEquipment(parsed.heroes)) {
                                    shouldWrite = true;
                                }
                                if (normalizeHeroUpgradePlans(parsed.heroes)) {
                                    shouldWrite = true;
                                }
                            }
                            if (migrateLegacyShopOffersState(parsed)) {
                                shouldWrite = true;
                            }
                            if (shouldWrite) {
                                localStorage.setItem(canonicalKey, JSON.stringify(parsed));
                            }
                        }
                    }
                }
            } catch (keyErr) {
                console.warn(`Error cleaning up partition key ${key}:`, keyErr);
            }
        }

        if (stateObj) {
            if (stateObj.heroes && typeof stateObj.heroes === 'object') {
                migrateComingSoonEquipment(stateObj.heroes);
                normalizeHeroUpgradePlans(stateObj.heroes);
            }
            migrateLegacyShopOffersState(stateObj);
            if (stateObj.allPlayersData && typeof stateObj.allPlayersData === 'object') {
                for (const t in stateObj.allPlayersData) {
                    if (stateObj.allPlayersData[t]?.heroes) {
                        migrateComingSoonEquipment(stateObj.allPlayersData[t].heroes);
                        normalizeHeroUpgradePlans(stateObj.allPlayersData[t].heroes);
                    }
                    migrateLegacyShopOffersState(stateObj.allPlayersData[t]);
                }
            }
        }
    } catch (error) {
        console.error("Error during orphaned player partitions cleanup:", error);
    }
    return deletedKeys;
}

const REMOVED_STAR_BONUS_ID_REGEX = /^(?:custom-)?starBonus(?!2x(?:-|$)|4x(?:-|$))\d+x(?:-|$)/;
const REMOVED_STAR_BONUS_TYPE_REGEX = /^starBonus(?!2x$|4x$)\d+x$/;

function isRemovedStarBonusCustomEntry(entry) {
    if (!entry || typeof entry !== 'object') return false;
    if (typeof entry.id === 'string' && REMOVED_STAR_BONUS_ID_REGEX.test(entry.id)) return true;
    if (typeof entry.type === 'string' && REMOVED_STAR_BONUS_TYPE_REGEX.test(entry.type)) return true;
    if (
        typeof entry.type === 'string' &&
        entry.type.startsWith('starBonus') &&
        entry.multiplier !== undefined &&
        entry.multiplier !== '1x' &&
        entry.multiplier !== '2x' &&
        entry.multiplier !== '4x'
    ) {
        return true;
    }
    return false;
}

/**
 * Purges removed Star Bonus multipliers (anything other than 1x baseline, 2x event, or 4x Town Hall boost)
 * from a player's persisted income and calendar planner state.
 *
 * @param {Record<string, any>} playerState - Player state partition object.
 * @param {{ monthly: boolean, count: number, multiplier: string }} [defaultStarBonusSettings] - Default custom chip settings fallback.
 */
export function cleanupRemovedStarBonusState(playerState, defaultStarBonusSettings = { monthly: false, count: 0, multiplier: '2x' }) {
    if (!playerState || typeof playerState !== 'object') return;

    const starBonusIncome = playerState.income?.starBonus;
    if (starBonusIncome && typeof starBonusIncome === 'object') {
        for (const key of Object.keys(starBonusIncome)) {
            if (/^\d+x$/.test(key) && key !== '2x') {
                delete starBonusIncome[key];
            }
        }
    }

    const calendar = playerState.planner?.calendar;
    if (!calendar || typeof calendar !== 'object') return;

    if (Array.isArray(calendar.customChips)) {
        calendar.customChips = calendar.customChips.filter(chip => !isRemovedStarBonusCustomEntry(chip));
    }

    if (calendar.customChipData && typeof calendar.customChipData === 'object') {
        for (const chipKey of Object.keys(calendar.customChipData)) {
            if (REMOVED_STAR_BONUS_ID_REGEX.test(chipKey) || isRemovedStarBonusCustomEntry(calendar.customChipData[chipKey])) {
                delete calendar.customChipData[chipKey];
            }
        }
    }

    if (calendar.dates && typeof calendar.dates === 'object') {
        for (const monthKey of Object.keys(calendar.dates)) {
            const monthDates = calendar.dates[monthKey];
            if (!monthDates || typeof monthDates !== 'object') continue;
            for (const dayKey of Object.keys(monthDates)) {
                const dayChips = monthDates[dayKey];
                if (!Array.isArray(dayChips)) continue;
                const filtered = dayChips.filter(id => !(typeof id === 'string' && REMOVED_STAR_BONUS_ID_REGEX.test(id)));
                if (filtered.length === 0) {
                    delete monthDates[dayKey];
                } else if (filtered.length !== dayChips.length) {
                    monthDates[dayKey] = filtered;
                }
            }
            if (Object.keys(monthDates).length === 0) {
                delete calendar.dates[monthKey];
            }
        }
    }

    const sbSettings = calendar.customChipSettings?.starBonus;
    if (sbSettings && typeof sbSettings === 'object') {
        if (sbSettings.multiplier !== undefined && sbSettings.multiplier !== '2x' && sbSettings.multiplier !== '4x') {
            calendar.customChipSettings.starBonus = { ...defaultStarBonusSettings };
        } else {
            sbSettings.multiplier = normalizeStarBonusMultiplier(sbSettings.multiplier);
        }
    }
}

const CANONICAL_SHOP_OFFER_KEYS = new Set(['enabled', 'selectedSet', 'purchases', '0', 'newSet', 'custom']);

/**
 * Extracts valid pack counts from a legacy shop offer set entry into canonical `newSet` shape.
 * @param {unknown} rawPacks
 * @returns {Record<string, number>}
 */
function extractMigratedNewSetPacks(rawPacks) {
    const newSetDef = shopOfferData.newSet;
    if (!rawPacks || typeof rawPacks !== 'object' || Array.isArray(rawPacks) || !newSetDef) {
        return {};
    }
    /** @type {Record<string, number>} */
    const migrated = {};
    for (const [offerId, countRaw] of Object.entries(rawPacks)) {
        if (offerId === 'name' || !Object.hasOwn(newSetDef, offerId)) continue;
        const offerDef = /** @type {any} */ (newSetDef[offerId]);
        const maxPacks = typeof offerDef?.maxPacks === 'number' ? offerDef.maxPacks : 2;
        const clamped = Math.min(Math.max(Math.trunc(Number(countRaw) || 0), 0), maxPacks);
        if (clamped > 0) {
            migrated[offerId] = clamped;
        }
    }
    return migrated;
}

/**
 * Migrates legacy Town-Hall-based shop offer sets (`16`, `14`, `11`, `8`, or other obsolete keys)
 * to `'newSet'` while preserving `'custom'` and normalizing `'none'`/`null`/`0` selections to `'0'`.
 * Purges obsolete legacy set keys from `playerState.income.shopOffers`.
 *
 * @param {Record<string, any> | null | undefined} playerState - Player state partition object.
 * @returns {boolean} True if shopOffers state was modified.
 */
export function migrateLegacyShopOffersState(playerState) {
    const so = playerState?.income?.shopOffers;
    if (!so || typeof so !== 'object' || Array.isArray(so)) return false;

    let modified = false;
    if (!so.purchases || typeof so.purchases !== 'object' || Array.isArray(so.purchases)) {
        so.purchases = {};
        modified = true;
    }

    const rawSelected = so.selectedSet;
    const rawStr = rawSelected !== undefined && rawSelected !== null ? String(rawSelected).trim() : null;
    const lowerStr = rawStr !== null ? rawStr.toLowerCase() : null;

    let nextSelectedSet;
    if (rawStr === null || rawStr === '' || lowerStr === '0' || lowerStr === 'none') {
        nextSelectedSet = '0';
    } else if (rawStr === 'custom' || rawStr === 'newSet') {
        nextSelectedSet = rawStr;
    } else {
        nextSelectedSet = 'newSet';
        const newSetDef = shopOfferData.newSet;
        const hasExistingNewSetPacks = Boolean(
            so.newSet &&
            typeof so.newSet === 'object' &&
            Object.entries(so.newSet).some(([k, v]) => k !== 'name' && Object.hasOwn(newSetDef, k) && Number(v) > 0)
        );
        if (!hasExistingNewSetPacks) {
            const fromLegacy = extractMigratedNewSetPacks(so[rawStr]);
            const migratedPacks = Object.keys(fromLegacy).length > 0
                ? fromLegacy
                : extractMigratedNewSetPacks(so.purchases);
            if (Object.keys(migratedPacks).length > 0) {
                so.newSet = migratedPacks;
                modified = true;
            }
        }
    }

    if (so.selectedSet !== nextSelectedSet) {
        so.selectedSet = nextSelectedSet;
        modified = true;
    }

    if (nextSelectedSet !== 'custom' && (!so[nextSelectedSet] || typeof so[nextSelectedSet] !== 'object' || Array.isArray(so[nextSelectedSet]))) {
        so[nextSelectedSet] = {};
        modified = true;
    }

    if (nextSelectedSet === 'custom' || so.custom) {
        const c = (so.custom && typeof so.custom === 'object' && !Array.isArray(so.custom)) ? so.custom : {};
        const normalizedCustom = {
            shiny: Number(c.shiny) || 0,
            glowy: Number(c.glowy) || 0,
            starry: Number(c.starry) || 0,
            priceTier: typeof c.priceTier === 'string' ? c.priceTier : ''
        };
        if (
            !so.custom ||
            so.custom.shiny !== normalizedCustom.shiny ||
            so.custom.glowy !== normalizedCustom.glowy ||
            so.custom.starry !== normalizedCustom.starry ||
            so.custom.priceTier !== normalizedCustom.priceTier
        ) {
            so.custom = normalizedCustom;
            modified = true;
        }
    }

    for (const key of Object.keys(so)) {
        if (!CANONICAL_SHOP_OFFER_KEYS.has(key)) {
            delete so[key];
            modified = true;
        }
    }

    return modified;
}
