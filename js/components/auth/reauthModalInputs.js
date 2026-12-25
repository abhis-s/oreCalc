/**
 * Event handling and orchestration for Step-Up Re-Authentication Modal.
 * Tier 4: Interaction Engine.
 */

import { translate } from '../../i18n/translator.js';
import { closeModalAnimated, openModal } from '../../utils/modalHistoryManager.js';
import { REAUTH_GRACE_ACTIVE_TOKEN } from '../../services/apiService.js';
import {
    fetchAccountDetails,
    getAuthenticatedUser,
    getCachedPasskeysCount,
    hasActiveReauthGrace
} from '../../services/authClientService.js';
import { cancelWebAuthnCeremony } from '../../services/authPasskeyClientService.js';
import {
    isWebAuthnReauthSupported,
    verifyReauthWithPasskey,
    verifyReauthWithPassword
} from '../../services/authReauthClientService.js';
import { togglePasswordVisibility } from './authModalDisplay.js';
import { notifyIfAccountBanned, resolveErrorMessage } from './authModalInputs.js';
import {
    renderReauthModalOptions,
    resetReauthModalState,
    setReauthPasswordFieldState,
    setReauthStatus,
    setReauthSubmittingState
} from './reauthModalDisplay.js';

/**
 * @typedef {{
 *   scope: string,
 *   resolve: (token: string | null) => void,
 *   isSubmitting: boolean
 * }} ActiveReauthSession
 */

/** @type {ActiveReauthSession | null} */
let activeReauthSession = null;

/**
 * Completes the currently open re-authentication session and optionally animates modal closure.
 *
 * @param {string | null} token
 * @param {{ closeDialog?: boolean }} [options={}]
 */
function settleActiveReauth(token = null, { closeDialog = true } = {}) {
    const pending = activeReauthSession;
    if (!pending) return;
    activeReauthSession = null;
    setReauthSubmittingState(false);

    if (closeDialog) {
        const modal = document.getElementById('reauth-modal');
        if (modal && !modal.classList.contains('closing')) {
            closeModalAnimated(modal, () => pending.resolve(token));
            return;
        }
    }
    pending.resolve(token);
}

/**
 * Handles password submission inside the step-up verification modal.
 *
 * @param {SubmitEvent} e
 */
async function handleReauthPasswordSubmit(e) {
    e.preventDefault();
    const session = activeReauthSession;
    if (!session || session.isSubmitting) return;

    const passwordInput = /** @type {HTMLInputElement | null} */ (document.getElementById('reauth-password-input'));
    const password = passwordInput?.value || '';

    if (!password) {
        setReauthPasswordFieldState('error', translate('auth.fieldRequired'), true);
        passwordInput?.focus();
        return;
    }

    setReauthPasswordFieldState('idle');
    setReauthStatus(translate('status.loading'), false);
    session.isSubmitting = true;
    setReauthSubmittingState(true);

    try {
        const result = await verifyReauthWithPassword(password, session.scope);
        if (activeReauthSession !== session) return;
        settleActiveReauth(result.reauthToken, { closeDialog: true });
    } catch (err) {
        if (activeReauthSession !== session) return;
        session.isSubmitting = false;
        setReauthSubmittingState(false);
        notifyIfAccountBanned(err);
        const msg = resolveErrorMessage(err);
        if (err?.message === 'invalidCurrentPassword' || err?.message === 'invalidCredentials') {
            setReauthPasswordFieldState('error', msg, true);
            setReauthStatus('');
            passwordInput?.focus();
            passwordInput?.select?.();
        } else {
            setReauthStatus(msg, true);
        }
    }
}

/**
 * Handles WebAuthn passkey verification click inside the step-up modal.
 */
async function handleReauthPasskeyClick() {
    const session = activeReauthSession;
    if (!session || session.isSubmitting) return;

    setReauthStatus(translate('status.loading'), false);
    session.isSubmitting = true;
    setReauthSubmittingState(true);

    try {
        const result = await verifyReauthWithPasskey(session.scope);
        if (activeReauthSession !== session) return;
        settleActiveReauth(result.reauthToken, { closeDialog: true });
    } catch (err) {
        if (activeReauthSession !== session) return;
        session.isSubmitting = false;
        setReauthSubmittingState(false);
        notifyIfAccountBanned(err);
        if (err?.message === 'passkeyCancelled') {
            setReauthStatus('');
        } else {
            setReauthStatus(resolveErrorMessage(err), true);
        }
    }
}

/**
 * Attaches one-time DOM listeners for the reusable step-up verification modal.
 */
