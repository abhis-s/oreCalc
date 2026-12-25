const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const supportRouter = require('../routes/supportRoutes.js');
const { db } = require('../services/firebase.js');

const TEST_APP = express();
TEST_APP.set('trust proxy', true);
TEST_APP.use('/api', supportRouter);

let supportSeq = 0;

/**
 * Runs an in-memory HTTP POST against supportRoutes with Firestore `db.collection` stubbed and SMTP disabled.
 * @param {string} path
 * @param {Record<string, any>} body
 */
async function invokeWithStubDb(path, body) {
    /** @type {Array<{ collectionName: string, doc: Record<string, any> }>} */
    const saved = [];
    const originalCollection = db.collection;
    const prevSmtpUser = process.env.SMTP_USER;
    const prevSmtpHost = process.env.SMTP_HOST;

    delete process.env.SMTP_USER;
    delete process.env.SMTP_HOST;

    db.collection = /** @type {any} */ ((collectionName) => ({
        add: async (doc) => {
            saved.push({ collectionName, doc });
            return { id: `mock-doc-${saved.length}` };
        }
    }));

    const seqIp = `198.51.100.${(supportSeq++ % 250) + 1}`;
    const hdrs = new Map();
    const resState = { statusCode: 200, body: null };

    try {
        /** @type {Promise<void>} */
        const dispatchPromise = new Promise((resolve, reject) => {
            const req = {
                method: 'POST',
                url: path,
                originalUrl: path,
                headers: { host: 'clashcalc.com', 'x-forwarded-for': seqIp, 'content-type': 'application/json' },
                body,
                socket: { remoteAddress: '127.0.0.1' },
                unpipe: () => {},
                on: () => {},
                resume: () => {}
            };
            const res = {
                statusCode: 200,
                headersSent: false,
                locals: {},
                setHeader(k, v) { hdrs.set(String(k).toLowerCase(), v); return this; },
                getHeader(k) { return hdrs.get(String(k).toLowerCase()); },
                removeHeader(k) { hdrs.delete(String(k).toLowerCase()); },
                get(k) { return this.getHeader(k); },
                set(k, v) { if (typeof k === 'object' && k) Object.entries(k).forEach(([a, b]) => this.setHeader(a, b)); else this.setHeader(k, v); return this; },
                header(k, v) { return this.set(k, v); },
                status(code) { this.statusCode = code; return this; },
                json(payload) { this.headersSent = true; resState.statusCode = this.statusCode; resState.body = payload; resolve(); return this; },
                send(payload) { this.headersSent = true; resState.statusCode = this.statusCode; resState.body = payload; resolve(); return this; },
                end(payload) { this.headersSent = true; resState.statusCode = this.statusCode; resState.body = payload ?? null; resolve(); }
            };
            /** @type {any} */ (TEST_APP).handle(/** @type {any} */ (req), /** @type {any} */ (res), (err) => {
                if (err) reject(err);
                else if (!res.headersSent) { resState.statusCode = 404; resolve(); }
            });
        });
        await dispatchPromise;
    } finally {
        db.collection = originalCollection;
        if (prevSmtpUser === undefined) delete process.env.SMTP_USER;
        else process.env.SMTP_USER = prevSmtpUser;
        if (prevSmtpHost === undefined) delete process.env.SMTP_HOST;
        else process.env.SMTP_HOST = prevSmtpHost;
    }

    return { res: { state: resState }, saved };
}

describe('Support submission routes contract', () => {
    test('contact submissions require a valid email and at least 10 characters, without attaching state', async () => {
        const missingEmail = await invokeWithStubDb('/api/support/submit', {
            type: 'contact',
            email: '   ',
            message: 'Hello, I have a question.'
        });
        assert.equal(missingEmail.res.state.statusCode, 400);
        assert.equal(missingEmail.res.state.body.reason, 'invalidEmail');
        assert.equal(missingEmail.saved.length, 0);

        const badEmail = await invokeWithStubDb('/api/support/submit', {
            type: 'contact',
            email: 'not-an-email',
            message: 'Hello, I have a question.'
        });
        assert.equal(badEmail.res.state.statusCode, 400);
        assert.equal(badEmail.res.state.body.reason, 'invalidEmail');
        assert.equal(badEmail.saved.length, 0);

        const shortMessage = await invokeWithStubDb('/api/support/submit', {
            type: 'contact',
            email: 'user@example.com',
            message: 'Too short'
        });
        assert.equal(shortMessage.res.state.statusCode, 400);
        assert.equal(shortMessage.res.state.body.reason, 'invalidDescription');
        assert.equal(shortMessage.saved.length, 0);

        const valid = await invokeWithStubDb('/api/support/submit', {
            type: 'contact',
            email: '  user@example.com  ',
            message: 'Need help with my account.',
            attachData: { secret: 'should-not-save' },
            userId: 'user-12345'
        });
        assert.equal(valid.res.state.statusCode, 200);
        assert.equal(valid.saved.length, 1);
        assert.equal(valid.saved[0].collectionName, 'bugReports');
        assert.equal(valid.saved[0].doc.type, 'contact');
        assert.equal(valid.saved[0].doc.email, 'user@example.com');
        assert.equal(valid.saved[0].doc.description, 'Need help with my account.');
        assert.equal(Object.hasOwn(valid.saved[0].doc, 'attachedState'), false);
    });

    test('feedback submissions allow empty email, enforce >=10 chars, and never attach state', async () => {
        const shortFeedback = await invokeWithStubDb('/api/support/submit', {
            type: 'feedback',
            email: '',
            message: '123456789'
        });
        assert.equal(shortFeedback.res.state.statusCode, 400);
        assert.equal(shortFeedback.res.state.body.reason, 'invalidDescription');
        assert.equal(shortFeedback.saved.length, 0);

        const valid = await invokeWithStubDb('/api/support/submit', {
            type: 'feedback',
            email: '',
            message: 'Great calculator update!',
            attachData: { ignored: true }
        });
        assert.equal(valid.res.state.statusCode, 200);
        assert.equal(valid.saved.length, 1);
        assert.equal(valid.saved[0].doc.type, 'feedback');
        assert.equal(valid.saved[0].doc.email, '');
        assert.equal(Object.hasOwn(valid.saved[0].doc, 'attachedState'), false);
    });

    test('bug submissions allow empty email, enforce >=20 chars, persist attachData, and accept legacy route alias', async () => {
        const shortBug = await invokeWithStubDb('/api/support/bug-report', {
            type: 'bug',
            description: 'Under twenty chars'
        });
        assert.equal(shortBug.res.state.statusCode, 400);
        assert.equal(shortBug.res.state.body.reason, 'invalidDescription');
        assert.equal(shortBug.saved.length, 0);

        const stateSnapshot = { userId: 'u-1', village: 'sample' };
        const valid = await invokeWithStubDb('/api/support/bug-report', {
            type: 'bug',
            email: '',
            description: 'Legacy load failure report with enough detail.',
            attachData: stateSnapshot,
            userId: 'u-1'
        });
        assert.equal(valid.res.state.statusCode, 200);
        assert.equal(valid.saved.length, 1);
        assert.equal(valid.saved[0].doc.type, 'bug');
        assert.equal(valid.saved[0].doc.description, 'Legacy load failure report with enough detail.');
        assert.deepEqual(valid.saved[0].doc.attachedState, stateSnapshot);
    });
});
