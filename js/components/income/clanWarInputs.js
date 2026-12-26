import { ORE_TYPES } from '../../core/constants.js';
import { getWarOreValue } from '../../data/incomeSources/warOres.js';
import { translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';
import { handleStateUpdate } from '../../core/stateManager.js';

import { CLAN_WAR_DEFAULTS } from '../../domain/income/clanWarIncome.js';
import { adjustWarRates } from '../../utils/incomeUtils.js';
import { logger } from '../../utils/logger.js';

import { bindNumericInput } from '../common/formBindingUtils.js';
import { fetchClanWarLog, isMaintenanceFallbackPayload } from '../../services/apiService.js';
import { showApiErrorToast } from '../../ui/toast.js';
import { dom } from '../../dom/domElements.js';

let calculatedStats = {
    clanTag: null,
    winRate: CLAN_WAR_DEFAULTS.RECOMMENDED_WIN_RATE,
    drawRate: CLAN_WAR_DEFAULTS.DRAW_RATE,
    warsCount: 0,
    hasCalculated: false,
    isFetching: false
};

const COC_DATE_REGEX = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(?:\.(\d{1,3}))?Z?$/;

function parseCoCDateTime(str) {
    if (!str || typeof str !== 'string') return null;
    const match = COC_DATE_REGEX.exec(str.trim());
    if (!match) return null;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6]);
    const ms = match[7] ? Number(match[7].padEnd(3, '0')) : 0;

    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
        return null;
    }

    const parsed = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms));
    if (
        Number.isNaN(parsed.getTime()) ||
        parsed.getUTCFullYear() !== year ||
        parsed.getUTCMonth() !== month - 1 ||
        parsed.getUTCDate() !== day
    ) {
        return null;
    }
    return parsed;
}

const warLogCooldowns = new Map();

async function triggerWarLogFetch(clanTag) {
    if (calculatedStats.isFetching) return;

    // Cooldown check: 1 hour (3600000 ms)
    const now = Date.now();
    const lastFetch = warLogCooldowns.get(clanTag) || 0;
    if (now - lastFetch < 3600000) {
        logger.debug(`Clan war fetch cooldown active for clan ${clanTag}.`);
        return;
    }

    calculatedStats.isFetching = true;
    try {
        const data = await fetchClanWarLog(clanTag);
        if (isMaintenanceFallbackPayload(data)) {
            showApiErrorToast('apiErrors.inMaintenance');
        }

        warLogCooldowns.set(clanTag, now);

        const wars = data.items || [];

        if (wars.length < 5) {
            calculatedStats.winRate = CLAN_WAR_DEFAULTS.RECOMMENDED_WIN_RATE;
            calculatedStats.drawRate = CLAN_WAR_DEFAULTS.DRAW_RATE;
            calculatedStats.warsCount = 0;
        } else {
            const now = new Date();
            const sixtyDaysAgo = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);

            const warsInLast60Days = wars.filter(w => {
                const parsedDate = parseCoCDateTime(w?.endTime);
                return parsedDate !== null && parsedDate >= sixtyDaysAgo;
            });

            let warsToUse = [];
            if (warsInLast60Days.length >= 10) {
                warsToUse = warsInLast60Days;
            } else {
                warsToUse = wars.slice(0, 10);
            }

            let wins = 0;
            let ties = 0;
            if (warsToUse.length < 5) {
                calculatedStats.winRate = CLAN_WAR_DEFAULTS.RECOMMENDED_WIN_RATE;
                calculatedStats.drawRate = CLAN_WAR_DEFAULTS.DRAW_RATE;
                calculatedStats.warsCount = 0;
            } else {
                wins = warsToUse.filter(w => w.result === 'win').length;
                ties = warsToUse.filter(w => w.result === 'tie').length;

                calculatedStats.winRate = Math.round((wins / warsToUse.length) * 100);
                calculatedStats.drawRate = Math.round((ties / warsToUse.length) * 100);
                calculatedStats.warsCount = warsToUse.length;
            }
        }

        // Save only the important bits in the player profile
        if (state.playerProfile) {
            const wins = calculatedStats.warsCount > 0 ? Math.round((calculatedStats.winRate * calculatedStats.warsCount) / 100) : 0;
            const ties = calculatedStats.warsCount > 0 ? Math.round((calculatedStats.drawRate * calculatedStats.warsCount) / 100) : 0;
            state.playerProfile.clanWarStats = {
                winsCount: wins,
                drawsCount: ties,
                warsCount: calculatedStats.warsCount
            };
        }
    } catch (error) {
        logger.error("Failed to fetch clan war log for recommended values:", error);
        if (/** @type {any} */ (error)?.message === 'apiErrors.inMaintenance') {
            showApiErrorToast('apiErrors.inMaintenance');
        }

        warLogCooldowns.set(clanTag, Date.now()); // Set cooldown on failure so we don't spam

        calculatedStats.winRate = 70;
        calculatedStats.drawRate = 0;
        calculatedStats.warsCount = 0;
        if (state.playerProfile) {
            state.playerProfile.clanWarStats = {
                winsCount: 0,
                drawsCount: 0,
                warsCount: 0
            };
        }
    } finally {
        calculatedStats.hasCalculated = true;
        calculatedStats.isFetching = false;
        // Trigger a silent update to re-evaluate popovers and refresh UI
        handleStateUpdate(() => {}, true, { skipSave: true });
    }
}

