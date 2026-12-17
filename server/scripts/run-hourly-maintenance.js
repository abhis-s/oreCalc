const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { db } = require('../services/firebase.js');
const { runWarScraperCycle } = require('../services/warScraperService.js');
const { pruneStaleCircuitBreakerStatus } = require('../services/circuitBreaker.js');
const { pruneExpiredAuthChallenges } = require('../services/authService.js');

/**
 * Executes hourly background maintenance deterministically for Cloud Run Jobs:
 * scrapes finished wars, prunes old war docs, clears stale outage banners,
 * and cleans expired auth challenges.
 *
 * @returns {Promise<{ scraper: { deletedOldWars: number, processedCwlWars: number, processedClassicWars: number }, statusPruned: boolean, challengesPruned: number }>}
 */
async function runHourlyMaintenance() {
    const scraper = await runWarScraperCycle();
    const { pruned: statusPruned } = await pruneStaleCircuitBreakerStatus(db);
    const { firestorePurged: challengesPruned } = await pruneExpiredAuthChallenges(db);

    console.log(
        `[Maintenance] Completed: oldWarsDeleted=${scraper.deletedOldWars}, cwlProcessed=${scraper.processedCwlWars}, classicProcessed=${scraper.processedClassicWars}, statusPruned=${statusPruned}, challengesPruned=${challengesPruned}`
    );

    return { scraper, statusPruned, challengesPruned };
}

if (require.main === module) {
    runHourlyMaintenance()
        .then(() => process.exit(0))
        .catch((err) => {
            console.error('[Maintenance] Hourly job failed:', err);
            process.exit(1);
        });
} else {
    module.exports = { runHourlyMaintenance };
}
