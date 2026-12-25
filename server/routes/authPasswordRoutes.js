const express = require('express');
const { AUTH_CONSTANTS } = require('../constants.js');
const { db } = require('../services/firebase.js');
const { hashPassword, verifyPassword } = require('../services/authService.js');
const { requireAuth, requireReauth, verifyReauthProof } = require('../middleware/authMiddleware.js');

const router = express.Router();

router.post('/password/set', requireAuth, requireReauth('setPassword', { allowGraceWindow: true }), async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    const { newPassword } = req.body || {};

    if (!newPassword || typeof newPassword !== 'string' || newPassword.length < AUTH_CONSTANTS.MIN_PASSWORD_LENGTH || newPassword.length > AUTH_CONSTANTS.MAX_PASSWORD_LENGTH) {
        return res.status(400).json({ reason: 'invalidPassword', message: 'Password must be between 6 and 72 characters.' });
    }

    try {
        const cleanUsername = authUser.username.toLowerCase();
        const accountRef = db.collection('accounts').doc(cleanUsername);
        const doc = await accountRef.get();
        if (!doc.exists) {
            return res.status(404).json({ reason: 'accountNotFound', message: 'Account not found.' });
        }

        const account = doc.data();
        if (account?.passwordHash) {
            return res.status(400).json({
                reason: 'passwordAlreadySet',
                message: 'A password is already set for this account.'
            });
        }

        const passwordHash = await hashPassword(newPassword);
        await accountRef.update({ passwordHash });
        res.status(200).json({ success: true, message: 'Password configured successfully.' });
    } catch (err) {
        console.error('[Auth] Set password error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to set password.' });
    }
});

router.post('/password/change', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    const { currentPassword, newPassword } = req.body || {};
    const hasReauthHeader = typeof req.headers?.['x-reauth-token'] === 'string' && req.headers['x-reauth-token'].trim().length > 0;
    const hasCurrentPassword = typeof currentPassword === 'string' && currentPassword.length > 0;

    if (!newPassword || typeof newPassword !== 'string') {
        return res.status(400).json({ reason: 'badRequest', message: 'New password is required.' });
    }

    if (!hasCurrentPassword && !hasReauthHeader) {
        return res.status(400).json({ reason: 'badRequest', message: 'Current password and new password are required.' });
    }

    if (newPassword.length < AUTH_CONSTANTS.MIN_PASSWORD_LENGTH || newPassword.length > AUTH_CONSTANTS.MAX_PASSWORD_LENGTH) {
        return res.status(400).json({ reason: 'invalidPassword', message: 'Password must be between 6 and 72 characters.' });
    }

    if (hasCurrentPassword && currentPassword === newPassword) {
        return res.status(400).json({ reason: 'samePassword', message: 'New password must be different from current password.' });
    }

    try {
        const cleanUsername = authUser.username.toLowerCase();
        const accountRef = db.collection('accounts').doc(cleanUsername);
        const doc = await accountRef.get();
        if (!doc.exists) {
            return res.status(404).json({ reason: 'accountNotFound', message: 'Account not found.' });
        }

        const account = doc.data();
        if (!account?.passwordHash) {
            return res.status(400).json({
                reason: 'noPasswordSet',
                message: 'This account does not have a password configured.'
            });
        }

        if (hasCurrentPassword) {
            const isMatch = await verifyPassword(currentPassword, account.passwordHash);
            if (!isMatch) {
                return res.status(401).json({
                    reason: 'invalidCurrentPassword',
                    message: 'Current password is incorrect.'
                });
            }
        } else if (!(await verifyReauthProof(req, res, 'changePassword'))) {
            return;
        }

        const passwordHash = await hashPassword(newPassword);
        await accountRef.update({ passwordHash, sessionsInvalidatedBefore: Date.now() });
        res.status(200).json({ success: true, message: 'Password updated successfully.' });
    } catch (err) {
        console.error('[Auth] Change password error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to change password.' });
    }
});

router.post('/password/remove', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    const { currentPassword } = req.body || {};
    const hasReauthHeader = typeof req.headers?.['x-reauth-token'] === 'string' && req.headers['x-reauth-token'].trim().length > 0;
    const hasCurrentPassword = typeof currentPassword === 'string' && currentPassword.length > 0;

    if ((hasReauthHeader || !hasCurrentPassword) && !(await verifyReauthProof(req, res, 'removePassword', { allowGraceWindow: true }))) {
        return;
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
            return res.status(400).json({ reason: 'noPasswordSet', message: 'Account does not have a password configured.' });
        }

        if (!/** @type {any} */ (req).reauthMethod) {
            const isMatch = await verifyPassword(currentPassword, account.passwordHash);
            if (!isMatch) {
                return res.status(401).json({ reason: 'invalidCurrentPassword', message: 'Current password is incorrect.' });
            }
        }

        const passkeys = account.passkeys || [];
        if (passkeys.length === 0) {
            return res.status(400).json({
                reason: 'passkeyRequired',
                message: 'You must have at least one registered passkey before removing your password.'
            });
        }

        await accountRef.update({ passwordHash: null });
        res.status(200).json({ success: true, message: 'Password removed successfully.' });
    } catch (err) {
        console.error('[Auth] Remove password error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to remove password.' });
    }
});

module.exports = router;
