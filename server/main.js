const express = require('express');
const rateLimit = require('express-rate-limit');
const path = require('path');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');

process.on('unhandledRejection', (reason, promise) => {
    console.error('[Process] Unhandled Rejection at:', promise, 'reason:', reason);
});
process.on('uncaughtException', (err) => {
    console.error('[Process] Uncaught Exception:', err);
});

require('dotenv').config({ path: path.resolve(__dirname, '.env') });

require('./services/firebase.js');

const {
    ALLOWED_ORIGINS,
    RATE_LIMIT_DEFAULTS,
    SERVER_CONSTANTS,
    isTrustedCloudflareRequest
} = require('./constants.js');

const proxyRoutes = require('./routes/proxyRoutes.js');
const warRoutes = require('./routes/warRoutes.js');
const userDataRoutes = require('./routes/userDataRoutes.js');
const authRoutes = require('./routes/authRoutes.js');
const supportRoutes = require('./routes/supportRoutes.js');
const billingRoutes = require('./routes/billingRoutes.js');
const webhookRoutes = require('./routes/webhookRoutes.js');

const { getClashApiBannerStatus } = require('./services/circuitBreaker.js');
const { getOrUpdateBillingCache } = require('./services/billingService.js');

const app = express();
app.set('trust proxy', 1);
const port = process.env.PORT ? parseInt(process.env.PORT, 10) : SERVER_CONSTANTS.PORT_DEFAULT;

// @ts-ignore
app.use(helmet());
// @ts-ignore
app.use(compression());

app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ ok: true });
});

app.use((req, res, next) => {
    const originSecret = typeof process.env.CF_ORIGIN_SECRET === 'string'
        ? process.env.CF_ORIGIN_SECRET.trim()
        : '';
    if (originSecret && !isTrustedCloudflareRequest(req, process.env)) {
        return res.status(403).json({
            reason: 'forbidden',
            message: 'Direct origin access is forbidden.'
        });
    }
    return next();
});

// @ts-ignore
const generalLimiter = rateLimit(RATE_LIMIT_DEFAULTS.general);
app.use(generalLimiter);

const allowedOrigins = ALLOWED_ORIGINS;

app.use(cors({
    origin: function (origin, callback) {
        // Allow requests with no origin (like mobile apps, curl, or server-to-server)
        if (!origin) return callback(null, true);
        if (allowedOrigins.indexOf(origin) !== -1 || process.env.NODE_ENV === 'development') {
            return callback(null, true);
        } else {
            return callback(new Error('Not allowed by CORS'));
        }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-verify-token', 'x-user-id', 'x-app-version', 'x-reauth-token', 'x-app-attest-key-id', 'x-app-attest-assertion', 'x-app-attest-challenge'],
    exposedHeaders: ['Date', 'Retry-After', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset', 'X-Clash-Api-Status']
}));

app.get('/api/status', async (_req, res) => {
    res.setHeader('Cache-Control', 'private, max-age=15');
    try {
        const status = await getClashApiBannerStatus();
        return res.status(200).json(status);
    } catch {
        return res.status(200).json({
            ok: true,
            clashApiMaintenance: false,
            lastFailureAt: null,
            outageStartedAt: null,
            bannerExpiresAt: null
        });
    }
});

// Mount raw-body webhook receivers before global JSON body parsing so HMAC signatures verify exact bytes
app.use('/api/webhooks', webhookRoutes);

app.use(express.json({
    limit: '10mb',
    // Keep the exact request bytes so App Attest assertions can bind to the request body.
    verify: (req, _res, buf) => { /** @type {any} */ (req).rawBody = buf; }
}));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// Mount modular route subsystems
app.use('/proxy', proxyRoutes);
app.use('/api', warRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/user-data', userDataRoutes);
app.use('/api', supportRoutes);
app.use('/api/billing', billingRoutes);

// Global sanitized error handler (prevents raw stack trace leakage on CORS/JSON/body errors)
app.use((err, _req, res, next) => {
    if (res.headersSent) return next(err);
    if (err && err.message === 'Not allowed by CORS') {
        return res.status(403).json({ reason: 'corsDenied', message: 'Origin is not allowed.' });
    }
    if (err && (err.type === 'entity.parse.failed' || err.status === 400)) {
        return res.status(400).json({ reason: 'invalidPayload', message: 'Malformed request body.' });
    }
    if (err && (err.type === 'entity.too.large' || err.status === 413)) {
        return res.status(413).json({ reason: 'payloadTooLarge', message: 'Request payload too large.' });
    }
    console.error('[Server] Unhandled Express error:', err);
    return res.status(500).json({ reason: 'internalError', message: 'Internal Server Error' });
});

getOrUpdateBillingCache().then(() => {
    console.log('[Billing Cache] Startup cache warm-up complete.');
}).catch(err => {
    console.error('[Billing Cache] Failed to warm up cache on startup:', err);
});

const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Proxy server listening at http://0.0.0.0:${port}`);
});

const gracefulShutdown = (signal) => {
    console.log(`[Server] Received ${signal}. Closing HTTP server...`);
    server.close(() => {
        console.log('[Server] HTTP server closed cleanly.');
        process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
