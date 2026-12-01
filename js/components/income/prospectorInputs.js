import { oreMaxValues } from '../../data/oreConversionData.js';
import { translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';
import { handleStateUpdate } from '../../core/stateManager.js';

import { convertOres, getStepValue } from '../../domain/income/prospectorManager.js';
import { registerInputPopover } from '../../utils/inputPopoverProvider.js';
import { addValidation } from '../../utils/inputValidator.js';

import { bindToggleInput } from '../common/formBindingUtils.js';
import { dom } from '../../dom/domElements.js';
import { navigateToTab } from '../layout/tabs.js';
import { openPriorityListModal } from '../planner/priorityListModal.js';
import { getGlobalPriorityList } from '../planner/priorityListScheduler.js';
import { getRecommendedProspectorAmounts, toggleEmptyPlannerSessionMode, updateProspectorTip } from './prospectorDisplay.js';

const oreTypes = {
    shiny: 'assets/shiny_ore.png',
    glowy: 'assets/glowy_ore.png',
    starry: 'assets/starry_ore.png',
};

let hasAttachedProspectorDocClick = false;

function ensureProspectorOutsideClickListener() {
    if (hasAttachedProspectorDocClick) return;
    hasAttachedProspectorDocClick = true;
    document.addEventListener('click', (e) => {
        const target = /** @type {Node | null} */ (e.target);
        [dom.income?.prospector?.fromOre, dom.income?.prospector?.toOre].forEach((dropdownElement) => {
            if (dropdownElement && (!target || !dropdownElement.contains(target))) {
                dropdownElement.classList.remove('is-open');
                dropdownElement.setAttribute('aria-expanded', 'false');
            }
        });
    });
}

function initializeCustomDropdown(dropdownElement, whichOre) {
    const selected = dropdownElement.querySelector('.dropdown-selected');
    const options = dropdownElement.querySelector('.dropdown-options');

    dropdownElement.setAttribute('tabindex', '0');
    dropdownElement.setAttribute('role', 'combobox');
    dropdownElement.setAttribute('aria-haspopup', 'listbox');
    dropdownElement.setAttribute('aria-expanded', 'false');
    const labelKey = whichOre === 'from' ? 'views.income.prospector.fromOre' : 'views.income.prospector.toOre';
    dropdownElement.setAttribute('aria-label', translate(labelKey));

    let lastDropdownToggle = 0;
    const PROSPECTOR_DROPDOWN_COOLDOWN_MS = 400;

    selected.addEventListener('click', () => {
        const now = Date.now();
        if (now - lastDropdownToggle < PROSPECTOR_DROPDOWN_COOLDOWN_MS) {
            return;
        }
        lastDropdownToggle = now;

        dropdownElement.classList.toggle('is-open');
        dropdownElement.setAttribute('aria-expanded', dropdownElement.classList.contains('is-open') ? 'true' : 'false');
    });

    ensureProspectorOutsideClickListener();

    options.addEventListener('click', (e) => {
        const option = e.target.closest('.dropdown-option');
        if (option) {
            if (!state.income.prospector) {
                state.income.prospector = {};
            }
            const value = option.dataset.value;
            const imgSrc = oreTypes[value];
            selected.innerHTML = `<clashcalc-assets-image src="${imgSrc}" alt="${translate('entities.ores.' + value)}" size="thumbnail"></clashcalc-assets-image>`;
            dropdownElement.dataset.value = value;
            if (whichOre === 'from') {
                state.income.prospector.fromOre = value;
            } else {
                state.income.prospector.toOre = value;
            }

            if (Object.keys(state.income.prospector).length === 0) {
                delete state.income.prospector;
            }

            updateConversion();
            dropdownElement.classList.remove('is-open');
            dropdownElement.setAttribute('aria-expanded', 'false');
        }
    });

    dropdownElement.addEventListener('keydown', (e) => {
        const target = e.target;

        if (target === dropdownElement) {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                dropdownElement.classList.toggle('is-open');
                dropdownElement.setAttribute('aria-expanded', dropdownElement.classList.contains('is-open') ? 'true' : 'false');
                if (dropdownElement.classList.contains('is-open')) {
                    const firstOpt = options.querySelector('.dropdown-option');
                    if (firstOpt) {
                        setTimeout(() => firstOpt.focus(), 50);
                    }
                }
            }
        } else if (target.classList.contains('dropdown-option')) {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                target.click();
                dropdownElement.focus();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                dropdownElement.classList.remove('is-open');
                dropdownElement.setAttribute('aria-expanded', 'false');
                dropdownElement.focus();
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
                e.preventDefault();
                const next = target.nextElementSibling;
                if (next && next.classList.contains('dropdown-option')) {
                    next.focus();
                }
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
                e.preventDefault();
                const prev = target.previousElementSibling;
                if (prev && prev.classList.contains('dropdown-option')) {
                    prev.focus();
                }
            }
        }
    });
}

