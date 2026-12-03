/**
 * Apple App Attest verification service.
 *
 * Lets genuine, unmodified ClashCalc iOS/iPadOS builds pass the bot check on
 * Turnstile-protected auth endpoints (password sign-in, registration) without a
 * browser CAPTCHA. Implements Apple's server-side validation:
 * https://developer.apple.com/documentation/devicecheck/validating-apps-that-connect-to-your-server
 */

const crypto = require('crypto');
const { isoCBOR } = require('@simplewebauthn/server/helpers');
const { db } = require('./firebase.js');
const { setEphemeralChallenge, consumeEphemeralChallenge } = require('./authService.js');

const APPLE_APP_ATTEST_ROOT_CA_PEM = `-----BEGIN CERTIFICATE-----
MIICITCCAaegAwIBAgIQC/O+DvHN0uD7jG5yH2IXmDAKBggqhkjOPQQDAzBSMSYw
JAYDVQQDDB1BcHBsZSBBcHAgQXR0ZXN0YXRpb24gUm9vdCBDQTETMBEGA1UECgwK
QXBwbGUgSW5jLjETMBEGA1UECAwKQ2FsaWZvcm5pYTAeFw0yMDAzMTgxODMyNTNa
Fw00NTAzMTUwMDAwMDBaMFIxJjAkBgNVBAMMHUFwcGxlIEFwcCBBdHRlc3RhdGlv
biBSb290IENBMRMwEQYDVQQKDApBcHBsZSBJbmMuMRMwEQYDVQQIDApDYWxpZm9y
bmlhMHYwEAYHKoZIzj0CAQYFK4EEACIDYgAERTHhmLW07ATaFQIEVwTtT4dyctdh
NbJhFs/Ii2FdCgAHGbpphY3+d8qjuDngIN3WVhQUBHAoMeQ/cLiP1sOUtgjqK9au
Yen1mMEvRq9Sk3Jm5X8U62H+xTD3FE9TgS41o0IwQDAPBgNVHRMBAf8EBTADAQH/
MB0GA1UdDgQWBBSskRBTM72+aEH/pwyp5frq5eWKoTAOBgNVHQ8BAf8EBAMCAQYw
CgYIKoZIzj0EAwMDaAAwZQIwQgFGnByvsiVbpTKwSga0kP0e8EeDS4+sQmTvb7vn
53O5+FRXgeLhpJ06ysC5PrOyAjEAp5U4xDgEgllF7En3VcE3iexZZtKeYnpqtijV
oyFraWVIyd/dganmrduC1bmTBGwD
-----END CERTIFICATE-----`;

const DEFAULT_APP_IDS = ['7DF6CDU36T.com.clashcalc.app'];
const NONCE_EXTENSION_OID_DER = Buffer.from([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x63, 0x64, 0x08, 0x02]);
const AAGUID_PRODUCTION = Buffer.concat([Buffer.from('appattest', 'ascii'), Buffer.alloc(7)]);
const AAGUID_DEVELOPMENT = Buffer.from('appattestdevelop', 'ascii');
const CHALLENGE_TTL_MS = 2 * 60 * 1000;
const CHALLENGE_REGEX = /^[A-Za-z0-9_-]{43}$/;
const KEY_ID_REGEX = /^[A-Za-z0-9+/]{43}=$/;
const KEYS_COLLECTION = 'appAttestKeys';

const HEADER_KEY_ID = 'x-app-attest-key-id';
const HEADER_ASSERTION = 'x-app-attest-assertion';
const HEADER_CHALLENGE = 'x-app-attest-challenge';

class AppAttestError extends Error {
    /**
     * @param {string} reason
     * @param {string} message
     */
    constructor(reason, message) {
        super(message);
        this.reason = reason;
    }
}

/** @returns {string[]} Allowed `<TeamID>.<bundleId>` app identifiers. */
function getAppIds() {
    const raw = process.env.APP_ATTEST_APP_IDS;
    const list = raw ? raw.split(',').map(s => s.trim()).filter(Boolean) : DEFAULT_APP_IDS;
    return list;
}

/** @returns {boolean} */
function isAppAttestEnabled() {
    return process.env.APP_ATTEST_ENABLED !== 'false' && getAppIds().length > 0;
}

/**
 * Accepts Apple's `appattestdevelop` AAGUID only outside production unless explicitly
 * opted in via APP_ATTEST_ALLOW_DEVELOPMENT=true.
 *
 * @returns {boolean}
 */
