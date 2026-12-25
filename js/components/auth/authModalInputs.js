/**
 * Event handling, form validation, and gesture engine for Authentication Modal.
 * Tier 4: Interaction Engine.
 */

import { translate } from '../../i18n/translator.js';
import { openModal, closeModalAnimated } from '../../utils/modalHistoryManager.js';
import {
    loginWithPassword,
    registerWithPassword
} from '../../services/authClientService.js';
import {
    authenticateWithPasskeyAutofill,
    cancelWebAuthnCeremony,
    loginWithPasskey,
    registerWithPasskey
} from '../../services/authPasskeyClientService.js';
import { initializeAppData, triggerCloudSave } from '../../services/cloudSaveService.js';
import { cancelCloudSaveTimer } from '../../core/stateManager.js';
import { syncPlayerTagToUrl } from '../../core/playerUrlRouter.js';
import { getLanguageFromPath } from '../../core/languageRouter.js';
import { showAddPlayerModal } from '../player/playerModalInputs.js';
import { initializeState, state } from '../../core/state.js';
import { saveState } from '../../core/localStorageManager.js';
import { cleanupOrphanedPlayerPartitions } from '../../core/stateCleanup.js';
import { CANONICAL_PLAYER_TAGS_KEY, PLAYER_TAGS_KEY, getStorageItem, normalizePlayerTag } from '../../core/storageKeys.js';
import { safeJsonParse } from '../../utils/jsonUtils.js';
import {
    setAuthMode,
    setAuthFieldState,
    clearAuthFieldStates,
    setSignInStatus,
    setRegisterStatus,
    togglePasswordVisibility,
    resetAuthModalState
} from './authModalDisplay.js';
import { fetchTurnstileConfig } from '../../services/turnstileClientService.js';
import {
    getSigninToken,
    getRegisterToken,
    cleanupTurnstileWidgets,
    ensureTurnstileWidget,
    resetSigninTurnstile,
    resetRegisterTurnstile
} from './authModalTurnstile.js';

const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,20}$/;
let isSubmitting = false;
let pendingAuthModalOptions = { issuePairReauth: false };

/**
 * Adopts synced account state, synchronizes active URL parameters, and notifies
 * application subsystems via event emission.
 *
 * @param {any} syncedState
 */
async function applySyncedAccountState(syncedState) {
    const activeLanguage = getLanguageFromPath() || state.uiSettings?.language || 'en';
    initializeState(syncedState || null);
    if (activeLanguage) {
        state.uiSettings.language = activeLanguage;
    }
    saveState(state, true);
    cleanupOrphanedPlayerPartitions(state);

    const activeTag = state.savedPlayerTags?.find(t => t && normalizePlayerTag(t) !== 'DEFAULT0') || null;
    syncPlayerTagToUrl(activeTag);

    if (typeof document !== 'undefined') {
        document.dispatchEvent(new CustomEvent('app:accountSynced', { detail: { syncedState: state } }));
        document.dispatchEvent(new CustomEvent('app:playerDropdownSync'));
    }
}

/**
 * Initiates WebAuthn conditional mediation (passkey autofill) if supported.
 */
async function initConditionalAutofill() {
    try {
        const user = await authenticateWithPasskeyAutofill({
            issuePairReauth: pendingAuthModalOptions.issuePairReauth
        });
        if (user) {
            cancelCloudSaveTimer();
            const modal = document.getElementById('auth-modal');
            if (modal) closeModalAnimated(modal);
            const syncedState = await initializeAppData();
            await applySyncedAccountState(syncedState);
        }
    } catch {
        // Silently ignore cancellation or abort
    }
}

/**
 * Dispatches the unified ban overlay event if an authentication error indicates suspension.
 *
 * @param {any} err
 */
export function notifyIfAccountBanned(err) {
    if (err?.message === 'accountBanned' || err?.message === 'apiErrors.accountBanned') {
        document.dispatchEvent(new CustomEvent('auth:account-banned', {
            detail: {
                bannedScope: err.bannedScope === 'uuid' ? 'uuid' : 'account',
                banReason: typeof err.banReason === 'string' ? err.banReason.trim() : '',
                bannedUserId: typeof err.bannedUserId === 'string' ? err.bannedUserId.trim() : ''
            }
        }));
    }
}

