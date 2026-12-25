/**
 * Planner Calendar Storage Capacity Forecasting & Overflow Prediction Engine.
 * Tier 2: Pure Domain Calculations (Zero DOM dependencies, zero side effects).
 */

import { ORE_TYPES, STORAGE_LIMITS } from '../../core/constants.js';
import { getISOWeekNumber } from '../../utils/dateUtils.js';
import { calculateDailyCalendarIncome } from '../income/calendarDayIncome.js';

/**
 * Simulates day-by-day storage accrual and computes Storage Full milestones, overflow events, and daily balances.
 *
 * @param {import('../../core/types.js').AppState | any} appState - Global application state.
 * @param {Date} startDate - Simulation starting date in UTC (e.g. today).
 * @param {Date} endDate - Simulation ending date in UTC.
 * @param {{ milestones?: Record<string, any[]> } | null} [equipmentSchedule=null] - Planned upgrade milestones.
 * @returns {{
 *   firstFullDates: {
 *     shiny: { dateStr: string, monthKey: string, weekKey: string, daysFromToday: number, alreadyFull: boolean, overflowAmount: number } | null,
 *     glowy: { dateStr: string, monthKey: string, weekKey: string, daysFromToday: number, alreadyFull: boolean, overflowAmount: number } | null,
 *     starry: { dateStr: string, monthKey: string, weekKey: string, daysFromToday: number, alreadyFull: boolean, overflowAmount: number } | null
 *   },
 *   milestonesByDate: Record<string, Array<{ ore: 'shiny' | 'glowy' | 'starry', cap: number, balance: number, daysFromToday: number }>>,
 *   overflowByDate: Record<string, Record<string, { dailyExcess: number, totalBalance: number, overflowAmount: number }>>,
 *   dailyBalancesByDate: Record<string, import('../../core/types.js').OreQuantity>
 * }}
 */
export function calculateStorageForecast(appState, startDate, endDate, equipmentSchedule = null) {
    const ores = ORE_TYPES;
    const stored = appState?.storedOres || {};

    const balance = {
        shiny: Math.max(0, Number(stored.shiny) || 0),
        glowy: Math.max(0, Number(stored.glowy) || 0),
        starry: Math.max(0, Number(stored.starry) || 0)
    };

    const firstFullDates = { shiny: null, glowy: null, starry: null };
    const milestonesByDate = {};
    const overflowByDate = {};
    const dailyBalancesByDate = {};

    const startUTC = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate()));
    const endUTC = new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate()));

    const MAX_FORECAST_DAYS = 2000;
    let currentDate = new Date(startUTC);
    let daysSimulated = 0;

    while (currentDate.getTime() <= endUTC.getTime() && daysSimulated < MAX_FORECAST_DAYS) {
        daysSimulated++;
        const year = currentDate.getUTCFullYear();
        const month = String(currentDate.getUTCMonth() + 1).padStart(2, '0');
        const day = String(currentDate.getUTCDate()).padStart(2, '0');
        const dateStr = `${year}-${month}-${day}`;
        const monthKey = `${year}-${month}`;
        const [weekYear, weekNo] = getISOWeekNumber(currentDate);
        const weekKey = `${weekYear}-${String(weekNo).padStart(2, '0')}`;
        const daysFromToday = Math.round((currentDate.getTime() - startUTC.getTime()) / (1000 * 60 * 60 * 24));

        // 1. Add net daily income first (matches completion-date spending semantics)
        const dayIncome = calculateDailyCalendarIncome(currentDate, appState);

        // 2. Sum scheduled equipment upgrades finishing on this date
        const scheduledSpent = { shiny: 0, glowy: 0, starry: 0 };
        const scheduledUpgrades = equipmentSchedule?.milestones?.[dateStr];
        if (Array.isArray(scheduledUpgrades)) {
            for (const upgrade of scheduledUpgrades) {
                if (upgrade?.requiredOres) {
                    scheduledSpent.shiny += upgrade.requiredOres.shiny || 0;
                    scheduledSpent.glowy += upgrade.requiredOres.glowy || 0;
                    scheduledSpent.starry += upgrade.requiredOres.starry || 0;
                }
            }
        }

        for (const ore of ores) {
            const currentBal = balance[ore];
            const earned = dayIncome[ore] || 0;
            const spent = scheduledSpent[ore] || 0;
            const newBal = Math.max(0, currentBal + earned - spent);
            const cap = STORAGE_LIMITS[ore];

            // Day 0 already-full check only when balance started full and remains full after Day 0 activity
            if (daysFromToday === 0 && currentBal >= cap && newBal >= cap) {
                firstFullDates[ore] = {
                    dateStr,
                    monthKey,
                    weekKey,
                    daysFromToday: 0,
                    alreadyFull: true,
                    overflowAmount: Math.max(0, newBal - cap)
                };
            } else if (currentBal < cap && newBal >= cap) {
                // Transition check: crossed from < cap to >= cap
                if (!firstFullDates[ore]) {
                    firstFullDates[ore] = {
                        dateStr,
                        monthKey,
                        weekKey,
                        daysFromToday,
                        alreadyFull: false,
                        overflowAmount: Math.max(0, newBal - cap)
                    };
                }

                if (!milestonesByDate[dateStr]) milestonesByDate[dateStr] = [];
                milestonesByDate[dateStr].push({
                    ore,
                    cap,
                    balance: newBal,
                    daysFromToday
                });
            }

            // Overflow check: balance ends above cap with net positive excess above previous day / cap
            const netAboveCapGain = newBal - Math.max(cap, currentBal);
            if (newBal > cap && netAboveCapGain > 0) {
                if (!overflowByDate[dateStr]) overflowByDate[dateStr] = {};
                overflowByDate[dateStr][ore] = {
                    dailyExcess: netAboveCapGain,
                    totalBalance: newBal,
                    overflowAmount: newBal - cap
                };
            }

            balance[ore] = newBal;
        }

        dailyBalancesByDate[dateStr] = {
            shiny: balance.shiny,
            glowy: balance.glowy,
            starry: balance.starry
        };

        currentDate.setUTCDate(currentDate.getUTCDate() + 1);
    }

    return {
        firstFullDates,
        milestonesByDate,
        overflowByDate,
        dailyBalancesByDate
    };
}
