/**
 * Pure DOM rendering and state updates for Step-Up Re-Authentication Modal.
 * Tier 4: UI Renderer (Zero event listeners, zero state mutations).
 */

/**
 * Configures the step-up modal visibility sections and prompt copy.
 *
 * @param {{ descriptionText: string, username: string, showPasskey: boolean, showPassword: boolean }} options
 */
export function renderReauthModalOptions({ descriptionText, username, showPasskey, showPassword }) {
    const descEl = document.getElementById('reauth-modal-desc');
    const usernameInput = /** @type {HTMLInputElement | null} */ (document.getElementById('reauth-username-hidden'));
    const passkeySection = document.getElementById('reauth-passkey-section');
    const passkeyBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('reauth-passkey-btn'));
    const divider = document.getElementById('reauth-divider');
    const passwordForm = document.getElementById('reauth-password-form');
    const passwordInput = /** @type {HTMLInputElement | null} */ (document.getElementById('reauth-password-input'));
    const passkeyOnlyActions = document.getElementById('reauth-passkey-only-actions');

    if (descEl) {
        descEl.textContent = descriptionText;
    }
    if (usernameInput) {
        usernameInput.value = username || '';
    }

    if (passkeySection) {
        passkeySection.hidden = !showPasskey;
    }
    if (divider) {
        divider.hidden = !(showPasskey && showPassword);
    }
    if (passwordForm) {
        passwordForm.hidden = !showPassword;
    }
    if (passkeyOnlyActions) {
        passkeyOnlyActions.hidden = showPassword;
    }

    if (passkeyBtn) {
        if (showPasskey) {
            passkeyBtn.setAttribute('data-modal-autofocus', '');
            passkeyBtn.disabled = false;
        } else {
            passkeyBtn.removeAttribute('data-modal-autofocus');
        }
    }

    if (passwordInput) {
        if (!showPasskey && showPassword) {
            passwordInput.setAttribute('data-modal-autofocus', '');
        } else {
            passwordInput.removeAttribute('data-modal-autofocus');
        }
    }
}

/**
 * Updates inline validation state, hint text, and shake animation for the step-up password input.
 *
 * @param {'error' | 'idle'} state
 * @param {string} [message='']
 * @param {boolean} [animate=false]
 */
export function setReauthPasswordFieldState(state, message = '', animate = false) {
    const input = /** @type {HTMLInputElement | null} */ (document.getElementById('reauth-password-input'));
    const hint = document.getElementById('reauth-password-hint');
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
 * Updates the status message banner at the bottom of the step-up modal.
 *
 * @param {string} text
 * @param {boolean} [isError=false]
 */
export function setReauthStatus(text, isError = false) {
    const el = document.getElementById('reauth-status');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('error', isError);
    el.classList.toggle('success', !isError && Boolean(text));
}

/**
 * Enables or disables step-up action buttons while a verification request is in flight.
 *
 * @param {boolean} submitting
 */
export function setReauthSubmittingState(submitting) {
    const passkeyBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('reauth-passkey-btn'));
    const submitBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('reauth-password-submit-btn'));

    if (passkeyBtn) passkeyBtn.disabled = submitting;
    if (submitBtn) submitBtn.disabled = submitting;
}

/**
 * Resets password input, visibility icons, inline errors, and status banner in the step-up modal.
 */
export function resetReauthModalState() {
    const passwordInput = /** @type {HTMLInputElement | null} */ (document.getElementById('reauth-password-input'));
    const toggleBtn = document.getElementById('reauth-password-toggle-btn');

    if (passwordInput) {
        passwordInput.value = '';
        passwordInput.type = 'password';
    }
    if (toggleBtn) {
        toggleBtn.querySelector('.icon-vis-on')?.classList.remove('is-hidden');
        toggleBtn.querySelector('.icon-vis-off')?.classList.add('is-hidden');
    }

    setReauthPasswordFieldState('idle');
    setReauthStatus('');
    setReauthSubmittingState(false);
}
