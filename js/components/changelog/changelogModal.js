import { closeModalAnimated, openModal } from '../../utils/modalHistoryManager.js';
import { state } from '../../core/state.js';
import { isLanguageLoaded, loadTranslations } from '../../i18n/translator.js';
import { evaluateStartupReleaseNotification, fetchCommits, getChangelogHtml } from '../../services/changelogService.js';

import { showCommitsModal } from './commitsModal.js';

/** @type {ReturnType<typeof setTimeout> | null} */
let startupReleaseModalTimeout = null;
let hasCheckedStartupRelease = false;
let hasBoundLanguageListener = false;
let changelogRenderToken = 0;

/**
 * Initializes close button event listeners and commits modal toggle triggers for the Changelog modal.
 */
export function initializeChangelogModal() {
    const modal = document.getElementById('changelog-modal');
    if (!modal || modal.dataset?.changelogInitialized === 'true') {
        return;
    }
    if (modal.dataset) {
        modal.dataset.changelogInitialized = 'true';
    }

    const closeButton = document.getElementById('close-changelog-modal-btn');
    const footerCloseButton = document.getElementById('close-changelog-footer-btn') || document.getElementById('changelog-close-btn');
    const commitsButton = document.getElementById('changelog-commits-btn');

    const closeModal = () => {
        if (modal) closeModalAnimated(modal);
    };

    if (closeButton && typeof closeButton.addEventListener === 'function') {
        closeButton.addEventListener('click', closeModal);
    }

    if (footerCloseButton && typeof footerCloseButton.addEventListener === 'function') {
        footerCloseButton.addEventListener('click', closeModal);
    }

    if (modal && commitsButton && typeof commitsButton.addEventListener === 'function') {
        commitsButton.addEventListener('click', async () => {
            const commits = await fetchCommits();
            if (commits.length > 0) {
                closeModalAnimated(modal, () => {
                    showCommitsModal(commits);
                });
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

function isInterruptionRestricted() {
    if (window.isAppStartingUp) {
        return true;
    }
    const guidedSetupModal = document.getElementById('guided-setup-modal');
    if (guidedSetupModal && (guidedSetupModal.classList.contains('show') || /** @type {HTMLDialogElement} */ (guidedSetupModal).open)) {
        return true;
    }
    const tourTooltip = document.querySelector('.tour-tooltip');
    if (tourTooltip && tourTooltip.style.display !== 'none' && tourTooltip.style.opacity !== '0') {
        return true;
    }
    if (window.isTourPending || window.isTourRunning) {
        return true;
    }
    return false;
}

/**
 * Displays the Changelog modal dialog with parsed release notes HTML markup.
 * @param {string} content - HTML string of release changelog notes.
 * @param {Record<string, any>} [options={}] - Optional modal display configuration.
 */
export function showChangelogModal(content, options = {}) {
    if (isInterruptionRestricted()) {
        return;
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
