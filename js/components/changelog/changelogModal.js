import { closeModalAnimated, isInterruptionRestricted, openModal } from '../../utils/modalHistoryManager.js';
import { state } from '../../core/state.js';
import { isLanguageLoaded, loadTranslations } from '../../i18n/translator.js';
import { evaluateStartupReleaseNotification, fetchCommits, getChangelogHtml } from '../../services/changelogService.js';

import { showCommitsModal } from './commitsModal.js';

/** @type {ReturnType<typeof setTimeout> | null} */
let startupReleaseModalTimeout = null;
let hasCheckedStartupRelease = false;
let hasBoundLanguageListener = false;
let changelogRenderToken = 0;

let isFetchingCommits = false;

/**
 * Initializes commits modal toggle trigger and language refresh listener for the Changelog modal.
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
}

/**
 * Displays the Changelog modal dialog with parsed release notes HTML markup.
 * @param {string} content - HTML string of release changelog notes.
 * @param {Record<string, any>} [options={}] - Optional modal display configuration.
 */
export function showChangelogModal(content, options = {}) {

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
        if (result.type === 'none') {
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

        if (result.type === 'changelog') {
            const content = getChangelogHtml();
            if (isInterruptionRestricted()) {
                window.pendingChangelogContent = content;
            } else {
                showChangelogModal(content);
            }
        } else if (result.type === 'milestone' && Array.isArray(result.commits) && result.commits.length > 0) {
            if (isInterruptionRestricted()) {
                window.pendingCommits = result.commits;
            } else {
                showCommitsModal(result.commits);
            }
        }
    }, delayMs);
}
