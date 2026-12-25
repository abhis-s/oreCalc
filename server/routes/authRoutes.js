const crypto = require('crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { RATE_LIMIT_DEFAULTS, AUTH_CONSTANTS, getRandomAvatar, getClientIp } = require('../constants.js');
const { db, isUserDeleted } = require('../services/firebase.js');
const {
    normalizeUsername,
    hashPassword,
    verifyPassword,
    generateToken,
    resolveCleanRegistrationUserId,
    pruneExpiredAuthChallenges,
    maybeIssuePairReauthToken
} = require('../services/authService.js');
const { extractAuthUser, requireAuth, requireReauth } = require('../middleware/authMiddleware.js');
const {
    SESSION_ACTIVITY_THROTTLE_MS,
    generateSessionId,
    createSessionRecord,
    appendSession,
    pruneExpiredSessions,
    getSessionReauthGraceRemainingMs
} = require('../services/sessionService.js');
const {
    isTurnstileEnabled,
    getTurnstileSiteKey,
    isIpAllowlisted
} = require('../services/turnstileService.js');
const { verifyAuthBotCheck } = require('../services/botCheckService.js');
const { isAppAttestEnabled } = require('../services/appAttestService.js');
const {
    isAvatarUnlockedForUser,
    reconcileEquippedAvatar
} = require('../services/avatarLockService.js');
const { redeemSupporterCodeAtomic } = require('../services/supporterCodeService.js');
const { sendSupporterRedeemedAdminEmail } = require('../services/supporterMailService.js');
const { getUuidBan, buildBannedResponse, normalizeBanReason } = require('../services/banService.js');
const { isValidUserId } = require('../utils/validation.js');

/**
 * Identifies JWT-authenticated self-service management routes that should use
 * the generous authenticated limiter instead of the strict brute-force login limiter.
 *
 * @param {import('express').Request} req
 * @returns {boolean}
 */
function isAuthManageRoute(req) {
    const method = (req.method || '').toUpperCase();
    const routePath = req.path || '';
    if (method === 'PATCH' && routePath === '/profile') return true;
    if (method === 'POST' && (
        routePath === '/logout' ||
        routePath === '/session/refresh' ||
        routePath === '/sessions/revoke-others' ||
        routePath === '/pairing/token' ||
        routePath === '/pairing/cancel' ||
        routePath === '/reauth/passkey-options' ||
        routePath === '/reauth/passkey-verify'
    )) return true;
    if (method === 'DELETE' && routePath.startsWith('/sessions/')) return true;
    return false;
}

const router = express.Router();
// @ts-ignore
const authLimiter = rateLimit({
    ...RATE_LIMIT_DEFAULTS.auth,
    skip: (req) => process.env.NODE_ENV === 'development' || req.method === 'GET' || isAuthManageRoute(req)
});
// @ts-ignore
const authManageLimiter = rateLimit({
    ...RATE_LIMIT_DEFAULTS.authManage,
    skip: (req) => process.env.NODE_ENV === 'development' || !isAuthManageRoute(req)
});

router.use(authLimiter);
router.use(authManageLimiter);
router.use(extractAuthUser);
router.use((_req, res, next) => {
    if (typeof res.setHeader === 'function') {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
    }
    next();
});

// @ts-ignore
const accessStatusLimiter = rateLimit({
    ...RATE_LIMIT_DEFAULTS.authManage,
    skip: () => process.env.NODE_ENV === 'development'
});

router.get('/access-status', accessStatusLimiter, async (req, res) => {
    const rawUserId = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
    if (!isValidUserId(rawUserId)) {
        return res.status(400).json({ reason: 'invalidUserId', message: 'Invalid user ID format.' });
    }
    try {
        const ban = await getUuidBan(rawUserId);
        if (ban.banned) {
            return res.status(200).json({
                banned: true,
                ...(ban.reason ? { banReason: ban.reason } : {})
            });
        }
        return res.status(200).json({ banned: false });
    } catch (err) {
        console.error('[Auth] Access status check failed:', err);
        return res.status(503).json({
            reason: 'serviceUnavailable',
            message: 'Unable to verify access status. Please try again.'
        });
    }
});

router.get('/turnstile-config', (req, res) => {
    const isAllowlisted = isIpAllowlisted(getClientIp(req));
    const enabled = isTurnstileEnabled() && !isAllowlisted;
    res.status(200).json({
        enabled,
        siteKey: enabled ? getTurnstileSiteKey() : '',
        appAttest: isAppAttestEnabled()
    });
});

router.use('/app-attest', require('./appAttestRoutes.js'));

// Periodic in-memory expired challenge purge every 60 seconds
setInterval(() => {
    pruneExpiredAuthChallenges(null).catch(() => {});
}, 60 * 1000).unref();

// Periodic Firestore expired challenge purge every 30 minutes
const THIRTY_MINUTES_MS = 30 * 60 * 1000;
setInterval(() => {
    pruneExpiredAuthChallenges(db).catch(err => {
        console.error('[Auth] Periodic challenge prune failed:', err);
    });
}, THIRTY_MINUTES_MS).unref();

router.post('/register-password', async (req, res) => {
    const { username, password, currentUserId } = req.body || {};
    const turnstileResult = await verifyAuthBotCheck(req);
    if (!turnstileResult.success) {
        return res.status(400).json({
            reason: turnstileResult.reason || 'captchaFailed',
            message: turnstileResult.message || 'Security check failed. Please try again.'
        });
    }

    const cleanUsername = normalizeUsername(username);

    if (!cleanUsername) {
        return res.status(400).json({ reason: 'invalidUsername', message: 'Username must be 3-20 alphanumeric characters or underscores.' });
    }
    if (!password || typeof password !== 'string' || password.length < AUTH_CONSTANTS.MIN_PASSWORD_LENGTH || password.length > AUTH_CONSTANTS.MAX_PASSWORD_LENGTH) {
        return res.status(400).json({ reason: 'invalidPassword', message: 'Password must be at least 6 characters.' });
    }
    try {
        const candidateBan = await getUuidBan(currentUserId);
        if (candidateBan.banned) {
            return res.status(403).json(buildBannedResponse('uuid', candidateBan.reason, currentUserId));
        }

        let finalUserId = await resolveCleanRegistrationUserId(currentUserId, cleanUsername);
        const accountRef = db.collection('accounts').doc(cleanUsername);
        const passwordHash = await hashPassword(password);
        const displayUsername = String(username).trim();

        const initialAvatar = getRandomAvatar();
        const sessionId = generateSessionId();
        const sessionRecord = createSessionRecord(req, sessionId, { withReauthGrace: true });

        await db.runTransaction(async (transaction) => {
            const accDoc = await transaction.get(accountRef);
            if (accDoc.exists) {
                const err = new Error('Username taken');
                /** @type {any} */ (err).code = 'ALREADY_EXISTS';
                throw err;
            }

            let userRef = db.collection('userStates').doc(finalUserId);
            const existingUserDoc = await transaction.get(userRef);
            if (existingUserDoc.exists) {
                const existingOwner = existingUserDoc.data()?.ownerAccount;
                if (existingOwner && existingOwner !== cleanUsername) {
                    finalUserId = crypto.randomUUID();
                    userRef = db.collection('userStates').doc(finalUserId);
                }
            }

            transaction.set(accountRef, {
                username: displayUsername,
                userId: finalUserId,
                passwordHash,
                avatar: initialAvatar,
                passkeys: [],
                sessions: [sessionRecord],
                createdAt: Date.now()
            });

            transaction.set(userRef, {
                ownerAccount: cleanUsername,
                authRequired: true
            }, { merge: true });
        });

        const token = generateToken({ username: displayUsername, userId: finalUserId }, sessionId);
        const pairReauth = await maybeIssuePairReauthToken(req, {
            username: displayUsername,
            userId: finalUserId,
            sid: sessionId,
            method: 'password'
        });
        res.status(201).json({
            token,
            username: displayUsername,
            userId: finalUserId,
            avatar: initialAvatar,
            hasPassword: true,
            passkeysCount: 0,
            isSupporter: false,
            reauthGraceRemainingMs: AUTH_CONSTANTS.REAUTH_WINDOW_MS,
            ...pairReauth
        });
    } catch (err) {
        if (/** @type {any} */ (err).code === 'ALREADY_EXISTS') {
            return res.status(409).json({ reason: 'usernameTaken', message: 'This username is already taken.' });
        }
        console.error('[Auth] Registration error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to create account.' });
    }
});

