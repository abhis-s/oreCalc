import { setTranslatedText, translate } from '../../i18n/translator.js';
import { extractMilestoneCommits, markReleaseUpdateSeen } from '../../services/changelogService.js';

import { onModalClose, openModal } from '../../utils/modalHistoryManager.js';
import { escapeHTML } from '../../utils/stringUtils.js';

let hasBoundCommitsLanguageListener = false;
/** @type {Array<any> | null} */
let lastRenderedCommits = null;

const COMMIT_TYPE_STYLE_MAP = Object.freeze({
    feat: 'type-feat',
    fix: 'type-fix',
    security: 'type-security',
    revert: 'type-fix',
    perf: 'type-perf',
    chore: 'type-chore',
    docs: 'type-docs',
    refactor: 'type-refactor',
    style: 'type-style',
    test: 'type-test',
    milestone: 'type-milestone',
    announcement: 'type-milestone'
});

/**
 * Renders localized commit entries and highlighted milestones into the Commits modal container.
 * @param {HTMLElement} modal
 * @param {HTMLElement} modalBody
 * @param {Array<any>} commits
 */
function renderCommitsModalContent(modal, modalBody, commits) {
    const conventionalCommitRegex = /^([a-z-]+)(?:\(([^)]+)\))?(?:!)?:\s*(.*)$/i;
    const milestoneRegex = /^milestone(?:\(([^)]+)\))?:\s*(.*)$/i;

    const milestones = extractMilestoneCommits(commits);

    // Dynamically update modal header title based on content type
    const modalTitle = modal.querySelector('.modal-header h2');
    if (modalTitle) {
        setTranslatedText(modalTitle, milestones.length > 0 ? 'views.commits.milestoneTitle' : 'views.commits.title');
    }

    let html = '<div class="commits-container">';

    if (milestones.length > 0) {
        html += `
                <div class="milestones-section">
                    <div class="milestones-title-group">
                        <clashcalc-assets-svg name="star-shine" class="milestones-icon" height="20" width="20"></clashcalc-assets-svg>
                        <span data-i18n="views.commits.highlightsTitle">${escapeHTML(translate('views.commits.highlightsTitle'))}</span>
                    </div>
                    <ul class="milestones-list">
            `;
        milestones.forEach(m => {
            const scopeHtml = m.scope ? `<span class="commit-scope">${escapeHTML(m.scope.toUpperCase())}:</span> ` : '';
            html += `<li class="milestone-item">${scopeHtml}<span class="milestone-text">${escapeHTML(m.text)}</span></li>`;
        });
        html += '</ul></div>';
    }

    if (commits.length > 0) {
        const hasMilestones = milestones.length > 0;
        if (hasMilestones) {
            html += `
                    <details class="other-updates-details">
                        <summary class="other-updates-summary">
                            <span data-i18n="views.commits.otherUpdatesTitle">${escapeHTML(translate('views.commits.otherUpdatesTitle'))}</span>
                            <clashcalc-assets-svg name="dropdown" class="summary-toggle-icon"></clashcalc-assets-svg>
                        </summary>
                        <div class="other-updates-content">
                `;
        } else {
            html += `<h3 class="other-updates-heading" data-i18n="views.commits.otherUpdatesTitle">${escapeHTML(translate('views.commits.otherUpdatesTitle'))}</h3>`;
        }

        html += '<ul class="commits-list">';
        commits.forEach(commit => {
            const rawSubject = typeof commit?.subject === 'string' ? commit.subject : '';
            const match = rawSubject.match(conventionalCommitRegex);
            const milestoneMatch = rawSubject.match(milestoneRegex);
            let subjectHtml = '';
            let typeHtml = '';

            if (milestoneMatch) {
                const scope = milestoneMatch[1] ? `<span class="commit-scope">${escapeHTML(milestoneMatch[1])}:</span> ` : '';
                typeHtml = `<span class="commit-type type-milestone">milestone</span>`;
                subjectHtml = `${scope}<span class="commit-msg-text">${escapeHTML(milestoneMatch[2])}</span>`;
            } else if (match) {
                const type = match[1].toLowerCase();
                const scope = match[2] ? `<span class="commit-scope">${escapeHTML(match[2])}:</span> ` : '';
                const message = match[3];
                const badgeTypeClass = COMMIT_TYPE_STYLE_MAP[type] || 'type-chore';
                const displayType = (type === 'milestone' || type === 'announcement') ? 'milestone' : type;
                typeHtml = `<span class="commit-type ${badgeTypeClass}">${escapeHTML(displayType)}</span>`;
                subjectHtml = `${scope}<span class="commit-msg-text">${escapeHTML(message)}</span>`;
            } else {
                subjectHtml = `<span class="commit-msg-text">${escapeHTML(rawSubject)}</span>`;
            }

            html += `
                    <li class="commit-item">
                        <div class="commit-meta">
                            ${typeHtml}
                            <code class="commit-hash">${escapeHTML(commit.hash)}</code>
                        </div>
                        <span class="commit-subject">${subjectHtml}</span>
                    </li>
                `;
        });
        html += '</ul>';

        if (hasMilestones) {
            html += '</div></details>';
        }
    }

    modalBody.innerHTML = html;
}

/**
 * Initializes language synchronization and close-lifecycle unread clearing for the Commits modal.
 */
export function initializeCommitsModal() {
    const modal = document.getElementById('commits-modal');
    if (!modal || modal.dataset?.commitsInitialized === 'true') {
        return;
    }
    if (modal.dataset) {
        modal.dataset.commitsInitialized = 'true';
    }

    onModalClose(modal, () => {
        markReleaseUpdateSeen({ changelog: true, commits: true });
    });

    if (!hasBoundCommitsLanguageListener && typeof document.addEventListener === 'function') {
        hasBoundCommitsLanguageListener = true;
        document.addEventListener('languageChanged', () => {
            const activeModal = document.getElementById('commits-modal');
            const modalBody = document.getElementById('commits-modal-body');
            if (activeModal && modalBody && lastRenderedCommits && activeModal.classList.contains('show') && !activeModal.hasAttribute('hidden')) {
                renderCommitsModalContent(activeModal, modalBody, lastRenderedCommits);
            }
        });
    }
}

/**
 * Parses and displays conventional commit logs and highlighted milestones in the Commits modal.
 * @param {Array<any>} commits - List of commit objects with hash, subject, and author.
 */
export function showCommitsModal(commits) {
    if (typeof window !== 'undefined') {
        if (window.pendingCommits) window.pendingCommits = null;
        if (window.pendingChangelogContent) window.pendingChangelogContent = null;
    }

    const modal = document.getElementById('commits-modal');
    const modalBody = document.getElementById('commits-modal-body');

    if (modal && modalBody) {
        lastRenderedCommits = commits;
        renderCommitsModalContent(modal, modalBody, commits);
        initializeCommitsModal();
        markReleaseUpdateSeen({ changelog: true, commits: true });
        openModal(modal);
    }
}
