import { MAX_TOWN_HALL, ZERO_ORES } from '../core/constants.js';
import { craftPassScheduleData } from './incomeSources/craftPass.js';
import { eventPassBaseScheduleData } from './incomeSources/eventPass.js';
import { supercellEventsData } from './incomeSources/supercellEvents.js';
import { currencyData } from './pricingData.js';
import { translate } from '../i18n/translator.js';

import { resolveEventPassAvailableMonths } from '../domain/income/eventPassSchedule.js';
import { getProspectorIncomeForDate } from '../domain/income/prospectorManager.js';
import { getSupercellEventsForYear } from '../domain/income/supercellEventsSchedule.js';
import { getTownHallIconUrl } from '../domain/townHall/townHallSchedule.js';
import { getStarBonus2xWindow, isStarBonusEventMonth } from '../utils/dateUtils.js';
import { toMajorUnits } from '../utils/incomeUtils.js';
import { formatCurrency, formatNumber } from '../utils/numberFormatter.js';

const resolvedEventPassAvailableMonths = resolveEventPassAvailableMonths(
    eventPassBaseScheduleData.availableMonths,
    craftPassScheduleData.availableMonths
);

export const CANONICAL_CHIP_PRIORITY_ORDER = Object.freeze([
    'starBonus2x',
    'starBonus3x',
    'starBonus4x',
    'starBonus5x',
    'starBonus6x',
    'starBonus7x',
    'starBonus',
    'prospector',
    'cwl',
    'clanWar',
    'raidMedalTrader',
    'gemTrader',
    'eventPass',
    'eventTrader',
    'craftPass',
    'shopOffers',
    'supercellEvents',
    'custom',
    'extras'
]);

const SUPERCELL_EVENT_REWARD_MAP = Object.freeze({
    'Monthly Finals': 'monthlyQualifiers',
    'Last Chance Qualifier': 'lastChanceQualifiers',
    'World Finals': 'worldChampionships'
});

/**
 * Pure accessor for derived income sources without importing higher-tier core state selectors.
 * @param {import('../core/types.js').AppState} state
 * @param {string} sourceId
 * @param {string} [timeframe='monthly']
 * @returns {import('../core/types.js').OreQuantity}
 */
const getDerivedSourceIncome = (state, sourceId, timeframe = 'monthly') => (
    state?.derived?.incomeSources?.[sourceId]?.[timeframe] || ZERO_ORES
);

/**
 * Multiplies an ore quantity by a constant factor.
 * @param {import('../core/types.js').OreQuantity} ores
 * @param {number} factor
 * @returns {import('../core/types.js').OreQuantity}
 */
const multiplyOres = (ores, factor) => ({
    shiny: (ores.shiny || 0) * factor,
    glowy: (ores.glowy || 0) * factor,
    starry: (ores.starry || 0) * factor
});

/**
 * Formats the localized purchase-cycle cost for a pass income source in the active currency.
 * Per-event and bimonthly passes report their full event price while recurring monthly passes report their monthly price.
 * @param {import('../core/types.js').AppState} state
 * @param {string} sourceId
 * @returns {string}
 */
function getCostString(state, sourceId) {
    const code = state.uiSettings?.currency?.code || 'USD';
    const upperCode = code.toUpperCase();
    const scheduleType = incomeData[sourceId]?.schedule?.type;
    const isPerEvent = scheduleType === 'bimonthly' || scheduleType === 'oneTime';
    const rates = isPerEvent
        ? (state.derived?.incomeSources?.[sourceId]?.perEvent ?? state.derived?.incomeSources?.[sourceId]?.bimonthly)
        : state.derived?.incomeSources?.[sourceId]?.monthly;
    const cost = rates?.[upperCode] ?? rates?.USD ?? 0;
    return (currencyData[upperCode]?.symbol || '') + formatCurrency(toMajorUnits(cost, upperCode), upperCode);
}