export function resolveErrorMessage(err) {
    if (!err) return translate('apiErrors.unknown');
    const msg = err.message || '';
    const isBanned = msg === 'accountBanned' || msg === 'apiErrors.accountBanned';
    if (isBanned) {
        const base = translate('apiErrors.accountBanned');
        const cleanReason = typeof err.banReason === 'string' ? err.banReason.trim() : '';
        return cleanReason
            ? `${base} ${translate('auth.accessSuspendedReasonLabel')}: ${cleanReason}`
            : base;
    }
    if (msg.startsWith('apiErrors.')) {
        return translate(msg);
    }
    const candidate = `apiErrors.${msg}`;
    const translated = translate(candidate);
    if (translated && translated !== candidate) {
        return translated;
    }
    return err.serverMessage || translate('apiErrors.unknown');
}

/**
 * Opens the Authentication Modal in the requested mode.
 *
 * @param {'signin'|'register'} [defaultMode='signin']
 * @param {{ issuePairReauth?: boolean }} [options={}]
 */
export function openAuthModal(defaultMode = 'signin', options = {}) {
    pendingAuthModalOptions = {
        issuePairReauth: Boolean(options?.issuePairReauth)
    };
    cleanupTurnstileWidgets();
    resetAuthModalState();
    setAuthMode(defaultMode);
    openModal('auth-modal');
    ensureTurnstileWidget(defaultMode);

    if (defaultMode === 'signin') {
        initConditionalAutofill();
    }
}

/**
 * Handles password login form submission.
 *
 * @param {SubmitEvent} e
 */
async function handleSignInSubmit(e) {
    e.preventDefault();
    if (isSubmitting) return;

    const usernameInput = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-signin-username'));
    const passwordInput = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-signin-password'));
    const username = usernameInput?.value?.trim() || '';
    const password = passwordInput?.value || '';

    let hasFieldError = false;
    if (!username) {
        setAuthFieldState('auth-signin-username', 'error', translate('auth.fieldRequired'), true);
        hasFieldError = true;
    }
    if (!password) {
        setAuthFieldState('auth-signin-password', 'error', translate('auth.fieldRequired'), true);
        hasFieldError = true;
    }
    if (hasFieldError) {
        if (!username) usernameInput?.focus();
        else passwordInput?.focus();
        return;
    }
    setSignInStatus('');

    const config = await fetchTurnstileConfig();
    const token = getSigninToken();
    if (config.enabled && config.siteKey && !token) {
        setSignInStatus(translate('apiErrors.captchaRequired') || 'Security check required. Please complete the CAPTCHA.', true);
        return;
    }

    isSubmitting = true;
    setSignInStatus(translate('status.loading'), false);

    try {
        cancelCloudSaveTimer();
        await loginWithPassword(username, password, token, {
            issuePairReauth: pendingAuthModalOptions.issuePairReauth
        });
        cleanupTurnstileWidgets();
        const modal = document.getElementById('auth-modal');
        if (modal) closeModalAnimated(modal);
        const syncedState = await initializeAppData();
        await applySyncedAccountState(syncedState);
    } catch (err) {
        notifyIfAccountBanned(err);
        setSignInStatus(resolveErrorMessage(err), true);
        resetSigninTurnstile();
    } finally {
        isSubmitting = false;
    }
}

/**
 * Handles passkey 1-tap sign-in click.
 */
async function handlePasskeyLoginClick() {
    if (isSubmitting) return;

    const usernameInput = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-signin-username'));
    const username = usernameInput?.value?.trim() || '';

    isSubmitting = true;
    setSignInStatus(translate('status.loading'), false);

    try {
        cancelCloudSaveTimer();
        await loginWithPasskey(username, {
            issuePairReauth: pendingAuthModalOptions.issuePairReauth
        });
        const modal = document.getElementById('auth-modal');
        if (modal) closeModalAnimated(modal);
        const syncedState = await initializeAppData();
        await applySyncedAccountState(syncedState);
    } catch (err) {
        notifyIfAccountBanned(err);
        if (err.message !== 'passkeyCancelled') {
            setSignInStatus(resolveErrorMessage(err), true);
        } else {
            setSignInStatus('');
        }
    } finally {
        isSubmitting = false;
    }
}

/**
 * Determines whether real player tags are currently stored in memory or on disk.
 *
 * @returns {boolean} True if at least one non-default tag exists.
 */
function hasSavedPlayerTags() {
    if (state.savedPlayerTags?.some(t => t && normalizePlayerTag(t) !== 'DEFAULT0')) {
        return true;
    }
    const rawTags = getStorageItem(CANONICAL_PLAYER_TAGS_KEY, PLAYER_TAGS_KEY);
    const parsed = safeJsonParse(rawTags, []);
    return Array.isArray(parsed) && parsed.some(t => t && normalizePlayerTag(t) !== 'DEFAULT0');
}

