/**
 * Pure domain logic and lifecycle management for Custom "Coming Soon" Equipment.
 * Tier 2: Domain Logic (Zero DOM dependencies, zero side effects).
 */

import { isComingSoonEquipment } from '../../core/constants.js';
import { CRAFT_PASS_PRELEVEL } from '../../data/incomeSources/craftPass.js';
import { eventPassBaseScheduleData } from '../../data/incomeSources/eventPass.js';
import { heroData } from '../../data/heroData.js';
import { toCamelCase } from '../../utils/stringUtils.js';

export const COMING_SOON_KEY = 'comingSoon';
const COMING_SOON_DISPLAY_NAME = 'Coming Soon';
const COMING_SOON_IMAGE = 'assets/equipment/equip_placeholder.png';
const YEAR_MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DEFAULT_MAX_RELEASE_MONTHS = 6;

/**
 * Checks whether a value is a valid YYYY-MM release month string.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidReleaseMonth(value) {
    return typeof value === 'string' && YEAR_MONTH_RE.test(value.trim());
}

/**
 * Resolves an equipment item's UTC release Date from its releaseMonth and the Event Pass start day.
 * Returns null when no valid releaseMonth is defined on either the definition or custom state.
 *
 * @param {{ releaseMonth?: string | null } | null | undefined} equipDef
 * @param {{ releaseMonth?: string | null } | null | undefined} [customEquipState=null]
 * @param {number} [releaseDay=eventPassBaseScheduleData.dateStart]
 * @returns {Date | null}
 */
export function resolveEquipmentReleaseDate(
    equipDef,
    customEquipState = null,
    releaseDay = eventPassBaseScheduleData.dateStart
) {
    const rawMonth = isValidReleaseMonth(equipDef?.releaseMonth)
        ? equipDef.releaseMonth.trim()
        : (isValidReleaseMonth(customEquipState?.releaseMonth) ? customEquipState.releaseMonth.trim() : null);
    if (!rawMonth) return null;

    const match = YEAR_MONTH_RE.exec(rawMonth);
    if (!match) return null;

    const year = Number(match[1]);
    const monthIndex = Number(match[2]) - 1;
    const rawDay = Math.floor(Number(releaseDay) || 1);
    const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
    const clampedDay = Math.min(Math.max(rawDay, 1), daysInMonth);

    return new Date(Date.UTC(year, monthIndex, clampedDay));
}

/**
 * Resolves the UTC release Date only for coming soon / unreleased equipment.
 * Returns null for already-released equipment even if it carries a historical releaseMonth.
 *
 * @param {{ key?: string, name?: string, isUnreleased?: boolean, isCustom?: boolean, releaseMonth?: string | null } | null | undefined} equipDef
 * @param {{ isCustom?: boolean, releaseMonth?: string | null } | null | undefined} [customEquipState=null]
 * @param {number} [releaseDay=eventPassBaseScheduleData.dateStart]
 * @returns {Date | null}
 */
export function resolvePendingReleaseDate(
    equipDef,
    customEquipState = null,
    releaseDay = eventPassBaseScheduleData.dateStart
) {
    const isPending = Boolean(
        equipDef?.isUnreleased ||
        equipDef?.isCustom ||
        customEquipState?.isCustom ||
        isComingSoonEquipment(equipDef?.key || equipDef?.name)
    );
    if (!isPending) return null;
    return resolveEquipmentReleaseDate(equipDef, customEquipState, releaseDay);
}

/**
 * Returns upcoming release month strings (YYYY-MM) capped at maxMonths.
 * Starts at next month when the reference UTC day is on or after releaseDay.
 *
 * @param {Date} [referenceDate=new Date()]
 * @param {number} [maxMonths=DEFAULT_MAX_RELEASE_MONTHS]
 * @param {number} [releaseDay=eventPassBaseScheduleData.dateStart]
 * @returns {string[]}
 */
