const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { safeJsonParse } = require('../../server/utils/jsonUtils.js');

const PROJECT_ROOT = path.resolve(__dirname, '../..');
const MANIFEST_PATH = path.join(PROJECT_ROOT, 'asset-manifest.json');
const VERSIONS_MODULE_PATH = path.join(PROJECT_ROOT, 'js', 'data', 'assetVersionsData.js');

/** @type {Record<string, string>} */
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
    /** @type {Record<string, T>} */
    const sorted = {};
    for (const key of Object.keys(obj).sort()) {
        sorted[key] = obj[key];
    }
    return sorted;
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
 * @param {string} [explicitBucket='']
 * @returns {{ bucket: string, originals: string[], outputs: Record<string, string[]>, precache: Array<{ url: string, revision: string }>, sizes: Record<string, number>, sourceHashes: Record<string, string>, versions: Record<string, string> }}
 */
function loadManifest(bucket, explicitBucket = '') {
    const fallback = {
        bucket: explicitBucket || bucket,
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
        bucket: explicitBucket || parsed.bucket || bucket,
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
                Object.entries(manifest.outputs).map(([k, list]) => [k, list.toSorted()])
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

module.exports = {
    CONTENT_TYPES,
    shortSha256,
    walkRelativeFiles,
    inspectImageMetadata,
    getVersionKey,
    isStaticEmoteMaster,
    loadManifest,
    persistManifestAndVersions,
    resolveOutputsForSource
};
