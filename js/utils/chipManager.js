import { getSourceById, incomeData } from '../data/incomeSourceRegistry.js';
import { getStarBonusForTownHall } from '../data/incomeSources/starBonus.js';
import { supercellEventsData } from '../data/incomeSources/supercellEvents.js';
import { oreMaxValues } from '../data/oreConversionData.js';

import { state } from '../core/state.js';
import { handleStateUpdate } from '../core/stateManager.js';

import { convertOres, getProspectorConversions, getProspectorIncomeForDate } from '../domain/income/prospectorManager.js';
import { getEffectiveTownHallForDate } from '../domain/income/starBonusIncome.js';
import { getSupercellEventsForYear } from '../domain/income/supercellEventsSchedule.js';

/**
 * Computes the cumulative accumulated ore amounts from tomorrow up to a specified target date.
 * @param {Date} targetDate - Target destination Date object in UTC.
 * @param {{shiny?: number|string, glowy?: number|string, starry?: number|string}|any} initialOres - Starting base stored ore quantities.
 * @returns {{shiny: number, glowy: number, starry: number}} Calculated cumulative ore amounts.
 */
export function calculateCumulativeOres(targetDate, initialOres) {
    let cumulativeOres = {
        shiny: parseFloat(initialOres?.shiny) || 0,
        glowy: parseFloat(initialOres?.glowy) || 0,
        starry: parseFloat(initialOres?.starry) || 0
    };
    const today = new Date();
    const todayUTC = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));

    let currentDate = new Date(todayUTC);
    currentDate.setUTCDate(currentDate.getUTCDate() + 1); // Start calculations from the next day
    /** @type {Map<number, Array<{ middleMs: number, rewards: { shiny: number, glowy: number, starry: number } }>>} */
    const supercellEventsByYear = new Map();
    const getYearSupercellEventEntries = (year) => {
        if (supercellEventsByYear.has(year)) {
            return supercellEventsByYear.get(year);
        }
        let rewardsYear = year;
        if (!supercellEventsData.rewards[rewardsYear]) rewardsYear = year - 1;
        if (!supercellEventsData.rewards[rewardsYear]) {
            const availableYears = Object.keys(supercellEventsData.rewards).map(Number).sort((a, b) => b - a);
            rewardsYear = availableYears[0] || 2025;
        }
        const entries = getSupercellEventsForYear(year, supercellEventsData).map((event) => {
            const startDate = new Date(event.start);
            const endDate = new Date(event.end);
            const startUTC = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate()));
            const endUTC = new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate()));
            const diffDays = Math.round((endUTC.getTime() - startUTC.getTime()) / (1000 * 60 * 60 * 24));
            const middleDateUTC = new Date(startUTC);
            middleDateUTC.setUTCDate(startUTC.getUTCDate() + Math.floor(diffDays / 2));

            let rewardType = 'otherEvents';
            if (event.name === 'Monthly Finals') rewardType = 'monthlyQualifiers';
            else if (event.name === 'Last Chance Qualifier') rewardType = 'lastChanceQualifiers';
            else if (event.name === 'World Finals') rewardType = 'worldChampionships';

            const rewards = (supercellEventsData.rewards[rewardsYear] && supercellEventsData.rewards[rewardsYear][rewardType]) || { shiny: 0, glowy: 0, starry: 0 };
            return { middleMs: middleDateUTC.getTime(), rewards };
        });
        supercellEventsByYear.set(year, entries);
        return entries;
    };

    while (currentDate.getTime() <= targetDate.getTime()) {
        const monthYearKey = `${currentDate.getUTCFullYear()}-${String(currentDate.getUTCMonth() + 1).padStart(2, '0')}`;
        const dayKey = String(currentDate.getUTCDate()).padStart(2, '0');

        const chipsForThisDay = state.planner.calendar.dates[monthYearKey]?.[dayKey] || [];
        const hasMultiplierChip = chipsForThisDay.some(id => {
            const cleanId = id.replace(/^custom-/, '');
            return cleanId.startsWith('starBonus') && !cleanId.startsWith('starBonus-') && cleanId.includes('x');
        });
        const hasCustomStarBonus = chipsForThisDay.some(id => id.startsWith('custom-starBonus'));

        const effectiveTH = getEffectiveTownHallForDate(currentDate, state);
        const starBonusIncome = getStarBonusForTownHall(effectiveTH);

        if (!hasMultiplierChip && !hasCustomStarBonus) {
            cumulativeOres.shiny += Math.round(starBonusIncome.shiny || 0);
            cumulativeOres.glowy += Math.round(starBonusIncome.glowy || 0);
            cumulativeOres.starry += Math.round(starBonusIncome.starry || 0);
        }

        const hasCustomProspector = chipsForThisDay.some(id => id.startsWith('custom-prospector'));
        if (state.income.prospector && state.income.prospector.goldPass && !hasCustomProspector) {
            const prospectorIncome = getProspectorIncomeForDate(currentDate, state);
            cumulativeOres.shiny += Math.round(prospectorIncome.shiny || 0);
            cumulativeOres.glowy += Math.round(prospectorIncome.glowy || 0);
            cumulativeOres.starry += Math.round(prospectorIncome.starry || 0);
        }

        const hasCustomSupercellEvent = chipsForThisDay.some(id => id.startsWith('custom-supercellEvents'));
        if (state.income.supercellEvents && state.income.supercellEvents.worldChampionship && !hasCustomSupercellEvent) {
            const eventEntries = getYearSupercellEventEntries(currentDate.getUTCFullYear());
            const currentMs = currentDate.getTime();
            for (const entry of eventEntries) {
                if (currentMs === entry.middleMs) {
                    cumulativeOres.shiny += Math.round(entry.rewards.shiny || 0);
                    cumulativeOres.glowy += Math.round(entry.rewards.glowy || 0);
                    cumulativeOres.starry += Math.round(entry.rewards.starry || 0);
                }
            }
        }

        chipsForThisDay.forEach(chipId => {
            const parts = chipId.split('-');
            const cleanType = chipId.startsWith('custom-') ? parts[1] || '' : parts[0];

            // Check for custom chip data override
            if (chipId.startsWith('custom-') && state.planner.calendar.customChipData?.[chipId]) {
                const customData = state.planner.calendar.customChipData[chipId];
                cumulativeOres.shiny += Math.round(customData.shiny || 0);
                cumulativeOres.glowy += Math.round(customData.glowy || 0);
                cumulativeOres.starry += Math.round(customData.starry || 0);
                return;
            }

            if (cleanType === 'starBonus' || cleanType === 'prospector' || cleanType === 'supercellEvents') {
                return;
            }
            if (cleanType.startsWith('starBonus') && cleanType.includes('x')) {
                const mult = parseInt(cleanType.replace('starBonus', '').replace('x', ''), 10) || 1;
                cumulativeOres.shiny += Math.round(starBonusIncome.shiny * mult);
                cumulativeOres.glowy += Math.round(starBonusIncome.glowy * mult);
                cumulativeOres.starry += Math.round(starBonusIncome.starry * mult);
                return;
            }
            const incomeSource = getSourceById(cleanType);

            if (incomeSource) {
                const income = incomeSource.getIncome(state);
                cumulativeOres.shiny += Math.round(income.shiny || 0);
                cumulativeOres.glowy += Math.round(income.glowy || 0);
                cumulativeOres.starry += Math.round(income.starry || 0);
            }
        });

        currentDate.setUTCDate(currentDate.getUTCDate() + 1);
    }

    return cumulativeOres;
}

