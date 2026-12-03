const express = require('express');
const rateLimit = require('express-rate-limit');
const { RATE_LIMIT_DEFAULTS } = require('../constants.js');
const {
    AppAttestError,
    isAppAttestEnabled,
    issueChallenge,
    registerAttestedKey
} = require('../services/appAttestService.js');

const router = express.Router();

// @ts-ignore
const challengeLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    keyGenerator: RATE_LIMIT_DEFAULTS.auth.keyGenerator,
    message: { reason: 'rateLimited', message: 'Too many verification requests from this IP, please try again later.' },
    skip: () => process.env.NODE_ENV === 'development'
});

router.use(challengeLimiter);
router.use((_req, res, next) => {
    if (!isAppAttestEnabled()) {
        return res.status(404).json({ reason: 'appAttestDisabled', message: 'App verification is not available on this server.' });
    }
    next();
});

router.get('/challenge', async (_req, res) => {
    try {
        res.status(200).json(await issueChallenge());
    } catch (err) {
        console.error('[AppAttest] Challenge error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to create verification challenge.' });
    }
});

router.post('/attest', async (req, res) => {
    try {
        const result = await registerAttestedKey(req.body);
        res.status(201).json({ success: true, environment: result.environment });
    } catch (err) {
        if (err instanceof AppAttestError) {
            return res.status(400).json({ reason: err.reason, message: err.message });
        }
        console.error('[AppAttest] Attestation error:', err);
        res.status(500).json({ reason: 'internalError', message: 'Failed to verify app attestation.' });
    }
});

module.exports = router;
