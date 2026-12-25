const fs = require('fs');
const path = require('path');
const { BigQuery } = require('@google-cloud/bigquery');
const { db } = require('./firebase.js');
const { safeJsonParse } = require('../utils/jsonUtils.js');
const { aggregateMonthlyBilling } = require('../utils/billingUtils.js');

let cachedBillingData = null;
let isFetchingBillingData = false;
let hasLoggedUnconfiguredFallback = false;

const BILLING_PLACEHOLDERS = new Set([
    'your-gcp-project-id',
    'your_billing_dataset',
    'your_billing_table',
    'gcp_billing_export_v1_XXXX'
]);
const VALID_BQ_PROJECT_RE = /^[a-zA-Z0-9_.:-]+$/;
const VALID_BQ_IDENTIFIER_RE = /^[a-zA-Z0-9_-]+$/;

/**
 * Normalizes an optional BigQuery billing environment variable, ignoring blank or example placeholder values.
 *
 * @param {unknown} value
 * @returns {string}
 */
function normalizeBillingEnvValue(value) {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!trimmed || BILLING_PLACEHOLDERS.has(trimmed)) {
        return '';
    }
    return trimmed;
}

/**
 * Resolves BigQuery billing configuration from environment variables without hardcoded internal identifiers.
 *
 * @param {Record<string, string | undefined>} [env=process.env]
 * @returns {{ configured: boolean, projectId: string, datasetId: string, tableId: string }}
 */
function resolveBillingConfig(env = process.env) {
    const projectId = [env.GCP_BILLING_PROJECT_ID, env.GOOGLE_CLOUD_PROJECT, env.GCLOUD_PROJECT]
        .map(normalizeBillingEnvValue)
        .find(Boolean) || '';
    const datasetId = normalizeBillingEnvValue(env.GCP_BILLING_DATASET_ID);
    const tableId = normalizeBillingEnvValue(env.GCP_BILLING_TABLE_ID);
    const configured = Boolean(datasetId && tableId);
    return { configured, projectId, datasetId, tableId };
}

/**
 * Resets module-level billing caches (primarily for unit tests).
 */
function resetBillingCacheForTests() {
    cachedBillingData = null;
    isFetchingBillingData = false;
    hasLoggedUnconfiguredFallback = false;
    inFlightBillingFetch = null;
    mockFallbackExpiresAt = 0;
}

/**
 * Returns mock billing data for local development or BigQuery fallback.
 *
 * @param {string} monthStr - Month string (YYYY-MM).
 * @returns {any} Mock billing data object.
 */
function getMockBillingData(monthStr) {
    return {
        lastUpdated: new Date().toISOString(),
        isMock: true,
        billingMonth: monthStr,
        totalCostTillDate: 0,
        breakdown: [
            {
                month: "2026-05",
                totalCost: 37.00,
                services: [
                    { name: "Compute Engine", cost: 9.50 },
                    { name: "Networking", cost: 27.50 }
                ]
            }
        ]
    };
}

/**
 * Executes BigQuery query to fetch aggregate billing costs grouped by service and month.
 *
 * @param {{ env?: Record<string, string | undefined>, bigqueryClient?: any }} [options={}]
 * @returns {Promise<any>} Aggregated monthly billing payload.
 */
async function fetchBillingCostsFromBigQuery(options = {}) {
    const env = options.env || process.env;
    const config = resolveBillingConfig(env);
    if (!config.configured) {
        throw new Error('BigQuery billing export is not configured (set GCP_BILLING_DATASET_ID and GCP_BILLING_TABLE_ID).');
    }
    if (!VALID_BQ_IDENTIFIER_RE.test(config.datasetId) || !VALID_BQ_IDENTIFIER_RE.test(config.tableId)) {
        throw new Error('Invalid BigQuery billing dataset or table identifier.');
    }

    const bigquery = options.bigqueryClient || new BigQuery(config.projectId ? { projectId: config.projectId } : {});
    const projectId = config.projectId || (await bigquery.getProjectId());
    if (!projectId || !VALID_BQ_PROJECT_RE.test(projectId)) {
        throw new Error('Unable to resolve a valid GCP project ID for BigQuery billing analytics.');
    }

    const query = `
        SELECT
          service_name,
          sku_name,
          ROUND(SUM(amount), 2) as total_cost,
          FORMAT_TIMESTAMP('%Y-%m', activity_date) as billing_month
        FROM \`${projectId}.${config.datasetId}.${config.tableId}\`
        WHERE LOWER(COALESCE(service_name, '')) != 'invoice' AND LOWER(COALESCE(sku_name, '')) NOT IN ('tax', 'rounding error')
        GROUP BY 1, 2, 4
        ORDER BY billing_month DESC, total_cost DESC
    `;

    console.log(`[Billing Cache] Fetching billing costs from BigQuery...`);
    const [rows] = await bigquery.query({ query });

    let extrasConfig = { extras: [], footers: [] };
    const extrasPath = path.join(__dirname, '../billing-extras.json');
    if (fs.existsSync(extrasPath)) {
        extrasConfig = safeJsonParse(fs.readFileSync(extrasPath, 'utf8'), { extras: [], footers: [] });
    }

    const { totalCostTillDate, breakdown } = aggregateMonthlyBilling(rows, extrasConfig);

    const data = {
        lastUpdated: new Date().toISOString(),
        totalCostTillDate,
        breakdown
    };

    return data;
}

