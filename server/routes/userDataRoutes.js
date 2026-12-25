const express = require('express');
const rateLimit = require('express-rate-limit');
const { RATE_LIMIT_DEFAULTS, SERVER_CONSTANTS } = require('../constants.js');
const { isValidUserId, isValidTag, normalizeTag, compareVersions } = require('../utils/validation.js');
const { db, FieldValue, isUserDeleted } = require('../services/firebase.js');
const { extractAuthUser, rejectRevokedSession, isAuthorizedForUser, verifyReauthProof } = require('../middleware/authMiddleware.js');
const { touchSessionActivity } = require('../services/sessionService.js');
const {
    validateClientClock,
    resolveSafeStoredTimestamp,
    isLegacyOreCalcOrigin,
    isRestrictedFromOreCalc,
    sanitizePlayerData,
    preserveExistingPlayerSlices,
    hydratePlayerProfileFromCache,
    mergeIncomingUiSettings,
    requireMinAppVersion,
    sendAccountDeletionNotice
} = require('../services/userDataSanitizer.js');
const { getUuidBan, buildBannedResponse } = require('../services/banService.js');

/**
 * Rejects payloads containing malformed or future-skewed client timestamps before Firestore writes.
 *
 * @param {Record<string, any>} payload
 * @param {'save' | 'save-player' | 'preferences'} scope
 * @param {import('express').Response} res
 * @param {number} [nowMs=Date.now()]
 * @returns {boolean} True when HTTP 400 was sent.
 */
function rejectIfInvalidClientClock(payload, scope, res, nowMs = Date.now()) {
    const check = validateClientClock(payload, { nowMs, scope });
    if (!check.valid) {
        res.status(400).json({
            reason: 'invalidSystemClock',
            message: 'Your device clock appears to be out of sync. Please enable automatic date and time on your device and try again.',
            serverTime: new Date(nowMs).toISOString()
        });
        return true;
    }
    return false;
}

/**
 * Checks deleted and banned status in parallel for a userId.
 * Writes HTTP 410 or 403 directly when blocked and returns true.
 *
 * @param {string} userId
 * @param {import('express').Response} res
 * @returns {Promise<boolean>} True if request was rejected.
 */
async function rejectIfDeletedOrBanned(userId, res) {
    const [deleted, uuidBan] = await Promise.all([
        isUserDeleted(userId),
        getUuidBan(userId)
    ]);
    if (deleted) {
        res.status(410).json({ reason: 'deletedUser', message: 'This user account has been permanently deleted.' });
        return true;
    }
    if (uuidBan.banned) {
        res.status(403).json(buildBannedResponse('uuid', uuidBan.reason, userId));
        return true;
    }
    return false;
}

const router = express.Router();
// @ts-ignore
const sensitiveLimiter = rateLimit(RATE_LIMIT_DEFAULTS.sensitive);

router.use(extractAuthUser);
router.use(rejectRevokedSession);
router.use((_req, res, next) => {
    if (typeof res.setHeader === 'function') {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
    }
    next();
});