router.post('/login-password', async (req, res) => {
    const { username, password } = req.body || {};
    const turnstileResult = await verifyAuthBotCheck(req);
    if (!turnstileResult.success) {
        return res.status(400).json({
            reason: turnstileResult.reason || 'captchaFailed',
            message: turnstileResult.message || 'Security check failed. Please try again.'
        });
    }

    const cleanUsername = normalizeUsername(username);

    if (!cleanUsername || !password || typeof password !== 'string' || password.length > AUTH_CONSTANTS.MAX_PASSWORD_LENGTH) {
        return res.status(400).json({ reason: 'invalidCredentials', message: 'Username and password are required.' });
    }

    try {
        const doc = await db.collection('accounts').doc(cleanUsername).get();
        if (!doc.exists) {
            return res.status(401).json({ reason: 'invalidCredentials', message: 'Incorrect username or password.' });
        }

        const account = doc.data();
        if (!account?.passwordHash) {
            return res.status(401).json({
                reason: 'passkeyOnlyAccount',
                message: 'This account was created with a Passkey. Please sign in with Passkey.'
            });
        }

        const valid = await verifyPassword(password, account.passwordHash);
        if (!valid) {
            return res.status(401).json({ reason: 'invalidCredentials', message: 'Incorrect username or password.' });
        }

        const [deleted, uuidBan] = await Promise.all([
            isUserDeleted(account.userId),
            getUuidBan(account.userId)
        ]);
        if (deleted) {
            return res.status(410).json({ reason: 'deletedUser', message: 'This user account has been permanently deleted.' });
        }
        if (uuidBan.banned) {
            return res.status(403).json(buildBannedResponse('uuid', uuidBan.reason, account.userId));
        }
        if (account.banned === true) {
            return res.status(403).json(buildBannedResponse('account', normalizeBanReason(account.banReason), account.userId));
        }

        const sessionId = generateSessionId();
        const sessionRecord = createSessionRecord(req, sessionId, { withReauthGrace: true });
        await db.runTransaction(async (tx) => {
            const freshDoc = await tx.get(doc.ref);
            if (!freshDoc.exists) return;
            const updatedSessions = appendSession(freshDoc.data()?.sessions, sessionRecord);
            tx.update(doc.ref, { sessions: updatedSessions });
        });

        const token = generateToken({ username: account.username, userId: account.userId }, sessionId);
        const pairReauth = await maybeIssuePairReauthToken(req, {
            username: account.username,
            userId: account.userId,
            sid: sessionId,
            method: 'password'
        });
        res.status(200).json({
            token,
            username: account.username,
            userId: account.userId,
            avatar: account.avatar,
            hasPassword: true,
            passkeysCount: Array.isArray(account.passkeys) ? account.passkeys.length : 0,
            isSupporter: Boolean(account.isSupporter),
            reauthGraceRemainingMs: AUTH_CONSTANTS.REAUTH_WINDOW_MS,
            ...pairReauth
        });
    } catch (err) {
        console.error('[Auth] Password login error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Sign in failed.' });
    }
});

