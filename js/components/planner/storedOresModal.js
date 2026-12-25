import { STORAGE_LIMITS, STORAGE_OVERFLOW_LIMITS } from '../../core/constants.js';
import { selectIsEquipmentMaxed } from '../../core/selectors.js';
import { state } from '../../core/state.js';
import { handleStateUpdate } from '../../core/stateManager.js';
import {
    createInitialAutoPredictState,
    evaluateAutoPredictEligibility
} from '../../domain/equipment/storedOresPredictionDomain.js';

import { registerInputPopover } from '../../utils/inputPopoverProvider.js';
import { addValidation } from '../../utils/inputValidator.js';
import { closeModalAnimated, openModal } from '../../utils/modalHistoryManager.js';
import { disableAutoPredict, openAutoPredictSetupModal } from '../common/autoPredictSetupModal.js';
import { buildStorageInputPopoverOptions, syncStoredOreInputBounds } from '../common/storageControlsHelper.js';
import { renderAutoPredictStatusNote, syncAutoPredictSwitchDisplay } from '../common/storedOresNoteDisplay.js';

const boundStoredOresModals = new WeakSet();
let savedInCurrentOpen = false;

/**
 * Checks if opening the stored ores modal should be suppressed due to open welcome/consent/tour dialogs.
 * @returns {boolean}
 */
export function isInterruptionRestricted() {
    const guidedSetupModal = document.getElementById('guided-setup-modal');
    if (guidedSetupModal && (guidedSetupModal.classList.contains('show') || /** @type {HTMLDialogElement} */ (guidedSetupModal).open)) {
        return true;
    }
    const tourTooltip = /** @type {HTMLElement|null} */ (document.querySelector('.tour-tooltip'));
    if (tourTooltip && tourTooltip.style.display !== 'none' && tourTooltip.style.opacity !== '0') {
        return true;
    }
    return false;
}

/**
 * Synchronizes the Auto Predict switch, helper description, and status note inside the Stored Ores modal.
 */
function syncModalAutoPredictUI() {
    const switchEl = /** @type {HTMLInputElement|null} */ (document.getElementById('modal-stored-ore-auto-predict-switch'));
    const wrapperEl = document.getElementById('modal-stored-ore-auto-predict-switch-wrapper');
    const descEl = document.getElementById('modal-stored-ore-auto-predict-desc');
    const noteEl = document.getElementById('modal-stored-ore-auto-predict-note');
    const eligibility = evaluateAutoPredictEligibility(state);

    syncAutoPredictSwitchDisplay(switchEl, wrapperEl, descEl, state);
    renderAutoPredictStatusNote(noteEl, state.storedOres, {
        lang: state.uiSettings?.language || 'en',
        showConfigureAction: Boolean(state.storedOres?.autoPredict),
        eligible: eligibility.eligible
    });
}

/**
 * Opens the stored ores modal.
 */
export function openStoredOresModal() {
    if (isInterruptionRestricted()) return;

    const modal = document.getElementById('stored-ores-modal');
    if (!modal) return;

    if (!boundStoredOresModals.has(modal)) {
        initializeStoredOresModal();
    }
    savedInCurrentOpen = false;

    const shinyEl = /** @type {HTMLInputElement|null} */ (document.getElementById('modal-stored-ore-shiny'));
    const glowyEl = /** @type {HTMLInputElement|null} */ (document.getElementById('modal-stored-ore-glowy'));
    const starryEl = /** @type {HTMLInputElement|null} */ (document.getElementById('modal-stored-ore-starry'));
    const dontAskCheckbox = /** @type {HTMLInputElement|null} */ (document.getElementById('modal-stored-ore-dont-ask'));

    if (shinyEl) shinyEl.value = String(state.storedOres.shiny !== undefined ? state.storedOres.shiny : 0);
    if (glowyEl) glowyEl.value = String(state.storedOres.glowy !== undefined ? state.storedOres.glowy : 0);
    if (starryEl) starryEl.value = String(state.storedOres.starry !== undefined ? state.storedOres.starry : 0);
    if (dontAskCheckbox) dontAskCheckbox.checked = false;

    const isMaxed = selectIsEquipmentMaxed(state);
    const overflowWrapper = document.getElementById('modal-stored-ore-overflow-wrapper');
    if (overflowWrapper) {
        overflowWrapper.hidden = !isMaxed;
    }

    const overflowSwitch = /** @type {HTMLInputElement|null} */ (document.getElementById('modal-stored-ore-allow-overflow-switch'));
    const isOverflow = Boolean(state.storedOres?.allowOverflow);
    if (overflowSwitch) overflowSwitch.checked = isOverflow;

    syncStoredOreInputBounds(
        { shiny: shinyEl, glowy: glowyEl, starry: starryEl },
        isOverflow
    );

    syncModalAutoPredictUI();
    openModal(modal);
}