/**
 * Handles passkey account creation click.
 */
async function handlePasskeyRegisterClick() {
    if (isSubmitting) return;

    const usernameInput = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-register-username'));
    const username = usernameInput?.value?.trim() || '';

    if (!USERNAME_REGEX.test(username)) {
        setAuthFieldState('auth-register-username', 'error', translate('auth.usernameHintError'), true);
        usernameInput?.focus();
        return;
    }
    setRegisterStatus('');

    const config = await fetchTurnstileConfig();
    const token = getRegisterToken();
    if (config.enabled && config.siteKey && !token) {
        setRegisterStatus(translate('apiErrors.captchaRequired') || 'Security check required. Please complete the CAPTCHA.', true);
        return;
    }

    isSubmitting = true;
    setRegisterStatus(translate('status.loading'), false);

    try {
        const hadRealTags = hasSavedPlayerTags();
        await registerWithPasskey(username, '', token, {
            issuePairReauth: pendingAuthModalOptions.issuePairReauth
        });
        cleanupTurnstileWidgets();
        const modal = document.getElementById('auth-modal');
        if (modal) closeModalAnimated(modal);

        if (hadRealTags) {
            await triggerCloudSave({ silent: true });
        } else {
            showAddPlayerModal();
        }
    } catch (err) {
        notifyIfAccountBanned(err);
        if (err.message !== 'passkeyCancelled') {
            setRegisterStatus(resolveErrorMessage(err), true);
        } else {
            setRegisterStatus('');
        }
        resetRegisterTurnstile();
    } finally {
        isSubmitting = false;
    }
}

/**
 * Handles password account creation form submission.
 *
 * @param {SubmitEvent} e
 */
async function handlePasswordRegisterSubmit(e) {
    e.preventDefault();
    if (isSubmitting) return;

    const usernameInput = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-register-username'));
    const passwordInput = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-register-password'));
    const username = usernameInput?.value?.trim() || '';
    const password = passwordInput?.value || '';

    let hasFieldError = false;
    if (!USERNAME_REGEX.test(username)) {
        setAuthFieldState('auth-register-username', 'error', translate('auth.usernameHintError'), true);
        hasFieldError = true;
    }
    if (!password || password.length < 6 || password.length > 72) {
        setAuthFieldState('auth-register-password', 'error', translate('auth.passwordPlaceholder'), true);
        hasFieldError = true;
    }
    if (hasFieldError) {
        if (!USERNAME_REGEX.test(username)) usernameInput?.focus();
        else passwordInput?.focus();
        return;
    }
    setRegisterStatus('');

    const config = await fetchTurnstileConfig();
    const token = getRegisterToken();
    if (config.enabled && config.siteKey && !token) {
        setRegisterStatus(translate('apiErrors.captchaRequired') || 'Security check required. Please complete the CAPTCHA.', true);
        return;
    }

    isSubmitting = true;
    setRegisterStatus(translate('status.loading'), false);

    try {
        const hadRealTags = hasSavedPlayerTags();
        await registerWithPassword(username, password, token, {
            issuePairReauth: pendingAuthModalOptions.issuePairReauth
        });
        cleanupTurnstileWidgets();
        const modal = document.getElementById('auth-modal');
        if (modal) closeModalAnimated(modal);

        if (hadRealTags) {
            await triggerCloudSave({ silent: true });
        } else {
            showAddPlayerModal();
        }
    } catch (err) {
        notifyIfAccountBanned(err);
        setRegisterStatus(resolveErrorMessage(err), true);
        resetRegisterTurnstile();
    } finally {
        isSubmitting = false;
    }
}

/**
 * Initializes all event listeners for the authentication modal.
 */
