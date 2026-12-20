#!/usr/bin/env node
/**
 * Admin CLI script to permanently ban, unban, or inspect accounts and UUIDs in Firestore.
 *
 * Usage:
 *   node server/scripts/ban-account.js --account someuser --reason "Abuse"
 *   node server/scripts/ban-account.js --uuid <uuid> --reason "Spam"
 *   node server/scripts/ban-account.js --account someuser --status
 *   node server/scripts/ban-account.js --account someuser --unban
 *   node server/scripts/ban-account.js --uuid <uuid> --unban --dry-run
 */

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { db, FieldValue } = require('../services/firebase.js');
const { normalizeUsername } = require('../services/authService.js');
const { isValidUserId } = require('../utils/validation.js');
const { normalizeBanReason } = require('../services/banService.js');

/**
 * Parses CLI arguments for the ban administration tool.
 *
 * @param {string[]} argv
 * @returns {{ account: string, uuid: string, reason: string, unban: boolean, status: boolean, dryRun: boolean }}
 */
function parseArgs(argv) {
    const out = {
        account: '',
        uuid: '',
        reason: '',
        unban: false,
        status: false,
        dryRun: false
    };

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        const next = argv[i + 1] || '';
        if (arg === '--account' && next) {
            out.account = next;
            i++;
        } else if (arg === '--uuid' && next) {
            out.uuid = next;
            i++;
        } else if (arg === '--reason' && next) {
            out.reason = next;
            i++;
        } else if (arg === '--unban') {
            out.unban = true;
        } else if (arg === '--status') {
            out.status = true;
        } else if (arg === '--dry-run') {
            out.dryRun = true;
        }
    }

    return out;
}

/**
 * Prints usage help and exits with code 1.
 *
 * @param {string} errorMessage
 */
function failUsage(errorMessage) {
    console.error(`[ERROR] ${errorMessage}`);
    console.error('Usage: node server/scripts/ban-account.js (--account <user> | --uuid <id>) [--reason "<text>"] [--unban | --status] [--dry-run]');
    process.exit(1);
}

/**
 * Prints current ban state for an account and/or UUID.
 *
 * @param {{ cleanUsername: string, accountData: Record<string, any> | null, targetUuid: string }} ctx
 */
async function printStatus({ cleanUsername, accountData, targetUuid }) {
    if (cleanUsername) {
        if (!accountData) {
            console.log(`[WARN] Account "${cleanUsername}" does not exist in Firestore.`);
        } else {
            const state = accountData.banned === true ? 'BANNED' : 'active';
            const reasonSuffix = accountData.banReason ? ` (reason: ${accountData.banReason})` : '';
            console.log(`[OK] Account "${accountData.username || cleanUsername}": ${state}${reasonSuffix}`);
            console.log(`     Linked userId: ${accountData.userId || 'none'}`);
            console.log(`     Active sessions: ${Array.isArray(accountData.sessions) ? accountData.sessions.length : 0}`);
        }
    }
    if (targetUuid) {
        const uuidDoc = await db.collection('bannedUuids').doc(targetUuid).get();
        const data = uuidDoc.exists ? (uuidDoc.data() || {}) : {};
        const state = uuidDoc.exists && data.banned === true ? 'BANNED' : 'active';
        const reasonSuffix = data.reason ? ` (reason: ${data.reason})` : '';
        console.log(`[OK] UUID "${targetUuid}": ${state}${reasonSuffix}`);
    }
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (!args.account && !args.uuid) {
        failUsage('Provide --account <username> and/or --uuid <uuid>.');
    }
    if (args.unban && args.status) {
        failUsage('Cannot combine --unban and --status.');
    }

    const cleanUsername = args.account ? normalizeUsername(args.account) : '';
    if (args.account && !cleanUsername) {
        failUsage(`Invalid username format: "${args.account}".`);
    }

    let targetUuid = args.uuid ? args.uuid.trim() : '';
    if (targetUuid && !isValidUserId(targetUuid)) {
        failUsage(`Invalid UUID format: "${targetUuid}".`);
    }

    const cleanReason = normalizeBanReason(args.reason);
    let accountRef = null;
    let accountData = null;

    if (cleanUsername) {
        accountRef = db.collection('accounts').doc(cleanUsername);
        const doc = await accountRef.get();
        if (doc.exists) {
            accountData = doc.data() || {};
            if (!targetUuid && isValidUserId(accountData.userId)) {
                targetUuid = accountData.userId.trim();
            } else if (!targetUuid) {
                console.warn(`[WARN] Account "${cleanUsername}" has no valid linked userId to ban/unban.`);
            }
        } else if (!targetUuid && !args.status) {
            console.error(`[ERROR] Account "${cleanUsername}" not found.`);
            process.exit(1);
        }
    }

    if (args.status) {
        await printStatus({ cleanUsername, accountData, targetUuid });
        return;
    }

    if (args.unban) {
        if (accountRef && accountData) {
            if (args.dryRun) {
                console.log(`[OK] [DRY-RUN] Would remove ban from account "${cleanUsername}".`);
            } else {
                await accountRef.update({
                    banned: FieldValue.delete(),
                    banReason: FieldValue.delete()
                });
                console.log(`[OK] Unbanned account "${cleanUsername}".`);
            }
        }
        if (targetUuid) {
            if (args.dryRun) {
                console.log(`[OK] [DRY-RUN] Would delete bannedUuids/${targetUuid}.`);
            } else {
                await db.collection('bannedUuids').doc(targetUuid).delete();
                console.log(`[OK] Unbanned UUID "${targetUuid}".`);
            }
        }
        return;
    }

    if (accountRef && accountData) {
        /** @type {Record<string, any>} */
        const accountPatch = {
            banned: true,
            sessions: [],
            sessionsInvalidatedBefore: Date.now()
        };
        if (cleanReason) {
            accountPatch.banReason = cleanReason;
        }
        if (args.dryRun) {
            console.log(`[OK] [DRY-RUN] Would ban account "${cleanUsername}" and revoke active sessions${cleanReason ? ` (reason: ${cleanReason})` : ''}.`);
        } else {
            await accountRef.update(accountPatch);
            console.log(`[OK] Banned account "${cleanUsername}" and revoked all active sessions.`);
        }
    }

    if (targetUuid) {
        /** @type {Record<string, any>} */
        const uuidPayload = { banned: true };
        if (cleanReason) {
            uuidPayload.reason = cleanReason;
        }
        if (args.dryRun) {
            console.log(`[OK] [DRY-RUN] Would write bannedUuids/${targetUuid}${cleanReason ? ` (reason: ${cleanReason})` : ''}.`);
        } else {
            await db.collection('bannedUuids').doc(targetUuid).set(uuidPayload);
            console.log(`[OK] Banned UUID "${targetUuid}".`);
        }
    }
}

if (require.main === module) {
    main().catch((err) => {
        console.error('[ERROR] Ban script failed:', err);
        process.exit(1);
    });
}

module.exports = { parseArgs };
