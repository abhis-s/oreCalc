import { state } from '../../core/state.js';
import { handleStateUpdate } from '../../core/stateManager.js';
import { hydrateTemplate } from '../../dom/domElements.js';
import { updateUIWithTranslations } from '../../i18n/uiTranslator.js';
import { addValidation } from '../../utils/inputValidator.js';
import { toKebabCase } from '../../utils/stringUtils.js';

import {
    closeCreateCustomChipsModal,
    prefillModalInputs,
    resetAndShowCreateCustomChipsModal,
    updatePerChipRewardsPreview
} from './createCustomChipsModalDisplay.js';
import { parseCustomChipFormData } from './customChipFormParsers.js';
import {
    initializeModalCustomDropdown,
    registerCustomChipsPopovers
} from './customChipPopoversManager.js';
import { renderIncomeChips } from './incomeChipsDisplay.js';

const boundCustomChipElements = new WeakSet();
const enhancedCustomChipModals = new WeakSet();

/**
 * Attaches numeric validation and interactive input popovers across custom chip form sections once.
 * @param {HTMLElement | null} modal
 */
function ensureCustomChipInputsEnhanced(modal) {
    if (!modal || !modal.isConnected || enhancedCustomChipModals.has(modal)) return;
    enhancedCustomChipModals.add(modal);

    const numberInputs = modal.querySelectorAll('input[type="number"]');
    numberInputs.forEach(input => {
        addValidation(input, { inputName: input.id });
    });

    registerCustomChipsPopovers();
}

/**
 * Synchronizes Prospector UI elements and initial dropdown comboboxes.
 */
function syncProspectorUI() {
    const fromDropdown = document.getElementById('custom-chip-prospector-from-ore');
    const toDropdown = document.getElementById('custom-chip-prospector-to-ore');

    if (fromDropdown && !boundCustomChipElements.has(fromDropdown)) {
        boundCustomChipElements.add(fromDropdown);
        initializeModalCustomDropdown(fromDropdown, 'from');
    }
    if (toDropdown && !boundCustomChipElements.has(toDropdown)) {
        boundCustomChipElements.add(toDropdown);
        initializeModalCustomDropdown(toDropdown, 'to');
    }

    prefillModalInputs('prospector');
}

/**
 * Initializes all event listeners, popover registrations, and save operations for custom chip creation.
 */
function initializeCreateCustomChipsModalListeners() {
    const modal = document.getElementById('create-custom-chips-modal');
    if (!modal || boundCustomChipElements.has(modal)) return;
    boundCustomChipElements.add(modal);

    const typeSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-chip-type-select'));
    const dynamicInputsContainer = document.getElementById('custom-chip-dynamic-inputs');

    if (typeSelect) {
        typeSelect.addEventListener('change', (e) => {
            ensureCustomChipInputsEnhanced(modal);
            const target = /** @type {HTMLSelectElement} */ (e.target);
            const selectedType = target.value;
            const sections = modal.querySelectorAll('.custom-chip-section');
            sections.forEach(sec => {
                const htmlSec = /** @type {HTMLElement} */ (sec);
                htmlSec.hidden = true;
                htmlSec.style.display = '';
            });

            if (selectedType) {
                if (dynamicInputsContainer) {
                    dynamicInputsContainer.hidden = false;
                    dynamicInputsContainer.style.display = '';
                }
                const activeSection = document.getElementById(`custom-chip-section-${toKebabCase(selectedType)}`);
                if (activeSection) {
                    activeSection.hidden = false;
                    activeSection.style.display = '';
                }
                if (selectedType === 'prospector') {
                    syncProspectorUI();
                } else {
                    prefillModalInputs(selectedType);
                }
            } else if (dynamicInputsContainer) {
                dynamicInputsContainer.hidden = true;
                dynamicInputsContainer.style.display = '';
            }
            updatePerChipRewardsPreview();
        });
    }

    const previewTriggers = [
        'custom-chip-star-bonus-multiplier',
        'custom-chip-clan-war-result',
        'custom-chip-clan-war-shiny',
        'custom-chip-clan-war-glowy',
        'custom-chip-clan-war-starry',
        'custom-chip-cwl-result',
        'custom-chip-cwl-shiny',
        'custom-chip-cwl-glowy',
        'custom-chip-cwl-starry',
        'custom-chip-prospector-from-amount',
        'custom-chip-prospector-to-amount'
    ];

    previewTriggers.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            const eventType = el.tagName === 'SELECT' ? 'change' : 'input';
            el.addEventListener(eventType, updatePerChipRewardsPreview);
        }
    });

    const closeBtn = document.getElementById('close-create-custom-chips-modal-btn');
    const cancelBtn = document.getElementById('cancel-create-custom-chips-modal-btn') || document.getElementById('cancel-create-custom-chips-btn');
    const saveBtn = document.getElementById('save-create-custom-chips-modal-btn') || document.getElementById('save-create-custom-chips-btn');

    if (closeBtn) closeBtn.addEventListener('click', closeCreateCustomChipsModal);
    if (cancelBtn) {
        cancelBtn.addEventListener('click', () => {
            closeCreateCustomChipsModal();
        });
    }
    if (saveBtn) {
        saveBtn.addEventListener('click', async () => {
            if (!typeSelect) return;
            const selectedType = typeSelect.value;
            if (!selectedType) return;

            const customChips = state.planner.calendar.customChips || [];
            const parseResult = await parseCustomChipFormData(selectedType, state, customChips);
            if (!parseResult) return;

            const { count, chipData } = parseResult;

            handleStateUpdate(() => {
                for (let i = 0; i < count; i++) {
                    const shortId = Math.random().toString(36).substring(2, 7);
                    const newId = `custom-${chipData.type}-${shortId}-${i}`;
                    const finalChipData = { ...chipData, instance: i + 1, id: newId };
                    customChips.push(finalChipData);
                }
                state.planner.calendar.customChips = customChips;
            });

            closeCreateCustomChipsModal();
            if (state.planner?.calendar?.view?.month) {
                renderIncomeChips(parseInt(state.planner.calendar.view.month.split('-')[0], 10), parseInt(state.planner.calendar.view.month.split('-')[1], 10) - 1);
            }
        });
    }
}

/**
 * Lazily hydrates, localizes, binds, and displays the Create Custom Chips modal dialog.
 */
export function openCreateCustomChipsModal() {
    const modal = document.getElementById('create-custom-chips-modal');
    if (!modal) return;
    if (hydrateTemplate(modal, 'create-custom-chips-modal-template')) {
        updateUIWithTranslations(true, { dispatchLanguageChanged: false, root: modal });
    }
    initializeCreateCustomChipsModalListeners();
    resetAndShowCreateCustomChipsModal();

    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
            setTimeout(() => ensureCustomChipInputsEnhanced(modal), 0);
        });
    } else {
        ensureCustomChipInputsEnhanced(modal);
    }
}
