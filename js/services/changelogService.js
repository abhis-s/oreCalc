import { changelogData } from '../data/changelogData.js';
import { state } from '../core/state.js';
import { loadStoredAppSettings, persistStoredAppSettings } from '../core/localStorageManager.js';
import { CANONICAL_PLAYER_TAGS_KEY, PLAYER_TAGS_KEY, getStorageItem } from '../core/storageKeys.js';
import { translate } from '../i18n/translator.js';
import { formatDate } from '../utils/dateUtils.js';
import { escapeHTML } from '../utils/stringUtils.js';
import { compareVersions, getRunningAppVersion, stripVersionBuildMetadata } from '../utils/versionUtils.js';

const CONVENTIONAL_COMMIT_REGEX = /^([a-z-]+)(?:\(([^)]+)\))?(!)?:\s*(.*)$/i;
const MILESTONE_COMMIT_REGEX = /^milestone(?:\(([^)]+)\))?:\s*(.*)$/i;
const CHANGE_CLASS_MAP = Object.freeze({
    feature: 'change-feature',
    fix: 'change-fix',
    chore: 'change-chore',
    security: 'change-security'
});

/**
 * Resolves a localized changelog category badge label and optional data-i18n attribute.
 * Strips fallback [EN] prefixes so partial community locales never overflow compact pills,
 * and omits data-i18n for unrecognized types so translator scans cannot inject raw key paths.
 *
 * @param {string} type
 * @returns {{ label: string, i18nAttr: string }}
 */
function resolveChangelogBadge(type) {
    const normalizedType = typeof type === 'string' && type.trim() ? type.trim() : 'chore';
    const typeKey = `views.changelog.type.${normalizedType}`;
    const translatedBadge = translate(typeKey);

    if (translatedBadge && translatedBadge !== typeKey) {
        const cleanLabel = translatedBadge.replace(/^\[EN\]\s+/i, '');
        const isNativeTranslation = !translatedBadge.startsWith('[EN] ');
        return {
            label: escapeHTML(cleanLabel),
            i18nAttr: isNativeTranslation ? ` data-i18n="${escapeHTML(typeKey)}"` : ''
        };
    }

    const fallbackLabel = normalizedType.charAt(0).toUpperCase() + normalizedType.slice(1);
    return {
        label: escapeHTML(fallbackLabel),
        i18nAttr: ''
    };
}

/**
 * Resolves curated changelog entries from compile-time bundle metadata when available,
 * falling back to js/data/changelogData.js in unbundled dev or Node test environments.
 *
 * @returns {Array<{ version: string, date: string, changes: Array<{ type: string, text: string }> }>}
 */
function getChangelogEntries() {
    const bundled = typeof globalThis !== 'undefined' ? globalThis.__APP_CHANGELOG_DATA__ : undefined;
    if (Array.isArray(bundled) && bundled.length > 0) {
        return bundled;
    }
    return changelogData;
}

/**
 * Extracts highlighted milestone/announcement items from a list of commit records.
 *
 * @param {Array<{ hash: string, subject: string }>} commits
 * @returns {Array<{ hash: string, scope: string, text: string }>}
 */
export function extractMilestoneCommits(commits) {
    if (!Array.isArray(commits) || commits.length === 0) {
        return [];
    }

    /** @type {Array<{ hash: string, scope: string, text: string }>} */
    const milestones = [];

    for (const commit of commits) {
        const subject = typeof commit?.subject === 'string' ? commit.subject : '';
        if (!subject) continue;

        const milestoneMatch = subject.match(MILESTONE_COMMIT_REGEX);
        const convMatch = subject.match(CONVENTIONAL_COMMIT_REGEX);

        if (milestoneMatch) {
            milestones.push({
                hash: commit.hash,
                scope: milestoneMatch[1] || '',
                text: milestoneMatch[2]
            });
        } else if (convMatch && (convMatch[1].toLowerCase() === 'milestone' || convMatch[1].toLowerCase() === 'announcement')) {
            milestones.push({
                hash: commit.hash,
                scope: convMatch[2] || '',
                text: convMatch[4]
            });
        }
    }

    return milestones;
}

/**
 * Builds the localized HTML markup for the modal changelog history.
 *
 * @returns {string} Formatted changelog HTML snippet.
 */
