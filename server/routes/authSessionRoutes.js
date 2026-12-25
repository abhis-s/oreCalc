const express = require('express');
const { db, isUserDeleted } = require('../services/firebase.js');
const { generateToken } = require('../services/authService.js');
const { requireAuth, requireReauth } = require('../middleware/authMiddleware.js');
const {
    SESSION_ACTIVITY_THROTTLE_MS,
    parseUserAgent,
    generateSessionId,
    createSessionRecord,
    pruneExpiredSessions,
    resolveClaimSession,
    validateAndRefreshSession,
    removeSession,
    formatSessionsForClient
} = require('../services/sessionService.js');
const {
    createPairingToken,
    reservePairingToken,
    isPairingTokenReserved,
    completePairingClaim,
    releasePairingToken,
    getPairingTokenStatus,
    cancelPairingToken
} = require('../services/pairingService.js');
const { getUuidBan, buildBannedResponse, normalizeBanReason } = require('../services/banService.js');

const router = express.Router();

router.get('/sessions', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    try {
        const cleanUsername = authUser.username.toLowerCase();
        const accountRef = db.collection('accounts').doc(cleanUsername);
        const now = Date.now();
        const ua = req.headers ? req.headers['user-agent'] : '';
        const parsedUa = parseUserAgent(typeof ua === 'string' ? ua : '');

        const result = await db.runTransaction(async (tx) => {
            const doc = await tx.get(accountRef);
            if (!doc.exists) {
                return { status: 404, body: { reason: 'accountNotFound', message: 'Account not found.' } };
            }

            const account = doc.data() || {};
            const rawSessions = Array.isArray(account.sessions) ? account.sessions : [];
            const activeSessions = pruneExpiredSessions(rawSessions, now);
            let sessionsChanged = activeSessions.length !== rawSessions.length;
            let currentSid = authUser.sid;

            if (currentSid) {
                const matchIdx = activeSessions.findIndex(s => s.sessionId === currentSid);
                if (matchIdx === -1) {
                    if (sessionsChanged) {
                        tx.update(accountRef, { sessions: activeSessions });
                    }
                    return { status: 401, body: { reason: 'sessionRevoked', message: 'This session is no longer active.' } };
                }
                const currentSession = activeSessions[matchIdx];
                if (now - (Number(currentSession.lastActiveAt || currentSession.createdAt) || 0) >= SESSION_ACTIVITY_THROTTLE_MS) {
                    activeSessions[matchIdx] = { ...currentSession, lastActiveAt: now };
                    sessionsChanged = true;
                }
            } else if (activeSessions.length > 0) {
                const match = activeSessions.find(s => s.platform === parsedUa.platform && s.browser === parsedUa.browser);
                currentSid = match ? match.sessionId : activeSessions[0].sessionId;
            }

            if (sessionsChanged) {
                tx.update(accountRef, { sessions: activeSessions });
            }

            return { status: 200, body: { sessions: formatSessionsForClient(activeSessions, currentSid) } };
        });

        res.status(result.status).json(result.body);
    } catch (err) {
        console.error('[Auth] Fetch sessions error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to fetch sessions.' });
    }
});

router.post('/session/refresh', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    try {
        const cleanUsername = authUser.username.toLowerCase();
        const accountRef = db.collection('accounts').doc(cleanUsername);
        const candidateSession = createSessionRecord(req, generateSessionId());

        if (await isUserDeleted(authUser.userId)) {
            return res.status(410).json({ reason: 'deletedUser', message: 'This user account has been permanently deleted.' });
        }

        const result = await db.runTransaction(async (tx) => {
            const doc = await tx.get(accountRef);
            if (!doc.exists) {
                return { status: 401, body: { reason: 'sessionRevoked', message: 'This session is no longer active.' } };
            }

            const account = doc.data() || {};
            if (account.banned === true) {
                return { status: 403, body: buildBannedResponse('account', normalizeBanReason(account.banReason), account.userId) };
            }
            const validation = validateAndRefreshSession(
                account.sessions,
                candidateSession,
                authUser,
                Date.now(),
                Number(account.sessionsInvalidatedBefore) || 0
            );

            if (!validation.valid) {
                if (validation.changed) {
                    tx.update(accountRef, { sessions: validation.sessions });
                }
                return { status: 401, body: { reason: validation.reason || 'sessionRevoked', message: 'This session is no longer active.' } };
            }

            if (validation.changed) {
                tx.update(accountRef, { sessions: validation.sessions });
            }

            if (validation.shouldRenewToken) {
                const token = generateToken({ username: account.username, userId: account.userId }, validation.sessionId);
                return {
                    status: 200,
                    body: {
                        valid: true,
                        renewed: true,
                        token,
                        username: account.username,
                        userId: account.userId,
                        avatar: account.avatar,
                        hasPassword: Boolean(account.passwordHash),
                        passkeysCount: Array.isArray(account.passkeys) ? account.passkeys.length : 0,
                        isSupporter: Boolean(account.isSupporter)
                    }
                };
            }

            return { status: 200, body: { valid: true, renewed: false } };
        });

        return res.status(result.status).json(result.body);
    } catch (err) {
        console.error('[Auth] Refresh session error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to validate session.' });
    }
});

