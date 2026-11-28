import { state } from '../../core/state.js';
import { getCraftPassPrelevelUpdates } from '../../domain/equipment/craftPassPrelevelDomain.js';
import { bindToggleInput } from '../common/formBindingUtils.js';
import { dom } from '../../dom/domElements.js';

function ensureCraftPassState() {
    if (!state.income) state.income = {};
    if (!state.income.craftPass) state.income.craftPass = { craftPass: false };
    return state.income.craftPass;
}

const boundCraftPassToggles = new WeakSet();

/**
 * Initializes Craft Pass input event listeners and state synchronization.
 */
export function initializeCraftPassInputs() {
    const passToggle = dom.income?.craftPass?.passToggle;
    if (!passToggle || boundCraftPassToggles.has(passToggle)) return;
    boundCraftPassToggles.add(passToggle);

    bindToggleInput(passToggle, {
        onUpdate: (checked) => {
            ensureCraftPassState().craftPass = checked;
            const updates = getCraftPassPrelevelUpdates(state.heroes, checked, state);
            for (const { heroKey, equipKey, nextLevel } of updates) {
                if (state.heroes?.[heroKey]?.equipment?.[equipKey]) {
                    state.heroes[heroKey].equipment[equipKey].level = nextLevel;
                }
            }
        }
    });
}

/**
 * Populates Craft Pass switch checked state.
 * @param {import('../../core/types.js').CraftPassIncomeState} [craftPassState]
 */
export function renderCraftPassInputs(craftPassState) {
    const passToggle = dom.income?.craftPass?.passToggle;
    if (passToggle) {
        passToggle.checked = Boolean(craftPassState?.craftPass);
    }
}
