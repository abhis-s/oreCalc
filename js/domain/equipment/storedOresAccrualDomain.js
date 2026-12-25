/**
 * Stored Ores Auto Predict — Elapsed-Time Recurring Income Accrual Engine.
 * Tier 2: Pure Domain Math (Zero DOM dependencies, zero side effects).
 */

import { ORE_TYPES, STORAGE_LIMITS } from '../../core/constants.js';
import { getEquipmentMaxLevel, getEquipmentUpgradeCost, usesStarryOre } from '../../data/equipmentCommonData.js';
import { heroData } from '../../data/heroData.js';
import { craftPassScheduleData } from '../../data/incomeSources/craftPass.js';
import { eventPassBaseScheduleData } from '../../data/incomeSources/eventPass.js';
import { getStarBonusForTownHall } from '../../data/incomeSources/starBonus.js';
import { supercellEventsData } from '../../data/incomeSources/supercellEvents.js';
import { getDaysInMonth, getISOWeekNumber, isStarBonusEventMonth } from '../../utils/dateUtils.js';
import { findHeroEquipment } from './comingSoonEquipmentDomain.js';
import { calculateClanWarIncome } from '../income/clanWarIncome.js';
import { calculateCraftPassIncome } from '../income/craftPassIncome.js';
import { calculateCwlIncome } from '../income/cwlIncome.js';
import { calculateEventPassIncome } from '../income/eventPassIncome.js';
import { resolveEventPassAvailableMonths } from '../income/eventPassSchedule.js';
import { calculateEventTraderIncome } from '../income/eventTraderIncome.js';
import { calculateGemTraderIncome } from '../income/gemTraderIncome.js';
import { calculateHeroJourneyUpcomingOres } from '../income/heroJourneyIncome.js';
import { convertOres, getProspectorIncomeForDate, getStepValue } from '../income/prospectorManager.js';
import { calculateRaidMedalTraderIncome } from '../income/raidMedalTraderIncome.js';
import { calculateShopOfferIncome } from '../income/shopOffersIncome.js';
import { calculateStarBonusIncome, getEffectiveTownHallForDate, isStarBonusMultiplierType } from '../income/starBonusIncome.js';
import { calculateSupercellEventsIncome } from '../income/supercellEventsIncome.js';
import { getSupercellEventsForYear } from '../income/supercellEventsSchedule.js';

const MS_PER_DAY = 86_400_000;
const TUESDAY_UTC_DAY = 2;
const TRADER_RESET_HOUR_UTC = 8;
const CWL_START_DAY = 3;
const CWL_END_DAY = 9;
const CWL_WINDOW_DAYS = CWL_END_DAY - CWL_START_DAY + 1;
const EVENT_WINDOW_START_DAY = 8;
const EVENT_WINDOW_END_DAY = 28;
const EVENT_WINDOW_DAYS = EVENT_WINDOW_END_DAY - EVENT_WINDOW_START_DAY + 1;
const STAR_BONUS_SNACK_DAYS = Object.freeze([10, 24]);

const RESOLVED_EVENT_PASS_MONTHS = resolveEventPassAvailableMonths(
    eventPassBaseScheduleData.availableMonths,
    craftPassScheduleData.availableMonths
);

const SUPERCELL_EVENT_REWARD_MAP = Object.freeze({
    'Monthly Finals': 'monthlyQualifiers',
    'Last Chance Qualifier': 'lastChanceQualifiers',
    'World Finals': 'worldChampionships'
});

/**
 * Checks whether a Tuesday 08:00 UTC trader reset timestamp falls strictly inside (winStartMs, winEndMs].
 * @param {number} winStartMs
 * @param {number} winEndMs
 * @returns {boolean}
 */
function crossedTuesdayTraderReset(winStartMs, winEndMs) {
    const startDate = new Date(winStartMs);
    const endDate = new Date(winEndMs);
    const checkDate = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate()));
    const endLimit = Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate() + 1);

    while (checkDate.getTime() <= endLimit) {
        if (checkDate.getUTCDay() === TUESDAY_UTC_DAY) {
            const resetMs = Date.UTC(
                checkDate.getUTCFullYear(),
                checkDate.getUTCMonth(),
                checkDate.getUTCDate(),
                TRADER_RESET_HOUR_UTC
            );
            if (resetMs > winStartMs && resetMs <= winEndMs) {
                return true;
            }
        }
        checkDate.setUTCDate(checkDate.getUTCDate() + 1);
    }
    return false;
}

