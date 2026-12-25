const crypto = require('crypto');
const express = require('express');
const { AUTH_CONSTANTS, getRandomAvatar } = require('../constants.js');
const { db, isUserDeleted } = require('../services/firebase.js');
const {
    normalizeUsername,
    generateToken,
    generatePasskeyRegisterOptions,
    verifyPasskeyRegister,
    generatePasskeyLoginOptions,
    verifyPasskeyLogin,
    resolveCleanRegistrationUserId,
    setEphemeralChallenge,
    consumeEphemeralChallenge,
    maybeIssuePairReauthToken
} = require('../services/authService.js');
const { requireAuth, requireReauth } = require('../middleware/authMiddleware.js');
const {
    generateSessionId,
    createSessionRecord,
    appendSession
} = require('../services/sessionService.js');
const { verifyAuthBotCheck } = require('../services/botCheckService.js');
const { getUuidBan, buildBannedResponse, normalizeBanReason } = require('../services/banService.js');

const router = express.Router();

router.post('/register-passkey-options', async (req, res) => {
    const { username, currentUserId } = req.body || {};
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
    try {
        const accountDoc = await db.collection('accounts').doc(cleanUsername).get();
        if (accountDoc.exists) {
            return res.status(409).json({ reason: 'usernameTaken', message: 'This username is already taken.' });
        }

        const candidateBan = await getUuidBan(currentUserId);
        if (candidateBan.banned) {
            return res.status(403).json(buildBannedResponse('uuid', candidateBan.reason, currentUserId));
        }

        const finalUserId = await resolveCleanRegistrationUserId(currentUserId, cleanUsername);
        const options = await generatePasskeyRegisterOptions(username.trim(), finalUserId, [], req);
        const challengeKey = `reg_${cleanUsername}`;
        await setEphemeralChallenge(challengeKey, {
            challenge: options.challenge,
            userId: finalUserId,
            username: username.trim(),
            expiresAt: Date.now() + AUTH_CONSTANTS.CHALLENGE_TTL_MS
        });

        res.status(200).json(options);
    } catch (err) {
        console.error('[Auth] Passkey reg options error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to generate passkey options.' });
    }
});

router.post('/register-passkey-verify', async (req, res) => {
    const { username, currentUserId, attestationResponse, deviceName, passkeyName } = req.body || {};
    const candidateName = passkeyName || deviceName || '';
    const finalPasskeyName = typeof candidateName === 'string' && candidateName.trim() ? candidateName.trim() : 'Passkey';
    const cleanUsername = normalizeUsername(username);

    if (!cleanUsername || !attestationResponse) {
        return res.status(400).json({ reason: 'invalidPayload', message: 'Missing required registration parameters.' });
    }

    const challengeKey = `reg_${cleanUsername}`;
    const stored = await consumeEphemeralChallenge(challengeKey);
    if (!stored) {
        return res.status(400).json({ reason: 'challengeExpired', message: 'Registration challenge expired. Please retry.' });
    }

    try {
        const credential = await verifyPasskeyRegister(attestationResponse, stored.challenge, req);

        const candidateUserId = stored.userId || currentUserId;
        const candidateBan = await getUuidBan(candidateUserId);
        if (candidateBan.banned) {
            return res.status(403).json(buildBannedResponse('uuid', candidateBan.reason, candidateUserId));
        }
        let finalUserId = await resolveCleanRegistrationUserId(candidateUserId, cleanUsername);
        const accountRef = db.collection('accounts').doc(cleanUsername);
        const displayUsername = stored.username || username.trim();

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
                passwordHash: null,
                avatar: initialAvatar,
                passkeys: [{
                    ...credential,
                    deviceName: finalPasskeyName,
                    createdAt: Date.now()
                }],
                sessions: [sessionRecord],
                createdAt: Date.now()
            });

            transaction.set(userRef, {
                ownerAccount: cleanUsername,
                authRequired: true
            }, { merge: true });

            if (credential.credentialID) {
                transaction.set(db.collection('passkeyCredentials').doc(credential.credentialID), {
                    username: cleanUsername,
                    createdAt: Date.now()
                });
            }
        });

        const token = generateToken({ username: displayUsername, userId: finalUserId }, sessionId);
        const pairReauth = await maybeIssuePairReauthToken(req, {
            username: displayUsername,
            userId: finalUserId,
            sid: sessionId,
            method: 'passkey'
        });
        res.status(201).json({
            token,
            username: displayUsername,
            userId: finalUserId,
            avatar: initialAvatar,
            hasPassword: false,
            passkeysCount: 1,
            isSupporter: false,
            reauthGraceRemainingMs: AUTH_CONSTANTS.REAUTH_WINDOW_MS,
            ...pairReauth
        });
    } catch (err) {
        if (/** @type {any} */ (err).code === 'ALREADY_EXISTS') {
            return res.status(409).json({ reason: 'usernameTaken', message: 'This username is already taken.' });
        }
        console.error('[Auth] Passkey registration verification failed:', err);
        res.status(400).json({ reason: 'passkeyFailed', message: 'Passkey verification failed.' });
    }
});