/**
 * Validates and auto-generates recurring custom chips for the current month if not previously processed.
 */
export function checkAndGenerateRecurringChips() {
    const now = new Date();
    const currentMonth = now.getUTCMonth();
    const currentYear = now.getUTCFullYear();
    const currentMonthYear = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;

    if (!state.planner?.calendar || state.planner.calendar.lastRecurringProcessed === currentMonthYear) return;

    const settings = state.planner.calendar.customChipSettings;
    if (!settings) {
        handleStateUpdate(() => {
            state.planner.calendar.lastRecurringProcessed = currentMonthYear;
        }, true);
        return;
    }

    /** @type {any[]} */
    const generatedChips = [];
    const generate = (type, data, count = 1) => {
        for (let i = 0; i < count; i++) {
            const shortId = Math.random().toString(36).substring(2, 7);
            const newId = `custom-${type}-${shortId}-${i}`;
            generatedChips.push({ ...data, id: newId, isCustom: true, isRecurring: true, instance: i + 1 });
        }
    };

    // Star Bonus
    if (settings?.starBonus?.monthly && settings.starBonus.count > 0) {
        const rawMultiplier = settings.starBonus.multiplier || '2x';
        const sbType = 'starBonus' + rawMultiplier; // e.g. "starBonus3x"
        const baseIncome = getSourceById('starBonus')?.getBaseIncome(state) || { shiny: 0, glowy: 0, starry: 0 };
        const multValue = parseInt(String(rawMultiplier).replace('x', ''), 10) || 1;
        generate(sbType, {
            type: sbType,
            multiplier: rawMultiplier,
            shiny: baseIncome.shiny * multValue,
            glowy: baseIncome.glowy * multValue,
            starry: baseIncome.starry * multValue
        }, settings.starBonus.count);
    }

    // Shop Offers
    if (settings.shopOffers?.monthly) {
        generate('shopOffers', { type: 'shopOffers', shiny: settings.shopOffers.shiny, glowy: settings.shopOffers.glowy, starry: settings.shopOffers.starry }, 1);
    }

    // Gem Trader (Weekly -> ~4 per month)
    if (settings.gemTrader?.weekly) {
        generate('gemTrader', { type: 'gemTrader', shiny: settings.gemTrader.shiny, glowy: settings.gemTrader.glowy, starry: settings.gemTrader.starry }, 4);
    }

    // Raid Medal Trader (Weekly -> ~4 per month)
    if (settings.raidMedalTrader?.weekly) {
        generate('raidMedalTrader', { type: 'raidMedalTrader', shiny: settings.raidMedalTrader.shiny, glowy: settings.raidMedalTrader.glowy, starry: settings.raidMedalTrader.starry }, 4);
    }

    // Bimonthly Seasonal Passes & Traders
    for (const seasonalType of ['eventPass', 'eventTrader', 'craftPass', 'craftPassTrader']) {
        const seasonalSettings = settings[seasonalType];
        if (seasonalSettings?.monthly) {
            const seasonalSource = incomeData[seasonalType];
            const availableMonths = seasonalSource?.schedule?.availableMonths?.[currentYear] || [];
            if (availableMonths.includes(currentMonth + 1)) {
                generate(seasonalType, {
                    type: seasonalType,
                    shiny: seasonalSettings.shiny,
                    glowy: seasonalSettings.glowy,
                    starry: seasonalSettings.starry
                }, 1);
            }
        }
    }

    // Clan War
    if (settings.clanWar?.monthly && settings.clanWar.count > 0) {
        const factor = settings.clanWar.result === 'win' ? 1.0 : (settings.clanWar.result === 'loss' ? 0.5 : 0.75);
        generate('clanWar', {
            type: 'clanWar',
            result: settings.clanWar.result,
            shiny: Math.round(2 * (settings.clanWar.shiny || 0) * factor),
            glowy: Math.round(2 * (settings.clanWar.glowy || 0) * factor),
            starry: Math.round(2 * (settings.clanWar.starry || 0) * factor)
        }, settings.clanWar.count);
    }

    // CWL
    if (settings.cwl?.monthly && settings.cwl.count > 0) {
        const factor = settings.cwl.result === 'win' ? 1.0 : (settings.cwl.result === 'loss' ? 0.5 : 0.75);
        generate('cwl', {
            type: 'cwl',
            result: settings.cwl.result,
            shiny: Math.round(1 * (settings.cwl.shiny || 0) * factor),
            glowy: Math.round(1 * (settings.cwl.glowy || 0) * factor),
            starry: Math.round(1 * (settings.cwl.starry || 0) * factor)
        }, settings.cwl.count);
    }

    // Prospector
    if (settings.prospector?.monthly) {
        if (state.income.prospector?.assistedConversion) {
            const conversions = getProspectorConversions(state);
            let countIndex = 0;
            conversions.forEach(conv => {
                const days = conv.days || 30;
                const fromRate = conv.amount || oreMaxValues[conv.from];
                const toRate = convertOres(conv.from, conv.to, fromRate);

                const chipData = { type: 'prospector', shiny: 0, glowy: 0, starry: 0 };
                chipData[conv.from] = -fromRate;
                chipData[conv.to] = toRate;

                for (let i = 0; i < days; i++) {
                    const shortId = Math.random().toString(36).substring(2, 7);
                    const newId = `custom-prospector-${shortId}-${countIndex}`;
                    generatedChips.push({ ...chipData, id: newId, isCustom: true, isRecurring: true, instance: countIndex + 1 });
                    countIndex++;
                }
            });
        } else if (settings.prospector.count > 0) {
            generate('prospector', {
                type: 'prospector',
                shiny: settings.prospector.shiny,
                glowy: settings.prospector.glowy,
                starry: settings.prospector.starry
            }, settings.prospector.count);
        }
    }

    if (generatedChips.length === 0) {
        handleStateUpdate(() => {
            state.planner.calendar.lastRecurringProcessed = currentMonthYear;
        }, true);
        return;
    }

    handleStateUpdate(() => {
        const customChips = state.planner.calendar.customChips || [];
        customChips.push(...generatedChips);
        state.planner.calendar.customChips = customChips;
        state.planner.calendar.lastRecurringProcessed = currentMonthYear;
    }, true);
}