router.post('/logout', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    try {
        const cleanUsername = authUser.username.toLowerCase();
        const accountRef = db.collection('accounts').doc(cleanUsername);
        const ua = req.headers ? req.headers['user-agent'] : '';
        const fallbackMeta = parseUserAgent(typeof ua === 'string' ? ua : '');

        await db.runTransaction(async (tx) => {
            const doc = await tx.get(accountRef);
            if (!doc.exists) return;
            const account = doc.data() || {};
            const rawSessions = Array.isArray(account.sessions) ? account.sessions : [];
            const updatedSessions = removeSession(rawSessions, authUser.sid, fallbackMeta);
            const patch = {};
            if (updatedSessions.length !== rawSessions.length) {
                patch.sessions = updatedSessions;
            }
            if (!authUser.sid || updatedSessions.length === 0) {
                patch.sessionsInvalidatedBefore = Date.now();
            }
            if (Object.keys(patch).length > 0) {
                tx.update(accountRef, patch);
            }
        });
        res.status(200).json({ success: true });
    } catch (err) {
        console.error('[Auth] Logout session revocation error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to sign out session.' });
    }
});

router.delete('/sessions/:sessionId', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    const targetSid = req.params.sessionId;

    try {
        const cleanUsername = authUser.username.toLowerCase();
        const accountRef = db.collection('accounts').doc(cleanUsername);
        const result = await db.runTransaction(async (tx) => {
            const doc = await tx.get(accountRef);
            if (!doc.exists) {
                return { status: 404, body: { reason: 'accountNotFound', message: 'Account not found.' } };
            }

            const account = doc.data() || {};
            const existingSessions = Array.isArray(account.sessions) ? account.sessions : [];
            const filtered = existingSessions.filter(s => s.sessionId !== targetSid);

            if (filtered.length === existingSessions.length) {
                return { status: 404, body: { reason: 'sessionNotFound', message: 'Session not found.' } };
            }

            const patch = /** @type {Record<string, any>} */ ({ sessions: filtered });
            if (filtered.length === 0) {
                patch.sessionsInvalidatedBefore = Date.now();
            }
            tx.update(accountRef, patch);
            const isCurrent = Boolean(authUser.sid && authUser.sid === targetSid);
            return { status: 200, body: { success: true, message: 'Session revoked.', isCurrent } };
        });

        res.status(result.status).json(result.body);
    } catch (err) {
        console.error('[Auth] Revoke session error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to revoke session.' });
    }
});

router.post('/sessions/revoke-others', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    if (!authUser.sid) {
        return res.status(400).json({
            reason: 'sessionRefreshRequired',
            message: 'Please refresh your session before revoking other devices.'
        });
    }

    try {
        const cleanUsername = authUser.username.toLowerCase();
        const accountRef = db.collection('accounts').doc(cleanUsername);
        const result = await db.runTransaction(async (tx) => {
            const doc = await tx.get(accountRef);
            if (!doc.exists) {
                return { status: 404, body: { reason: 'accountNotFound', message: 'Account not found.' } };
            }

            const account = doc.data() || {};
            const existingSessions = Array.isArray(account.sessions) ? account.sessions : [];
            const kept = existingSessions.filter(s => s.sessionId === authUser.sid);

            tx.update(accountRef, {
                sessions: kept,
                sessionsInvalidatedBefore: Date.now()
            });
            return { status: 200, body: { success: true, message: 'All other sessions revoked.', remainingCount: kept.length } };
        });

        res.status(result.status).json(result.body);
    } catch (err) {
        console.error('[Auth] Revoke other sessions error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to revoke other sessions.' });
    }
});

router.post('/pairing/token', requireAuth, requireReauth('pairDevice', { allowGraceWindow: true }), async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    try {
        const pairing = createPairingToken(authUser.username, authUser.userId);
        res.status(200).json(pairing);
    } catch (err) {
        console.error('[Auth] Create pairing token error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to generate pairing token.' });
    }
});

router.post('/pairing/status', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    const token = req.body?.pairingToken;
    if (!token || typeof token !== 'string') {
        return res.status(400).json({ status: 'invalid' });
    }
    const result = getPairingTokenStatus(token, authUser.username);
    res.status(200).json(result);
});

