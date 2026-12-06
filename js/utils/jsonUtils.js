/**
 * Safe JSON parsing utility preventing uncaught exceptions on malformed or empty payloads.
 *
 * @template T
 * @param {string|null|undefined} rawString - The raw JSON string to parse.
 * @param {T} [fallback=null] - Default fallback value returned on parsing error or null input.
 * @returns {any|T} The parsed object or the provided fallback.
 */
export function safeJsonParse(rawString, fallback = null) {
    if (rawString === null || rawString === undefined || typeof rawString !== 'string') {
        return fallback;
    }
    const trimmed = rawString.trim();
    if (trimmed === '') {
        return fallback;
    }
    try {
        return JSON.parse(trimmed);
    } catch {
        return fallback;
    }
}

const SUPPORTED_BACKUP_FILE_EXT_REGEX = /\.(json|clashcalc|txt)$/i;

/**
 * Checks whether a selected backup filename uses a supported extension (.json, .clashcalc, .txt).
 * Accepts legacy OreCalc and user-renamed backups without enforcing a filename prefix.
 *
 * @param {string | null | undefined} fileName
 * @returns {boolean}
 */
export function isSupportedBackupFilename(fileName) {
    return typeof fileName === 'string' && SUPPORTED_BACKUP_FILE_EXT_REGEX.test(fileName.trim());
}

/**
 * Parses and validates a JSON backup payload from text across supported backup extensions.
 * Strips optional leading UTF-8 BOM bytes for .txt and editor-saved backups.
 *
 * @param {string | null | undefined} rawText
 * @param {string | null | undefined} [fileName]
 * @returns {Record<string, any> | null} Validated backup object or null when invalid.
 */
export function parseBackupPayload(rawText, fileName) {
    if (typeof fileName === 'string' && fileName.trim() !== '' && !isSupportedBackupFilename(fileName)) {
        return null;
    }
    if (typeof rawText !== 'string') return null;
    const normalized = rawText.replace(/^\uFEFF/, '');
    const importedData = safeJsonParse(normalized, null);
    const hasValidStructure = Boolean(
        importedData &&
        typeof importedData === 'object' &&
        !Array.isArray(importedData) &&
        (Array.isArray(importedData.savedPlayerTags) || importedData.allPlayersData || importedData.heroes)
    );
    return hasValidStructure ? importedData : null;
}
