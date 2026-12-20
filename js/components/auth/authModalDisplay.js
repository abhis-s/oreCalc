/**
 * Pure DOM rendering and display operations for the Authentication Modal.
 * Tier 4: UI Renderer (Zero event listeners, pure DOM manipulation).
 */

import { translate } from '../../i18n/translator.js';

/**
 * Updates inline validation state, hint text, and shake animation for an auth form input.
 *
 * @param {string} inputId
 * @param {'error'|'idle'} state
 * @param {string} [message='']
 * @param {boolean} [animate=false]
 */
export function setAuthFieldState(inputId, state, message = '', animate = false) {
    const input = /** @type {HTMLInputElement|null} */ (document.getElementById(inputId));
    const hint = document.getElementById(`${inputId}-hint`);
    const wrapper = input?.closest('.input-with-icon');

    if (hint) {
        hint.textContent = state === 'error' ? message : '';
        hint.classList.toggle('is-error', state === 'error');
    }

    if (!input) return;

    input.classList.toggle('input-error', state === 'error');

    if (state === 'error') {
        input.setAttribute('aria-invalid', 'true');
        if (animate && wrapper) {
            wrapper.classList.remove('shake');
            void /** @type {HTMLElement} */ (wrapper).offsetWidth;
            wrapper.classList.add('shake');
        }
    } else {
        input.removeAttribute('aria-invalid');
        wrapper?.classList.remove('shake');
    }
}

/**
 * Clears inline validation states across all auth modal inputs.
 */
export function clearAuthFieldStates() {
    [
        'auth-signin-username',
        'auth-signin-password',
        'auth-register-username',
        'auth-register-password'
    ].forEach((id) => setAuthFieldState(id, 'idle'));
}

/**
 * Copies credential field values between Sign In and Create Account views when switching tabs.
 *
 * @param {'signin'|'register'} fromMode
 * @param {'signin'|'register'} toMode
 */
function syncAuthCredentialsAcrossModes(fromMode, toMode) {
    if (fromMode === toMode) return;

    const signinUser = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-signin-username'));
    const signinPass = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-signin-password'));
    const regUser = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-register-username'));
    const regFormUser = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-register-form-username'));
    const regPass = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-register-password'));

    if (fromMode === 'signin' && toMode === 'register') {
        if (signinUser && regUser) {
            regUser.value = signinUser.value;
            if (regFormUser) regFormUser.value = signinUser.value;
        }
        if (signinPass && regPass) {
            regPass.value = signinPass.value;
        }
    } else if (fromMode === 'register' && toMode === 'signin') {
        if (regUser && signinUser) {
            signinUser.value = regUser.value;
        }
        if (regPass && signinPass) {
            signinPass.value = regPass.value;
        }
    }
}

/**
 * Switches the active tab view between Sign In and Register.
 *
 * @param {'signin'|'register'} mode
 */
export function setAuthMode(mode) {
    const titleEl = document.getElementById('auth-modal-title');
    const tabSignin = document.getElementById('auth-tab-signin');
    const tabRegister = document.getElementById('auth-tab-register');
    const viewSignin = document.getElementById('auth-signin-view');
    const viewRegister = document.getElementById('auth-register-view');

    const wasRegister = Boolean(
        tabRegister?.classList?.contains('is-active') ||
        (viewRegister && !viewRegister.inert)
    );
    const wasSignin = Boolean(
        tabSignin?.classList?.contains('is-active') ||
        (viewSignin && !viewSignin.inert)
    );
    const previousMode = wasRegister && !wasSignin ? 'register' : (wasSignin && !wasRegister ? 'signin' : mode);
    syncAuthCredentialsAcrossModes(previousMode, mode);
    if (previousMode !== mode) {
        clearAuthFieldStates();
        setSignInStatus('');
        setRegisterStatus('');
    }

    if (mode === 'register') {
        tabRegister?.classList.add('is-active');
        tabRegister?.setAttribute('aria-selected', 'true');
        tabRegister?.setAttribute('tabindex', '0');
        tabSignin?.classList.remove('is-active');
        tabSignin?.setAttribute('aria-selected', 'false');
        tabSignin?.setAttribute('tabindex', '-1');
        if (viewRegister) viewRegister.inert = false;
        if (viewSignin) viewSignin.inert = true;
        if (titleEl) titleEl.textContent = translate('auth.createAccount');
    } else {
        tabSignin?.classList.add('is-active');
        tabSignin?.setAttribute('aria-selected', 'true');
        tabSignin?.setAttribute('tabindex', '0');
        tabRegister?.classList.remove('is-active');
        tabRegister?.setAttribute('aria-selected', 'false');
        tabRegister?.setAttribute('tabindex', '-1');
        if (viewSignin) viewSignin.inert = false;
        if (viewRegister) viewRegister.inert = true;
        if (titleEl) titleEl.textContent = translate('auth.signInToAccount');
    }
}

/**
 * Sets the status message for the sign in form.
 *
 * @param {string} text - Message text.
 * @param {boolean} [isError=false] - Whether message represents an error.
 */
export function setSignInStatus(text, isError = false) {
    const el = document.getElementById('auth-signin-status');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('error', isError);
    el.classList.toggle('success', !isError && Boolean(text));
}

/**
 * Sets the status message for the register form.
 *
 * @param {string} text - Message text.
 * @param {boolean} [isError=false] - Whether message represents an error.
 */
export function setRegisterStatus(text, isError = false) {
    const el = document.getElementById('auth-register-status');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('error', isError);
    el.classList.toggle('success', !isError && Boolean(text));
}

/**
 * Toggles visibility between password masking and plaintext.
 *
 * @param {HTMLInputElement} inputEl
 * @param {HTMLElement} toggleBtn
 */
export function togglePasswordVisibility(inputEl, toggleBtn) {
    if (!inputEl) return;
    const isPassword = inputEl.type === 'password';
    inputEl.type = isPassword ? 'text' : 'password';

    const onIcon = toggleBtn.querySelector('.icon-vis-on');
    const offIcon = toggleBtn.querySelector('.icon-vis-off');
    if (onIcon && offIcon) {
        onIcon.classList.toggle('is-hidden', isPassword);
        offIcon.classList.toggle('is-hidden', !isPassword);
    }
}

/**
 * Clears form inputs and status messages.
 */
export function resetAuthModalState() {
    clearAuthFieldStates();
    setSignInStatus('');
    setRegisterStatus('');

    const signinUser = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-signin-username'));
    const signinPass = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-signin-password'));
    const regUser = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-register-username'));
    const regFormUser = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-register-form-username'));
    const regPass = /** @type {HTMLInputElement|null} */ (document.getElementById('auth-register-password'));

    if (signinUser) signinUser.value = '';
    if (signinPass) {
        signinPass.value = '';
        signinPass.type = 'password';
    }
    if (regUser) regUser.value = '';
    if (regFormUser) regFormUser.value = '';
    if (regPass) {
        regPass.value = '';
        regPass.type = 'password';
    }

    const toggleBtns = document.querySelectorAll('.password-toggle-btn');
    toggleBtns.forEach(btn => {
        btn.querySelector('.icon-vis-on')?.classList.remove('is-hidden');
        btn.querySelector('.icon-vis-off')?.classList.add('is-hidden');
    });

    setAuthMode('signin');
}
