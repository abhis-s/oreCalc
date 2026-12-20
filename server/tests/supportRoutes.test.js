const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const supportRouter = require('../routes/supportRoutes.js');
const { db } = require('../services/firebase.js');

/**
 * Resolves the final route handler registered on the Express router for a POST path.
 * @param {string} routePath
 * @returns {Function | undefined}
 */
function getPostHandler(routePath) {
    const layer = supportRouter.stack.find((entry) => {
        const route = /** @type {any} */ (entry.route);
        return route && route.path === routePath && route.methods?.post;
    });
    return layer?.route?.stack?.at(-1)?.handle;
}

/**
 * Creates a lightweight Express response recorder.
 */
function createMockRes() {
    /** @type {{ statusCode: number | null, body: any }} */
    const state = { statusCode: null, body: null };
    return {
        state,
        status(code) {
            state.statusCode = code;
            return this;
        },
        json(payload) {
            state.body = payload;
            return this;
        }
    };
}

/**
 * Runs a handler invocation with Firestore `db.collection` stubbed and SMTP disabled.
 * @param {Function} handler
 * @param {Record<string, any>} body
 */
async function invokeWithStubDb(handler, body) {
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

    const req = { body, headers: { host: 'clashcalc.com' } };
    const res = createMockRes();
    try {
        await handler(req, res);
    } finally {
        db.collection = originalCollection;
        if (prevSmtpUser === undefined) delete process.env.SMTP_USER;
        else process.env.SMTP_USER = prevSmtpUser;
        if (prevSmtpHost === undefined) delete process.env.SMTP_HOST;
        else process.env.SMTP_HOST = prevSmtpHost;
    }

    return { res, saved };
}

describe('Support submission routes contract', () => {
    const submitHandler = getPostHandler('/support/submit');
    const legacyHandler = getPostHandler('/support/bug-report');

    test('registers /support/submit and legacy /support/bug-report alias with the same handler', () => {
        assert.equal(typeof submitHandler, 'function');
        assert.equal(typeof legacyHandler, 'function');
        assert.equal(submitHandler, legacyHandler);
    });

    test('contact submissions require a valid email and at least 10 characters, without attaching state', async () => {
        const missingEmail = await invokeWithStubDb(submitHandler, {
            type: 'contact',
            email: '   ',
            message: 'Hello, I have a question.'
        });
        assert.equal(missingEmail.res.state.statusCode, 400);
        assert.equal(missingEmail.res.state.body.reason, 'invalidEmail');
        assert.equal(missingEmail.saved.length, 0);

        const badEmail = await invokeWithStubDb(submitHandler, {
            type: 'contact',
            email: 'not-an-email',
            message: 'Hello, I have a question.'
        });
        assert.equal(badEmail.res.state.statusCode, 400);
        assert.equal(badEmail.res.state.body.reason, 'invalidEmail');
        assert.equal(badEmail.saved.length, 0);

        const shortMessage = await invokeWithStubDb(submitHandler, {
            type: 'contact',
            email: 'user@example.com',
            message: 'Too short'
        });
        assert.equal(shortMessage.res.state.statusCode, 400);
        assert.equal(shortMessage.res.state.body.reason, 'invalidDescription');
        assert.equal(shortMessage.saved.length, 0);

        const valid = await invokeWithStubDb(submitHandler, {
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
        const shortFeedback = await invokeWithStubDb(submitHandler, {
            type: 'feedback',
            email: '',
            message: '123456789'
        });
        assert.equal(shortFeedback.res.state.statusCode, 400);
        assert.equal(shortFeedback.res.state.body.reason, 'invalidDescription');
        assert.equal(shortFeedback.saved.length, 0);

        const valid = await invokeWithStubDb(submitHandler, {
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

    test('bug submissions allow empty email, enforce >=20 chars, persist attachData, and accept legacy description', async () => {
        const shortBug = await invokeWithStubDb(legacyHandler, {
            type: 'bug',
            description: 'Under twenty chars'
        });
        assert.equal(shortBug.res.state.statusCode, 400);
        assert.equal(shortBug.res.state.body.reason, 'invalidDescription');
        assert.equal(shortBug.saved.length, 0);

        const stateSnapshot = { userId: 'u-1', village: 'sample' };
        const valid = await invokeWithStubDb(legacyHandler, {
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
