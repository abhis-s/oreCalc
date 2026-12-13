const { db } = require('./firebase.js');
const { getCachedData, setCachedData, getRemainingTTL } = require('./cacheService.js');
const { checkCircuitBreaker, tripCircuitBreaker, markClashApiHealthy } = require('./circuitBreaker.js');
const { outageState } = require('./alertThrottle.js');
const { isValidTag } = require('../utils/validation.js');

/**
 * Builds response headers for stale or Firestore fallback payloads,
 * signaling upstream 503 maintenance when active.
 *
 * @param {string|null|undefined} [etag=null] - Cached ETag identifier.
 * @param {number|null|undefined} [upstreamStatus=null] - Upstream HTTP status code.
 * @returns {Record<string, string>} Response headers map.
 */
function buildStaleFallbackHeaders(etag = null, upstreamStatus = null) {
    /** @type {Record<string, string>} */
    const headers = {
        'Cache-Control': 'public, max-age=0, must-revalidate'
    };
    if (etag) {
        headers['ETag'] = `"${etag}"`;
    }
    if (upstreamStatus === 503 || outageState.is503Active) {
        headers['X-Clash-Api-Status'] = 'inMaintenance';
    }
    return headers;
}

/**
 * Sends a cached/Firestore fallback response with standardized headers.
 *
 * @param {import('express').Response} res - Express response object.
 * @param {any} data - Cached JSON payload.
 * @param {{ etag?: string|null, upstreamStatus?: number|null }} [options={}] - Fallback metadata options.
 */
function sendStaleFallback(res, data, { etag = null, upstreamStatus = null } = {}) {
    const headers = buildStaleFallbackHeaders(etag, upstreamStatus);
    for (const [key, value] of Object.entries(headers)) {
        res.setHeader(key, value);
    }
    return res.json(data);
}

/**
 * Cancels an unconsumed Fetch Response stream so underlying sockets return to the pool immediately.
 *
 * @param {Response | null | undefined} response - Fetch Response instance.
 */
function cancelResponseBody(response) {
    response?.body?.cancel?.().catch(() => {});
}

/**
 * Formats and sends standardized error JSON responses for upstream Supercell API failures.
 *
 * @param {import('express').Response} res - Express response object.
 * @param {Response} response - Fetch Response object.
 * @param {string} [defaultEntityName='Resource'] - Resource name for 404 messages.
 */
async function sendStandardizedUpstreamError(res, response, defaultEntityName = 'Resource') {
    const status = response.status;
    if (status === 429) {
        const retryAfter = response.headers.get('retry-after') || '60';
        cancelResponseBody(response);
        res.setHeader('Retry-After', retryAfter);
        return res.status(429).json({
            reason: 'rateLimit',
            message: 'Too many requests.'
        });
    }

    if (status === 503) {
        cancelResponseBody(response);
        return res.status(503).json({
            reason: 'inMaintenance',
            message: 'Clash of Clans API is currently in maintenance.'
        });
    }

    let parsedBody = null;
    try {
        parsedBody = await response.json();
    } catch {
        cancelResponseBody(response);
    }

    if (status === 404) {
        return res.status(404).json({
            reason: (parsedBody && typeof parsedBody === 'object' && typeof parsedBody.reason === 'string') ? parsedBody.reason : 'notFound',
            message: `${defaultEntityName} not found.`
        });
    }

    if (status === 403 && parsedBody && typeof parsedBody === 'object' && parsedBody.reason === 'accessDenied') {
        return res.status(403).json({
            reason: 'accessDenied',
            message: 'Access denied for this resource.'
        });
    }

    const safeStatus = (typeof status === 'number' && status >= 400 && status <= 599) ? status : 502;
    return res.status(safeStatus).json({
        reason: 'upstreamError',
        message: `Upstream service error (HTTP ${safeStatus})`
    });
}

/**
 * Internal in-memory handler for fetching clan war logs with caching, circuit breaking,
 * and private war log handling without network loopback.
 *
 * @param {string} clanTag - Clan hashtag.
 * @param {{ userId?: string|null, clientETag?: string|null }} [options={}] - Options.
 * @returns {Promise<{ status: number, body?: any, headers?: Record<string, string> }>}
 */
