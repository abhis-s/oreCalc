import { closeModalAnimated, isInterruptionRestricted, onModalClose, openModal } from '../../utils/modalHistoryManager.js';
import { state } from '../../core/state.js';
import { isLanguageLoaded, loadTranslations, translate } from '../../i18n/translator.js';
import {
    evaluateStartupReleaseNotification,
    fetchCommits,
    getChangelogHtml,
    getReleaseUnreadState,
    markReleaseUpdateSeen
} from '../../services/changelogService.js';
import { showToast } from '../../ui/toast.js';

import { showCommitsModal } from './commitsModal.js';

/** @type {ReturnType<typeof setTimeout> | null} */
let startupReleaseModalTimeout = null;
let hasCheckedStartupRelease = false;
let hasBoundLanguageListener = false;
let hasBoundUnreadListener = false;
let changelogRenderToken = 0;

let isFetchingCommits = false;

/**
 * Synchronizes persistent `.has-unread-update` indicator dots across Changelog,
 * navigation drawer, mobile hamburger trigger, and Minor Updates buttons.
 */
export function syncReleaseUnreadIndicators() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') {
        return;
    }

    const { hasUnreadChangelog, hasUnreadCommits } = getReleaseUnreadState();

    document.querySelectorAll('.app-footer__meta-changelog').forEach((el) => {
        el.classList?.toggle('has-unread-update', hasUnreadChangelog);
    });
    document.querySelectorAll('.navigation-drawer__tab[data-action-id="changelog"]').forEach((el) => {
        el.classList?.toggle('has-unread-update', hasUnreadChangelog);
    });
    document.querySelectorAll('#hamburger-btn, #hamburger-button, .app-header__hamburger, .hamburger').forEach((el) => {
        el.classList?.toggle('has-unread-update', hasUnreadChangelog);
    });

    const commitsBtn = document.getElementById('changelog-commits-btn');
    if (commitsBtn) {
        commitsBtn.classList?.toggle('has-unread-update', hasUnreadCommits);
    }
}

/**
 * Initializes commits modal toggle trigger, close-lifecycle dot clearing, and language refresh listener.
 */
export function initializeChangelogModal() {
    const modal = document.getElementById('changelog-modal');
    if (!modal || modal.dataset?.changelogInitialized === 'true') {
        return;
    }
    if (modal.dataset) {
        modal.dataset.changelogInitialized = 'true';
    }

    const commitsButton = /** @type {HTMLButtonElement | null} */ (document.getElementById('changelog-commits-btn'));

    onModalClose(modal, () => {
        markReleaseUpdateSeen({ changelog: true });
    });

    if (modal && commitsButton && typeof commitsButton.addEventListener === 'function') {
        commitsButton.addEventListener('click', async () => {
            if (isFetchingCommits) return;
            isFetchingCommits = true;
            commitsButton.disabled = true;
            try {
                const commits = await fetchCommits();
                if (commits.length > 0) {
                    closeModalAnimated(modal, () => {
                        showCommitsModal(commits);
                    });
                }
            } finally {
                isFetchingCommits = false;
                commitsButton.disabled = false;
            }
        });
    }

    if (!hasBoundUnreadListener && typeof document.addEventListener === 'function') {
        hasBoundUnreadListener = true;
        document.addEventListener('app:release-unread-changed', () => {
            syncReleaseUnreadIndicators();
        });
    }

    if (!hasBoundLanguageListener && typeof document.addEventListener === 'function') {
        hasBoundLanguageListener = true;
        document.addEventListener('languageChanged', () => {
            const activeModal = document.getElementById('changelog-modal');
            const modalBody = document.getElementById('changelog-modal-body');
            if (activeModal && modalBody && activeModal.classList.contains('show') && !activeModal.hasAttribute('hidden')) {
                modalBody.innerHTML = getChangelogHtml();
            }
        });
    }

    syncReleaseUnreadIndicators();
}

/**
 * Displays the Changelog modal dialog with parsed release notes HTML markup.
 * @param {string} content - HTML string of release changelog notes.
 * @param {Record<string, any>} [options={}] - Optional modal display configuration.
 */
