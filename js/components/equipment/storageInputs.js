import { ORE_TYPES, STORAGE_LIMITS } from '../../core/constants.js';
import { translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';
import { handleStateUpdate } from '../../core/stateManager.js';
import {
    createInitialAutoPredictState,
    evaluateAutoPredictEligibility
} from '../../domain/equipment/storedOresPredictionDomain.js';

import { disableAutoPredict, openAutoPredictSetupModal } from '../common/autoPredictSetupModal.js';
import { bindNumericInput } from '../common/formBindingUtils.js';
import { dom } from '../../dom/domElements.js';
import { buildStorageInputPopoverOptions } from '../common/storageControlsHelper.js';

/**
 * Initializes stored ores numeric input listeners, overflow switch, and Auto Predict controls.
 */
export function initializeStorageInputs() {
    const allowOverflowSwitch = dom.equipment?.allowOverflowToggle;
    if (allowOverflowSwitch) {
        allowOverflowSwitch.checked = Boolean(state.storedOres?.allowOverflow);
        allowOverflowSwitch.addEventListener('change', () => {
            const allow = Boolean(allowOverflowSwitch.checked);
            handleStateUpdate(() => {
                state.storedOres.allowOverflow = allow;
                if (!allow) {
                    for (const ore of ORE_TYPES) {
                        const val = Number(state.storedOres[ore]) || 0;
                        if (val > STORAGE_LIMITS[ore]) {
                            state.storedOres[ore] = STORAGE_LIMITS[ore];
                        }
                    }
                }
            });
        });
    }

    const autoPredictSwitch = /** @type {HTMLInputElement | null} */ (dom.equipment?.autoPredictSwitch);
    if (autoPredictSwitch) {
        autoPredictSwitch.addEventListener('change', () => {
            if (autoPredictSwitch.checked) {
                const eligibility = evaluateAutoPredictEligibility(state);
                if (!eligibility.eligible) {
                    autoPredictSwitch.checked = false;
                    return;
                }
                openAutoPredictSetupModal({
                    isEditMode: false,
                    onCancel: () => {
                        autoPredictSwitch.checked = Boolean(state.storedOres?.autoPredict);
                    }
                });
            } else {
                disableAutoPredict();
            }
        });
    }

    const storageNoteEl = dom.equipment?.storageAutoPredictNote;
    if (storageNoteEl) {
        storageNoteEl.addEventListener('click', (e) => {
            const btn = /** @type {HTMLElement | null} */ (e.target)?.closest?.('[data-action="open-auto-predict-setup"]');
            if (!btn) return;
            const isSetup = btn.getAttribute('data-mode') === 'setup';
            if (isSetup && !evaluateAutoPredictEligibility(state).eligible) return;
            openAutoPredictSetupModal({ isEditMode: !isSetup });
        });
    }

    ORE_TYPES.forEach(oreType => {
        const input = dom.equipment?.storage?.quantity?.[oreType];
        if (!input) return;

        bindNumericInput(input, {
            inputName: translate(`entities.ores.${oreType}`),
            popover: buildStorageInputPopoverOptions(oreType, () => Boolean(state.storedOres?.allowOverflow)),
            onUpdate: (value) => {
                const now = Date.now();
                state.storedOres[oreType] = value;
                if (!state.storedOres.lastUpdated || state.storedOres.lastUpdated <= now) {
                    state.storedOres.lastUpdated = now;
                }
                if (state.storedOres.autoPredict && evaluateAutoPredictEligibility(state).eligible) {
                    state.storedOres.autoPredictState = createInitialAutoPredictState(state.playerProfile, now);
                }
            }
        });
    });
}
