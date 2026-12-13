const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const { optimizeImages } = require('./build/imageOptimizer.js');
const { safeJsonParse } = require('../server/utils/jsonUtils.js');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(PROJECT_ROOT, 'assets');
const DEV_CACHE_DIR = path.join(PROJECT_ROOT, '.cache', 'assets-dev');
const MANIFEST_PATH = path.join(PROJECT_ROOT, 'asset-manifest.json');
const VERSIONS_MODULE_PATH = path.join(PROJECT_ROOT, 'js', 'data', 'assetVersionsData.js');
const DEFAULT_BUCKET = process.env.ASSETS_GCS_BUCKET || 'clashcalc-assets';
const ASSET_CACHE_CONTROL = 'public, max-age=15552000, immutable';

const CONTENT_TYPES = {
    '.avif': 'image/avif',
    '.webp': 'image/webp',
    '.png': 'image/png',
    '.ico': 'image/x-icon'
};

const AI_KEYWORDS = [
    Buffer.from('synthid'), Buffer.from('synth_id'), Buffer.from('synth-id'),
    Buffer.from('c2pa'), Buffer.from('contentcredentials'), Buffer.from('jumbf'), Buffer.from('jumb'),
    Buffer.from('dall-e'), Buffer.from('dalle'), Buffer.from('midjourney'), Buffer.from('stable diffusion'),
    Buffer.from('stablediffusion'), Buffer.from('imagen'), Buffer.from('adobe firefly'), Buffer.from('firefly'),
    Buffer.from('generative ai'), Buffer.from('ai_generated'), Buffer.from('comfyui'), Buffer.from('automatic1111'),
    Buffer.from('novelai')
];

// Matches the exact precache include/exclude rules previously declared in workbox-config.js
const PRECACHE_SUBFOLDER_RE = /^assets\/(?:equipment|heroes|th|resources|magicItems|avatars|spells|heroJourney)\/.*\.(?:png|webp|avif)$/;
const PRECACHE_ROOT_RE = /^assets\/[^/]+\.(?:png|ico|webp|avif)$/;
const PRECACHE_EXCLUDE_PREFIXES = [
    'assets/buildings/',
    'assets/skins/',
    'assets/guardians/',
    'assets/supercharge/'
];

/**
 * Computes an 8-character SHA-256 hex digest over one or more buffers/strings.
 *
 * @param {...(string|Buffer)} parts
 * @returns {string}
 */
function shortSha256(...parts) {
    const hash = crypto.createHash('sha256');
    for (const part of parts) {
        if (part !== undefined && part !== null) {
            hash.update(part);
        }
    }
    return hash.digest('hex').slice(0, 8);
}

/**
 * Recursively collects files under a directory as POSIX paths relative to rootDir.
 *
 * @param {string} dir
 * @param {string} [rootDir=dir]
 * @returns {string[]}
 */
function walkRelativeFiles(dir, rootDir = dir) {
    if (!fs.existsSync(dir)) return [];
    const results = [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        if (entry.name === '.DS_Store') continue;
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            results.push(...walkRelativeFiles(fullPath, rootDir));
        } else if (entry.isFile()) {
            results.push(path.relative(rootDir, fullPath).replace(/\\/g, '/'));
        }
    }
    return results.sort();
}

/**
 * Validates that an image buffer is non-empty and free of SynthID, C2PA, JUMBF, or AI metadata.
 *
 * @param {string} relPath
 * @param {Buffer} raw
 * @returns {string[]} List of violations.
 */
function inspectImageMetadata(relPath, raw) {
    const violations = [];
    if (!raw || raw.length === 0) {
        violations.push(`${relPath}: File is empty (0 bytes)`);
        return violations;
    }

    // 1. Binary PNG Chunk Parser
    if (raw.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
        let offset = 8;
        while (offset < raw.length - 12) {
            const chunkLength = raw.readUInt32BE(offset);
            const chunkType = raw.subarray(offset + 4, offset + 8).toString('ascii');
            const chunkData = raw.subarray(offset + 8, offset + 8 + chunkLength);

            if (['c2pa', 'caIP', 'JUMB', 'jumb', 'C2PA'].includes(chunkType)) {
                violations.push(`${relPath}: Prohibited C2PA/JUMBF chunk detected [${chunkType}] (${chunkLength} bytes)`);
            }

            if (['tEXt', 'zTXt', 'iTXt'].includes(chunkType)) {
                const lowerData = Buffer.from(chunkData.toString('latin1').toLowerCase());
                for (const kw of AI_KEYWORDS) {
                    if (lowerData.includes(kw)) {
                        violations.push(`${relPath}: Generative AI / SynthID keyword [${kw.toString()}] detected in ${chunkType} chunk`);
                    }
                }
            }

            offset += 12 + chunkLength;
        }
    }

    // 2. Embedded XMP Packet Inspection
    const xmpStart = raw.indexOf(Buffer.from('<x:xmpmeta'));
    if (xmpStart !== -1) {
        const xmpEnd = raw.indexOf(Buffer.from('</x:xmpmeta>'), xmpStart);
        if (xmpEnd !== -1) {
            const xmpBlock = raw.subarray(xmpStart, xmpEnd + 12).toString('latin1').toLowerCase();
            for (const kw of AI_KEYWORDS) {
                if (xmpBlock.includes(kw.toString())) {
                    violations.push(`${relPath}: Prohibited AI / SynthID tag [${kw.toString()}] found in embedded XMP metadata`);
                }
            }
        }
    }

    // 3. JUMBF Binary Signature Inspection
    if (raw.includes(Buffer.from('jumb\x00\x00\x00')) || raw.includes(Buffer.from('c2pa\x00\x00\x00'))) {
        violations.push(`${relPath}: Binary JUMBF/C2PA signature detected`);
    }

    return violations;
}