function allowsDevelopmentEnvironment() {
    if (process.env.APP_ATTEST_ALLOW_DEVELOPMENT === 'true') return true;
    if (process.env.APP_ATTEST_ALLOW_DEVELOPMENT === 'false') return false;
    return process.env.NODE_ENV !== 'production';
}

/** @param {Uint8Array|Buffer|string} data */
function sha256(data) {
    return crypto.createHash('sha256').update(data).digest();
}

/** @param {any} obj @param {string} key */
function cborGet(obj, key) {
    if (obj instanceof Map) return obj.get(key);
    return obj ? obj[key] : undefined;
}

/**
 * Reads one DER TLV at `offset`.
 *
 * @param {Buffer} buf
 * @param {number} offset
 * @returns {{ tag: number, start: number, end: number }}
 */
function readTlv(buf, offset) {
    if (offset + 2 > buf.length) throw new AppAttestError('invalidAttestation', 'Malformed certificate extension.');
    const tag = buf[offset];
    let len = buf[offset + 1];
    let start = offset + 2;
    if (len & 0x80) {
        const count = len & 0x7f;
        if (count < 1 || count > 4 || start + count > buf.length) {
            throw new AppAttestError('invalidAttestation', 'Malformed certificate extension.');
        }
        len = 0;
        for (let i = 0; i < count; i++) len = (len << 8) | buf[start + i];
        start += count;
    }
    const end = start + len;
    if (end > buf.length) throw new AppAttestError('invalidAttestation', 'Malformed certificate extension.');
    return { tag, start, end };
}

/**
 * Extracts the 32-byte nonce from Apple's 1.2.840.113635.100.8.2 credential certificate extension.
 *
 * @param {Buffer} certDer
 * @returns {Buffer}
 */
function extractNonceFromCredentialCert(certDer) {
    const oidIdx = certDer.indexOf(NONCE_EXTENSION_OID_DER);
    if (oidIdx === -1) throw new AppAttestError('invalidAttestation', 'Attestation nonce extension missing.');
    let next = readTlv(certDer, oidIdx + NONCE_EXTENSION_OID_DER.length);
    if (next.tag === 0x01) next = readTlv(certDer, next.end); // optional `critical` BOOLEAN
    if (next.tag !== 0x04) throw new AppAttestError('invalidAttestation', 'Malformed attestation nonce extension.');
    const seq = readTlv(certDer, next.start);
    if (seq.tag !== 0x30) throw new AppAttestError('invalidAttestation', 'Malformed attestation nonce extension.');
    const tagged = readTlv(certDer, seq.start);
    if (tagged.tag !== 0xa1) throw new AppAttestError('invalidAttestation', 'Malformed attestation nonce extension.');
    const octets = readTlv(certDer, tagged.start);
    if (octets.tag !== 0x04 || octets.end - octets.start !== 32) {
        throw new AppAttestError('invalidAttestation', 'Malformed attestation nonce extension.');
    }
    return certDer.subarray(octets.start, octets.end);
}

/**
 * @param {crypto.KeyObject} publicKey
 * @returns {Buffer} Uncompressed EC point (0x04 || X || Y).
 */
