const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { buildFirestoreOptions } = require('../services/firebase.js');
const {
    resetBillingCacheForTests,
    fetchBillingCostsFromBigQuery,
    getOrUpdateBillingCache
} = require('../services/billingService.js');

/**
 * Builds a minimal in-memory Firestore stub supporting metadata/billingCosts reads and writes.
 *
 * @param {any} [initialDoc=null]
 */
function createBillingFirestoreStub(initialDoc = null) {
    let storedDoc = initialDoc;
    return {
        getStoredDoc() {
            return storedDoc;
        },
        collection() {
            return {
                doc() {
                    return {
                        async get() {
                            return storedDoc
                                ? { exists: true, data: () => storedDoc }
                                : { exists: false, data: () => undefined };
                        },
                        async set(data) {
                            storedDoc = data;
                        }
                    };
                }
            };
        }
    };
}

describe('Firestore Options Resolution', () => {
    test('leaves projectId omitted when unconfigured or placeholder for runtime auto-detection', () => {
        const emptyOpts = buildFirestoreOptions({});
        assert.equal(emptyOpts.projectId, undefined);
        assert.equal(emptyOpts.credentials, undefined);
        assert.equal(emptyOpts.ignoreUndefinedProperties, true);

        const placeholderOpts = buildFirestoreOptions({ FIRESTORE_PROJECT_ID: 'your-gcp-project-id' });
        assert.equal(placeholderOpts.projectId, undefined);
    });

    test('honors explicit project overrides and assigns a fallback project when emulator host is set', () => {
        assert.equal(
            buildFirestoreOptions({ FIRESTORE_PROJECT_ID: 'clashcalc', GOOGLE_CLOUD_PROJECT: 'other' }).projectId,
            'clashcalc'
        );
        assert.equal(
            buildFirestoreOptions({ GOOGLE_CLOUD_PROJECT: 'clashcalc-staging' }).projectId,
            'clashcalc-staging'
        );

        const emulatorOpts = buildFirestoreOptions({ FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' });
        assert.ok(emulatorOpts.projectId);
    });

    test('parses valid FIRESTORE_SA_KEY and throws on malformed JSON', () => {
        const validSa = {
            project_id: 'custom-proj',
            client_email: 'sa@custom-proj.iam.gserviceaccount.com',
            private_key: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----\n'
        };
        const opts = buildFirestoreOptions({ FIRESTORE_SA_KEY: JSON.stringify(validSa) });
        assert.equal(opts.projectId, 'custom-proj');
        assert.deepEqual(opts.credentials, validSa);

        assert.throws(() => buildFirestoreOptions({ FIRESTORE_SA_KEY: '{bad-json' }), Error);
        assert.throws(() => buildFirestoreOptions({ FIRESTORE_SA_KEY: '{"project_id":"only"}' }), Error);
    });
});

describe('Billing Service Configuration & Caching', () => {
    beforeEach(() => {
        resetBillingCacheForTests();
    });

    test('fetchBillingCostsFromBigQuery rejects unconfigured env and invalid SQL identifiers', async () => {
        await assert.rejects(fetchBillingCostsFromBigQuery({ env: {} }), Error);

        await assert.rejects(
            fetchBillingCostsFromBigQuery({
                env: {
                    GCP_BILLING_PROJECT_ID: 'proj',
                    GCP_BILLING_DATASET_ID: 'bad; DROP TABLE x',
                    GCP_BILLING_TABLE_ID: 'tbl'
                }
            }),
            Error
        );

        await assert.rejects(
            fetchBillingCostsFromBigQuery({
                env: {
                    GCP_BILLING_PROJECT_ID: 'bad`proj',
                    GCP_BILLING_DATASET_ID: 'valid_ds',
                    GCP_BILLING_TABLE_ID: 'valid_tbl'
                }
            }),
            Error
        );
    });

    test('getOrUpdateBillingCache serves mock data cleanly when env vars are unset or placeholders', async () => {
        let queryCalls = 0;
        const stubClient = {
            async query() {
                queryCalls++;
                return [[]];
            }
        };

        for (const env of [
            {},
            {
                GCP_BILLING_PROJECT_ID: 'your-gcp-project-id',
                GCP_BILLING_DATASET_ID: 'your_billing_dataset',
                GCP_BILLING_TABLE_ID: 'your_billing_table'
            }
        ]) {
            resetBillingCacheForTests();
            const result = await getOrUpdateBillingCache({
                db: null,
                env,
                currentMonthStr: '2026-12',
                bigqueryClient: stubClient
            });
            assert.equal(result.isMock, true);
            assert.equal(result.billingMonth, '2026-12');
        }

        assert.equal(queryCalls, 0);
    });

    test('getOrUpdateBillingCache skips background BigQuery fetch for stale Firestore cache when unconfigured', async () => {
        let queryCalled = false;
        const staleDoc = {
            lastUpdated: '2026-11-01T00:00:00.000Z',
            billingMonth: '2026-11',
            totalCostTillDate: 42,
            breakdown: []
        };
        const firestoreStub = createBillingFirestoreStub(staleDoc);

        const result = await getOrUpdateBillingCache({
            db: firestoreStub,
            env: {},
            currentMonthStr: '2026-12',
            bigqueryClient: {
                async query() {
                    queryCalled = true;
                    return [[]];
                }
            }
        });

        assert.equal(queryCalled, false);
        assert.equal(result.totalCostTillDate, 42);
    });

    test('getOrUpdateBillingCache queries configured BigQuery table with runtime project auto-detection and caches to Firestore', async () => {
        let capturedQuery = '';
        const firestoreStub = createBillingFirestoreStub(null);

        const result = await getOrUpdateBillingCache({
            db: firestoreStub,
            env: {
                GCP_BILLING_DATASET_ID: 'sample_billing_ds',
                GCP_BILLING_TABLE_ID: 'sample_billing_tbl'
            },
            currentMonthStr: '2026-07',
            bigqueryClient: {
                async getProjectId() {
                    return 'detected-project-id';
                },
                async query({ query }) {
                    capturedQuery = query;
                    return [[
                        { service_name: 'Cloud Run', sku_name: 'CPU', total_cost: 12.5, billing_month: '2026-06' }
                    ]];
                }
            }
        });

        assert.ok(capturedQuery.includes('`detected-project-id.sample_billing_ds.sample_billing_tbl`'));
        assert.equal(result.isMock, undefined);
        assert.equal(result.billingMonth, '2026-07');
        const june = result.breakdown.find((entry) => entry.month === '2026-06');
        assert.ok(june);
        assert.equal(june.totalCost, 12.5);
        assert.equal(june.services[0].name, 'Cloud Run');
        assert.ok(firestoreStub.getStoredDoc());
        assert.equal(firestoreStub.getStoredDoc().billingMonth, '2026-07');
    });
});