function getWarOrePopoverConfig(oreType) {
    return {
        title: () => translate('validation.amount'),
        min: 0,
        showRecommended: true,
        recommended: () => {
            const playerTH = Number(state.playerProfile?.townHallLevel) || 16;
            return getWarOreValue(oreType, playerTH);
        },
        recommendedLabel: () => {
            const playerTH = Number(state.playerProfile?.townHallLevel) || 16;
            return translate('views.equipment.thShort', { level: playerTH });
        },
        hideRecommendedIfHigher: false,
        clickToFill: {
            max: true,
            recommended: true
        }
    };
}

function ensureClanWarState() {
    if (!state.income.clanWar) state.income.clanWar = { oresPerAttack: {} };
    if (!state.income.clanWar.oresPerAttack) state.income.clanWar.oresPerAttack = {};
}

function updateWarRateState(key, value) {
    ensureClanWarState();
    const newWinRate = key === 'winRate' ? value : (state.income.clanWar.winRate ?? 50);
    const newDrawRate = key === 'drawRate' ? value : (state.income.clanWar.drawRate || 0);
    const changedRate = key === 'winRate' ? 'win' : 'draw';
    const adjusted = adjustWarRates(newWinRate, newDrawRate, changedRate);
    state.income.clanWar.winRate = adjusted.winRate;
    state.income.clanWar.drawRate = adjusted.drawRate;
}

/**
 * Returns live Clan War win/draw/count recommendation stats computed from player war logs.
 * @returns {{ winRate: number, drawRate: number, warsCount: number }}
 */
export function getClanWarPopoverStats() {
    return calculatedStats;
}

/**
 * Returns localized recommendation label matching the Income tab Clan War popovers.
 * @returns {string}
 */
export function getClanWarRecommendedLabel() {
    if (calculatedStats.warsCount >= 5) {
        return translate('views.income.clanWar.last60DaysNWars', { count: calculatedStats.warsCount });
    }
    return translate('validation.recommended');
}

/**
 * Synchronizes Clan War recommendation stats from active player profile and triggers API fetch if needed.
 */
export function ensureClanWarStatsSynced() {
    const currentClanTag = state.playerProfile?.clan?.tag || (state.playerProfile?.clanWarStats?.winsCount !== undefined || state.playerProfile?.clanWarStats?.winRate !== undefined ? 'unknown-clan' : undefined);

    if (!currentClanTag) {
        if (calculatedStats.clanTag !== null) {
            calculatedStats.clanTag = null;
            calculatedStats.winRate = CLAN_WAR_DEFAULTS.RECOMMENDED_WIN_RATE;
            calculatedStats.drawRate = CLAN_WAR_DEFAULTS.DRAW_RATE;
            calculatedStats.warsCount = 0;
            calculatedStats.hasCalculated = true;
        }
        return;
    }

    const profileStats = state.playerProfile?.clanWarStats;
    const isSameClan = currentClanTag === calculatedStats.clanTag;
    calculatedStats.clanTag = currentClanTag;

    if (profileStats) {
        const wins = profileStats.winsCount ?? 0;
        const ties = profileStats.drawsCount ?? 0;
        const total = profileStats.warsCount ?? 0;
        calculatedStats.winRate = total > 0 ? Math.round((wins / total) * 100) : (profileStats.winRate ?? CLAN_WAR_DEFAULTS.RECOMMENDED_WIN_RATE);
        calculatedStats.drawRate = total > 0 ? Math.round((ties / total) * 100) : (profileStats.drawRate ?? CLAN_WAR_DEFAULTS.DRAW_RATE);
        calculatedStats.warsCount = total;
        calculatedStats.hasCalculated = true;
    } else {
        calculatedStats.winRate = CLAN_WAR_DEFAULTS.RECOMMENDED_WIN_RATE;
        calculatedStats.drawRate = CLAN_WAR_DEFAULTS.DRAW_RATE;
        calculatedStats.warsCount = 0;
        calculatedStats.hasCalculated = false;
    }

    if ((!isSameClan || !profileStats) && currentClanTag !== 'unknown-clan') {
        triggerWarLogFetch(currentClanTag);
    }
}