/**
 * Determines whether a generated output asset should be included in the Workbox precache manifest.
 *
 * @param {string} outRelFromRepo - Path like "assets/equipment/barbarian_king/BK_rage_vial-100.avif".
 * @returns {boolean}
 */
function shouldPrecacheAsset(outRelFromRepo) {
    if (PRECACHE_EXCLUDE_PREFIXES.some(prefix => outRelFromRepo.startsWith(prefix))) {
        return false;
    }
    const fileName = path.basename(outRelFromRepo);
    if (/^[^/]+_og\.[^/]+$/.test(fileName) || /^screenshot_[^/]+\.[^/]+$/.test(fileName)) {
        return false;
    }
    return PRECACHE_ROOT_RE.test(outRelFromRepo) || PRECACHE_SUBFOLDER_RE.test(outRelFromRepo);
}

/**
 * Returns a new object with keys sorted lexicographically.
 *
 * @template T
 * @param {Record<string, T>} obj
 * @returns {Record<string, T>}
 */
function sortObjectKeys(obj) {
    const sorted = {};
    for (const key of Object.keys(obj).sort()) {
        sorted[key] = obj[key];
    }
    return sorted;
}

/**
 * Executes a gcloud CLI command in single-process multithreaded mode.
 *
 * @param {string[]} args
 */
function runGcloud(args) {
    execFileSync('gcloud', args, {
        stdio: 'inherit',
        env: {
            ...process.env,
            CLOUDSDK_STORAGE_PROCESS_COUNT: '1',
            CLOUDSDK_STORAGE_THREAD_COUNT: '16'
        }
    });
}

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
 * Computes the canonical asset version key used by imageManager.js (e.g. "/assets/shiny_ore").
 *
 * @param {string} relFromAssets - Relative source PNG path (e.g. "equipment/barbarian_king/BK_rage_vial.png").
 * @returns {string}
 */
function getVersionKey(relFromAssets) {
    const dotIdx = relFromAssets.lastIndexOf('.');
    const noExt = dotIdx === -1 ? relFromAssets : relFromAssets.slice(0, dotIdx);
    return `/assets/${noExt}`;
}

/**
 * Checks whether a relative asset path is a companion static emote master.
 *
 * @param {string} relFromAssets
 * @returns {boolean}
 */
function isStaticEmoteMaster(relFromAssets) {
    return relFromAssets.startsWith('avatars/emotes/static/');
}

/**
 * Loads existing asset-manifest.json or returns an initialized manifest structure.
 *
 * @param {string} bucket
 * @returns {{ bucket: string, originals: string[], outputs: Record<string, string[]>, precache: Array<{ url: string, revision: string }>, sizes: Record<string, number>, sourceHashes: Record<string, string>, versions: Record<string, string> }}
 */
function loadManifest(bucket) {
    const fallback = {
        bucket,
        originals: [],
        outputs: {},
        precache: [],
        sizes: {},
        sourceHashes: {},
        versions: {}
    };
    if (!fs.existsSync(MANIFEST_PATH)) {
        return fallback;
    }
    const parsed = safeJsonParse(fs.readFileSync(MANIFEST_PATH, 'utf8'), null);
    if (!parsed || typeof parsed !== 'object') {
        return fallback;
    }
    return {
        bucket: parsed.bucket || bucket,
        originals: Array.isArray(parsed.originals) ? parsed.originals : [],
        outputs: parsed.outputs && typeof parsed.outputs === 'object' ? parsed.outputs : {},
        precache: Array.isArray(parsed.precache) ? parsed.precache : [],
        sizes: parsed.sizes && typeof parsed.sizes === 'object' ? parsed.sizes : {},
        sourceHashes: parsed.sourceHashes && typeof parsed.sourceHashes === 'object' ? parsed.sourceHashes : {},
        versions: parsed.versions && typeof parsed.versions === 'object' ? parsed.versions : {}
    };
}

