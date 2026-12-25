import { getEquipmentMaxLevel } from '../../data/equipmentCommonData.js';
import { getHeroEquipmentList } from '../../domain/equipment/comingSoonEquipmentDomain.js';
import { resolveEquipmentLevelMode } from '../../domain/equipment/equipmentProgressDomain.js';
import { translate } from '../../i18n/translator.js';

import { getEquipmentDisplayName, getEquipmentNameI18nKey } from '../../utils/equipmentMetadata.js';
import { toCamelCase, toKebabCase } from '../../utils/stringUtils.js';
import { getSVG } from '../../utils/svgManager.js';

const RARITY_CLASS_MAP = {
    common: 'common-equip',
    epic: 'epic-equip',
    legendary: 'legendary-equip'
};

/**
 * Creates and returns a localized `<clashcalc-assets-image>` hero avatar icon element.
 * @param {any} hero - Hero data model object.
 * @param {{ sizeClass?: string, action?: string }} [options={}] - Render options.
 * @returns {HTMLElement} Created hero icon element.
 */
export function createHeroIcon(hero, { sizeClass = '', action = '' } = {}) {
    const img = document.createElement('clashcalc-assets-image');
    const heroKey = hero.key || toCamelCase(hero.name);
    img.setAttribute('src', hero.image);
    img.setAttribute('alt', translate('entities.heroes.' + heroKey));
    img.dataset.i18nAlt = 'entities.heroes.' + heroKey;
    img.setAttribute('class', sizeClass || 'hero-icon');
    img.setAttribute('size', 'thumbnail');
    if (action) img.dataset.action = action;
    return img;
}

/**
 * Creates and returns a single equipment row element with toggle switch or level increment controls.
 * @param {any} params - Equipment configuration parameters.
 * @returns {HTMLElement} Created equipment item element.
 */
