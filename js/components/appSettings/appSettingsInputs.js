import { state } from '../../core/state.js';
import { handleStateUpdate } from '../../core/stateManager.js';
import { areAllReleasedEquipmentMaxed, resolveEquipmentLevelMode } from '../../domain/equipment/equipmentProgressDomain.js';
import { isDefaultOrGuestPlayer } from '../../domain/income/heroJourneyLevels.js';

import { populateDropdowns } from './appSettingsDisplay.js';
import { syncLevelModeControlDisplay } from '../equipment/heroCardDisplay.js';
import { initializeSettingsAppearance } from './settingsAppearanceInputs.js';
import { initializeSettingsAccount } from './settingsAccountInputs.js';
import { initializeAuthModal } from '../auth/authModalInputs.js';
import { initializeSettingsPricing } from './settingsPricingInputs.js';
import { dom } from '../../dom/domElements.js';
import { initAppSettings } from '../common/appSettingsManager.js';

/** @type {WeakSet<Element>} */
const boundEquipmentSettingControls = new WeakSet();

/**
 * Binds and synchronizes equipment view filter toggles and empty-state reset button inside the Equipment tab.
 */
export function initializeEquipmentSettingControls() {
    const levelModeControl = /** @type {HTMLElement|null} */ (dom.equipment?.levelModeControl);
    if (levelModeControl) {
        syncLevelModeControlDisplay(state.uiSettings, state.heroes);

        if (!boundEquipmentSettingControls.has(levelModeControl)) {
            boundEquipmentSettingControls.add(levelModeControl);

            const applyLevelModeSelection = (targetMode) => {
                if (targetMode !== 'readonly' && targetMode !== 'button' && targetMode !== 'input') return;
                const isSynced = !isDefaultOrGuestPlayer(state);
                const allEquipmentMaxed = areAllReleasedEquipmentMaxed(state.heroes);
                if (!isSynced && targetMode === 'readonly') return;
                if (isSynced && allEquipmentMaxed && targetMode === 'button') return;
                const currentMode = resolveEquipmentLevelMode(state.uiSettings, isSynced, allEquipmentMaxed);
                if (currentMode === targetMode) return;

                const nextStoredMode = (!isSynced && targetMode === 'button') ? 'readonly' : targetMode;
                handleStateUpdate(() => {
                    state.uiSettings.equipmentLevelMode = nextStoredMode;
                    delete state.uiSettings.enableLevelInput;
                }, false, { preferencesOnly: true });
            };

            levelModeControl.addEventListener('click', (e) => {
                const btn = /** @type {HTMLButtonElement | null} */ (/** @type {HTMLElement | null} */ (e.target)?.closest?.('.segmented-btn[data-level-mode]'));
                if (!btn || btn.hidden) return;
                applyLevelModeSelection(btn.dataset.levelMode);
            });

            levelModeControl.addEventListener('keydown', (e) => {
                const radioBtns = Array.from(levelModeControl.querySelectorAll('.segmented-btn[data-level-mode]'))
                    .map(el => /** @type {HTMLButtonElement} */ (el))
                    .filter(el => !el.hidden);
                if (radioBtns.length === 0) return;

                const activeTarget = /** @type {HTMLButtonElement | null} */ (/** @type {HTMLElement | null} */ (e.target)?.closest?.('.segmented-btn[data-level-mode]'));
                const currentIndex = activeTarget ? radioBtns.indexOf(activeTarget) : radioBtns.findIndex(b => b.classList.contains('is-active'));
                if (currentIndex === -1) return;

                let nextIndex = -1;
                if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                    nextIndex = (currentIndex + 1) % radioBtns.length;
                } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                    nextIndex = (currentIndex - 1 + radioBtns.length) % radioBtns.length;
                } else if (e.key === 'Home') {
                    nextIndex = 0;
                } else if (e.key === 'End') {
                    nextIndex = radioBtns.length - 1;
                }
                if (nextIndex === -1) return;

                e.preventDefault();
                const nextBtn = radioBtns[nextIndex];
                nextBtn.focus();
                applyLevelModeSelection(nextBtn.dataset.levelMode);
            });
        }
    }

    const hideMaxedToggle = /** @type {HTMLInputElement|null} */ (dom.equipment?.hideMaxedToggle);
    if (hideMaxedToggle) {
        hideMaxedToggle.checked = state.uiSettings.hideMaxedEquipment;

        if (!boundEquipmentSettingControls.has(hideMaxedToggle)) {
            boundEquipmentSettingControls.add(hideMaxedToggle);
            hideMaxedToggle.addEventListener('change', (e) => {
                const updateState = () => {
                    state.uiSettings.hideMaxedEquipment = /** @type {HTMLInputElement} */ (e.target).checked;
                };
                if (typeof document.startViewTransition === 'function' && !document.hidden) {
                    try {
                        const transition = document.startViewTransition(() => {
                            window.__FORCE_SYNC_RENDER__ = true;
                            try {
                                handleStateUpdate(updateState, false, { preferencesOnly: true });
                            } finally {
                                window.__FORCE_SYNC_RENDER__ = false;
                            }
                        });
                        transition?.ready?.catch(() => {});
                        transition?.finished?.catch(() => {});
                    } catch (_) {
                        handleStateUpdate(updateState, false, { preferencesOnly: true });
                    }
                } else {
                    handleStateUpdate(updateState, false, { preferencesOnly: true });
                }
            });
        }
    }

    const emptyShowMaxedBtn = /** @type {HTMLButtonElement|null} */ (dom.equipment?.emptyShowMaxedBtn);
    if (emptyShowMaxedBtn && !boundEquipmentSettingControls.has(emptyShowMaxedBtn)) {
        boundEquipmentSettingControls.add(emptyShowMaxedBtn);
        emptyShowMaxedBtn.addEventListener('click', () => {
            const currentHideMaxedToggle = /** @type {HTMLInputElement|null} */ (dom.equipment?.hideMaxedToggle);
            if (currentHideMaxedToggle) currentHideMaxedToggle.checked = false;
            handleStateUpdate(() => {
                state.uiSettings.hideMaxedEquipment = false;
            }, false, { preferencesOnly: true });
        });
    }

    const hideLockedToggle = /** @type {HTMLInputElement|null} */ (dom.equipment?.hideLockedToggle);
    if (hideLockedToggle) {
        hideLockedToggle.checked = state.uiSettings.hideLockedEquipment;

        if (!boundEquipmentSettingControls.has(hideLockedToggle)) {
            boundEquipmentSettingControls.add(hideLockedToggle);
            hideLockedToggle.addEventListener('change', (e) => {
                const updateState = () => {
                    state.uiSettings.hideLockedEquipment = /** @type {HTMLInputElement} */ (e.target).checked;
                };
                if (typeof document.startViewTransition === 'function' && !document.hidden) {
                    try {
                        const transition = document.startViewTransition(() => {
                            window.__FORCE_SYNC_RENDER__ = true;
                            try {
                                handleStateUpdate(updateState, false, { preferencesOnly: true });
                            } finally {
                                window.__FORCE_SYNC_RENDER__ = false;
                            }
                        });
                        transition?.ready?.catch(() => {});
                        transition?.finished?.catch(() => {});
                    } catch (_) {
                        handleStateUpdate(updateState, false, { preferencesOnly: true });
                    }
                } else {
                    handleStateUpdate(updateState, false, { preferencesOnly: true });
                }
            });
        }
    }
}

/**
 * Initializes all application settings subsystems and event listeners idempotently.
 */
export function initializeAppSettings() {
    initAppSettings();
    populateDropdowns();
    initializeSettingsAccount({
        settingsItems: ['cardLayout']
    });
    initializeAuthModal();

    initializeSettingsAppearance();
    initializeSettingsPricing();
    initializeEquipmentSettingControls();
}
