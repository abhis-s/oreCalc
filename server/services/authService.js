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
 * Generates WebAuthn authentication options for passkey assertions.
 *
 * @param {Array<any>|null} [allowedPasskeys=null] - Allowed credentials for user.
 * @param {import('express').Request|string|null} [reqOrOrigin=null] - Optional request context for dynamic RP resolution.
 * @param {'required'|'preferred'|'discouraged'} [userVerification='preferred'] - Authenticator user verification policy.
 * @returns {Promise<any>} Authentication options.
 */
async function generatePasskeyAssertionOptions(allowedPasskeys = null, reqOrOrigin = null, userVerification = 'preferred') {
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
        userVerification
    });
}

/**
 * Generates WebAuthn authentication options for passkey sign-in.
 *
 * @param {Array<any>} [allowedPasskeys] - Allowed credentials for user.
 * @param {import('express').Request|string|null} [reqOrOrigin] - Optional request context for dynamic RP resolution.
 * @returns {Promise<any>} Authentication options.
 */
async function generatePasskeyLoginOptions(allowedPasskeys = null, reqOrOrigin = null) {
    return generatePasskeyAssertionOptions(allowedPasskeys, reqOrOrigin, 'preferred');
}

/**
 * Generates WebAuthn authentication options for step-up verification with user verification required.
 *
 * @param {Array<any>} allowedPasskeys - Non-empty registered credentials for the active user.
 * @param {import('express').Request|string|null} [reqOrOrigin=null] - Optional request context for dynamic RP resolution.
 * @returns {Promise<any>} Authentication options.
 */
async function generateReauthPasskeyOptions(allowedPasskeys, reqOrOrigin = null) {
    if (!Array.isArray(allowedPasskeys) || allowedPasskeys.length === 0) {
        throw new Error('At least one registered passkey is required for step-up verification');
    }
    return generatePasskeyAssertionOptions(allowedPasskeys, reqOrOrigin, 'required');
}

/**
 * Verifies a WebAuthn authentication assertion response.
 *
 * @param {any} response - Client authentication response.
 * @param {string} expectedChallenge - Challenge that was issued.
 * @param {any} storedPasskey - Existing stored passkey document.
 * @param {import('express').Request|string|null} [reqOrOrigin=null] - Optional request context for dynamic RP resolution.
 * @param {boolean} [requireUserVerification=false] - Whether UV flag is strictly required.
 * @returns {Promise<number>} New counter value.
 */
async function verifyPasskeyAssertion(response, expectedChallenge, storedPasskey, reqOrOrigin = null, requireUserVerification = false) {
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
        requireUserVerification
    });

    if (!verification.verified || !verification.authenticationInfo) {
        throw new Error('Authentication verification failed');
    }

    return verification.authenticationInfo.newCounter;
}

/**
 * Verifies a WebAuthn authentication assertion response for passkey sign-in.
 *
 * @param {any} response - Client authentication response.
 * @param {string} expectedChallenge - Challenge that was issued.
 * @param {any} storedPasskey - Existing stored passkey document.
 * @param {import('express').Request|string|null} [reqOrOrigin] - Optional request context for dynamic RP resolution.
 * @returns {Promise<number>} New counter value.
 */
async function verifyPasskeyLogin(response, expectedChallenge, storedPasskey, reqOrOrigin = null) {
    return verifyPasskeyAssertion(response, expectedChallenge, storedPasskey, reqOrOrigin, false);
}

/**
 * Verifies a WebAuthn authentication assertion response for step-up re-authentication (UV enforced).
 *
 * @param {any} response - Client authentication response.
 * @param {string} expectedChallenge - Challenge that was issued.
 * @param {any} storedPasskey - Existing stored passkey document.
 * @param {import('express').Request|string|null} [reqOrOrigin=null] - Optional request context for dynamic RP resolution.
 * @returns {Promise<number>} New counter value.
 */
async function verifyReauthPasskey(response, expectedChallenge, storedPasskey, reqOrOrigin = null) {
    return verifyPasskeyAssertion(response, expectedChallenge, storedPasskey, reqOrOrigin, true);
}

/**
 * Mints a short-lived, single-use, scope-bound step-up re-authentication token.
 *
 * @param {{ username: string, userId: string, sid?: string|null, method: 'passkey'|'password', scope: string }} params
 * @param {any} [firestoreInstance=db] - Optional Firestore database instance.
 * @returns {Promise<{ reauthToken: string, expiresIn: number }>}
 */
async function generateReauthToken({ username, userId, sid = null, method, scope }, firestoreInstance = db) {
    if (!username || !userId || !AUTH_CONSTANTS.REAUTH_SCOPES.includes(scope)) {
        throw new Error('Invalid reauth token parameters');
    }
    const secret = getJwtSecret();
    const jti = `rjt_${crypto.randomUUID()}`;
    const ttlMs = AUTH_CONSTANTS.REAUTH_TTL_MS;
    const expiresIn = Math.floor(ttlMs / 1000);
    /** @type {Record<string, any>} */
    const payload = {
        typ: 'reauth',
        sub: username,
        userId,
        sid: sid || null,
        method,
        scope,
        jti
    };

    await setEphemeralChallenge(`reauth_jti_${jti}`, {
        challenge: jti,
        userId,
        username: String(username).toLowerCase(),
        expiresAt: Date.now() + ttlMs
    }, firestoreInstance);

    const reauthToken = jwt.sign(payload, secret, /** @type {any} */ ({ expiresIn }));
    return { reauthToken, expiresIn };
}

