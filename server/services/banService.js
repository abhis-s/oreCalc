const { db } = require('./firebase.js');
const { isValidUserId } = require('../utils/validation.js');

const MAX_BAN_REASON_LENGTH = 300;

/**
 * Normalizes an optional ban reason string for storage and API responses.
 *
 * @param {any} rawReason
 * @returns {string}
 */
function normalizeBanReason(rawReason) {
    if (typeof rawReason !== 'string') return '';
    return rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_BAN_REASON_LENGTH);
}

/**
 * Checks whether a UUID is explicitly banned in the `bannedUuids` collection.
 * Requires `banned === true` on the document so malformed or deactivated entries
 * never trigger false-positive bans.
 *
 * @param {string|null|undefined} userId
 * @param {any} [dbInstance=db]
 * @returns {Promise<{ banned: boolean, reason: string }>}
 */
async function getUuidBan(userId, dbInstance = db) {
    if (!isValidUserId(userId)) {
        return { banned: false, reason: '' };
    }
    const cleanId = userId.trim();
    const doc = await dbInstance.collection('bannedUuids').doc(cleanId).get();
    if (!doc || !doc.exists) {
        return { banned: false, reason: '' };
    }
    const data = doc.data() || {};
    if (data.banned !== true) {
        return { banned: false, reason: '' };
    }
    return {
        banned: true,
        reason: normalizeBanReason(data.reason)
    };
}

/**
 * Builds the standardized HTTP 403 JSON payload for account and UUID bans.
 * Includes `bannedUserId` when valid so clients can re-verify the original banned UUID
 * against `/api/auth/access-status` even if local active `userId` is altered.
 *
 * @param {'account'|'uuid'} scope
 * @param {string} [banReason='']
 * @param {string|null|undefined} [bannedUserId='']
 * @returns {{ reason: 'accountBanned', bannedScope: 'account'|'uuid', message: string, banReason?: string, bannedUserId?: string }}
 */
function buildBannedResponse(scope, banReason = '', bannedUserId = '') {
    const cleanReason = normalizeBanReason(banReason);
    const cleanUserId = isValidUserId(bannedUserId) ? String(bannedUserId).trim() : '';
    return {
        reason: 'accountBanned',
        bannedScope: scope,
        message: 'This account or device ID has been suspended.',
        ...(cleanReason ? { banReason: cleanReason } : {}),
        ...(cleanUserId ? { bannedUserId: cleanUserId } : {})
    };
}

/**
 * Express middleware that blocks proxy requests presenting a banned UUID via
 * verified auth token or `x-user-id` header. Fails closed on Firestore errors.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
async function rejectBannedUuid(req, res, next) {
    const authUserId = /** @type {any} */ (req).authUser?.userId || null;
    const rawHeaderId = req.headers?.['x-user-id'];
    const headerUserId = isValidUserId(rawHeaderId) ? String(rawHeaderId).trim() : null;
    const candidateId = authUserId || headerUserId;

    if (!candidateId) {
        return next();
    }

    try {
        const ban = await getUuidBan(candidateId);
        if (ban.banned) {
            return res.status(403).json(buildBannedResponse('uuid', ban.reason, candidateId));
        }
        return next();
    } catch (err) {
        console.error('[Ban] UUID ban check failed:', err);
        return res.status(503).json({
            reason: 'serviceUnavailable',
            message: 'Unable to verify access status. Please try again.'
        });
    }
}

module.exports = {
    MAX_BAN_REASON_LENGTH,
    normalizeBanReason,
    getUuidBan,
    buildBannedResponse,
    rejectBannedUuid
};
