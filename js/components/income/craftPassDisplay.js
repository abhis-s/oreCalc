import { MAX_TOWN_HALL } from '../../core/constants.js';
import { CRAFT_PASS_PRELEVEL, craftPassData } from '../../data/incomeSources/craftPass.js';
import { translate } from '../../i18n/translator.js';
import { updateCalculatedValue } from '../../utils/numberFormatter.js';
import { dom } from '../../dom/domElements.js';

/**
 * Updates a localized info span's text and i18n interpolation arguments only when changed.
 *
 * @param {HTMLElement | null | undefined} element - Target span element.
 * @param {string} i18nKey - Canonical i18n translation key.
 * @param {Record<string, number | string>} args - Interpolation placeholders.
 */
function syncLocalizedInfoRowText(element, i18nKey, args) {
    if (!element) return;
    element.setAttribute('data-i18n-args', JSON.stringify(args));
    const nextText = translate(i18nKey, args);
    if (element.textContent !== nextText) {
        element.textContent = nextText;
    }
}

/**
 * Renders Craft Pass income timeframe totals and synchronizes Town Hall chest and pre-level summaries.
 *
 * @param {Partial<import('../../core/types.js').IncomeResult>} [craftPassIncome={}] - Calculated Craft Pass income results.
 * @param {import('../../core/types.js').PlayerProfile | null} [playerData=null] - Active player profile data.
 */
export function renderCraftPassIncomeTabDisplay(craftPassIncome = {}, playerData = null) {
    const craftPassDom = dom.income?.craftPass;
    const display = craftPassDom?.display;

    if (display) {
        updateCalculatedValue(display.monthly?.shiny, craftPassIncome.monthly?.shiny || 0);
        updateCalculatedValue(display.monthly?.glowy, craftPassIncome.monthly?.glowy || 0);
        updateCalculatedValue(display.monthly?.starry, craftPassIncome.monthly?.starry || 0);

        updateCalculatedValue(display.bimonthly?.shiny, craftPassIncome.bimonthly?.shiny || 0);
        updateCalculatedValue(display.bimonthly?.glowy, craftPassIncome.bimonthly?.glowy || 0);
        updateCalculatedValue(display.bimonthly?.starry, craftPassIncome.bimonthly?.starry || 0);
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
}