export function getUpcomingReleaseMonths(
    referenceDate = new Date(),
    maxMonths = DEFAULT_MAX_RELEASE_MONTHS,
    releaseDay = eventPassBaseScheduleData.dateStart
) {
    const ref = (referenceDate instanceof Date && !Number.isNaN(referenceDate.getTime()))
        ? referenceDate
        : new Date();
    const count = Math.max(0, Math.floor(Number(maxMonths) || 0));
    const effectiveReleaseDay = Math.max(1, Math.floor(Number(releaseDay) || eventPassBaseScheduleData.dateStart));
    const startOffset = ref.getUTCDate() >= effectiveReleaseDay ? 1 : 0;

    /** @type {string[]} */
    const months = [];
    for (let i = 0; i < count; i++) {
        const d = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() + startOffset + i, 1));
        const year = d.getUTCFullYear();
        const month = String(d.getUTCMonth() + 1).padStart(2, '0');
        months.push(`${year}-${month}`);
    }
    return months;
}

/**
 * Checks whether an official Coming Soon equipment is already declared in heroData.
 *
 * @returns {boolean}
 */
export function isOfficialComingSoonDefined() {
    return Object.values(heroData).some(hero =>
        hero.equipment?.some(e => isComingSoonEquipment(e.key || e.name))
    );
}

/**
 * Checks whether any hero across the entire heroes state has a custom Coming Soon equipment item.
 *
 * @param {Record<string, import('../../core/types.js').HeroItem> | null | undefined} heroesState
 * @returns {boolean}
 */
export function hasAnyCustomComingSoonEquipment(heroesState) {
    if (!heroesState || typeof heroesState !== 'object') return false;
    return Object.values(heroesState).some(hero => hasComingSoonEquipment(hero));
}

/**
 * Retrieves the active custom Coming Soon equipment info and hero key if one exists globally.
 *
 * @param {Record<string, import('../../core/types.js').HeroItem> | null | undefined} heroesState
 * @returns {{ heroKey: string, heroName: string, item: NonNullable<ReturnType<typeof getComingSoonEquipment>> } | null}
 */
export function getActiveCustomComingSoon(heroesState) {
    if (!heroesState || typeof heroesState !== 'object') return null;
    for (const heroKey of Object.keys(heroesState)) {
        const item = getComingSoonEquipment(heroesState[heroKey]);
        if (item) {
            const heroObj = heroData[heroKey] || Object.values(heroData).find(h => h.name === heroKey || h.key === heroKey);
            return {
                heroKey,
                heroName: heroObj?.name || heroKey,
                item
            };
        }
    }
    return null;
}

/**
 * Checks whether the given hero state contains an active Coming Soon equipment item.
 *
 * @param {import('../../core/types.js').HeroItem | null | undefined} heroState
 * @returns {boolean}
 */
export function hasComingSoonEquipment(heroState) {
    if (!heroState?.equipment || typeof heroState.equipment !== 'object') return false;
    return Object.keys(heroState.equipment).some(isComingSoonEquipment);
}

/**
 * Retrieves the Coming Soon equipment item from hero state or direct equipment state, if present.
 *
 * @param {import('../../core/types.js').HeroItem | { type?: import('../../core/types.js').EquipmentRarity, level?: number, checked?: boolean, isCustom?: boolean, releaseMonth?: string } | null | undefined} heroOrEquipState
 * @returns {{ key: string, name: string, level: number, checked: boolean, type: import('../../core/types.js').EquipmentRarity, isCustom: boolean, releaseMonth: string | null } | null}
 */
export function getComingSoonEquipment(heroOrEquipState) {
    if (!heroOrEquipState || typeof heroOrEquipState !== 'object') return null;
    if ('equipment' in heroOrEquipState && typeof heroOrEquipState.equipment === 'object' && heroOrEquipState.equipment) {
        for (const key of Object.keys(heroOrEquipState.equipment)) {
            if (isComingSoonEquipment(key)) {
                const equip = heroOrEquipState.equipment[key];
                if (!equip) continue;
                const rawType = (equip.type || '').toLowerCase();
                const resolvedType = (rawType === 'common' || rawType === 'legendary') ? rawType : 'epic';
                const releaseMonth = isValidReleaseMonth(equip.releaseMonth) ? equip.releaseMonth.trim() : null;
                return {
                    key: COMING_SOON_KEY,
                    name: COMING_SOON_DISPLAY_NAME,
                    level: Number(equip.level) || 1,
                    checked: equip.checked !== false,
                    type: resolvedType,
                    isCustom: Boolean(equip.isCustom ?? true),
                    releaseMonth
                };
            }
        }
        return null;
    }
    if ('type' in heroOrEquipState && heroOrEquipState.type) {
        const rawType = (heroOrEquipState.type || '').toLowerCase();
        const resolvedType = (rawType === 'common' || rawType === 'legendary') ? rawType : 'epic';
        const releaseMonth = isValidReleaseMonth(heroOrEquipState.releaseMonth) ? heroOrEquipState.releaseMonth.trim() : null;
        return {
            key: COMING_SOON_KEY,
            name: COMING_SOON_DISPLAY_NAME,
            level: Number(heroOrEquipState.level) || 1,
            checked: heroOrEquipState.checked !== false,
            type: resolvedType,
            isCustom: Boolean(heroOrEquipState.isCustom ?? true),
            releaseMonth
        };
    }
    return null;
}

