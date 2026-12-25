import { getEquipmentMaxLevel } from '../../data/equipmentCommonData.js';
import { heroData } from '../../data/heroData.js';
import { getActiveCustomComingSoon, getHeroEquipmentList } from '../../domain/equipment/comingSoonEquipmentDomain.js';
import { isEquipmentAtMaxLevel } from '../../domain/equipment/equipmentProgressDomain.js';
import { translate } from '../../i18n/translator.js';

import { getEquipmentDisplayName, getEquipmentNameI18nKey } from '../../utils/equipmentMetadata.js';
import { toCamelCase, toKebabCase } from '../../utils/stringUtils.js';

import { createEquipmentItem, createHeroIcon } from '../common/heroDisplayFactory.js';
import { getCurrentHeroIndex, updatePageDots } from './heroPlannerCarouselDisplay.js';
import { dom } from '../../dom/domElements.js';
import { refreshLayout } from '../../ui/cardLayoutManager.js';

/**
 * Updates the existing hero switches without destroying the DOM elements.
 */
function updateExistingHeroSwitches(heroesState, plannerState) {
    const carouselContent = dom.planner?.heroCarouselContent;
    if (!carouselContent) return;

    const heroPages = carouselContent.querySelectorAll('.hero-page');
    heroPages.forEach(heroPage => {
        const pageEl = /** @type {HTMLElement} */ (heroPage);
        const heroKey = pageEl.dataset.heroKey || toCamelCase(pageEl.dataset.heroName || '');
        const heroName = pageEl.dataset.heroName || heroData[heroKey]?.name;
        const heroState = heroesState[heroName] || heroesState[heroKey] || { equipment: {} };

        const heroKeyKebab = toKebabCase(heroKey);
        const heroToggle = /** @type {HTMLInputElement | null} */ (pageEl.querySelector(`#planner-${heroKeyKebab}-toggle`));
        if (heroToggle) {
            heroToggle.checked = heroState.enabled !== false;
        }

        const nameText = pageEl.querySelector('.hero-name-text');
        if (nameText) {
            nameText.textContent = translate(`entities.heroes.${heroKey}`);
        }

        const equipmentItems = pageEl.querySelectorAll('.equipment-item-planner');
        equipmentItems.forEach(item => {
            const equipEl = /** @type {HTMLElement} */ (item);
            const equipKey = equipEl.dataset.equipKey || toCamelCase(equipEl.dataset.equipName || '');
            const equipName = equipEl.dataset.equipName;
            const equipState = heroState.equipment?.[equipName] || heroState.equipment?.[equipKey] || {};
            const heroDef = heroData[heroKey] || Object.values(heroData).find(h => h.name === heroName || h.key === heroKey);
            const equipDef = heroDef?.equipment?.find(e => e.key === equipKey || e.name === equipName);
            const equipType = equipEl.dataset.equipType || equipDef?.type || 'common';
            const currentLevel = Number(equipState.level) || 1;
            const maxLevel = getEquipmentMaxLevel(equipType);
            const isMaxLevel = isEquipmentAtMaxLevel(equipType, currentLevel);
            const isChecked = isMaxLevel ? true : (equipState.checked !== false);
            const customMaxLevel = plannerState?.customMaxLevel?.[equipType] ?? maxLevel;
            const isOverLeveled = Boolean(plannerState && currentLevel >= customMaxLevel && !isMaxLevel);

            const equipToggle = /** @type {HTMLInputElement | null} */ (equipEl.querySelector('input[type="checkbox"]'));
            if (equipToggle) {
                equipToggle.checked = isChecked;
                equipToggle.disabled = isMaxLevel;
                if (isMaxLevel) {
                    equipToggle.setAttribute('disabled', '');
                    equipToggle.setAttribute('aria-disabled', 'true');
                } else {
                    equipToggle.removeAttribute('disabled');
                    equipToggle.removeAttribute('aria-disabled');
                }
            }

            const switchLabel = equipEl.querySelector('label.switch');
            if (switchLabel) {
                if (isMaxLevel) {
                    switchLabel.setAttribute('title', translate('views.planner.maxEquipmentAlwaysEnabled'));
                } else {
                    switchLabel.removeAttribute('title');
                }
            }

            const equipImage = equipEl.querySelector('.equipment-image');
            if (equipImage) {
                equipImage.classList.toggle('grayscale', !isChecked);
                equipImage.classList.toggle('gold-glow', isMaxLevel);
                equipImage.classList.toggle('over-leveled-glow', isOverLeveled);
            }

            const equipLabel = /** @type {HTMLElement | null} */ (equipEl.querySelector('.equipment-info > span'));
            if (equipLabel) {
                equipLabel.textContent = getEquipmentDisplayName(equipKey);
                equipLabel.dataset.i18n = getEquipmentNameI18nKey(equipKey);
                equipLabel.classList.toggle('over-leveled-glow', isOverLeveled);
            }
        });
    });
}