router.post('/save', requireMinAppVersion, async (req, res) => {
    const { userId, data } = req.body || {};

    if (!isValidUserId(userId)) {
        return res.status(400).json({ reason: 'invalidUserId', message: 'Invalid user ID format.' });
    }

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return res.status(400).json({ reason: 'invalidPayload', message: 'Valid user data object is required.' });
    }

    const nowMs = Date.now();
    if (rejectIfInvalidClientClock(data, 'save', res, nowMs)) {
        return;
    }

    try {
        // Check size against Firestore's 1MB (1,048,576 bytes) document limit
        const dataSize = Buffer.byteLength(JSON.stringify(data), 'utf8');
        if (dataSize > 1040000) {
            return res.status(413).json({ reason: 'payloadTooLarge', message: 'User state data exceeds the maximum 1MB storage limit.' });
        }

        if (await rejectIfDeletedOrBanned(userId, res)) {
            return;
        }

        if (/** @type {any} */ (req).authUser && /** @type {any} */ (req).authUser.userId !== userId) {
            return res.status(403).json({
                reason: 'unauthorizedAccess',
                message: 'Authenticated users can only access their own user ID.'
            });
        }

        const userRef = db.collection('userStates').doc(userId);

        // Prevent older clients from overwriting newer version data in Firestore
        const doc = await userRef.get();
        let existingData = null;
        if (doc.exists) {
            existingData = doc.data();
            if (isLegacyOreCalcOrigin(req) && isRestrictedFromOreCalc(existingData)) {
                return res.status(423).json({
                    reason: 'accountMigratedToClashCalc',
                    message: 'This account has been migrated to ClashCalc and cannot be modified from OreCalc.',
                    isMigratedToClashCalc: true
                });
            }
            if (!(await isAuthorizedForUser(userId, /** @type {any} */ (req).authUser, existingData))) {
                return res.status(403).json({
                    reason: 'unauthorizedAccess',
                    message: 'Authentication required to modify this account.'
                });
            }
            const existingVersion = existingData.appVersion || '1.0.0';
            const clientVersion = String(req.headers['x-app-version'] || data.appVersion || '1.0.0');
            if (compareVersions(clientVersion, existingVersion) < 0) {
                return res.status(426).json({
                    reason: 'downgradeProhibited',
                    message: 'A newer version of data exists on this account. Update required.'
                });
            }
        }

        const batch = db.batch();

        const allPlayers = data.allPlayersData || {};
        const uiSettings = mergeIncomingUiSettings(data.uiSettings, existingData?.uiSettings);

        const validTags = (Array.isArray(data.savedPlayerTags) ? data.savedPlayerTags : [])
            .map(t => normalizeTag(t))
            .filter(t => isValidTag(t));

        if (!doc.exists && !(/** @type {any} */ (req).authUser) && validTags.length === 0) {
            return res.status(400).json({
                reason: 'noPlayerTags',
                message: 'Cannot initialize unauthenticated cloud state without valid player tags.'
            });
        }

        const incomingResetEpoch = typeof data.stateResetEpoch === 'number'
            ? data.stateResetEpoch
            : (typeof uiSettings.stateResetEpoch === 'number' ? uiSettings.stateResetEpoch : 0);
        const existingResetEpoch = typeof existingData?.stateResetEpoch === 'number'
            ? existingData.stateResetEpoch
            : (typeof existingData?.uiSettings?.stateResetEpoch === 'number' ? existingData.uiSettings.stateResetEpoch : 0);
        const isResetTransition = incomingResetEpoch > existingResetEpoch;

        if ((existingData?.authRequired === true || Boolean(/** @type {any} */ (req).authUser)) && isResetTransition) {
            if (!(await verifyReauthProof(req, res, 'resetVillageData', { allowGraceWindow: true }))) {
                return;
            }
        }

        const incomingTagsTs = Number(data.savedPlayerTagsUpdatedAt) || 0;
        const existingTagsTs = Number(existingData?.savedPlayerTagsUpdatedAt) || 0;
        let resolvedSavedTags = validTags;
        let resolvedTagsTs = incomingTagsTs;
        if (!isResetTransition && existingTagsTs > incomingTagsTs && Array.isArray(existingData?.savedPlayerTags)) {
            resolvedSavedTags = existingData.savedPlayerTags
                .map(t => normalizeTag(t))
                .filter(t => isValidTag(t));
            resolvedTagsTs = existingTagsTs;
        }

        /** @type {Record<string, any>} */
        const globalData = {
            appVersion: data.appVersion || SERVER_CONSTANTS.MIN_SUPPORTED_APP_VERSION,
            savedPlayerTags: resolvedSavedTags,
            ...(resolvedTagsTs > 0 ? { savedPlayerTagsUpdatedAt: Math.trunc(resolvedTagsTs) } : {}),
            uiSettings,
            timestamp: data.timestamp || new Date(nowMs).toISOString(),
            isMigrated: true,
            isMigratedToClashCalc: true,
            migratedAt: existingData?.migratedAt || new Date().toISOString(),
            allPlayersData: FieldValue.delete(),
            ownerAccount: existingData?.ownerAccount ?? null,
            authRequired: existingData?.authRequired ?? false
        };

        if (typeof data.stateResetEpoch === 'number') {
            globalData.stateResetEpoch = data.stateResetEpoch;
        } else if (typeof uiSettings.stateResetEpoch === 'number') {
            globalData.stateResetEpoch = uiSettings.stateResetEpoch;
        } else if (typeof existingData?.stateResetEpoch === 'number') {
            globalData.stateResetEpoch = existingData.stateResetEpoch;
        }

        batch.set(userRef, globalData, { merge: true });

        const playersCollection = userRef.collection('players');
        const existingPlayersSnapshot = await playersCollection.get();
        const incomingCleanTags = new Set();
        const incomingSavedTags = new Set(Array.isArray(globalData.savedPlayerTags) ? globalData.savedPlayerTags.map(t => normalizeTag(t)) : []);

        for (const [tag, playerData] of Object.entries(allPlayers)) {
            if (isValidTag(tag) && playerData && typeof playerData === 'object') {
                const cleanedDocTag = normalizeTag(tag);
                incomingCleanTags.add(cleanedDocTag);
                const playerDocRef = playersCollection.doc(cleanedDocTag);
                const sanitizedPlayer = sanitizePlayerData(playerData);
                const existingDoc = existingPlayersSnapshot.docs.find(d => d.id === cleanedDocTag);
                const existingDocData = existingDoc ? existingDoc.data() : null;

                if (existingDocData) {
                    preserveExistingPlayerSlices(sanitizedPlayer, existingDocData);
                }

                // Save protection: do not clobber existing valid playerProfile with null/missing
                if (!sanitizedPlayer.playerProfile || !sanitizedPlayer.playerProfile.townHallLevel) {
                    if (existingDocData?.playerProfile) {
                        sanitizedPlayer.playerProfile = existingDocData.playerProfile;
                    } else {
                        const hydrated = await hydratePlayerProfileFromCache(cleanedDocTag, 'UserData Save');
                        if (hydrated) {
                            sanitizedPlayer.playerProfile = hydrated;
                        }
                    }
                }

                // Atomic overwrite without merge: true to purge obsolete fields (achievements/troops bloat)
                batch.set(playerDocRef, sanitizedPlayer);
            }
        }

        // Prune subcollection documents no longer present in incoming payload or savedPlayerTags
        if (!existingPlayersSnapshot.empty) {
            existingPlayersSnapshot.forEach(docSnap => {
                if (!incomingCleanTags.has(docSnap.id) && !incomingSavedTags.has(docSnap.id)) {
                    batch.delete(docSnap.ref);
                }
            });
        }

        await batch.commit();
        const authUser = /** @type {any} */ (req).authUser;
        if (authUser?.username && authUser?.sid) {
            void touchSessionActivity(authUser.username, authUser.sid, db);
        }
        res.status(200).json({ message: 'Data saved successfully.' });
    } catch (error) {
        console.error('Error saving user data:', error);
        res.status(500).json({ reason: 'internalError', message: 'Internal Server Error' });
    }
});