/**
 * Clears calendar income chips for the specified month, returning any placed
 * custom chips back to the unplaced customChips container.
 * @param {string} monthYearKey - The month key in YYYY-MM format.
 */
export function clearMonthCalendarChips(monthYearKey) {
    if (!state.planner?.calendar?.dates?.[monthYearKey]) return;

    if (!state.planner.calendar.customChips) {
        state.planner.calendar.customChips = [];
    }

    const monthDays = state.planner.calendar.dates[monthYearKey];
    for (const dayKey in monthDays) {
        const chipIds = monthDays[dayKey] || [];
        for (const chipId of chipIds) {
            const isCustom = chipId.startsWith('custom-') || chipId.startsWith('extras') || Boolean(state.planner.calendar.customChipData?.[chipId]);
            if (isCustom) {
                const originalId = chipId.split('-cal')[0];
                const customData = state.planner.calendar.customChipData?.[chipId] || state.planner.calendar.customChipData?.[originalId] || {};

                let chipType = customData.type;
                if (!chipType) {
                    if (originalId.startsWith('custom-')) {
                        const parts = originalId.split('-');
                        chipType = parts[1];
                    } else if (originalId.startsWith('extras')) {
                        chipType = 'extras';
                    } else {
                        chipType = 'custom';
                    }
                }

                let instance = customData.instance;
                if (instance === undefined) {
                    const parts = originalId.split('-');
                    const lastPart = parts.at(-1);
                    if (/^\d+$/.test(lastPart)) {
                        instance = parseInt(lastPart, 10) + 1;
                    } else {
                        instance = 1;
                    }
                }

                /** @type {any} */
                const customChipObj = {
                    id: originalId,
                    type: chipType,
                    isCustom: true,
                    customType: customData.customType || '',
                    instance: instance,
                    shiny: customData.shiny || 0,
                    glowy: customData.glowy || 0,
                    starry: customData.starry || 0,
                    multiplier: customData.multiplier,
                    result: customData.result
                };
                if (customData.isRecurring !== undefined) {
                    customChipObj.isRecurring = customData.isRecurring;
                }

                const alreadyExists = state.planner.calendar.customChips.some(c => c.id === originalId);
                if (!alreadyExists) {
                    state.planner.calendar.customChips.push(customChipObj);
                }

                if (state.planner.calendar.customChipData) {
                    delete state.planner.calendar.customChipData[chipId];
                    delete state.planner.calendar.customChipData[originalId];
                }
            }
        }
    }

    delete state.planner.calendar.dates[monthYearKey];
}

