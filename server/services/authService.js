const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const {
    generateRegistrationOptions,
    verifyRegistrationResponse,
    generateAuthenticationOptions,
    verifyAuthenticationResponse
} = require('@simplewebauthn/server');
const { isoBase64URL } = require('@simplewebauthn/server/helpers');
const { AUTH_CONSTANTS } = require('../constants.js');
const { isValidUserId } = require('../utils/validation.js');
const { db, isUserDeleted } = require('./firebase.js');

/**
 * Normalizes and validates a username.
 * Returns lowercase trimmed username or null if invalid format.
 *
 * @param {string} username - Candidate username string.
 * @returns {string|null} Normalized username or null.
 */
function normalizeUsername(username) {
    if (typeof username !== 'string') return null;
    const clean = username.trim().toLowerCase();
    if (!AUTH_CONSTANTS.USERNAME_REGEX.test(clean)) {
        return null;
    }
    return clean;
}

/**
 * Hashes a plaintext password using bcrypt.
 *
 * @param {string} plaintext - Plaintext password.
 * @returns {Promise<string>} Salted bcrypt hash.
 */
async function hashPassword(plaintext) {
    if (typeof plaintext !== 'string' || plaintext.length < AUTH_CONSTANTS.MIN_PASSWORD_LENGTH || plaintext.length > AUTH_CONSTANTS.MAX_PASSWORD_LENGTH) {
        throw new Error(`Password must be between ${AUTH_CONSTANTS.MIN_PASSWORD_LENGTH} and ${AUTH_CONSTANTS.MAX_PASSWORD_LENGTH} characters long.`);
    }
    return bcrypt.hash(plaintext, AUTH_CONSTANTS.SALT_ROUNDS);
}

/**
 * Compares plaintext password against a bcrypt hash.
 *
 * @param {string} plaintext - Candidate password.
 * @param {string} hash - Stored bcrypt hash.
 * @returns {Promise<boolean>} Whether password matches.
 */
async function verifyPassword(plaintext, hash) {
    if (typeof plaintext !== 'string' || typeof hash !== 'string' || !hash || plaintext.length > AUTH_CONSTANTS.MAX_PASSWORD_LENGTH) {
        return false;
    }
    return bcrypt.compare(plaintext, hash);
}

const CANONICAL_ALLOWED_ORIGINS = Object.freeze([
    'https://clashcalc.com',
    'https://www.clashcalc.com',
    'https://beta.clashcalc.com',
    'https://orecalc.tech',
    'https://www.orecalc.tech',
    'https://beta.orecalc.tech',
    'http://localhost:8080',
    'http://localhost:3000',
    'http://127.0.0.1:8080',
    'http://127.0.0.1:3000'
]);

/**
 * Resolves WebAuthn Relying Party configuration from environment or request origin.
 *
 * @param {import('express').Request|string|null} [reqOrOrigin] - Express request or origin string.
 * @returns {{ rpName: string, rpID: string, origin: string, allowedOrigins: string[] }}
 */
function getWebAuthnConfig(reqOrOrigin = null) {
    let candidateOrigin = '';
    if (typeof reqOrOrigin === 'string') {
        candidateOrigin = reqOrOrigin.trim().replace(/\/+$/, '');
    } else if (reqOrOrigin && typeof reqOrOrigin === 'object') {
        const hOrigin = /** @type {any} */ (reqOrOrigin).headers?.origin || /** @type {any} */ (reqOrOrigin).get?.('origin');
        if (typeof hOrigin === 'string') {
            candidateOrigin = hOrigin.trim().replace(/\/+$/, '');
        }
    }

    let resolvedRpId = process.env.RP_ID || '';
    let resolvedOrigin = process.env.RP_ORIGIN || '';

    if (candidateOrigin) {
        try {
            const url = new URL(candidateOrigin);
            const host = url.hostname.toLowerCase();
            if (host === 'localhost' || host === '127.0.0.1') {
                resolvedRpId = 'localhost';
                resolvedOrigin = candidateOrigin;
            } else if (host === 'clashcalc.com' || host.endsWith('.clashcalc.com')) {
                resolvedRpId = 'clashcalc.com';
                resolvedOrigin = candidateOrigin;
            } else if (host === 'orecalc.tech' || host.endsWith('.orecalc.tech')) {
                resolvedRpId = 'orecalc.tech';
                resolvedOrigin = candidateOrigin;
            }
        } catch (_) {}
    }

    if (!resolvedRpId) resolvedRpId = 'clashcalc.com';
    if (!resolvedOrigin) resolvedOrigin = 'https://clashcalc.com';

    return {
        rpName: process.env.RP_NAME || 'ClashCalc',
        rpID: resolvedRpId,
        origin: resolvedOrigin,
        allowedOrigins: [...CANONICAL_ALLOWED_ORIGINS]
    };
}

