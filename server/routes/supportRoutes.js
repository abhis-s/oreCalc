const express = require('express');
const rateLimit = require('express-rate-limit');
const packageJson = require('../package.json');
const { RATE_LIMIT_DEFAULTS } = require('../constants.js');
const { db, Timestamp } = require('../services/firebase.js');

const router = express.Router();
// @ts-ignore
const supportSubmitLimiter = rateLimit(RATE_LIMIT_DEFAULTS.sensitive);
// @ts-ignore
const clientErrorLimiter = rateLimit(RATE_LIMIT_DEFAULTS.sensitive);

const SAFE_EMAIL_REGEX = /^[^\s@\r\n]+@[^\s@\r\n]+\.[^\s@\r\n]+$/;

const SUPPORT_TYPE_CONFIG = Object.freeze({
    bug: Object.freeze({
        label: 'Bug Report',
        successLabel: 'Bug report',
        minLength: 20,
        emailRequired: false,
        allowsAttachment: true
    }),
    feedback: Object.freeze({
        label: 'Feedback',
        successLabel: 'Feedback',
        minLength: 10,
        emailRequired: false,
        allowsAttachment: false
    }),
    contact: Object.freeze({
        label: 'Contact',
        successLabel: 'Contact message',
        minLength: 10,
        emailRequired: true,
        allowsAttachment: false
    })
});

/**
 * Handles Bug Report, Feedback, and Contact submissions.
 * Accepts both canonical `message` and legacy `description` fields.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 */
