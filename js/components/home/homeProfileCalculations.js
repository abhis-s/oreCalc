import { translate } from '../../i18n/translator.js';
import { calculateRemainingTime } from '../../core/timeCalculator.js';
import { formatNumber, formatUnitValue } from '../../utils/numberFormatter.js';
import { escapeHTML } from '../../utils/stringUtils.js';

/**
 * Formats remaining time object into localized shorthand string.
 *
 * @param {any} timeObj - Remaining time calculation object.
 * @returns {string} Formatted duration string.
 */
function formatRemainingTime(timeObj) {
    if (!timeObj) return '';
    if (timeObj.status === 'DONE' || (timeObj.years === 0 && timeObj.months === 0 && timeObj.days === 0)) {
        return translate('time.done');
    }
    if (timeObj.date === 'N/A' || timeObj.years === null) {
        return translate('time.notAvailable');
    }
    const parts = [];
    if (timeObj.years > 0) parts.push(formatUnitValue(timeObj.years, 'year', { unitDisplay: 'narrow' }));
    if (timeObj.months > 0) parts.push(formatUnitValue(timeObj.months, 'month', { unitDisplay: 'narrow' }));
    if (timeObj.days > 0 || parts.length === 0) parts.push(formatUnitValue(timeObj.days, 'day', { unitDisplay: 'narrow' }));
    return parts.join(' ');
}

/**
 * Builds the sub-row data (remaining counts + times) for all three ore types.
 *
 * @param {any} progress - Calculated progress metrics.
 * @param {import('../../core/types.js').AppState} state - Current global application state.
 * @returns {Record<string, any>} Sub-row data by ore type.
 */
export function buildSubData(progress, state) {
    const monthlyIncome = state.derived?.totalMonthlyIncome || { shiny: 0, glowy: 0, starry: 0 };
    const shinyRemaining = progress.shinyTotal - progress.shinySpent;
    const glowyRemaining = progress.glowyTotal - progress.glowySpent;
    const starryRemaining = progress.starryTotal - progress.starrySpent;

    const rawTime = calculateRemainingTime(
        { shiny: shinyRemaining, glowy: glowyRemaining, starry: starryRemaining },
        monthlyIncome
    );

    return {
        shiny: { spent: progress.shinySpent, total: progress.shinyTotal, remaining: shinyRemaining, time: formatRemainingTime(rawTime?.shiny) },
        glowy: { spent: progress.glowySpent, total: progress.glowyTotal, remaining: glowyRemaining, time: formatRemainingTime(rawTime?.glowy) },
        starry: { spent: progress.starrySpent, total: progress.starryTotal, remaining: starryRemaining, time: formatRemainingTime(rawTime?.starry) }
    };
}

/**
 * Renders the inner HTML lines for the non-maxed ore sub-row.
 *
 * @param {number} spent - Ores spent so far.
 * @param {number} total - Total ores required.
 * @param {number} remaining - Ores remaining.
 * @param {string} time - Formatted remaining time string.
 * @returns {string} Inner HTML markup.
 */
export function renderRemainingSubtextInnerHtml(spent, total, remaining, time) {
    const args = { amount: formatNumber(remaining), time };
    const summaryText = translate('views.home.profile.remainingSummary', args);
    return `<div>${formatNumber(spent)} / ${formatNumber(total)}</div>
        <div data-i18n="views.home.profile.remainingSummary" data-i18n-args="${escapeHTML(JSON.stringify(args))}">${escapeHTML(summaryText)}</div>`;
}

/**
 * Renders the bottom sub-row HTML for one ore type (either maxed label or two-line remaining).
 *
 * @param {string} key - Ore type key.
 * @param {number} pct - Progress percentage.
 * @param {Record<string, any>} subData - Calculated sub-data.
 * @returns {string} HTML markup.
 */
export function subtextHTML(key, pct, subData) {
    const entry = subData[key];
    const isMaxed = entry ? (entry.total > 0 && entry.remaining <= 0) : pct >= 100;
    if (isMaxed) {
        return `<div class="stat-box-maxed" data-i18n="views.home.profile.maxed"><clashcalc-assets-svg name="check-simple" height="14" width="14"></clashcalc-assets-svg> ${translate('views.home.profile.maxed')}</div>`;
    }
    const { spent, total, remaining, time } = entry;
    return `<div class="stat-box-sub">
        ${renderRemainingSubtextInnerHtml(spent, total, remaining, time)}
    </div>`;
}