/**
 * Initializes Clan War input event bindings, popovers, and validation.
 */
export function initializeClanWarInputs() {
    const inputs = dom.income?.clanWar;
    if (!inputs) return;

    bindNumericInput(inputs.warsPerMonthInput, {
        inputName: translate('views.income.clanWar.warsPerMonth'),
        popover: {
            title: () => translate('views.income.clanWar.warsPerMonth'),
            min: CLAN_WAR_DEFAULTS.MIN_WARS,
            max: CLAN_WAR_DEFAULTS.MAX_WARS,
            showRecommended: true,
            recommended: CLAN_WAR_DEFAULTS.WARS_PER_MONTH,
            hideRecommendedIfHigher: true,
            clickToFill: {
                min: true,
                max: true,
                recommended: true
            }
        },
        onUpdate: (value) => {
            ensureClanWarState();
            state.income.clanWar.warsPerMonth = value;
        }
    });

    bindNumericInput(inputs.warResults.winRateInput, {
        inputName: translate('views.income.winRate'),
        popover: {
            title: () => translate('views.income.winRate'),
            min: 0,
            max: 100,
            showRange: true,
            showRecommended: true,
            recommended: () => calculatedStats.winRate,
            recommendedLabel: getClanWarRecommendedLabel,
            clickToFill: {
                min: true,
                max: true,
                recommended: true
            }
        },
        onUpdate: (value) => updateWarRateState('winRate', value)
    });

    bindNumericInput(inputs.warResults.drawRateInput, {
        inputName: translate('views.income.drawRate'),
        popover: {
            title: () => translate('views.income.drawRate'),
            min: 0,
            max: 100,
            showRange: true,
            showRecommended: true,
            recommended: () => calculatedStats.drawRate,
            recommendedLabel: getClanWarRecommendedLabel,
            clickToFill: {
                min: true,
                max: true,
                recommended: true
            }
        },
        onUpdate: (value) => updateWarRateState('drawRate', value)
    });

    ORE_TYPES.forEach((oreType) => {
        bindNumericInput(inputs.oresPerAttack[`${oreType}Input`], {
            inputName: translate(`entities.ores.${oreType}`),
            popover: getWarOrePopoverConfig(oreType),
            onUpdate: (value) => {
                ensureClanWarState();
                state.income.clanWar.oresPerAttack[oreType] = value;
            }
        });
    });
}

/**
 * Populates and synchronizes Clan War input fields with active state.
 * @param {import('../../core/types.js').ClanWarIncomeState} [clanWarState] - Active clan war state object.
 */
export function renderClanWarInputs(clanWarState) {
    const inputs = dom.income?.clanWar;
    if (!inputs) return;

    const safeState = clanWarState || { oresPerAttack: {} };

    if (inputs.warsPerMonthInput) inputs.warsPerMonthInput.value = safeState.warsPerMonth || 0;
    if (inputs.warResults.winRateInput) inputs.warResults.winRateInput.value = safeState.winRate ?? CLAN_WAR_DEFAULTS.WIN_RATE;
    if (inputs.warResults.drawRateInput) inputs.warResults.drawRateInput.value = safeState.drawRate || CLAN_WAR_DEFAULTS.DRAW_RATE;
    if (inputs.oresPerAttack.shinyInput) inputs.oresPerAttack.shinyInput.value = safeState.oresPerAttack?.shiny || 0;
    if (inputs.oresPerAttack.glowyInput) inputs.oresPerAttack.glowyInput.value = safeState.oresPerAttack?.glowy || 0;
    if (inputs.oresPerAttack.starryInput) inputs.oresPerAttack.starryInput.value = safeState.oresPerAttack?.starry || 0;

    ensureClanWarStatsSynced();
}
