const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { isoCBOR } = require('@simplewebauthn/server/helpers');

const {
    verifyAttestation,
    verifyAssertion,
    buildRequestClientData,
    issueChallenge,
    consumeChallenge,
    verifyRequestAssertion,
    allowsDevelopmentEnvironment
} = require('../services/appAttestService.js');
const { verifyAuthBotCheck } = require('../services/botCheckService.js');

function sha256(data) {
    return crypto.createHash('sha256').update(data).digest();
}

function derLength(len) {
    if (len < 0x80) return Buffer.from([len]);
    const bytes = [];
    let n = len;
    while (n > 0) {
        bytes.unshift(n & 0xff);
        n >>= 8;
    }
    return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTlv(tag, content) {
    return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function makeUncompressedPoint(pubKey) {
    const jwk = pubKey.export({ format: 'jwk' });
    return Buffer.concat([
        Buffer.from([0x04]),
        Buffer.from(jwk.x, 'base64url'),
        Buffer.from(jwk.y, 'base64url')
    ]);
}

function generateTestAttestationFixture({
    appId = '7DF6CDU36T.com.clashcalc.app',
    aaguid = Buffer.from('appattestdevelop', 'ascii'),
    counter = 0,
    challenge = 'test-challenge-43-bytes-base64url-padded-000',
    tamperNonce = false
} = {}) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'appattest-test-'));
    try {
        const rootKey = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
        const intKey = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
        const credKey = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });

        fs.writeFileSync(path.join(tmp, 'root.key'), rootKey.privateKey.export({ type: 'pkcs8', format: 'pem' }));
        fs.writeFileSync(path.join(tmp, 'int.key'), intKey.privateKey.export({ type: 'pkcs8', format: 'pem' }));
        fs.writeFileSync(path.join(tmp, 'cred.key'), credKey.privateKey.export({ type: 'pkcs8', format: 'pem' }));

        const caExt = [
            '[ca_ext]',
            'basicConstraints = critical,CA:true',
            'keyUsage = critical,keyCertSign,cRLSign',
            'subjectKeyIdentifier = hash',
            'authorityKeyIdentifier = keyid:always,issuer'
        ].join('\n');
        fs.writeFileSync(path.join(tmp, 'ca.cnf'), caExt);

        execFileSync('openssl', [
            'req', '-new', '-x509', '-key', path.join(tmp, 'root.key'),
            '-out', path.join(tmp, 'root.crt'), '-days', '365',
            '-subj', '/CN=Test App Attest Root/O=Test', '-extensions', 'ca_ext',
            '-config', path.join(tmp, 'ca.cnf'), '-addext', 'basicConstraints=critical,CA:true',
            '-addext', 'keyUsage=critical,keyCertSign,cRLSign'
        ]);

        execFileSync('openssl', [
            'req', '-new', '-key', path.join(tmp, 'int.key'),
            '-out', path.join(tmp, 'int.csr'), '-subj', '/CN=Test App Attest Int/O=Test'
        ]);
        execFileSync('openssl', [
            'x509', '-req', '-in', path.join(tmp, 'int.csr'),
            '-CA', path.join(tmp, 'root.crt'), '-CAkey', path.join(tmp, 'root.key'), '-CAcreateserial',
            '-out', path.join(tmp, 'int.crt'), '-days', '365',
            '-extfile', path.join(tmp, 'ca.cnf'), '-extensions', 'ca_ext'
        ]);

        const point = makeUncompressedPoint(credKey.publicKey);
        const keyIdBuf = sha256(point);
        const keyId = keyIdBuf.toString('base64');

        const counterBuf = Buffer.alloc(4);
        counterBuf.writeUInt32BE(counter, 0);
        const credLenBuf = Buffer.alloc(2);
        credLenBuf.writeUInt16BE(keyIdBuf.length, 0);
        const authData = Buffer.concat([
            sha256(appId),
            Buffer.from([0x40]),
            counterBuf,
            aaguid,
            credLenBuf,
            keyIdBuf
        ]);

        const clientData = Buffer.from(challenge, 'utf8');
        let nonce = sha256(Buffer.concat([authData, sha256(clientData)]));
        if (tamperNonce) nonce = sha256('tampered');

        // ASN.1 structure inside OID 1.2.840.113635.100.8.2: SEQUENCE { [1] OCTET STRING <32-byte nonce> }
        const extDer = derTlv(0x30, derTlv(0xa1, derTlv(0x04, nonce)));
        fs.writeFileSync(path.join(tmp, 'cred.cnf'), [
            '[cred_ext]',
            'basicConstraints = critical,CA:false',
            'keyUsage = critical,digitalSignature',
            `1.2.840.113635.100.8.2 = DER:${extDer.toString('hex')}`
        ].join('\n'));

        execFileSync('openssl', [
            'req', '-new', '-key', path.join(tmp, 'cred.key'),
            '-out', path.join(tmp, 'cred.csr'), '-subj', '/CN=Test Credential'
        ]);
        execFileSync('openssl', [
            'x509', '-req', '-in', path.join(tmp, 'cred.csr'),
            '-CA', path.join(tmp, 'int.crt'), '-CAkey', path.join(tmp, 'int.key'), '-CAcreateserial',
            '-out', path.join(tmp, 'cred.crt'), '-days', '365',
            '-extfile', path.join(tmp, 'cred.cnf'), '-extensions', 'cred_ext'
        ]);

        const rootPem = fs.readFileSync(path.join(tmp, 'root.crt'), 'utf8');
        const intDer = new crypto.X509Certificate(fs.readFileSync(path.join(tmp, 'int.crt'))).raw;
        const credDer = new crypto.X509Certificate(fs.readFileSync(path.join(tmp, 'cred.crt'))).raw;

        const attStmtMap = new Map();
        attStmtMap.set('x5c', [new Uint8Array(credDer), new Uint8Array(intDer)]);
        attStmtMap.set('receipt', new Uint8Array(Buffer.from('dummy-receipt')));

        const attMap = new Map();
        attMap.set('fmt', 'apple-appattest');
        attMap.set('attStmt', attStmtMap);
        attMap.set('authData', new Uint8Array(authData));

        const attObj = isoCBOR.encode(attMap);

        return {
            keyId,
            attestationObject: Buffer.from(attObj).toString('base64'),
            clientData,
            rootPem,
            credPrivateKey: credKey.privateKey,
            credPublicKeyPem: credKey.publicKey.export({ type: 'spki', format: 'pem' }),
            appId
        };
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