/**
 * Checks whether any manual (non-auto) calendar chip of a given source type exists in the same ISO week.
 * @param {Record<string, Record<string, string[]>>} calendarDates
 * @param {Date} refDate
 * @param {string} sourceType
 * @returns {boolean}
 */
function hasManualWeeklyChip(calendarDates, refDate, sourceType) {
    if (!calendarDates || typeof calendarDates !== 'object') return false;
    const [targetIsoYear, targetIsoWeek] = getISOWeekNumber(refDate);
    const probe = new Date(Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth(), refDate.getUTCDate() - 6));

    for (let i = 0; i < 13; i++) {
        const [isoYear, isoWeek] = getISOWeekNumber(probe);
        if (isoYear === targetIsoYear && isoWeek === targetIsoWeek) {
            const monthKey = `${probe.getUTCFullYear()}-${String(probe.getUTCMonth() + 1).padStart(2, '0')}`;
            const dayKey = String(probe.getUTCDate()).padStart(2, '0');
            const chips = calendarDates[monthKey]?.[dayKey] || [];
            const found = chips.some(id => !id.endsWith('-auto') && (
                id.startsWith(`${sourceType}-`) || id.startsWith(`custom-${sourceType}-`)
            ));
            if (found) return true;
        }
        probe.setUTCDate(probe.getUTCDate() + 1);
    }
    return false;
}

/**
 * Resolves Supercell Championship event reward entries (midpoint timestamp + ores) for a given year.
 * @param {number} year
 * @returns {Array<{ middleMs: number, rewards: import('../../core/types.js').OreQuantity }>}
 */
function getYearSupercellEventRewards(year) {
    const availableYears = Object.keys(supercellEventsData.rewards).map(Number).sort((a, b) => b - a);
    const rewardsYear = supercellEventsData.rewards[year]
        ? year
        : (supercellEventsData.rewards[year - 1] ? year - 1 : (availableYears[0] || 2025));

    return getSupercellEventsForYear(year, supercellEventsData).map(event => {
        const s = new Date(event.start);
        const e = new Date(event.end);
        const startUtc = Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate());
        const endUtc = Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate());
        const diffDays = Math.round((endUtc - startUtc) / MS_PER_DAY);
        const middleMs = startUtc + Math.floor(diffDays / 2) * MS_PER_DAY;
        const rewardType = SUPERCELL_EVENT_REWARD_MAP[event.name] || 'otherEvents';
        const rewards = supercellEventsData.rewards[rewardsYear]?.[rewardType] || { shiny: 0, glowy: 0, starry: 0 };
        return { middleMs, rewards };
    });
}

/**
 * Determines whether a UTC date falls inside a scheduled recurring 2x Star Bonus event window.
 * @param {Record<string, any>} config2x
 * @param {number} year
 * @param {number} month - 0-indexed month (0-11).
 * @param {number} dayOfMonth
 * @param {number} daysInMonth
 * @returns {boolean}
 */
function isScheduledStarBonus2xDay(config2x, year, month, dayOfMonth, daysInMonth) {
    const duration = Number(config2x?.duration) || 0;
    const frequency = Math.max(1, Number(config2x?.frequency) || 2);
    if (duration <= 0) return false;

    let lastMonth;
    let lastYear;
    if (typeof config2x?.lastEvent === 'string' && config2x.lastEvent.includes('-')) {
        const [yr, mo] = config2x.lastEvent.split('-').map(Number);
        if (Number.isFinite(yr) && Number.isFinite(mo)) {
            lastYear = yr;
            lastMonth = mo - 1;
        }
    }
    if (!isStarBonusEventMonth(month, year, frequency, lastMonth, lastYear)) return false;

    const lastDayDate = new Date(Date.UTC(year, month, daysInMonth));
    const lastSunday = lastDayDate.getUTCDate() - lastDayDate.getUTCDay();
    const startDay = Math.max(1, lastSunday - 6);
    return dayOfMonth >= startDay && dayOfMonth < startDay + duration;
}