/**
 * Verifies and atomically consumes a single-use step-up re-authentication token.
 *
 * @param {string|null|undefined} token - Candidate X-Reauth-Token JWT.
 * @param {{ username?: string, userId?: string, sid?: string|null }|null|undefined} authUser - Authenticated caller context.
 * @param {string} expectedScope - Required operation scope.
 * @param {any} [firestoreInstance=db] - Optional Firestore database instance.
 * @returns {Promise<{ valid: boolean, method?: string, scope?: string, reason?: string }>}
 */
async function verifyAndConsumeReauthToken(token, authUser, expectedScope, firestoreInstance = db) {
    if (
        typeof token !== 'string' ||
        !token.trim() ||
        !authUser?.username ||
        !authUser?.userId ||
        !AUTH_CONSTANTS.REAUTH_SCOPES.includes(expectedScope)
    ) {
        return { valid: false, reason: 'reauthRequired' };
    }

    let decoded;
    try {
        decoded = /** @type {any} */ (verifyToken(token.trim()));
    } catch (_) {
        return { valid: false, reason: 'reauthRequired' };
    }

    if (
        !decoded ||
        decoded.typ !== 'reauth' ||
        typeof decoded.jti !== 'string' ||
        !decoded.jti ||
        decoded.scope !== expectedScope ||
        decoded.userId !== authUser.userId ||
        String(decoded.sub || '').toLowerCase() !== String(authUser.username || '').toLowerCase() ||
        (decoded.sid || null) !== (authUser.sid || null)
    ) {
        return { valid: false, reason: 'reauthRequired' };
    }

    const consumed = await consumeEphemeralChallenge(`reauth_jti_${decoded.jti}`, firestoreInstance);
    if (!consumed) {
        return { valid: false, reason: 'reauthRequired' };
    }

    return {
        valid: true,
        method: decoded.method || 'unknown',
        scope: decoded.scope
    };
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

/**
 * Issues a short-lived single-use `pairDevice` reauth token when explicitly requested
 * right after a fresh primary sign-in or registration (e.g., Native App SSO handoff).
 *
 * @param {any} req - Express request object.
 * @param {{ username: string, userId: string, sid: string, method: 'passkey'|'password' }} accountContext
 * @param {any} [firestoreInstance=db] - Optional Firestore database instance.
 * @returns {Promise<{ pairReauthToken?: string }>}
 */
async function maybeIssuePairReauthToken(req, { username, userId, sid, method }, firestoreInstance = db) {
    if (req?.body?.issuePairReauth !== true) {
        return {};
    }
    const { reauthToken } = await generateReauthToken({
        username,
        userId,
        sid,
        method,
        scope: 'pairDevice'
    }, firestoreInstance);
    return { pairReauthToken: reauthToken };
}

/** @type {Map<string, { challenge: string, userId?: string, username?: string, expiresAt: number, _persisted?: boolean }>} */
const ephemeralChallenges = new Map();

/**
 * Persists an ephemeral authentication challenge with a TTL to Firestore and local memory.
 *
 * @param {string} key - Unique challenge lookup key.
 * @param {{ challenge: string, userId?: string, username?: string, expiresAt: number, [k: string]: any }} data - Challenge payload.
 * @param {any} [firestoreInstance] - Optional Firestore database instance.
 * @returns {Promise<void>}
 */
async function setEphemeralChallenge(key, data, firestoreInstance = db) {
    let persisted = false;
    try {
        if (firestoreInstance) {
            await firestoreInstance.collection('authChallenges').doc(key).set(data);
            persisted = true;
        }
    } catch (_) {}
    ephemeralChallenges.set(key, { ...data, _persisted: persisted });
}

/**
 * Retrieves and atomically consumes (deletes) an authentication challenge by key.
 *
 * @param {string} key - Unique challenge lookup key.
 * @param {any} [firestoreInstance] - Optional Firestore database instance.
 * @returns {Promise<{ challenge: string, userId?: string, username?: string, expiresAt: number, [k: string]: any }|null>}
 */
async function consumeEphemeralChallenge(key, firestoreInstance = db) {
    const memEntry = ephemeralChallenges.get(key) || null;
    ephemeralChallenges.delete(key);

    let result = null;
    if (!firestoreInstance) {
        result = memEntry;
    } else {
        try {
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
            if (firestoreData) {
                result = firestoreData;
            } else if (memEntry && memEntry._persisted === false) {
                result = memEntry;
            }
        } catch (_) {
            if (memEntry && memEntry._persisted === false) {
                result = memEntry;
            }
        }
    }

    if (!result) return null;
    if (result.expiresAt <= Date.now()) {
        return null;
    }
    const { _persisted: _, ...cleanResult } = result;
    return cleanResult;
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
    generateReauthPasskeyOptions,
    verifyReauthPasskey,
    generateReauthToken,
    verifyAndConsumeReauthToken,
    maybeIssuePairReauthToken,
    resolveCleanRegistrationUserId,
    setEphemeralChallenge,
    consumeEphemeralChallenge,
    pruneExpiredAuthChallenges
};