/**
 * Formats resource string for attack-based war events.
 * @param {number} count
 * @param {number | undefined} winRate
 * @param {string} i18nKey
 * @returns {string}
 */
const formatWarResource = (count, winRate, i18nKey) => (
    count > 0
        ? translate(i18nKey, { count, winRate: winRate ?? 50 })
        : translate(i18nKey.replace('.resource', '.none'))
);

export const incomeData = Object.freeze({
    starBonus: {
        id: 'starBonus',
        nameI18nKey: 'views.income.starBonus.title',
        showInHomeTable: true,
        autoGenerateInCalendar: true,
        allowManualCreation: true,
        name: 'Star Bonus',
        type: 'starBonus',
        className: 'star-bonus',
        schedule: {
            type: 'daily',
            dateStart: 1,
            availableTillEndOfMonth: true,
        },
        cardConfig: {
            containerId: 'orecalc-income-star-bonus-card',
            idPrefix: 'star-bonus',
            timeframes: ['daily', { key: 'monthly', labelKey: 'time.monthlyAvg' }],
        },
        getIncome: (state) => getDerivedSourceIncome(state, 'starBonus', 'daily'),
        getBaseIncome: (state) => getDerivedSourceIncome(state, 'starBonus', 'baseDaily'),
        getSVGUrl: (state) => {
            const thLevel = Math.max(1, Number(state.playerProfile?.townHallLevel) || MAX_TOWN_HALL);
            return getTownHallIconUrl(thLevel);
        },
        getResourceString: (state) => {
            const thLevel = Math.max(1, Number(state.playerProfile?.townHallLevel) || MAX_TOWN_HALL);
            return translate('views.equipment.thShort', { level: thLevel });
        },
        getResourceMeta: (state) => {
            const thLevel = Math.max(1, Number(state.playerProfile?.townHallLevel) || MAX_TOWN_HALL);
            return {
                icon: getTownHallIconUrl(thLevel),
                text: translate('views.equipment.thShort', { level: thLevel })
            };
        },
        subCategories: [
            {
                id: 'starBonus2x',
                nameI18nKey: 'views.income.starBonus.event2x',
                type: 'starBonus2x',
                className: 'star-bonus-2x',
                schedule: { type: 'custom' },
                getSVGUrl: (state) => state.derived.incomeSources.starBonus?.iconUrl || '',
                getCount: (state, month, year) => {
                    if (month === undefined || year === undefined) return 0;
                    let lastMonth, lastYear;
                    const lastEventStr = state.income.starBonus?.["2x"]?.lastEvent;
                    if (lastEventStr) {
                        const [yr, mo] = lastEventStr.split('-').map(Number);
                        lastYear = yr;
                        lastMonth = mo - 1;
                    }
                    const frequency = state.income.starBonus?.["2x"]?.frequency || 2;
                    const duration = state.income.starBonus?.["2x"]?.duration || 0;
                    return isStarBonusEventMonth(month, year, frequency, lastMonth, lastYear) ? duration : 0;
                },
                getIncome: (state) => multiplyOres(getDerivedSourceIncome(state, 'starBonus', 'baseDaily'), 2),
                isValidDate: (day, month, year) => {
                    const window = getStarBonus2xWindow(month, year);
                    const targetDate = new Date(Date.UTC(year, month, day));
                    return targetDate >= window.start && targetDate <= window.end;
                }
            },
            {
                id: 'starBonus4x',
                nameI18nKey: 'views.income.starBonus.event4x',
                type: 'starBonus4x',
                className: 'star-bonus-4x',
                schedule: { type: 'custom' },
                getSVGUrl: (state) => state.derived.incomeSources.starBonus?.iconUrl || '',
                getCount: (state, month, year) => {
                    if (month === undefined || year === undefined) return 0;
                    const upgrades = state.income.starBonus?.thUpgrades || {};
                    const targetStr = `${year}-${String(month + 1).padStart(2, '0')}`;
                    return Object.values(upgrades).some(u => u === targetStr) ? 6 : 0;
                },
                getIncome: (state) => multiplyOres(getDerivedSourceIncome(state, 'starBonus', 'baseDaily'), 4),
                isValidDate: () => true
            }
        ]
    },
    shopOffers: {
        id: 'shopOffers',
        nameI18nKey: 'views.income.shopOffers.title',
        showInHomeTable: true,
        allowManualCreation: true,
        name: 'Shop Offers',
        type: 'shopOffers',
        className: 'shop-offer',
        iconUrl: 'assets/resources/shopOffers.png',
        isSingleEvent: true,
        schedule: {
            type: 'monthly',
            dateStart: 26,
            dateEnd: 28,
        },
        cardConfig: {
            containerId: 'orecalc-income-shop-offers-card',
            idPrefix: 'shop-offers',
            timeframes: [{ key: 'monthly', labelKey: 'time.monthly' }],
        },
        getIncome: (state) => getDerivedSourceIncome(state, 'shopOffers', 'monthly'),
        getResourceString: (state) => {
            const selected = state.income?.shopOffers?.selectedSet;
            if (!selected) return '';
            const upperCode = (state.uiSettings?.currency?.code || 'USD').toUpperCase();
            const symbol = currencyData[upperCode]?.symbol || '';
            const cost = state.derived?.incomeSources?.shopOffers?.monthly?.[upperCode] || state.derived?.incomeSources?.shopOffers?.monthly?.USD || 0;
            return `${symbol} ${formatCurrency(toMajorUnits(cost, upperCode), upperCode)}`;
        },
        getResourceMeta: (state) => {
            const selected = state.income?.shopOffers?.selectedSet;
            if (!selected) return { icon: '', text: '' };
            const upperCode = (state.uiSettings?.currency?.code || 'USD').toUpperCase();
            const symbol = currencyData[upperCode]?.symbol || '';
            const cost = state.derived?.incomeSources?.shopOffers?.monthly?.[upperCode] || state.derived?.incomeSources?.shopOffers?.monthly?.USD || 0;
            return {
                icon: 'assets/resources/shopOffers.png',
                text: `${symbol} ${formatCurrency(toMajorUnits(cost, upperCode), upperCode)}`
            };
        }
    },
    raidMedalTrader: {
        id: 'raidMedalTrader',
        nameI18nKey: 'views.income.raidMedalTrader.title',
        showInHomeTable: true,
        name: 'Raid Medal Trader',
        type: 'raidMedalTrader',
        className: 'raid-medal-trader',
        iconUrl: 'assets/resources/raidMedal.png',
        schedule: {
            type: 'weekly',
            dateStart: 2,
            dateEnd: 1,
        },
        cardConfig: {
            containerId: 'orecalc-income-raid-medal-card',
            idPrefix: 'raid-medal',
            timeframes: ['weekly', { key: 'monthly', labelKey: 'time.monthlyAvg' }],
        },
        getIncome: (state) => getDerivedSourceIncome(state, 'raidMedalTrader', 'weekly'),
        getResourceString: (state) => formatNumber(state.derived?.incomeSources?.raidMedalTrader?.cost || 0),
        getResourceMeta: (state) => ({
            icon: 'assets/resources/raidMedal.png',
            text: formatNumber(state.derived?.incomeSources?.raidMedalTrader?.cost || 0)
        })
    },
    gemTrader: {
        id: 'gemTrader',
        nameI18nKey: 'views.income.gemTrader.title',
        showInHomeTable: true,
        allowManualCreation: true,
        name: 'Gem Trader',
        type: 'gemTrader',
        className: 'gem-trader',
        iconUrl: 'assets/resources/gem.png',
        schedule: {
            type: 'weekly',
            dateStart: 2,
            dateEnd: 1,
        },
        cardConfig: {
            containerId: 'orecalc-income-gem-card',
            idPrefix: 'gem',
            timeframes: ['weekly', { key: 'monthly', labelKey: 'time.monthlyAvg' }],
        },
        getIncome: (state) => getDerivedSourceIncome(state, 'gemTrader', 'weekly'),
        getResourceString: (state) => formatNumber(state.derived?.incomeSources?.gemTrader?.cost || 0),
        getResourceMeta: (state) => ({
            icon: 'assets/resources/gem.png',
            text: formatNumber(state.derived?.incomeSources?.gemTrader?.cost || 0)
        })
    },
    eventPass: {
        id: 'eventPass',
        nameI18nKey: 'views.income.eventPass.title',
        showInHomeTable: true,
        name: 'Event Pass',
        type: 'eventPass',
        className: 'event-pass',
        iconUrl: 'assets/resources/eventPass.png',
        isSingleEvent: true,
        schedule: {
            type: 'bimonthly',
            dateStart: 8,
            dateEnd: 28,
            availableMonths: resolvedEventPassAvailableMonths,
        },
        cardConfig: {
            containerId: 'orecalc-income-event-pass-card',
            idPrefix: 'event-pass',
            timeframes: [{ key: 'perEvent', labelKey: 'time.perEvent' }, { key: 'monthly', labelKey: 'time.monthlyAvg' }],
        },
        getIncome: (state) => getDerivedSourceIncome(state, 'eventPass', 'perEvent'),
        getResourceString: (state) => (
            state.income?.eventPass?.eventPass
                ? getCostString(state, 'eventPass')
                : translate('views.income.eventPass.free')
        ),
        getResourceMeta: (state) => ({
            icon: state.income?.eventPass?.eventPass
                ? 'assets/resources/eventPass.png'
                : 'assets/resources/eventPassSilver.png',
            text: state.income?.eventPass?.eventPass
                ? getCostString(state, 'eventPass')
                : translate('views.income.eventPass.free')
        })
    },
    eventTrader: {
        id: 'eventTrader',
        nameI18nKey: 'views.income.eventTrader.title',
        showInHomeTable: true,
        allowManualCreation: true,
        name: 'Event Trader',
        type: 'eventTrader',
        className: 'event-trader',
        iconUrl: 'assets/resources/eventMedal.png',
        isSingleEvent: true,
        schedule: {
            type: 'bimonthly',
            dateStart: 8,
            dateEnd: 28,
            availableMonths: resolvedEventPassAvailableMonths,
        },
        cardConfig: {
            containerId: 'orecalc-income-event-trader-card',
            idPrefix: 'event-trader',
            timeframes: [{ key: 'perEvent', labelKey: 'time.perEvent' }, { key: 'monthly', labelKey: 'time.monthlyAvg' }],
        },
        getIncome: (state) => getDerivedSourceIncome(state, 'eventTrader', 'perEvent'),
        getResourceString: (state) => formatNumber(state.derived?.incomeSources?.eventTrader?.cost || 0),
        getResourceMeta: (state) => ({
            icon: 'assets/resources/eventMedal.png',
            text: formatNumber(state.derived?.incomeSources?.eventTrader?.cost || 0)
        })
    },
    craftPass: {
        id: 'craftPass',
        nameI18nKey: 'views.income.craftPass.title',
        showInHomeTable: false,
        recurrence: 'oneTime',
        name: 'Craft Pass',
        type: 'craftPass',
        className: 'craft-pass',
        iconUrl: 'assets/resources/craftPass.png',
        isSingleEvent: true,
        schedule: craftPassScheduleData,
        cardConfig: {
            containerId: 'orecalc-income-craft-pass-card',
            idPrefix: 'craft-pass',
            timeframes: [{ key: 'perEvent', labelKey: 'time.perEvent' }],
        },
        getIncome: (state) => getDerivedSourceIncome(state, 'craftPass', 'perEvent'),
        getResourceString: (state) => (
            state.income?.craftPass?.craftPass
                ? getCostString(state, 'craftPass')
                : translate('views.income.eventPass.free')
        ),
        getResourceMeta: (state) => ({
            icon: state.income?.craftPass?.craftPass
                ? 'assets/resources/craftPass.png'
                : 'assets/resources/eventPassSilver.png',
            text: state.income?.craftPass?.craftPass
                ? getCostString(state, 'craftPass')
                : translate('views.income.eventPass.free')
        })
    },
    clanWar: {
        id: 'clanWar',
        nameI18nKey: 'views.income.clanWar.title',
        showInHomeTable: true,
        allowManualCreation: true,
        name: 'Clan War',
        type: 'clanWar',
        className: 'clan-war',
        iconUrl: 'assets/resources/clanWar.png',
        schedule: {
            type: 'custom',
            dateStart: 4,
            availableTillEndOfMonth: true,
        },
        cardConfig: {
            containerId: 'orecalc-income-clan-war-card',
            idPrefix: 'clan-war',
            timeframes: ['perWar', { key: 'monthly', labelKey: 'time.monthlyAvg' }],
        },
        getIncome: (state) => getDerivedSourceIncome(state, 'clanWar', 'perEvent'),
        getCount: (state) => state.income.clanWar?.warsPerMonth || 0,
        minReoccurrenceDays: 2,
        getResourceString: (state) => formatWarResource(state.income.clanWar?.warsPerMonth || 0, state.income.clanWar?.winRate, 'views.income.clanWar.resource'),
        getResourceMeta: (state) => ({
            icon: 'assets/resources/clanWar.png',
            text: formatWarResource(state.income.clanWar?.warsPerMonth || 0, state.income.clanWar?.winRate, 'views.income.clanWar.resource')
        })
    },
    cwl: {
        id: 'cwl',
        nameI18nKey: 'views.income.cwl.title',
        showInHomeTable: true,
        allowManualCreation: true,
        name: 'CWL',
        type: 'cwl',
        className: 'cwl',
        iconUrl: 'assets/resources/cwl.png',
        schedule: {
            type: 'custom',
            dateStart: 3,
            dateEnd: 11,
        },
        cardConfig: {
            containerId: 'orecalc-income-cwl-card',
            idPrefix: 'cwl',
            timeframes: ['perHit', { key: 'monthly', labelKey: 'time.monthlyAvg' }],
        },
        getIncome: (state) => getDerivedSourceIncome(state, 'cwl', 'perEvent'),
        getCount: (state) => state.income.cwl?.hitsPerSeason || 0,
        getResourceString: (state) => formatWarResource(state.income.cwl?.hitsPerSeason || 0, state.income.cwl?.winRate, 'views.income.cwl.resource'),
        getResourceMeta: (state) => ({
            icon: 'assets/resources/cwl.png',
            text: formatWarResource(state.income.cwl?.hitsPerSeason || 0, state.income.cwl?.winRate, 'views.income.cwl.resource')
        })
    },
    supercellEvents: {
        id: 'supercellEvents',
        nameI18nKey: 'views.income.supercellEvents.title',
        showInHomeTable: true,
        autoGenerateInCalendar: true,
        allowManualCreation: true,
        name: 'Supercell Events',
        type: 'supercellEvents',
        className: 'supercell-events',
        iconUrl: 'assets/resources/supercellEvents.png',
        cardConfig: {
            containerId: 'orecalc-income-supercell-events-card',
            idPrefix: 'supercell-events',
            timeframes: [{ key: 'perEvent', labelKey: 'time.perEvent' }, { key: 'monthly', labelKey: 'time.monthlyAvg' }],
        },
        getResourceString: () => translate('views.income.supercellEvents.worldChampionship'),
        getResourceMeta: () => ({
            icon: 'assets/resources/supercellEvents.png',
            text: translate('views.income.supercellEvents.worldChampionship')
        }),
        getAutomaticSchedule: (date, state) => {
            if (!state.income.supercellEvents?.worldChampionship) return null;

            const displayYear = date.getUTCFullYear();
            const supercellEvents = getSupercellEventsForYear(displayYear, supercellEventsData);
            const targetUtc = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());

            for (let i = 0; i < supercellEvents.length; i++) {
                const event = supercellEvents[i];
                const s = new Date(event.start);
                const e = new Date(event.end);
                const startUtc = Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate());
                const endUtc = Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate());
                const middleUtc = startUtc + Math.floor(Math.round((endUtc - startUtc) / 86400000) / 2) * 86400000;

                if (targetUtc === middleUtc) {
                    const rewardType = SUPERCELL_EVENT_REWARD_MAP[event.name] || 'otherEvents';
                    const availableYears = Object.keys(supercellEventsData.rewards).map(Number).sort((a, b) => b - a);
                    const rewardsYear = supercellEventsData.rewards[displayYear] ? displayYear : (supercellEventsData.rewards[displayYear - 1] ? displayYear - 1 : (availableYears[0] || 2025));
                    const income = supercellEventsData.rewards[rewardsYear]?.[rewardType] || ZERO_ORES;

                    return { instance: i + 1, income };
                }
            }
            return null;
        }
    },
    prospector: {
        id: 'prospector',
        nameI18nKey: 'views.income.prospector.title',
        showInHomeTable: true,
        autoGenerateInCalendar: true,
        allowManualCreation: true,
        name: 'Prospector',
        type: 'prospector',
        className: 'prospector',
        iconUrl: 'assets/resources/prospector.png',
        schedule: {
            type: 'daily',
            dateStart: 1,
            availableTillEndOfMonth: true,
        },
        cardConfig: {
            containerId: 'orecalc-income-prospector-card',
            idPrefix: 'prospector',
            timeframes: ['daily', { key: 'monthly', labelKey: 'time.monthlyAvg' }],
        },
        getIncome: (state) => getDerivedSourceIncome(state, 'prospector', 'daily'),
        getResourceString: (state) => (
            state.income?.prospector?.goldPass
                ? getCostString(state, 'prospector')
                : translate('views.income.prospector.silverPass')
        ),
        getResourceMeta: (state) => ({
            icon: state.income?.prospector?.goldPass
                ? 'assets/resources/goldPass.png'
                : 'assets/resources/silverPass.png',
            text: state.income?.prospector?.goldPass
                ? getCostString(state, 'prospector')
                : translate('views.income.prospector.silverPass')
        }),
        getAutomaticSchedule: (date, state) => {
            if (!state.income.prospector?.goldPass) return null;
            const income = getProspectorIncomeForDate(date, state);
            return (!income.shiny && !income.glowy && !income.starry) ? null : { instance: date.getUTCDate(), income };
        }
    },
});

/**
 * Finds an income source (or subcategory) by its ID.
 * @param {string} id
 * @returns {Object|null}
 */
export function getSourceById(id) {
    if (typeof id !== 'string' || !id) return null;
    if (Object.hasOwn(incomeData, id)) return incomeData[id];

    for (const key in incomeData) {
        if (incomeData[key].subCategories) {
            const found = incomeData[key].subCategories.find(sub => sub.id === id);
            if (found) return found;
        }
    }

    if (id.startsWith('starBonus') && id.length > 9) {
        const multiplierStr = id.substring(9);
        const match = /^(\d+)x$/.exec(multiplierStr);
        if (match) {
            const mult = Number(match[1]);
            if (mult > 0) {
                return {
                    id: id,
                    nameI18nKey: `views.income.starBonus.event${multiplierStr}`,
                    type: id,
                    className: `star-bonus-${multiplierStr}`,
                    schedule: { type: 'custom' },
                    getSVGUrl: (state) => incomeData.starBonus.getSVGUrl(state),
                    getIncome: (state) => multiplyOres(getDerivedSourceIncome(state, 'starBonus', 'baseDaily'), mult),
                    isValidDate: () => true
                };
            }
        }
    }

    return null;
}
