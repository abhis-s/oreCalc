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

const MS_PER_DAY = 86_400_000;
const STATUS_TONE_CLASSES = [
    'storage-status--ok',
    'storage-status--manual',
    'storage-status--info',
    'storage-status--warning',
    'storage-status--error'
];

/**
 * Resolves localized status payload and severity tone for the Stored Ores Auto Predict footer.
 *
 * @param {import('../../core/types.js').StoredOres | null | undefined} storedOres
 * @param {string} lang
 * @param {{ eligible?: boolean, showManualHint?: boolean }} options
 * @returns {{ visible: boolean, tone: 'ok' | 'manual' | 'info' | 'warning' | 'error', title: string, text: string, iconName: string, mode: 'edit' | 'setup', actionKey: string }}
 */
function resolveAutoPredictNotePayload(storedOres, lang, options) {
    const { eligible = true, showManualHint = false } = options;
    if (!eligible) {
        return { visible: false, tone: 'ok', title: '', text: '', iconName: '', mode: 'edit', actionKey: 'actions.manage' };
    }

    if (!storedOres?.autoPredict) {
        if (!showManualHint) {
            return { visible: false, tone: 'ok', title: '', text: '', iconName: '', mode: 'edit', actionKey: 'actions.manage' };
        }
        return {
            visible: true,
            tone: 'manual',
            title: translate('views.income.ores.autoPredictManualStatus'),
            text: '',
            iconName: '',
            mode: 'setup',
            actionKey: 'views.income.ores.autoPredictSetupAction'
        };
    }

    const autoState = storedOres.autoPredictState;
    if (!autoState || autoState.status === 'ok') {
        if (autoState?.softReminder === 'heavy_spend') {
            const spentText = formatOreSummary(autoState.softReminderSpent || autoState.lastSummary?.spent);
            return {
                visible: true,
                tone: 'info',
                title: translate('views.income.ores.autoPredictCheckBalanceTitle'),
                text: translate('views.income.ores.autoPredictHeavySpendNote', {
                    spent: spentText || translate('views.income.ores.short')
                }),
                iconName: 'timer',
                mode: 'edit',
                actionKey: 'actions.manage'
            };
        }

        const verifiedAt = Math.max(Number(autoState?.lastManualVerifiedAt) || 0, Number(storedOres?.lastUpdated) || 0);
        if (verifiedAt > 0 && (Date.now() - verifiedAt) > (AUTO_PREDICT_LIMITS.REMINDER_CHECKIN_DAYS * MS_PER_DAY)) {
            return {
                visible: true,
                tone: 'info',
                title: translate('views.income.ores.autoPredictCheckBalanceTitle'),
                text: translate('views.income.ores.autoPredictCheckinNote', {
                    days: formatNumber(AUTO_PREDICT_LIMITS.REMINDER_CHECKIN_DAYS)
                }),
                iconName: 'timer',
                mode: 'edit',
                actionKey: 'actions.manage'
            };
        }

        if (autoState?.lastPredictedAt) {
            const timeLabel = formatRelativeDateTime(autoState.lastPredictedAt, lang);
            return {
                visible: true,
                tone: 'ok',
                title: translate('views.income.ores.autoPredictActiveWithTimeNote', { time: timeLabel }),
                text: '',
                iconName: '',
                mode: 'edit',
                actionKey: 'actions.manage'
            };
        }

        return {
            visible: true,
            tone: 'ok',
            title: translate('views.income.ores.autoPredictActiveNote'),
            text: '',
            iconName: '',
            mode: 'edit',
            actionKey: 'actions.manage'
        };
    }

    const reason = autoState.pausedReason;
    const details = autoState.pausedDetails || {};
    if (autoState.status === 'paused_stale_absence' || reason === 'stale_absence') {
        return {
            visible: true,
            tone: 'warning',
            title: translate('views.income.ores.autoPredictPausedTitle'),
            text: translate('views.income.ores.autoPredictPausedAbsence', {
                days: formatNumber(Number(details.daysAway) || AUTO_PREDICT_LIMITS.MAX_SYNC_GAP_DAYS)
            }),
            iconName: 'warning',
            mode: 'edit',
            actionKey: 'actions.manage'
        };
    }
    if (autoState.status === 'paused_drift' || reason === 'drift') {
        return {
            visible: true,
            tone: 'warning',
            title: translate('views.income.ores.autoPredictPausedTitle'),
            text: translate('views.income.ores.autoPredictPausedDrift', {
                days: formatNumber(Number(details.daysAway) || AUTO_PREDICT_LIMITS.MAX_UNVERIFIED_DAYS)
            }),
            iconName: 'warning',
            mode: 'edit',
            actionKey: 'actions.manage'
        };
    }
    if (reason === 'spend_cap_exceeded') {
        return {
            visible: true,
            tone: 'warning',
            title: translate('views.income.ores.autoPredictPausedCapTitle'),
            text: translate('views.income.ores.autoPredictPausedSpendCap', {
                spent: formatOreSummary(details.spent) || translate('views.income.ores.short')
            }),
            iconName: 'warning',
            mode: 'edit',
            actionKey: 'actions.manage'
        };
    }
    if (reason === 'unaccounted_spend') {
        return {
            visible: true,
            tone: 'error',
            title: translate('views.income.ores.autoPredictBalanceMismatchTitle'),
            text: translate('views.income.ores.autoPredictPausedUnaccounted', {
                spent: formatOreSummary(details.spent) || translate('views.income.ores.short')
            }),
            iconName: 'error',
            mode: 'edit',
            actionKey: 'actions.manage'
        };
    }
    return {
        visible: true,
        tone: 'error',
        title: translate('views.income.ores.autoPredictAnomalyTitle'),
        text: translate('views.income.ores.autoPredictPausedAnomaly'),
        iconName: 'error',
        mode: 'edit',
        actionKey: 'actions.manage'
    };
}

