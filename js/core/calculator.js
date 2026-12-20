import { incomeData } from '../data/incomeSourceRegistry.js';
import { currencyData } from '../data/pricingData.js';
import { DAYS_IN_MONTH_AVERAGE } from '../data/timeConstants.js';

import { MAX_TOWN_HALL } from './constants.js';
import { getDefaultPlayerState, getDefaultState } from './state.js';
import { calculateRequiredOres } from './oreCalculator.js';
import { calculateRemainingTime } from './timeCalculator.js';

import { calculateClanWarIncome } from '../domain/income/clanWarIncome.js';
import { calculateCraftPassForecastAdjustment, calculateCraftPassIncome } from '../domain/income/craftPassIncome.js';
import { calculateCwlIncome } from '../domain/income/cwlIncome.js';
import { calculateEventPassIncome } from '../domain/income/eventPassIncome.js';
import { calculateEventTraderIncome } from '../domain/income/eventTraderIncome.js';
import { calculateGemTraderIncome } from '../domain/income/gemTraderIncome.js';
import { calculateHeroJourneyUpcomingOres } from '../domain/income/heroJourneyIncome.js';
import { calculateProspectorIncome } from '../domain/income/prospectorManager.js';
import { calculateRaidMedalTraderIncome } from '../domain/income/raidMedalTraderIncome.js';
import { calculateShopOfferIncome } from '../domain/income/shopOffersIncome.js';
import { calculateStarBonusIncome } from '../domain/income/starBonusIncome.js';
import { calculateSupercellEventsIncome } from '../domain/income/supercellEventsIncome.js';
import {
    getStorageCapacityMetrics,
    isTrackedEquipmentMaxed,
    resolveActiveStorageGoal
} from '../domain/equipment/storageGoalDomain.js';

/**
 * Recalculates all derived state slices (required ores, income sources, total income, ETAs, real money costs).
 * @param {import('./types.js').AppState} state - Global application state.
 */
