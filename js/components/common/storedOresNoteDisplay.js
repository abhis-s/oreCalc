/**
 * Stored Ores Auto Predict — Status Note & Switch State Display Helpers.
 * Tier 4: Pure Presentation / DOM Updates (Zero event listeners, zero state mutations).
 */

import { ORE_TYPES } from '../../core/constants.js';
import { AUTO_PREDICT_LIMITS, evaluateAutoPredictEligibility } from '../../domain/equipment/storedOresPredictionDomain.js';
import { setTranslatedText, translate } from '../../i18n/translator.js';
import { formatRelativeDateTime } from '../../utils/dateUtils.js';
import { formatNumber } from '../../utils/numberFormatter.js';
import { escapeHTML } from '../../utils/stringUtils.js';

/**
 * Formats non-zero ore spend breakdown for user-facing status notes.
 *
 * @param {Partial<import('../../core/types.js').OreQuantity> | null | undefined} spent
 * @returns {string}
 */
function formatOreSummary(spent) {
    if (!spent) return '';
    const parts = [];
    for (const ore of ORE_TYPES) {
        const val = Math.round(Number(spent[ore]) || 0);
        if (val > 0) {
            parts.push(`${formatNumber(val)} ${translate(`entities.ores.${ore}Short`)}`);
        }
    }
    return parts.join(' / ');
}

/**
 * Synchronizes an Auto Predict checkbox switch, wrapper disabled class, and helper description.
 *
 * @param {HTMLInputElement | null | undefined} switchEl
 * @param {HTMLElement | null | undefined} wrapperEl
 * @param {HTMLElement | null | undefined} descEl
 * @param {import('../../core/types.js').AppState | any} appState
 */
export function syncAutoPredictSwitchDisplay(switchEl, wrapperEl, descEl, appState) {
    const eligibility = evaluateAutoPredictEligibility(appState);
    const isEnabled = eligibility.eligible && Boolean(appState?.storedOres?.autoPredict);

    if (switchEl) {
        switchEl.disabled = !eligibility.eligible;
        switchEl.checked = isEnabled;
    }
    if (wrapperEl) {
        wrapperEl.classList.toggle('is-disabled', !eligibility.eligible);
    }
    if (descEl) {
        let descKey = 'views.income.ores.autoPredictDesc';
        if (eligibility.hardBlockReason === 'guest') {
            descKey = 'views.income.ores.autoPredictGuestHint';
        } else if (eligibility.hardBlockReason === 'low_th') {
            descKey = 'views.income.ores.autoPredictLowThHint';
        }
        setTranslatedText(descEl, descKey);
    }
}

/**
 * Resolves localized status message and visual tone for the Auto Predict status note box.
 *
 * @param {import('../../core/types.js').StoredOres | null | undefined} storedOres
 * @param {string} lang
 * @returns {{ visible: boolean, isWarning: boolean, text: string }}
 */
function resolveAutoPredictNotePayload(storedOres, lang) {
    if (!storedOres?.autoPredict) {
        return { visible: false, isWarning: false, text: '' };
    }

    const autoState = storedOres.autoPredictState;
    if (!autoState || autoState.status === 'ok') {
        if (autoState?.softReminder === 'heavy_spend') {
            const spentText = formatOreSummary(autoState.softReminderSpent || autoState.lastSummary?.spent);
            return {
                visible: true,
                isWarning: false,
                text: translate('views.income.ores.autoPredictHeavySpendNote', {
                    spent: spentText || translate('views.income.ores.short')
                })
            };
        }
        if (autoState?.lastPredictedAt) {
            const timeLabel = formatRelativeDateTime(autoState.lastPredictedAt, lang);
            return {
                visible: true,
                isWarning: false,
                text: translate('views.income.ores.autoPredictActiveWithTimeNote', { time: timeLabel })
            };
        }
        return {
            visible: true,
            isWarning: false,
            text: translate('views.income.ores.autoPredictActiveNote')
        };
    }

    const reason = autoState.pausedReason;
    const details = autoState.pausedDetails || {};
    if (autoState.status === 'paused_stale_absence' || reason === 'stale_absence') {
        return {
            visible: true,
            isWarning: true,
            text: translate('views.income.ores.autoPredictPausedAbsence', {
                days: formatNumber(Number(details.daysAway) || AUTO_PREDICT_LIMITS.MAX_SYNC_GAP_DAYS)
            })
        };
    }
    if (autoState.status === 'paused_drift' || reason === 'drift') {
        return {
            visible: true,
            isWarning: true,
            text: translate('views.income.ores.autoPredictPausedDrift', {
                days: formatNumber(Number(details.daysAway) || AUTO_PREDICT_LIMITS.MAX_UNVERIFIED_DAYS)
            })
        };
    }
    if (reason === 'spend_cap_exceeded') {
        return {
            visible: true,
            isWarning: true,
            text: translate('views.income.ores.autoPredictPausedSpendCap', {
                spent: formatOreSummary(details.spent) || translate('views.income.ores.short')
            })
        };
    }
    if (reason === 'unaccounted_spend') {
        return {
            visible: true,
            isWarning: true,
            text: translate('views.income.ores.autoPredictPausedUnaccounted', {
                spent: formatOreSummary(details.spent) || translate('views.income.ores.short')
            })
        };
    }
    return {
        visible: true,
        isWarning: true,
        text: translate('views.income.ores.autoPredictPausedAnomaly')
    };
}

/**
 * Renders the Auto Predict status and recalibration note into a target .app-message-box container.
 *
 * @param {HTMLElement | null | undefined} containerEl
 * @param {import('../../core/types.js').StoredOres | null | undefined} storedOres
 * @param {{ lang?: string, showConfigureAction?: boolean, eligible?: boolean }} [options={}]
 */
export function renderAutoPredictStatusNote(containerEl, storedOres, options = {}) {
    if (!containerEl) return;

    const { lang = 'en', showConfigureAction = false, eligible = true } = options;
    if (!eligible || !storedOres?.autoPredict) {
        containerEl.hidden = true;
        containerEl.classList.remove('banner-niche', 'suggestion-only');
        containerEl.replaceChildren();
        return;
    }

    const payload = resolveAutoPredictNotePayload(storedOres, lang);
    if (!payload.visible) {
        containerEl.hidden = true;
        containerEl.classList.remove('banner-niche', 'suggestion-only');
        containerEl.replaceChildren();
        return;
    }

    containerEl.hidden = false;
    containerEl.classList.toggle('banner-niche', payload.isWarning);
    containerEl.classList.toggle('suggestion-only', !payload.isWarning);

    const iconName = payload.isWarning ? 'warning' : 'info';
    const actionHtml = showConfigureAction
        ? `<button type="button" class="app-message-box-btn" data-action="open-auto-predict-setup">${escapeHTML(translate('actions.manage'))}</button>`
        : '';

    containerEl.innerHTML = `
        <div class="app-message-box-content">
            <div class="app-message-box-item">
                <clashcalc-assets-svg name="${iconName}" class="banner-icon"></clashcalc-assets-svg>
                <span class="banner-text">${escapeHTML(payload.text)}</span>
            </div>
        </div>
        ${actionHtml}
    `;
}