export function showChangelogModal(content, options = {}) {
    if (typeof window !== 'undefined' && window.pendingChangelogContent) {
        window.pendingChangelogContent = null;
    }

    const modal = document.getElementById('changelog-modal');
    const modalBody = document.getElementById('changelog-modal-body');
    const commitsButton = document.getElementById('changelog-commits-btn');

    if (modal && modalBody) {
        modalBody.innerHTML = content;

        if (commitsButton) {
            commitsButton.hidden = true;
            const currentRenderToken = ++changelogRenderToken;
            const isChangelogEmpty = !content || content.trim() === '' || content === '<div class="changelog-container"></div>';
            if (!isChangelogEmpty) {
                fetchCommits().then(commits => {
                    if (
                        changelogRenderToken === currentRenderToken &&
                        modal.classList.contains('show') &&
                        !modal.hasAttribute?.('hidden') &&
                        commits.length > 0
                    ) {
                        commitsButton.hidden = false;
                    }
                });
            }
        }

        initializeChangelogModal();
        syncReleaseUnreadIndicators();
        openModal(modal, options);
    }
}

/**
 * Cancels any pending startup release or milestone modal check timer.
 */
export function cancelStartupReleaseModal() {
    if (startupReleaseModalTimeout) {
        clearTimeout(startupReleaseModalTimeout);
        startupReleaseModalTimeout = null;
    }
}

/**
 * Evaluates once per page load whether the running bundle introduces a curated release
 * or an unseen milestone commit, displaying or queuing the appropriate modal.
 *
 * @param {{ hasSavedState?: boolean, delayMs?: number }} [options={}]
 */
export function scheduleStartupReleaseModal({ hasSavedState = false, delayMs = 1200 } = {}) {
    if (hasCheckedStartupRelease || typeof document === 'undefined' || typeof window === 'undefined') {
        return;
    }
    cancelStartupReleaseModal();

    startupReleaseModalTimeout = setTimeout(async () => {
        startupReleaseModalTimeout = null;
        if (hasCheckedStartupRelease) {
            return;
        }
        hasCheckedStartupRelease = true;
        const result = await evaluateStartupReleaseNotification({ hasSavedState });
        syncReleaseUnreadIndicators();

        if (!result.didUpdate) {
            return;
        }

        const rawLang = state.uiSettings?.language;
        const targetLang = (!rawLang || rawLang === 'auto') ? 'en' : rawLang;
        if (targetLang === 'en') {
            if (!isLanguageLoaded('en')) {
                await loadTranslations('en');
            }
        } else if (!isLanguageLoaded(targetLang)) {
            await loadTranslations(targetLang);
        } else if (!isLanguageLoaded('en')) {
            await loadTranslations('en');
        }

        const restricted = isInterruptionRestricted();
        const hasMilestones = Array.isArray(result.commits) && result.commits.length > 0;
        if (result.type === 'changelog') {
            const content = getChangelogHtml();
            if (restricted) {
                window.pendingChangelogContent = content;
            } else {
                showChangelogModal(content);
            }
        } else if (result.type === 'milestone' && hasMilestones) {
            if (restricted) {
                window.pendingCommits = result.commits;
            } else {
                showCommitsModal(result.commits);
            }
        }

        const formattedVersion = 'v' + String(result.runningVersion || '3.3.0').replace(/^v/, '');
        const toastMessage = translate('status.appUpdated', { version: formattedVersion });
        const openedModalImmediately = !restricted && (result.type === 'changelog' || (result.type === 'milestone' && hasMilestones));

        if (openedModalImmediately) {
            showToast(toastMessage, 'success');
        } else {
            showToast(toastMessage, 'success', {
                durationMs: 6000,
                actionLabel: translate('actions.view'),
                onAction: async () => {
                    if (result.type !== 'changelog' && result.hasCommits) {
                        const commits = await fetchCommits();
                        if (commits.length > 0) {
                            showCommitsModal(commits);
                            return;
                        }
                    }
                    showChangelogModal(getChangelogHtml());
                }
            });
        }
    }, delayMs);
}