/**
 * Returns a shallow-cloned hero state whose equipment map omits any custom Coming Soon keys.
 * Pure helper — never mutates the input heroState or its equipment map.
 *
 * @param {import('../../core/types.js').HeroItem | null | undefined} heroState
 * @returns {import('../../core/types.js').HeroItem | null | undefined}
 */
export function withoutComingSoonEquipment(heroState) {
    if (!heroState?.equipment || typeof heroState.equipment !== 'object') return heroState;
    /** @type {Record<string, any>} */
    const nextEquipment = {};
    for (const key of Object.keys(heroState.equipment)) {
        if (!isComingSoonEquipment(key)) {
            nextEquipment[key] = heroState.equipment[key];
        }
    }
    return {
        ...heroState,
        equipment: nextEquipment
    };
}

/**
 * Checks whether the user is eligible to add a custom Coming Soon equipment item (strictly max 1 globally).
 *
 * @param {Record<string, import('../../core/types.js').HeroItem> | import('../../core/types.js').HeroItem | null | undefined} heroesStateOrHero
 * @returns {boolean}
 */
export function canAddComingSoonEquipment(heroesStateOrHero) {
    if (isOfficialComingSoonDefined()) return false;
    if (!heroesStateOrHero || typeof heroesStateOrHero !== 'object') return false;
    if ('equipment' in heroesStateOrHero && typeof heroesStateOrHero.equipment === 'object') {
        return !hasComingSoonEquipment(/** @type {import('../../core/types.js').HeroItem} */ (heroesStateOrHero));
    }
    if (hasAnyCustomComingSoonEquipment(/** @type {Record<string, import('../../core/types.js').HeroItem>} */ (heroesStateOrHero))) return false;
    return true;
}

/**
 * Creates a normalized Custom Coming Soon equipment item descriptor.
 * Pure factory with zero side effects.
 *
 * @param {'common' | 'epic' | 'legendary'} [rarity='epic'] - Equipment rarity.
 * @param {boolean} [isCraftPassBought=false] - Whether Craft Pass is active.
 * @param {string | null} [releaseMonth=null] - Optional release month in YYYY-MM format.
 * @returns {{ level: number, checked: boolean, type: import('../../core/types.js').EquipmentRarity, isCustom: boolean, releaseMonth?: string }}
 */
export function createComingSoonEquipmentItem(rarity = 'epic', isCraftPassBought = false, releaseMonth = null) {
    const r = (rarity || '').toLowerCase();
    const validatedRarity = (r === 'common' || r === 'legendary') ? r : 'epic';
    const initialLevel = (validatedRarity === 'legendary' && isCraftPassBought) ? CRAFT_PASS_PRELEVEL : 1;
    /** @type {{ level: number, checked: boolean, type: import('../../core/types.js').EquipmentRarity, isCustom: boolean, releaseMonth?: string }} */
    const item = {
        level: initialLevel,
        checked: true,
        type: validatedRarity,
        isCustom: true
    };
    if (isValidReleaseMonth(releaseMonth)) {
        item.releaseMonth = releaseMonth.trim();
    }
    return item;
}