/**
 * Renders the Auto Predict status footer into a target .storage-status container.
 *
 * @param {HTMLElement | null | undefined} containerEl
 * @param {import('../../core/types.js').StoredOres | null | undefined} storedOres
 * @param {{ lang?: string, showConfigureAction?: boolean, eligible?: boolean, showManualHint?: boolean }} [options={}]
 */
export function renderAutoPredictStatusNote(containerEl, storedOres, options = {}) {
    if (!containerEl) return;

    const { lang = 'en', showConfigureAction = false, eligible = true, showManualHint = false } = options;
    const payload = resolveAutoPredictNotePayload(storedOres, lang, { eligible, showManualHint });
    containerEl.classList.remove(...STATUS_TONE_CLASSES);

    if (!payload.visible) {
        containerEl.hidden = true;
        containerEl.replaceChildren();
        return;
    }

    containerEl.hidden = false;
    containerEl.classList.add(`storage-status--${payload.tone}`);

    const showAction = payload.mode === 'setup' ? true : showConfigureAction;
    const actionHtml = showAction
        ? `<button type="button" class="storage-status__action" data-action="open-auto-predict-setup" data-mode="${payload.mode}">${escapeHTML(translate(payload.actionKey))}</button>`
        : '';

    if (payload.tone === 'ok' || payload.tone === 'manual') {
        containerEl.innerHTML = `
            <div class="storage-status__row">
                <div class="storage-status__body">
                    <span class="storage-status__dot" aria-hidden="true"></span>
                    <span class="storage-status__title">${escapeHTML(payload.title)}</span>
                </div>
                ${actionHtml}
            </div>
        `;
        return;
    }

    containerEl.innerHTML = `
        <div class="storage-status__row">
            <div class="storage-status__lead">
                <clashcalc-assets-svg name="${payload.iconName}" class="storage-status__icon"></clashcalc-assets-svg>
                <div class="storage-status__body">
                    <div class="storage-status__title">${escapeHTML(payload.title)}</div>
                    <div class="storage-status__text">${escapeHTML(payload.text)}</div>
                </div>
            </div>
            ${actionHtml}
        </div>
    `;
}
