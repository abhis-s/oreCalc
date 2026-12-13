const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const sharp = require('sharp');
const { isApng, optimizeApng } = require('./apngOptimizer.js');
const { safeJsonParse } = require('../../server/utils/jsonUtils');

const CACHE_SCHEMA = 'image-opt-v1';
const WEBP_QUALITY = 80;
const AVIF_QUALITY = 65;
const AVIF_EFFORT = 6;
const SUBFOLDER_SIZES = [100, 200];
const APNG_SIZES = [200, 100];
const ROOT_MAX_DIMENSION = 150;

// Root metadata/OG/install screenshot PNGs consumed natively as PNG (skip unused WebP/AVIF encoding)
const PASSTHROUGH_PNGS = new Set([
    'app_og.png',
    'damage_calc_og.png',
    'hero_journey_og.png',
    'landing_og.png',
    'ore_calc_og.png',
    'screenshot_damage_calc.png',
    'screenshot_desktop.png',
    'screenshot_hero_journey.png',
    'screenshot_mobile.png',
    'screenshot_ore_calc.png'
]);

// Root PWA/brand PNGs preserved as PNG alongside WebP/AVIF variants for dynamic icon usage
const ICON_KEEP_PNGS = new Set([
    'app_icon_large.png',
    'app_icon_small.png',
    'damage_calc_icon.png',
    'favicon.png',
    'hero_journey_favicon.png',
    'hero_journey_icon.png'
]);

/**
 * Computes a deterministic SHA-256 digest for a cache key or input asset payload.
 *
 * @param {...(string|Buffer)} parts - Buffers or strings included in the digest.
 * @returns {string} Hex-encoded SHA-256 hash.
 */
function computeSha256(...parts) {
    const hash = crypto.createHash('sha256');
    for (const part of parts) {
        if (part !== undefined && part !== null) {
            hash.update(part);
        }
    }
    return hash.digest('hex');
}

/**
 * Writes an output buffer into dist, ensuring parent directories exist.
 *
 * @param {string} filePath - Absolute destination path.
 * @param {Buffer} buffer - Encoded asset bytes.
 * @returns {Promise<void>}
 */
async function writeFileEnsuringDir(filePath, buffer) {
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.writeFile(filePath, buffer);
}

/**
 * Encodes a set of sharp output variants concurrently and writes them to dist.
 *
 * @param {string} baseName - Output file prefix without extension.
 * @param {Array<{ suffix: string, promise: Promise<Buffer> }>} jobs - Encoders keyed by suffix.
 * @returns {Promise<string[]>} Generated suffixes.
 */
async function runAndWriteSharpJobs(baseName, jobs) {
    const suffixes = [];
    await Promise.all(jobs.map(async ({ suffix, promise }) => {
        const buffer = await promise;
        await writeFileEnsuringDir(`${baseName}${suffix}`, buffer);
        suffixes.push(suffix);
    }));
    return suffixes;
}

/**
 * Removes a source PNG after conversion, surfacing non-ENOENT failures as warnings.
 *
 * @param {string} filePath - Absolute source file path in dist.
 * @param {string} displayName - Relative filename for diagnostics.
 * @returns {Promise<void>}
 */
async function removeSourcePng(filePath, displayName) {
    try {
        await fs.promises.unlink(filePath);
    } catch (error) {
        if (error?.code !== 'ENOENT') {
            console.warn(`[WARN] Failed to remove source PNG ${displayName}:`, error.message);
        }
    }
}

/**
 * Attempts to restore cached encoded outputs for an asset into dist.
 *
 * @param {string|null} cacheEntryDir - Cache entry directory, or null when caching is disabled.
 * @param {string} digest - Expected input + encoder configuration digest.
 * @param {string} baseName - Destination file prefix without extension.
 * @returns {Promise<boolean>} True if all cached outputs were restored.
 */
async function tryRestoreFromCache(cacheEntryDir, digest, baseName) {
    if (!cacheEntryDir) return false;
    try {
        const metaRaw = await fs.promises.readFile(path.join(cacheEntryDir, 'meta.json'), 'utf8');
        const meta = safeJsonParse(metaRaw, null);
        if (!meta || meta.digest !== digest || !Array.isArray(meta.files) || meta.files.length === 0) {
            return false;
        }
        await Promise.all(meta.files.map(suffix =>
            fs.promises.copyFile(path.join(cacheEntryDir, suffix), `${baseName}${suffix}`)
        ));
        return true;
    } catch (error) {
        return false;
    }
}

/**
 * Persists encoded asset outputs and metadata into the local image cache.
 *
 * @param {string|null} cacheEntryDir - Cache entry directory, or null when caching is disabled.
 * @param {string} digest - Input + encoder configuration digest.
 * @param {string} baseName - Destination file prefix without extension.
 * @param {string[]} suffixes - Generated output file suffixes.
 * @param {boolean} verbose - Whether to log non-fatal cache warnings.
 * @returns {Promise<void>}
 */