router.post('/login-passkey-options', async (req, res) => {
    const { username } = req.body || {};
    let account = null;

    try {
        if (username) {
            const cleanUsername = normalizeUsername(username);
            if (cleanUsername) {
                const doc = await db.collection('accounts').doc(cleanUsername).get();
                if (doc.exists) {
                    account = doc.data();
                }
            }
        }

        const options = await generatePasskeyLoginOptions(account?.passkeys, req);
        const challengeId = `login_${crypto.randomUUID()}`;
        const challengePayload = {
            challenge: options.challenge,
            expiresAt: Date.now() + AUTH_CONSTANTS.CHALLENGE_TTL_MS,
            ...(account?.username ? { username: account.username.toLowerCase() } : {})
        };
        await setEphemeralChallenge(challengeId, challengePayload);

        res.status(200).json({ options, challengeId });
    } catch (err) {
        console.error('[Auth] Login passkey options error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to generate login options.' });
    }
});

router.post('/login-passkey-verify', async (req, res) => {
    const { challengeId, assertionResponse, username } = req.body || {};
    if (!challengeId || !assertionResponse) {
        return res.status(400).json({ reason: 'invalidPayload', message: 'Challenge ID and assertion response required.' });
    }

    const stored = await consumeEphemeralChallenge(challengeId);
    if (!stored) {
        return res.status(400).json({ reason: 'challengeExpired', message: 'Sign-in challenge expired. Please retry.' });
    }

    try {
        let accountDoc = null;
        const targetUsername = normalizeUsername(username) || stored.username;

        if (targetUsername) {
            const doc = await db.collection('accounts').doc(targetUsername).get();
            if (doc.exists) accountDoc = doc;
        }

        if (!accountDoc) {
            const credentialId = assertionResponse.id;
            if (typeof credentialId === 'string' && /^[A-Za-z0-9_-]{1,512}$/.test(credentialId)) {
                const indexDoc = await db.collection('passkeyCredentials').doc(credentialId).get();
                if (indexDoc.exists && indexDoc.data()?.username) {
                    const doc = await db.collection('accounts').doc(indexDoc.data().username).get();
                    if (doc.exists) accountDoc = doc;
                }
            }
        }

        if (!accountDoc || !accountDoc.exists) {
            return res.status(404).json({ reason: 'accountNotFound', message: 'Account not found for this passkey.' });
        }

        const account = accountDoc.data();
        const passkeys = account.passkeys || [];
        const passkeyIndex = passkeys.findIndex(pk => pk.credentialID === assertionResponse.id);

        if (passkeyIndex === -1) {
            return res.status(401).json({ reason: 'passkeyNotFound', message: 'Passkey is not associated with this account.' });
        }

        const storedPasskey = passkeys[passkeyIndex];
        const newCounter = await verifyPasskeyLogin(assertionResponse, stored.challenge, storedPasskey, req);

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
        const targetCredentialID = storedPasskey.credentialID;
        const txResult = await db.runTransaction(async (tx) => {
            const freshDoc = /** @type {any} */ (await tx.get(accountDoc.ref));
            if (!freshDoc.exists) {
                return { ok: false, status: 401, body: { reason: 'passkeyNotFound', message: 'Passkey is not associated with this account.' } };
            }
            const freshAccount = freshDoc.data() || {};
            const freshPasskeys = Array.isArray(freshAccount.passkeys) ? freshAccount.passkeys.map(pk => ({ ...pk })) : [];
            const freshIdx = freshPasskeys.findIndex(pk => pk.credentialID === targetCredentialID);
            if (freshIdx === -1) {
                return { ok: false, status: 401, body: { reason: 'passkeyNotFound', message: 'Passkey is not associated with this account.' } };
            }
            freshPasskeys[freshIdx].counter = newCounter;
            const updatedSessions = appendSession(freshAccount.sessions, sessionRecord);
            tx.update(accountDoc.ref, {
                passkeys: freshPasskeys,
                sessions: updatedSessions
            });
            return { ok: true };
        });

        if (!txResult.ok) {
            return res.status(txResult.status).json(txResult.body);
        }

        const token = generateToken({ username: account.username, userId: account.userId }, sessionId);
        const pairReauth = await maybeIssuePairReauthToken(req, {
            username: account.username,
            userId: account.userId,
            sid: sessionId,
            method: 'passkey'
        });
        res.status(200).json({
            token,
            username: account.username,
            userId: account.userId,
            avatar: account.avatar,
            hasPassword: Boolean(account.passwordHash),
            passkeysCount: passkeys.length,
            isSupporter: Boolean(account.isSupporter),
            reauthGraceRemainingMs: AUTH_CONSTANTS.REAUTH_WINDOW_MS,
            ...pairReauth
        });
    } catch (err) {
        console.error('[Auth] Passkey login verification failed:', err);
        res.status(401).json({ reason: 'passkeyFailed', message: 'Passkey verification failed.' });
    }
});