function ensureReauthModalInitialized() {
    const modal = document.getElementById('reauth-modal');
    if (!modal || modal.dataset?.reauthInitialized === 'true') {
        return;
    }
    if (modal.dataset) {
        modal.dataset.reauthInitialized = 'true';
    }

    const cancelCurrentReauth = (closeDialog = true) => {
        cancelWebAuthnCeremony();
        settleActiveReauth(null, { closeDialog });
    };

    document.getElementById('close-reauth-modal-btn')?.addEventListener('click', () => {
        cancelCurrentReauth(true);
    });
    document.getElementById('cancel-reauth-modal-btn')?.addEventListener('click', () => {
        cancelCurrentReauth(true);
    });
    document.getElementById('cancel-reauth-passkey-btn')?.addEventListener('click', () => {
        cancelCurrentReauth(true);
    });

    modal.addEventListener('modalClosed', () => {
        cancelCurrentReauth(false);
    });
    modal.addEventListener('close', () => {
        cancelCurrentReauth(false);
    });

    const toggleBtn = document.getElementById('reauth-password-toggle-btn');
    toggleBtn?.addEventListener('click', () => {
        const input = /** @type {HTMLInputElement | null} */ (document.getElementById('reauth-password-input'));
        if (input) togglePasswordVisibility(input, toggleBtn);
    });

    const passwordInput = /** @type {HTMLInputElement | null} */ (document.getElementById('reauth-password-input'));
    passwordInput?.addEventListener('input', () => {
        setReauthStatus('');
        if (passwordInput.classList.contains('input-error')) {
            setReauthPasswordFieldState('idle');
        }
    });

    document.getElementById('reauth-passkey-btn')?.addEventListener('click', handleReauthPasskeyClick);
    document.getElementById('reauth-password-form')?.addEventListener('submit', handleReauthPasswordSubmit);
}

/**
 * Prompts the authenticated user to verify their identity using Passkey or Password
 * and resolves with a single-use scoped `reauthToken`, the session grace marker when
 * within the 5-minute window and permitted, or `null` if cancelled.
 *
 * @param {{ scope: string, descriptionKey?: string, hasPasskeys?: boolean | null, hasPassword?: boolean | null, skipGraceWindow?: boolean }} options
 * @returns {Promise<string | null>}
 */
export async function requestReauth({
    scope,
    descriptionKey = 'auth.reauth.defaultDesc',
    hasPasskeys = null,
    hasPassword = null,
    skipGraceWindow = false
}) {
    if (!skipGraceWindow && hasActiveReauthGrace()) {
        return REAUTH_GRACE_ACTIVE_TOKEN;
    }

    if (typeof document === 'undefined') return null;
    const modal = document.getElementById('reauth-modal');
    if (!modal) return null;

    let user = getAuthenticatedUser();
    if (!user) return null;

    let resolvedHasPasskeys = hasPasskeys;
    let resolvedHasPassword = hasPassword;

    if (resolvedHasPasskeys === null || (resolvedHasPassword === null && user.hasPassword === undefined)) {
        const knownCount = getCachedPasskeysCount();
        if (knownCount !== null && resolvedHasPasskeys === null) {
            resolvedHasPasskeys = knownCount > 0;
        }
        if (resolvedHasPasskeys === null || (resolvedHasPassword === null && user.hasPassword === undefined)) {
            const details = await fetchAccountDetails().catch(() => null);
            user = getAuthenticatedUser() || user;
            if (resolvedHasPasskeys === null && details) {
                resolvedHasPasskeys = (details.passkeysCount || 0) > 0;
            }
            if (resolvedHasPassword === null && details && typeof details.hasPassword === 'boolean') {
                resolvedHasPassword = details.hasPassword;
            }
        }
    }

    if (resolvedHasPassword === null) {
        resolvedHasPassword = user.hasPassword !== false;
    }

    const showPasskey = isWebAuthnReauthSupported() && resolvedHasPasskeys === true;
    const showPassword = resolvedHasPassword === true;

    if (activeReauthSession) {
        cancelWebAuthnCeremony();
        settleActiveReauth(null, { closeDialog: false });
    }

    ensureReauthModalInitialized();
    resetReauthModalState();

    const descriptionText = translate(descriptionKey) || translate('auth.reauth.defaultDesc');
    renderReauthModalOptions({
        descriptionText,
        username: user.username,
        showPasskey,
        showPassword
    });

    if (!showPasskey && !showPassword) {
        setReauthStatus(translate('apiErrors.passkeyNotSupported'), true);
    }

    return new Promise((resolve) => {
        activeReauthSession = {
            scope,
            resolve,
            isSubmitting: false
        };
        openModal(modal);
    });
}
