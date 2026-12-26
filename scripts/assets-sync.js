const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { optimizeImages } = require('./build/imageOptimizer.js');
const {
    CONTENT_TYPES,
    shortSha256,
    walkRelativeFiles,
    inspectImageMetadata,
    getVersionKey,
    isStaticEmoteMaster,
    loadManifest,
    persistManifestAndVersions,
    resolveOutputsForSource
} = require('./build/assetManifest.js');
const {
    resolveR2Config,
    requireR2Credentials,
    getR2Object,
    putR2Object,
    deleteR2Object,
    runWithConcurrency
} = require('./build/r2Client.js');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(PROJECT_ROOT, 'assets');
const DEV_CACHE_DIR = path.join(PROJECT_ROOT, '.cache', 'assets-dev');
const EXPLICIT_R2_BUCKET = String(process.env.R2_BUCKET || process.env.ASSETS_R2_BUCKET || '').trim();
const DEFAULT_BUCKET = EXPLICIT_R2_BUCKET || 'clashcalc-assets';
const ASSET_CACHE_CONTROL = 'public, max-age=15552000, immutable';
const R2_CONCURRENCY = 16;

/**
 * Copies a file ensuring its parent directory exists.
 *
 * @param {string} src
 * @param {string} dest
 */
function copyFileEnsuringDir(src, dest) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
}

/**
 * Writes a buffer to disk creating parent directories if missing.
 *
 * @param {string} filePath
 * @param {Buffer} buf
 */
function writeBufferEnsuringDir(filePath, buf) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, buf);
}

/**
 * Verifies optimized assets against .cache/assets-dev/*.v sidecars, fetches missing or
 * mismatched objects from Cloudflare R2, and optionally populates a clean staging directory
 * (without .v sidecars) for Workers Static Assets deployment.
 *
 * @param {ReturnType<typeof loadManifest>} manifest
 * @param {{ destDir?: string|null, dryRun?: boolean }} [options]
 * @returns {Promise<void>}
 */
