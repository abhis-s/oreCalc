import { dom, hydrateTemplate } from '../../dom/domElements.js';
import { updateUIWithTranslations } from '../../i18n/uiTranslator.js';
import { triggerPendingModals } from '../../core/appEventInterceptors.js';
import { MAX_TOWN_HALL } from '../../core/constants.js';
import { state } from '../../core/state.js';
import { normalizePlayerTag } from '../../core/storageKeys.js';
import { closeModalAnimated } from '../../utils/modalHistoryManager.js';

import { guidedSetupState, resetGuidedSetupState, syncPreferencesFromProfile } from './guidedSetupState.js';
import { initializeGuidedSetupIdentityInputs, renderSavedProfilesList } from './guidedSetupIdentityInputs.js';
import { initializeGuidedSetupStepsInputs } from './guidedSetupStepsInputs.js';
import { syncGuidedSetupQuickSettings } from './guidedSetupStepsDisplay.js';
import { renderProfilePreviewCard } from './guidedSetupProfileDisplay.js';
import { goToNextStep, goToPrevStep, goToStep, skipSetup } from './guidedSetupNavigation.js';
import { enhanceClipboardInput, triggerAutoPaste } from '../common/clipboardInputController.js';

const boundGuidedSetupModals = new WeakSet();

/**
 * Opens the Guided Setup modal dialog.
 * @param {Object} [options={}] - Optional setup configuration.
 * @param {string} [options.initialTag] - Pre-filled player tag to load.
 * @param {number} [options.startStep=1] - Starting step number (1 to 6).
 */
export function openGuidedSetupModal(options = {}) {
    const modal = /** @type {HTMLDialogElement|null} */ (document.getElementById('guided-setup-modal'));
    if (!modal) return;

    if (hydrateTemplate(modal, 'guided-setup-modal-template')) {
        updateUIWithTranslations(true, { dispatchLanguageChanged: false, root: modal });
    }

    if (!boundGuidedSetupModals.has(modal)) {
        initializeGuidedSetupModal();
    }

    resetGuidedSetupState();

    const startStep = options.startStep || 1;
    const initialTag = options.initialTag ? normalizePlayerTag(options.initialTag) : null;

    const tagInput = /** @type {HTMLInputElement|null} */ (document.getElementById('guided-setup-player-tag-input'));
    if (tagInput) {
        enhanceClipboardInput(tagInput);
    }

    if (initialTag) {
        guidedSetupState.activeTag = initialTag;
        if (tagInput) tagInput.value = initialTag;

        const existingPlayer = state.allPlayersData?.[initialTag];
        const previewContainer = document.getElementById('guided-setup-profile-preview-container');
        if (existingPlayer) {
            guidedSetupState.isProfileLoaded = true;
            guidedSetupState.selectedTH = existingPlayer.playerProfile?.townHallLevel || MAX_TOWN_HALL;
            guidedSetupState.selectedLeague = existingPlayer.playerProfile?.leagueTier?.id || 105000000;
            syncPreferencesFromProfile(initialTag);
            syncGuidedSetupQuickSettings(initialTag);
            renderProfilePreviewCard(existingPlayer.playerProfile || existingPlayer);
            if (previewContainer) {
                previewContainer.hidden = false;
                previewContainer.style.display = '';
            }
        } else if (previewContainer) {
            previewContainer.hidden = true;
            previewContainer.style.display = '';
        }
        const savedContainer = document.getElementById('guided-setup-saved-profiles-container');
        if (savedContainer) {
            savedContainer.hidden = true;
            savedContainer.style.display = '';
        }
    } else {
        if (tagInput) {
            tagInput.value = '';
            void triggerAutoPaste(tagInput);
        }
        const previewContainer = document.getElementById('guided-setup-profile-preview-container');
        if (previewContainer) {
            previewContainer.hidden = true;
            previewContainer.style.display = '';
        }
        renderSavedProfilesList();
    }

    syncGuidedSetupQuickSettings(guidedSetupState.activeTag || '');

    goToStep(startStep);

    if (typeof modal.showModal === 'function' && !modal.open) {
        try {
            modal.showModal();
        } catch (_) {}
    }
    modal.classList.add('show');
    guidedSetupState.isOpen = true;

    if (dom.overlay) {
        dom.overlay.classList.add('show');
    }
}