/**
 * Resolves the JWT secret key, strictly enforcing presence in production environments.
 *
 * @returns {string} JWT secret key.
 */
function getJwtSecret() {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
        if (process.env.NODE_ENV === 'production') {
            throw new Error('JWT_SECRET environment variable is required in production');
        }
        return 'dev_insecure_jwt_secret_change_me_min_32_chars';
    }
    if (process.env.NODE_ENV === 'production' && secret.length < 32) {
        throw new Error('JWT_SECRET must be at least 32 characters in production');
    }
    return secret;
}

/**
 * Signs a session JWT token for an authenticated user account.
 *
 * @param {{ username: string, userId: string }} account - Account identity.
 * @param {string|null} [sessionId] - Unique session identifier.
 * @returns {string} Signed JWT.
 */
function generateToken(account, sessionId = null) {
    const secret = getJwtSecret();
    /** @type {Record<string, any>} */
    const payload = {
        sub: account.username,
        userId: account.userId
    };
    if (sessionId) {
        payload.sid = sessionId;
    }
    return jwt.sign(
        payload,
        secret,
        /** @type {any} */ ({
            expiresIn: AUTH_CONSTANTS.TOKEN_EXPIRY
        })
    );
}

/**
 * Verifies and decodes an authentication token.
 *
 * @param {string} token - Bearer JWT token.
 * @returns {{ sub: string, userId: string, sid?: string, iat: number, exp: number }} Decoded payload.
 */
function verifyToken(token) {
    const secret = getJwtSecret();
    return /** @type {any} */ (jwt.verify(token, secret, { algorithms: ['HS256'] }));
}

/**
 * Generates WebAuthn registration options for creating or adding a passkey.
 *
 * @param {string} username - Display username.
 * @param {string} userId - User identifier.
 * @param {Array<any>} [existingPasskeys] - Currently registered passkeys.
 * @param {import('express').Request|string|null} [reqOrOrigin] - Optional request context for dynamic RP resolution.
 * @returns {Promise<any>} Registration options.
 */
async function generatePasskeyRegisterOptions(username, userId, existingPasskeys = [], reqOrOrigin = null) {
    const { rpName, rpID } = getWebAuthnConfig(reqOrOrigin);
    const excludeCredentials = existingPasskeys.map(pk => ({
        id: pk.credentialID,
        transports: pk.transports || ['internal', 'hybrid']
    }));

    return generateRegistrationOptions({
        rpName,
        rpID,
        userName: username,
        userID: new TextEncoder().encode(userId),
        attestationType: 'none',
        excludeCredentials,
        authenticatorSelection: {
            residentKey: 'preferred',
            userVerification: 'preferred'
        }
    });
}

/**
 * Verifies a WebAuthn registration attestation response.
 *
 * @param {any} response - Client registration response.
 * @param {string} expectedChallenge - Expected challenge string.
 * @param {import('express').Request|string|null} [reqOrOrigin] - Optional request context for dynamic RP resolution.
 * @returns {Promise<any>} Verified registration info.
 */