/** @type {Promise<any> | null} */
let inFlightBillingFetch = null;
let mockFallbackExpiresAt = 0;
const MOCK_FALLBACK_TTL_MS = 5 * 60 * 1000;

/**
 * Retrieves cached billing data from memory or Firestore, triggering background BigQuery fetches if needed.
 * Serves mock billing data cleanly when BigQuery billing variables are omitted.
 *
 * @param {{ db?: any, env?: Record<string, string | undefined>, bigqueryClient?: any, currentMonthStr?: string }} [options={}]
 * @returns {Promise<any>}
 */
async function getOrUpdateBillingCache(options = {}) {
    const currentDate = new Date();
    const currentMonthStr = options.currentMonthStr ||
        `${currentDate.getUTCFullYear()}-${String(currentDate.getUTCMonth() + 1).padStart(2, '0')}`;
    const firestoreDb = options.db === undefined ? db : options.db;
    const env = options.env || process.env;
    const billingConfigured = resolveBillingConfig(env).configured;

    if (cachedBillingData && !cachedBillingData.isMock && cachedBillingData.billingMonth === currentMonthStr) {
        return cachedBillingData;
    }
    if (cachedBillingData && cachedBillingData.isMock && Date.now() < mockFallbackExpiresAt) {
        return cachedBillingData;
    }

    if (firestoreDb) {
        try {
            const docRef = firestoreDb.collection('metadata').doc('billingCosts');
            const docSnap = await docRef.get();

            if (docSnap.exists) {
                const data = docSnap.data();
                if (data.billingMonth === currentMonthStr) {
                    cachedBillingData = data;
                    return cachedBillingData;
                }

                if (!isFetchingBillingData && billingConfigured) {
                    triggerBackgroundBillingFetch(currentMonthStr, {
                        db: firestoreDb,
                        env,
                        bigqueryClient: options.bigqueryClient
                    });
                }
                cachedBillingData = data;
                return cachedBillingData;
            }
        } catch (err) {
            console.error('[Billing Cache] Failed to read from Firestore:', err);
        }
    }

    if (!billingConfigured) {
        if (!hasLoggedUnconfiguredFallback) {
            console.log('[Billing Cache] BigQuery billing export not configured; serving mock data.');
            hasLoggedUnconfiguredFallback = true;
        }
        const fallback = getMockBillingData(currentMonthStr);
        cachedBillingData = fallback;
        mockFallbackExpiresAt = Date.now() + MOCK_FALLBACK_TTL_MS;
        return fallback;
    }

    if (inFlightBillingFetch) {
        return await inFlightBillingFetch;
    }

    inFlightBillingFetch = (async () => {
        try {
            isFetchingBillingData = true;
            const data = await fetchBillingCostsFromBigQuery({
                env,
                bigqueryClient: options.bigqueryClient
            });
            data.billingMonth = currentMonthStr;
            if (firestoreDb) {
                await firestoreDb.collection('metadata').doc('billingCosts').set(data);
            }
            cachedBillingData = data;
            mockFallbackExpiresAt = 0;
            return cachedBillingData;
        } catch (err) {
            console.error('[Billing Cache] Synchronous BigQuery fetch failed:', err);
            const fallback = getMockBillingData(currentMonthStr);
            cachedBillingData = fallback;
            mockFallbackExpiresAt = Date.now() + MOCK_FALLBACK_TTL_MS;
            return fallback;
        } finally {
            isFetchingBillingData = false;
            inFlightBillingFetch = null;
        }
    })();

    return await inFlightBillingFetch;
}

/**
 * Triggers asynchronous background BigQuery fetch and Firestore cache update.
 *
 * @param {string} targetMonthStr - Target month string (YYYY-MM).
 * @param {{ db?: any, env?: Record<string, string | undefined>, bigqueryClient?: any }} [options={}]
 */
function triggerBackgroundBillingFetch(targetMonthStr, options = {}) {
    const env = options.env || process.env;
    if (!resolveBillingConfig(env).configured) {
        return;
    }
    const firestoreDb = options.db === undefined ? db : options.db;
    isFetchingBillingData = true;
    console.log(`[Billing Cache] Outdated cache detected. Triggering background BigQuery fetch for ${targetMonthStr}...`);
    fetchBillingCostsFromBigQuery({
        env,
        bigqueryClient: options.bigqueryClient
    }).then(async (data) => {
        data.billingMonth = targetMonthStr;
        if (firestoreDb) {
            await firestoreDb.collection('metadata').doc('billingCosts').set(data);
        }
        cachedBillingData = data;
        console.log(`[Billing Cache] Background cache update successful for ${targetMonthStr}.`);
    }).catch(err => {
        console.error(`[Billing Cache] Background cache update failed:`, err);
    }).finally(() => {
        isFetchingBillingData = false;
    });
}

module.exports = {
    resetBillingCacheForTests,
    getMockBillingData,
    fetchBillingCostsFromBigQuery,
    getOrUpdateBillingCache,
    triggerBackgroundBillingFetch
};