/**
 * Handles lightweight decoupled user preferences update.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 */
async function handleUpdatePreferences(req, res) {
    const { userId, preferences } = req.body || {};

    if (!isValidUserId(userId)) {
        return res.status(400).json({ reason: 'invalidUserId', message: 'Invalid user ID format.' });
    }

    if (!preferences || typeof preferences !== 'object' || Array.isArray(preferences)) {
        return res.status(400).json({ reason: 'invalidPayload', message: 'Valid preferences object is required.' });
    }

    const nowMs = Date.now();
    if (rejectIfInvalidClientClock(preferences, 'preferences', res, nowMs)) {
        return;
    }

    const payloadSize = Buffer.byteLength(JSON.stringify(preferences), 'utf8');
    if (payloadSize > 65536) {
        return res.status(413).json({ reason: 'payloadTooLarge', message: 'Preferences data exceeds storage limit.' });
    }

    try {
        if (await rejectIfDeletedOrBanned(userId, res)) {
            return;
        }

        if (/** @type {any} */ (req).authUser && /** @type {any} */ (req).authUser.userId !== userId) {
            return res.status(403).json({
                reason: 'unauthorizedAccess',
                message: 'Authenticated users can only access their own user ID.'
            });
        }

        const userRef = db.collection('userStates').doc(userId);
        const doc = await userRef.get();
        let existingData = null;
        if (doc.exists) {
            existingData = doc.data();
            if (isLegacyOreCalcOrigin(req) && isRestrictedFromOreCalc(existingData)) {
                return res.status(423).json({
                    reason: 'accountMigratedToClashCalc',
                    message: 'This account has been migrated to ClashCalc and cannot be modified from OreCalc.',
                    isMigratedToClashCalc: true
                });
            }
            if (!(await isAuthorizedForUser(userId, /** @type {any} */ (req).authUser, existingData))) {
                return res.status(403).json({
                    reason: 'unauthorizedAccess',
                    message: 'Authentication required to modify this account.'
                });
            }
        }

        const sanitized = mergeIncomingUiSettings(preferences, existingData?.uiSettings);
        const updateData = {
            uiSettings: sanitized,
            timestamp: resolveSafeStoredTimestamp(existingData?.timestamp, nowMs),
            isMigratedToClashCalc: true,
            migratedAt: existingData?.migratedAt || new Date(nowMs).toISOString()
        };

        if (!doc.exists) {
            if (!(/** @type {any} */ (req).authUser)) {
                return res.status(404).json({
                    reason: 'notFound',
                    message: 'Cannot save preferences for non-existent unauthenticated user.'
                });
            }
            updateData.appVersion = req.headers['x-app-version'] || SERVER_CONSTANTS.MIN_SUPPORTED_APP_VERSION;
            updateData.savedPlayerTags = [];
            updateData.isMigrated = true;
            updateData.ownerAccount = String((/** @type {any} */ (req).authUser).username || '').toLowerCase();
            updateData.authRequired = true;
        }

        await userRef.set(updateData, { merge: true });
        res.status(200).json({ message: 'Preferences updated successfully.' });
    } catch (error) {
        console.error('Error updating user preferences:', error);
        res.status(500).json({ reason: 'internalError', message: 'Internal Server Error' });
    }
}