/**
 * Computes pure equipment ore deficit from heroes + planner + upcoming Hero's Journey rewards
 * (immune to active-tab storageGoal overrides or missing derived state on background profiles).
 * @param {Record<string, any>} prevPlayerState
 * @param {import('../../core/types.js').OreQuantity} startBalance
 * @returns {import('../../core/types.js').OreQuantity}
 */
function computePureEquipmentDeficit(prevPlayerState, startBalance) {
    const heroesState = prevPlayerState?.heroes || {};
    const planner = prevPlayerState?.planner || {};
    const customMaxLevel = planner?.customMaxLevel;
    const totalReq = { shiny: 0, glowy: 0, starry: 0 };

    for (const [heroName, hero] of Object.entries(heroesState)) {
        if (!hero || hero.enabled === false) continue;
        const heroMeta = Object.values(heroData).find(h => h.name === heroName || h.key === heroName);
        if (!heroMeta) continue;

        for (const [equipName, equip] of Object.entries(hero.equipment || {})) {
            if (!equip || equip.checked === false) continue;
            const eqMeta = findHeroEquipment(heroMeta, equipName, equip);
            if (!eqMeta) continue;

            const cap = getEquipmentMaxLevel(eqMeta.type);
            const rawMax = customMaxLevel?.[eqMeta.type] ?? customMaxLevel?.[equipName] ?? planner?.[eqMeta.type] ?? planner?.[equipName] ?? cap;
            const targetMax = Number.isFinite(Number(rawMax)) ? Math.max(1, Math.min(cap, Number(rawMax))) : cap;
            const currentLevel = Math.max(1, Math.min(cap, Number(equip.level) || 1));
            const costSchedule = eqMeta.costSchedule || equip.costSchedule || 'classic';
            const needsStarry = usesStarryOre(eqMeta.type);

            for (let lvl = currentLevel + 1; lvl <= targetMax; lvl++) {
                const cost = getEquipmentUpgradeCost(lvl, eqMeta.type, costSchedule);
                if (!cost) continue;
                totalReq.shiny += cost.shiny || 0;
                totalReq.glowy += cost.glowy || 0;
                if (needsStarry) totalReq.starry += cost.starry || 0;
            }
        }
    }

    const upcoming = calculateHeroJourneyUpcomingOres(prevPlayerState) || { shiny: 0, glowy: 0, starry: 0 };
    return {
        shiny: Math.max(0, totalReq.shiny - (startBalance.shiny || 0) - (upcoming.shiny || 0)),
        glowy: Math.max(0, totalReq.glowy - (startBalance.glowy || 0) - (upcoming.glowy || 0)),
        starry: Math.max(0, totalReq.starry - (startBalance.starry || 0) - (upcoming.starry || 0))
    };
}

/**
 * Computes accrued recurring ore income and Prospector conversion deltas over whole 24h elapsed days,
 * separating free inflows from Prospector outflows so paid overflow cannot absorb wasted free drops.
 *
 * @param {Record<string, any>} prevPlayerState
 * @param {number} prevAccruedAt
 * @param {number} wholeDays
 * @param {import('../../core/types.js').OreQuantity} startBalance
 * @param {number} nextTownHallLevel
 * @param {number} [thBoostDaysRemaining=0]
 * @returns {{ freeInflow: import('../../core/types.js').OreQuantity, prospectorDelta: import('../../core/types.js').OreQuantity }}
 */
