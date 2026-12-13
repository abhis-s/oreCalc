const express = require('express');
const { isValidTag, isValidUserId } = require('../utils/validation.js');
const { extractAuthUser } = require('../middleware/authMiddleware.js');
const { db, FieldValue } = require('../services/firebase.js');
const { getCachedData, setCachedData, getRemainingTTL } = require('../services/cacheService.js');
const { checkCircuitBreaker, tripCircuitBreaker, markClashApiHealthy } = require('../services/circuitBreaker.js');
const { cancelResponseBody, sendStaleFallback, sendStandardizedUpstreamError } = require('../services/clashApiService.js');

const router = express.Router();
router.use(extractAuthUser);

router.get('/players/:playerTag', async (req, res) => {
    const playerTag = req.params.playerTag;

    if (!isValidTag(playerTag)) {
        return res.status(400).json({ reason: 'invalidTag', message: 'Invalid Clash of Clans tag format.' });
    }

    const trimmedTag = playerTag.trim();
    const cleanedTag = (trimmedTag.startsWith('#') ? trimmedTag.substring(1) : trimmedTag).toUpperCase();
    const encodedTag = encodeURIComponent(`#${cleanedTag}`);
    const token = req.headers['x-verify-token'];
    const authUserId = /** @type {any} */ (req).authUser?.userId || null;
    const rawUserId = req.headers['x-user-id'];
    const userId = authUserId || (isValidUserId(rawUserId) ? rawUserId : null);

    console.log(`[GET] Fetching data for tag: ${cleanedTag}, UserID: ${userId || 'none'}`);

    try {
        const protectedDoc = await db.collection('excludedTags').doc(cleanedTag).get();

        if (protectedDoc.exists) {
            const protectedData = protectedDoc.data();
            const verifiedUuids = protectedData.verifiedUuids || [];

            const isAuthorized = userId && verifiedUuids.includes(userId);

            if (isAuthorized) {
                console.log(`[GET] Tag ${cleanedTag} access authorized via UUID: ${userId}`);
            } else {
                console.log(`[GET] Tag ${cleanedTag} is protected. Authorization check failed.`);

                if (!token) {
                    return res.status(403).json({
                        reason: 'protectedTag',
                        message: 'This account is protected and requires verification to be added.'
                    });
                }

                const baseUrl = process.env.COC_API_BASE_URL || 'https://cocproxy.royaleapi.dev/v1';
                const verifyUrl = `${baseUrl}/players/${encodedTag}/verifytoken`;

                const verifyController = new AbortController();
                const verifyTimeout = setTimeout(() => verifyController.abort(), 8000);
                let verifyResponse = null;
                let verifyData = null;
                try {
                    verifyResponse = await fetch(verifyUrl, {
                        method: 'POST',
                        headers: {
                            'Authorization': `Bearer ${process.env.CLASH_OF_CLANS_API_TOKEN}`,
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify({ token }),
                        signal: verifyController.signal
                    });
                    verifyData = /** @type {any} */ (await verifyResponse.json().catch(() => {
                        cancelResponseBody(verifyResponse);
                        return null;
                    }));
                } catch (verifyError) {
                    cancelResponseBody(verifyResponse);
                    const isTimeout = verifyError?.name === 'AbortError';
                    return res.status(isTimeout ? 504 : 502).json({
                        reason: isTimeout ? 'gatewayTimeout' : 'networkError',
                        message: isTimeout
                            ? 'Upstream verification timed out. Please try again.'
                            : 'Failed to reach upstream verification service.'
                    });
                } finally {
                    clearTimeout(verifyTimeout);
                }

                if (!verifyResponse.ok || verifyData?.status !== 'ok') {
                    return res.status(403).json({
                        reason: 'invalidToken',
                        message: 'Verification failed. Invalid token.'
                    });
                }

                console.log(`[GET] Verification successful for protected tag ${cleanedTag}.`);

                if (userId) {
                    await db.collection('excludedTags').doc(cleanedTag).update({
                        verifiedUuids: FieldValue.arrayUnion(userId),
                        lastVerifiedAt: new Date().toISOString()
                    });
                    console.log(`[GET] Added UUID ${userId} to verified list for ${cleanedTag}`);
                }
            }
        }

        const cacheKey = `player_${cleanedTag.toUpperCase()}`;

        if (checkCircuitBreaker()) {
            console.log(`[Circuit Breaker] Breaker is tripped. Serving cached fallback immediately for player ${cleanedTag}`);
            const stale = getCachedData(cacheKey, true);
            if (stale) {
                return sendStaleFallback(res, stale.data, { etag: stale.etag });
            }
            try {
                const doc = await db.collection('playersCache').doc(cleanedTag.toUpperCase()).get();
                if (doc.exists) {
                    const snap = doc.data();
                    return sendStaleFallback(res, snap.playerData);
                }
            } catch (dbError) {
                console.error(`[Circuit Breaker] Firestore fallback failed for player ${cleanedTag}:`, dbError);
            }
            return res.status(503).json({
                reason: 'inMaintenance',
                message: 'Clash of Clans API is currently in maintenance. No cached snapshot found.'
            });
        }

        const cached = getCachedData(cacheKey);

        if (cached) {
            const clientETag = req.headers['if-none-match'];
            if (clientETag && clientETag === `"${cached.etag}"`) {
                console.log(`[Cache] ETag match. Serving 304 for player ${cleanedTag}`);
                res.setHeader('Cache-Control', `public, max-age=${getRemainingTTL(cacheKey)}`);
                res.setHeader('ETag', `"${cached.etag}"`);
                return res.status(304).end();
            }

            console.log(`[Cache] Serving cached player data for ${cleanedTag}`);
            res.setHeader('Cache-Control', `public, max-age=${getRemainingTTL(cacheKey)}`);
            res.setHeader('ETag', `"${cached.etag}"`);
            return res.json(cached.data);
        }

        const baseUrl = process.env.COC_API_BASE_URL || 'https://cocproxy.royaleapi.dev/v1';
        const url = `${baseUrl}/players/${encodedTag}`;

        console.log(`[GET] Proceeding to fetch player data from: ${url}`);

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10000);

        let response = null;
        let data = null;
        let isOkJson = false;
        try {
            try {
                response = await fetch(url, {
                    method: 'GET',
                    headers: {
                        'Authorization': `Bearer ${process.env.CLASH_OF_CLANS_API_TOKEN}`
                    },
                    signal: controller.signal
                });
                if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
                    data = await response.json();
                    isOkJson = true;
                }
            } catch (fetchError) {
                cancelResponseBody(response);
                const stale = getCachedData(cacheKey, true);
                const isTimeout = fetchError.name === 'AbortError';
                const reason = isTimeout ? 'timeout' : 'fetch failed';

                if (stale) {
                    console.warn(`[Cache] Clash API ${reason}. Serving STALE player data for ${cleanedTag}`);
                    return sendStaleFallback(res, stale.data, { etag: stale.etag });
                }

                try {
                    const doc = await db.collection('playersCache').doc(cleanedTag.toUpperCase()).get();
                    if (doc.exists) {
                        const snap = doc.data();
                        console.warn(`[Firestore Cache] Clash API ${reason}. Serving Firestore snapshot for player ${cleanedTag}`);
                        return sendStaleFallback(res, snap.playerData);
                    }
                } catch (dbError) {
                    console.error(`[Firestore Cache] Failed to load snapshot for player ${cleanedTag}:`, dbError);
                }

                return res.status(isTimeout ? 504 : 502).json({
                    reason: isTimeout ? 'gatewayTimeout' : 'networkError',
                    message: isTimeout
                        ? 'Upstream Clash API gateway timed out. Please try again.'
                        : 'Failed to reach upstream Clash API.'
                });
            }

            if (isOkJson) {
                markClashApiHealthy({ endpoint: '/api/proxy/players/:tag', host: req.headers.host }).catch(() => {});
                setCachedData(cacheKey, data, 60);
                const cachedItem = getCachedData(cacheKey);

                db.collection('playersCache').doc(cleanedTag.toUpperCase()).set({
                    tag: cleanedTag.toUpperCase(),
                    playerData: data,
                    cachedAt: new Date().toISOString()
                }).catch(err => console.error(`[Firestore Cache] Error saving player snapshot for ${cleanedTag}:`, err));

                res.setHeader('Cache-Control', 'public, max-age=60');
                if (cachedItem && cachedItem.etag) {
                    res.setHeader('ETag', `"${cachedItem.etag}"`);
                }
                res.status(response.status).json(data);
            } else {
                if (response.status === 503) {
                    tripCircuitBreaker(503, {
                        endpoint: '/api/proxy/players/:tag',
                        url,
                        tag: cleanedTag,
                        host: req.headers.host
                    });
                }
                const stale = getCachedData(cacheKey, true);
                if (stale) {
                    cancelResponseBody(response);
                    console.warn(`[Cache] Clash API returned status ${response.status}. Serving STALE player data for ${cleanedTag}`);
                    return sendStaleFallback(res, stale.data, { etag: stale.etag, upstreamStatus: response.status });
                }

                try {
                    const doc = await db.collection('playersCache').doc(cleanedTag.toUpperCase()).get();
                    if (doc.exists) {
                        const snap = doc.data();
                        cancelResponseBody(response);
                        console.warn(`[Firestore Cache] Clash API error status ${response.status}. Serving Firestore snapshot for player ${cleanedTag}`);
                        return sendStaleFallback(res, snap.playerData, { upstreamStatus: response.status });
                    }
                } catch (dbError) {
                    console.error(`[Firestore Cache] Failed to load snapshot for player ${cleanedTag}:`, dbError);
                }

                return await sendStandardizedUpstreamError(res, response, 'Player');
            }
        } finally {
            clearTimeout(timeoutId);
        }
    } catch (error) {
        console.error(`[GET] Error in proxy/players/${cleanedTag}:`, error);
        res.status(500).json({ reason: 'internalError', message: 'Internal Server Error' });
    }
});

module.exports = router;
