const fs = require('fs');
const path = require('path');
const os = require('os');
const sharp = require('sharp');
const { isApng, optimizeApng } = require('./apngOptimizer.js');

/**
 * Ensures that the destination directory exists before synchronously writing a file.
 *
 * @param {string} filePath - The absolute path of the destination file.
 * @param {Buffer} buffer - The file contents to write.
 */
function writeFileEnsuringDir(filePath, buffer) {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(filePath, buffer);
}

/**
 * Optimizes all assets in distDir: generates WebP/AVIF, 100/200 responsive thumbnails,
 * and preserves required PWA PNG icons using a concurrency-controlled worker pool.
 *
 * @param {string} distDir - The destination build directory.
 * @param {boolean} verbose - Whether to log detailed diagnostic messages.
 * @returns {Promise<void>}
 */
async function optimizeImages(distDir, verbose = false) {
    sharp.cache(false);
    sharp.concurrency(1);
    const assetsDir = path.join(distDir, 'assets');
    if (!fs.existsSync(assetsDir)) return;

    const imageFiles = fs.readdirSync(assetsDir, { recursive: true });

    // PNGs to keep for PWA/manifest support and OpenGraph/OG metadata (needs standard formats for OS/crawler compatibility)
    const keepPngs = [
        'app_icon_large.png',
        'app_icon_small.png',
        'app_og.png',
        'damage_calc_icon.png',
        'damage_calc_og.png',
        'favicon.png',
        'hero_journey_favicon.png',
        'hero_journey_icon.png',
        'hero_journey_og.png',
        'landing_og.png',
        'ore_calc_og.png',
        'screenshot_damage_calc.png',
        'screenshot_desktop.png',
        'screenshot_hero_journey.png',
        'screenshot_mobile.png',
        'screenshot_ore_calc.png'
    ];

    let resizedCount = 0;
    let keepPngCount = 0;
    let convertedCount = 0;

    const validPngFiles = imageFiles.filter(file => {
        const fullPath = path.join(assetsDir, file.toString());
        if (fullPath.includes('/avatars/emotes/static/') || fullPath.includes('\\avatars\\emotes\\static\\')) {
            return false;
        }
        return fullPath.endsWith('.png') && fs.existsSync(fullPath) && fs.statSync(fullPath).isFile();
    });

    if (validPngFiles.length === 0) return;

    const concurrencyLimit = Math.min(4, os.cpus().length || 4);
    const workerCount = Math.min(concurrencyLimit, validPngFiles.length);

    let cursor = 0;
    async function worker() {
        while (cursor < validPngFiles.length) {
            const index = cursor++;
            const file = validPngFiles[index];
            const fullPath = path.join(assetsDir, file.toString());
            const fileName = path.basename(fullPath);

            if (!fs.existsSync(fullPath)) continue;

            const isSubfolder = path.dirname(fullPath) !== assetsDir;
            const baseName = fullPath.substring(0, fullPath.lastIndexOf('.'));
            const fileBuffer = fs.readFileSync(fullPath);

            if (isSubfolder) {
                if (isApng(fileBuffer)) {
                    const staticMasterPath = path.join(path.dirname(fullPath), 'static', fileName);
                    let staticBuffer = null;
                    if (fs.existsSync(staticMasterPath)) {
                        staticBuffer = fs.readFileSync(staticMasterPath);
                    }
                    await optimizeApng(fileBuffer, baseName, [200, 100], verbose, staticBuffer);
                    if (fs.existsSync(fullPath)) {
                        try {
                            fs.unlinkSync(fullPath);
                        } catch (e) {
                            console.warn(`[WARN] Failed to remove source APNG ${file}:`, e.message);
                        }
                    }
                    resizedCount++;
                    if (verbose) {
                        console.log(`Optimized APNG -> Animated WebP: ${file}`);
                    }
                    continue;
                }

                const webp100Buf = await sharp(fileBuffer).resize(100, 100).webp({ quality: 80 }).toBuffer();
                writeFileEnsuringDir(`${baseName}-100.webp`, webp100Buf);

                const avif100Buf = await sharp(fileBuffer).resize(100, 100).avif({ quality: 65, effort: 6 }).toBuffer();
                writeFileEnsuringDir(`${baseName}-100.avif`, avif100Buf);

                const webp200Buf = await sharp(fileBuffer).resize(200, 200).webp({ quality: 80 }).toBuffer();
                writeFileEnsuringDir(`${baseName}-200.webp`, webp200Buf);

                const avif200Buf = await sharp(fileBuffer).resize(200, 200).avif({ quality: 65, effort: 6 }).toBuffer();
                writeFileEnsuringDir(`${baseName}-200.avif`, avif200Buf);

                if (fs.existsSync(fullPath)) {
                    try {
                        fs.unlinkSync(fullPath);
                    } catch (e) {
                        console.warn(`[WARN] Failed to remove source PNG ${file}:`, e.message);
                    }
                }
                resizedCount++;
                if (verbose) {
                    console.log(`Converted & Resized: ${file}`);
                }
            } else {
                if (keepPngs.includes(fileName)) {
                    const webpBuf = await sharp(fileBuffer).webp({ quality: 80 }).toBuffer();
                    writeFileEnsuringDir(`${baseName}.webp`, webpBuf);

                    const avifBuf = await sharp(fileBuffer).avif({ quality: 65, effort: 6 }).toBuffer();
                    writeFileEnsuringDir(`${baseName}.avif`, avifBuf);

                    keepPngCount++;
                    if (verbose) {
                        console.log(`Generated AVIF/WebP copy and kept PNG: ${fileName}`);
                    }
                } else {
                    const webpBuf = await sharp(fileBuffer).resize({ width: 150, height: 150, fit: 'inside' }).webp({ quality: 80 }).toBuffer();
                    writeFileEnsuringDir(`${baseName}.webp`, webpBuf);

                    const avifBuf = await sharp(fileBuffer).resize({ width: 150, height: 150, fit: 'inside' }).avif({ quality: 65, effort: 6 }).toBuffer();
                    writeFileEnsuringDir(`${baseName}.avif`, avifBuf);

                    if (fs.existsSync(fullPath)) {
                        try {
                            fs.unlinkSync(fullPath);
                        } catch (e) {
                            console.warn(`[WARN] Failed to remove source APNG ${file}:`, e.message);
                        }
                    }
                    convertedCount++;
                    if (verbose) {
                        console.log(`Converted to AVIF/WebP, resized to max 150px & deleted PNG: ${fileName}`);
                    }
                }
            }
        }
    }

    const workers = Array.from({ length: workerCount }, () => worker());
    await Promise.all(workers);

    const distStaticEmotesDir = path.join(assetsDir, 'avatars/emotes/static');
    if (fs.existsSync(distStaticEmotesDir)) {
        try {
            fs.rmSync(distStaticEmotesDir, { recursive: true, force: true });
        } catch (e) {
            console.warn('[WARN] Failed to remove dist static emotes directory:', e.message);
        }
    }

    console.log(`[OK] Image optimization complete: ${resizedCount} equipment/resources resized, ${convertedCount} converted to AVIF/WebP, ${keepPngCount} PWA icons preserved.`);
}

module.exports = {
    optimizeImages
};