export function createEquipmentItem({ equip, equipState, plannerState, idPrefix = 'planner', mode = 'planner', uiSettings = {}, isSynced = false, allEquipmentMaxed = false }) {
    const container = document.createElement('div');
    container.className = mode === 'planner' ? 'equipment-item-planner' : 'equipment-item';
    const equipKey = equip.key || toCamelCase(equip.name);
    container.dataset.equipKey = equipKey;
    container.dataset.equipName = equip.name;
    container.dataset.equipType = equip.type;

    const currentLevel = equipState?.level ?? 1;
    const maxLevel = getEquipmentMaxLevel(equip.type);
    const isMaxLevel = currentLevel >= maxLevel;
    const isChecked = isMaxLevel ? true : (equipState?.checked !== false);
    const grayscaleClass = !isChecked ? 'grayscale' : '';

    let isOverLeveled = false;
    if (plannerState) {
        const customMaxLevel = plannerState.customMaxLevel?.[equip.type] ?? getEquipmentMaxLevel(equip.type);
        isOverLeveled = currentLevel >= customMaxLevel && currentLevel < maxLevel;
    }

    const goldGlowClass = isMaxLevel ? 'gold-glow' : '';
    const overLeveledGlowClass = isOverLeveled ? 'over-leveled-glow' : '';
    const equipTypeClass = RARITY_CLASS_MAP[equip.type] || 'epic-equip';

    const img = document.createElement('clashcalc-assets-image');
    const equipDisplayName = getEquipmentDisplayName(equipKey);
    const equipNameI18nKey = getEquipmentNameI18nKey(equipKey);
    img.setAttribute('src', equip.image);
    img.setAttribute('alt', equipDisplayName);
    img.dataset.i18nAlt = equipNameI18nKey;
    img.setAttribute('class', `equipment-image ${goldGlowClass} ${overLeveledGlowClass} ${grayscaleClass}`);
    img.setAttribute('size', 'standard');
    if (mode === 'interactive' && !equip.isCustom) {
        img.setAttribute('role', 'button');
        img.setAttribute('tabindex', '0');
        img.setAttribute('aria-label', equipDisplayName);
        img.dataset.action = 'toggle-equip';
    }

    const nameLabel = (mode === 'planner' || equip.isCustom) ? document.createElement('span') : document.createElement('label');
    nameLabel.className = `${overLeveledGlowClass} ${equipTypeClass}`.trim();
    nameLabel.textContent = equipDisplayName;
    nameLabel.dataset.i18n = equipNameI18nKey;

    const idPrefixKebab = toKebabCase(idPrefix);
    const equipKeyKebab = toKebabCase(equipKey);
    const inputId = `${idPrefixKebab}-${equipKeyKebab}-level`;

    if (mode === 'interactive' && !equip.isCustom) {
        nameLabel.setAttribute('for', inputId);
    }

    if (mode === 'planner') {
        const info = document.createElement('div');
        info.className = 'equipment-info';
        info.appendChild(img);
        info.appendChild(nameLabel);
        container.appendChild(info);

        const switchLabel = document.createElement('label');
        switchLabel.className = 'switch';

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.id = `${idPrefixKebab}-${equipKeyKebab}-toggle`;
        checkbox.name = `${idPrefixKebab}-${equipKeyKebab}-toggle`;
        checkbox.checked = isChecked;
        checkbox.disabled = isMaxLevel;
        if (isMaxLevel) {
            checkbox.setAttribute('disabled', '');
            checkbox.setAttribute('aria-disabled', 'true');
            switchLabel.title = translate('views.planner.maxEquipmentAlwaysEnabled');
        }
        checkbox.setAttribute('aria-label', translate('views.planner.toggleEquipment', {
            name: equipDisplayName || equip.name
        }));
        switchLabel.appendChild(checkbox);

        const slider = document.createElement('span');
        slider.className = 'slider round';
        switchLabel.appendChild(slider);

        container.appendChild(switchLabel);
    } else {
        // Interactive mode (Equipment Tab)
        container.appendChild(img);
        container.appendChild(nameLabel);

        const levelMode = resolveEquipmentLevelMode(uiSettings, isSynced, allEquipmentMaxed);
        const isInputMode = levelMode === 'input';
        const isReadonlyMode = levelMode === 'readonly';
        const levelDisplayId = `${inputId}-display`;

        const levelControls = document.createElement('div');
        levelControls.className = 'equipment-level-controls';

        const prelevelInfoBtn = document.createElement('button');
        prelevelInfoBtn.type = 'button';
        prelevelInfoBtn.className = 'info-btn equipment-prelevel-info-btn';
        prelevelInfoBtn.setAttribute('aria-label', translate('actions.showInfo'));
        prelevelInfoBtn.dataset.i18nAriaLabel = 'actions.showInfo';
        prelevelInfoBtn.innerHTML = getSVG('info', 'info-icon', 14, 14, 'currentColor');
        prelevelInfoBtn.hidden = true;
        levelControls.appendChild(prelevelInfoBtn);

        const displayContainer = document.createElement('div');
        displayContainer.className = 'level-display-container';
        displayContainer.dataset.mode = 'input-disabled';
        displayContainer.style.display = (isInputMode && !equip.isCustom) ? 'none' : 'flex';

        const levelSpan = document.createElement('span');
        levelSpan.className = 'level-display';
        levelSpan.id = levelDisplayId;
        levelSpan.textContent = currentLevel;
        if (equip.isCustom && isInputMode) {
            levelSpan.style.display = 'none';
        }

        if (equip.isCustom) {
            const deleteBtn = document.createElement('button');
            deleteBtn.type = 'button';
            deleteBtn.className = 'upgrade-btn upgrade-btn--delete';
            deleteBtn.dataset.action = 'delete-coming-soon';
            deleteBtn.setAttribute('aria-label', translate('views.equipment.confirmRemoveEquipment', {
                name: translate('views.equipment.comingSoon') || 'Coming Soon',
                hero: idPrefix
            }) || 'Delete Coming Soon Equipment');
            deleteBtn.innerHTML = getSVG('trash', 'trash-icon', 16, 16);
            displayContainer.appendChild(deleteBtn);
        } else {
            const upgradeBtn = document.createElement('button');
            upgradeBtn.type = 'button';
            upgradeBtn.className = 'upgrade-btn';
            upgradeBtn.dataset.action = 'increment-level';
            upgradeBtn.dataset.maxLevel = String(maxLevel);
            upgradeBtn.hidden = isReadonlyMode || isMaxLevel || Boolean(equip.isUnreleased);
            upgradeBtn.setAttribute('aria-label', translate('actions.upgradeToLevel', {
                name: equipDisplayName || equip.name,
                level: currentLevel + 1
            }));
            upgradeBtn.innerHTML = getSVG('arrow-up');

            if (equip.isUnreleased) {
                upgradeBtn.disabled = true;
                upgradeBtn.setAttribute('disabled', '');
                upgradeBtn.setAttribute('aria-disabled', 'true');
                upgradeBtn.classList.add('disabled');
            }

            displayContainer.appendChild(upgradeBtn);
        }
        displayContainer.appendChild(levelSpan);
        levelControls.appendChild(displayContainer);

        if (!equip.isCustom) {
            const inputContainer = document.createElement('div');
            inputContainer.className = 'level-input-container';
            inputContainer.dataset.mode = 'input-enabled';
            inputContainer.style.display = isInputMode ? 'block' : 'none';

            const levelInput = document.createElement('input');
            levelInput.type = 'number';
            levelInput.id = inputId;
            levelInput.name = inputId;
            levelInput.className = 'updatable';
            levelInput.maxLength = 2;
            levelInput.setAttribute('maxlength', '2');
            levelInput.min = '1';
            levelInput.max = String(maxLevel);
            levelInput.value = currentLevel;
            if (equip.isUnreleased) {
                levelInput.disabled = true;
                levelInput.setAttribute('disabled', '');
            }
            inputContainer.appendChild(levelInput);
            levelControls.appendChild(inputContainer);
        }

        container.appendChild(levelControls);
    }

    return container;
}

