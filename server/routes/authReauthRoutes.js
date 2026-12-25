const crypto = require('crypto');
const express = require('express');
const { AUTH_CONSTANTS } = require('../constants.js');
const { db } = require('../services/firebase.js');
const {
    verifyPassword,
    generateReauthPasskeyOptions,
    verifyReauthPasskey,
    generateReauthToken,
    setEphemeralChallenge,
    consumeEphemeralChallenge
} = require('../services/authService.js');
const { stampSessionReauth } = require('../services/sessionService.js');
const { requireAuth } = require('../middleware/authMiddleware.js');

const router = express.Router();

router.post('/reauth/passkey-options', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    const scope = typeof req.body?.scope === 'string' ? req.body.scope.trim() : '';

    if (!AUTH_CONSTANTS.REAUTH_SCOPES.includes(scope)) {
        return res.status(400).json({ reason: 'badRequest', message: 'Invalid verification scope.' });
    }

    try {
        const cleanUsername = authUser.username.toLowerCase();
        const doc = await db.collection('accounts').doc(cleanUsername).get();
        if (!doc.exists) {
            return res.status(404).json({ reason: 'accountNotFound', message: 'Account not found.' });
        }

        const account = doc.data() || {};
        const passkeys = Array.isArray(account.passkeys) ? account.passkeys : [];
        if (passkeys.length === 0) {
            return res.status(400).json({
                reason: 'reauthNoPasskey',
                message: 'No passkeys are registered for this account.'
            });
        }

        const options = await generateReauthPasskeyOptions(passkeys, req);
        const challengeId = `reauth_${crypto.randomUUID()}`;
        await setEphemeralChallenge(challengeId, {
            challenge: options.challenge,
            username: cleanUsername,
            userId: authUser.userId,
            sid: authUser.sid || null,
            scope,
            expiresAt: Date.now() + AUTH_CONSTANTS.CHALLENGE_TTL_MS
        });

        res.status(200).json({ options, challengeId });
    } catch (err) {
        console.error('[Auth] Reauth passkey options error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to generate verification options.' });
    }
});

router.post('/reauth/passkey-verify', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    const { challengeId, assertionResponse } = req.body || {};
    const scope = typeof req.body?.scope === 'string' ? req.body.scope.trim() : '';

    if (
        typeof challengeId !== 'string' ||
        !challengeId.startsWith('reauth_') ||
        !assertionResponse ||
        !AUTH_CONSTANTS.REAUTH_SCOPES.includes(scope)
    ) {
        return res.status(400).json({ reason: 'invalidPayload', message: 'Challenge ID, scope, and assertion response are required.' });
    }

    const cleanUsername = authUser.username.toLowerCase();
    const stored = /** @type {any} */ (await consumeEphemeralChallenge(challengeId));
    if (
        !stored ||
        stored.username !== cleanUsername ||
        stored.userId !== authUser.userId ||
        (stored.sid || null) !== (authUser.sid || null) ||
        stored.scope !== scope
    ) {
        return res.status(400).json({ reason: 'challengeExpired', message: 'Verification challenge expired. Please retry.' });
    }

    try {
        const accountRef = db.collection('accounts').doc(cleanUsername);
        const doc = await accountRef.get();
        if (!doc.exists) {
            return res.status(404).json({ reason: 'accountNotFound', message: 'Account not found.' });
        }

        const account = doc.data() || {};
        const passkeys = Array.isArray(account.passkeys) ? account.passkeys : [];
        const storedPasskey = passkeys.find(pk => pk.credentialID === assertionResponse.id);
        if (!storedPasskey) {
            return res.status(401).json({ reason: 'passkeyNotFound', message: 'Passkey is not associated with this account.' });
        }

        const newCounter = await verifyReauthPasskey(assertionResponse, stored.challenge, storedPasskey, req);
        const targetCredentialID = storedPasskey.credentialID;
        const reauthAt = Date.now();

        const txResult = await db.runTransaction(async (tx) => {
            const freshDoc = /** @type {any} */ (await tx.get(accountRef));
            if (!freshDoc.exists) {
                return { ok: false, status: 404, body: { reason: 'accountNotFound', message: 'Account not found.' } };
            }
            const freshAccount = freshDoc.data() || {};
            const freshPasskeys = Array.isArray(freshAccount.passkeys) ? freshAccount.passkeys.map(pk => ({ ...pk })) : [];
            const freshIdx = freshPasskeys.findIndex(pk => pk.credentialID === targetCredentialID);
            if (freshIdx === -1) {
                return { ok: false, status: 401, body: { reason: 'passkeyNotFound', message: 'Passkey is not associated with this account.' } };
            }
            freshPasskeys[freshIdx].counter = newCounter;

            /** @type {Record<string, any>} */
            const updatePayload = { passkeys: freshPasskeys };
            let reauthGraceRemainingMs = 0;
            if (authUser.sid) {
                const { sessions, found } = stampSessionReauth(freshAccount.sessions, authUser.sid, reauthAt);
                if (found) {
                    updatePayload.sessions = sessions;
                    reauthGraceRemainingMs = AUTH_CONSTANTS.REAUTH_WINDOW_MS;
                }
            }

            tx.update(accountRef, updatePayload);
            return { ok: true, reauthGraceRemainingMs };
        });

        if (!txResult.ok) {
            return res.status(txResult.status).json(txResult.body);
        }

        const { reauthToken, expiresIn } = await generateReauthToken({
            username: account.username || authUser.username,
            userId: account.userId || authUser.userId,
            sid: authUser.sid || null,
            method: 'passkey',
            scope
        });

        res.status(200).json({
            reauthToken,
            method: 'passkey',
            scope,
            expiresIn,
            reauthGraceRemainingMs: txResult.reauthGraceRemainingMs || 0
        });
    } catch (err) {
        console.error('[Auth] Reauth passkey verification failed:', err);
        res.status(401).json({ reason: 'passkeyFailed', message: 'Passkey verification failed.' });
    }
});