async function getClanWarLogInternal(clanTag, { userId = null, clientETag = null } = {}) {
    if (!isValidTag(clanTag)) {
        return {
            status: 400,
            body: { reason: 'invalidTag', message: 'Invalid Clash of Clans tag format.' }
        };
    }

    const cleanedTag = clanTag.startsWith('#') ? clanTag.substring(1) : clanTag;
    const encodedTag = encodeURIComponent(`#${cleanedTag}`);
    const cacheKey = `warlog_${cleanedTag.toUpperCase()}`;

    if (checkCircuitBreaker()) {
        const stale = getCachedData(cacheKey, true);
        if (stale) {
            const actualStaleData = stale.isPrivateWarLog ? stale.data : (stale.data || stale);
            if (actualStaleData) {
                return {
                    status: 200,
                    body: actualStaleData,
                    headers: buildStaleFallbackHeaders(stale.etag)
                };
            }
        }
        return {
            status: 503,
            body: { reason: 'inMaintenance', message: 'Clash of Clans API is currently in maintenance. No cached snapshot found.' }
        };
    }

    const cached = getCachedData(cacheKey);
    if (cached) {
        if (cached.isPrivateWarLog) {
            if (cached.data) {
                return {
                    status: 200,
                    body: cached.data,
                    headers: {
                        'Cache-Control': `public, max-age=${getRemainingTTL(cacheKey)}`,
                        ...(cached.etag ? { 'ETag': `"${cached.etag}"` } : {})
                    }
                };
            } else {
                return {
                    status: 403,
                    body: { reason: 'privateWarLog', message: 'Clan war log is private' },
                    headers: {
                        'Cache-Control': `public, max-age=${getRemainingTTL(cacheKey)}`
                    }
                };
            }
        }

        if (clientETag && clientETag === `"${cached.etag}"`) {
            return {
                status: 304,
                headers: {
                    'Cache-Control': `public, max-age=${getRemainingTTL(cacheKey)}`,
                    'ETag': `"${cached.etag}"`
                }
            };
        }

        return {
            status: 200,
            body: cached.data,
            headers: {
                'Cache-Control': `public, max-age=${getRemainingTTL(cacheKey)}`,
                'ETag': `"${cached.etag}"`
            }
        };
    }

    try {
        const baseUrl = process.env.COC_API_BASE_URL || 'https://cocproxy.royaleapi.dev/v1';
        const url = `${baseUrl}/clans/${encodedTag}/warlog`;

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10000);

        let response = null;
        let data = null;
        let isOkJson = false;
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
            if (stale) {
                const actualStaleData = stale.isPrivateWarLog ? stale.data : (stale.data || stale);
                if (actualStaleData) {
                    return {
                        status: 200,
                        body: actualStaleData,
                        headers: buildStaleFallbackHeaders(stale.etag)
                    };
                }
            }
            const isTimeout = fetchError.name === 'AbortError';
            return {
                status: isTimeout ? 504 : 502,
                body: {
                    reason: isTimeout ? 'gatewayTimeout' : 'networkError',
                    message: isTimeout
                        ? 'Upstream Clash API gateway timed out. Please try again.'
                        : 'Failed to reach upstream Clash API.'
                }
            };
        } finally {
            clearTimeout(timeoutId);
        }

        if (isOkJson) {
            markClashApiHealthy({ endpoint: '/api/proxy/clans/:clanTag/warlog' }).catch(() => {});
            setCachedData(cacheKey, data, 600);
            const cachedItem = getCachedData(cacheKey);

            return {
                status: 200,
                body: data,
                headers: {
                    'Cache-Control': 'public, max-age=600',
                    ...(cachedItem?.etag ? { 'ETag': `"${cachedItem.etag}"` } : {})
                }
            };
        } else {
            const upstreamStatus = response.status;
            const retryAfterHeader = response.headers.get('retry-after') || '60';
            cancelResponseBody(response);

            if (upstreamStatus === 403) {
                const stale = getCachedData(cacheKey, true);
                const oldData = stale ? (stale.isPrivateWarLog ? stale.data : (stale.data || stale)) : null;

                db.collection('clanMetadata').doc(cleanedTag.toUpperCase()).set({
                    tag: cleanedTag.toUpperCase(),
                    isPrivateWarLog: true,
                    updatedAt: new Date().toISOString()
                }, { merge: true }).catch(err => console.error("Error setting private war log metadata: ", err));

                setCachedData(cacheKey, oldData, 600, { isPrivateWarLog: true });

                if (oldData) {
                    return {
                        status: 200,
                        body: oldData,
                        headers: { 'Cache-Control': 'public, max-age=600' }
                    };
                } else {
                    return {
                        status: 403,
                        body: { reason: 'privateWarLog', message: 'Clan war log is private' },
                        headers: { 'Cache-Control': 'public, max-age=600' }
                    };
                }
            }

            if (upstreamStatus === 503) {
                tripCircuitBreaker(503, {
                    endpoint: '/api/proxy/clans/:clanTag/warlog',
                    url,
                    tag: cleanedTag
                });
            }

            const stale = getCachedData(cacheKey, true);
            if (stale) {
                const actualStaleData = stale.isPrivateWarLog ? stale.data : (stale.data || stale);
                if (actualStaleData) {
                    return {
                        status: 200,
                        body: actualStaleData,
                        headers: buildStaleFallbackHeaders(stale.etag, upstreamStatus)
                    };
                }
            }

            if (upstreamStatus === 429) {
                return {
                    status: 429,
                    body: { reason: 'rateLimit', message: 'Too many requests.' },
                    headers: { 'Retry-After': retryAfterHeader }
                };
            }

            if (upstreamStatus === 503) {
                return {
                    status: 503,
                    body: { reason: 'inMaintenance', message: 'Clash of Clans API is currently in maintenance.' }
                };
            }

            if (upstreamStatus === 404) {
                return {
                    status: 404,
                    body: { reason: 'notFound', message: 'Clan not found.' }
                };
            }

            const safeStatus = (typeof upstreamStatus === 'number' && upstreamStatus >= 400 && upstreamStatus <= 599) ? upstreamStatus : 502;
            return {
                status: safeStatus,
                body: { reason: 'upstreamError', message: `Upstream error HTTP ${safeStatus}` }
            };
        }
    } catch (error) {
        console.error(`[GET] Error in getClanWarLogInternal for ${cleanedTag}:`, error);
        return {
            status: 500,
            body: { reason: 'internalError', message: 'Internal Server Error' }
        };
    }
}

module.exports = {
    cancelResponseBody,
    sendStaleFallback,
    sendStandardizedUpstreamError,
    getClanWarLogInternal
};
