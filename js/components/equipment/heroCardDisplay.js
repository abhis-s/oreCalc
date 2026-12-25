import { getEquipmentMaxLevel } from '../../data/equipmentCommonData.js';
import { CRAFT_PASS_PRELEVEL } from '../../data/incomeSources/craftPass.js';
import {
    getActiveCustomComingSoon,
    getHeroEquipmentList,
    hasAnyCustomComingSoonEquipment,
    isOfficialComingSoonDefined
} from '../../domain/equipment/comingSoonEquipmentDomain.js';
import { areAllReleasedEquipmentMaxed, resolveEquipmentLevelMode } from '../../domain/equipment/equipmentProgressDomain.js';
import { heroData } from '../../data/heroData.js';
import { setTranslatedText, translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';

import { isDefaultOrGuestPlayer } from '../../domain/income/heroJourneyLevels.js';
import { getDefaultEquipmentUnlockLevel, shouldApplyHeroJourneyAutoLevel, resolveHeroJourneyTrack, getAssignedEquipmentTrackNode, isEquipmentServerUnowned } from '../../domain/income/heroJourneyResolution.js';
import { getNodeTownHallLevel } from '../../domain/income/heroJourneyLevels.js';
import { isEligibleForCraftPassPrelevel } from '../../domain/equipment/craftPassPrelevelDomain.js';
import { getEquipmentDisplayName, getEquipmentNameI18nKey } from '../../utils/equipmentMetadata.js';
import { toCamelCase } from '../../utils/stringUtils.js';

import { syncSegmentedControlPill } from '../common/storageControlsHelper.js';
import { dom } from '../../dom/domElements.js';
import { initializeHeroCards, isEquipmentTemporarilyVisible, clearEquipmentTemporarilyVisible } from './heroCard.js';
import { updateEquipmentEconomyNoticeDisplay } from './equipmentEconomyNotice.js';

const LEVEL_MODE_DESC_KEYS = Object.freeze({
    readonly: 'views.equipment.levelMode.descReadonly',
    button: 'views.equipment.levelMode.descButton',
    input: 'views.equipment.levelMode.descInput'
});

/**
 * Synchronizes the Equipment tab level-mode segmented control, description, and sliding pill indicator.
 *
 * @param {Object} [uiSettings=state.uiSettings]
 * @param {Record<string, any>} [heroesState=state.heroes]
 * @returns {{ isSynced: boolean, allEquipmentMaxed: boolean, levelMode: 'readonly' | 'button' | 'input' }}
 */
export function syncLevelModeControlDisplay(uiSettings = state.uiSettings, heroesState = state.heroes) {
    const isSynced = !isDefaultOrGuestPlayer(state);
    const allEquipmentMaxed = areAllReleasedEquipmentMaxed(heroesState);
    const levelMode = resolveEquipmentLevelMode(uiSettings, isSynced, allEquipmentMaxed);
    const control = /** @type {HTMLElement | null} */ (dom.equipment?.levelModeControl);
    const descEl = /** @type {HTMLElement | null} */ (dom.equipment?.levelModeDesc);

    if (control) {
        const buttons = control.querySelectorAll('.segmented-btn[data-level-mode]');
        buttons.forEach(btn => {
            const buttonEl = /** @type {HTMLButtonElement} */ (btn);
            const btnMode = buttonEl.dataset.levelMode;
            if (btnMode === 'readonly') {
                buttonEl.hidden = !isSynced;
            } else if (btnMode === 'button') {
                buttonEl.hidden = isSynced && allEquipmentMaxed;
            }
            const isActive = btnMode === levelMode;
            buttonEl.classList.toggle('is-active', isActive);
            buttonEl.setAttribute('aria-checked', String(isActive));
            buttonEl.tabIndex = isActive ? 0 : -1;
        });
        syncSegmentedControlPill(control);
    }

    if (descEl) {
        const descKey = LEVEL_MODE_DESC_KEYS[levelMode] || LEVEL_MODE_DESC_KEYS.readonly;
        setTranslatedText(descEl, descKey);
    }

    return { isSynced, allEquipmentMaxed, levelMode };
}

/**
 * Renders Hero Cards display updates, hide maxed / locked filters, level badges, and glow classes.
 *
 * @param {Record<string, any>} heroesState
 * @param {Object} uiSettings
 * @param {Object} [plannerState]
 */
export function renderHeroCards(heroesState, uiSettings, plannerState) {
    updateEquipmentEconomyNoticeDisplay(uiSettings);

    const container = dom.equipment.heroesContainer;
    if (!container) return;

    const activeSoon = getActiveCustomComingSoon(heroesState);
    const comingSoonSig = activeSoon ? `${activeSoon.heroKey}:${activeSoon.item.type}:${activeSoon.item.releaseMonth || ''}` : '';
    if (container.dataset.comingSoonSig !== comingSoonSig) {
        initializeHeroCards(heroesState, uiSettings, plannerState);
    }

    const { levelMode } = syncLevelModeControlDisplay(uiSettings, heroesState);
    const isInputMode = levelMode === 'input';
    const isReadonlyMode = levelMode === 'readonly';

    let isHideMaxedEnabled = uiSettings.hideMaxedEquipment === true;
    let isHideLockedEnabled = uiSettings.hideLockedEquipment === true;

    let hasMaxedEquipment = false;
    for (const heroKey in heroData) {
        const currentHeroData = heroData[heroKey];
        const heroName = currentHeroData.name;
        const heroState = heroesState[heroName] || { equipment: {} };
        const equipmentList = getHeroEquipmentList(currentHeroData, heroState);
        for (const equip of equipmentList) {
            const equipState = heroState.equipment?.[equip.name] || heroState.equipment?.[equip.key] || {};
            const currentLevel = equipState.level || 1;
            const maxLevel = getEquipmentMaxLevel(equip.type);
            if (currentLevel >= maxLevel) {
                hasMaxedEquipment = true;
                break;
            }
        }
        if (hasMaxedEquipment) break;
    }

    const hideMaxedToggle = dom.equipment?.hideMaxedToggle;
    if (hideMaxedToggle) {
        if (hideMaxedToggle.checked !== (uiSettings.hideMaxedEquipment === true)) {
            hideMaxedToggle.checked = uiSettings.hideMaxedEquipment === true;
        }
        const containerCardOption = /** @type {HTMLElement | null} */ (hideMaxedToggle.closest('.input-group-flex'));
        if (containerCardOption) {
            if (hasMaxedEquipment) {
                containerCardOption.style.display = '';
            } else {
                containerCardOption.style.display = 'none';
                isHideMaxedEnabled = false;
            }
        }
    }

    const hideLockedToggle = dom.equipment?.hideLockedToggle;
    if (hideLockedToggle) {
        if (hideLockedToggle.checked !== (uiSettings.hideLockedEquipment === true)) {
            hideLockedToggle.checked = uiSettings.hideLockedEquipment === true;
        }
        let hasLockedEquipment = false;
        if (state.playerProfile && state.playerProfile.ownedEquipment) {
            const owned = state.playerProfile.ownedEquipment;
            for (const heroKey in heroData) {
                for (const equip of heroData[heroKey].equipment) {
                    if (equip.isUnreleased) continue;
                    const isOwned = Array.isArray(owned) ? owned.includes(equip.name) : (equip.name in owned);
                    if (!isOwned) {
                        hasLockedEquipment = true;
                        break;
                    }
                }
                if (hasLockedEquipment) break;
            }
        }

        const containerCardOption = /** @type {HTMLElement | null} */ (hideLockedToggle.closest('.input-group-flex'));
        if (containerCardOption) {
            if (state.playerProfile && hasLockedEquipment) {
                containerCardOption.style.display = '';
            } else {
                containerCardOption.style.display = 'none';
                isHideLockedEnabled = false;
            }
        }
    }

    const addComingSoonWrapper = dom.equipment?.addComingSoonWrapper;
    const comingSoonSwitch = dom.equipment?.comingSoonSwitch;
    const addComingSoonDesc = dom.equipment?.addComingSoonDesc;

    if (addComingSoonWrapper) {
        if (isOfficialComingSoonDefined()) {
            addComingSoonWrapper.hidden = true;
        } else {
            addComingSoonWrapper.hidden = false;
            if (comingSoonSwitch) {
                comingSoonSwitch.checked = Boolean(activeSoon);
            }
            if (addComingSoonDesc) {
                if (activeSoon) {
                    const localizedHero = translate(`entities.heroes.${activeSoon.heroKey}`) || activeSoon.heroName;
                    addComingSoonDesc.textContent = translate('views.equipment.addComingSoonDesc', { hero: localizedHero });
                } else {
                    addComingSoonDesc.textContent = translate('views.equipment.addComingSoonSettingDesc');
                }
            }
        }
    }

    let hiddenCount = 0;
    let lockedHiddenCount = 0;
    const trackResolution = resolveHeroJourneyTrack(state);

    for (const heroKey in heroData) {
        const currentHeroData = heroData[heroKey];
        const heroName = currentHeroData.name;
        const heroState = heroesState[heroName] || heroesState[heroKey] || { equipment: {} };
        const heroCard = container.querySelector(`[data-hero-key="${heroKey}"]`) || container.querySelector(`[data-hero-name="${heroName}"]`);
        if (!heroCard) continue;

        heroCard.classList.toggle('hero-disabled', heroState.enabled === false);

        const heroTitle = heroCard.querySelector('.hero-title h3');
        if (heroTitle) {
            heroTitle.textContent = translate(`entities.heroes.${heroKey}`);
            heroTitle.dataset.i18n = `entities.heroes.${heroKey}`;
        }
        let heroAllHidden = true;

        for (const equip of getHeroEquipmentList(currentHeroData, heroState)) {
            const equipKey = equip.key || toCamelCase(equip.name);
            const equipName = equip.name;
            const equipState = heroState.equipment?.[equipName] || heroState.equipment?.[equipKey] || {};
            const equipItem = /** @type {HTMLElement | null} */ (
                heroCard.querySelector(`[data-equip-key="${equipKey}"]`) ||
                heroCard.querySelector(`[data-equip-name="${equipName}"]`)
            );
            if (!equipItem) continue;

            const equipLabel = equipItem.querySelector(':scope > label, :scope > span');
            if (equipLabel) {
                equipLabel.textContent = getEquipmentDisplayName(equipKey);
                equipLabel.dataset.i18n = getEquipmentNameI18nKey(equipKey);
            }

            const upgradeBtnDisplay = /** @type {HTMLElement | null} */ (equipItem.querySelector('[data-mode="input-disabled"]'));
            const inputContainerDisplay = /** @type {HTMLElement | null} */ (equipItem.querySelector('[data-mode="input-enabled"]'));
            const levelDisplay = equipItem.querySelector('.level-display');
            const levelInput = /** @type {HTMLInputElement | null} */ (equipItem.querySelector('input[type="number"]'));
            const upgradeButton = /** @type {HTMLElement | null} */ (equipItem.querySelector('.upgrade-btn:not(.upgrade-btn--delete)'));
            const deleteButton = /** @type {HTMLElement | null} */ (equipItem.querySelector('.upgrade-btn--delete, [data-action="delete-coming-soon"]'));
            const label = equipLabel;
            const equipmentImage = equipItem.querySelector('.equipment-image');

            const isUnowned = isEquipmentServerUnowned(equipName, state);
            const isAutoLevel = shouldApplyHeroJourneyAutoLevel(heroName, equipName, state, trackResolution);
            const isCraftPassPreleveled = isEligibleForCraftPassPrelevel(equipKey, equipState?.type || equip.type, state) && Boolean(state.income?.craftPass?.craftPass);

            let currentLevel = equipState.level;
            if (isAutoLevel) {
                currentLevel = getDefaultEquipmentUnlockLevel(heroName, equipName, state, trackResolution);
            } else if (isCraftPassPreleveled) {
                currentLevel = Math.max(Number(currentLevel) || 1, CRAFT_PASS_PRELEVEL);
            } else if (isUnowned && !equip.isCustom && state.playerProfile && equipState.level > 1) {
                currentLevel = 1;
            } else if (!currentLevel) {
                currentLevel = 1;
            }

            const prelevelInfoBtn = /** @type {HTMLElement | null} */ (equipItem.querySelector('.equipment-prelevel-info-btn'));
            if (prelevelInfoBtn) {
                const activeTag = state.savedPlayerTags?.[0] || 'DEFAULT0';
                const isDefaultTag = !activeTag || activeTag === 'DEFAULT0';
                const shouldShowInfo = !isDefaultTag && isUnowned && isAutoLevel;

                if (shouldShowInfo) {
                    const assignedNode = getAssignedEquipmentTrackNode(equipKey, equipName, trackResolution, state);
                    const nodeTH = assignedNode ? (assignedNode.nodeTH || getNodeTownHallLevel(assignedNode.node.level)) : null;
                    const nodeLevel = assignedNode ? assignedNode.node.level : null;
                    const unlockLevel = currentLevel;

                    if (nodeTH !== null && nodeLevel !== null) {
                        prelevelInfoBtn.hidden = false;
                        prelevelInfoBtn.setAttribute('data-info', 'views.equipment.heroJourneyPreLevelInfo');
                        prelevelInfoBtn.setAttribute('data-info-th', String(nodeTH));
                        prelevelInfoBtn.setAttribute('data-info-node', String(nodeLevel));
                        prelevelInfoBtn.setAttribute('data-info-level', String(unlockLevel));
                    } else {
                        prelevelInfoBtn.hidden = true;
                    }
                } else {
                    prelevelInfoBtn.hidden = true;
                }
            }

            if (levelDisplay && levelDisplay.textContent !== String(currentLevel)) {
                levelDisplay.textContent = String(currentLevel);
            }
            if (levelInput && levelInput.value !== String(currentLevel)) {
                levelInput.value = String(currentLevel);
            }

            const maxLevel = Number(levelInput?.max || upgradeButton?.dataset.maxLevel || 18);
            const isMaxLevel = currentLevel >= maxLevel;

            // Clean up temporary visibility if no longer max level
            if (!isMaxLevel && isEquipmentTemporarilyVisible(heroName, equipName)) {
                clearEquipmentTemporarilyVisible(heroName, equipName);
            }

            if (equipmentImage) {
                equipmentImage.classList.toggle('grayscale', !isMaxLevel && equipState.checked === false);
                equipmentImage.classList.toggle('gold-glow', isMaxLevel);
            }

            if (upgradeButton) {
                upgradeButton.hidden = isReadonlyMode || isMaxLevel || Boolean(equip.isUnreleased);
                upgradeButton.style.visibility = '';
                upgradeButton.setAttribute('aria-label', translate('actions.upgradeToLevel', {
                    name: getEquipmentDisplayName(equipKey) || equipName,
                    level: currentLevel + 1
                }));
                if (equip.isUnreleased) {
                    upgradeButton.disabled = true;
                    upgradeButton.setAttribute('disabled', '');
                    upgradeButton.setAttribute('aria-disabled', 'true');
                    upgradeButton.classList.add('disabled');
                }
            }

            if (levelInput && equip.isUnreleased) {
                levelInput.disabled = true;
                levelInput.setAttribute('disabled', '');
            }

            if (deleteButton) {
                deleteButton.setAttribute('aria-label', translate('views.equipment.confirmRemoveEquipment', {
                    name: translate('views.equipment.comingSoon') || 'Coming Soon',
                    hero: heroName
                }) || 'Delete Coming Soon Equipment');
            }

            let isOverLeveled = false;
            if (plannerState) {
                const customMaxLevel = plannerState.customMaxLevel?.[equip.type] ?? getEquipmentMaxLevel(equip.type);
                isOverLeveled = currentLevel >= customMaxLevel && currentLevel < maxLevel;
            }

            if (label) label.classList.toggle('over-leveled-glow', isOverLeveled);
            if (equipmentImage) equipmentImage.classList.toggle('over-leveled-glow', isOverLeveled);

            if (upgradeBtnDisplay) upgradeBtnDisplay.style.display = (isInputMode && !equip.isCustom) ? 'none' : 'flex';
            if (inputContainerDisplay) inputContainerDisplay.style.display = (isInputMode && !equip.isCustom) ? 'block' : 'none';
            if (levelDisplay) {
                if (equip.isCustom) {
                    levelDisplay.style.display = isInputMode ? 'none' : 'flex';
                } else if (levelDisplay.style.display) {
                    levelDisplay.style.display = '';
                }
            }

            let isLocked = false;
            if (!equip.isCustom && state.playerProfile && state.playerProfile.ownedEquipment) {
                const owned = state.playerProfile.ownedEquipment;
                isLocked = Array.isArray(owned) ? !owned.includes(equipName) : !(equipName in owned);
            }

            let shouldHide = false;
            if (isHideMaxedEnabled && isMaxLevel) {
                // Do not hide if it was manually maxed and is still within the 5-second grace period
                if (!isEquipmentTemporarilyVisible(heroName, equipName)) {
                    shouldHide = true;
                    hiddenCount++;
                }
            }
            if (isHideLockedEnabled && isLocked) {
                shouldHide = true;
                lockedHiddenCount++;
            }

            equipItem.classList.toggle('eq-hidden', shouldHide);
            if (!shouldHide) {
                heroAllHidden = false;
            }
        }

        heroCard.classList.toggle('hero-hidden', heroAllHidden && (isHideMaxedEnabled || isHideLockedEnabled));
    }

    const allHeroesHidden = container.querySelectorAll('.hero-card:not(.hero-hidden)').length === 0;
    const heroesEmptyState = dom.equipment?.heroesEmptyState;
    if (heroesEmptyState) {
        const isShown = allHeroesHidden && isHideMaxedEnabled;
        heroesEmptyState.hidden = !isShown;
        if (isShown) {
            const emptyAddComingSoonBtn = dom.equipment?.emptyAddComingSoonBtn;
            if (emptyAddComingSoonBtn) {
                const canAddComingSoon = !isOfficialComingSoonDefined() && !hasAnyCustomComingSoonEquipment(heroesState);
                emptyAddComingSoonBtn.hidden = !canAddComingSoon;
            }
        }
    }

    const hiddenCountLabel = dom.equipment?.hiddenCountLabel;
    if (hiddenCountLabel) {
        hiddenCountLabel.hidden = !isHideMaxedEnabled;
        if (isHideMaxedEnabled) {
            hiddenCountLabel.textContent = translate('views.planner.equipmentHiddenCount', { count: hiddenCount });
            hiddenCountLabel.style.display = 'block';
        } else {
            hiddenCountLabel.style.display = 'none';
        }
    }

    const lockedHiddenCountLabel = dom.equipment?.lockedHiddenCountLabel;
    if (lockedHiddenCountLabel) {
        lockedHiddenCountLabel.hidden = !isHideLockedEnabled;
        if (isHideLockedEnabled) {
            lockedHiddenCountLabel.textContent = translate('views.planner.lockedEquipmentHiddenCount', { count: lockedHiddenCount });
            lockedHiddenCountLabel.style.display = 'block';
        } else {
            lockedHiddenCountLabel.style.display = 'none';
        }
    }
}