router.get('/pairing/status', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    const token = req.query.token;
    if (!token || typeof token !== 'string') {
        return res.status(400).json({ status: 'invalid' });
    }
    const result = getPairingTokenStatus(token, authUser.username);
    res.status(200).json(result);
});

router.post('/pairing/cancel', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    const { pairingToken } = req.body || {};
    if (!pairingToken || typeof pairingToken !== 'string') {
        return res.status(400).json({ reason: 'invalidPayload', message: 'Pairing token is required.' });
    }
    const cancelled = cancelPairingToken(pairingToken, authUser.username);
    res.status(200).json({ success: true, cancelled });
});

router.post('/pairing/claim', async (req, res) => {
    const { pairingToken } = req.body || {};
    if (!pairingToken || typeof pairingToken !== 'string') {
        return res.status(400).json({ reason: 'invalidPayload', message: 'Pairing token is required.' });
    }

    const challenge = reservePairingToken(pairingToken);
    if (!challenge) {
        return res.status(400).json({ reason: 'pairingExpired', message: 'Pairing code expired.' });
    }

    try {
        const cleanUsername = challenge.username.toLowerCase();
        const accountRef = db.collection('accounts').doc(cleanUsername);

        const [deleted, uuidBan] = await Promise.all([
            isUserDeleted(challenge.userId),
            getUuidBan(challenge.userId)
        ]);
        if (deleted) {
            cancelPairingToken(pairingToken);
            return res.status(410).json({ reason: 'deletedUser', message: 'This user account has been permanently deleted.' });
        }
        if (uuidBan.banned) {
            cancelPairingToken(pairingToken);
            return res.status(403).json(buildBannedResponse('uuid', uuidBan.reason, challenge.userId));
        }

        const candidateSession = createSessionRecord(req, generateSessionId());
        const callerAuth = /** @type {any} */ (req).authUser || null;

        const claimResult = await db.runTransaction(async (tx) => {
            if (!isPairingTokenReserved(pairingToken)) {
                return { status: 400, body: { reason: 'pairingExpired', message: 'Pairing code expired.' } };
            }
            const doc = await tx.get(accountRef);
            if (!doc.exists) {
                return { status: 404, body: { reason: 'accountNotFound', message: 'Account not found.' }, cancelToken: true };
            }

            const account = doc.data() || {};
            if (account.banned === true) {
                return {
                    status: 403,
                    body: buildBannedResponse('account', normalizeBanReason(account.banReason), account.userId),
                    cancelToken: true
                };
            }
            const { sessions: updatedSessions, sessionId, alreadyLinked } = resolveClaimSession(
                account.sessions,
                candidateSession,
                callerAuth,
                { username: account.username, userId: account.userId }
            );

            tx.update(accountRef, { sessions: updatedSessions });
            const resolvedRecord = updatedSessions.find(s => s.sessionId === sessionId) || candidateSession;
            return {
                status: 200,
                account,
                sessionId,
                alreadyLinked,
                deviceName: `${resolvedRecord.browser} on ${resolvedRecord.platform}`
            };
        });

        if (claimResult.status !== 200) {
            if (claimResult.cancelToken) {
                cancelPairingToken(pairingToken);
            }
            return res.status(claimResult.status).json(claimResult.body);
        }

        const completed = completePairingClaim(pairingToken, {
            deviceName: claimResult.deviceName,
            sessionId: claimResult.sessionId,
            alreadyLinked: claimResult.alreadyLinked
        });
        if (!completed) {
            // Pairing token was cancelled during transaction commit; roll back newly added session
            if (!claimResult.alreadyLinked) {
                await db.runTransaction(async (tx) => {
                    const doc = await tx.get(accountRef);
                    if (!doc.exists) return;
                    const existing = Array.isArray(doc.data()?.sessions) ? doc.data().sessions : [];
                    const rolledBack = existing.filter(s => s.sessionId !== claimResult.sessionId);
                    if (rolledBack.length !== existing.length) {
                        tx.update(accountRef, { sessions: rolledBack });
                    }
                }).catch(() => {});
            }
            return res.status(400).json({ reason: 'pairingExpired', message: 'Pairing code expired.' });
        }

        const { account, sessionId, alreadyLinked } = claimResult;
        const token = generateToken({ username: account.username, userId: account.userId }, sessionId);
        res.status(200).json({
            token,
            username: account.username,
            userId: account.userId,
            avatar: account.avatar,
            hasPassword: Boolean(account.passwordHash),
            passkeysCount: Array.isArray(account.passkeys) ? account.passkeys.length : 0,
            isSupporter: Boolean(account.isSupporter),
            alreadyLinked
        });
    } catch (err) {
        releasePairingToken(pairingToken);
        console.error('[Auth] Claim pairing error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to pair device.' });
    }
});

module.exports = router;