function uncompressedPoint(publicKey) {
    const jwk = /** @type {any} */ (publicKey.export({ format: 'jwk' }));
    if (!jwk || jwk.kty !== 'EC' || !jwk.x || !jwk.y) {
        throw new AppAttestError('invalidAttestation', 'Unexpected attested key type.');
    }
    return Buffer.concat([Buffer.from([0x04]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
}

/**
 * Parses the fixed-layout App Attest authenticator data.
 *
 * @param {Buffer} authData
 */
function parseAuthData(authData) {
    if (authData.length < 37) throw new AppAttestError('invalidAttestation', 'Authenticator data too short.');
    const parsed = {
        rpIdHash: authData.subarray(0, 32),
        flags: authData[32],
        counter: authData.readUInt32BE(33),
        aaguid: /** @type {Buffer|null} */ (null),
        credentialId: /** @type {Buffer|null} */ (null)
    };
    if (authData.length >= 55) {
        parsed.aaguid = authData.subarray(37, 53);
        const credLen = authData.readUInt16BE(53);
        if (55 + credLen <= authData.length) {
            parsed.credentialId = authData.subarray(55, 55 + credLen);
        }
    }
    return parsed;
}

/**
 * @param {Buffer} rpIdHash
 * @param {string[]} appIds
 * @returns {string|null}
 */
function matchAppId(rpIdHash, appIds) {
    for (const appId of appIds) {
        if (crypto.timingSafeEqual(sha256(appId), rpIdHash)) return appId;
    }
    return null;
}

/**
 * Verifies an App Attest attestation object (pure; no I/O).
 *
 * @param {{
 *   keyId: string,
 *   attestationObject: string,
 *   clientData: Buffer,
 *   appIds?: string[],
 *   allowDevelopment?: boolean,
 *   rootCertPem?: string,
 *   now?: Date
 * }} params
 * @returns {{ publicKeyPem: string, appId: string, environment: 'production'|'development', receipt: string|null }}
 */
function verifyAttestation({
    keyId,
    attestationObject,
    clientData,
    appIds = getAppIds(),
    allowDevelopment = allowsDevelopmentEnvironment(),
    rootCertPem = APPLE_APP_ATTEST_ROOT_CA_PEM,
    now = new Date()
}) {
    if (typeof keyId !== 'string' || !KEY_ID_REGEX.test(keyId)) {
        throw new AppAttestError('invalidKeyId', 'Invalid App Attest key identifier.');
    }
    if (typeof attestationObject !== 'string' || !attestationObject || attestationObject.length > 16384) {
        throw new AppAttestError('invalidAttestation', 'Missing attestation object.');
    }

    let decoded;
    try {
        decoded = isoCBOR.decodeFirst(new Uint8Array(Buffer.from(attestationObject, 'base64')));
    } catch (_) {
        throw new AppAttestError('invalidAttestation', 'Attestation object is not valid CBOR.');
    }

    if (cborGet(decoded, 'fmt') !== 'apple-appattest') {
        throw new AppAttestError('invalidAttestation', 'Unexpected attestation format.');
    }
    const attStmt = cborGet(decoded, 'attStmt');
    const x5c = cborGet(attStmt, 'x5c');
    const authDataRaw = cborGet(decoded, 'authData');
    if (!Array.isArray(x5c) || x5c.length < 2 || !authDataRaw) {
        throw new AppAttestError('invalidAttestation', 'Attestation statement is incomplete.');
    }

    // 1. Certificate chain: credCert -> intermediate -> Apple App Attestation Root CA.
    let credCert;
    let intermediate;
    let root;
    try {
        credCert = new crypto.X509Certificate(Buffer.from(x5c[0]));
        intermediate = new crypto.X509Certificate(Buffer.from(x5c[1]));
        root = new crypto.X509Certificate(rootCertPem);
    } catch (_) {
        throw new AppAttestError('invalidAttestation', 'Attestation certificates could not be parsed.');
    }
    const nowMs = now.getTime();
    for (const cert of [credCert, intermediate, root]) {
        if (nowMs < Date.parse(cert.validFrom) || nowMs > Date.parse(cert.validTo)) {
            throw new AppAttestError('invalidAttestation', 'Attestation certificate is outside its validity period.');
        }
    }
    if (!credCert.checkIssued(intermediate) || !credCert.verify(intermediate.publicKey) ||
        !intermediate.checkIssued(root) || !intermediate.verify(root.publicKey)) {
        throw new AppAttestError('invalidAttestation', 'Attestation certificate chain is not trusted.');
    }

    // 2-4. nonce = SHA256(authData || SHA256(clientData)) must match the credential certificate extension.
    const authData = Buffer.from(authDataRaw);
    const nonce = sha256(Buffer.concat([authData, sha256(clientData)]));
    const certNonce = extractNonceFromCredentialCert(Buffer.from(credCert.raw));
    if (!crypto.timingSafeEqual(nonce, certNonce)) {
        throw new AppAttestError('invalidAttestation', 'Attestation nonce mismatch.');
    }

    // 5. keyId must be SHA256 of the attested public key.
    const keyIdBytes = Buffer.from(keyId, 'base64');
    const publicKeyHash = sha256(uncompressedPoint(credCert.publicKey));
    if (keyIdBytes.length !== 32 || !crypto.timingSafeEqual(publicKeyHash, keyIdBytes)) {
        throw new AppAttestError('invalidAttestation', 'Attested key does not match key identifier.');
    }

    // 6-9. App identity, counter, environment, credential id.
    const parsed = parseAuthData(authData);
    const appId = matchAppId(parsed.rpIdHash, appIds);
    if (!appId) throw new AppAttestError('invalidAttestation', 'Attestation is for a different app.');
    if (parsed.counter !== 0) throw new AppAttestError('invalidAttestation', 'Attestation counter must be zero.');

    let environment;
    if (parsed.aaguid && parsed.aaguid.equals(AAGUID_PRODUCTION)) {
        environment = /** @type {const} */ ('production');
    } else if (parsed.aaguid && parsed.aaguid.equals(AAGUID_DEVELOPMENT)) {
        if (!allowDevelopment) {
            throw new AppAttestError('invalidAttestation', 'Development App Attest environment is not accepted.');
        }
        environment = /** @type {const} */ ('development');
    } else {
        throw new AppAttestError('invalidAttestation', 'Unknown App Attest environment.');
    }

    if (!parsed.credentialId || !parsed.credentialId.equals(keyIdBytes)) {
        throw new AppAttestError('invalidAttestation', 'Credential identifier mismatch.');
    }

    const receipt = cborGet(attStmt, 'receipt');
    return {
        publicKeyPem: /** @type {string} */ (credCert.publicKey.export({ type: 'spki', format: 'pem' })),
        appId,
        environment,
        receipt: receipt ? Buffer.from(receipt).toString('base64') : null
    };
}

/**
 * Verifies an App Attest assertion (pure; no I/O).
 *
 * @param {{ assertion: string, clientData: Buffer, publicKeyPem: string, appId: string, previousCounter: number }} params
 * @returns {{ counter: number }}
 */
function verifyAssertion({ assertion, clientData, publicKeyPem, appId, previousCounter }) {
    if (typeof assertion !== 'string' || !assertion || assertion.length > 4096) {
        throw new AppAttestError('invalidAssertion', 'Missing App Attest assertion.');
    }
    let decoded;
    try {
        decoded = isoCBOR.decodeFirst(new Uint8Array(Buffer.from(assertion, 'base64')));
    } catch (_) {
        throw new AppAttestError('invalidAssertion', 'Assertion is not valid CBOR.');
    }
    const signatureRaw = cborGet(decoded, 'signature');
    const authDataRaw = cborGet(decoded, 'authenticatorData');
    if (!signatureRaw || !authDataRaw) throw new AppAttestError('invalidAssertion', 'Assertion is incomplete.');

    const authData = Buffer.from(authDataRaw);
    const nonce = sha256(Buffer.concat([authData, sha256(clientData)]));
    const valid = crypto.verify('sha256', nonce, publicKeyPem, Buffer.from(signatureRaw));
    if (!valid) throw new AppAttestError('invalidAssertion', 'Assertion signature is invalid.');

    const parsed = parseAuthData(authData);
    if (!crypto.timingSafeEqual(parsed.rpIdHash, sha256(appId))) {
        throw new AppAttestError('invalidAssertion', 'Assertion is for a different app.');
    }
    if (!(parsed.counter > previousCounter)) {
        throw new AppAttestError('invalidAssertion', 'Assertion counter did not increase.');
    }
    return { counter: parsed.counter };
}

/**
 * Canonical client data a device signs for a protected request. The iOS client builds the
 * exact same string: `challenge|METHOD|/path|sha256hex(body)`.
 *
 * @param {string} challenge
 * @param {string} method
 * @param {string} path
 * @param {Buffer|Uint8Array|null|undefined} rawBody
 * @returns {Buffer}
 */
function buildRequestClientData(challenge, method, path, rawBody) {
    const bodyHash = sha256(rawBody ? Buffer.from(rawBody) : Buffer.alloc(0)).toString('hex');
    return Buffer.from(`${challenge}|${String(method).toUpperCase()}|${path}|${bodyHash}`, 'utf8');
}

/** @param {string} keyId */
function keyDocId(keyId) {
    return Buffer.from(keyId, 'base64').toString('base64url');
}

/** @returns {Promise<{ challenge: string, expiresAt: number }>} */
async function issueChallenge() {
    const challenge = crypto.randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + CHALLENGE_TTL_MS;
    await setEphemeralChallenge(`appattest_${challenge}`, { challenge, expiresAt });
    return { challenge, expiresAt };
}

/**
 * @param {unknown} challenge
 * @returns {Promise<boolean>} Whether the single-use challenge was valid and is now consumed.
 */
async function consumeChallenge(challenge) {
    if (typeof challenge !== 'string' || !CHALLENGE_REGEX.test(challenge)) return false;
    const stored = await consumeEphemeralChallenge(`appattest_${challenge}`);
    return Boolean(stored && stored.challenge === challenge && stored.expiresAt > Date.now());
}

/**
 * Validates a new device key attestation and stores its public key.
 *
 * @param {{ keyId?: unknown, attestationObject?: unknown, challenge?: unknown }} body
 * @param {any} [firestore]
 */
async function registerAttestedKey(body, firestore = db) {
    const { keyId, attestationObject, challenge } = body || {};
    if (!(await consumeChallenge(challenge))) {
        throw new AppAttestError('challengeExpired', 'App Attest challenge expired. Please retry.');
    }
    const result = verifyAttestation({
        keyId: /** @type {string} */ (keyId),
        attestationObject: /** @type {string} */ (attestationObject),
        clientData: Buffer.from(/** @type {string} */ (challenge), 'utf8')
    });

    const ref = firestore.collection(KEYS_COLLECTION).doc(keyDocId(/** @type {string} */ (keyId)));
    await firestore.runTransaction(async (/** @type {any} */ tx) => {
        const existing = await tx.get(ref);
        if (existing.exists) return; // Attestation is one-time per key; never replace a stored key.
        tx.set(ref, {
            keyId,
            publicKeyPem: result.publicKeyPem,
            appId: result.appId,
            environment: result.environment,
            receipt: result.receipt,
            signCount: 0,
            createdAt: Date.now(),
            lastUsedAt: null
        });
    });
    return { environment: result.environment };
}

/**
 * @param {import('express').Request} req
 * @returns {boolean}
 */
function hasAppAttestHeaders(req) {
    const h = req?.headers || {};
    return Boolean(h[HEADER_KEY_ID] || h[HEADER_ASSERTION] || h[HEADER_CHALLENGE]);
}

/**
 * Verifies the App Attest assertion headers on a protected request.
 *
 * @param {import('express').Request} req
 * @param {any} [firestore]
 * @returns {Promise<{ success: boolean, reason?: string, message?: string }>}
 */
async function verifyRequestAssertion(req, firestore = db) {
    const keyId = /** @type {string|undefined} */ (req.headers[HEADER_KEY_ID]);
    const assertion = /** @type {string|undefined} */ (req.headers[HEADER_ASSERTION]);
    const challenge = /** @type {string|undefined} */ (req.headers[HEADER_CHALLENGE]);

    if (typeof keyId !== 'string' || !KEY_ID_REGEX.test(keyId) || typeof assertion !== 'string') {
        return { success: false, reason: 'appAttestFailed', message: 'App verification failed. Please try again.' };
    }
    if (!(await consumeChallenge(challenge))) {
        return { success: false, reason: 'appAttestFailed', message: 'App verification expired. Please try again.' };
    }

    const path = String(req.originalUrl || req.url || '').split('?')[0];
    const clientData = buildRequestClientData(
        /** @type {string} */ (challenge),
        req.method,
        path,
        /** @type {any} */ (req).rawBody
    );

    const ref = firestore.collection(KEYS_COLLECTION).doc(keyDocId(keyId));
    try {
        await firestore.runTransaction(async (/** @type {any} */ tx) => {
            const doc = await tx.get(ref);
            if (!doc.exists) throw new AppAttestError('unknownKey', 'App Attest key is not registered.');
            const stored = doc.data() || {};
            if (stored.environment === 'development' && !allowsDevelopmentEnvironment()) {
                throw new AppAttestError('invalidAssertion', 'Development App Attest environment is not accepted.');
            }
            const { counter } = verifyAssertion({
                assertion,
                clientData,
                publicKeyPem: stored.publicKeyPem,
                appId: stored.appId,
                previousCounter: Number(stored.signCount) || 0
            });
            tx.update(ref, { signCount: counter, lastUsedAt: Date.now() });
        });
        return { success: true };
    } catch (err) {
        const reason = err instanceof AppAttestError && err.reason === 'unknownKey' ? 'appAttestKeyUnknown' : 'appAttestFailed';
        if (!(err instanceof AppAttestError)) console.error('[AppAttest] Assertion verification error:', err);
        return { success: false, reason, message: 'App verification failed. Please try again.' };
    }
}

module.exports = {
    APPLE_APP_ATTEST_ROOT_CA_PEM,
    AppAttestError,
    getAppIds,
    isAppAttestEnabled,
    allowsDevelopmentEnvironment,
    extractNonceFromCredentialCert,
    verifyAttestation,
    verifyAssertion,
    buildRequestClientData,
    issueChallenge,
    consumeChallenge,
    registerAttestedKey,
    hasAppAttestHeaders,
    verifyRequestAssertion
};