/**
 * Closes the stored ores modal.
 */
export function closeStoredOresModal() {
    const modal = document.getElementById('stored-ores-modal');
    if (modal) closeModalAnimated(modal);
}

/**
 * Initializes validation, popovers, Auto Predict setup handoff, and save bindings for the stored ores modal.
 */
export function initializeStoredOresModal() {
    const modal = document.getElementById('stored-ores-modal');
    if (!modal || boundStoredOresModals.has(modal)) return;
    boundStoredOresModals.add(modal);

    modal.addEventListener('modalClosed', () => {
        if (savedInCurrentOpen) return;
        handleStateUpdate(() => {
            if (!state.storedOres) state.storedOres = {};
            const lastUpdated = state.storedOres.lastUpdated || 0;
            if (lastUpdated <= Date.now()) {
                state.storedOres.lastUpdated = Date.now();
            }
        });
    });

    const shinyInput = /** @type {HTMLInputElement|null} */ (document.getElementById('modal-stored-ore-shiny'));
    const glowyInput = /** @type {HTMLInputElement|null} */ (document.getElementById('modal-stored-ore-glowy'));
    const starryInput = /** @type {HTMLInputElement|null} */ (document.getElementById('modal-stored-ore-starry'));
    const overflowSwitch = /** @type {HTMLInputElement|null} */ (document.getElementById('modal-stored-ore-allow-overflow-switch'));
    const autoPredictSwitch = /** @type {HTMLInputElement|null} */ (document.getElementById('modal-stored-ore-auto-predict-switch'));
    const autoPredictNote = document.getElementById('modal-stored-ore-auto-predict-note');

    if (overflowSwitch) {
        overflowSwitch.addEventListener('change', () => {
            syncStoredOreInputBounds(
                { shiny: shinyInput, glowy: glowyInput, starry: starryInput },
                overflowSwitch.checked,
                !overflowSwitch.checked
            );
        });
    }

    const getAllowOverflow = () => Boolean(overflowSwitch ? overflowSwitch.checked : state.storedOres?.allowOverflow);

    const getPendingStoredOres = () => ({
        shiny: shinyInput ? Number(shinyInput.value) || 0 : 0,
        glowy: glowyInput ? Number(glowyInput.value) || 0 : 0,
        starry: starryInput ? Number(starryInput.value) || 0 : 0,
        allowOverflow: getAllowOverflow()
    });

    const syncEquipmentInputsFromState = () => {
        const shinyVal = Number(state.storedOres?.shiny) || 0;
        const glowyVal = Number(state.storedOres?.glowy) || 0;
        const starryVal = Number(state.storedOres?.starry) || 0;
        const shinyEqInput = /** @type {HTMLInputElement|null} */ (document.getElementById('eq-shiny-ore-storage'));
        const glowyEqInput = /** @type {HTMLInputElement|null} */ (document.getElementById('eq-glowy-ore-storage'));
        const starryEqInput = /** @type {HTMLInputElement|null} */ (document.getElementById('eq-starry-ore-storage'));

        if (shinyEqInput) {
            shinyEqInput.value = String(shinyVal);
            shinyEqInput.dataset.lastValidValue = String(shinyVal);
        }
        if (glowyEqInput) {
            glowyEqInput.value = String(glowyVal);
            glowyEqInput.dataset.lastValidValue = String(glowyVal);
        }
        if (starryEqInput) {
            starryEqInput.value = String(starryVal);
            starryEqInput.dataset.lastValidValue = String(starryVal);
        }
    };

    if (autoPredictSwitch) {
        autoPredictSwitch.addEventListener('change', () => {
            if (autoPredictSwitch.checked) {
                const eligibility = evaluateAutoPredictEligibility(state);
                if (!eligibility.eligible) {
                    autoPredictSwitch.checked = false;
                    return;
                }
                openAutoPredictSetupModal({
                    pendingStoredOres: getPendingStoredOres(),
                    isEditMode: false,
                    onConfirm: () => {
                        syncEquipmentInputsFromState();
                        closeStoredOresModal();
                    },
                    onCancel: () => {
                        autoPredictSwitch.checked = Boolean(state.storedOres?.autoPredict);
                        syncModalAutoPredictUI();
                    }
                });
            } else {
                disableAutoPredict();
                syncModalAutoPredictUI();
            }
        });
    }

    if (autoPredictNote) {
        autoPredictNote.addEventListener('click', (e) => {
            const btn = /** @type {HTMLElement | null} */ (e.target)?.closest?.('[data-action="open-auto-predict-setup"]');
            if (!btn) return;
            openAutoPredictSetupModal({
                pendingStoredOres: getPendingStoredOres(),
                isEditMode: true,
                onConfirm: () => {
                    syncEquipmentInputsFromState();
                    closeStoredOresModal();
                }
            });
        });
    }

    if (shinyInput) {
        addValidation(shinyInput, { inputName: 'modal-stored-ore-shiny' });
        registerInputPopover(shinyInput, buildStorageInputPopoverOptions('shiny', getAllowOverflow));
    }
    if (glowyInput) {
        addValidation(glowyInput, { inputName: 'modal-stored-ore-glowy' });
        registerInputPopover(glowyInput, buildStorageInputPopoverOptions('glowy', getAllowOverflow));
    }
    if (starryInput) {
        addValidation(starryInput, { inputName: 'modal-stored-ore-starry' });
        registerInputPopover(starryInput, buildStorageInputPopoverOptions('starry', getAllowOverflow));
    }

    const closeBtn = document.getElementById('close-stored-ores-modal-btn');
    const cancelBtn = document.getElementById('cancel-stored-ores-modal-btn');
    const saveBtn = document.getElementById('save-stored-ores-modal-btn');

    if (closeBtn) closeBtn.addEventListener('click', closeStoredOresModal);
    if (cancelBtn) cancelBtn.addEventListener('click', closeStoredOresModal);
    if (saveBtn) {
        saveBtn.addEventListener('click', () => {
            savedInCurrentOpen = true;
            const allowOverflow = overflowSwitch ? overflowSwitch.checked : Boolean(state.storedOres?.allowOverflow);
            const limits = allowOverflow ? STORAGE_OVERFLOW_LIMITS : STORAGE_LIMITS;
            const shinyVal = Math.min(Math.max(0, Math.trunc(shinyInput ? Number(shinyInput.value) || 0 : 0)), limits.shiny);
            const glowyVal = Math.min(Math.max(0, Math.trunc(glowyInput ? Number(glowyInput.value) || 0 : 0)), limits.glowy);
            const starryVal = Math.min(Math.max(0, Math.trunc(starryInput ? Number(starryInput.value) || 0 : 0)), limits.starry);

            const dontAskCheckbox = /** @type {HTMLInputElement|null} */ (document.getElementById('modal-stored-ore-dont-ask'));
            const dontAsk = dontAskCheckbox ? dontAskCheckbox.checked : false;
            const now = Date.now();

            handleStateUpdate(() => {
                state.storedOres.shiny = shinyVal;
                state.storedOres.glowy = glowyVal;
                state.storedOres.starry = starryVal;
                state.storedOres.allowOverflow = allowOverflow;
                state.storedOres.lastUpdated = dontAsk ? (now + 60 * 24 * 60 * 60 * 1000) : now;
                if (state.storedOres.autoPredict && evaluateAutoPredictEligibility(state).eligible) {
                    state.storedOres.autoPredictState = createInitialAutoPredictState(state.playerProfile, now);
                }
            });

            syncEquipmentInputsFromState();
            closeStoredOresModal();
            document.dispatchEvent(new CustomEvent('priorityListUpdated'));
        });
    }
}