export function initializeAuthModal() {
    const modal = document.getElementById('auth-modal');
    if (!modal || modal.dataset?.authInitialized === 'true') {
        return;
    }
    if (modal.dataset) {
        modal.dataset.authInitialized = 'true';
    }

    const closeBtn = document.getElementById('close-auth-modal-btn');
    closeBtn?.addEventListener('click', () => {
        cancelWebAuthnCeremony();
        cleanupTurnstileWidgets();
        closeModalAnimated(modal);
    });
    modal.addEventListener('close', () => {
        pendingAuthModalOptions = { issuePairReauth: false };
        cancelWebAuthnCeremony();
        cleanupTurnstileWidgets();
        clearAuthFieldStates();
    });

    // Live inline field validation & auto-clear on input
    const signinUsernameInput = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-signin-username'));
    const signinPasswordInput = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-signin-password'));
    const registerUsernameInput = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-register-username'));
    const registerFormUsername = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-register-form-username'));
    const registerPasswordInput = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-register-password'));

    const bindInlineValidation = (input, inputId, validateFn, clearStatusFn) => {
        if (!input) return;
        let touched = false;

        input.addEventListener('input', () => {
            touched = true;
            clearStatusFn('');
            if (input.classList.contains('input-error')) {
                setAuthFieldState(inputId, 'idle');
            }
        });

        input.addEventListener('blur', () => {
            if (!touched) return;
            const value = input.id.includes('password') ? input.value : input.value.trim();
            if (!value || validateFn(value)) {
                setAuthFieldState(inputId, 'idle');
                return;
            }
            const errorKey = inputId === 'auth-register-username'
                ? 'auth.usernameHintError'
                : (inputId === 'auth-register-password' ? 'auth.passwordPlaceholder' : 'auth.fieldRequired');
            setAuthFieldState(inputId, 'error', translate(errorKey));
        });
    };

    bindInlineValidation(signinUsernameInput, 'auth-signin-username', (v) => v.length > 0, setSignInStatus);
    bindInlineValidation(signinPasswordInput, 'auth-signin-password', (v) => v.length > 0, setSignInStatus);
    bindInlineValidation(registerUsernameInput, 'auth-register-username', (v) => USERNAME_REGEX.test(v), setRegisterStatus);
    bindInlineValidation(registerPasswordInput, 'auth-register-password', (v) => v.length >= 6 && v.length <= 72, setRegisterStatus);

    // Tab buttons
    const tabSignin = document.getElementById('auth-tab-signin');
    const tabRegister = document.getElementById('auth-tab-register');
    registerUsernameInput?.addEventListener('input', () => {
        if (registerFormUsername) {
            registerFormUsername.value = registerUsernameInput.value;
        }
    });
    const activateSigninTab = () => {
        if (tabSignin?.classList.contains('is-active')) return;
        setAuthMode('signin');
        ensureTurnstileWidget('signin');
        initConditionalAutofill();
    };
    const activateRegisterTab = () => {
        if (tabRegister?.classList.contains('is-active')) return;
        cancelWebAuthnCeremony();
        setAuthMode('register');
        if (registerUsernameInput && registerFormUsername) {
            registerFormUsername.value = registerUsernameInput.value;
        }
        ensureTurnstileWidget('register');
    };
    tabSignin?.addEventListener('click', activateSigninTab);
    tabRegister?.addEventListener('click', activateRegisterTab);
    [tabSignin, tabRegister].forEach((tab, index, list) => {
        tab?.addEventListener('keydown', (e) => {
            let nextIndex = -1;
            if (e.key === 'ArrowRight') nextIndex = (index + 1) % list.length;
            else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + list.length) % list.length;
            else if (e.key === 'Home') nextIndex = 0;
            else if (e.key === 'End') nextIndex = list.length - 1;
            if (nextIndex === -1) return;
            e.preventDefault();
            if (nextIndex === 0) activateSigninTab();
            else activateRegisterTab();
            list[nextIndex]?.focus();
        });
    });

    // Password peek buttons
    modal.querySelectorAll('.password-toggle-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const input = btn.parentElement?.querySelector('input');
            if (input) togglePasswordVisibility(input, /** @type {HTMLElement} */ (btn));
        });
    });

    // Form submits and passkey buttons
    const signinForm = document.getElementById('auth-signin-form');
    signinForm?.addEventListener('submit', handleSignInSubmit);

    const passkeyLoginBtn = document.getElementById('auth-passkey-login-btn');
    passkeyLoginBtn?.addEventListener('click', handlePasskeyLoginClick);

    const passkeyRegisterBtn = document.getElementById('auth-register-passkey-btn');
    passkeyRegisterBtn?.addEventListener('click', handlePasskeyRegisterClick);

    const registerPasswordForm = document.getElementById('auth-register-password-form');
    registerPasswordForm?.addEventListener('submit', handlePasswordRegisterSubmit);

    modal.addEventListener('click', (event) => {
        const target = /** @type {HTMLElement|null} */ (event.target);
        const termsLink = target?.closest('#auth-terms-link');
        const privacyLink = target?.closest('#auth-privacy-link');

        if (termsLink) {
            event.preventDefault();
            import('../appSettings/settingsLegalModals.js').then(m => m.openTermsOfUseModal());
            return;
        }

        if (privacyLink) {
            event.preventDefault();
            import('../appSettings/settingsLegalModals.js').then(m => m.openPrivacyModal());
        }
    });
}