router.patch('/preferences', requireMinAppVersion, handleUpdatePreferences);
router.post('/preferences', requireMinAppVersion, handleUpdatePreferences);

router.post('/save-player', requireMinAppVersion, async (req, res) => {
    const { userId, tag, playerData } = req.body || {};

    if (!isValidUserId(userId)) {
        return res.status(400).json({ reason: 'invalidUserId', message: 'Invalid user ID format.' });
    }

    if (!isValidTag(tag)) {
        return res.status(400).json({ reason: 'invalidTag', message: 'Invalid player tag format.' });
    }

    if (!playerData || typeof playerData !== 'object' || Array.isArray(playerData)) {
        return res.status(400).json({ reason: 'invalidPayload', message: 'Valid playerData object is required.' });
    }

    if (rejectIfInvalidClientClock(playerData, 'save-player', res)) {
        return;
    }

    const payloadSize = Buffer.byteLength(JSON.stringify(playerData), 'utf8');
    if (payloadSize > 1040000) {
        return res.status(413).json({ reason: 'payloadTooLarge', message: 'Player data exceeds the maximum 1MB storage limit.' });
    }

    try {
        if (await rejectIfDeletedOrBanned(userId, res)) {
            return;
        }

        if (/** @type {any} */ (req).authUser && /** @type {any} */ (req).authUser.userId !== userId) {
            return res.status(403).json({
                reason: 'unauthorizedAccess',
                message: 'Authenticated users can only access their own user ID.'
            });
        }

        const cleanedTag = normalizeTag(tag);
        const userRef = db.collection('userStates').doc(userId);
        const userDoc = await userRef.get();
        const existingUserData = userDoc.exists ? userDoc.data() : null;
        if (isLegacyOreCalcOrigin(req) && isRestrictedFromOreCalc(existingUserData)) {
            return res.status(423).json({
                reason: 'accountMigratedToClashCalc',
                message: 'This account has been migrated to ClashCalc and cannot be modified from OreCalc.',
                isMigratedToClashCalc: true
            });
        }
        if (userDoc.exists && !(await isAuthorizedForUser(userId, /** @type {any} */ (req).authUser, userDoc.data()))) {
            return res.status(403).json({
                reason: 'unauthorizedAccess',
                message: 'Authentication required to modify this account.'
            });
        }
        const playerDocRef = userRef.collection('players').doc(cleanedTag);
        const baseSanitizedPlayer = sanitizePlayerData(playerData);
        let cachedProfile = null;
        if (!baseSanitizedPlayer.playerProfile || !baseSanitizedPlayer.playerProfile.townHallLevel) {
            cachedProfile = await hydratePlayerProfileFromCache(cleanedTag, 'UserData SaveSingle');
        }

        const nowIso = new Date().toISOString();
        await db.runTransaction(async (tx) => {
            const existingDoc = await tx.get(playerDocRef);
            const existingDocData = existingDoc.exists ? existingDoc.data() : null;
            const mergedPlayer = { ...baseSanitizedPlayer };
            if (existingDocData) {
                preserveExistingPlayerSlices(mergedPlayer, existingDocData);
            }
            // Save protection: do not clobber existing valid playerProfile with null/missing
            if (!mergedPlayer.playerProfile || !mergedPlayer.playerProfile.townHallLevel) {
                if (existingDocData?.playerProfile) {
                    mergedPlayer.playerProfile = existingDocData.playerProfile;
                } else if (cachedProfile) {
                    mergedPlayer.playerProfile = cachedProfile;
                }
            }

            // Atomic overwrite without merge: true to prevent trapping deleted or obsolete properties
            tx.set(playerDocRef, mergedPlayer);
            tx.set(userRef, {
                timestamp: nowIso,
                isMigrated: true,
                isMigratedToClashCalc: true,
                migratedAt: existingUserData?.migratedAt || nowIso
            }, { merge: true });
        });
        const authUser = /** @type {any} */ (req).authUser;
        if (authUser?.username && authUser?.sid) {
            void touchSessionActivity(authUser.username, authUser.sid, db);
        }
        res.status(200).json({ message: 'Player data saved successfully.' });
    } catch (error) {
        console.error('Error saving single player data:', error);
        res.status(500).json({ reason: 'internalError', message: 'Internal Server Error' });
    }
});