async function saveOutputsToCache(cacheEntryDir, digest, baseName, suffixes, verbose) {
    if (!cacheEntryDir || !Array.isArray(suffixes) || suffixes.length === 0) return;
    try {
        await fs.promises.mkdir(cacheEntryDir, { recursive: true });
        await Promise.all(suffixes.map(suffix =>
            fs.promises.copyFile(`${baseName}${suffix}`, path.join(cacheEntryDir, suffix))
        ));
        await fs.promises.writeFile(
            path.join(cacheEntryDir, 'meta.json'),
            JSON.stringify({ digest, files: suffixes }),
            'utf8'
        );
    } catch (error) {
        if (verbose) {
            console.warn('[WARN] Image optimizer cache write skipped:', error.message);
        }
    }
}

/**
 * Resolves the local image cache root directory unless disabled via options or env.
 *
 * @param {boolean} noCache - Explicit opt-out flag from CLI or caller.
 * @returns {string|null} Cache directory path, or null when disabled.
 */
function resolveCacheRoot(noCache) {
    if (noCache || process.env.IMAGE_OPTIMIZER_CACHE === 'false') {
        return null;
    }
    const nodeModulesDir = path.join(process.cwd(), 'node_modules');
    if (!fs.existsSync(nodeModulesDir)) {
        return null;
    }
    return path.join(nodeModulesDir, '.cache', 'clashcalc-image-optimizer');
}

/**
 * Optimizes all assets in distDir: generates WebP/AVIF, 100/200 responsive thumbnails,
 * preserves required PWA/OG PNGs, and skips unused screenshot/OG transcoding.
 *
 * @param {string} distDir - The destination build directory.
 * @param {boolean} [verbose=false] - Whether to log detailed diagnostic messages.
 * @param {Object} [options={}] - Optimizer execution options.
 * @param {boolean} [options.noCache=false] - Skip reading and writing the local image cache.
 * @returns {Promise<void>}
 */
