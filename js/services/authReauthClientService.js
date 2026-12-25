/**
 * Client Step-Up Re-Authentication Service.
 * Requests short-lived single-use verification tokens using Passkey (UV required) or Password.
 * Tier 3: Core Domain Service.
 */

import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser';
import { logger } from '../utils/logger.js';
import { getApiBaseUrl } from './apiService.js';
import { getRequestHeaders, setReauthGraceWindow, throwApiError } from './authClientService.js';
import { normalizeWebAuthnError } from './authPasskeyClientService.js';

/**
 * Checks whether WebAuthn passkey step-up verification is supported in this browser.
 *
 * @returns {boolean}
 */
export function isWebAuthnReauthSupported() {
    return Boolean(browserSupportsWebAuthn());
}

/**
 * Verifies the active user's password to obtain a single-use scoped re-auth token.
 *
 * @param {string} password
 * @param {string} scope
 * @returns {Promise<{ reauthToken: string, method: 'password', scope: string, expiresIn: number, reauthGraceRemainingMs?: number }>}
 */
export async function verifyReauthWithPassword(password, scope) {
    const url = `${getApiBaseUrl()}/api/auth/reauth/password`;
    const response = await fetch(url, {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({ password, scope })
    });

    if (!response.ok) {
        await throwApiError(response);
    }

    const data = await response.json();
    if (typeof data?.reauthGraceRemainingMs === 'number') {
        setReauthGraceWindow(data.reauthGraceRemainingMs);
    }
    return data;
}

/**
 * Runs a user-verified WebAuthn passkey assertion to obtain a single-use scoped re-auth token.
 *
 * @param {string} scope
 * @returns {Promise<{ reauthToken: string, method: 'passkey', scope: string, expiresIn: number, reauthGraceRemainingMs?: number }>}
 */
export async function verifyReauthWithPasskey(scope) {
    if (!browserSupportsWebAuthn()) {
        throw new Error('passkeyNotSupported');
    }

    const baseUrl = getApiBaseUrl();
    const optionsRes = await fetch(`${baseUrl}/api/auth/reauth/passkey-options`, {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({ scope })
    });

    if (!optionsRes.ok) {
        await throwApiError(optionsRes);
    }

    const { options, challengeId } = await optionsRes.json();

    let assertionResponse;
    try {
        assertionResponse = await startAuthentication({ optionsJSON: options });
    } catch (err) {
        logger.warn('[Auth] Passkey re-auth prompt cancelled or failed:', err);
        throw normalizeWebAuthnError(err);
    }

    const verifyRes = await fetch(`${baseUrl}/api/auth/reauth/passkey-verify`, {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({ challengeId, assertionResponse, scope })
    });

    if (!verifyRes.ok) {
        await throwApiError(verifyRes);
    }

    const data = await verifyRes.json();
    if (typeof data?.reauthGraceRemainingMs === 'number') {
        setReauthGraceWindow(data.reauthGraceRemainingMs);
    }
    return data;
}