router.get('/load/:userId', async (req, res) => {
    const userId = req.params.userId;

    if (!isValidUserId(userId)) {
        return res.status(400).json({ reason: 'invalidUserId', message: 'Invalid user ID format.' });
    }

    try {
        if (await rejectIfDeletedOrBanned(userId, res)) {
            return;
        }

        if (/** @type {any} */ (req).authUser && /** @type {any} */ (req).authUser.userId !== userId) {
            return res.status(403).json({
                reason: 'unauthorizedAccess',
                message: 'Authenticated users can only access their own user ID.'
            });
        }

        const userRef = db.collection('userStates').doc(userId);
        const doc = await userRef.get();
        if (!doc.exists) {
            return res.status(404).json({ reason: 'notFound', message: 'User data not found.' });
        }

        const mainData = doc.data();
        if (isLegacyOreCalcOrigin(req) && isRestrictedFromOreCalc(mainData)) {
            return res.status(423).json({
                reason: 'accountMigratedToClashCalc',
                message: 'This account has been migrated to ClashCalc and cannot be accessed from OreCalc.',
                isMigratedToClashCalc: true
            });
        }
        if (mainData?.authRequired && !(await isAuthorizedForUser(userId, /** @type {any} */ (req).authUser, mainData))) {
            return res.status(403).json({
                reason: 'unauthorizedAccess',
                message: 'Authentication required to access this account.'
            });
        }

        const playersSnapshot = await userRef.collection('players').get();
        const allPlayersData = mainData.allPlayersData || {};

        if (!playersSnapshot.empty) {
            for (const playerDoc of playersSnapshot.docs) {
                const pData = sanitizePlayerData(playerDoc.data());
                // Auto-healing: If playerProfile is missing or null, attempt hydration from playersCache
                if (!pData.playerProfile || !pData.playerProfile.townHallLevel) {
                    const hydrated = await hydratePlayerProfileFromCache(playerDoc.id, 'UserData Load');
                    if (hydrated) {
                        pData.playerProfile = hydrated;
                        playerDoc.ref.set({ playerProfile: hydrated }, { merge: true }).catch(() => {});
                    }
                }
                allPlayersData[playerDoc.id] = pData;
            }
        }

        // Restore any missing player subcollection documents that are present in savedPlayerTags
        if (Array.isArray(mainData.savedPlayerTags)) {
            for (const rawTag of mainData.savedPlayerTags) {
                const cleanTag = normalizeTag(rawTag);
                if (cleanTag && cleanTag !== 'DEFAULT0' && !allPlayersData[cleanTag]) {
                    const hydrated = await hydratePlayerProfileFromCache(cleanTag, 'UserData Load');
                    if (hydrated) {
                        const restoredDoc = {
                            playerProfile: hydrated,
                            currency: { code: 'USD', globalPricing: {} }
                        };
                        allPlayersData[cleanTag] = restoredDoc;
                        userRef.collection('players').doc(cleanTag).set(restoredDoc, { merge: true }).catch(() => {});
                    }
                }
            }
        }

        const assembledData = /** @type {any} */ ({
            ...mainData,
            allPlayersData
        });

        if (assembledData.uiSettings) {
            delete assembledData.uiSettings.saveError;
        }

        const clientVersion = String(req.headers['x-app-version'] || '');

        // Backward compatibility shim: if client is older than v2, convert currency object to string to prevent crashes on startup
        if (!clientVersion || compareVersions(clientVersion, '2.0.0') < 0) {
            const uiSettings = /** @type {any} */ (assembledData.uiSettings);
            if (uiSettings && typeof uiSettings.currency === 'object' && uiSettings.currency !== null) {
                uiSettings.currency = uiSettings.currency.code || 'USD';
            }
        }

        res.status(200).json(assembledData);
    } catch (error) {
        console.error('Error loading user data:', error);
        res.status(500).json({ reason: 'internalError', message: 'Internal Server Error' });
    }
});