async function verifyPasskeyRegister(response, expectedChallenge, reqOrOrigin = null) {
    const { rpID, origin, allowedOrigins } = getWebAuthnConfig(reqOrOrigin);
    const verification = await verifyRegistrationResponse({
        response,
        expectedChallenge,
        expectedOrigin: allowedOrigins.includes(origin) ? allowedOrigins : origin,
        expectedRPID: rpID,
        requireUserVerification: false
    });

    if (!verification.verified || !verification.registrationInfo) {
        throw new Error('Registration verification failed');
    }

    const { credential } = verification.registrationInfo;
    return {
        credentialID: credential.id,
        publicKey: isoBase64URL.fromBuffer(credential.publicKey),
        counter: credential.counter,
        transports: response.response.transports || credential.transports || ['internal', 'hybrid']
    };
}

/**
 * Generates WebAuthn authentication options for passkey sign-in.
 *
 * @param {Array<any>} [allowedPasskeys] - Allowed credentials for user.
 * @param {import('express').Request|string|null} [reqOrOrigin] - Optional request context for dynamic RP resolution.
 * @returns {Promise<any>} Authentication options.
 */
async function generatePasskeyLoginOptions(allowedPasskeys = null, reqOrOrigin = null) {
    const { rpID } = getWebAuthnConfig(reqOrOrigin);
    const allowCredentials = allowedPasskeys && Array.isArray(allowedPasskeys)
        ? allowedPasskeys.map(pk => ({
            id: pk.credentialID,
            transports: pk.transports || ['internal', 'hybrid']
        }))
        : undefined;

    return generateAuthenticationOptions({
        rpID,
        allowCredentials,
        userVerification: 'preferred'
    });
}

/**
 * Verifies a WebAuthn authentication assertion response.
 *
 * @param {any} response - Client authentication response.
 * @param {string} expectedChallenge - Challenge that was issued.
 * @param {any} storedPasskey - Existing stored passkey document.
 * @param {import('express').Request|string|null} [reqOrOrigin] - Optional request context for dynamic RP resolution.
 * @returns {Promise<number>} New counter value.
 */
async function verifyPasskeyLogin(response, expectedChallenge, storedPasskey, reqOrOrigin = null) {
    const { rpID, origin, allowedOrigins } = getWebAuthnConfig(reqOrOrigin);
    const publicKeyBuffer = isoBase64URL.toBuffer(storedPasskey.publicKey);

    const verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge,
        expectedOrigin: allowedOrigins.includes(origin) ? allowedOrigins : origin,
        expectedRPID: rpID,
        credential: {
            id: storedPasskey.credentialID,
            publicKey: publicKeyBuffer,
            counter: storedPasskey.counter,
            transports: storedPasskey.transports
        },
        requireUserVerification: false
    });

    if (!verification.verified || !verification.authenticationInfo) {
        throw new Error('Authentication verification failed');
    }

    return verification.authenticationInfo.newCounter;
}

/**
 * Resolves a safe, non-colliding UUID for a newly registering account.
 * If candidateUserId is invalid, deleted, already owned by another account,
 * or already referenced by an existing account, a fresh UUID is allocated.
 *
 * @param {string|null|undefined} candidateUserId - Candidate user ID from client.
 * @param {string} cleanUsername - Normalized target username.
 * @returns {Promise<string>} Clean UUID for registration.
 */
async function resolveCleanRegistrationUserId(candidateUserId, cleanUsername) {
    if (!candidateUserId || !isValidUserId(candidateUserId)) {
        return crypto.randomUUID();
    }

    if (await isUserDeleted(candidateUserId)) {
        return crypto.randomUUID();
    }

    try {
        const userDoc = await db.collection('userStates').doc(candidateUserId).get();
        if (userDoc.exists) {
            const owner = userDoc.data()?.ownerAccount;
            if (owner && owner !== cleanUsername) {
                return crypto.randomUUID();
            }
        }
    } catch (_) {
        return crypto.randomUUID();
    }

    try {
        const accQuery = await db.collection('accounts').where('userId', '==', candidateUserId).limit(1).get();
        if (!accQuery.empty && accQuery.docs[0].id !== cleanUsername) {
            return crypto.randomUUID();
        }
    } catch (_) {
        return crypto.randomUUID();
    }

    return candidateUserId;
}