router.use('/', require('./authPasskeyRoutes.js'));
router.use('/', require('./authPasswordRoutes.js'));
router.use('/', require('./authSessionRoutes.js'));
router.use('/', require('./authReauthRoutes.js'));

router.get('/account', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    try {
        const cleanUsername = authUser.username.toLowerCase();
        const accountRef = db.collection('accounts').doc(cleanUsername);
        const now = Date.now();
        const accountResult = await db.runTransaction(async (tx) => {
            const freshDoc = await tx.get(accountRef);
            if (!freshDoc.exists) {
                return { status: 404, body: { reason: 'accountNotFound', message: 'Account not found.' } };
            }
            const freshAccount = freshDoc.data() || {};
            const rawSessions = Array.isArray(freshAccount.sessions) ? freshAccount.sessions : [];
            const activeSessions = pruneExpiredSessions(rawSessions, now);
            let sessionsChanged = activeSessions.length !== rawSessions.length;

            if (authUser.sid) {
                const matchIdx = activeSessions.findIndex(s => s.sessionId === authUser.sid);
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
            }

            if (sessionsChanged) {
                tx.update(accountRef, { sessions: activeSessions });
            }

            return { status: 200, account: freshAccount };
        });

        if (accountResult.status !== 200) {
            return res.status(accountResult.status).json(accountResult.body);
        }

        const account = accountResult.account;
        const [deleted, uuidBan] = await Promise.all([
            isUserDeleted(account.userId),
            getUuidBan(account.userId)
        ]);
        if (deleted) {
            return res.status(410).json({ reason: 'deletedUser', message: 'This user account has been permanently deleted.' });
        }
        if (uuidBan.banned) {
            return res.status(403).json(buildBannedResponse('uuid', uuidBan.reason, account.userId));
        }
        if (account.banned === true) {
            return res.status(403).json(buildBannedResponse('account', normalizeBanReason(account.banReason), account.userId));
        }

        const { avatar: reconciledAvatar } = await reconcileEquippedAvatar(account, accountRef, db);

        res.status(200).json({
            username: account.username,
            userId: account.userId,
            avatar: reconciledAvatar,
            hasPassword: Boolean(account.passwordHash),
            passkeysCount: (account.passkeys || []).length,
            isSupporter: Boolean(account.isSupporter),
            createdAt: account.createdAt,
            reauthGraceRemainingMs: authUser.sid
                ? getSessionReauthGraceRemainingMs(account.sessions, authUser.sid, AUTH_CONSTANTS.REAUTH_WINDOW_MS)
                : 0
        });
    } catch (err) {
        console.error('[Auth] Get account error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to retrieve account.' });
    }
});

