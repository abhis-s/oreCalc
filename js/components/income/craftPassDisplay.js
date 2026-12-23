import { MAX_TOWN_HALL } from '../../core/constants.js';
import { CRAFT_PASS_PRELEVEL, craftPassData } from '../../data/incomeSources/craftPass.js';
import { getCraftPassPrelevelSavedOres, getCraftPassScheduleStatus } from '../../domain/income/craftPassIncome.js';
import { translate } from '../../i18n/translator.js';
import { formatDate, formatDateRange } from '../../utils/dateUtils.js';
import { updateCalculatedValue } from '../../utils/numberFormatter.js';
import { dom } from '../../dom/domElements.js';

/**
 * Updates a localized info span's text, i18n key, and interpolation arguments only when changed.
 *
 * @param {HTMLElement | null | undefined} element - Target span element.
 * @param {string} i18nKey - Canonical i18n translation key.
 * @param {Record<string, number | string> | null} [args=null] - Interpolation placeholders.
 */
function syncLocalizedInfoRowText(element, i18nKey, args = null) {
    if (!element) return;
    if (element.getAttribute('data-i18n') !== i18nKey) {
        element.setAttribute('data-i18n', i18nKey);
    }
    if (args) {
        const serializedArgs = JSON.stringify(args);
        if (element.getAttribute('data-i18n-args') !== serializedArgs) {
            element.setAttribute('data-i18n-args', serializedArgs);
        }
    } else if (element.hasAttribute('data-i18n-args')) {
        element.removeAttribute('data-i18n-args');
    }
    const nextText = args ? translate(i18nKey, args) : translate(i18nKey);
    if (element.textContent !== nextText) {
        element.textContent = nextText;
    }
}

/**
 * Formats a Craft Pass window range in UTC using the active UI locale.
 *
 * @param {{ year: number, month: number, dateStart: number, dateEnd: number }} win - Schedule window descriptor.
 * @param {string | undefined} language - UI language code.
 * @returns {string} Localized date range string.
 */
function formatCraftPassWindowRange(win, language) {
    const startDate = new Date(Date.UTC(win.year, win.month - 1, win.dateStart));
    const endDate = new Date(Date.UTC(win.year, win.month - 1, win.dateEnd));
    return formatDateRange(startDate, endDate, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }, language);
}

/**
 * Renders Craft Pass income timeframe totals and synchronizes Town Hall chest, pre-level, and schedule summaries.
 *
 * @param {Partial<import('../../core/types.js').IncomeResult>} [craftPassIncome={}] - Calculated Craft Pass income results.
 * @param {import('../../core/types.js').PlayerProfile | null} [playerData=null] - Active player profile data.
 * @param {string | undefined} [language=undefined] - Active UI language code.
 * @param {Date} [referenceDate=new Date()] - Reference date for schedule status evaluation.
 */
export function renderCraftPassIncomeTabDisplay(craftPassIncome = {}, playerData = null, language = undefined, referenceDate = new Date()) {
    const craftPassDom = dom.income?.craftPass;
    const display = craftPassDom?.display;

    if (display) {
        updateCalculatedValue(display.perEvent?.shiny, craftPassIncome.perEvent?.shiny || 0);
        updateCalculatedValue(display.perEvent?.glowy, craftPassIncome.perEvent?.glowy || 0);
        updateCalculatedValue(display.perEvent?.starry, craftPassIncome.perEvent?.starry || 0);

        const savedOres = getCraftPassPrelevelSavedOres(Boolean(craftPassIncome.craftPass));
        updateCalculatedValue(display.oreSaved?.shiny, savedOres.shiny);
        updateCalculatedValue(display.oreSaved?.glowy, savedOres.glowy);
        updateCalculatedValue(display.oreSaved?.starry, savedOres.starry);
    }

    const rawTH = craftPassIncome.townHallLevel || playerData?.townHallLevel || /** @type {any} */ (playerData)?.playerProfile?.townHallLevel;
    const thLevel = Math.max(8, Math.min(MAX_TOWN_HALL, Number(rawTH) || MAX_TOWN_HALL));
    const chests = craftPassIncome?.craftPass ? craftPassData.paid.chests : craftPassData.free.chests;

    syncLocalizedInfoRowText(craftPassDom?.chestsInfoText, 'views.income.craftPass.chestsInfo', {
        shiny: chests?.shiny || 0,
        glowy: chests?.glowy || 0,
        starry: chests?.starry || 0,
        th: thLevel
    });

    syncLocalizedInfoRowText(craftPassDom?.prelevelInfoText, 'views.income.craftPass.prelevelInfo', {
        level: CRAFT_PASS_PRELEVEL
    });

    const scheduleStatus = getCraftPassScheduleStatus(referenceDate);
    if (scheduleStatus.status === 'active' && scheduleStatus.activeWindow) {
        syncLocalizedInfoRowText(craftPassDom?.scheduleInfoText, 'views.income.craftPass.activeNote');
    } else if (scheduleStatus.status === 'upcoming' && scheduleStatus.nextWindow) {
        syncLocalizedInfoRowText(craftPassDom?.scheduleInfoText, 'views.income.craftPass.upcomingNote', {
            range: formatCraftPassWindowRange(scheduleStatus.nextWindow, language)
        });
    } else if (scheduleStatus.lastWindow) {
        const lastDate = new Date(Date.UTC(scheduleStatus.lastWindow.year, scheduleStatus.lastWindow.month - 1, 1));
        syncLocalizedInfoRowText(craftPassDom?.scheduleInfoText, 'views.income.craftPass.inactiveNote', {
            last: formatDate(lastDate, { month: 'short', year: 'numeric', timeZone: 'UTC' }, language)
        });
    } else {
        syncLocalizedInfoRowText(craftPassDom?.scheduleInfoText, 'views.income.craftPass.oneTimeNote');
    }
}