/**
 * Creates and returns a hero card container with title header, equipment items, and action bindings.
 * @param {any} params - Hero card configuration parameters.
 * @returns {HTMLElement} Created hero card element.
 */
export function createHeroCard({ hero, heroState, heroKey, mode = 'interactive', plannerState, uiSettings = {}, isSynced = false, allEquipmentMaxed = false }) {
    const card = document.createElement('div');
    const heroDisabledClass = (heroState.enabled === false) ? 'hero-disabled' : '';
    card.className = `hero-card card ${heroDisabledClass}`;
    const resolvedHeroKey = heroKey || hero.key || toCamelCase(hero.name);
    card.dataset.heroKey = resolvedHeroKey;
    card.dataset.heroName = hero.name;

    const titleDiv = document.createElement('div');
    titleDiv.className = 'hero-title';

    const icon = createHeroIcon(hero, {
        action: mode === 'interactive' ? 'toggle-hero' : '',
        sizeClass: mode === 'planner' ? 'hero-icon-planner' : 'hero-icon'
    });
    titleDiv.appendChild(icon);

    const h3 = document.createElement('h3');
    h3.textContent = translate('entities.heroes.' + resolvedHeroKey);
    h3.dataset.i18n = 'entities.heroes.' + resolvedHeroKey;
    titleDiv.appendChild(h3);
    card.appendChild(titleDiv);

    let containerToAppendTo = card;
    if (mode === 'planner') {
        const equipmentList = document.createElement('div');
        equipmentList.className = 'equipment-list';
        card.appendChild(equipmentList);
        containerToAppendTo = equipmentList;
    }

    getHeroEquipmentList(hero, heroState).forEach(equip => {
        const equipState = heroState.equipment?.[equip.name] || heroState.equipment?.[equip.key] || (equip.isCustom ? {
            level: 1,
            checked: true,
            type: equip.type,
            isCustom: true
        } : {});
        const equipmentItem = createEquipmentItem({
            equip,
            equipState,
            plannerState,
            idPrefix: heroKey,
            mode: mode,
            uiSettings,
            isSynced,
            allEquipmentMaxed
        });

        if (equip.isCustom) {
            equipmentItem.classList.add('is-custom-coming-soon');
        }

        containerToAppendTo.appendChild(equipmentItem);
    });

    return card;
}
