const path = require('path');
const { Firestore, FieldValue, Timestamp } = require('@google-cloud/firestore');
const { safeJsonParse } = require('../utils/jsonUtils.js');
const { isValidUserId } = require('../utils/validation.js');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

if (!process.env.FIRESTORE_SA_KEY) {
    console.error("Error: FIRESTORE_SA_KEY environment variable is not set.");
    process.exit(1);
}

const serviceAccount = safeJsonParse(process.env.FIRESTORE_SA_KEY);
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
    console.error("Error: FIRESTORE_SA_KEY must be valid service account JSON containing project_id, client_email, and private_key.");
    process.exit(1);
}

const db = new Firestore({
    projectId: serviceAccount.project_id,
    credentials: serviceAccount,
    ignoreUndefinedProperties: true
});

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
