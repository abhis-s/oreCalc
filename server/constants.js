const crypto = require('crypto');
const net = require('net');
const { ipKeyGenerator } = require('express-rate-limit');
const { deepFreeze } = require('./utils/objectUtils.js');

const COC_TAG_REGEX = /^[0289CGJLOPQRUVY]{3,14}$/i;
const USER_ID_REGEX = /^[a-zA-Z0-9_-]{10,64}$/;
const BILLING_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

const ALLOWED_ORIGINS = deepFreeze([
    'https://orecalc.tech',
    'https://www.orecalc.tech',
    'https://clashcalc.com',
    'https://www.clashcalc.com',
    'https://beta.clashcalc.com',
    'http://localhost:8080',
    'http://127.0.0.1:8080',
    'http://localhost:8081',
    'http://127.0.0.1:8081'
]);

/**
 * Checks whether an IPv4 or IPv6 address belongs to loopback, RFC1918 private,
 * link-local, or unspecified ranges that Cloudflare never forwards for internet clients.
 *
 * @param {string} ip
 * @returns {boolean}
 */
function isPrivateOrLoopbackIp(ip) {
    const lower = ip.toLowerCase();
    const mappedV4 = lower.startsWith('::ffff:') ? lower.slice(7) : lower;
    if (net.isIPv4(mappedV4)) {
        const [a, b] = mappedV4.split('.').map(Number);
        return (
            a === 0 ||
            a === 10 ||
            a === 127 ||
            (a === 169 && b === 254) ||
            (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168) ||
            (a === 100 && b >= 64 && b <= 127)
        );
    }
    if (net.isIPv6(lower)) {
        return (
            lower === '::1' ||
            lower === '::' ||
            /^0*:0*:0*:0*:0*:0*:0*:[01]$/.test(lower) ||
            lower.startsWith('fc') ||
            lower.startsWith('fd') ||
            /^fe[89ab]/i.test(lower)
        );
    }
    return true;
}

/**
 * Checks whether the request is explicitly authorized to supply CF-Connecting-IP.
 * Fails closed by default: requires either matching CF_ORIGIN_SECRET header (constant-time)
 * or explicit TRUST_CF_CONNECTING_IP=true when origin ingress is firewall-restricted to Cloudflare.
 *
 * @param {import('express').Request | Record<string, any> | undefined} req
 * @param {Record<string, string | undefined>} [env=process.env]
 * @returns {boolean}
 */
function isTrustedCloudflareRequest(req, env = process.env) {
    const secret = typeof env?.CF_ORIGIN_SECRET === 'string' ? env.CF_ORIGIN_SECRET.trim() : '';
    if (secret) {
        const provided = req?.headers?.['x-origin-secret'];
        if (typeof provided !== 'string' || !provided) return false;
        const a = Buffer.from(secret, 'utf8');
        const b = Buffer.from(provided.trim(), 'utf8');
        return a.length === b.length && crypto.timingSafeEqual(a, b);
    }
    return env?.TRUST_CF_CONNECTING_IP === 'true';
}

/**
 * Resolves the client IP address. Trusts Cloudflare CF-Connecting-IP only when explicitly
 * authorized via CF_ORIGIN_SECRET or TRUST_CF_CONNECTING_IP=true and never accepts
 * loopback/private/link-local addresses from the header.
 *
 * @param {import('express').Request | Record<string, any>} [req] - Express request object.
 * @param {Record<string, string | undefined>} [env=process.env] - Environment configuration.
 * @returns {string} Client IP address.
 */
function getClientIp(req, env = process.env) {
    if (isTrustedCloudflareRequest(req, env)) {
        const cfIp = req?.headers?.['cf-connecting-ip'];
        if (typeof cfIp === 'string') {
            const trimmed = cfIp.trim();
            if (trimmed && net.isIP(trimmed) !== 0 && !isPrivateOrLoopbackIp(trimmed)) {
                return trimmed;
            }
        }
    }
    const directIp = typeof req?.ip === 'string' ? req.ip.trim() : '';
    return directIp || '127.0.0.1';
}

/**
 * Resolves a normalized rate-limit bucket key for the request, applying IPv6 /56 subnetting.
 *
 * @param {import('express').Request | Record<string, any>} [req] - Express request object.
 * @returns {string} Rate-limit key.
 */
function getRateLimitKey(req) {
    return ipKeyGenerator(getClientIp(req));
}