function signAssertion({ appId, counter, clientData, privateKey }) {
    const counterBuf = Buffer.alloc(4);
    counterBuf.writeUInt32BE(counter, 0);
    const authenticatorData = Buffer.concat([sha256(appId), Buffer.from([0x01]), counterBuf]);
    const nonce = sha256(Buffer.concat([authenticatorData, sha256(clientData)]));
    const signature = crypto.sign('sha256', nonce, privateKey);
    const assertionMap = new Map();
    assertionMap.set('signature', new Uint8Array(signature));
    assertionMap.set('authenticatorData', new Uint8Array(authenticatorData));
    return Buffer.from(isoCBOR.encode(assertionMap)).toString('base64');
}

describe('Apple App Attest Service Suite', () => {
    const ENV_KEYS = ['APP_ATTEST_ENABLED', 'APP_ATTEST_ALLOW_DEVELOPMENT', 'APP_ATTEST_APP_IDS', 'TURNSTILE_SECRET_KEY', 'TURNSTILE_ENABLED', 'NODE_ENV'];
    const saved = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]));

    beforeEach(() => {
        for (const k of ENV_KEYS) delete process.env[k];
    });

    afterEach(() => {
        for (const k of ENV_KEYS) {
            if (saved[k] === undefined) delete process.env[k];
            else process.env[k] = saved[k];
        }
    });

    test('verifyAttestation validates cert chain, nonce, keyId, appId, and counter', () => {
        const fx = generateTestAttestationFixture();
        const res = verifyAttestation({
            keyId: fx.keyId,
            attestationObject: fx.attestationObject,
            clientData: fx.clientData,
            appIds: [fx.appId],
            allowDevelopment: true,
            rootCertPem: fx.rootPem
        });
        assert.equal(res.appId, fx.appId);
        assert.equal(res.environment, 'development');
        assert.ok(res.publicKeyPem.includes('BEGIN PUBLIC KEY'));
    });

    test('verifyAttestation rejects development environment when allowDevelopment is false and accepts production AAGUID', () => {
        const devFx = generateTestAttestationFixture();
        assert.throws(() => verifyAttestation({
            keyId: devFx.keyId,
            attestationObject: devFx.attestationObject,
            clientData: devFx.clientData,
            appIds: [devFx.appId],
            allowDevelopment: false,
            rootCertPem: devFx.rootPem
        }), /Development App Attest environment/);

        const prodFx = generateTestAttestationFixture({
            aaguid: Buffer.concat([Buffer.from('appattest', 'ascii'), Buffer.alloc(7)])
        });
        const prodRes = verifyAttestation({
            keyId: prodFx.keyId,
            attestationObject: prodFx.attestationObject,
            clientData: prodFx.clientData,
            appIds: [prodFx.appId],
            allowDevelopment: false,
            rootCertPem: prodFx.rootPem
        });
        assert.equal(prodRes.environment, 'production');
    });

    test('verifyAttestation rejects tampered nonce, mismatched appId, and non-zero counter', () => {
        const badNonce = generateTestAttestationFixture({ tamperNonce: true });
        assert.throws(() => verifyAttestation({
            keyId: badNonce.keyId,
            attestationObject: badNonce.attestationObject,
            clientData: badNonce.clientData,
            appIds: [badNonce.appId],
            allowDevelopment: true,
            rootCertPem: badNonce.rootPem
        }), /nonce mismatch/);

        const badCounter = generateTestAttestationFixture({ counter: 1 });
        assert.throws(() => verifyAttestation({
            keyId: badCounter.keyId,
            attestationObject: badCounter.attestationObject,
            clientData: badCounter.clientData,
            appIds: [badCounter.appId],
            allowDevelopment: true,
            rootCertPem: badCounter.rootPem
        }), /counter must be zero/);

        const wrongApp = generateTestAttestationFixture();
        assert.throws(() => verifyAttestation({
            keyId: wrongApp.keyId,
            attestationObject: wrongApp.attestationObject,
            clientData: wrongApp.clientData,
            appIds: ['7DF6CDU36T.com.other.app'],
            allowDevelopment: true,
            rootCertPem: wrongApp.rootPem
        }), /different app/);
    });

    test('verifyAssertion validates ECDSA signature, body binding, and monotonic counter', () => {
        const fx = generateTestAttestationFixture();
        const body = Buffer.from(JSON.stringify({ username: 'chief', password: 'secret' }), 'utf8');
        const clientData = buildRequestClientData('chal123', 'POST', '/api/auth/login-password', body);

        const assertion = signAssertion({
            appId: fx.appId,
            counter: 1,
            clientData,
            privateKey: fx.credPrivateKey
        });

        const ok = verifyAssertion({
            assertion,
            clientData,
            publicKeyPem: fx.credPublicKeyPem,
            appId: fx.appId,
            previousCounter: 0
        });
        assert.equal(ok.counter, 1);

        // Counter rollback/replay rejected
        assert.throws(() => verifyAssertion({
            assertion,
            clientData,
            publicKeyPem: fx.credPublicKeyPem,
            appId: fx.appId,
            previousCounter: 1
        }), /counter did not increase/);

        // Tampered request body rejected
        const tamperedData = buildRequestClientData('chal123', 'POST', '/api/auth/login-password', Buffer.from('{}'));
        assert.throws(() => verifyAssertion({
            assertion,
            clientData: tamperedData,
            publicKeyPem: fx.credPublicKeyPem,
            appId: fx.appId,
            previousCounter: 0
        }), /signature is invalid/);
    });

    test('issueChallenge + verifyRequestAssertion + verifyAuthBotCheck work end-to-end with single-use challenges', async () => {
        const fx = generateTestAttestationFixture();
        const store = new Map();
        const docId = Buffer.from(fx.keyId, 'base64').toString('base64url');
        store.set(`appAttestKeys/${docId}`, {
            keyId: fx.keyId,
            publicKeyPem: fx.credPublicKeyPem,
            appId: fx.appId,
            environment: 'development',
            signCount: 0
        });

        const mockFirestore = {
            collection(name) {
                return {
                    doc(id) {
                        const path = `${name}/${id}`;
                        return {
                            path,
                            async get() {
                                const data = store.get(path);
                                return { exists: Boolean(data), data: () => data };
                            },
                            async set(v) { store.set(path, v); },
                            async delete() { store.delete(path); }
                        };
                    }
                };
            },
            async runTransaction(fn) {
                const tx = {
                    async get(ref) { return ref.get(); },
                    update(ref, patch) {
                        const prev = store.get(ref.path) || {};
                        store.set(ref.path, { ...prev, ...patch });
                    },
                    delete(ref) { store.delete(ref.path); }
                };
                return fn(tx);
            }
        };

        const { challenge } = await issueChallenge();
        const rawBody = Buffer.from(JSON.stringify({ username: 'chief', password: 'password123' }), 'utf8');
        const clientData = buildRequestClientData(challenge, 'POST', '/api/auth/login-password', rawBody);
        const assertion = signAssertion({ appId: fx.appId, counter: 1, clientData, privateKey: fx.credPrivateKey });

        const req = {
            method: 'POST',
            originalUrl: '/api/auth/login-password',
            rawBody,
            headers: {
                'x-app-attest-key-id': fx.keyId,
                'x-app-attest-challenge': challenge,
                'x-app-attest-assertion': assertion
            }
        };

        const first = await verifyRequestAssertion(/** @type {any} */ (req), mockFirestore);
        assert.equal(first.success, true);
        assert.equal(store.get(`appAttestKeys/${docId}`).signCount, 1);

        // Single-use challenge cannot be replayed even with a valid assertion
        const replay = await verifyRequestAssertion(/** @type {any} */ (req), mockFirestore);
        assert.equal(replay.success, false);
        assert.equal(replay.reason, 'appAttestFailed');

        // Without App Attest headers, verifyAuthBotCheck falls back to Turnstile (bypassed when no secret key)
        const browserReq = { headers: {}, body: {} };
        const fallback = await verifyAuthBotCheck(/** @type {any} */ (browserReq));
        assert.equal(fallback.success, true);
        assert.equal(fallback.bypassed, true);
    });

    test('allowsDevelopmentEnvironment fails closed in production by default', () => {
        process.env.NODE_ENV = 'production';
        assert.equal(allowsDevelopmentEnvironment(), false);

        process.env.APP_ATTEST_ALLOW_DEVELOPMENT = 'true';
        assert.equal(allowsDevelopmentEnvironment(), true);

        delete process.env.APP_ATTEST_ALLOW_DEVELOPMENT;
        process.env.NODE_ENV = 'development';
        assert.equal(allowsDevelopmentEnvironment(), true);
    });

    test('consumeChallenge rejects invalid formats cleanly', async () => {
        assert.equal(await consumeChallenge('short'), false);
    });
});