export function computeElapsedIncomeAccrual(
    prevPlayerState,
    prevAccruedAt,
    wholeDays,
    startBalance,
    nextTownHallLevel,
    thBoostDaysRemaining = 0
) {
    const freeInflow = { shiny: 0, glowy: 0, starry: 0 };
    const prospectorDelta = { shiny: 0, glowy: 0, starry: 0 };
    if (wholeDays <= 0) return { freeInflow, prospectorDelta };

    const income = prevPlayerState?.income || {};
    const calendarDates = prevPlayerState?.planner?.calendar?.dates || {};
    const customChipData = prevPlayerState?.planner?.calendar?.customChipData || {};

    const clanWarIncome = calculateClanWarIncome(income.clanWar);
    const cwlIncome = calculateCwlIncome(income.cwl);
    const raidIncome = calculateRaidMedalTraderIncome(income.raidMedals);
    const gemIncome = calculateGemTraderIncome(income.gems);
    const eventPassIncome = calculateEventPassIncome(income.eventPass);
    const eventTraderIncome = calculateEventTraderIncome(income.eventTrader, eventPassIncome.availableMedals);
    const craftPassIncome = calculateCraftPassIncome(income.craftPass, nextTownHallLevel);
    const shopOfferIncome = calculateShopOfferIncome(income.shopOffers, prevPlayerState?.currency?.globalPricing || null);
    const scMonthly = calculateSupercellEventsIncome(
        Boolean(income.supercellEvents?.worldChampionship),
        prevPlayerState?.planner?.calendar?.customChipSettings?.supercellEvents
    );
    const starBonusMonthly = calculateStarBonusIncome(nextTownHallLevel, income.starBonus || {});

    const hasCwl = (Number(income.cwl?.hitsPerSeason) || 0) > 0;
    const hasClanWar = (Number(income.clanWar?.warsPerMonth) || 0) > 0;
    const hasWorldChamp = Boolean(income.supercellEvents?.worldChampionship);
    const hasGoldPassProspector = Boolean(income.prospector?.goldPass);

    // Pure Assisted Prospector context (works identically on background accounts & ignores storage goals)
    const prospectorEvalState = hasGoldPassProspector
        ? {
            ...prevPlayerState,
            derived: {
                requiredOres: computePureEquipmentDeficit(prevPlayerState, startBalance),
                incomeSources: {
                    starBonus: starBonusMonthly,
                    clanWar: clanWarIncome,
                    cwl: cwlIncome,
                    raidMedalTrader: raidIncome,
                    gemTrader: gemIncome,
                    eventPass: eventPassIncome,
                    eventTrader: eventTraderIncome,
                    supercellEvents: scMonthly,
                    shopOffers: shopOfferIncome
                }
            }
        }
        : prevPlayerState;

    /** @type {Map<number, Array<{ middleMs: number, rewards: import('../../core/types.js').OreQuantity }>>} */
    const scEventsCache = new Map();
    const simBal = { ...startBalance };

    const applyFreeGain = (gain) => {
        if (!gain) return;
        for (const ore of ORE_TYPES) {
            const amt = Number(gain[ore]) || 0;
            if (amt === 0) continue;
            if (amt > 0) {
                if (simBal[ore] >= STORAGE_LIMITS[ore]) continue;
                freeInflow[ore] += amt;
                simBal[ore] = Math.min(STORAGE_LIMITS[ore], simBal[ore] + amt);
            } else {
                freeInflow[ore] += amt;
                simBal[ore] = Math.max(0, simBal[ore] + amt);
            }
        }
    };

    const applyProspectorStep = (fromOre, toOre, requestedFrom) => {
        if (!fromOre || !toOre || fromOre === toOre || requestedFrom <= 0) return;
        if (simBal[toOre] >= STORAGE_LIMITS[toOre] || simBal[fromOre] <= 0) return;
        const step = getStepValue(fromOre, toOre);
        const actualFrom = Math.floor(Math.min(requestedFrom, simBal[fromOre]) / step) * step;
        const actualTo = convertOres(fromOre, toOre, actualFrom);
        if (actualFrom > 0 && actualTo > 0) {
            prospectorDelta[fromOre] -= actualFrom;
            prospectorDelta[toOre] += actualTo;
            simBal[fromOre] = Math.max(0, simBal[fromOre] - actualFrom);
            simBal[toOre] = Math.min(STORAGE_LIMITS[toOre], simBal[toOre] + actualTo);
        }
    };

    const config2x = income.starBonus?.['2x'] || {};
    const manualProspectorFrom = income.prospector?.fromOre || 'shiny';
    const manualProspectorTo = income.prospector?.toOre || 'glowy';
    const manualProspectorAmount = Number(income.prospector?.fromAmount) || 0;

    for (let d = 0; d < wholeDays; d++) {
        const winStart = prevAccruedAt + d * MS_PER_DAY;
        const winEnd = winStart + MS_PER_DAY;
        const date = new Date(winEnd);
        const year = date.getUTCFullYear();
        const month = date.getUTCMonth();
        const dayOfMonth = date.getUTCDate();
        const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
        const dayKey = String(dayOfMonth).padStart(2, '0');
        const daysInMonth = getDaysInMonth(year, month);

        const rawChips = calendarDates[monthKey]?.[dayKey] || [];
        const manualChips = rawChips.filter(id => typeof id === 'string' && !id.endsWith('-auto'));
        const manualTypes = new Set(manualChips.map(id => (id.startsWith('custom-') ? id.split('-')[1] : id.split('-')[0])));

        const effectiveTH = Math.max(nextTownHallLevel, getEffectiveTownHallForDate(date, prevPlayerState));
        const baseStarBonus = getStarBonusForTownHall(effectiveTH);

        // 1. Star Bonus (manual multiplier > 4x TH upgrade > 2x event > 1x daily, plus monthly Star Bonus Snacks)
        const hasManualMultiplier = manualChips.some(id => isStarBonusMultiplierType(id.replace(/^custom-/, '').split('-')[0]));
        const hasManualCustomStarBonus = manualChips.some(id => id.startsWith('custom-starBonus'));
        if (!hasManualMultiplier && !hasManualCustomStarBonus) {
            let mult = 1;
            if (d < thBoostDaysRemaining) {
                mult = 4;
            } else if (isScheduledStarBonus2xDay(config2x, year, month, dayOfMonth, daysInMonth)) {
                mult = 2;
            }
            const extraSnack = STAR_BONUS_SNACK_DAYS.includes(dayOfMonth) ? 1 : 0;
            const totalMult = mult + extraSnack;
            applyFreeGain({
                shiny: (baseStarBonus.shiny || 0) * totalMult,
                glowy: (baseStarBonus.glowy || 0) * totalMult,
                starry: (baseStarBonus.starry || 0) * totalMult
            });
        }

        // 2. Weekly Traders on Tuesday 08:00 UTC reset crossing
        if (crossedTuesdayTraderReset(winStart, winEnd)) {
            if (!hasManualWeeklyChip(calendarDates, date, 'raidMedalTrader')) {
                applyFreeGain(raidIncome.weekly);
            }
            if (!hasManualWeeklyChip(calendarDates, date, 'gemTrader')) {
                applyFreeGain(gemIncome.weekly);
            }
        }

        // 3. CWL (strictly days 3-9 of month)
        const isCwlDay = dayOfMonth >= CWL_START_DAY && dayOfMonth <= CWL_END_DAY;
        if (hasCwl && isCwlDay && !manualTypes.has('cwl')) {
            applyFreeGain({
                shiny: (cwlIncome.monthly?.shiny || 0) / CWL_WINDOW_DAYS,
                glowy: (cwlIncome.monthly?.glowy || 0) / CWL_WINDOW_DAYS,
                starry: (cwlIncome.monthly?.starry || 0) / CWL_WINDOW_DAYS
            });
        }

        // 4. Clan War (non-CWL days when CWL active, or every day when CWL = 0)
        if (hasClanWar && !manualTypes.has('clanWar') && (!hasCwl || !isCwlDay)) {
            const activeWarDays = hasCwl ? Math.max(1, daysInMonth - CWL_WINDOW_DAYS) : daysInMonth;
            applyFreeGain({
                shiny: (clanWarIncome.monthly?.shiny || 0) / activeWarDays,
                glowy: (clanWarIncome.monthly?.glowy || 0) / activeWarDays,
                starry: (clanWarIncome.monthly?.starry || 0) / activeWarDays
            });
        }

        // 5. Event Pass & Event Trader (prorated across active event window days 8-28)
        const eventMonthsForYear = RESOLVED_EVENT_PASS_MONTHS[year] || [];
        const isEventWindowDay = eventMonthsForYear.includes(month + 1)
            && dayOfMonth >= EVENT_WINDOW_START_DAY
            && dayOfMonth <= EVENT_WINDOW_END_DAY;
        if (isEventWindowDay) {
            if (!manualTypes.has('eventPass')) {
                applyFreeGain({
                    shiny: (eventPassIncome.perEvent?.shiny || 0) / EVENT_WINDOW_DAYS,
                    glowy: (eventPassIncome.perEvent?.glowy || 0) / EVENT_WINDOW_DAYS,
                    starry: (eventPassIncome.perEvent?.starry || 0) / EVENT_WINDOW_DAYS
                });
            }
            if (!manualTypes.has('eventTrader')) {
                applyFreeGain({
                    shiny: (eventTraderIncome.perEvent?.shiny || 0) / EVENT_WINDOW_DAYS,
                    glowy: (eventTraderIncome.perEvent?.glowy || 0) / EVENT_WINDOW_DAYS,
                    starry: (eventTraderIncome.perEvent?.starry || 0) / EVENT_WINDOW_DAYS
                });
            }
        }

        // 6. Supercell Championship Events (exact event midpoint timestamps)
        if (hasWorldChamp && !manualTypes.has('supercellEvents')) {
            if (!scEventsCache.has(year)) {
                scEventsCache.set(year, getYearSupercellEventRewards(year));
            }
            for (const entry of scEventsCache.get(year) || []) {
                if (entry.middleMs > winStart && entry.middleMs <= winEnd) {
                    applyFreeGain(entry.rewards);
                }
            }
        }

        // 7. Manual / Custom Calendar Chips explicitly placed by the user on this date
        for (const chipId of manualChips) {
            if (chipId.startsWith('custom-') && customChipData[chipId]) {
                if (chipId.startsWith('custom-prospector-')) {
                    const customDelta = customChipData[chipId];
                    const cFrom = ORE_TYPES.find(o => (Number(customDelta[o]) || 0) < 0);
                    const cTo = ORE_TYPES.find(o => (Number(customDelta[o]) || 0) > 0);
                    if (cFrom && cTo) applyProspectorStep(cFrom, cTo, Math.abs(Number(customDelta[cFrom]) || 0));
                } else {
                    applyFreeGain(customChipData[chipId]);
                }
                continue;
            }
            const cleanType = chipId.split('-')[0];
            if (isStarBonusMultiplierType(cleanType)) {
                const mult = cleanType === 'starBonus4x' ? 4 : 2;
                applyFreeGain({
                    shiny: (baseStarBonus.shiny || 0) * mult,
                    glowy: (baseStarBonus.glowy || 0) * mult,
                    starry: (baseStarBonus.starry || 0) * mult
                });
            } else if (cleanType === 'prospector') {
                const pDelta = getProspectorIncomeForDate(date, prospectorEvalState);
                const pFrom = ORE_TYPES.find(o => (pDelta[o] || 0) < 0);
                const pTo = ORE_TYPES.find(o => (pDelta[o] || 0) > 0);
                if (pFrom && pTo) {
                    applyProspectorStep(pFrom, pTo, Math.abs(pDelta[pFrom]));
                } else if (manualProspectorAmount > 0 && manualProspectorFrom !== manualProspectorTo) {
                    applyProspectorStep(manualProspectorFrom, manualProspectorTo, manualProspectorAmount);
                }
            } else if (cleanType === 'clanWar') {
                applyFreeGain(clanWarIncome.perEvent);
            } else if (cleanType === 'cwl') {
                applyFreeGain(cwlIncome.perEvent);
            } else if (cleanType === 'raidMedalTrader') {
                applyFreeGain(raidIncome.weekly);
            } else if (cleanType === 'gemTrader') {
                applyFreeGain(gemIncome.weekly);
            } else if (cleanType === 'eventPass') {
                applyFreeGain(eventPassIncome.perEvent);
            } else if (cleanType === 'eventTrader') {
                applyFreeGain(eventTraderIncome.perEvent);
            } else if (cleanType === 'craftPass') {
                applyFreeGain(craftPassIncome.perEvent);
            } else if (cleanType === 'shopOffers') {
                applyFreeGain(shopOfferIncome.monthly);
            }
        }

        // 8. Ore Prospector (Gold Pass daily conversion, balance-, step- and cap-guarded)
        if (hasGoldPassProspector && !manualTypes.has('prospector')) {
            const pDelta = getProspectorIncomeForDate(date, prospectorEvalState);
            const fromOre = ORE_TYPES.find(o => (pDelta[o] || 0) < 0);
            const toOre = ORE_TYPES.find(o => (pDelta[o] || 0) > 0);
            if (fromOre && toOre) {
                applyProspectorStep(fromOre, toOre, Math.abs(pDelta[fromOre]));
            }
        }
    }

    return {
        freeInflow: {
            shiny: Math.round(freeInflow.shiny),
            glowy: Math.round(freeInflow.glowy),
            starry: Math.round(freeInflow.starry)
        },
        prospectorDelta: {
            shiny: Math.round(prospectorDelta.shiny),
            glowy: Math.round(prospectorDelta.glowy),
            starry: Math.round(prospectorDelta.starry)
        }
    };
}