router.patch('/profile', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    const { avatar } = req.body || {};

    if (!avatar || !AUTH_CONSTANTS.VALID_AVATARS.includes(avatar)) {
        return res.status(400).json({
            reason: 'invalidAvatar',
            message: `Avatar must be one of: ${AUTH_CONSTANTS.VALID_AVATARS.join(', ')}`
        });
    }

    try {
        const cleanUsername = authUser.username.toLowerCase();
        const accountRef = db.collection('accounts').doc(cleanUsername);
        const doc = await accountRef.get();
        if (!doc.exists) {
            return res.status(404).json({ reason: 'accountNotFound', message: 'Account not found.' });
        }

        const accountData = doc.data() || {};
        if (AUTH_CONSTANTS.BONUS_AVATARS.includes(avatar)) {
            const isEligible = await isAvatarUnlockedForUser(accountData, avatar, db);
            if (!isEligible) {
                return res.status(403).json({
                    reason: 'avatarLocked',
                    message: 'This avatar requires completing its milestone before equipping.'
                });
            }
        }

        await accountRef.update({ avatar });
        res.status(200).json({ message: 'Profile updated.', avatar });
    } catch (err) {
        console.error('[Auth] Update profile error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to update profile.' });
    }
});

// @ts-ignore
const supporterRedeemLimiter = rateLimit({
    ...RATE_LIMIT_DEFAULTS.sensitive,
    skip: () => process.env.NODE_ENV === 'development'
});

router.post('/redeem-supporter', requireAuth, supporterRedeemLimiter, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    const { code } = req.body || {};

    try {
        const cleanUsername = authUser.username.toLowerCase();
        const accountRef = db.collection('accounts').doc(cleanUsername);
        const doc = await accountRef.get();
        if (!doc.exists) {
            return res.status(404).json({ reason: 'accountNotFound', message: 'Account not found.' });
        }

        const accountData = doc.data() || {};
        const result = await redeemSupporterCodeAtomic({ db, account: accountData, rawCode: code });
        if (!result.success) {
            return res.status(400).json({ reason: result.reason, message: result.message });
        }

        if (result.newlyActivated) {
            sendSupporterRedeemedAdminEmail({
                username: accountData.username || authUser.username,
                userId: accountData.userId || authUser.userId,
                source: result.source,
                note: result.note,
                bmcEventId: result.bmcEventId,
                codeHash: result.codeHash
            }).catch(() => {});
        }

        res.status(200).json({ message: result.message, isSupporter: true });
    } catch (err) {
        console.error('[Auth] Redeem supporter error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to redeem supporter code.' });
    }
});

// @ts-ignore
const deleteAccountLimiter = rateLimit(RATE_LIMIT_DEFAULTS.sensitive);

router.delete('/account', deleteAccountLimiter, requireAuth, requireReauth('deleteAccount'), async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    try {
        const cleanUsername = authUser.username.toLowerCase();
        const accountRef = db.collection('accounts').doc(cleanUsername);
        const doc = await accountRef.get();
        if (!doc.exists) {
            return res.status(404).json({ reason: 'accountNotFound', message: 'Account not found.' });
        }

        const accountData = doc.data();
        const userId = accountData?.userId;
        if (userId) {
            const userRef = db.collection('userStates').doc(userId);
            const playersSnapshot = await userRef.collection('players').get();
            const CHUNK_SIZE = 450;
            for (let i = 0; i < playersSnapshot.docs.length; i += CHUNK_SIZE) {
                const chunkBatch = db.batch();
                for (const pDoc of playersSnapshot.docs.slice(i, i + CHUNK_SIZE)) {
                    chunkBatch.delete(pDoc.ref);
                }
                await chunkBatch.commit();
            }
            await userRef.delete();

            await db.collection('deletedUuids').doc(userId).set({
                deletedAt: new Date().toISOString(),
                reason: 'user_requested_account_deletion'
            });
        }

        const accountPasskeys = Array.isArray(accountData?.passkeys) ? accountData.passkeys : [];
        if (accountPasskeys.length > 0) {
            const validCredIds = accountPasskeys
                .map(pk => pk?.credentialID)
                .filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,512}$/.test(id));
            const PASSKEY_CHUNK = 450;
            for (let i = 0; i < validCredIds.length; i += PASSKEY_CHUNK) {
                const pkBatch = db.batch();
                for (const credId of validCredIds.slice(i, i + PASSKEY_CHUNK)) {
                    pkBatch.delete(db.collection('passkeyCredentials').doc(credId));
                }
                await pkBatch.commit();
            }
        }

        await accountRef.delete();
        res.status(200).json({ message: 'Account deleted successfully.' });
    } catch (err) {
        console.error('[Auth] Delete account error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to delete account.' });
    }
});

module.exports = router;