/**
 * Writes sorted asset-manifest.json and js/data/assetVersionsData.js with POSIX clean EOF.
 *
 * @param {ReturnType<typeof loadManifest>} manifest
 */
function persistManifestAndVersions(manifest) {
    const versionEntries = [];
    for (const [verKey, hash] of Object.entries(sortObjectKeys(manifest.versions))) {
        versionEntries.push(`    '${verKey}': '${hash}'`);
    }
    const versionsContent = [
        '// Auto-generated by scripts/assets-sync.js. Do not edit manually.',
        '/** @type {Record<string, string>} */',
        'export const ASSET_VERSIONS = {',
        versionEntries.join(',\n'),
        '};',
        ''
    ].join('\n');
    fs.writeFileSync(VERSIONS_MODULE_PATH, versionsContent, 'utf8');

    const precacheItems = [];
    for (const originalRel of manifest.originals) {
        const relFromAssets = originalRel.replace(/^assets\//, '');
        const verKey = getVersionKey(relFromAssets);
        const revision = manifest.versions[verKey] || manifest.sourceHashes[relFromAssets];
        const outputList = manifest.outputs[originalRel] || [];
        for (const outRel of outputList) {
            if (shouldPrecacheAsset(outRel)) {
                precacheItems.push({ url: outRel, revision });
            }
        }
    }
    precacheItems.sort((a, b) => a.url.localeCompare(b.url));

    const orderedManifest = {
        bucket: manifest.bucket,
        originals: [...new Set(manifest.originals)].sort(),
        outputs: sortObjectKeys(
            Object.fromEntries(
                Object.entries(manifest.outputs).map(([k, list]) => [k, [...list].sort()])
            )
        ),
        precache: precacheItems,
        sizes: sortObjectKeys(manifest.sizes),
        sourceHashes: sortObjectKeys(manifest.sourceHashes),
        versions: sortObjectKeys(manifest.versions)
    };

    fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(orderedManifest, null, 2)}\n`, 'utf8');
}

/**
 * Pulls optimized assets from GCS into .cache/assets-dev/ and seeds .v sidecars from asset-manifest.json.
 *
 * @param {ReturnType<typeof loadManifest>} manifest
 */
function pullAssets(manifest) {
    fs.mkdirSync(DEV_CACHE_DIR, { recursive: true });
    console.log(`[INFO] Pulling optimized assets from gs://${manifest.bucket}/assets to ${DEV_CACHE_DIR}...`);
    runGcloud([
        'storage', 'rsync', '--recursive',
        `gs://${manifest.bucket}/assets`,
        DEV_CACHE_DIR
    ]);

    let sidecarCount = 0;
    for (const [originalKey, outputList] of Object.entries(manifest.outputs)) {
        const relFromAssets = originalKey.replace(/^assets\//, '');
        const verHash = manifest.versions[getVersionKey(relFromAssets)] || manifest.sourceHashes[relFromAssets];
        if (!verHash || !Array.isArray(outputList)) continue;
        for (const outRel of outputList) {
            const cachedFile = path.join(DEV_CACHE_DIR, outRel.replace(/^assets\//, ''));
            if (fs.existsSync(cachedFile)) {
                fs.writeFileSync(`${cachedFile}.v`, verHash, 'utf8');
                sidecarCount++;
            }
        }
    }

    console.log(`[OK] Pulled assets into .cache/assets-dev/ and wrote ${sidecarCount} version sidecar(s).`);
}

/**
 * Removes one or more assets explicitly from GCS, dev cache, and manifests.
 *
 * @param {string[]} targetArgs
 * @param {ReturnType<typeof loadManifest>} manifest
 * @param {boolean} dryRun
 */
function removeAssets(targetArgs, manifest, dryRun) {
    const gcsUrlsToDelete = [];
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

        gcsUrlsToDelete.push(`gs://${manifest.bucket}/originals/${cleanRel}`);
        for (const outRel of outputs) {
            gcsUrlsToDelete.push(`gs://${manifest.bucket}/${outRel}`);
        }
        if (staticCounterpart && Object.hasOwn(manifest.sourceHashes, staticCounterpart)) {
            gcsUrlsToDelete.push(`gs://${manifest.bucket}/originals/${staticCounterpart}`);
        }

        matchedEntries.push({ cleanRel, originalKey, outputs, staticCounterpart });
    }

    if (matchedEntries.length === 0) {
        console.log('[OK] No matching manifest entries to remove.');
        return;
    }

    if (dryRun) {
        for (const gcsUrl of gcsUrlsToDelete) {
            console.log(`[DRY-RUN] Would delete ${gcsUrl}`);
        }
        return;
    }

    if (gcsUrlsToDelete.length > 0) {
        runGcloud(['storage', 'rm', '--continue-on-error', ...gcsUrlsToDelete]);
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

/**
 * Matches generated files in staging/assets belonging to a canonical source PNG.
 *
 * @param {string} relFromAssets
 * @param {string[]} stagedOutputFiles - Relative paths from staging/assets.
 * @returns {string[]} Matching paths relative to repo root ("assets/...").
 */
function resolveOutputsForSource(relFromAssets, stagedOutputFiles) {
    const baseNoExt = relFromAssets.slice(0, relFromAssets.lastIndexOf('.'));
    const fileName = path.basename(relFromAssets);
    const isSubfolder = relFromAssets.includes('/');
    const isEmote = relFromAssets.startsWith('avatars/emotes/') && !isStaticEmoteMaster(relFromAssets);

    const matches = stagedOutputFiles.filter(outRel => {
        if (isEmote) {
            return outRel === `${baseNoExt}-100.webp` ||
                outRel === `${baseNoExt}-100-static.webp` ||
                outRel === `${baseNoExt}-200.webp` ||
                outRel === `${baseNoExt}-200-static.webp`;
        }
        if (isSubfolder) {
            return outRel === `${baseNoExt}-100.webp` ||
                outRel === `${baseNoExt}-100.avif` ||
                outRel === `${baseNoExt}-200.webp` ||
                outRel === `${baseNoExt}-200.avif`;
        }
        return outRel === fileName ||
            outRel === `${baseNoExt}.webp` ||
            outRel === `${baseNoExt}.avif`;
    });

    return matches.map(m => `assets/${m}`).sort();
}

async function main() {
    const args = process.argv.slice(2);
    const dryRun = args.includes('--dry-run');
    const force = args.includes('--force');
    const verbose = args.includes('--verbose') || process.env.VERBOSE === 'true';

    const removeIdx = args.indexOf('--remove');
    const manifest = loadManifest(DEFAULT_BUCKET);

    if (args.includes('--pull')) {
        pullAssets(manifest);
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
        removeAssets(targets, manifest, dryRun);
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
            console.log(`[DRY-RUN] Would upload original: gs://${manifest.bucket}/originals/${rel}`);
        }
        for (const rel of changedCanonicalSources) {
            console.log(`[DRY-RUN] Would optimize and upload variants for: assets/${rel}`);
        }
        return;
    }

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'clashcalc-assets-sync-'));
    const stagingDir = path.join(tempRoot, 'stage');
    const stagingAssetsDir = path.join(stagingDir, 'assets');
    const uploadOriginalsDir = path.join(tempRoot, 'originals-upload', 'originals');
    const uploadByExtDir = path.join(tempRoot, 'by-ext');

    try {
        // Stage changed raw PNGs for gs://<bucket>/originals/
        for (const rel of changedRawPngs) {
            copyFileEnsuringDir(path.join(ASSETS_DIR, rel), path.join(uploadOriginalsDir, rel));
        }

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

        // Organize optimized outputs by extension for batch GCS uploads and warm local dev cache
        for (const outRel of stagedOutputFiles) {
            const ext = path.extname(outRel).toLowerCase().slice(1);
            if (!CONTENT_TYPES[`.${ext}`]) continue;
            const srcOut = path.join(stagingAssetsDir, outRel);
            copyFileEnsuringDir(srcOut, path.join(uploadByExtDir, ext, 'assets', outRel));
            copyFileEnsuringDir(srcOut, path.join(DEV_CACHE_DIR, outRel));
        }

        // Upload originals using rsync so existing objects are skipped cleanly
        if (changedRawPngs.length > 0) {
            console.log(`[INFO] Syncing ${changedRawPngs.length} original PNG(s) to gs://${manifest.bucket}/originals/...`);
            runGcloud([
                'storage', 'rsync', '--recursive',
                `--content-type=${CONTENT_TYPES['.png']}`,
                uploadOriginalsDir,
                `gs://${manifest.bucket}/originals`
            ]);
        }

        // Upload optimized outputs grouped by Content-Type
        for (const ext of ['avif', 'webp', 'png']) {
            const extAssetsDir = path.join(uploadByExtDir, ext, 'assets');
            if (!fs.existsSync(extAssetsDir)) continue;
            const extCount = walkRelativeFiles(extAssetsDir).length;
            if (extCount === 0) continue;

            console.log(`[INFO] Uploading ${extCount} optimized .${ext} asset(s) to gs://${manifest.bucket}/assets/...`);
            runGcloud([
                'storage', 'cp', '--recursive',
                `--content-type=${CONTENT_TYPES[`.${ext}`]}`,
                `--cache-control=${ASSET_CACHE_CONTROL}`,
                extAssetsDir,
                `gs://${manifest.bucket}/`
            ]);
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
