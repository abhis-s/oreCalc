const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT_DIR = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT_DIR, 'tests', 'freeze-manifest.json');
const FROZEN_DIRS = ['tests/domain', 'tests/core', 'server/tests'];

function collectFrozenTestFiles() {
    const files = [];

    function walk(dirRel) {
        const absDir = path.join(ROOT_DIR, dirRel);
        if (!fs.existsSync(absDir)) return;
        const entries = fs.readdirSync(absDir, { withFileTypes: true });
        for (const entry of entries) {
            const rel = `${dirRel}/${entry.name}`;
            if (entry.isDirectory()) {
                walk(rel);
            } else if (entry.isFile() && entry.name.endsWith('.test.js')) {
                files.push(rel);
            }
        }
    }

    for (const dir of FROZEN_DIRS) {
        walk(dir);
    }

    return files.sort();
}

function hashFile(relPath) {
    const absPath = path.join(ROOT_DIR, relPath);
    const content = fs.readFileSync(absPath);
    return crypto.createHash('sha256').update(content).digest('hex');
}

function buildManifest() {
    const files = {};
    for (const relPath of collectFrozenTestFiles()) {
        files[relPath] = hashFile(relPath);
    }
    return {
        version: 1,
        frozenDirs: FROZEN_DIRS,
        files
    };
}

function main() {
    const shouldUpdate = process.argv.includes('--update');

    if (shouldUpdate) {
        const manifest = buildManifest();
        const count = Object.keys(manifest.files).length;
        fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
        console.log(`[OK] Updated tests/freeze-manifest.json (${count} frozen test files).`);
        process.exit(0);
    }

    console.log('--- Permanent Test Suite Freeze Check ---');

    if (!fs.existsSync(MANIFEST_PATH)) {
        console.error('[ERROR] Missing tests/freeze-manifest.json.');
        console.error('Run "pnpm run test:update-freeze" after maintainer approval to initialize the freeze manifest.');
        process.exit(1);
    }

    let manifest;
    try {
        manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    } catch (err) {
        console.error('[ERROR] Failed to parse tests/freeze-manifest.json:', err.message);
        process.exit(1);
    }

    const expectedFiles = manifest?.files || {};
    const actualList = collectFrozenTestFiles();
    const actualSet = new Set(actualList);

    const added = [];
    const removed = [];
    const modified = [];

    for (const relPath of actualList) {
        if (!Object.hasOwn(expectedFiles, relPath)) {
            added.push(relPath);
        } else if (hashFile(relPath) !== expectedFiles[relPath]) {
            modified.push(relPath);
        }
    }

    for (const relPath of Object.keys(expectedFiles)) {
        if (!actualSet.has(relPath)) {
            removed.push(relPath);
        }
    }

    if (added.length === 0 && removed.length === 0 && modified.length === 0) {
        console.log(`[OK] Permanent test suite freeze verified (${actualList.length} frozen files intact).`);
        process.exit(0);
    }

    console.error('[ERROR] Permanent test suite freeze violation detected:');
    if (added.length > 0) {
        console.error(`  Added (${added.length}):`);
        for (const f of added) console.error(`    + ${f}`);
    }
    if (modified.length > 0) {
        console.error(`  Modified (${modified.length}):`);
        for (const f of modified) console.error(`    ~ ${f}`);
    }
    if (removed.length > 0) {
        console.error(`  Removed (${removed.length}):`);
        for (const f of removed) console.error(`    - ${f}`);
    }
    console.error('');
    console.error('Place ad-hoc or bug-reproduction tests in tests/temp/ (gitignored).');
    console.error('If updating permanent test suites was explicitly approved, run: pnpm run test:update-freeze');
    process.exit(1);
}

main();