function updateProspectorDropdowns() {
    if (!dom.income?.prospector?.fromOre || !dom.income?.prospector?.toOre) return;

    const fromOreValue = dom.income.prospector.fromOre.dataset.value;
    let toOreValue = dom.income.prospector.toOre.dataset.value;

    // Auto-update "toOre" if it conflicts with the new "fromOre"
    if (fromOreValue === toOreValue) {
        const newToOre = Object.keys(oreTypes).find(ore => ore !== fromOreValue);
        if (newToOre && dom.income?.prospector?.toOre) {
            toOreValue = newToOre;
            dom.income.prospector.toOre.dataset.value = toOreValue;
            const selectedEl = dom.income.prospector.toOre.querySelector('.dropdown-selected');
            if (selectedEl) {
                selectedEl.innerHTML = `<clashcalc-assets-image src="${oreTypes[toOreValue]}" alt="${toOreValue}" size="thumbnail"></clashcalc-assets-image>`;
            }
        }
    }

    // Populate "fromOre" dropdown options (exclude its own current value)
    const fromOreOptions = dom.income?.prospector?.fromOre?.querySelector('.dropdown-options');
    if (fromOreOptions) {
        fromOreOptions.replaceChildren();
        Object.keys(oreTypes).forEach(ore => {
            if (ore !== fromOreValue) {
                const option = document.createElement('div');
                option.classList.add('dropdown-option');
                option.setAttribute('tabindex', '0');
                option.setAttribute('role', 'option');
                option.dataset.value = ore;
                option.innerHTML = `<clashcalc-assets-image src="${oreTypes[ore]}" alt="${translate('entities.ores.' + ore)}" size="thumbnail"></clashcalc-assets-image>`;
                fromOreOptions.appendChild(option);
            }
        });
    }

    // Populate "toOre" dropdown options (exclude fromOre value and its own current value)
    const toOreOptions = dom.income?.prospector?.toOre?.querySelector('.dropdown-options');
    if (toOreOptions) {
        toOreOptions.replaceChildren();
        Object.keys(oreTypes).forEach(ore => {
            if (ore !== fromOreValue && ore !== toOreValue) {
                const option = document.createElement('div');
                option.classList.add('dropdown-option');
                option.setAttribute('tabindex', '0');
                option.setAttribute('role', 'option');
                option.dataset.value = ore;
                option.innerHTML = `<clashcalc-assets-image src="${oreTypes[ore]}" alt="${translate('entities.ores.' + ore)}" size="thumbnail"></clashcalc-assets-image>`;
                toOreOptions.appendChild(option);
            }
        });
    }
}

function updateConversionUI() {
    if (!dom.income?.prospector?.fromOre || !dom.income?.prospector?.toOre || !dom.income?.prospector?.fromAmount || !dom.income?.prospector?.slider) return;

    updateProspectorDropdowns();

    const fromOre = dom.income.prospector.fromOre.dataset.value;
    const toOre = dom.income.prospector.toOre.dataset.value;

    let fromAmount = parseInt(dom.income.prospector.fromAmount.value, 10);
    if (isNaN(fromAmount)) fromAmount = 0;

    const newMax = oreMaxValues[fromOre];
    dom.income.prospector.fromAmount.max = newMax;
    dom.income.prospector.slider.max = newMax;
    const currentStep = getStepValue(fromOre, toOre);
    dom.income.prospector.slider.step = currentStep;
    dom.income.prospector.fromAmount.step = currentStep;

    if (fromAmount > newMax) {
        fromAmount = newMax;
        dom.income.prospector.fromAmount.value = fromAmount;
    }

    // Ensure the validation dataset is kept in sync when we programmatically change the value
    dom.income.prospector.fromAmount.dataset.lastValidValue = fromAmount;

    if (fromOre === toOre) {
        dom.income.prospector.slider.disabled = true;
        dom.income.prospector.toAmount.value = fromAmount;
        dom.income.prospector.slider.value = fromAmount;
    } else {
        dom.income.prospector.slider.disabled = false;
        const convertedAmount = convertOres(fromOre, toOre, fromAmount);
        dom.income.prospector.toAmount.value = convertedAmount;
        dom.income.prospector.slider.value = fromAmount;
    }
}