export function recalculateAll(state) {
    if (!state) return;
    let defaultState = null;
    let defaultPlayer = null;
    const ensureDefaultState = () => (defaultState || (defaultState = getDefaultState()));
    const ensureDefaultPlayer = () => (defaultPlayer || (defaultPlayer = getDefaultPlayerState()));
    if (!state.derived) state.derived = ensureDefaultState().derived;
    if (!state.heroes) state.heroes = ensureDefaultPlayer().heroes;
    if (!state.storedOres) state.storedOres = ensureDefaultPlayer().storedOres;
    if (!state.income) state.income = ensureDefaultPlayer().income;
    if (!state.planner) state.planner = ensureDefaultPlayer().planner;
    if (!state.uiSettings) state.uiSettings = ensureDefaultState().uiSettings;

    const eventPassIncome = calculateEventPassIncome(state.income?.eventPass);
    const eventTraderIncome = calculateEventTraderIncome(state.income?.eventTrader, eventPassIncome?.availableMedals);
    const craftPassIncome = calculateCraftPassIncome(
        state.income?.craftPass,
        Number(state.playerProfile?.townHallLevel) || MAX_TOWN_HALL
    );
    const craftPassForecastAdjustment = calculateCraftPassForecastAdjustment({
        craftPassIncome,
        eventPassIncome,
        eventTraderIncome
    });

    const heroJourneyUpcomingOres = calculateHeroJourneyUpcomingOres(state);
    state.derived.heroJourneyUpcomingOres = heroJourneyUpcomingOres;
    state.derived.craftPassForecastAdjustment = craftPassForecastAdjustment;
    state.derived.requiredOres = calculateRequiredOres(
        state.heroes,
        state.storedOres,
        state.planner,
        heroJourneyUpcomingOres,
        craftPassForecastAdjustment
    );

    const isEquipmentMaxed = isTrackedEquipmentMaxed(state.heroes, state.planner);
    state.derived.isEquipmentMaxed = isEquipmentMaxed;
    state.derived.storageMetrics = getStorageCapacityMetrics(state.storedOres);

    const activeGoal = resolveActiveStorageGoal({
        isEquipmentMaxed,
        storageGoal: state.planner?.storageGoal,
        storedOres: state.storedOres,
        heroJourneyUpcomingOres,
        heroesState: state.heroes
    });
    state.derived.activeGoal = activeGoal;

    if (isEquipmentMaxed && activeGoal.isGoalActive) {
        state.derived.requiredOres = activeGoal.storageFillRemainingOres || activeGoal.remainingOres;
    }

    const supercellEventsState = state.income?.supercellEvents || { worldChampionship: false };
    const activeTag = state.savedPlayerTags?.[0] || 'DEFAULT0';
    const globalPricing = state.allPlayersData?.[activeTag]?.currency?.globalPricing || null;

    // Compute all non-prospector sources first so they are available
    // for the assisted-conversion context when calculating prospector income.
    const baseIncomeSources = {
        starBonus: calculateStarBonusIncome(
            Number(state.playerProfile?.townHallLevel) || MAX_TOWN_HALL,
            state.income?.starBonus || {}
        ),
        supercellEvents: calculateSupercellEventsIncome(
            supercellEventsState.worldChampionship,
            state.planner?.calendar?.customChipSettings?.supercellEvents
        ),
        clanWar: calculateClanWarIncome(state.income?.clanWar),
        cwl: calculateCwlIncome(state.income?.cwl),
        raidMedalTrader: calculateRaidMedalTraderIncome(state.income?.raidMedals),
        gemTrader: calculateGemTraderIncome(state.income?.gems),
        eventPass: eventPassIncome,
        eventTrader: eventTraderIncome,
        craftPass: craftPassIncome,
        shopOffers: calculateShopOfferIncome(state.income?.shopOffers, globalPricing),
    };

    // Compute prospector income, optionally driven by the assisted-conversion schedule
    let prospectorIncome;
    if (!state.income?.prospector?.assistedConversion) {
        prospectorIncome = calculateProspectorIncome(state.income?.prospector);
    } else {
        const baseMonthly = { shiny: 0, glowy: 0, starry: 0 };
        for (const [key, src] of Object.entries(baseIncomeSources)) {
            const srcResult = /** @type {import('./types.js').IncomeResult} */ (src);
            if (incomeData[key]?.recurrence === 'oneTime' || srcResult?.recurrence === 'oneTime') continue;
            baseMonthly.shiny += src?.monthly?.shiny || 0;
            baseMonthly.glowy += src?.monthly?.glowy || 0;
            baseMonthly.starry += src?.monthly?.starry || 0;
        }
        const baseIncome = {
            shiny: baseMonthly.shiny / DAYS_IN_MONTH_AVERAGE,
            glowy: baseMonthly.glowy / DAYS_IN_MONTH_AVERAGE,
            starry: baseMonthly.starry / DAYS_IN_MONTH_AVERAGE,
        };
        const missing = state.derived.requiredOres;
        prospectorIncome = calculateProspectorIncome(state.income.prospector, { missing, baseIncome });
    }

    const incomeSources = { ...baseIncomeSources, prospector: prospectorIncome };
    state.derived.incomeSources = incomeSources;

    let totalIncomeForTimeframe = { shiny: 0, glowy: 0, starry: 0 };
    let totalMonthlyIncome = { shiny: 0, glowy: 0, starry: 0 };

    for (const currencyCode of Object.keys(currencyData)) {
        totalIncomeForTimeframe[currencyCode] = 0;
        totalMonthlyIncome[currencyCode] = 0;
    }

    const timeframe = state.uiSettings.summaryTimeframe || 'monthly';
    for (const source in incomeSources) {
        if (incomeData[source]?.recurrence === 'oneTime' || incomeSources[source]?.recurrence === 'oneTime') continue;
        const timeframeIncome = incomeSources[source]?.[timeframe];
        const monthlyIncome = incomeSources[source]?.['monthly'];
        if (timeframeIncome) {
            totalIncomeForTimeframe.shiny += timeframeIncome.shiny || 0;
            totalIncomeForTimeframe.glowy += timeframeIncome.glowy || 0;
            totalIncomeForTimeframe.starry += timeframeIncome.starry || 0;
            for (const currencyCode of Object.keys(currencyData)) {
                totalIncomeForTimeframe[currencyCode] += timeframeIncome[currencyCode] || 0;
            }
        }
        if (monthlyIncome) {
            totalMonthlyIncome.shiny += monthlyIncome.shiny || 0;
            totalMonthlyIncome.glowy += monthlyIncome.glowy || 0;
            totalMonthlyIncome.starry += monthlyIncome.starry || 0;
            for (const currencyCode of Object.keys(currencyData)) {
                totalMonthlyIncome[currencyCode] += monthlyIncome[currencyCode] || 0;
            }
        }
    }
    state.derived.totalIncome = totalIncomeForTimeframe;
    state.derived.totalMonthlyIncome = totalMonthlyIncome;

    state.derived.remainingTime = calculateRemainingTime(state.derived.requiredOres, totalMonthlyIncome);

    const shopOfferMonthly = incomeSources.shopOffers?.monthly || {};
    const eventPassMonthly = incomeSources.eventPass?.monthly || {};
    const prospectorMonthly = incomeSources.prospector?.monthly || {};

    const totalMoneyCost = {};
    for (const currencyCode of Object.keys(currencyData)) {
        totalMoneyCost[currencyCode] = (shopOfferMonthly[currencyCode] || 0) + (eventPassMonthly[currencyCode] || 0) + (prospectorMonthly[currencyCode] || 0);
    }
    state.derived.totalMoneyCost = totalMoneyCost;
}