/**
 * Returns the unified equipment list for a given hero definition, appending active dynamic
 * custom/coming-soon equipment if present in hero state.
 *
 * @param {{ name: string, equipment?: Array<{ key?: string, name: string, type: string, costSchedule?: string, image?: string, isUnreleased?: boolean, releaseMonth?: string }> } | null | undefined} heroDef
 * @param {import('../../core/types.js').HeroItem | { type?: import('../../core/types.js').EquipmentRarity, level?: number, checked?: boolean, isCustom?: boolean, releaseMonth?: string } | null | undefined} [heroOrEquipState=null]
 * @returns {Array<{ name: string, key: string, type: import('../../core/types.js').EquipmentRarity, costSchedule?: import('../../core/types.js').CostSchedule, image: string, isCustom: boolean, isUnreleased: boolean, releaseMonth?: string }>}
 */
export function getHeroEquipmentList(heroDef, heroOrEquipState = null) {
    if (!heroDef) return [];
    const baseEquipment = (heroDef.equipment || []).map(equip => ({
        name: equip.name,
        key: equip.key || toCamelCase(equip.name || ''),
        type: /** @type {import('../../core/types.js').EquipmentRarity} */ (equip.type || 'common'),
        costSchedule: /** @type {import('../../core/types.js').CostSchedule | undefined} */ (equip.costSchedule === 'modern' ? 'modern' : (equip.costSchedule === 'classic' ? 'classic' : undefined)),
        image: equip.image || '',
        isCustom: false,
        isUnreleased: Boolean(equip.isUnreleased),
        ...(isValidReleaseMonth(equip.releaseMonth) ? { releaseMonth: equip.releaseMonth.trim() } : {})
    }));

    const csItem = getComingSoonEquipment(heroOrEquipState);
    if (csItem) {
        baseEquipment.push({
            name: COMING_SOON_DISPLAY_NAME,
            key: COMING_SOON_KEY,
            type: csItem.type,
            costSchedule: csItem.type === 'common' ? 'classic' : 'modern',
            image: COMING_SOON_IMAGE,
            isCustom: true,
            isUnreleased: false,
            ...(csItem.releaseMonth ? { releaseMonth: csItem.releaseMonth } : {})
        });
    }

    return baseEquipment;
}

/**
 * Finds an equipment item from a hero definition and state matching an identifier (key, name, or camelCase).
 *
 * @param {{ name: string, equipment?: Array<{ key?: string, name: string, type: string, costSchedule?: string, image?: string, isUnreleased?: boolean, releaseMonth?: string }> } | null | undefined} heroDef
 * @param {string | null | undefined} equipNameOrKey
 * @param {import('../../core/types.js').HeroItem | { type?: import('../../core/types.js').EquipmentRarity, level?: number, checked?: boolean, isCustom?: boolean, releaseMonth?: string } | null | undefined} [heroOrEquipState=null]
 * @returns {{ name: string, key: string, type: import('../../core/types.js').EquipmentRarity, costSchedule?: import('../../core/types.js').CostSchedule, image: string, isCustom: boolean, isUnreleased: boolean, releaseMonth?: string } | null}
 */
export function findHeroEquipment(heroDef, equipNameOrKey, heroOrEquipState = null) {
    if (!heroDef || !equipNameOrKey) return null;
    const list = getHeroEquipmentList(heroDef, heroOrEquipState);
    const target = equipNameOrKey.trim();
    const targetCamel = toCamelCase(target);

    return list.find(e =>
        e.key === target ||
        e.name === target ||
        toCamelCase(e.name) === targetCamel ||
        toCamelCase(e.key) === targetCamel ||
        (isComingSoonEquipment(target) && e.key === COMING_SOON_KEY)
    ) || null;
}

/**
 * Resolves the equipment rarity/type ('common' | 'epic' | 'legendary') for an equipment item.
 *
 * @param {{ name: string, equipment?: Array<{ key?: string, name: string, type: string, costSchedule?: string, image?: string }> } | null | undefined} heroDef
 * @param {string | null | undefined} equipNameOrKey
 * @param {import('../../core/types.js').HeroItem | { type?: import('../../core/types.js').EquipmentRarity, level?: number, checked?: boolean, isCustom?: boolean } | null | undefined} [heroOrEquipState=null]
 * @returns {import('../../core/types.js').EquipmentRarity}
 */
export function resolveEquipmentType(heroDef, equipNameOrKey, heroOrEquipState = null) {
    const item = findHeroEquipment(heroDef, equipNameOrKey, heroOrEquipState);
    return item?.type || 'epic';
}
