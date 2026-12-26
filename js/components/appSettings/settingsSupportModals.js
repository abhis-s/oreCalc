import { setTranslatedText, translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';
import { getActiveUserId } from '../../core/storageKeys.js';

import { logger } from '../../utils/logger.js';
import { closeModalAnimated, openModal } from '../../utils/modalHistoryManager.js';
import { getAppLastUpdatedDateFormatted } from '../../utils/dateUtils.js';
import { getRunningAppVersion } from '../../utils/versionUtils.js';

import { openPrivacyModal } from './settingsLegalModals.js';
import { submitSupportRequest } from '../../services/apiService.js';
import { syncStatusPageLinks } from '../common/appSettingsManager.js';
import { applyPendingUpdateOrHardReload, getPwaUpdateState, isPwaReloadInProgress } from '../../services/pwaService.js';
import { showAlert } from '../../ui/noticeModal.js';

/** @typedef {'bug' | 'feedback' | 'contact'} SupportMode */

const SUPPORT_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SUPPORT_MAX_EMAIL_LENGTH = 100;
const SUPPORT_MAX_MESSAGE_LENGTH = 5000;

/**
 * Canonical configuration for each mode of the unified Support modal.
 * @type {Readonly<Record<SupportMode, Readonly<{
 *   titleKey: string,
 *   emailLabelKey: string,
 *   emailLabelArgs?: Record<string, string>,
 *   emailRequired: boolean,
 *   emailErrorKey: string,
 *   messageLabelKey: string,
 *   messagePlaceholderKey: string,
 *   messageMinLength: number,
 *   messageErrorKey: string,
 *   submitLabelKey: string,
 *   successAlertKey: string,
 *   failureAlertKey: string,
 *   showDiagnostics: boolean
 * }>>>}
 */
const SUPPORT_MODES = Object.freeze({
    bug: Object.freeze({
        titleKey: 'views.settings.bugReport.title',
        emailLabelKey: 'app.withOptional',
        emailLabelArgs: Object.freeze({ label: '@views.settings.contact.emailLabel', optional: '@app.optional' }),
        emailRequired: false,
        emailErrorKey: 'errors.invalidEmail',
        messageLabelKey: 'views.settings.options.bugDescription',
        messagePlaceholderKey: 'views.settings.options.bugDescPlaceholder',
        messageMinLength: 20,
        messageErrorKey: 'errors.bugDescriptionRequired',
        submitLabelKey: 'actions.submit',
        successAlertKey: 'alerts.bugReportSuccess',
        failureAlertKey: 'alerts.bugReportFailure',
        showDiagnostics: true
    }),
    feedback: Object.freeze({
        titleKey: 'views.settings.feedback.title',
        emailLabelKey: 'app.withOptional',
        emailLabelArgs: Object.freeze({ label: '@views.settings.contact.emailLabel', optional: '@app.optional' }),
        emailRequired: false,
        emailErrorKey: 'errors.invalidEmail',
        messageLabelKey: 'views.settings.feedback.descLabel',
        messagePlaceholderKey: 'views.settings.feedback.descPlaceholder',
        messageMinLength: 10,
        messageErrorKey: 'errors.feedbackDescriptionRequired',
        submitLabelKey: 'actions.submit',
        successAlertKey: 'alerts.feedbackSuccess',
        failureAlertKey: 'alerts.feedbackFailure',
        showDiagnostics: false
    }),
    contact: Object.freeze({
        titleKey: 'views.settings.about.contact',
        emailLabelKey: 'views.settings.contact.emailLabel',
        emailLabelArgs: undefined,
        emailRequired: true,
        emailErrorKey: 'errors.contactEmailRequired',
        messageLabelKey: 'views.settings.contact.messageLabel',
        messagePlaceholderKey: 'views.settings.contact.messagePlaceholder',
        messageMinLength: 10,
        messageErrorKey: 'errors.contactMessageRequired',
        submitLabelKey: 'actions.sendMessage',
        successAlertKey: 'alerts.contactSuccess',
        failureAlertKey: 'alerts.contactFailure',
        showDiagnostics: false
    })
});

/** @type {readonly SupportMode[]} */
const SUPPORT_MODE_ORDER = Object.freeze(['feedback', 'bug', 'contact']);

/**
 * Normalizes an arbitrary mode value to a canonical SupportMode.
 * @param {string | null | undefined} mode
 * @returns {SupportMode}
 */
function normalizeSupportMode(mode) {
    return mode === 'bug' || mode === 'contact' ? mode : 'feedback';
}

/**
 * Sets or clears an inline validation error state for a form control.
 * @param {HTMLInputElement | HTMLTextAreaElement | null} input
 * @param {HTMLElement | null} errorEl
 * @param {string} message
 * @param {boolean} [shake=false]
 */
function setFieldError(input, errorEl, message, shake = false) {
    if (errorEl) {
        errorEl.textContent = message;
        errorEl.classList.toggle('show', Boolean(message));
    }
    if (!input) return;
    if (message) {
        input.classList.add('input-error');
        input.setAttribute('aria-invalid', 'true');
        if (shake) {
            input.classList.remove('shake');
            void input.offsetWidth;
            input.classList.add('shake');
        }
    } else {
        input.classList.remove('input-error');
        input.removeAttribute('aria-invalid');
    }
}

/**
 * Synchronizes the Service Worker troubleshoot box state with the centralized PWA update lifecycle.
 * @param {HTMLElement | null} [modal=document.getElementById('support-modal')]
 */
function syncTroubleshootUpdateState(modal = (typeof document !== 'undefined' ? document.getElementById('support-modal') : null)) {
    if (!modal || typeof document === 'undefined') return;
    const pwaState = getPwaUpdateState();
    const isInProgress = pwaState === 'downloading' || pwaState === 'installing';
    const hasPending = !isInProgress && (pwaState === 'waiting' || (typeof sessionStorage !== 'undefined' && Boolean(sessionStorage.getItem('clashCalc_updateDetectedAt'))));
    const reloadingNow = isPwaReloadInProgress();
    const box = document.getElementById('support-sw-troubleshoot-box');
    const titleEl = document.getElementById('support-sw-troubleshoot-title');
    const descEl = document.getElementById('support-sw-troubleshoot-desc');
    const iconEl = document.getElementById('support-reset-sw-icon');
    const labelEl = document.getElementById('support-reset-sw-label');
    const resetSwBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('support-reset-sw-btn'));

    if (!box || !titleEl || !descEl || !iconEl || !labelEl) return;

    box.classList.toggle('has-update', hasPending);
    box.classList.toggle('is-downloading', isInProgress);

    if (hasPending) {
        setTranslatedText(titleEl, 'views.settings.bugReport.updateAvailableTitle');
        setTranslatedText(descEl, 'views.settings.bugReport.updateAvailableDesc');
        iconEl.setAttribute('name', 'update');
        setTranslatedText(labelEl, 'views.settings.bugReport.updateNowLabel');
        if (resetSwBtn) resetSwBtn.disabled = reloadingNow;
    } else if (isInProgress) {
        setTranslatedText(titleEl, 'status.updateAvailable');
        setTranslatedText(descEl, 'status.updateDownloading');
        iconEl.setAttribute('name', 'update');
        setTranslatedText(labelEl, pwaState === 'installing' ? 'status.installing' : 'status.downloading');
        if (resetSwBtn) resetSwBtn.disabled = true;
    } else {
        setTranslatedText(titleEl, 'views.settings.bugReport.appNotUpdatingTitle');
        setTranslatedText(descEl, 'views.settings.bugReport.swDesc');
        iconEl.setAttribute('name', 'sync');
        setTranslatedText(labelEl, 'views.settings.bugReport.forceUpdateLabel');
        if (resetSwBtn) resetSwBtn.disabled = reloadingNow;
    }
}