router.post('/reauth/password', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    const { password } = req.body || {};
    const scope = typeof req.body?.scope === 'string' ? req.body.scope.trim() : '';

    if (!AUTH_CONSTANTS.REAUTH_SCOPES.includes(scope)) {
        return res.status(400).json({ reason: 'badRequest', message: 'Invalid verification scope.' });
    }

    if (!password || typeof password !== 'string' || password.length > AUTH_CONSTANTS.MAX_PASSWORD_LENGTH) {
        return res.status(400).json({ reason: 'invalidCurrentPassword', message: 'Current password is required.' });
    }

    try {
        const cleanUsername = authUser.username.toLowerCase();
        const accountRef = db.collection('accounts').doc(cleanUsername);
        const doc = await accountRef.get();
        if (!doc.exists) {
            return res.status(404).json({ reason: 'accountNotFound', message: 'Account not found.' });
        }

        const account = doc.data() || {};
        if (!account.passwordHash) {
            return res.status(400).json({
                reason: 'noPasswordSet',
                message: 'This account does not have a password configured.'
            });
        }

        const isMatch = await verifyPassword(password, account.passwordHash);
        if (!isMatch) {
            return res.status(401).json({
                reason: 'invalidCurrentPassword',
                message: 'Current password is incorrect.'
            });
        }

        let reauthGraceRemainingMs = 0;
        if (authUser.sid) {
            const reauthAt = Date.now();
            reauthGraceRemainingMs = await db.runTransaction(async (tx) => {
                const freshDoc = await tx.get(accountRef);
                if (!freshDoc.exists) return 0;
                const { sessions, found } = stampSessionReauth(freshDoc.data()?.sessions, authUser.sid, reauthAt);
                if (!found) return 0;
                tx.update(accountRef, { sessions });
                return AUTH_CONSTANTS.REAUTH_WINDOW_MS;
            });
        }

        const { reauthToken, expiresIn } = await generateReauthToken({
            username: account.username || authUser.username,
            userId: account.userId || authUser.userId,
            sid: authUser.sid || null,
            method: 'password',
            scope
        });

        res.status(200).json({
            reauthToken,
            method: 'password',
            scope,
            expiresIn,
            reauthGraceRemainingMs
        });
    } catch (err) {
        console.error('[Auth] Reauth password verification failed:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to verify password.' });
    }
});

module.exports = router;
