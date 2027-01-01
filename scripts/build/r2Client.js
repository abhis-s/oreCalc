const crypto = require('node:crypto');

const MAX_ATTEMPTS = 3;
const BASE_RETRY_DELAY_MS = 500;

/**
 * Encodes a single URI segment strictly according to RFC 3986 for S3 SigV4.
 *
 * @param {string} str
 * @returns {string}
 */
function encodeRfc3986(str) {
    return encodeURIComponent(str).replace(/[!'()*]/g, ch => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * Builds the canonical path-style R2 object path ("/<bucket>/<encoded-key>").
 *
 * @param {string} bucket
 * @param {string} key
 * @returns {string}
 */
function encodeS3ObjectPath(bucket, key) {
    const cleanKey = String(key || '').replace(/^\/+/, '');
    const encodedKey = cleanKey.split('/').filter(Boolean).map(encodeRfc3986).join('/');
    return `/${encodeRfc3986(bucket)}/${encodedKey}`;
}

/**
 * Computes SHA-256 hex digest for string or Buffer input.
 *
 * @param {string|Buffer} data
 * @returns {string}
 */
function sha256Hex(data) {
    return crypto.createHash('sha256').update(data).digest('hex');
}

/**
 * Computes HMAC-SHA256 digest.
 *
 * @param {string|Buffer} key
 * @param {string|Buffer} data
 * @returns {Buffer}
 */
function hmacSha256(key, data) {
    return crypto.createHmac('sha256', key).update(data).digest();
}

/**
 * Resolves Cloudflare R2 S3 API configuration from environment variables.
 *
 * @param {string} bucket
 * @returns {{ bucket: string, accountId: string, accessKeyId: string, secretAccessKey: string, endpoint: string }}
 */
function resolveR2Config(bucket) {
    const accountId = String(process.env.CLOUDFLARE_ACCOUNT_ID || process.env.R2_ACCOUNT_ID || '').trim();
    const accessKeyId = String(process.env.R2_ACCESS_KEY_ID || '').trim();
    const secretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || '').trim();
    const explicitEndpoint = String(process.env.R2_ENDPOINT || '').trim();
    const endpoint = (explicitEndpoint || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '')).replace(/\/+$/, '');
    return { bucket, accountId, accessKeyId, secretAccessKey, endpoint };
}

/**
 * Ensures R2 S3 credentials and endpoint configuration are present before remote calls.
 *
 * @param {ReturnType<typeof resolveR2Config>} config
 * @param {string} context
 */
function requireR2Credentials(config, context) {
    const missing = [];
    if (!config.endpoint) missing.push('CLOUDFLARE_ACCOUNT_ID (or R2_ACCOUNT_ID)');
    if (!config.accessKeyId) missing.push('R2_ACCESS_KEY_ID');
    if (!config.secretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');
    if (missing.length > 0) {
        throw new Error(`Missing Cloudflare R2 S3 credentials (${missing.join(', ')}) required to ${context}.`);
    }
}

/**
 * Signs and sends a single S3 API request against Cloudflare R2 with retries on transient errors.
 *
 * @param {ReturnType<typeof resolveR2Config>} config
 * @param {'GET'|'PUT'|'DELETE'} method
 * @param {string} key
 * @param {{ body?: Buffer, headers?: Record<string, string> }} [options]
 * @returns {Promise<Response>}
 */
async function sendR2Request(config, method, key, options = {}) {
    const objectPath = encodeS3ObjectPath(config.bucket, key);
    const requestUrl = new URL(`${config.endpoint}${objectPath}`);
    const payload = options.body ? (Buffer.isBuffer(options.body) ? options.body : Buffer.from(options.body)) : Buffer.alloc(0);
    const payloadHash = sha256Hex(payload);

    let lastError = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
        const dateStamp = amzDate.slice(0, 8);
        const credentialScope = `${dateStamp}/auto/s3/aws4_request`;

        /** @type {Record<string, string>} */
        const signedHeaderMap = {
            host: requestUrl.host,
            'x-amz-content-sha256': payloadHash,
            'x-amz-date': amzDate
        };
        if (options.headers) {
            for (const [rawName, rawVal] of Object.entries(options.headers)) {
                if (rawVal !== undefined && rawVal !== null) {
                    signedHeaderMap[rawName.toLowerCase()] = String(rawVal).trim();
                }
            }
        }

        const headerNames = Object.keys(signedHeaderMap).sort();
        const canonicalHeaders = headerNames.map(name => `${name}:${signedHeaderMap[name]}\n`).join('');
        const signedHeaders = headerNames.join(';');
        const canonicalRequest = [method, requestUrl.pathname, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
        const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

        const kDate = hmacSha256(Buffer.from(`AWS4${config.secretAccessKey}`, 'utf8'), dateStamp);
        const kRegion = hmacSha256(kDate, 'auto');
        const kService = hmacSha256(kRegion, 's3');
        const kSigning = hmacSha256(kService, 'aws4_request');
        const signature = hmacSha256(kSigning, stringToSign).toString('hex');

        signedHeaderMap.authorization = `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

        try {
            const response = await fetch(requestUrl.toString(), {
                method,
                headers: signedHeaderMap,
                body: method === 'PUT' ? new Uint8Array(payload) : undefined
            });
            if ((response.status === 429 || response.status >= 500) && attempt < MAX_ATTEMPTS) {
                await response.body?.cancel?.().catch(() => {});
                await new Promise(resolve => setTimeout(resolve, BASE_RETRY_DELAY_MS * attempt));
                continue;
            }
            return response;
        } catch (err) {
            lastError = err;
            if (attempt < MAX_ATTEMPTS) {
                await new Promise(resolve => setTimeout(resolve, BASE_RETRY_DELAY_MS * attempt));
                continue;
            }
        }
    }
    throw lastError || new Error(`R2 ${method} ${key} failed after ${MAX_ATTEMPTS} attempts`);
}

/**
 * Downloads an object from R2 as a Buffer.
 *
 * @param {ReturnType<typeof resolveR2Config>} config
 * @param {string} key
 * @returns {Promise<Buffer>}
 */
async function getR2Object(config, key) {
    const response = await sendR2Request(config, 'GET', key);
    if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(`R2 GET ${key} failed (${response.status}): ${text}`);
    }
    return Buffer.from(await response.arrayBuffer());
}

/**
 * Uploads an object to R2 with Content-Type and optional Cache-Control metadata.
 *
 * @param {ReturnType<typeof resolveR2Config>} config
 * @param {string} key
 * @param {Buffer} body
 * @param {string} contentType
 * @param {string} [cacheControl]
 */
async function putR2Object(config, key, body, contentType, cacheControl) {
    /** @type {Record<string, string>} */
    const headers = { 'content-type': contentType };
    if (cacheControl) {
        headers['cache-control'] = cacheControl;
    }
    const response = await sendR2Request(config, 'PUT', key, { body, headers });
    if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(`R2 PUT ${key} failed (${response.status}): ${text}`);
    }
    await response.body?.cancel?.().catch(() => {});
}

/**
 * Deletes an object from R2 (treats 404 as already removed).
 *
 * @param {ReturnType<typeof resolveR2Config>} config
 * @param {string} key
 */
async function deleteR2Object(config, key) {
    const response = await sendR2Request(config, 'DELETE', key);
    if (!response.ok && response.status !== 404) {
        const text = await response.text().catch(() => '');
        throw new Error(`R2 DELETE ${key} failed (${response.status}): ${text}`);
    }
    await response.body?.cancel?.().catch(() => {});
}

/**
 * Executes async worker tasks with bounded concurrency.
 *
 * @template T
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<void>} worker
 */
async function runWithConcurrency(items, concurrency, worker) {
    if (items.length === 0) return;
    let nextIndex = 0;
    const workerCount = Math.min(Math.max(1, concurrency), items.length);
    const workers = Array.from({ length: workerCount }, async () => {
        while (nextIndex < items.length) {
            const current = nextIndex++;
            await worker(items[current], current);
        }
    });
    await Promise.all(workers);
}

module.exports = {
    resolveR2Config,
    requireR2Credentials,
    getR2Object,
    putR2Object,
    deleteR2Object,
    runWithConcurrency
};
