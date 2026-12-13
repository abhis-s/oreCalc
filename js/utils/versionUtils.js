/**
 * Strips leading 'v' prefix and any semver prerelease/build metadata suffix.
 *
 * @param {string} version - Version string (e.g. 'v3.2.0+a1b2c3d').
 * @returns {string} Clean numeric version prefix (e.g. '3.2.0').
 */
export function stripVersionBuildMetadata(version) {
    const raw = (typeof version === 'string' ? version : String(version || '0.0.0')).trim();
    const base = raw.replace(/^v/i, '').split(/[+-]/)[0].trim();
    return base || '0.0.0';
}

/**
 * Resolves the version of the currently executing JavaScript bundle.
 * Prefers compile-time esbuild bundle metadata over network-fetched HTML window.__ENV__
 * so cached Service Worker scripts never report a newer HTML build before activating.
 *
 * @param {string} [fallback='3.2.0'] - Fallback version when metadata is absent.
 * @returns {string} Active application version string.
 */
export function getRunningAppVersion(fallback = '3.2.0') {
    const bundled = typeof globalThis !== 'undefined' ? globalThis.__APP_BUNDLE_VERSION__ : undefined;
    if (typeof bundled === 'string' && bundled.trim()) {
        return bundled.trim();
    }
    if (typeof window !== 'undefined' && typeof window.__ENV__?.APP_VERSION === 'string' && window.__ENV__.APP_VERSION.trim()) {
        return window.__ENV__.APP_VERSION.trim();
    }
    return fallback;
}

/**
 * Semver version comparison utility.
 * Returns 1 if v1 > v2, -1 if v1 < v2, and 0 if equal.
 *
 * @param {string} v1 - First version string.
 * @param {string} v2 - Second version string.
 * @returns {number} Comparison result (1, -1, or 0).
 */
export function compareVersions(v1, v2) {
    const cleanV1 = stripVersionBuildMetadata(v1);
    const cleanV2 = stripVersionBuildMetadata(v2);
    const parts1 = cleanV1.split('.').map(Number);
    const parts2 = cleanV2.split('.').map(Number);
    for (let i = 0; i < Math.max(parts1.length, parts2.length); i++) {
        const p1 = parts1[i] || 0;
        const p2 = parts2[i] || 0;
        if (p1 > p2) return 1;
        if (p1 < p2) return -1;
    }
    return 0;
}