router.delete('/delete/:userId', sensitiveLimiter, async (req, res) => {
    const userId = req.params.userId;

    if (!isValidUserId(userId)) {
        return res.status(400).json({ reason: 'invalidUserId', message: 'Invalid user ID format.' });
    }

    if (/** @type {any} */ (req).authUser && /** @type {any} */ (req).authUser.userId !== userId) {
        return res.status(403).json({
            reason: 'unauthorizedAccess',
            message: 'Authenticated users can only access their own user ID.'
        });
    }

    try {
        const deleteBan = await getUuidBan(userId);
        if (deleteBan.banned) {
            return res.status(403).json(buildBannedResponse('uuid', deleteBan.reason, userId));
        }

        const userRef = db.collection('userStates').doc(userId);
        const userDoc = await userRef.get();
        if (userDoc.exists && isLegacyOreCalcOrigin(req) && isRestrictedFromOreCalc(userDoc.data())) {
            return res.status(423).json({
                reason: 'accountMigratedToClashCalc',
                message: 'This account has been migrated to ClashCalc and cannot be deleted from OreCalc.',
                isMigratedToClashCalc: true
            });
        }
        if (userDoc.exists && !(await isAuthorizedForUser(userId, /** @type {any} */ (req).authUser, userDoc.data()))) {
            return res.status(403).json({
                reason: 'unauthorizedAccess',
                message: 'Authentication required to delete this account.'
            });
        }
        if (/** @type {any} */ (req).authUser || (userDoc.exists && userDoc.data()?.authRequired === true)) {
            if (!(await verifyReauthProof(req, res, 'deleteUserData'))) {
                return;
            }
        }
        const playersSnapshot = await userRef.collection('players').get();
        const playerDocs = Array.isArray(playersSnapshot.docs) ? playersSnapshot.docs : [];
        const CHUNK_SIZE = 450;
        for (let i = 0; i < playerDocs.length; i += CHUNK_SIZE) {
            const chunkBatch = db.batch();
            for (const pDoc of playerDocs.slice(i, i + CHUNK_SIZE)) {
                chunkBatch.delete(pDoc.ref);
            }
            await chunkBatch.commit();
        }
        await userRef.delete();

        const nowIso = new Date().toISOString();
        await db.collection('deletedUuids').doc(userId).set({
            deletedAt: nowIso,
            serverTimestamp: FieldValue.serverTimestamp(),
            reason: 'user_requested'
        });

        const emailSent = await sendAccountDeletionNotice(userId, req);

        res.status(200).json({ message: 'Data deleted and user ID locked successfully.', emailSent });
    } catch (error) {
        console.error('Error deleting user data:', error);
        res.status(500).json({ reason: 'internalError', message: 'Internal Server Error' });
    }
});

router.post('/mark-migrated', async (req, res) => {
    const { userId } = req.body || {};

    if (!isValidUserId(userId)) {
        return res.status(400).json({ reason: 'invalidUserId', message: 'Invalid user ID format.' });
    }

    try {
        if (await rejectIfDeletedOrBanned(userId, res)) {
            return;
        }

        if (/** @type {any} */ (req).authUser && /** @type {any} */ (req).authUser.userId !== userId) {
            return res.status(403).json({
                reason: 'unauthorizedAccess',
                message: 'Authenticated users can only access their own user ID.'
            });
        }

        const userRef = db.collection('userStates').doc(userId);
        const doc = await userRef.get();
        const nowIso = new Date().toISOString();

        if (doc.exists) {
            if (!(await isAuthorizedForUser(userId, /** @type {any} */ (req).authUser, doc.data()))) {
                return res.status(403).json({
                    reason: 'unauthorizedAccess',
                    message: 'Authentication required to modify this account.'
                });
            }
            await userRef.set({
                isMigratedToClashCalc: true,
                migratedAt: doc.data()?.migratedAt || nowIso
            }, { merge: true });
            res.status(200).json({ message: 'Account marked as migrated to ClashCalc.' });
        } else {
            res.status(200).json({ message: 'User does not exist in cloud. No migration needed.', migrated: false });
        }
    } catch (error) {
        console.error('Error marking user migrated:', error);
        res.status(500).json({ reason: 'internalError', message: 'Internal Server Error' });
    }
});

module.exports = router;