function updateConversion(isSilent = false) {
    if (!dom.income?.prospector?.fromOre || !dom.income?.prospector?.toOre || !dom.income?.prospector?.fromAmount) return;

    if (isSilent) {
        updateConversionUI();
        const fromOre = dom.income.prospector.fromOre.dataset.value;
        const toOre = dom.income.prospector.toOre.dataset.value;
        const fromAmount = parseInt(dom.income.prospector.fromAmount.value, 10) || 0;

        dom.income.prospector.fromOre.dataset.previousOre = fromOre;
        dom.income.prospector.toOre.dataset.previousOre = toOre;

        if (state.income.prospector) {
            state.income.prospector.fromOre = fromOre;
            state.income.prospector.toOre = toOre;
            state.income.prospector.fromAmount = fromAmount;
        }
        return;
    }

    handleStateUpdate(() => {
        if (!state.income.prospector) {
            state.income.prospector = {};
        }

        updateConversionUI();

        const fromOre = dom.income.prospector.fromOre.dataset.value;
        const toOre = dom.income.prospector.toOre.dataset.value;
        let fromAmount = parseInt(dom.income.prospector.fromAmount.value, 10) || 0;

        if ((dom.income.prospector.fromOre.dataset.previousOre && dom.income.prospector.fromOre.dataset.previousOre !== fromOre) || (dom.income.prospector.toOre.dataset.previousOre && dom.income.prospector.toOre.dataset.previousOre !== toOre)) {
            fromAmount = 0;
            dom.income.prospector.fromAmount.value = fromAmount;
            updateConversionUI();
        }
        dom.income.prospector.fromOre.dataset.previousOre = fromOre;
        dom.income.prospector.toOre.dataset.previousOre = toOre;

        state.income.prospector.fromOre = fromOre;
        state.income.prospector.toOre = toOre;

        if (fromAmount === 0) delete state.income.prospector.fromAmount;
        else state.income.prospector.fromAmount = fromAmount;

        if (Object.keys(state.income.prospector).length === 0) {
            delete state.income.prospector;
        }
    });
}

function updateSlider() {
    const fromAmount = parseInt(dom.income.prospector.slider.value, 10);
    dom.income.prospector.fromAmount.value = fromAmount;
    updateConversion();
}

function updateAssistedOverlay(isAssisted) {
    const overlay = dom.income.prospector.assistedOverlay;
    const wrapper = overlay?.closest('.prospector-grid-wrapper');
    if (!overlay || !wrapper) return;
    overlay.hidden = !isAssisted;
    overlay.style.display = isAssisted ? 'flex' : 'none';
    wrapper.classList.toggle('is-assisted', isAssisted);
}

/**
 * Populates and synchronizes Prospector controls, ore selection dropdowns, and conversion state.
 * @param {import('../../core/types.js').ProspectorState} [prospectorState] - Active Prospector state object.
 */
export function renderProspector(prospectorState) {
    if (!prospectorState) return;

    const goldPass = prospectorState.goldPass || false;
    const assistedConversion = prospectorState.assistedConversion !== undefined ? prospectorState.assistedConversion : true;
    const fromOre = prospectorState.fromOre || 'shiny';
    const toOre = prospectorState.toOre || 'glowy';
    const fromAmount = prospectorState.fromAmount || 0;

    if (dom.income.prospector.goldPass) {
        dom.income.prospector.goldPass.checked = goldPass;
    }

    if (dom.income.prospector.assistedConversion) {
        dom.income.prospector.assistedConversion.checked = assistedConversion;
    }

    if (dom.income.prospector.fromOre) {
        dom.income.prospector.fromOre.dataset.value = fromOre;
        const selected = dom.income.prospector.fromOre.querySelector('.dropdown-selected');
        if (selected) {
            selected.innerHTML = `<clashcalc-assets-image src="${oreTypes[fromOre]}" alt="${translate('entities.ores.' + fromOre)}" size="thumbnail"></clashcalc-assets-image>`;
        }
    }

    if (dom.income.prospector.toOre) {
        dom.income.prospector.toOre.dataset.value = toOre;
        const selected = dom.income.prospector.toOre.querySelector('.dropdown-selected');
        if (selected) {
            selected.innerHTML = `<clashcalc-assets-image src="${oreTypes[toOre]}" alt="${translate('entities.ores.' + toOre)}" size="thumbnail"></clashcalc-assets-image>`;
        }
    }

    if (dom.income.prospector.fromAmount && dom.income.prospector.fromAmount.value !== String(fromAmount)) {
        dom.income.prospector.fromAmount.value = fromAmount;
    }

    updateConversion(true);
    updateAssistedOverlay(assistedConversion);
}

/**
 * Initializes Prospector form inputs, popovers, custom dropdown events, and strategy listeners.
 */