router.post('/passkey/add-options', requireAuth, requireReauth('addPasskey', { allowGraceWindow: true }), async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    try {
        const cleanUsername = authUser.username.toLowerCase();
        const doc = await db.collection('accounts').doc(cleanUsername).get();
        if (!doc.exists) {
            return res.status(404).json({ reason: 'accountNotFound', message: 'Account not found.' });
        }

        const account = doc.data();
        const options = await generatePasskeyRegisterOptions(account.username, account.userId, account.passkeys || [], req);
        const challengeKey = `add_${cleanUsername}`;
        await setEphemeralChallenge(challengeKey, {
            challenge: options.challenge,
            userId: account.userId,
            username: account.username,
            reauthVerified: true,
            expiresAt: Date.now() + AUTH_CONSTANTS.CHALLENGE_TTL_MS
        });

        res.status(200).json(options);
    } catch (err) {
        console.error('[Auth] Add passkey options error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to generate passkey registration options.' });
    }
});

router.post('/passkey/add-verify', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    const { attestationResponse, deviceName, passkeyName } = req.body || {};
    const cleanUsername = authUser.username.toLowerCase();

    const challengeKey = `add_${cleanUsername}`;
    const stored = await consumeEphemeralChallenge(challengeKey);
    if (!stored) {
        return res.status(400).json({ reason: 'challengeExpired', message: 'Passkey challenge expired.' });
    }
    if (stored.reauthVerified !== true) {
        return res.status(403).json({
            reason: 'reauthRequired',
            scope: 'addPasskey',
            message: 'Passkey or password verification is required for this action.'
        });
    }

    try {
        const credential = await verifyPasskeyRegister(attestationResponse, stored.challenge, req);

        const accountRef = db.collection('accounts').doc(cleanUsername);
        const candidateName = passkeyName || deviceName || '';
        const finalPasskeyName = typeof candidateName === 'string' && candidateName.trim() ? candidateName.trim() : 'Passkey';

        const addResult = await db.runTransaction(async (tx) => {
            const doc = await tx.get(accountRef);
            if (!doc.exists) {
                return { status: 404, body: { reason: 'accountNotFound', message: 'Account not found.' } };
            }

            const passkeys = Array.isArray(doc.data()?.passkeys) ? [...doc.data().passkeys] : [];
            if (passkeys.some(pk => (pk.deviceName || '').trim().toLowerCase() === finalPasskeyName.toLowerCase())) {
                return { status: 409, body: { reason: 'duplicateDeviceName', message: 'A passkey with this name already exists.' } };
            }

            passkeys.push({
                ...credential,
                deviceName: finalPasskeyName,
                createdAt: Date.now()
            });

            tx.update(accountRef, { passkeys });
            return { status: 200 };
        });

        if (addResult.status !== 200) {
            return res.status(addResult.status).json(addResult.body);
        }
        if (typeof credential.credentialID === 'string' && /^[A-Za-z0-9_-]{1,512}$/.test(credential.credentialID)) {
            await db.collection('passkeyCredentials').doc(credential.credentialID).set({
                username: cleanUsername,
                createdAt: Date.now()
            }).catch(() => {});
        }
        res.status(200).json({ message: 'Passkey registered successfully.' });
    } catch (err) {
        console.error('[Auth] Add passkey verify error:', err);
        res.status(400).json({ reason: 'passkeyFailed', message: 'Failed to verify new passkey.' });
    }
});

