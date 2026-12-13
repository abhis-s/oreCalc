const express = require('express');
const { isValidTag, isValidUserId } = require('../utils/validation.js');
const { getCachedData, setCachedData, getRemainingTTL } = require('../services/cacheService.js');
const { checkCircuitBreaker, tripCircuitBreaker, markClashApiHealthy } = require('../services/circuitBreaker.js');
const { cancelResponseBody, sendStaleFallback, sendStandardizedUpstreamError } = require('../services/clashApiService.js');
const { registerGroupWarsBackground } = require('../services/warScraperService.js');

const router = express.Router();

router.get('/clans/:clanTag/currentwar/leaguegroup', async (req, res) => {
    const clanTag = req.params.clanTag;

    if (!isValidTag(clanTag)) {
        return res.status(400).json({ reason: 'invalidTag', message: 'Invalid Clash of Clans tag format.' });
    }

    const cleanedTag = clanTag.startsWith('#') ? clanTag.substring(1) : clanTag;
    const encodedTag = encodeURIComponent(`#${cleanedTag}`);
    const rawUserId = req.headers['x-user-id'];
    const userId = isValidUserId(rawUserId) ? rawUserId : null;

    console.log(`[GET] Fetching CWL league group for tag: ${cleanedTag}, UserID: ${userId || 'none'}`);

    const cacheKey = `leaguegroup_${cleanedTag.toUpperCase()}`;

    if (checkCircuitBreaker()) {
        console.log(`[Circuit Breaker] Breaker is tripped. Serving cached fallback immediately for CWL league group ${cleanedTag}`);
        const stale = getCachedData(cacheKey, true);
        if (stale) {
            return sendStaleFallback(res, stale.data, { etag: stale.etag });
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
            console.log(`[Cache] ETag match. Serving 304 for CWL league group ${cleanedTag}`);
            res.setHeader('Cache-Control', `public, max-age=${getRemainingTTL(cacheKey)}`);
            res.setHeader('ETag', `"${cached.etag}"`);
            return res.status(304).end();
        }

        console.log(`[Cache] Serving cached CWL league group for ${cleanedTag}`);
        res.setHeader('Cache-Control', `public, max-age=${getRemainingTTL(cacheKey)}`);
        res.setHeader('ETag', `"${cached.etag}"`);
        return res.json(cached.data);
    }

    try {
        const baseUrl = process.env.COC_API_BASE_URL || 'https://cocproxy.royaleapi.dev/v1';
        const url = `${baseUrl}/clans/${encodedTag}/currentwar/leaguegroup`;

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
                    console.warn(`[Cache] Clash API ${reason}. Serving STALE CWL league group for ${cleanedTag}`);
                    return sendStaleFallback(res, stale.data, { etag: stale.etag });
                }
                return res.status(isTimeout ? 504 : 502).json({
                    reason: isTimeout ? 'gatewayTimeout' : 'networkError',
                    message: isTimeout
                        ? 'Upstream Clash API gateway timed out. Please try again.'
                        : 'Failed to reach upstream Clash API.'
                });
            }

            if (isOkJson) {
                markClashApiHealthy({ endpoint: '/api/proxy/clans/:clanTag/currentwar/leaguegroup', host: req.headers.host }).catch(() => {});
                registerGroupWarsBackground(data).catch(err => {
                    console.error("[Scraper] Error registering group wars in background:", err);
                });
                setCachedData(cacheKey, data, 600);
                const cachedItem = getCachedData(cacheKey);

                res.setHeader('Cache-Control', 'public, max-age=600');
                if (cachedItem && cachedItem.etag) {
                    res.setHeader('ETag', `"${cachedItem.etag}"`);
                }
                res.status(response.status).json(data);
            } else {
                if (response.status === 503) {
                    tripCircuitBreaker(503, {
                        endpoint: '/api/proxy/clans/:clanTag/currentwar/leaguegroup',
                        url,
                        tag: cleanedTag,
                        host: req.headers.host
                    });
                }
                const stale = getCachedData(cacheKey, true);
                if (stale) {
                    cancelResponseBody(response);
                    console.warn(`[Cache] Clash API returned status ${response.status}. Serving STALE CWL league group for ${cleanedTag}`);
                    return sendStaleFallback(res, stale.data, { etag: stale.etag, upstreamStatus: response.status });
                }
                return await sendStandardizedUpstreamError(res, response, 'CWL League Group');
            }
        } finally {
            clearTimeout(timeoutId);
        }
    } catch (error) {
        console.error(`[GET] Error in proxy/clans/${cleanedTag}/currentwar/leaguegroup:`, error);
        res.status(500).json({ reason: 'internalError', message: 'Internal Server Error' });
    }
});

