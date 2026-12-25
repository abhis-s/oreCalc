import { getEquipmentMaxLevel } from '../../data/equipmentCommonData.js';
import { heroData } from '../../data/heroData.js';
import { translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';

import { getHeroEquipmentList, resolvePendingReleaseDate } from '../../domain/equipment/comingSoonEquipmentDomain.js';
import { resolveCustomMaxLevel } from '../../domain/planner/stepRecommendationDomain.js';
import { formatDate } from '../../utils/dateUtils.js';
import { getEquipmentDisplayName } from '../../utils/equipmentMetadata.js';
import { escapeHTML, toCamelCase } from '../../utils/stringUtils.js';

/**
 * Renders the hero equipment selection chips grid inside the priority list modal.
 * @param {HTMLElement} gridContainer
 * @param {Array<any>} globalPriorityList
 */
export function renderHeroEquipmentGrid(gridContainer, globalPriorityList) {
    const currentLang = state.uiSettings?.language || 'en';

    for (const heroKey in heroData) {
        const hero = heroData[heroKey];

        const row = document.createElement('div');
        row.classList.add('hero-row');

        const heroColumn = document.createElement('div');
        heroColumn.classList.add('hero-chip-column');
        const heroChip = document.createElement('div');
        heroChip.classList.add('hero-chip');
        const heroKeyStr = hero.key || heroKey;
        const heroDisplayName = translate(`entities.heroes.${heroKeyStr}`);
        heroChip.innerHTML = `
            <clashcalc-assets-image src="${hero.image}" alt="${heroDisplayName}" class="hero-chip-icon" size="thumbnail"></clashcalc-assets-image>
            <span>${heroDisplayName}</span>
        `;
        heroColumn.appendChild(heroChip);

        const equipmentColumn = document.createElement('div');
        equipmentColumn.classList.add('equipment-chips-column');

        const heroStateName = hero.name || heroKeyStr;
        const userHeroState = state.heroes?.[heroKeyStr] || state.heroes?.[heroStateName];
        const isHeroEnabled = userHeroState?.enabled !== false;
        const equipmentList = getHeroEquipmentList(hero, userHeroState);

        equipmentList.forEach(equip => {
            const eqKeyStr = equip.key || toCamelCase(equip.name || '');
            const eqDisplayName = getEquipmentDisplayName(eqKeyStr) || equip.name;
            const equipState = userHeroState?.equipment?.[eqKeyStr] || userHeroState?.equipment?.[equip.name];
            const currentLevel = Number(equipState?.level) || 1;
            const maxLevel = getEquipmentMaxLevel(equip.type);

            if (currentLevel < maxLevel) {
                const chip = document.createElement('button');
                chip.type = 'button';
                chip.classList.add('equipment-chip');
                chip.dataset.heroKey = heroKeyStr;
                chip.dataset.equipName = equip.name || eqKeyStr;
                chip.dataset.equipKey = eqKeyStr;

                const isPending = Boolean(equip.isUnreleased || equip.isCustom);
                const soonText = translate('views.settings.badges.comingSoon');
                chip.setAttribute('aria-label', isPending ? `${eqDisplayName} (${soonText})` : eqDisplayName);
                const badgeHtml = isPending
                    ? '<span class="equipment-chip__badge" aria-hidden="true"><clashcalc-assets-svg name="experiment" width="12" height="12"></clashcalc-assets-svg></span>'
                    : '';

                chip.innerHTML = `
                    <clashcalc-assets-image src="${equip.image}" alt="" class="chip-icon" size="thumbnail"></clashcalc-assets-image>
                    <span>${escapeHTML(eqDisplayName)}</span>
                    ${badgeHtml}
                `;

                if (isPending) {
                    chip.classList.add('equipment-chip--unreleased');
                    const releaseDate = resolvePendingReleaseDate(equip, equipState);
                    if (releaseDate) {
                        chip.title = translate('views.equipment.estimatedRelease', {
                            date: formatDate(releaseDate, { month: 'short', day: 'numeric', year: 'numeric' }, currentLang)
                        });
                    }
                } else if (!isHeroEnabled || equipState?.checked === false) {
                    chip.classList.add('equipment-chip--excluded');
                }

                const matchesChip = (item) =>
                    (item.heroName === hero.name || item.heroName === heroKeyStr) &&
                    (item.key === eqKeyStr || item.name === equip.name);

                const isMaxedInPlan = globalPriorityList.some(item =>
                    matchesChip(item) && item.targetLevel >= maxLevel
                );
                if (isMaxedInPlan) {
                    chip.classList.add('maxed-in-plan');
                }

                const customMaxLevel = resolveCustomMaxLevel(equip.type, state.planner);
                const isCustomMaxedInPlan = globalPriorityList.some(item =>
                    matchesChip(item) && item.targetLevel >= customMaxLevel
                );
                const isAlreadyCustomMaxed = currentLevel >= customMaxLevel;
                if (isCustomMaxedInPlan || isAlreadyCustomMaxed) {
                    chip.classList.add('custom-maxed-in-plan');
                }

                equipmentColumn.appendChild(chip);
            }
        });

        if (equipmentColumn.hasChildNodes()) {
            row.appendChild(heroColumn);
            row.appendChild(equipmentColumn);
            gridContainer.appendChild(row);
        }
    }
}

/**
 * Creates the shell container markup for priority editor.
 * @param {HTMLElement} modalBody
 * @returns {{ gridContainer: HTMLElement|null, editor: HTMLElement|null }}
 */
export function initializePriorityEditorShell(modalBody) {
    modalBody.innerHTML = `
        <div class="priority-editor-container">
            <div id="priority-list-message-container" class="priority-list-message-box"></div>
            <div class="equipment-chip-container">
                <h3 data-i18n="views.planner.addPlan">${translate('views.planner.addPlan')}</h3>
                <div class="hero-equipment-grid"></div>
            </div>
            <div id="priority-list-editor" class="priority-list-editor">
                <!-- Draggable items will be rendered here -->
            </div>
        </div>
    `;

    const gridContainer = modalBody.querySelector('.hero-equipment-grid');
    const editor = modalBody.querySelector('#priority-list-editor');
    return {
        gridContainer: /** @type {HTMLElement|null} */ (gridContainer),
        editor: /** @type {HTMLElement|null} */ (editor)
    };
}
