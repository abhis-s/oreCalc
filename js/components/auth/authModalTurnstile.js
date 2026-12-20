/**
 * Turnstile widget lifecycle and token management for the Authentication Modal.
 * Tier 4: Modal Sub-Controller Helper.
 */

import {
    fetchTurnstileConfig,
    renderTurnstileWidget,
    resetTurnstileWidget,
    removeTurnstileWidget
} from '../../services/turnstileClientService.js';

/** @type {string|null} */
let signinWidgetId = null;
/** @type {string|null} */
let registerWidgetId = null;
let signinToken = '';
let registerToken = '';

/**
 * Retrieves the current Turnstile token for the sign-in widget.
 *
 * @returns {string}
 */
export function getSigninToken() {
    if (typeof window !== 'undefined' && /** @type {any} */ (window).turnstile && signinWidgetId) {
        try {
            const res = /** @type {any} */ (window).turnstile.getResponse(signinWidgetId);
            if (res) return res;
        } catch {
            // Silently fall back to cached token
        }
    }
    return signinToken;
}

/**
 * Retrieves the current Turnstile token for the register widget.
 *
 * @returns {string}
 */
export function getRegisterToken() {
    if (typeof window !== 'undefined' && /** @type {any} */ (window).turnstile && registerWidgetId) {
        try {
            const res = /** @type {any} */ (window).turnstile.getResponse(registerWidgetId);
            if (res) return res;
        } catch {
            // Silently fall back to cached token
        }
    }
    return registerToken;
}

/**
 * Resets the active sign-in Turnstile widget and clears its cached token.
 */
export function resetSigninTurnstile() {
    resetTurnstileWidget(signinWidgetId);
    signinToken = '';
}

/**
 * Resets the active register Turnstile widget and clears its cached token.
 */
export function resetRegisterTurnstile() {
    resetTurnstileWidget(registerWidgetId);
    registerToken = '';
}

/**
 * Unmounts and cleans up all active Turnstile widgets.
 */
export function cleanupTurnstileWidgets() {
    if (signinWidgetId) {
        removeTurnstileWidget(signinWidgetId);
        signinWidgetId = null;
    }
    if (registerWidgetId) {
        removeTurnstileWidget(registerWidgetId);
        registerWidgetId = null;
    }
    signinToken = '';
    registerToken = '';
    const signinContainer = document.getElementById('auth-signin-turnstile');
    if (signinContainer) signinContainer.replaceChildren();
    const registerContainer = document.getElementById('auth-register-turnstile');
    if (registerContainer) registerContainer.replaceChildren();
}

/**
 * Ensures Turnstile widget is rendered for the specified mode if enabled.
 *
 * @param {'signin'|'register'} mode
 */
export async function ensureTurnstileWidget(mode) {
    try {
        const config = await fetchTurnstileConfig();
        if (!config.enabled || !config.siteKey) {
            return;
        }

        if (mode === 'signin') {
            const container = document.getElementById('auth-signin-turnstile');
            if (container && (!signinWidgetId || !container.hasChildNodes())) {
                signinToken = '';
                signinWidgetId = await renderTurnstileWidget(container, {
                    onVerify: (token) => { signinToken = token; },
                    onExpire: () => { signinToken = ''; },
                    onError: () => { signinToken = ''; }
                });
            }
        } else if (mode === 'register') {
            const container = document.getElementById('auth-register-turnstile');
            if (container && (!registerWidgetId || !container.hasChildNodes())) {
                registerToken = '';
                registerWidgetId = await renderTurnstileWidget(container, {
                    onVerify: (token) => { registerToken = token; },
                    onExpire: () => { registerToken = ''; },
                    onError: () => { registerToken = ''; }
                });
            }
        }
    } catch {
        // Non-blocking if Turnstile service is unreachable
    }
}