async function pullAssets(manifest, options = {}) {
    const destDir = options.destDir ? path.resolve(PROJECT_ROOT, options.destDir) : null;
    const dryRun = Boolean(options.dryRun);
    const hitsToCopy = [];
    const toFetch = [];
    const seenKeys = new Set();

    for (const [originalKey, outputList] of Object.entries(manifest.outputs)) {
        const relFromAssets = originalKey.replace(/^assets\//, '');
        const verHash = manifest.versions[getVersionKey(relFromAssets)] || manifest.sourceHashes[relFromAssets] || '';
        if (!Array.isArray(outputList)) continue;

        for (const outRel of outputList) {
            if (seenKeys.has(outRel)) continue;
            seenKeys.add(outRel);

            const relOut = outRel.replace(/^assets\//, '');
            const cachedFile = path.join(DEV_CACHE_DIR, relOut);
            const sidecarFile = `${cachedFile}.v`;
            const hasCached = fs.existsSync(cachedFile) && fs.existsSync(sidecarFile)
                && verHash && fs.readFileSync(sidecarFile, 'utf8').trim() === verHash;

            if (hasCached) {
                if (destDir) {
                    hitsToCopy.push({ src: cachedFile, dest: path.join(destDir, relOut) });
                }
            } else {
                toFetch.push({ key: outRel, cachedFile, sidecarFile, verHash, relOut });
            }
        }
    }

    if (dryRun) {
        for (const item of toFetch) {
            console.log(`[DRY-RUN] Would fetch r2://${manifest.bucket}/${item.key}`);
        }
        const destLabel = destDir ? path.relative(PROJECT_ROOT, destDir) : '';
        console.log(`[DRY-RUN] Verified ${seenKeys.size} asset(s) (${toFetch.length} would fetch from r2://${manifest.bucket}/assets/${destDir ? `; would stage ${seenKeys.size} (${hitsToCopy.length} cached) to ${destLabel}` : ''}).`);
        return;
    }

    fs.mkdirSync(DEV_CACHE_DIR, { recursive: true });
    if (destDir) {
        fs.mkdirSync(destDir, { recursive: true });
    }

    for (const { src, dest } of hitsToCopy) {
        copyFileEnsuringDir(src, dest);
    }

    if (toFetch.length === 0) {
        console.log(`[OK] Verified ${seenKeys.size} asset(s) in .cache/assets-dev/ (0 R2 fetches${destDir ? `, staged ${hitsToCopy.length} to ${path.relative(PROJECT_ROOT, destDir)}` : ''}).`);
        return;
    }

    const r2Config = resolveR2Config(manifest.bucket);
    requireR2Credentials(r2Config, `fetch ${toFetch.length} missing/stale asset(s) from R2`);

    console.log(`[INFO] Fetching ${toFetch.length} optimized asset(s) from r2://${manifest.bucket}/assets/ (${hitsToCopy.length} cached)...`);
    await runWithConcurrency(toFetch, R2_CONCURRENCY, async ({ key, cachedFile, sidecarFile, verHash, relOut }) => {
        const bytes = await getR2Object(r2Config, key);
        writeBufferEnsuringDir(cachedFile, bytes);
        if (verHash) {
            fs.writeFileSync(sidecarFile, verHash, 'utf8');
        }
        if (destDir) {
            writeBufferEnsuringDir(path.join(destDir, relOut), bytes);
        }
    });

    console.log(`[OK] Pulled ${toFetch.length} asset(s) from R2 (${hitsToCopy.length} reused from .cache/assets-dev/${destDir ? `, staged ${seenKeys.size} to ${path.relative(PROJECT_ROOT, destDir)}` : ''}).`);
}

/**
 * Removes one or more assets explicitly from Cloudflare R2, dev cache, and manifests.
 *
 * @param {string[]} targetArgs
 * @param {ReturnType<typeof loadManifest>} manifest
 * @param {boolean} dryRun
 * @returns {Promise<void>}
 */
async function removeAssets(targetArgs, manifest, dryRun) {
    const r2KeysToDelete = [];
    const matchedEntries = [];

    for (const targetArg of targetArgs) {
        const cleanRel = targetArg.replace(/^\/+/, '').replace(/^assets\//, '');
        const originalKey = `assets/${cleanRel}`;
        const hasOutputs = Object.hasOwn(manifest.outputs, originalKey);
        const hasSourceHash = Object.hasOwn(manifest.sourceHashes, cleanRel);

        if (!hasOutputs && !hasSourceHash) {
            console.warn(`[WARN] Asset not found in asset-manifest.json, skipping: ${originalKey}`);
            continue;
        }

        const outputs = hasOutputs ? manifest.outputs[originalKey] : [];
        const staticCounterpart = cleanRel.startsWith('avatars/emotes/') && !isStaticEmoteMaster(cleanRel)
            ? `avatars/emotes/static/${path.basename(cleanRel)}`
            : null;

        console.log(`[INFO] Removing asset: ${originalKey} (${outputs.length} optimized variants)`);

        r2KeysToDelete.push(`originals/${cleanRel}`);
        for (const outRel of outputs) {
            r2KeysToDelete.push(outRel);
        }
        if (staticCounterpart && Object.hasOwn(manifest.sourceHashes, staticCounterpart)) {
            r2KeysToDelete.push(`originals/${staticCounterpart}`);
        }

        matchedEntries.push({ cleanRel, originalKey, outputs, staticCounterpart });
    }

    if (matchedEntries.length === 0) {
        console.log('[OK] No matching manifest entries to remove.');
        return;
    }

    if (dryRun) {
        for (const r2Key of r2KeysToDelete) {
            console.log(`[DRY-RUN] Would delete r2://${manifest.bucket}/${r2Key}`);
        }
        return;
    }

    if (r2KeysToDelete.length > 0) {
        const r2Config = resolveR2Config(manifest.bucket);
        requireR2Credentials(r2Config, `delete ${r2KeysToDelete.length} asset(s) from R2`);
        await runWithConcurrency(r2KeysToDelete, R2_CONCURRENCY, key => deleteR2Object(r2Config, key));
    }

    for (const { cleanRel, originalKey, outputs, staticCounterpart } of matchedEntries) {
        for (const outRel of outputs) {
            const cachedFile = path.join(DEV_CACHE_DIR, outRel.replace(/^assets\//, ''));
            if (fs.existsSync(cachedFile)) fs.rmSync(cachedFile, { force: true });
            if (fs.existsSync(`${cachedFile}.v`)) fs.rmSync(`${cachedFile}.v`, { force: true });
        }

        delete manifest.outputs[originalKey];
        delete manifest.sizes[originalKey];
        delete manifest.sourceHashes[cleanRel];
        delete manifest.versions[getVersionKey(cleanRel)];
        if (staticCounterpart) {
            delete manifest.sourceHashes[staticCounterpart];
        }
    }

    const removedSet = new Set(matchedEntries.map(entry => entry.originalKey));
    manifest.originals = manifest.originals.filter(item => !removedSet.has(item));
    persistManifestAndVersions(manifest);
    console.log(`[OK] Removed ${matchedEntries.length} asset(s) and updated asset-manifest.json.`);
}

async function main() {
    const args = process.argv.slice(2);
    const dryRun = args.includes('--dry-run');
    const force = args.includes('--force');
    const verbose = args.includes('--verbose') || process.env.VERBOSE === 'true';

    const removeIdx = args.indexOf('--remove');
    const destIdx = args.indexOf('--dest');
    const destDir = destIdx !== -1 && args[destIdx + 1] && !args[destIdx + 1].startsWith('--')
        ? args[destIdx + 1]
        : null;
    const manifest = loadManifest(DEFAULT_BUCKET, EXPLICIT_R2_BUCKET);

    if (args.includes('--pull')) {
        await pullAssets(manifest, { destDir, dryRun });
        return;
    }

    if (removeIdx !== -1) {
        const targets = [];
        for (let i = removeIdx + 1; i < args.length; i++) {
            if (args[i] === '--') continue;
            if (args[i].startsWith('--')) break;
            targets.push(args[i]);
        }
        if (targets.length === 0) {
            console.error('[ERROR] --remove requires at least one relative asset path.');
            process.exit(1);
        }
        await removeAssets(targets, manifest, dryRun);
        return;
    }

    const localFiles = walkRelativeFiles(ASSETS_DIR).filter(rel => rel.toLowerCase().endsWith('.png'));
    if (localFiles.length === 0) {
        console.log('[OK] No local PNG files found in assets/; manifest left unchanged.');
        return;
    }

    const fileBuffers = new Map();
    const rawHashes = new Map();
    const metadataViolations = [];

    for (const rel of localFiles) {
        const fullPath = path.join(ASSETS_DIR, rel);
        const buf = fs.readFileSync(fullPath);
        fileBuffers.set(rel, buf);
        rawHashes.set(rel, shortSha256(buf));
    }

    const changedRawPngs = [];
    const changedCanonicalSources = new Set();
    const missingEmoteAnimated = [];

    for (const rel of localFiles) {
        const currentHash = rawHashes.get(rel);
        const prevHash = manifest.sourceHashes[rel];
        const isChanged = force || currentHash !== prevHash;

        if (isChanged) {
            metadataViolations.push(...inspectImageMetadata(`assets/${rel}`, fileBuffers.get(rel)));
            changedRawPngs.push(rel);

            if (isStaticEmoteMaster(rel)) {
                const emoteCounterpart = `avatars/emotes/${path.basename(rel)}`;
                if (fileBuffers.has(emoteCounterpart)) {
                    changedCanonicalSources.add(emoteCounterpart);
                } else {
                    missingEmoteAnimated.push(`assets/${rel} requires companion ${emoteCounterpart}`);
                }
            } else {
                changedCanonicalSources.add(rel);
            }
        } else if (!isStaticEmoteMaster(rel) && !manifest.outputs[`assets/${rel}`]) {
            changedCanonicalSources.add(rel);
        }
    }

    if (missingEmoteAnimated.length > 0) {
        console.error(`[ERROR] Static emote master cannot be synced without its animated counterpart PNG:\n${missingEmoteAnimated.join('\n')}`);
        process.exit(1);
    }

    const missingEmoteStatic = [];
    for (const rel of changedCanonicalSources) {
        if (!rel.startsWith('avatars/emotes/') || isStaticEmoteMaster(rel)) continue;
        const staticRel = `avatars/emotes/static/${path.basename(rel)}`;
        if (Object.hasOwn(manifest.sourceHashes, staticRel) && !fileBuffers.has(staticRel)) {
            missingEmoteStatic.push(`assets/${rel} requires companion ${staticRel}`);
        }
    }
    if (missingEmoteStatic.length > 0) {
        console.error(`[ERROR] Animated emote cannot be synced without its existing static master PNG:\n${missingEmoteStatic.join('\n')}`);
        process.exit(1);
    }

    if (metadataViolations.length > 0) {
        console.error(`[ERROR] Prohibited AI/SynthID/C2PA metadata or empty image detected:\n${metadataViolations.join('\n')}`);
        process.exit(1);
    }

    if (changedRawPngs.length === 0 && changedCanonicalSources.size === 0) {
        console.log('[OK] All local assets match asset-manifest.json; nothing to encode or upload.');
        return;
    }

    console.log(`[INFO] Found ${changedRawPngs.length} changed original PNG(s) and ${changedCanonicalSources.size} canonical asset(s) to optimize.`);

    if (dryRun) {
        for (const rel of changedRawPngs) {
            console.log(`[DRY-RUN] Would upload original: r2://${manifest.bucket}/originals/${rel}`);
        }
        for (const rel of changedCanonicalSources) {
            console.log(`[DRY-RUN] Would optimize and upload variants for: assets/${rel}`);
        }
        return;
    }

    const r2Config = resolveR2Config(manifest.bucket);
    requireR2Credentials(r2Config, 'sync changed assets to Cloudflare R2');

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'clashcalc-assets-sync-'));
    const stagingDir = path.join(tempRoot, 'stage');
    const stagingAssetsDir = path.join(stagingDir, 'assets');

    try {
        // Stage canonical assets needing optimization (plus any companion static masters for APNG emotes)
        for (const rel of changedCanonicalSources) {
            copyFileEnsuringDir(path.join(ASSETS_DIR, rel), path.join(stagingAssetsDir, rel));
            if (rel.startsWith('avatars/emotes/')) {
                const staticRel = `avatars/emotes/static/${path.basename(rel)}`;
                const staticPath = path.join(ASSETS_DIR, staticRel);
                if (fs.existsSync(staticPath)) {
                    copyFileEnsuringDir(staticPath, path.join(stagingAssetsDir, staticRel));
                }
            }
        }

        if (changedCanonicalSources.size > 0) {
            await optimizeImages(stagingDir, verbose, { noCache: true });
        }

        const stagedOutputFiles = walkRelativeFiles(stagingAssetsDir);

        // Warm local dev cache and queue R2 PutObject uploads
        const optimizedUploads = [];
        for (const outRel of stagedOutputFiles) {
            const contentType = CONTENT_TYPES[path.extname(outRel).toLowerCase()];
            if (!contentType) continue;
            const srcOut = path.join(stagingAssetsDir, outRel);
            copyFileEnsuringDir(srcOut, path.join(DEV_CACHE_DIR, outRel));
            optimizedUploads.push({
                key: `assets/${outRel}`,
                filePath: srcOut,
                contentType
            });
        }

        if (changedRawPngs.length > 0) {
            console.log(`[INFO] Uploading ${changedRawPngs.length} original PNG(s) to r2://${manifest.bucket}/originals/...`);
            await runWithConcurrency(changedRawPngs, R2_CONCURRENCY, rel => putR2Object(
                r2Config,
                `originals/${rel}`,
                fileBuffers.get(rel),
                CONTENT_TYPES['.png']
            ));
        }

        if (optimizedUploads.length > 0) {
            console.log(`[INFO] Uploading ${optimizedUploads.length} optimized asset(s) to r2://${manifest.bucket}/assets/...`);
            await runWithConcurrency(optimizedUploads, R2_CONCURRENCY, item => putR2Object(
                r2Config,
                item.key,
                fs.readFileSync(item.filePath),
                item.contentType,
                ASSET_CACHE_CONTROL
            ));
        }

        // Update manifest incrementally (additive merge)
        for (const rel of changedRawPngs) {
            manifest.sourceHashes[rel] = rawHashes.get(rel);
        }

        for (const rel of changedCanonicalSources) {
            const originalKey = `assets/${rel}`;
            const buf = fileBuffers.get(rel);
            const staticRel = rel.startsWith('avatars/emotes/') ? `avatars/emotes/static/${path.basename(rel)}` : null;
            const staticBuf = staticRel ? fileBuffers.get(staticRel) : null;
            const versionHash = staticBuf ? shortSha256(buf, '|static|', staticBuf) : rawHashes.get(rel);

            const outputsForFile = resolveOutputsForSource(rel, stagedOutputFiles);
            if (outputsForFile.length === 0) {
                throw new Error(`No optimized outputs generated for ${originalKey}`);
            }

            if (!manifest.originals.includes(originalKey)) {
                manifest.originals.push(originalKey);
            }
            manifest.sizes[originalKey] = buf.length;
            manifest.outputs[originalKey] = outputsForFile;
            manifest.versions[getVersionKey(rel)] = versionHash;

            // Record version sidecar in local dev cache for every generated output
            for (const outRel of outputsForFile) {
                const cachedFile = path.join(DEV_CACHE_DIR, outRel.replace(/^assets\//, ''));
                fs.writeFileSync(`${cachedFile}.v`, versionHash, 'utf8');
            }
        }

        persistManifestAndVersions(manifest);
        console.log(`[OK] Synced ${changedRawPngs.length} original(s) and ${stagedOutputFiles.length} optimized file(s). Updated asset-manifest.json and js/data/assetVersionsData.js.`);
    } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true });
    }
}

main().catch(err => {
    console.error('[ERROR] Asset sync failed:', err);
    process.exit(1);
});