/** @type {Map<string, { challenge: string, userId?: string, username?: string, expiresAt: number }>} */
const ephemeralChallenges = new Map();

/**
 * Persists an ephemeral authentication challenge with a TTL to Firestore and local memory.
 *
 * @param {string} key - Unique challenge lookup key.
 * @param {{ challenge: string, userId?: string, username?: string, expiresAt: number }} data - Challenge payload.
 * @param {any} [firestoreInstance] - Optional Firestore database instance.
 * @returns {Promise<void>}
 */
async function setEphemeralChallenge(key, data, firestoreInstance = db) {
    ephemeralChallenges.set(key, data);
    try {
        if (firestoreInstance) {
            await firestoreInstance.collection('authChallenges').doc(key).set(data);
        }
    } catch (_) {}
}

/**
 * Retrieves and atomically consumes (deletes) an authentication challenge by key.
 *
 * @param {string} key - Unique challenge lookup key.
 * @param {any} [firestoreInstance] - Optional Firestore database instance.
 * @returns {Promise<{ challenge: string, userId?: string, username?: string, expiresAt: number }|null>}
 */
async function consumeEphemeralChallenge(key, firestoreInstance = db) {
    let result = ephemeralChallenges.get(key) || null;
    ephemeralChallenges.delete(key);

    try {
        if (firestoreInstance) {
            const ref = firestoreInstance.collection('authChallenges').doc(key);
            let firestoreData = null;
            if (typeof firestoreInstance.runTransaction === 'function') {
                firestoreData = await firestoreInstance.runTransaction(async (/** @type {any} */ tx) => {
                    const doc = await tx.get(ref);
                    if (!doc.exists) return null;
                    tx.delete(ref);
                    return /** @type {any} */ (doc.data());
                });
            } else {
                const doc = await ref.get();
                if (doc.exists) {
                    firestoreData = /** @type {any} */ (doc.data());
                    await ref.delete().catch(() => {});
                }
            }
            if (firestoreData && (!result || firestoreData.expiresAt > (result.expiresAt || 0))) {
                result = firestoreData;
            }
        }
    } catch (_) {}

    if (result && result.expiresAt <= Date.now()) {
        return null;
    }
    return result;
}

/**
 * Prunes expired authentication challenges from memory and Firestore.
 *
 * @param {any} [firestoreInstance] - Optional Firestore database instance.
 * @returns {Promise<{ inMemoryPurged: number, firestorePurged: number }>}
 */
async function pruneExpiredAuthChallenges(firestoreInstance = db) {
    const now = Date.now();
    let inMemoryPurged = 0;
    for (const [key, value] of ephemeralChallenges.entries()) {
        if (value.expiresAt <= now) {
            ephemeralChallenges.delete(key);
            inMemoryPurged++;
        }
    }

    let firestorePurged = 0;
    if (firestoreInstance) {
        try {
            const snapshot = await firestoreInstance
                .collection('authChallenges')
                .where('expiresAt', '<=', now)
                .limit(500)
                .get();

            if (!snapshot.empty) {
                const batch = firestoreInstance.batch();
                snapshot.docs.forEach((/** @type {any} */ doc) => batch.delete(doc.ref));
                await batch.commit();
                firestorePurged = snapshot.size;
                console.log(`[Auth] Pruned ${firestorePurged} expired authChallenges from Firestore.`);
            }
        } catch (err) {
            console.error('[Auth] Failed to prune expired authChallenges:', err);
        }
    }

    return { inMemoryPurged, firestorePurged };
}

module.exports = {
    normalizeUsername,
    hashPassword,
    verifyPassword,
    generateToken,
    verifyToken,
    getWebAuthnConfig,
    generatePasskeyRegisterOptions,
    verifyPasskeyRegister,
    generatePasskeyLoginOptions,
    verifyPasskeyLogin,
    resolveCleanRegistrationUserId,
    setEphemeralChallenge,
    consumeEphemeralChallenge,
    pruneExpiredAuthChallenges
};