export function getChangelogHtml() {
    let html = '<div class="changelog-container">';
    const currentLang = state.uiSettings?.language || 'en';
    const releases = getChangelogEntries();

    releases.forEach((release, index) => {
        const isLatest = index === 0;
        const releaseClass = isLatest ? 'changelog-release latest' : 'changelog-release';

        const dateObj = new Date(release.date + 'T00:00:00Z');
        const formattedDate = formatDate(dateObj, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }, currentLang);

        const latestRaw = translate('app.latest');
        const latestLabel = escapeHTML(latestRaw.replace(/^\[EN\]\s+/i, ''));
        const latestI18nAttr = !latestRaw.startsWith('[EN] ') ? ' data-i18n="app.latest"' : '';

        html += `
            <div class="${releaseClass}">
                <div class="changelog-header">
                    <h3 class="changelog-version">${escapeHTML(release.version)}</h3>
                    <span class="changelog-date">${escapeHTML(formattedDate)}</span>
                    ${isLatest ? `<span class="changelog-badge-latest"${latestI18nAttr}>${latestLabel}</span>` : ''}
                </div>
                <ul class="changelog-list">
        `;

        release.changes.forEach(change => {
            const changeClass = Object.hasOwn(CHANGE_CLASS_MAP, change.type)
                ? CHANGE_CLASS_MAP[change.type]
                : 'change-default';
            const { label: badgeLabel, i18nAttr } = resolveChangelogBadge(change.type);

            html += `
                <li class="changelog-item ${changeClass}">
                    <span class="change-badge"${i18nAttr}>${badgeLabel}</span>
                    <span class="change-text">${change.text}</span>
                </li>
            `;
        });

        html += `
                </ul>
            </div>
        `;
    });

    html += '</div>';
    return html;
}

let cachedCommits = null;

/**
 * Sets or clears the in-memory cached commits list for isolated testing.
 * @param {Array<{ hash: string, subject: string }>|null} commits
 */
export function _setCachedCommitsForTesting(commits) {
    cachedCommits = commits;
}

/**
 * Resolves filtered user-facing commits from compile-time bundle metadata when available,
 * falling back to /commits.json in unbundled local dev environments.
 *
 * @param {Object} [options={}]
 * @param {boolean} [options.forceRefresh=false]
 * @returns {Promise<Array<{ hash: string, subject: string }>>}
 */
export async function fetchCommits({ forceRefresh = false } = {}) {
    if (cachedCommits !== null && !forceRefresh) {
        return cachedCommits;
    }

    const bundledCommits = typeof globalThis !== 'undefined' ? globalThis.__APP_BUNDLE_COMMITS__ : undefined;
    if (Array.isArray(bundledCommits)) {
        cachedCommits = bundledCommits;
        return cachedCommits;
    }

    if (typeof fetch !== 'function') {
        return cachedCommits || [];
    }

    try {
        const response = await fetch('/commits.json');
        if (!response.ok) {
            return cachedCommits || [];
        }
        const data = await response.json();
        if (Array.isArray(data)) {
            cachedCommits = data;
            return cachedCommits;
        }
    } catch (_) {
        // Fallback gracefully on offline / network error
    }

    return cachedCommits || [];
}

/**
 * Reads device-local unread release indicator flags from persisted app settings.
 *
 * @returns {{ hasUnreadChangelog: boolean, hasUnreadCommits: boolean }}
 */
export function getReleaseUnreadState() {
    const storedSettings = loadStoredAppSettings();
    return {
        hasUnreadChangelog: Boolean(storedSettings.unreadChangelogUpdate),
        hasUnreadCommits: Boolean(storedSettings.unreadCommitsUpdate)
    };
}

/**
 * Marks specified release update indicators as seen in device-local settings
 * and notifies active UI listeners to synchronize unread dot badges.
 *
 * @param {{ changelog?: boolean, commits?: boolean }} [options={}]
 * @returns {boolean} True if any unread flag transitioned from unread to seen.
 */
export function markReleaseUpdateSeen({ changelog = false, commits = false } = {}) {
    const storedSettings = loadStoredAppSettings();
    /** @type {Record<string, boolean>} */
    const updates = {};
    let didChange = false;

    if (changelog && storedSettings.unreadChangelogUpdate) {
        updates.unreadChangelogUpdate = false;
        didChange = true;
    }
    if (commits && storedSettings.unreadCommitsUpdate) {
        updates.unreadCommitsUpdate = false;
        didChange = true;
    }

    if (!didChange) {
        return false;
    }

    persistStoredAppSettings(updates);
    if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        document.dispatchEvent(new CustomEvent('app:release-unread-changed', {
            detail: getReleaseUnreadState()
        }));
    }
    return true;
}

