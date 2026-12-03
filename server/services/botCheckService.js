/**
 * Unified bot check for unauthenticated account-creation and sign-in endpoints.
 * Browsers pass Cloudflare Turnstile; native iOS/iPadOS builds pass Apple App Attest.
 */

const { getClientIp } = require('../constants.js');
const { verifyTurnstileToken } = require('./turnstileService.js');
const {
    isAppAttestEnabled,
    hasAppAttestHeaders,
    verifyRequestAssertion
} = require('./appAttestService.js');

/**
 * @param {import('express').Request} req
 * @returns {Promise<{ success: boolean, reason?: string, message?: string, bypassed?: boolean }>}
 */
async function verifyAuthBotCheck(req) {
    if (hasAppAttestHeaders(req)) {
        if (!isAppAttestEnabled()) {
            return { success: false, reason: 'appAttestDisabled', message: 'App verification is not available on this server.' };
        }
        return verifyRequestAssertion(req);
    }
    return verifyTurnstileToken(req.body?.turnstileToken, getClientIp(req));
}

module.exports = { verifyAuthBotCheck };