async function optimizeImages(distDir, verbose = false, options = {}) {
    sharp.cache(false);
    sharp.concurrency(1);

    const assetsDir = path.join(distDir, 'assets');
    if (!fs.existsSync(assetsDir)) return;

    const imageFiles = await fs.promises.readdir(assetsDir, { recursive: true });
    const validPngFiles = [];
    for (const file of imageFiles) {
        const relFile = file.toString().replace(/\\/g, '/');
        if (relFile.startsWith('avatars/emotes/static/') || relFile.includes('/avatars/emotes/static/') || !relFile.endsWith('.png')) {
            continue;
        }
        const fullPath = path.join(assetsDir, relFile);
        const stat = await fs.promises.stat(fullPath).catch(() => null);
        if (stat && stat.isFile()) {
            validPngFiles.push(relFile);
        }
    }

    if (validPngFiles.length === 0) return;

    const cacheRoot = resolveCacheRoot(Boolean(options.noCache));
    const encoderConfigSig = `${CACHE_SCHEMA}|w${WEBP_QUALITY}|aq${AVIF_QUALITY}|ae${AVIF_EFFORT}|s${SUBFOLDER_SIZES.join(',')}|a${APNG_SIZES.join(',')}|r${ROOT_MAX_DIMENSION}`;

    let resizedCount = 0;
    let keepPngCount = 0;
    let convertedCount = 0;
    let cacheHitCount = 0;

    const cpuParallelism = typeof os.availableParallelism === 'function'
        ? os.availableParallelism()
        : (os.cpus().length || 4);
    const concurrencyLimit = Math.max(1, Math.min(16, cpuParallelism));
    const workerCount = Math.min(concurrencyLimit, validPngFiles.length);

    let cursor = 0;
    async function worker() {
        while (cursor < validPngFiles.length) {
            const relFile = validPngFiles[cursor++];
            const fullPath = path.join(assetsDir, relFile);
            const fileName = path.basename(fullPath);
            const isSubfolder = path.dirname(fullPath) !== assetsDir;
            const baseName = fullPath.substring(0, fullPath.lastIndexOf('.'));

            if (!isSubfolder && PASSTHROUGH_PNGS.has(fileName)) {
                keepPngCount++;
                continue;
            }

            const fileBuffer = await fs.promises.readFile(fullPath).catch(() => null);
            if (!fileBuffer) continue;

            const cacheEntryDir = cacheRoot ? path.join(cacheRoot, computeSha256(relFile)) : null;

            if (isSubfolder && isApng(fileBuffer)) {
                const staticMasterPath = path.join(path.dirname(fullPath), 'static', fileName);
                const staticBuffer = await fs.promises.readFile(staticMasterPath).catch(() => null);
                const digest = computeSha256(encoderConfigSig, '|apng|', fileBuffer, staticBuffer ? '|static|' : '|fallback|', staticBuffer);

                if (await tryRestoreFromCache(cacheEntryDir, digest, baseName)) {
                    cacheHitCount++;
                } else {
                    const suffixes = await optimizeApng(fileBuffer, baseName, APNG_SIZES, verbose, staticBuffer);
                    await saveOutputsToCache(cacheEntryDir, digest, baseName, suffixes, verbose);
                    if (verbose) {
                        console.log(`Optimized APNG -> Animated WebP: ${relFile}`);
                    }
                }
                await removeSourcePng(fullPath, relFile);
                resizedCount++;
                continue;
            }

            if (isSubfolder) {
                const digest = computeSha256(encoderConfigSig, '|subfolder|', fileBuffer);
                if (await tryRestoreFromCache(cacheEntryDir, digest, baseName)) {
                    cacheHitCount++;
                } else {
                    const source = sharp(fileBuffer);
                    const suffixes = await runAndWriteSharpJobs(baseName, [
                        { suffix: '-100.webp', promise: source.clone().resize(100, 100).webp({ quality: WEBP_QUALITY }).toBuffer() },
                        { suffix: '-100.avif', promise: source.clone().resize(100, 100).avif({ quality: AVIF_QUALITY, effort: AVIF_EFFORT }).toBuffer() },
                        { suffix: '-200.webp', promise: source.clone().resize(200, 200).webp({ quality: WEBP_QUALITY }).toBuffer() },
                        { suffix: '-200.avif', promise: source.clone().resize(200, 200).avif({ quality: AVIF_QUALITY, effort: AVIF_EFFORT }).toBuffer() }
                    ]);
                    await saveOutputsToCache(cacheEntryDir, digest, baseName, suffixes, verbose);
                    if (verbose) {
                        console.log(`Converted & Resized: ${relFile}`);
                    }
                }
                await removeSourcePng(fullPath, relFile);
                resizedCount++;
                continue;
            }

            if (ICON_KEEP_PNGS.has(fileName)) {
                const digest = computeSha256(encoderConfigSig, '|icon-keep|', fileBuffer);
                if (await tryRestoreFromCache(cacheEntryDir, digest, baseName)) {
                    cacheHitCount++;
                } else {
                    const source = sharp(fileBuffer);
                    const suffixes = await runAndWriteSharpJobs(baseName, [
                        { suffix: '.webp', promise: source.clone().webp({ quality: WEBP_QUALITY }).toBuffer() },
                        { suffix: '.avif', promise: source.clone().avif({ quality: AVIF_QUALITY, effort: AVIF_EFFORT }).toBuffer() }
                    ]);
                    await saveOutputsToCache(cacheEntryDir, digest, baseName, suffixes, verbose);
                    if (verbose) {
                        console.log(`Generated AVIF/WebP copy and kept PNG: ${fileName}`);
                    }
                }
                keepPngCount++;
            } else {
                const digest = computeSha256(encoderConfigSig, '|root-convert|', fileBuffer);
                if (await tryRestoreFromCache(cacheEntryDir, digest, baseName)) {
                    cacheHitCount++;
                } else {
                    const source = sharp(fileBuffer).resize({ width: ROOT_MAX_DIMENSION, height: ROOT_MAX_DIMENSION, fit: 'inside' });
                    const suffixes = await runAndWriteSharpJobs(baseName, [
                        { suffix: '.webp', promise: source.clone().webp({ quality: WEBP_QUALITY }).toBuffer() },
                        { suffix: '.avif', promise: source.clone().avif({ quality: AVIF_QUALITY, effort: AVIF_EFFORT }).toBuffer() }
                    ]);
                    await saveOutputsToCache(cacheEntryDir, digest, baseName, suffixes, verbose);
                    if (verbose) {
                        console.log(`Converted to AVIF/WebP, resized to max ${ROOT_MAX_DIMENSION}px & deleted PNG: ${fileName}`);
                    }
                }
                await removeSourcePng(fullPath, relFile);
                convertedCount++;
            }
        }
    }

    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    const distStaticEmotesDir = path.join(assetsDir, 'avatars/emotes/static');
    if (fs.existsSync(distStaticEmotesDir)) {
        try {
            await fs.promises.rm(distStaticEmotesDir, { recursive: true, force: true });
        } catch (error) {
            console.warn('[WARN] Failed to remove dist static emotes directory:', error.message);
        }
    }

    const cacheSummary = cacheRoot ? `, ${cacheHitCount} cached` : '';
    console.log(`[OK] Image optimization complete: ${resizedCount} equipment/resources resized, ${convertedCount} converted to AVIF/WebP, ${keepPngCount} PNGs preserved${cacheSummary}.`);
}

module.exports = {
    optimizeImages
};