export function initializeProspector() {
    if (!dom.income?.prospector?.fromAmount) return;

    renderProspector(state.income.prospector);

    addValidation(dom.income.prospector.fromAmount, { inputName: translate('validation.amount') });
    registerInputPopover(dom.income.prospector.fromAmount, {
        title: () => translate('views.income.prospector.fromOre'),
        min: 0,
        max: () => {
            const fromOre = dom.income.prospector.fromOre?.dataset.value || 'shiny';
            return oreMaxValues[fromOre] || 2000;
        },
        showRecommended: false,
        customButtons: () => {
            const fromOre = dom.income.prospector.fromOre?.dataset.value || 'shiny';
            const toOre = dom.income.prospector.toOre?.dataset.value || 'glowy';
            const { preferred, fallback, exceeds } = getRecommendedProspectorAmounts(fromOre, toOre);

            if (preferred <= 0) {
                return [];
            }

            if (exceeds) {
                return [
                    {
                        label: () => `${translate('validation.recommended')} (${translate('views.income.prospector.tips.preferred')} <clashcalc-assets-svg name="warning" width="14" height="14" class="prospector-warning-icon"></clashcalc-assets-svg>)`,
                        value: preferred,
                        className: 'exceeded-color',
                        clickToFill: true
                    },
                    {
                        label: () => `${translate('validation.recommended')} (${translate('views.income.prospector.tips.fallback')})`,
                        value: fallback,
                        className: 'match-color',
                        clickToFill: true
                    }
                ];
            } else {
                return [
                    {
                        label: () => translate('validation.recommended'),
                        value: preferred,
                        clickToFill: true
                    }
                ];
            }
        },
        clickToFill: {
            min: true,
            max: true
        }
    });

    initializeCustomDropdown(dom.income.prospector.fromOre, 'from');
    initializeCustomDropdown(dom.income.prospector.toOre, 'to');

    dom.income.prospector.fromAmount.addEventListener('input', () => updateConversion());
    dom.income.prospector.fromAmount.addEventListener('change', (e) => {
        const fromOre = dom.income.prospector.fromOre.dataset.value;
        const toOre = dom.income.prospector.toOre.dataset.value;
        const step = getStepValue(fromOre, toOre);
        let value = parseInt(e.target.value, 10);
        if (!isNaN(value) && step > 1) {
            value = Math.round(value / step) * step;
            handleStateUpdate(() => {
                if (!state.income.prospector) state.income.prospector = { fromOre: 'shiny', toOre: 'glowy' };
                state.income.prospector.fromAmount = value;
                dom.income.prospector.fromAmount.value = value;
            });
            updateConversion();
        }
    });
    dom.income.prospector.slider.addEventListener('input', () => updateSlider());

    bindToggleInput(dom.income.prospector.goldPass, {
        onUpdate: (checked) => {
            if (!state.income.prospector) state.income.prospector = { fromOre: 'shiny', toOre: 'glowy' };
            state.income.prospector.goldPass = checked;
        }
    });

    bindToggleInput(dom.income.prospector.assistedConversion, {
        onUpdate: (checked) => {
            if (!state.income.prospector) state.income.prospector = { fromOre: 'shiny', toOre: 'glowy' };
            state.income.prospector.assistedConversion = checked;
        },
        afterUpdate: (checked) => {
            updateAssistedOverlay(checked);
        }
    });

    const card = document.getElementById('orecalc-income-prospector-card');
    if (card) {
        card.addEventListener('click', (e) => {
            const link = /** @type {HTMLElement} */ (e.target)?.closest?.('.prospector-priority-btn');
            if (link) {
                e.preventDefault();
                navigateToTab('planner');
                setTimeout(() => openPriorityListModal(), 50);
            }
        });
    }

    const tipContainer = document.getElementById('inc-prospector-tip-container');
    if (tipContainer) {
        tipContainer.addEventListener('click', (e) => {
            const target = /** @type {HTMLElement | null} */ (e.target);
            if (!target || target.closest('.info-btn, [data-info]')) return;
            const badge = target.closest('.prospector-rec-badge');
            if (badge) {
                const section = badge.closest('.prospector-rec-section');
                if (section && section.dataset.cardType === 'overall') {
                    const listObj = getGlobalPriorityList();
                    const listEmpty = !listObj.globalPriorityList || listObj.globalPriorityList.length === 0;
                    if (listEmpty) {
                        toggleEmptyPlannerSessionMode();
                        updateProspectorTip();
                    } else {
                        const currentMode = state.income.prospector?.strategyMode !== undefined ? state.income.prospector.strategyMode : 1;
                        const nextMode = currentMode === 0 ? 1 : 0;
                        handleStateUpdate(() => {
                            if (!state.income.prospector) state.income.prospector = { fromOre: 'shiny', toOre: 'glowy' };
                            state.income.prospector.strategyMode = nextMode;
                        });
                    }
                }
            }
        });
    }

    updateConversion(true); // Initial call to sync UI
}