router.get('/clanwarleagues/wars/:warTag', async (req, res) => {
    const warTag = req.params.warTag;

    if (!isValidTag(warTag)) {
        return res.status(400).json({ reason: 'invalidTag', message: 'Invalid Clash of Clans tag format.' });
    }

    const cleanedTag = warTag.startsWith('#') ? warTag.substring(1) : warTag;
    const encodedTag = encodeURIComponent(`#${cleanedTag}`);
    const rawUserId = req.headers['x-user-id'];
    const userId = isValidUserId(rawUserId) ? rawUserId : null;

    console.log(`[GET] Fetching CWL war data for tag: ${cleanedTag}, UserID: ${userId || 'none'}`);

    const cacheKey = `wartag_${cleanedTag.toUpperCase()}`;

    if (checkCircuitBreaker()) {
        console.log(`[Circuit Breaker] Breaker is tripped. Serving cached fallback immediately for CWL war data ${cleanedTag}`);
        const stale = getCachedData(cacheKey, true);
        if (stale) {
            return sendStaleFallback(res, stale.data, { etag: stale.etag });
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
            console.log(`[Cache] ETag match. Serving 304 for CWL war data ${cleanedTag}`);
            res.setHeader('Cache-Control', `public, max-age=${getRemainingTTL(cacheKey)}`);
            res.setHeader('ETag', `"${cached.etag}"`);
            return res.status(304).end();
        }

        console.log(`[Cache] Serving cached CWL war data for ${cleanedTag}`);
        res.setHeader('Cache-Control', `public, max-age=${getRemainingTTL(cacheKey)}`);
        res.setHeader('ETag', `"${cached.etag}"`);
        return res.json(cached.data);
    }

    try {
        const baseUrl = process.env.COC_API_BASE_URL || 'https://cocproxy.royaleapi.dev/v1';
        const url = `${baseUrl}/clanwarleagues/wars/${encodedTag}`;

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
                    console.warn(`[Cache] Clash API ${reason}. Serving STALE CWL war data for ${cleanedTag}`);
                    return sendStaleFallback(res, stale.data, { etag: stale.etag });
                }
                return res.status(isTimeout ? 504 : 502).json({
                    reason: isTimeout ? 'gatewayTimeout' : 'networkError',
                    message: isTimeout
                        ? 'Upstream Clash API gateway timed out. Please try again.'
                        : 'Failed to reach upstream Clash API.'
                });
            }

            if (isOkJson) {
                markClashApiHealthy({ endpoint: '/api/proxy/clanwarleagues/wars/:warTag', host: req.headers.host }).catch(() => {});
                setCachedData(cacheKey, data, 600);
                const cachedItem = getCachedData(cacheKey);

                res.setHeader('Cache-Control', 'public, max-age=600');
                if (cachedItem && cachedItem.etag) {
                    res.setHeader('ETag', `"${cachedItem.etag}"`);
                }
                res.status(response.status).json(data);
            } else {
                if (response.status === 503) {
                    tripCircuitBreaker(503, {
                        endpoint: '/api/proxy/clanwarleagues/wars/:warTag',
                        url,
                        tag: cleanedTag,
                        host: req.headers.host
                    });
                }
                const stale = getCachedData(cacheKey, true);
                if (stale) {
                    cancelResponseBody(response);
                    console.warn(`[Cache] Clash API returned status ${response.status}. Serving STALE CWL war data for ${cleanedTag}`);
                    return sendStaleFallback(res, stale.data, { etag: stale.etag, upstreamStatus: response.status });
                }
                return await sendStandardizedUpstreamError(res, response, 'CWL War');
            }
        } finally {
            clearTimeout(timeoutId);
        }
    } catch (error) {
        console.error(`[GET] Error in proxy/clanwarleagues/wars/${cleanedTag}:`, error);
        res.status(500).json({ reason: 'internalError', message: 'Internal Server Error' });
    }
});

module.exports = router;