/**
 * Initializes and populates the Hero Equipment Planner carousel slides, swipe gestures, and pagination dots.
 * @param {Record<string, import('../../core/types.js').HeroItem>} heroesState - Player's hero equipment state data.
 * @param {import('../../core/types.js').PlannerState} plannerState - Planner state object with custom max level limits.
 */
export function initializeHeroPlannerCarousel(heroesState, plannerState) {
    const carouselContent = dom.planner?.heroCarouselContent;
    const plannerPageDots = dom.planner?.plannerPageDots;
    if (!carouselContent || !plannerPageDots) return;

    const activeSoon = getActiveCustomComingSoon(heroesState);
    const comingSoonSig = activeSoon ? `${activeSoon.heroKey}:${activeSoon.item.type}:${activeSoon.item.releaseMonth || ''}` : '';

    // If carousel is already populated with matching custom equipment, just update switch states
    // to preserve animations and prevent re-rendering "snap"
    if (carouselContent.children.length > 0 && carouselContent.dataset.comingSoonSig === comingSoonSig) {
        updateExistingHeroSwitches(heroesState, plannerState);
        return;
    }

    const wasAlreadyPopulated = carouselContent.children.length > 0;
    carouselContent.replaceChildren();
    carouselContent.dataset.comingSoonSig = comingSoonSig;
    const heroKeys = Object.keys(heroData);

    heroKeys.forEach(heroKey => {
        const hero = heroData[heroKey];
        const heroState = heroesState[hero.name] || heroesState[heroKey] || { level: 1, enabled: true, equipment: {} };

        const heroPage = document.createElement('div');
        heroPage.className = 'hero-page';
        heroPage.dataset.heroKey = hero.key || heroKey;
        heroPage.dataset.heroName = hero.name;

        const headerSection = document.createElement('div');
        headerSection.className = 'hero-header-section';

        const infoAndName = document.createElement('div');
        infoAndName.className = 'hero-info-and-name';
        infoAndName.appendChild(createHeroIcon(hero, { sizeClass: 'hero-icon-planner' }));

        const heroNameSpan = document.createElement('span');
        heroNameSpan.className = 'hero-name-text';
        heroNameSpan.textContent = translate(`entities.heroes.${heroKey}`);
        heroNameSpan.dataset.i18n = `entities.heroes.${heroKey}`;
        infoAndName.appendChild(heroNameSpan);

        const infoBtn = document.createElement('button');
        infoBtn.className = 'info-btn';
        infoBtn.dataset.info = 'views.planner.heroCarouselHelp';
        infoBtn.setAttribute('aria-label', translate('actions.showInfo'));
        infoBtn.dataset.i18nAriaLabel = 'actions.showInfo';
        infoBtn.innerHTML = '<clashcalc-assets-svg name="info" class="info-icon" height="16" width="16"></clashcalc-assets-svg>';
        infoAndName.appendChild(infoBtn);

        headerSection.appendChild(infoAndName);

        const toggleSwitch = document.createElement('div');
        toggleSwitch.className = 'hero-toggle-switch';

        const switchLabel = document.createElement('label');
        switchLabel.className = 'switch large-switch';

        const heroKeyKebab = toKebabCase(heroKey);
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.id = `planner-${heroKeyKebab}-toggle`;
        checkbox.name = `planner-${heroKeyKebab}-toggle`;
        checkbox.checked = heroState.enabled !== false;
        checkbox.setAttribute('aria-label', translate('views.planner.toggleEquipment', {
            name: translate(`entities.heroes.${heroKey}`) || hero.name
        }));
        switchLabel.appendChild(checkbox);

        const slider = document.createElement('span');
        slider.className = 'slider round';
        switchLabel.appendChild(slider);

        toggleSwitch.appendChild(switchLabel);
        headerSection.appendChild(toggleSwitch);
        heroPage.appendChild(headerSection);

        const equipmentList = document.createElement('div');
        equipmentList.className = 'equipment-list';

        getHeroEquipmentList(hero, heroState).forEach(equip => {
            const equipState = heroState.equipment?.[equip.key] || heroState.equipment?.[equip.name] || {};
            const equipmentItem = createEquipmentItem({
                equip,
                equipState,
                plannerState,
                idPrefix: `planner-${heroKey}`
            });
            equipmentList.appendChild(equipmentItem);
        });

        heroPage.appendChild(equipmentList);
        carouselContent.appendChild(heroPage);
    });

    let dotsHtml = '';
    heroKeys.forEach((_, index) => {
        dotsHtml += `<span class="dot" data-index="${index}"></span>`;
    });
    plannerPageDots.innerHTML = dotsHtml;

    updatePageDots(getCurrentHeroIndex());

    // Refresh planner layout handles only when rebuilding an already-mounted carousel
    if (wasAlreadyPopulated) {
        refreshLayout('planner');
    }
}