const RATE_LIMIT_DEFAULTS = deepFreeze({
    general: {
        windowMs: 15 * 60 * 1000,
        max: 500,
        keyGenerator: getRateLimitKey,
        message: 'Too many requests from this IP, please try again after 15 minutes.'
    },
    sensitive: {
        windowMs: 60 * 60 * 1000,
        max: 5,
        keyGenerator: getRateLimitKey,
        message: { reason: 'rateLimited', message: 'Too many destructive operations from this IP, please try again after an hour.' }
    },
    proxy: {
        windowMs: 15 * 60 * 1000,
        max: 250,
        keyGenerator: getRateLimitKey,
        message: 'Too many player fetch requests from this IP, please try again after 15 minutes.'
    },
    auth: {
        windowMs: 15 * 60 * 1000,
        max: 20,
        keyGenerator: getRateLimitKey,
        message: { reason: 'rateLimited', message: 'Too many authentication attempts from this IP, please try again after 15 minutes.' }
    },
    authManage: {
        windowMs: 15 * 60 * 1000,
        max: 100,
        keyGenerator: getRateLimitKey,
        message: { reason: 'rateLimited', message: 'Too many account update requests from this IP, please try again after 15 minutes.' }
    }
});

const VALID_CLASSIC_AVATARS = [
    'archer', 'builder', 'giant', 'goblin', 'golem', 'hogRider', 'hog', 'skeleton'
];

const VALID_EMOTE_AVATARS = [
    'barbarian_thumbs_up', 'barbarian_angry', 'barbarian_sad', 'barbarian_laugh',
    'barbarian_confused', 'skeleton_league', 'barbarian_league', 'archer_league',
    'wizard_league', 'bk_ranked_bonus', 'valkyrie_league', 'witch_league',
    'golem_league', 'pekka_league', 'aq_ranked_bonus', 'titan_league',
    'dragon_league', 'electro_dragon_league', 'super_dragon_league', 'dd_ranked_bonus'
];

const BONUS_AVATARS = [
    'bk_ranked_bonus', 'aq_ranked_bonus', 'dd_ranked_bonus'
];

const REAUTH_SCOPES = Object.freeze([
    'deleteAccount',
    'setPassword',
    'changePassword',
    'removePassword',
    'addPasskey',
    'deletePasskey',
    'pairDevice',
    'deleteUserData',
    'resetVillageData'
]);

const AUTH_CONSTANTS = deepFreeze({
    SALT_ROUNDS: 12,
    TOKEN_EXPIRY: '90d',
    USERNAME_REGEX: /^[a-zA-Z0-9_]{3,20}$/,
    MIN_PASSWORD_LENGTH: 6,
    MAX_PASSWORD_LENGTH: 72,
    CHALLENGE_TTL_MS: 120 * 1000,
    REAUTH_TTL_MS: 120 * 1000,
    REAUTH_WINDOW_MS: 5 * 60 * 1000,
    REAUTH_SCOPES,
    VALID_CLASSIC_AVATARS,
    VALID_EMOTE_AVATARS,
    BONUS_AVATARS,
    VALID_AVATARS: [...VALID_CLASSIC_AVATARS, ...VALID_EMOTE_AVATARS]
});

/**
 * Returns a random avatar identifier from the canonical avatar keys.
 *
 * @returns {string}
 */
function getRandomAvatar() {
    return VALID_CLASSIC_AVATARS[Math.floor(Math.random() * VALID_CLASSIC_AVATARS.length)];
}

const LAB_SCALING_TROOP_KEYS = deepFreeze({
    Barbarian: 'barbarian',
    Archer: 'archer'
});

const VALID_LEAGUE_MODIFIERS = deepFreeze([
    'standard',
    'legend3',
    'legend2',
    'legend1',
    'esports'
]);

const VALID_LANGUAGES = deepFreeze([
    'auto',
    'en',
    'de',
    'tr',
    'zh'
]);

const SERVER_CONSTANTS = deepFreeze({
    PORT_DEFAULT: 3000,
    INACTIVE_USER_DAYS_THRESHOLD: 90,
    PRUNE_BATCH_LIMIT: 25,
    MAX_HISTORICAL_BILLING_MONTHS: 6,
    NEGLIGIBLE_COST_THRESHOLD: 0.01,
    MIN_SUPPORTED_APP_VERSION: '2.2.0'
});

module.exports = {
    COC_TAG_REGEX,
    USER_ID_REGEX,
    BILLING_MONTH_REGEX,
    ALLOWED_ORIGINS,
    RATE_LIMIT_DEFAULTS,
    SERVER_CONSTANTS,
    AUTH_CONSTANTS,
    LAB_SCALING_TROOP_KEYS,
    VALID_LEAGUE_MODIFIERS,
    VALID_LANGUAGES,
    getRandomAvatar,
    isTrustedCloudflareRequest,
    getClientIp
};
