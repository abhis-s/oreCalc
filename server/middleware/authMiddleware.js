const { AUTH_CONSTANTS } = require('../constants.js');
const { verifyToken, verifyAndConsumeReauthToken } = require('../services/authService.js');
const { db, isUserDeleted } = require('../services/firebase.js');
const { pruneExpiredSessions, getSessionReauthGraceRemainingMs } = require('../services/sessionService.js');
const { getUuidBan, buildBannedResponse, normalizeBanReason } = require('../services/banService.js');

/**
 * Extracts and decodes Bearer JWT token if present.
 * Does not reject requests if token is missing or invalid.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function extractAuthUser(req, res, next) {
    const authHeader = req.headers.authorization;
    if (authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
        const token = authHeader.slice(7).trim();
        try {
            const decoded = verifyToken(token);
            /** @type {any} */ (req).authUser = {
                username: decoded.sub,
                userId: decoded.userId,
                sid: decoded.sid || null,
                iat: typeof decoded.iat === 'number' ? decoded.iat : null,
                exp: typeof decoded.exp === 'number' ? decoded.exp : null
            };
        } catch (_) {
            /** @type {any} */ (req).authUser = null;
        }
    } else {
        /** @type {any} */ (req).authUser = null;
    }
    next();
}

/**
 * Validates that an authenticated caller's user ID is not deleted and their session
 * (sid-bound or legacy non-sid) has not been revoked or invalidated.
 *
 * @param {any} authUser - Decoded JWT payload attached to request.
 * @param {any} [dbInstance=db] - Firestore instance (injectable for unit tests).
 * @param {(userId: string) => Promise<boolean>} [checkDeleted=isUserDeleted] - Deleted-user check.
 * @returns {Promise<{ valid: boolean, status?: number, reason?: string, message?: string, bannedScope?: 'account'|'uuid', banReason?: string, bannedUserId?: string }>}
 */
async function validateAuthSession(authUser, dbInstance = db, checkDeleted = isUserDeleted) {
    if (!authUser || !authUser.userId || !authUser.username) {
        return {
            valid: false,
            status: 401,
            reason: 'unauthenticated',
            message: 'Authentication is required for this action.'
        };
    }

    try {
        const [deleted, uuidBan] = await Promise.all([
            checkDeleted(authUser.userId),
            getUuidBan(authUser.userId, dbInstance)
        ]);

        if (deleted) {
            return {
                valid: false,
                status: 410,
                reason: 'deletedUser',
                message: 'This user account has been permanently deleted.'
            };
        }

        if (uuidBan.banned) {
            return {
                valid: false,
                status: 403,
                ...buildBannedResponse('uuid', uuidBan.reason, authUser.userId)
            };
        }

        const cleanUsername = String(authUser.username).toLowerCase();
        const doc = await dbInstance.collection('accounts').doc(cleanUsername).get();
        if (!doc.exists) {
            return {
                valid: false,
                status: 401,
                reason: 'sessionRevoked',
                message: 'This session is no longer active.'
            };
        }

        const account = doc.data() || {};
        if (account.banned === true) {
            return {
                valid: false,
                status: 403,
                ...buildBannedResponse('account', normalizeBanReason(account.banReason), authUser.userId)
            };
        }

        const activeSessions = pruneExpiredSessions(account.sessions, Date.now());

        if (authUser.sid) {
            const isActive = activeSessions.some(s => s.sessionId === authUser.sid);
            if (!isActive) {
                return {
                    valid: false,
                    status: 401,
                    reason: 'sessionRevoked',
                    message: 'This session is no longer active.'
                };
            }
        } else {
            const invalidatedBefore = Number(account.sessionsInvalidatedBefore) || 0;
            const tokenIssuedMs = typeof authUser.iat === 'number' ? authUser.iat * 1000 : 0;
            if (activeSessions.length === 0 || (invalidatedBefore > 0 && tokenIssuedMs < invalidatedBefore)) {
                return {
                    valid: false,
                    status: 401,
                    reason: 'sessionRevoked',
                    message: 'This session is no longer active.'
                };
            }
        }

        return { valid: true };
    } catch (err) {
        console.error('[Auth] Session validation failed:', err);
        return {
            valid: false,
            status: 503,
            reason: 'serviceUnavailable',
            message: 'Unable to validate authentication session. Please try again.'
        };
    }
}

/**
 * Enforces that request contains a valid authenticated user session.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
async function requireAuth(req, res, next) {
    const authUser = /** @type {any} */ (req).authUser;
    const result = await validateAuthSession(authUser);
    if (!result.valid) {
        return res.status(result.status).json({
            reason: result.reason,
            message: result.message,
            ...(result.bannedScope ? { bannedScope: result.bannedScope } : {}),
            ...(result.banReason ? { banReason: result.banReason } : {}),
            ...(result.bannedUserId ? { bannedUserId: result.bannedUserId } : {})
        });
    }
    next();
}