/**
 * Closes the Guided Setup modal dialog.
 */
export function closeGuidedSetupModal() {
    const modal = /** @type {HTMLDialogElement|null} */ (document.getElementById('guided-setup-modal'));
    if (!modal) return;

    if (document.activeElement && typeof /** @type {HTMLElement} */ (document.activeElement).blur === 'function') {
        /** @type {HTMLElement} */ (document.activeElement).blur();
    }
    const openPopovers = document.querySelectorAll('.input-feature-popover.show');
    openPopovers.forEach((pop) => {
        pop.classList.remove('show');
        /** @type {HTMLElement} */ (pop).style.opacity = '0';
        /** @type {HTMLElement} */ (pop).style.pointerEvents = 'none';
    });

    guidedSetupState.isOpen = false;
    closeModalAnimated(modal, () => {
        resetGuidedSetupState();
        triggerPendingModals();
    });
}

/**
 * Initializes Guided Setup modal event listeners, navigation buttons, and child inputs.
 */
function initializeGuidedSetupModal() {
    const modal = document.getElementById('guided-setup-modal');
    if (!modal || boundGuidedSetupModals.has(modal)) return;
    boundGuidedSetupModals.add(modal);

    const nextBtn = document.getElementById('guided-setup-next-btn');
    const backBtn = document.getElementById('guided-setup-back-btn');
    const cancelBtn = document.getElementById('cancel-guided-setup-modal-btn');
    const skipBtn = document.getElementById('guided-setup-skip-btn');
    const closeBtn = document.getElementById('close-guided-setup-modal-btn');

    if (closeBtn) {
        closeBtn.addEventListener('click', (e) => {
            e.preventDefault();
            closeGuidedSetupModal();
        });
    }

    if (nextBtn) {
        nextBtn.addEventListener('click', (e) => {
            e.preventDefault();
            goToNextStep(() => closeGuidedSetupModal());
        });
    }

    if (backBtn) {
        backBtn.addEventListener('click', (e) => {
            e.preventDefault();
            goToPrevStep();
        });
    }

    if (cancelBtn) {
        cancelBtn.addEventListener('click', (e) => {
            e.preventDefault();
            closeGuidedSetupModal();
        });
    }

    if (skipBtn) {
        skipBtn.addEventListener('click', (e) => {
            e.preventDefault();
            skipSetup(() => closeGuidedSetupModal());
        });
    }

    initializeGuidedSetupIdentityInputs(modal, () => {
        // When profile is loaded in Step 1, auto-advance or update button text
        const nextBtn = document.getElementById('guided-setup-next-btn');
        if (nextBtn) {
            nextBtn.focus();
        }
    });

    initializeGuidedSetupStepsInputs(modal);

    // Keyboard focus trap & Escape key
    modal.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            closeGuidedSetupModal();
            return;
        }

        if (e.key !== 'Tab') return;

        const tabbables = Array.from(modal.querySelectorAll(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]):not([disabled])'
        )).filter(el => {
            if (el.closest('[inert]')) return false;
            const style = window.getComputedStyle(el);
            return style.display !== 'none' && style.visibility !== 'hidden' && (/** @type {HTMLElement} */ (el).offsetWidth > 0 || /** @type {HTMLElement} */ (el).offsetHeight > 0);
        });

        if (tabbables.length === 0) {
            e.preventDefault();
            return;
        }

        const firstTabbable = tabbables[0];
        const lastTabbable = tabbables.at(-1);

        if (e.shiftKey) {
            if (document.activeElement === firstTabbable || !modal.contains(document.activeElement)) {
                e.preventDefault();
                /** @type {HTMLElement} */ (lastTabbable).focus();
            }
        } else {
            if (document.activeElement === lastTabbable || !modal.contains(document.activeElement)) {
                e.preventDefault();
                /** @type {HTMLElement} */ (firstTabbable).focus();
            }
        }
    });
}
