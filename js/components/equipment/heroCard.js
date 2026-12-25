import { getEquipmentMaxLevel } from '../../data/equipmentCommonData.js';
import { heroData } from '../../data/heroData.js';
import { translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';
import { handleStateUpdate } from '../../core/stateManager.js';
import {
    getActiveCustomComingSoon,
    withoutComingSoonEquipment
} from '../../domain/equipment/comingSoonEquipmentDomain.js';
import { areAllReleasedEquipmentMaxed, resolveEquipmentLevelMode } from '../../domain/equipment/equipmentProgressDomain.js';
import { isDefaultOrGuestPlayer } from '../../domain/income/heroJourneyLevels.js';

import { registerInputPopover } from '../../utils/inputPopoverProvider.js';
import { addValidation } from '../../utils/inputValidator.js';
import { cleanupUpgradePlan, reindexGlobalPriority } from '../../utils/plannerUtils.js';

import { createHeroCard } from '../common/heroDisplayFactory.js';
import { dom } from '../../dom/domElements.js';
import { initializeEquipmentDetailsModal, openEquipmentDetailsModal } from './equipmentDetailsModalInputs.js';
import { initializeEquipmentEconomyNotice } from './equipmentEconomyNotice.js';
import { openAddComingSoonModal } from './addComingSoonModal.js';
import { getEquipLevel } from './equipmentDetailsModalData.js';
import { refreshLayout } from '../../ui/cardLayoutManager.js';
import { showConfirm } from '../../ui/noticeModal.js';

const temporarilyVisibleMaxed = new Set();
const activeTimeouts = new Map();
const boundHeroContainers = new WeakSet();
const boundComingSoonSwitches = new WeakSet();
const boundEmptyComingSoonButtons = new WeakSet();

/**
 * Marks an equipment item as manually maxed to preserve visibility for a 5-second grace period.
 *
 * @param {string} heroName
 * @param {string} equipName
 */
function markEquipmentManuallyMaxed(heroName, equipName) {
    const key = `${heroName}|${equipName}`;
    temporarilyVisibleMaxed.add(key);

    if (activeTimeouts.has(key)) {
        clearTimeout(activeTimeouts.get(key));
    }

    const timeoutId = setTimeout(() => {
        temporarilyVisibleMaxed.delete(key);
        activeTimeouts.delete(key);
        handleStateUpdate(() => {});
    }, 5000);

    activeTimeouts.set(key, timeoutId);
}

/**
 * Checks whether an equipment item is temporarily visible within the maxed grace period.
 *
 * @param {string} heroName
 * @param {string} equipName
 * @returns {boolean}
 */
export function isEquipmentTemporarilyVisible(heroName, equipName) {
    return temporarilyVisibleMaxed.has(`${heroName}|${equipName}`);
}

/**
 * Clears the temporary visibility state for an equipment item.
 *
 * @param {string} heroName
 * @param {string} equipName
 */
export function clearEquipmentTemporarilyVisible(heroName, equipName) {
    const key = `${heroName}|${equipName}`;
    temporarilyVisibleMaxed.delete(key);
    if (activeTimeouts.has(key)) {
        clearTimeout(activeTimeouts.get(key));
        activeTimeouts.delete(key);
    }
}

/**
 * Reveals an equipment item temporarily even if hidden by maxed or locked filter.
 * @param {string} heroName
 * @param {string} equipName
 */
export function revealEquipmentTemporarily(heroName, equipName) {
    markEquipmentManuallyMaxed(heroName, equipName);
    handleStateUpdate(() => {});
}

/**
 * Prompts user confirmation to remove custom Coming Soon equipment and deletes it from state upon confirmation.
 *
 * @param {string} heroLookup
 * @param {string} [heroName]
 */
function triggerDeleteComingSoon(heroLookup, heroName) {
    const heroDisplayName = translate(`entities.heroes.${heroLookup}`) || heroName || heroLookup;
    const confirmMsg = translate('views.equipment.confirmRemoveEquipment', {
        name: translate('views.equipment.comingSoon') || 'Coming Soon',
        hero: heroDisplayName
    });
    const comingSoonSwitch = /** @type {HTMLInputElement|null} */ (dom.equipment?.comingSoonSwitch);
    showConfirm(confirmMsg, 'actions.delete', 'actions.delete', 'actions.cancel').then(confirmed => {
        if (confirmed) {
            handleStateUpdate(() => {
                const keys = [heroLookup, heroName].filter(Boolean);
                for (const hk of keys) {
                    if (state.heroes[hk]?.equipment) {
                        state.heroes[hk].equipment = withoutComingSoonEquipment(state.heroes[hk]).equipment;
                    }
                }
                reindexGlobalPriority();
            });
            initializeHeroCards(state.heroes, state.uiSettings, state.planner);
        }
        comingSoonSwitch?.focus();
    });
}

/**
 * Initializes Hero Cards into DOM and attaches input popovers, validation, and action events.
 *
 * @param {Record<string, any>} heroesState
 * @param {Object} [uiSettings]
 * @param {Object} [plannerMaxLevels]
 * @param {any} [scope=null] - Optional route lifecycle scope for keyboard listeners.
 */
export function initializeHeroCards(heroesState, uiSettings, plannerMaxLevels, scope = null) {
    initializeEquipmentDetailsModal(scope);
    initializeEquipmentEconomyNotice();
    scope?.track?.(() => {
        for (const timeoutId of activeTimeouts.values()) {
            clearTimeout(timeoutId);
        }
        activeTimeouts.clear();
        temporarilyVisibleMaxed.clear();
    });

    const container = dom.equipment.heroesContainer;
    if (!container) return;

    container.replaceChildren();
    const activeSoon = getActiveCustomComingSoon(heroesState);
    container.dataset.comingSoonSig = activeSoon ? `${activeSoon.heroKey}:${activeSoon.item.type}:${activeSoon.item.releaseMonth || ''}` : '';
    let heroKeys = Object.keys(heroData);
    if (uiSettings?.heroOrder) {
        const savedOrder = uiSettings.heroOrder;
        heroKeys.sort((a, b) => {
            const nameA = heroData[a]?.name || a;
            const nameB = heroData[b]?.name || b;
            const idxA = savedOrder.indexOf(nameA);
            const idxB = savedOrder.indexOf(nameB);
            if (idxA === -1 && idxB === -1) return 0;
            if (idxA === -1) return 1;
            if (idxB === -1) return -1;
            return idxA - idxB;
        });
    }

    const isSynced = !isDefaultOrGuestPlayer(state);
    const allEquipmentMaxed = areAllReleasedEquipmentMaxed(heroesState);
    for (const heroKey of heroKeys) {
        const hero = heroData[heroKey];
        const heroDisplayName = hero?.name || heroData[heroKey]?.name || heroKey;
        const heroState = heroesState[heroDisplayName] || heroesState[heroKey] || { equipment: {} };

        const card = createHeroCard({
            hero,
            heroState,
            heroKey,
            mode: 'interactive',
            plannerState: plannerMaxLevels,
            uiSettings,
            isSynced,
            allEquipmentMaxed
        });
        container.appendChild(card);
    }

    // Refresh dynamic layout ordering & drag handles
    refreshLayout('equipment-left');

    container.querySelectorAll('input[type="number"]').forEach(input => {
        const numberInput = /** @type {HTMLInputElement} */ (input);
        addValidation(numberInput, { inputName: translate('validation.level') });

        const resolveEquipInputContext = (inputElement) => {
            const heroCard = /** @type {HTMLElement | null} */ (inputElement.closest('.hero-card'));
            const heroLookup = heroCard?.dataset.heroKey || heroCard?.dataset.heroName;
            const equipItem = /** @type {HTMLElement | null} */ (inputElement.closest('.equipment-item'));
            const equipLookup = equipItem?.dataset.equipKey || equipItem?.dataset.equipName;
            const equipType = equipItem?.dataset.equipType;
            const maxLevel = equipType ? getEquipmentMaxLevel(equipType) : (Number(inputElement.max) || 18);
            const equipState = (heroLookup && equipLookup) ? state.heroes[heroLookup]?.equipment?.[equipLookup] : null;
            const stateLevel = Number(equipState?.level) || 1;
            const inputLevel = parseInt(inputElement.value, 10);
            const isMaxed = stateLevel >= maxLevel || (Number.isFinite(inputLevel) && inputLevel >= maxLevel);
            return { heroLookup, equipLookup, equipState, maxLevel, isMaxed };
        };

        const getCustomButtons = () => {
            const ctx = resolveEquipInputContext(numberInput);
            if (ctx.isMaxed) return [];

            return [
                {
                    hotkey: 'd',
                    label: () => {
                        const inner = resolveEquipInputContext(numberInput);
                        const isChecked = inner.equipState ? (inner.equipState.checked !== false) : true;
                        return isChecked ? translate('actions.disable') : translate('actions.enable');
                    },
                    clickToFill: false,
                    className: () => {
                        const inner = resolveEquipInputContext(numberInput);
                        const isChecked = inner.equipState ? (inner.equipState.checked !== false) : true;
                        return isChecked ? 'popover-btn-disable' : 'popover-btn-enable';
                    },
                    action: (inputElement) => {
                        const inner = resolveEquipInputContext(inputElement);
                        if (!inner.heroLookup || !inner.equipLookup) return;

                        handleStateUpdate(() => {
                            if (!state.heroes[inner.heroLookup]) state.heroes[inner.heroLookup] = { equipment: {} };
                            if (!state.heroes[inner.heroLookup].equipment[inner.equipLookup]) state.heroes[inner.heroLookup].equipment[inner.equipLookup] = {};

                            if (inner.isMaxed) {
                                state.heroes[inner.heroLookup].equipment[inner.equipLookup].checked = true;
                                return;
                            }

                            const currentlyChecked = state.heroes[inner.heroLookup].equipment[inner.equipLookup].checked !== false;
                            state.heroes[inner.heroLookup].equipment[inner.equipLookup].checked = !currentlyChecked;
                        });
                    }
                }
            ];
        };

        registerInputPopover(numberInput, {
            title: () => translate('validation.level'),
            showRange: true,
            showRecommended: () => {
                const equipItem = /** @type {HTMLElement | null} */ (numberInput.closest('.equipment-item'));
                const equipName = equipItem?.dataset.equipName;
                return Boolean(equipName && state.playerProfile?.ownedEquipment?.[equipName] !== undefined);
            },
            recommendedLabel: () => translate('actions.reset'),
            recommended: () => {
                const equipItem = /** @type {HTMLElement | null} */ (numberInput.closest('.equipment-item'));
                const equipName = equipItem?.dataset.equipName;
                return equipName ? state.playerProfile?.ownedEquipment?.[equipName] : undefined;
            },
            customButtons: getCustomButtons,
            clickToFill: {
                min: false,
                max: false,
                recommended: true
            }
        });
    });

    const comingSoonSwitch = /** @type {HTMLInputElement|null} */ (dom.equipment?.comingSoonSwitch);
    const emptyAddComingSoonBtn = /** @type {HTMLButtonElement|null} */ (dom.equipment?.emptyAddComingSoonBtn);
    if (comingSoonSwitch && !boundComingSoonSwitches.has(comingSoonSwitch)) {
        boundComingSoonSwitches.add(comingSoonSwitch);
        comingSoonSwitch.addEventListener('change', () => {
            const activeSoon = getActiveCustomComingSoon(state.heroes);
            if (comingSoonSwitch.checked) {
                if (activeSoon) return;
                openAddComingSoonModal(
                    () => {
                        initializeHeroCards(state.heroes, state.uiSettings, state.planner);
                        comingSoonSwitch?.focus();
                    },
                    'barbarianKing',
                    () => {
                        const stillActive = getActiveCustomComingSoon(state.heroes);
                        comingSoonSwitch.checked = Boolean(stillActive);
                        comingSoonSwitch?.focus();
                    }
                );
            } else {
                if (!activeSoon) {
                    comingSoonSwitch.checked = false;
                    comingSoonSwitch?.focus();
                    return;
                }
                const heroLookup = activeSoon.heroKey;
                const heroDisplayName = translate(`entities.heroes.${activeSoon.heroKey}`) || activeSoon.heroName;
                const confirmMsg = translate('views.equipment.confirmRemoveEquipment', {
                    name: translate('views.equipment.comingSoon') || 'Coming Soon',
                    hero: heroDisplayName
                });
                showConfirm(confirmMsg, 'actions.delete', 'actions.delete', 'actions.cancel').then(confirmed => {
                    if (confirmed) {
                        handleStateUpdate(() => {
                            const keys = [heroLookup, activeSoon.heroName].filter(Boolean);
                            for (const hk of keys) {
                                if (state.heroes[hk]?.equipment) {
                                    state.heroes[hk].equipment = withoutComingSoonEquipment(state.heroes[hk]).equipment;
                                }
                            }
                            reindexGlobalPriority();
                        });
                        initializeHeroCards(state.heroes, state.uiSettings, state.planner);
                    } else {
                        comingSoonSwitch.checked = true;
                    }
                    comingSoonSwitch?.focus();
                });
            }
        });
    }
    if (emptyAddComingSoonBtn && !boundEmptyComingSoonButtons.has(emptyAddComingSoonBtn)) {
        boundEmptyComingSoonButtons.add(emptyAddComingSoonBtn);
        emptyAddComingSoonBtn.addEventListener('click', () => {
            openAddComingSoonModal(
                () => {
                    initializeHeroCards(state.heroes, state.uiSettings, state.planner);
                    dom.equipment?.comingSoonSwitch?.focus();
                },
                'barbarianKing',
                () => {
                    dom.equipment?.comingSoonSwitch?.focus();
                }
            );
        });
    }

    if (boundHeroContainers.has(container)) return;
    boundHeroContainers.add(container);

    container.addEventListener('click', (event) => {
        const target = /** @type {HTMLElement | null} */ (event.target);
        if (!target) return;

        const deleteActionBtn = /** @type {HTMLElement | null} */ (target.closest('[data-action="delete-coming-soon"]'));
        if (deleteActionBtn) {
            const heroCard = /** @type {HTMLElement | null} */ (deleteActionBtn.closest('.hero-card'));
            const heroLookup = heroCard?.dataset.heroKey || heroCard?.dataset.heroName;
            const heroName = heroCard?.dataset.heroName;
            if (heroLookup) {
                triggerDeleteComingSoon(heroLookup, heroName);
            }
            return;
        }

        const equipClickable = target.closest('.equipment-image, .equipment-name label');
        if (equipClickable) {
            const equipItem = /** @type {HTMLElement | null} */ (equipClickable.closest('.equipment-item'));
            if (equipItem?.classList.contains('is-custom-coming-soon')) {
                return;
            }
            const heroCard = /** @type {HTMLElement | null} */ (equipClickable.closest('.hero-card'));
            const equipKey = equipItem ? (equipItem.dataset.equipKey || equipItem.dataset.equipName) : null;
            const equipName = equipItem ? equipItem.dataset.equipName : null;
            const heroKey = heroCard ? (heroCard.dataset.heroKey || heroCard.dataset.heroName) : null;
            const heroName = heroCard ? heroCard.dataset.heroName : null;

            if (equipKey) {
                const heroStateObj = (heroKey && state.heroes[heroKey]) || (heroName && state.heroes[heroName]);
                const currentLevel = heroStateObj?.equipment?.[equipName]?.level || heroStateObj?.equipment?.[equipKey]?.level || getEquipLevel(equipKey, heroName, heroKey);
                openEquipmentDetailsModal(equipKey, currentLevel);
            }
            return;
        }

        const actionElement = /** @type {HTMLElement | null} */ (target.closest('[data-action]'));
        if (!actionElement) return;

        const action = actionElement.dataset.action;
        const heroCard = /** @type {HTMLElement | null} */ (actionElement.closest('.hero-card'));
        if (!heroCard) return;
        const heroLookup = heroCard.dataset.heroKey || heroCard.dataset.heroName;
        const heroName = heroCard.dataset.heroName;
        if (!heroLookup) return;

        switch(action) {
            case 'increment-level': {
                if (actionElement.hasAttribute('disabled') || actionElement.classList.contains('disabled')) break;
                if (resolveEquipmentLevelMode(state.uiSettings, !isDefaultOrGuestPlayer(state), areAllReleasedEquipmentMaxed(state.heroes)) === 'readonly') break;
                const equipItem = /** @type {HTMLElement | null} */ (actionElement.closest('.equipment-item'));
                const equipLookup = equipItem ? (equipItem.dataset.equipKey || equipItem.dataset.equipName) : null;
                const equipName = equipItem ? equipItem.dataset.equipName : null;
                if (!equipLookup) break;

                const currentLevel = (state.heroes[heroLookup]?.equipment?.[equipLookup]?.level) || 1;
                const maxLevel = Number(actionElement.dataset.maxLevel) || 18;
                if (currentLevel < maxLevel) {
                    const nextLevel = currentLevel + 1;
                    handleStateUpdate(() => {
                        if (!state.heroes[heroLookup]) state.heroes[heroLookup] = { equipment: {} };
                        if (!state.heroes[heroLookup].equipment[equipLookup]) state.heroes[heroLookup].equipment[equipLookup] = {};
                        state.heroes[heroLookup].equipment[equipLookup].level = nextLevel;
                        if (nextLevel >= maxLevel) {
                            state.heroes[heroLookup].equipment[equipLookup].checked = true;
                        }
                        cleanupUpgradePlan(state.heroes[heroLookup].equipment[equipLookup]);
                        reindexGlobalPriority();
                    });
                    if (nextLevel >= maxLevel && heroName && equipName) {
                        markEquipmentManuallyMaxed(heroName, equipName);
                    }
                }
                break;
            }
        }
    });

    container.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            const target = /** @type {HTMLElement | null} */ (event.target);
            if (!target) return;

            const deleteActionBtn = /** @type {HTMLElement | null} */ (target.closest('[data-action="delete-coming-soon"]'));
            if (deleteActionBtn) {
                event.preventDefault();
                const heroCard = /** @type {HTMLElement | null} */ (deleteActionBtn.closest('.hero-card'));
                const heroLookup = heroCard?.dataset.heroKey || heroCard?.dataset.heroName;
                const heroName = heroCard?.dataset.heroName;
                if (heroLookup) {
                    triggerDeleteComingSoon(heroLookup, heroName);
                }
                return;
            }

            const equipClickable = target.closest('.equipment-image, .equipment-name label');
            if (equipClickable) {
                const equipItem = /** @type {HTMLElement | null} */ (equipClickable.closest('.equipment-item'));
                if (equipItem?.classList.contains('is-custom-coming-soon')) {
                    return;
                }
                event.preventDefault();
                const heroCard = /** @type {HTMLElement | null} */ (equipClickable.closest('.hero-card'));
                const equipKey = equipItem ? (equipItem.dataset.equipKey || equipItem.dataset.equipName) : null;
                const equipName = equipItem ? equipItem.dataset.equipName : null;
                const heroKey = heroCard ? (heroCard.dataset.heroKey || heroCard.dataset.heroName) : null;
                const heroName = heroCard ? heroCard.dataset.heroName : null;

                if (equipKey) {
                    const currentLevel = (heroName && (state.heroes[heroName]?.equipment?.[equipName]?.level || state.heroes[heroName]?.equipment?.[equipKey]?.level)) || getEquipLevel(equipKey, heroName, heroKey);
                    openEquipmentDetailsModal(equipKey, currentLevel);
                }
            }
        }
    });

    container.addEventListener('change', (event) => {
        const input = /** @type {HTMLInputElement | null} */ (event.target);
        if (!input || input.type !== 'number') return;

        const heroCard = /** @type {HTMLElement | null} */ (input.closest('.hero-card'));
        if (!heroCard) return;
        const heroLookup = heroCard.dataset.heroKey || heroCard.dataset.heroName;
        const heroName = heroCard.dataset.heroName;

        const equipItem = /** @type {HTMLElement | null} */ (input.closest('.equipment-item'));
        const equipLookup = equipItem ? (equipItem.dataset.equipKey || equipItem.dataset.equipName) : null;
        const equipName = equipItem ? equipItem.dataset.equipName : null;
        if (!heroLookup || !equipLookup) return;

        const equipType = equipItem?.dataset.equipType;
        const parsedMax = parseInt(input.max, 10);
        const maxLevel = equipType ? getEquipmentMaxLevel(equipType) : (Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 18);
        let value = parseInt(input.value, 10);
        if (isNaN(value)) value = 1;
        value = Math.max(1, Math.min(value, maxLevel));

        handleStateUpdate(() => {
            if (!state.heroes[heroLookup]) state.heroes[heroLookup] = { equipment: {} };
            if (!state.heroes[heroLookup].equipment[equipLookup]) state.heroes[heroLookup].equipment[equipLookup] = {};

            state.heroes[heroLookup].equipment[equipLookup].level = value;
            if (value >= maxLevel) {
                state.heroes[heroLookup].equipment[equipLookup].checked = true;
            }
            cleanupUpgradePlan(state.heroes[heroLookup].equipment[equipLookup]);
            reindexGlobalPriority();
        });

        if (value >= maxLevel && heroName && equipName) {
            markEquipmentManuallyMaxed(heroName, equipName);
        }
    });
}