/**
 * Allows anonymous requests through, but rejects any request presenting a revoked,
 * deleted, banned, or invalidated Bearer session token with HTTP 401/403/410/503.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
async function rejectRevokedSession(req, res, next) {
    const authUser = /** @type {any} */ (req).authUser;
    if (!authUser) {
        return next();
    }
    const result = await validateAuthSession(authUser);
    if (!result.valid) {
        return res.status(result.status).json({
            reason: result.reason,
            message: result.message,
            ...(result.bannedScope ? { bannedScope: result.bannedScope } : {}),
            ...(result.banReason ? { banReason: result.banReason } : {}),
            ...(result.bannedUserId ? { bannedUserId: result.bannedUserId } : {})
        });
    }
    next();
}

/**
 * Enforces that user is authorized to modify target userId.
 * If target document in userStates has authRequired === true,
 * requires req.authUser.userId === targetUserId and an active session when sid is present.
 * Fails closed on Firestore lookup errors.
 *
 * @param {string} targetUserId
 * @param {any} authUser
 * @param {any} [existingData]
 * @param {any} [dbInstance=db]
 * @returns {Promise<boolean>} Whether write is authorized.
 */
async function isAuthorizedForUser(targetUserId, authUser, existingData = null, dbInstance = db) {
    if (!targetUserId) return false;

    let authRequired = existingData?.authRequired;
    if (authRequired === undefined) {
        try {
            const doc = await dbInstance.collection('userStates').doc(targetUserId).get();
            if (doc.exists) {
                authRequired = doc.data()?.authRequired === true;
            } else {
                authRequired = false;
            }
        } catch (_) {
            return false;
        }
    }

    if (authRequired) {
        if (!authUser || authUser.userId !== targetUserId) {
            return false;
        }
        if (authUser.sid) {
            try {
                const cleanUsername = String(authUser.username || '').toLowerCase();
                if (!cleanUsername) return false;
                const accountDoc = await dbInstance.collection('accounts').doc(cleanUsername).get();
                if (!accountDoc.exists) return false;
                const account = accountDoc.data() || {};
                const activeSessions = pruneExpiredSessions(account.sessions, Date.now());
                return activeSessions.some(s => s.sessionId === authUser.sid);
            } catch (_) {
                return false;
            }
        }
        return true;
    }

    return true;
}

/**
 * Verifies a single-use X-Reauth-Token header or, when permitted, an active session re-auth grace window.
 * Writes HTTP 403 { reason: 'reauthRequired', scope } when verification fails.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {string} expectedScope
 * @param {{ allowGraceWindow?: boolean, firestoreInstance?: any } | any} [optionsOrFirestore={}]
 * @returns {Promise<boolean>} True when step-up proof or valid grace window was verified.
 */
async function verifyReauthProof(req, res, expectedScope, optionsOrFirestore = {}) {
    const authUser = /** @type {any} */ (req).authUser;
    const isOptionsObj = optionsOrFirestore !== null &&
        typeof optionsOrFirestore === 'object' &&
        typeof optionsOrFirestore.collection !== 'function';
    const allowGraceWindow = isOptionsObj ? Boolean(optionsOrFirestore.allowGraceWindow) : false;
    const firestoreInstance = isOptionsObj
        ? (optionsOrFirestore.firestoreInstance === undefined ? db : optionsOrFirestore.firestoreInstance)
        : optionsOrFirestore;

    const rawHeader = req.headers?.['x-reauth-token'];
    const token = typeof rawHeader === 'string' ? rawHeader.trim() : '';

    if (token) {
        const check = await verifyAndConsumeReauthToken(token, authUser, expectedScope, firestoreInstance);
        if (!check.valid) {
            res.status(403).json({
                reason: 'reauthRequired',
                scope: expectedScope,
                message: 'Passkey or password verification is required for this action.'
            });
            return false;
        }
        /** @type {any} */ (req).reauthMethod = check.method;
        return true;
    }

    if (allowGraceWindow && firestoreInstance && authUser?.username && authUser?.sid) {
        try {
            const cleanUsername = String(authUser.username).toLowerCase();
            const doc = await firestoreInstance.collection('accounts').doc(cleanUsername).get();
            if (doc.exists) {
                const account = doc.data() || {};
                const remainingMs = getSessionReauthGraceRemainingMs(
                    account.sessions,
                    authUser.sid,
                    AUTH_CONSTANTS.REAUTH_WINDOW_MS
                );
                if (remainingMs > 0) {
                    /** @type {any} */ (req).reauthMethod = 'graceWindow';
                    return true;
                }
            }
        } catch (_) {}
    }

    res.status(403).json({
        reason: 'reauthRequired',
        scope: expectedScope,
        message: 'Passkey or password verification is required for this action.'
    });
    return false;
}

/**
 * Middleware enforcing step-up re-authentication for the given sensitive scope.
 * Must be placed after `requireAuth`.
 *
 * @param {string} expectedScope
 * @param {{ allowGraceWindow?: boolean }} [options={}]
 * @returns {(req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) => Promise<void>}
 */
function requireReauth(expectedScope, options = {}) {
    return async (req, res, next) => {
        if (await verifyReauthProof(req, res, expectedScope, options)) {
            next();
        }
    };
}

module.exports = {
    extractAuthUser,
    validateAuthSession,
    requireAuth,
    rejectRevokedSession,
    isAuthorizedForUser,
    verifyReauthProof,
    requireReauth
};