/**
 * Re-indexes numeric IDs of calendar chips of a specified type across all calendar dates to maintain contiguous sequences.
 *
 * @param {string} chipType - Income chip category identifier (e.g. 'starBonus', 'cwl').
 * @returns {boolean} True if any chip IDs were modified and reindexed.
 */
export function reindexCalendarChips(chipType) {

    let changed = false;

    for (const monthYearKey in state.planner.calendar.dates) {
        const chipsToReindexThisMonth = [];
        const daysInMonth = state.planner.calendar.dates[monthYearKey];

        for (const dayStr in daysInMonth) {
            const chipIds = daysInMonth[dayStr];
            const chipsOnThisDay = chipIds.filter(id => id.startsWith(`${chipType}-`));

            chipsOnThisDay.forEach(chipId => {
                const parts = chipId.split('-');
                const type = parts[0];
                const instance = parseInt(parts[1], 10);
                const [mYearStr, mMonthStr] = monthYearKey.split('-');
                const year = parseInt(mYearStr, 10);
                const month = parseInt(mMonthStr, 10) - 1;
                const date = new Date(Date.UTC(year, month, parseInt(dayStr, 10)));

                const incomeSource = getSourceById(type);
                if (incomeSource && (incomeSource.schedule?.type === 'weekly' || type === 'raidMedalTrader' || type === 'gemTrader')) {
                    return;
                }

                chipsToReindexThisMonth.push({
                    originalId: chipId,
                    type: type,
                    instance: instance,
                    date: date,
                    monthYearKey: monthYearKey,
                    dayKey: dayStr,
                });
            });
        }

        chipsToReindexThisMonth.sort((a, b) => a.date.getTime() - b.date.getTime());

        chipsToReindexThisMonth.forEach((chip, index) => {
            const newInstance = index + 1;
            const wasAuto = chip.originalId.endsWith('-auto');

            if (chip.instance !== newInstance) {
                changed = true;

                const oldChipIds = state.planner.calendar.dates[chip.monthYearKey][chip.dayKey];
                const oldIndex = oldChipIds.indexOf(chip.originalId);
                if (oldIndex > -1) {
                    oldChipIds.splice(oldIndex, 1);
                }

                const newInstanceStr = String(newInstance).padStart(2, '0');
                const newYearStr = chip.monthYearKey.split('-')[0];
                const newMonthStr = String(parseInt(chip.monthYearKey.split('-')[1], 10)).padStart(2, '0');
                let newChipId = `${chip.type}-${newInstanceStr}-${newYearStr}-${newMonthStr}-cal`;
                if (wasAuto) {
                    newChipId += '-auto';
                }

                if (!state.planner.calendar.dates[chip.monthYearKey][chip.dayKey]) {
                    state.planner.calendar.dates[chip.monthYearKey][chip.dayKey] = [];
                }
                state.planner.calendar.dates[chip.monthYearKey][chip.dayKey].push(newChipId);
            }
        });
    }

    return changed;
}