/**
 * Evaluates whether the running application bundle represents a new curated release
 * or build change relative to device-local acknowledgment history.
 * Never promotes stored versions until the executing JS bundle itself has updated.
 *
 * @param {{ hasSavedState?: boolean }} [options={}]
 * @returns {Promise<{
 *   type: 'changelog' | 'milestone' | 'none',
 *   commits: Array<{ hash: string, subject: string }>,
 *   didUpdate: boolean,
 *   updateKind: 'release' | 'milestone' | 'build' | 'none',
 *   runningVersion: string,
 *   hasCommits: boolean
 * }>}
 */
export async function evaluateStartupReleaseNotification({ hasSavedState = false } = {}) {
    const runningVersion = getRunningAppVersion('3.3.0');
    const runningSemver = stripVersionBuildMetadata(runningVersion);
    const storedSettings = loadStoredAppSettings();

    const prevReleaseVersion = storedSettings.lastSeenReleaseVersion || storedSettings.appVersion || null;
    const prevBuildVersion = storedSettings.lastSeenBuildVersion || storedSettings.appVersion || null;
    const prevMilestoneHash = storedSettings.lastSeenMilestoneHash || '';

    const hasExistingUser = Boolean(
        hasSavedState ||
        prevReleaseVersion ||
        prevBuildVersion ||
        getStorageItem(CANONICAL_PLAYER_TAGS_KEY, PLAYER_TAGS_KEY)
    );

    if (!hasExistingUser || !prevReleaseVersion) {
        const commits = await fetchCommits();
        const latestMilestoneHash = extractMilestoneCommits(commits)[0]?.hash || '';
        persistStoredAppSettings({
            lastSeenReleaseVersion: runningSemver,
            lastSeenBuildVersion: runningVersion,
            lastSeenMilestoneHash: latestMilestoneHash,
            unreadChangelogUpdate: false,
            unreadCommitsUpdate: false
        });
        return {
            type: 'none',
            commits: [],
            didUpdate: false,
            updateKind: 'none',
            runningVersion,
            hasCommits: false
        };
    }

    if (compareVersions(prevReleaseVersion, runningSemver) < 0) {
        const commits = await fetchCommits();
        const latestMilestoneHash = extractMilestoneCommits(commits)[0]?.hash || prevMilestoneHash;
        const hasCommits = commits.length > 0;
        persistStoredAppSettings({
            lastSeenReleaseVersion: runningSemver,
            lastSeenBuildVersion: runningVersion,
            lastSeenMilestoneHash: latestMilestoneHash,
            unreadChangelogUpdate: true,
            unreadCommitsUpdate: hasCommits
        });
        return {
            type: 'changelog',
            commits: [],
            didUpdate: true,
            updateKind: 'release',
            runningVersion,
            hasCommits
        };
    }

    if (prevBuildVersion !== runningVersion) {
        const commits = await fetchCommits();
        const milestones = extractMilestoneCommits(commits);
        const latestMilestoneHash = milestones[0]?.hash || '';
        const shouldShowMilestone = Boolean(latestMilestoneHash && latestMilestoneHash !== prevMilestoneHash);
        const hasCommits = commits.length > 0;

        persistStoredAppSettings({
            lastSeenReleaseVersion: stripVersionBuildMetadata(prevReleaseVersion),
            lastSeenBuildVersion: runningVersion,
            lastSeenMilestoneHash: latestMilestoneHash || prevMilestoneHash,
            unreadChangelogUpdate: true,
            unreadCommitsUpdate: hasCommits
        });

        if (shouldShowMilestone && hasCommits) {
            return {
                type: 'milestone',
                commits,
                didUpdate: true,
                updateKind: 'milestone',
                runningVersion,
                hasCommits: true
            };
        }
        return {
            type: 'none',
            commits: [],
            didUpdate: true,
            updateKind: 'build',
            runningVersion,
            hasCommits
        };
    }

    if (!storedSettings.lastSeenReleaseVersion || !storedSettings.lastSeenBuildVersion) {
        persistStoredAppSettings({
            lastSeenReleaseVersion: runningSemver,
            lastSeenBuildVersion: runningVersion
        });
    }

    return {
        type: 'none',
        commits: [],
        didUpdate: false,
        updateKind: 'none',
        runningVersion,
        hasCommits: false
    };
}