router.get('/passkeys', requireAuth, async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    try {
        const cleanUsername = authUser.username.toLowerCase();
        const doc = await db.collection('accounts').doc(cleanUsername).get();
        if (!doc.exists) {
            return res.status(404).json({ reason: 'accountNotFound', message: 'Account not found.' });
        }

        const passkeys = (doc.data()?.passkeys || []).map(pk => ({
            credentialID: pk.credentialID,
            deviceName: pk.deviceName || 'Passkey Device',
            createdAt: pk.createdAt || Date.now()
        }));

        res.status(200).json({ passkeys });
    } catch (err) {
        console.error('[Auth] Fetch passkeys error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to fetch passkeys.' });
    }
});

router.delete('/passkeys/:credentialId', requireAuth, requireReauth('deletePasskey', { allowGraceWindow: true }), async (req, res) => {
    const authUser = /** @type {any} */ (req).authUser;
    const credentialId = req.params.credentialId;
    if (typeof credentialId !== 'string' || !/^[A-Za-z0-9_-]{1,512}$/.test(credentialId)) {
        return res.status(400).json({ reason: 'invalidCredentialId', message: 'Invalid passkey credential ID.' });
    }
    const cleanUsername = authUser.username.toLowerCase();

    try {
        const accountRef = db.collection('accounts').doc(cleanUsername);
        const delResult = await db.runTransaction(async (tx) => {
            const doc = await tx.get(accountRef);
            if (!doc.exists) {
                return { status: 404, body: { reason: 'accountNotFound', message: 'Account not found.' } };
            }

            const account = doc.data();
            const passkeys = account?.passkeys || [];
            const filtered = passkeys.filter(pk => pk.credentialID !== credentialId);

            if (filtered.length === passkeys.length) {
                return { status: 404, body: { reason: 'passkeyNotFound', message: 'Passkey not found.' } };
            }

            if (filtered.length === 0 && !account?.passwordHash) {
                return {
                    status: 400,
                    body: {
                        reason: 'lastCredentialRequired',
                        message: 'Cannot delete the only sign-in method for this account.'
                    }
                };
            }

            /** @type {Record<string, any>} */
            const updatePayload = { passkeys: filtered };
            let updatedAvatar = account?.avatar;
            if (filtered.length === 0 && account?.avatar === 'aq_ranked_bonus') {
                updatedAvatar = getRandomAvatar();
                updatePayload.avatar = updatedAvatar;
            }

            tx.update(accountRef, updatePayload);
            return {
                status: 200,
                body: {
                    message: 'Passkey deleted successfully.',
                    ...(updatePayload.avatar ? { avatar: updatedAvatar } : {})
                }
            };
        });

        if (delResult.status !== 200) {
            return res.status(delResult.status).json(delResult.body);
        }

        if (typeof credentialId === 'string' && credentialId) {
            await db.collection('passkeyCredentials').doc(credentialId).delete().catch(() => {});
        }
        res.status(200).json(delResult.body);
    } catch (err) {
        console.error('[Auth] Delete passkey error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to delete passkey.' });
    }
});

module.exports = router;