async function handleSupportSubmission(req, res) {
    const { email, message, description, attachData, userId, type, environment } = req.body || {};
    const reportType = (type === 'feedback' || type === 'contact') ? type : 'bug';
    const typeConfig = SUPPORT_TYPE_CONFIG[reportType];
    const submissionText = typeof message === 'string' ? message : description;

    if (!submissionText || typeof submissionText !== 'string' || submissionText.trim().length < typeConfig.minLength || submissionText.length > 5000) {
        return res.status(400).json({
            reason: 'invalidDescription',
            message: `Message must be between ${typeConfig.minLength} and 5000 characters.`
        });
    }

    const trimmedEmail = typeof email === 'string' ? email.trim() : '';
    if (typeConfig.emailRequired && !trimmedEmail) {
        return res.status(400).json({ reason: 'invalidEmail', message: 'Please provide a valid email address.' });
    }
    if (trimmedEmail && (typeof email !== 'string' || email.length > 100 || !SAFE_EMAIL_REGEX.test(trimmedEmail))) {
        return res.status(400).json({ reason: 'invalidEmail', message: 'Please provide a valid email address (100 characters or fewer).' });
    }

    const sanitizedUserId = typeof userId === 'string'
        ? userId.replace(/[\r\n]/g, '').trim().substring(0, 64)
        : '';
    if (userId && (typeof userId !== 'string' || userId.length > 64)) {
        return res.status(400).json({ reason: 'invalidUserId', message: 'User ID must be 64 characters or fewer.' });
    }

    const reportData = {
        type: reportType,
        description: submissionText.trim().substring(0, 5000),
        email: trimmedEmail.substring(0, 100),
        userId: sanitizedUserId || 'unknown',
        environment: typeof environment === 'string' ? environment.replace(/[\r\n]/g, '').trim().substring(0, 50) : '',
        reportedAt: new Date().toISOString(),
        status: 'new'
    };

    if (attachData && typeConfig.allowsAttachment) {
        reportData.attachedState = attachData;
    }

    const totalDocSize = Buffer.byteLength(JSON.stringify(reportData), 'utf8');
    if (totalDocSize > 950000) {
        return res.status(413).json({ reason: 'payloadTooLarge', message: 'Report payload exceeds the maximum storage limit.' });
    }

    try {
        const docRef = await db.collection('bugReports').add(reportData);
        console.log(`[${reportType.toUpperCase()}] Saved submission ${docRef.id} for UserID: ${reportData.userId}`);

        let emailSent = false;
        if (process.env.SMTP_USER && process.env.SMTP_HOST) {
            try {
                const nodemailer = require('nodemailer');
                const transporter = nodemailer.createTransport({
                    host: process.env.SMTP_HOST,
                    port: Number(process.env.SMTP_PORT) || 587,
                    secure: process.env.SMTP_SECURE === 'true',
                    auth: {
                        user: process.env.SMTP_USER,
                        pass: process.env.SMTP_PASS
                    }
                });

                const safeAttachmentId = String(reportData.userId || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'unknown';
                const attachments = [];
                if (attachData && typeConfig.allowsAttachment) {
                    attachments.push({
                        filename: `user-data-${safeAttachmentId}.json`,
                        content: JSON.stringify(attachData, null, 2),
                        contentType: 'application/json'
                    });
                }

                const domain = resolveEmailDomain(reportData.environment, req.headers.host, req.headers.referer);
                const shortUserId = reportData.userId ? reportData.userId.substring(0, 8) : 'anon';
                const briefTitle = submissionText.replace(/[\r\n]+/g, ' ').trim().substring(0, 50);

                const mailOptions = {
                    from: `"ClashCalc System" <${process.env.EMAIL_FROM || 'noreply@clashcalc.com'}>`,
                    to: process.env.RECIPIENT_EMAIL_SUPPORT || 'support@clashcalc.com',
                    subject: `[${domain}] ${typeConfig.label}: "${briefTitle}" (User ${shortUserId})`,
                    text: [
                        `ClashCalc ${typeConfig.label}`,
                        '',
                        `Env: ${domain}`,
                        `Report ID: ${docRef.id}`,
                        `User: ${reportData.userId}`,
                        `Email: ${reportData.email || 'none'}`,
                        `Time: ${reportData.reportedAt}`,
                        '',
                        'Message:',
                        submissionText.trim(),
                        '',
                        (attachData && typeConfig.allowsAttachment) ? 'User data attached.' : 'No user data attached.'
                    ].join('\n'),
                    attachments
                };

                if (reportData.email) {
                    mailOptions.replyTo = reportData.email;
                }

                await transporter.sendMail(mailOptions);
                emailSent = true;
                console.log(`[${reportType.toUpperCase()}] Support email notification sent successfully.`);
            } catch (mailError) {
                console.error(`[${reportType.toUpperCase()}] Failed to send support email:`, mailError);
            }
        }

        res.status(200).json({
            message: `${typeConfig.successLabel} submitted successfully.`,
            reportId: docRef.id,
            emailSent
        });
    } catch (error) {
        console.error('Error handling support submission:', error);
        res.status(500).json({ reason: 'internalError', message: 'Internal Server Error' });
    }
}

router.post('/support/submit', supportSubmitLimiter, handleSupportSubmission);
// Legacy alias retained for the standalone catastrophic load-failure fallback screen.
router.post('/support/bug-report', supportSubmitLimiter, handleSupportSubmission);

const {
    isIgnoredNoise,
    isBotTraffic,
    resolveEmailDomain
} = require('../services/alertDiagnostics.js');
const {
    queueClientErrorAlert
} = require('../services/alertThrottle.js');

router.post('/support/client-error', clientErrorLimiter, async (req, res) => {
    const { userId, environment, message, source, line, col, stack, url, userAgent } = req.body || {};

    if (!message || typeof message !== 'string') {
        return res.status(400).json({ reason: 'invalidMessage', message: 'Error message is required.' });
    }

    const effectiveUa = typeof userAgent === 'string' && userAgent.trim()
        ? userAgent.substring(0, 300)
        : (req.headers['user-agent'] ? String(req.headers['user-agent']).substring(0, 300) : '');

    // Completely discard client noise and bot traffic before writing to Firestore
    if (isIgnoredNoise(message, source, line, stack) || isBotTraffic(effectiveUa, message, url)) {
        return res.status(200).json({
            message: 'Ignored client noise error.',
            ignored: true,
            emailSent: false
        });
    }

    try {
        const now = new Date();
        const expireDate = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);

        const parsedLine = Number.isInteger(Number(line)) ? Number(line) : 0;
        const parsedCol = Number.isInteger(Number(col)) ? Number(col) : 0;

        const errorData = {
            userId: typeof userId === 'string' ? userId.substring(0, 64) : 'unknown',
            environment: typeof environment === 'string' ? environment.substring(0, 50) : 'unknown',
            message: String(message).substring(0, 1000),
            source: typeof source === 'string' ? source.substring(0, 500) : '',
            line: parsedLine,
            col: parsedCol,
            stack: typeof stack === 'string' ? stack.substring(0, 4000) : '',
            url: typeof url === 'string' ? url.substring(0, 500) : '',
            userAgent: typeof userAgent === 'string' && userAgent.trim()
                ? userAgent.substring(0, 300)
                : (req.headers['user-agent'] ? String(req.headers['user-agent']).substring(0, 300) : ''),
            reportedAt: now.toISOString(),
            expireAt: Timestamp.fromDate(expireDate),
            status: 'new'
        };

        const docRef = await db.collection('clientErrors').add(errorData);
        errorData.id = docRef.id;
        console.error(`[CLIENT ERROR] ${errorData.environment} | User: ${errorData.userId} | ${errorData.message} at ${errorData.source}:${errorData.line}`);

        const queueResult = queueClientErrorAlert(errorData);
        console.log(`[CLIENT ERROR] Alert batching status for ${docRef.id}: Queued=${queueResult.queued} (Batch Size=${queueResult.batchSize || 0}, Reason=${queueResult.reason || 'batched'})`);

        res.status(200).json({
            message: 'Client error logged successfully.',
            errorId: docRef.id,
            emailQueued: queueResult.queued,
            batchSize: queueResult.batchSize,
            throttleReason: queueResult.queued ? undefined : queueResult.reason
        });
    } catch (error) {
        console.error('Error handling client error submission:', error);
        res.status(500).json({ reason: 'internalError', message: 'Internal Server Error' });
    }
});

router.get('/version', (req, res) => {
    res.json({ currentAppVersion: packageJson.version });
});

module.exports = router;
