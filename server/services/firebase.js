const path = require('path');
const { Firestore, FieldValue, Timestamp } = require('@google-cloud/firestore');
const { safeJsonParse } = require('../utils/jsonUtils.js');
const { isValidUserId } = require('../utils/validation.js');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const rawSaKey = typeof process.env.FIRESTORE_SA_KEY === 'string'
    ? process.env.FIRESTORE_SA_KEY.trim()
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
        console.error('Error: FIRESTORE_SA_KEY must be valid service account JSON containing project_id, client_email, and private_key.');
        process.exit(1);
    }
    firestoreOptions.projectId = serviceAccount.project_id;
    firestoreOptions.credentials = serviceAccount;
} else {
    firestoreOptions.projectId =
        process.env.FIRESTORE_PROJECT_ID ||
        process.env.GOOGLE_CLOUD_PROJECT ||
        process.env.GCLOUD_PROJECT ||
        'orecalc';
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
    isUserDeleted
};