/**
 * Updates the "Last Updated" label in the Service Worker troubleshoot box.
 */
function syncLastUpdatedText() {
    const lastUpdatedEl = document.getElementById('support-last-updated-text');
    if (!lastUpdatedEl) return;
    const currentLang = state.uiSettings?.language || 'en';
    const formattedDate = getAppLastUpdatedDateFormatted(currentLang);
    setTranslatedText(lastUpdatedEl, 'views.settings.bugReport.desc', { date: formattedDate });
}

/**
 * Attaches click handlers to localized privacy policy links inside the support modal.
 * @param {HTMLElement} modal
 */
function bindPrivacyLinks(modal) {
    const privacyLinks = modal.querySelectorAll('#bug-report-privacy-link, #feedback-privacy-link, #contact-privacy-link');
    privacyLinks.forEach((link) => {
        /** @type {HTMLElement} */ (link).onclick = (e) => {
            e.preventDefault();
            openPrivacyModal();
        };
    });
}

/**
 * Opens the unified Support modal dialog (Bug Report, Feedback, or Contact).
 * @param {SupportMode} [initialMode='bug'] - The initial tab mode to display.
 * @param {Record<string, any>} [options={}] - Optional modal display configuration.
 */
export function openSupportModal(initialMode = 'feedback', options = {}) {
    const modal = document.getElementById('support-modal');
    if (!modal) return;

    const modalTitle = document.getElementById('support-modal-title');
    const form = /** @type {HTMLFormElement | null} */ (document.getElementById('support-form'));
    const emailLabel = document.getElementById('support-email-label');
    const emailRequiredMark = document.getElementById('support-email-required');
    const emailInput = /** @type {HTMLInputElement | null} */ (document.getElementById('support-email'));
    const emailError = document.getElementById('support-email-error');
    const messageLabel = document.getElementById('support-message-label');
    const messageInput = /** @type {HTMLTextAreaElement | null} */ (document.getElementById('support-message'));
    const messageError = document.getElementById('support-message-error');
    const charCount = document.getElementById('support-char-count');
    const attachGroup = document.getElementById('support-attach-group');
    const attachCheckbox = /** @type {HTMLInputElement | null} */ (document.getElementById('support-attach-checkbox'));
    const troubleshootBox = /** @type {HTMLDetailsElement | null} */ (document.getElementById('support-sw-troubleshoot-box'));
    const submitBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('submit-support-btn'));
    const closeHeaderBtn = document.getElementById('close-support-modal-btn');
    const cancelBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('cancel-support-modal-btn'));
    const resetSwBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('support-reset-sw-btn'));

    /** @type {Record<SupportMode, HTMLButtonElement | null>} */
    const tabs = {
        bug: /** @type {HTMLButtonElement | null} */ (document.getElementById('support-tab-bug')),
        feedback: /** @type {HTMLButtonElement | null} */ (document.getElementById('support-tab-feedback')),
        contact: /** @type {HTMLButtonElement | null} */ (document.getElementById('support-tab-contact'))
    };
    /** @type {Record<SupportMode, HTMLElement | null>} */
    const infoPanels = {
        bug: document.getElementById('support-info-bug'),
        feedback: document.getElementById('support-info-feedback'),
        contact: document.getElementById('support-info-contact')
    };
    /** @type {Record<SupportMode, HTMLElement | null>} */
    const privacyPanels = {
        bug: document.getElementById('support-privacy-bug'),
        feedback: document.getElementById('support-privacy-feedback'),
        contact: document.getElementById('support-privacy-contact')
    };

    /** @type {SupportMode} */
    let currentMode = normalizeSupportMode(initialMode);
    let emailEdited = false;
    let messageEdited = false;

    const getModeConfig = () => SUPPORT_MODES[currentMode];

    /**
     * Validates the email input against the active mode rules.
     * @param {boolean} [shake=false]
     * @returns {boolean}
     */
    const validateEmail = (shake = false) => {
        const config = getModeConfig();
        const email = emailInput ? emailInput.value.trim() : '';
        const missingRequired = config.emailRequired && !email;
        const malformed = Boolean(email) && (email.length > SUPPORT_MAX_EMAIL_LENGTH || !SUPPORT_EMAIL_REGEX.test(email));
        if (missingRequired || malformed) {
            setFieldError(emailInput, emailError, translate(config.emailErrorKey), shake);
            return false;
        }
        setFieldError(emailInput, emailError, '');
        return true;
    };

    /**
     * Validates the message textarea against the active mode rules.
     * @param {boolean} [shake=false]
     * @returns {boolean}
     */
    const validateMessage = (shake = false) => {
        const config = getModeConfig();
        const message = messageInput ? messageInput.value.trim() : '';
        if (message.length < config.messageMinLength) {
            setFieldError(messageInput, messageError, translate(config.messageErrorKey), shake);
            return false;
        }
        setFieldError(messageInput, messageError, '');
        return true;
    };

    /**
     * Switches the active mode while preserving any text already entered.
     * @param {SupportMode} mode
     */
    const setSupportMode = (mode) => {
        currentMode = normalizeSupportMode(mode);
        const config = getModeConfig();

        for (const modeKey of SUPPORT_MODE_ORDER) {
            const isActive = modeKey === currentMode;
            const tab = tabs[modeKey];
            if (tab) {
                tab.classList.toggle('is-active', isActive);
                tab.setAttribute('aria-selected', String(isActive));
                tab.setAttribute('tabindex', isActive ? '0' : '-1');
            }
            const infoPanel = infoPanels[modeKey];
            if (infoPanel) infoPanel.inert = !isActive;
            const privacyPanel = privacyPanels[modeKey];
            if (privacyPanel) privacyPanel.inert = !isActive;
        }

        if (modalTitle) setTranslatedText(modalTitle, config.titleKey);
        if (form) form.setAttribute('aria-labelledby', `support-tab-${currentMode}`);
        if (emailLabel) setTranslatedText(emailLabel, config.emailLabelKey, config.emailLabelArgs);
        if (emailRequiredMark) emailRequiredMark.hidden = !config.emailRequired;
        if (emailInput) emailInput.required = config.emailRequired;
        if (messageLabel) setTranslatedText(messageLabel, config.messageLabelKey);
        if (messageInput) {
            messageInput.minLength = config.messageMinLength;
            messageInput.placeholder = translate(config.messagePlaceholderKey);
            messageInput.setAttribute('data-i18n-placeholder', config.messagePlaceholderKey);
        }
        if (attachGroup) attachGroup.hidden = !config.showDiagnostics;
        if (submitBtn) setTranslatedText(submitBtn, config.submitLabelKey);

        setFieldError(emailInput, emailError, '');
        setFieldError(messageInput, messageError, '');
    };

    SUPPORT_MODE_ORDER.forEach((modeKey, index) => {
        const tab = tabs[modeKey];
        if (!tab) return;
        tab.onclick = (e) => {
            e.preventDefault();
            setSupportMode(modeKey);
        };
        tab.onkeydown = (e) => {
            let nextIndex = -1;
            if (e.key === 'ArrowRight') nextIndex = (index + 1) % SUPPORT_MODE_ORDER.length;
            else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + SUPPORT_MODE_ORDER.length) % SUPPORT_MODE_ORDER.length;
            else if (e.key === 'Home') nextIndex = 0;
            else if (e.key === 'End') nextIndex = SUPPORT_MODE_ORDER.length - 1;
            if (nextIndex === -1) return;
            e.preventDefault();
            const nextMode = SUPPORT_MODE_ORDER[nextIndex];
            setSupportMode(nextMode);
            tabs[nextMode]?.focus();
        };
    });

    if (emailInput) {
        emailInput.value = '';
        emailInput.oninput = () => {
            emailEdited = true;
            if (emailError?.classList.contains('show')) {
                setFieldError(emailInput, emailError, '');
            }
        };
        emailInput.onblur = () => {
            if (emailEdited) validateEmail();
        };
    }

    if (messageInput) {
        messageInput.value = '';
        messageInput.oninput = () => {
            messageEdited = true;
            if (charCount) {
                charCount.textContent = `${messageInput.value.length}/${SUPPORT_MAX_MESSAGE_LENGTH}`;
            }
            if (messageError?.classList.contains('show') && messageInput.value.trim().length >= getModeConfig().messageMinLength) {
                setFieldError(messageInput, messageError, '');
            }
        };
        messageInput.onblur = () => {
            if (messageEdited) validateMessage();
        };
    }

    if (charCount) charCount.textContent = `0/${SUPPORT_MAX_MESSAGE_LENGTH}`;
    if (attachCheckbox) attachCheckbox.checked = true;
    if (troubleshootBox) troubleshootBox.open = false;

    setSupportMode(currentMode);

    const closeModal = () => {
        closeModalAnimated(modal);
    };

    if (closeHeaderBtn) {
        closeHeaderBtn.onclick = (e) => {
            e.preventDefault();
            closeModal();
        };
    }

    if (cancelBtn) {
        cancelBtn.onclick = (e) => {
            e.preventDefault();
            closeModal();
        };
    }

    if (resetSwBtn) {
        resetSwBtn.onclick = async (e) => {
            e.preventDefault();
            if (resetSwBtn.disabled || isPwaReloadInProgress()) return;

            const pwaState = getPwaUpdateState();
            if (pwaState === 'downloading' || pwaState === 'installing') return;

            resetSwBtn.disabled = true;
            let didFail = false;
            try {
                await applyPendingUpdateOrHardReload();
            } catch (err) {
                didFail = true;
                logger.error('Failed to apply update or hard reload:', err);
            } finally {
                if (didFail) {
                    syncTroubleshootUpdateState(modal);
                } else {
                    setTimeout(() => {
                        syncTroubleshootUpdateState(modal);
                    }, 2500);
                }
            }
        };
    }

    if (form) {
        form.onsubmit = async (e) => {
            e.preventDefault();
            if (submitBtn?.disabled) return;

            const config = getModeConfig();
            const isEmailValid = validateEmail(true);
            const isMessageValid = validateMessage(true);

            if (!isEmailValid) {
                emailInput?.focus();
                return;
            }
            if (!isMessageValid) {
                messageInput?.focus();
                return;
            }

            const email = emailInput ? emailInput.value.trim() : '';
            const message = messageInput ? messageInput.value.trim() : '';
            const originalText = submitBtn ? submitBtn.textContent : '';

            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.textContent = translate('status.processing');
            }
            if (cancelBtn) cancelBtn.disabled = true;

            try {
                const currentUserId = getActiveUserId() || 'unknown';
                let attachedData = null;
                if (config.showDiagnostics && attachCheckbox?.checked) {
                    attachedData = {
                        ...structuredClone(state),
                        userId: currentUserId
                    };
                }

                await submitSupportRequest(email, message, attachedData, currentUserId, currentMode);
                closeModal();
                await showAlert(translate(config.successAlertKey), 'status.success');
            } catch (err) {
                logger.error('Error submitting support request:', err);
                let errMsg = translate(config.failureAlertKey);
                if (err.message && err.message.startsWith('apiErrors.')) {
                    errMsg = translate(err.message);
                } else if (err.message) {
                    errMsg = `${errMsg} (${err.message})`;
                }
                await showAlert(errMsg, 'status.error');
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = originalText;
                }
                if (cancelBtn) cancelBtn.disabled = false;
            }
        };
    }

    bindPrivacyLinks(modal);
    syncStatusPageLinks(modal);

    const versionEl = document.getElementById('support-sw-version-text');
    if (versionEl) {
        const rawVersion = getRunningAppVersion(state.appVersion || '3.3.0');
        versionEl.textContent = 'v' + String(rawVersion).replace(/^v/, '');
    }

    syncLastUpdatedText();
    syncTroubleshootUpdateState(modal);
    openModal(modal, options);
}

if (typeof document !== 'undefined') {
    const getOpenSupportModal = () => {
        const modal = /** @type {HTMLDialogElement | null} */ (document.getElementById('support-modal'));
        return modal && 'open' in modal && modal.open ? modal : null;
    };

    document.addEventListener('app:update-pending', () => {
        const modal = getOpenSupportModal();
        if (modal) syncTroubleshootUpdateState(modal);
    });

    document.addEventListener('app:pwa-update-state', () => {
        const modal = getOpenSupportModal();
        if (modal) syncTroubleshootUpdateState(modal);
    });

    document.addEventListener('app:translate', () => {
        const modal = getOpenSupportModal();
        if (!modal) return;
        syncTroubleshootUpdateState(modal);
        bindPrivacyLinks(modal);
        syncStatusPageLinks(modal);
        syncLastUpdatedText();
    });
}
