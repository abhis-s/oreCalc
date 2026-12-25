const path = require('path');
const { Firestore, FieldValue, Timestamp } = require('@google-cloud/firestore');
const { safeJsonParse } = require('../utils/jsonUtils.js');
const { isValidUserId } = require('../utils/validation.js');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const PLACEHOLDER_PROJECT_IDS = new Set(['your-gcp-project-id']);

/**
 * Resolves Firestore client configuration from environment variables.
 * Leaves projectId undefined when omitted so @google-cloud/firestore auto-detects
 * from Cloud Run metadata or local ADC.
 *
 * @param {Record<string, string | undefined>} [env=process.env]
 * @returns {import('@google-cloud/firestore').Settings}
 */
function buildFirestoreOptions(env = process.env) {
    const rawSaKey = typeof env.FIRESTORE_SA_KEY === 'string'
        ? env.FIRESTORE_SA_KEY.trim()
        : '';

    /** @type {import('@google-cloud/firestore').Settings} */
    const firestoreOptions = { ignoreUndefinedProperties: true };

    if (rawSaKey) {
        const serviceAccount = safeJsonParse(rawSaKey);
        if (
            !serviceAccount ||
            typeof serviceAccount !== 'object' ||
            typeof serviceAccount.project_id !== 'string' ||
            !serviceAccount.project_id ||
            typeof serviceAccount.client_email !== 'string' ||
            !serviceAccount.client_email ||
            typeof serviceAccount.private_key !== 'string' ||
            !serviceAccount.private_key
        ) {
            throw new Error('Error: FIRESTORE_SA_KEY must be valid service account JSON containing project_id, client_email, and private_key.');
        }
        firestoreOptions.projectId = serviceAccount.project_id;
        firestoreOptions.credentials = serviceAccount;
        return firestoreOptions;
    }

    const explicitProjectId = [
        env.FIRESTORE_PROJECT_ID,
        env.GOOGLE_CLOUD_PROJECT,
        env.GCLOUD_PROJECT
    ]
        .map((val) => (typeof val === 'string' ? val.trim() : ''))
        .find((val) => Boolean(val && !PLACEHOLDER_PROJECT_IDS.has(val)));

    if (explicitProjectId) {
        firestoreOptions.projectId = explicitProjectId;
    } else if (typeof env.FIRESTORE_EMULATOR_HOST === 'string' && env.FIRESTORE_EMULATOR_HOST.trim()) {
        firestoreOptions.projectId = 'demo-clashcalc';
    }

    return firestoreOptions;
}

/** @type {import('@google-cloud/firestore').Settings} */
let firestoreOptions;
try {
    firestoreOptions = buildFirestoreOptions(process.env);
} catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
}

const db = new Firestore(firestoreOptions);

/**
 * Checks whether a given user UUID has been marked as deleted (tombstone).
 *
 * @param {string|null|undefined} userId - The user ID to inspect.
 * @returns {Promise<boolean>} True if the user is deleted.
 */
async function isUserDeleted(userId) {
    if (!isValidUserId(userId)) return false;
    const doc = await db.collection('deletedUuids').doc(userId).get();
    return doc.exists;
}

module.exports = {
    db,
    FieldValue,
    Timestamp,
    isUserDeleted,
    buildFirestoreOptions
};
