import { usesStarryOre } from '../../data/equipmentCommonData.js';
import { translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';
import { resolvePriorityListEquipmentStatus } from '../../domain/planner/stepRecommendationDomain.js';

import { hideCardHelpPopover, isCardHelpPopoverPinned, showCardHelpPopover } from '../../utils/cardHelpPopover.js';
import { formatDate } from '../../utils/dateUtils.js';
import { getEquipmentDisplayName } from '../../utils/equipmentMetadata.js';
import { formatNumber, updateCalculatedValue } from '../../utils/numberFormatter.js';
import { escapeHTML, toCamelCase } from '../../utils/stringUtils.js';
import { getSVG } from '../../utils/svgManager.js';

import {
    initializePriorityEditorShell,
    renderHeroEquipmentGrid
} from './priorityListGridDisplay.js';
import { getGlobalPriorityList, getStepOrderErrors } from './priorityListScheduler.js';
import { renderSuggestionsAndErrors } from './priorityListSuggestionsDisplay.js';

/**
 * Attaches help and stored ore popovers to a priority list item.
 * @param {HTMLElement} oresEl
 * @param {Object} item
 * @param {string|number} startLevel
 * @param {string} heroName
 * @param {string} equipName
 */
function attachPriorityOresPopover(oresEl, item, startLevel, heroName, equipName) {
    const currentLang = state.uiSettings?.language || 'en';
    const equipmentName = getEquipmentDisplayName(item.key || item.name);
    const popoverBadgeHtml = item.blockedByReleaseDate && item.releaseDate
        ? `<span class="popover-badge">${translate('views.equipment.estimatedRelease', {
            date: formatDate(item.releaseDate, { month: 'short', day: 'numeric', year: 'numeric' }, currentLang)
        })}</span>`
        : (item.bottleneckOre
            ? `<span class="popover-badge">${translate('views.income.ores.bottleneckLabel')}: <span class="ore-text-${item.bottleneckOre}">${translate('entities.ores.' + item.bottleneckOre)}</span></span>`
            : '');

    const popoverBodyLeadKey = item.blockedByReleaseDate
        ? 'views.income.ores.tooltipReachedRelease'
        : (item.bottleneckOre ? 'views.income.ores.tooltipReached' : '');

    const popoverContent = {
        header: `
            <clashcalc-assets-image src="${item.image}" alt="${equipmentName}" class="popover-img" size="thumbnail"></clashcalc-assets-image>
            <div class="popover-title-group">
                <span class="popover-title">${equipmentName} (${startLevel} &rarr; ${item.targetLevel})</span>
                ${popoverBadgeHtml}
            </div>
        `,
        body: `
            ${popoverBodyLeadKey ? `<p data-i18n="${popoverBodyLeadKey}">${translate(popoverBodyLeadKey)}</p>` : ''}
            <p data-i18n="views.income.prospector.tooltipConsider">${translate('views.income.prospector.tooltipConsider')}</p>
            <div class="popover-chest-breakdown popover-ores-breakdown">
                <div class="popover-range-label" data-i18n="views.income.ores.tooltipRequired">${translate('views.income.ores.tooltipRequired')}</div>
                <div class="popover-chest-ranges-row popover-ores-ranges-row">
                    <div class="chest-ore-inline-chip popover-ore-inline-chip">
                        <span><strong>${formatNumber(item.requiredOres.shiny)}</strong></span>
                        <clashcalc-assets-image src="assets/shiny_ore.png" alt="${translate('entities.ores.shiny')}" data-i18n-alt="entities.ores.shiny" class="ore-mini-icon"></clashcalc-assets-image>
                    </div>
                    <div class="chest-ore-inline-chip popover-ore-inline-chip">
                        <span><strong>${formatNumber(item.requiredOres.glowy)}</strong></span>
                        <clashcalc-assets-image src="assets/glowy_ore.png" alt="${translate('entities.ores.glowy')}" data-i18n-alt="entities.ores.glowy" class="ore-mini-icon"></clashcalc-assets-image>
                    </div>
                    ${(item.requiredOres.starry > 0 || usesStarryOre((state.heroes[heroName]?.equipment?.[item.key] || state.heroes[heroName]?.equipment?.[equipName])?.type)) ? `
                    <div class="chest-ore-inline-chip popover-ore-inline-chip">
                        <span><strong>${formatNumber(item.requiredOres.starry)}</strong></span>
                        <clashcalc-assets-image src="assets/starry_ore.png" alt="${translate('entities.ores.starry')}" data-i18n-alt="entities.ores.starry" class="ore-mini-icon"></clashcalc-assets-image>
                    </div>` : ''}
                </div>
            </div>
        `
    };

    const triggerShow = () => {
        showCardHelpPopover(oresEl, popoverContent, { isToggle: true });
    };

    oresEl.addEventListener('click', (e) => {
        e.stopPropagation();
        triggerShow();
    });

    oresEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            triggerShow();
        }
    });

    oresEl.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'touch') return;
        showCardHelpPopover(oresEl, popoverContent);
    });
    oresEl.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'touch') return;
        const related = /** @type {Node | null} */ (e.relatedTarget);
        if (related && document.getElementById('card-help-popover')?.contains(related)) return;
        if (!isCardHelpPopoverPinned()) {
            hideCardHelpPopover();
        }
    });
}

/**
 * Renders the empty state card inside the priority list modal editor based on equipment status.
 * @param {HTMLElement} editor
 * @param {ReturnType<typeof resolvePriorityListEquipmentStatus>} eqStatus
 */
function renderPriorityModalEmptyState(editor, eqStatus) {
    const actionBtnHtml = eqStatus.canAddCustomComingSoon ? `
        <div class="empty-state-actions">
            <button type="button" id="priority-modal-add-coming-soon-btn" class="animated-btn btn-accent btn--sm">
                <span class="animated-btn-icon-wrapper">
                    <clashcalc-assets-svg name="plus"></clashcalc-assets-svg>
                </span>
                <span class="animated-btn-text" data-i18n="views.equipment.addComingSoonTitle">${escapeHTML(translate('views.equipment.addComingSoonTitle'))}</span>
            </button>
        </div>
    ` : '';

    if (eqStatus.status === 'trueMaxed') {
        editor.innerHTML = `
            <div class="maxed-empty-state planner-maxed-empty-state">
                <clashcalc-assets-svg name="trophy" class="empty-state-icon" height="40" width="40"></clashcalc-assets-svg>
                <h4 class="empty-state-title" data-i18n="views.equipment.emptyState.maxedTitle">${escapeHTML(translate('views.equipment.emptyState.maxedTitle'))}</h4>
                <p class="empty-state-desc" data-i18n="views.planner.priorityModalMaxedDesc">${escapeHTML(translate('views.planner.priorityModalMaxedDesc'))}</p>
                ${actionBtnHtml}
            </div>
        `;
        return;
    }

    if (eqStatus.status === 'releasedMaxedUnreleasedAvailable') {
        editor.innerHTML = `
            <div class="maxed-empty-state planner-maxed-empty-state">
                <clashcalc-assets-svg name="trophy" class="empty-state-icon" height="40" width="40"></clashcalc-assets-svg>
                <h4 class="empty-state-title" data-i18n="views.planner.releasedMaxedTitle">${escapeHTML(translate('views.planner.releasedMaxedTitle'))}</h4>
                <p class="empty-state-desc" data-i18n="views.planner.priorityModalUnreleasedDesc">${escapeHTML(translate('views.planner.priorityModalUnreleasedDesc'))}</p>
                ${actionBtnHtml}
            </div>
        `;
        return;
    }

    if (eqStatus.status === 'customMaxReached') {
        editor.innerHTML = `
            <div class="maxed-empty-state planner-maxed-empty-state">
                <clashcalc-assets-svg name="sliders" class="empty-state-icon empty-state-icon--accent" height="40" width="40"></clashcalc-assets-svg>
                <h4 class="empty-state-title" data-i18n="views.planner.customMaxReachedTitle">${escapeHTML(translate('views.planner.customMaxReachedTitle'))}</h4>
                <p class="empty-state-desc" data-i18n="views.planner.priorityModalCustomMaxDesc">${escapeHTML(translate('views.planner.priorityModalCustomMaxDesc'))}</p>
            </div>
        `;
        return;
    }

    if (eqStatus.status === 'trackedMaxedWithExcluded') {
        editor.innerHTML = `
            <div class="maxed-empty-state planner-maxed-empty-state">
                <clashcalc-assets-svg name="check-circle-filled" class="empty-state-icon empty-state-icon--accent" height="40" width="40"></clashcalc-assets-svg>
                <h4 class="empty-state-title" data-i18n="views.planner.trackedMaxedTitle">${escapeHTML(translate('views.planner.trackedMaxedTitle'))}</h4>
                <p class="empty-state-desc" data-i18n="views.planner.priorityModalTrackedMaxedDesc">${escapeHTML(translate('views.planner.priorityModalTrackedMaxedDesc'))}</p>
            </div>
        `;
        return;
    }

    editor.innerHTML = `<p class="placeholder-text" data-i18n="views.planner.priorityPlaceholder">${escapeHTML(translate('views.planner.priorityPlaceholder'))}</p>`;
}

/**
 * Renders draggable priority cards into the editor container.
 * @param {Array<any>} [globalPriorityList]
 * @param {Array<any>|null} [suggestions]
 */
export function renderDraggableList(globalPriorityList, suggestions) {
    const editor = document.getElementById('priority-list-editor');
    if (!editor) return;

    const prevValues = {};
    const oldItems = editor.querySelectorAll('.priority-list-editor-item');
    oldItems.forEach(item => {
        const htmlItem = /** @type {HTMLElement} */ (item);
        const { heroName, equipName, step } = htmlItem.dataset;
        if (heroName && equipName && step) {
            const key = `${heroName}-${equipName}-${step}`;
            const shinySpan = item.querySelector('.shiny-val');
            const glowySpan = item.querySelector('.glowy-val');
            const starrySpan = item.querySelector('.starry-val');
            if (shinySpan && glowySpan && starrySpan) {
                prevValues[key] = {
                    shiny: parseInt(shinySpan.textContent.replace(/[^0-9]/g, ''), 10) || 0,
                    glowy: parseInt(glowySpan.textContent.replace(/[^0-9]/g, ''), 10) || 0,
                    starry: parseInt(starrySpan.textContent.replace(/[^0-9]/g, ''), 10) || 0
                };
            }
        }
    });

    editor.replaceChildren();

    if (!globalPriorityList) {
        const { globalPriorityList: newList, suggestions: newSuggestions } = getGlobalPriorityList();
        globalPriorityList = newList;
        suggestions = newSuggestions;
    }

    const resetButton = /** @type {HTMLElement|null} */ (document.getElementById('reset-priority-list-modal-btn'));
    const infoButton = /** @type {HTMLElement|null} */ (document.getElementById('priority-list-modal-info-btn'));
    if (resetButton) {
        resetButton.hidden = globalPriorityList.length === 0;
    }
    if (infoButton) {
        infoButton.hidden = globalPriorityList.length !== 0;
    }

    const eqStatus = resolvePriorityListEquipmentStatus(state.heroes, state.planner);
    const chipContainer = /** @type {HTMLElement|null} */ (document.querySelector('.equipment-chip-container'));
    const gridContainer = chipContainer?.querySelector('.hero-equipment-grid');
    const hasGridChips = gridContainer ? gridContainer.children.length > 0 : eqStatus.totalPlannableCount > 0;
    if (chipContainer) {
        chipContainer.hidden = !hasGridChips;
    }

    if (globalPriorityList.length === 0) {
        renderPriorityModalEmptyState(editor, eqStatus);
        renderSuggestionsAndErrors([], []);
        return;
    }

    const { errorItems } = getStepOrderErrors(globalPriorityList);
    const equipmentsWithErrors = new Set();
    errorItems.forEach(itemKey => {
        const equipName = itemKey.split('-').slice(0, -1).join('-');
        equipmentsWithErrors.add(equipName);
    });

    const effectiveLevels = {};

    globalPriorityList.forEach((item, index) => {
        const heroName = item.heroName;
        const equipName = item.name;
        const levelTrackingKey = `${heroName}|${item.key || equipName}`;

        let startLevel;
        if (equipmentsWithErrors.has(equipName)) {
            startLevel = 'XX';
        } else if (!effectiveLevels[levelTrackingKey]) {
            const heroEq = state.heroes[heroName]?.equipment;
            startLevel = (heroEq?.[item.key] || heroEq?.[equipName])?.level || 1;
        } else {
            startLevel = effectiveLevels[levelTrackingKey];
        }

        let completionDateText;
        const itemKey = `${item.name}-${item.step}`;
        const hasOrderError = errorItems.has(itemKey);

        if (hasOrderError) {
            completionDateText = translate('errors.fixOrder');
        } else if (item.error) {
            completionDateText = item.message;
        } else if (item.completionDate) {
            const currentLang = state.uiSettings?.language || 'en';
            const formattedCompletion = formatDate(item.completionDate, { month: 'short', day: 'numeric', year: 'numeric' }, currentLang);
            completionDateText = item.blockedByReleaseDate
                ? translate('views.planner.completeOnRelease', { date: formattedCompletion })
                : translate('views.planner.completeBy', { date: formattedCompletion });
        } else {
            completionDateText = translate('views.planner.notEnoughIncome');
        }

        const listItem = document.createElement('div');
        listItem.classList.add('priority-list-editor-item');

        const isDraggingAllowed = (errorItems.size === 0) || hasOrderError;

        if (item.error || hasOrderError) {
            listItem.classList.add('error');
        }

        if (!isDraggingAllowed) {
            listItem.classList.add('disabled-dragging');
        }

        listItem.setAttribute('draggable', 'false');
        listItem.dataset.draggable = isDraggingAllowed ? 'true' : 'false';
        listItem.dataset.index = String(index);

        listItem.dataset.heroKey = toCamelCase(heroName);
        listItem.dataset.heroName = heroName;
        listItem.dataset.equipKey = item.key || toCamelCase(equipName);
        listItem.dataset.equipName = equipName;
        listItem.dataset.step = item.step;
        listItem.dataset.startLevel = String(startLevel);

        const key = `${heroName}-${equipName}-${item.step}`;
        const prev = prevValues[key];

        let oresEl = null;
        if (!item.error && !hasOrderError && item.oresPreCompletion && item.requiredOres) {
            const initialShiny = prev ? prev.shiny : (item.oresPreCompletion.shiny || 0);
            const initialGlowy = prev ? prev.glowy : (item.oresPreCompletion.glowy || 0);
            const initialStarry = prev ? prev.starry : (item.oresPreCompletion.starry || 0);

            oresEl = document.createElement('div');
            oresEl.className = 'priority-item-ores';
            oresEl.setAttribute('role', 'button');
            oresEl.setAttribute('tabindex', '0');
            oresEl.setAttribute('aria-label', translate('views.income.ores.storedTitle'));
            oresEl.innerHTML = `
                <span><span class="shiny-val">${formatNumber(initialShiny)}</span> <clashcalc-assets-image src="assets/shiny_ore.png" class="ore-icon-small"></clashcalc-assets-image></span>
                <span><span class="glowy-val">${formatNumber(initialGlowy)}</span> <clashcalc-assets-image src="assets/glowy_ore.png" class="ore-icon-small"></clashcalc-assets-image></span>
                <span><span class="starry-val">${formatNumber(initialStarry)}</span> <clashcalc-assets-image src="assets/starry_ore.png" class="ore-icon-small"></clashcalc-assets-image></span>
            `;
            attachPriorityOresPopover(oresEl, item, startLevel, heroName, equipName);
        }

        listItem.innerHTML = `
            <div class="drag-handle">${getSVG('drag-handle', '', 24, 24, 'currentColor')}</div>
            <clashcalc-assets-image src="${item.image}" alt="${getEquipmentDisplayName(item.key || item.name)}" class="item-image" size="thumbnail"></clashcalc-assets-image>
            <div class="item-details">
                <span class="item-name">${translate('views.planner.stepLevelRange', { n: item.step, x: startLevel, y: item.targetLevel })}</span>
                <div class="priority-item-date">${completionDateText}</div>
            </div>
            <button type="button" class="delete-item-btn" aria-label="${escapeHTML(translate('actions.delete'))}">${getSVG('close', '', 24, 24, 'currentColor')}</button>
        `;

        if (oresEl) {
            const details = listItem.querySelector ? listItem.querySelector('.item-details') : null;
            if (details) {
                const dateEl = details.querySelector ? details.querySelector('.priority-item-date') : null;
                if (dateEl && typeof details.insertBefore === 'function') {
                    details.insertBefore(oresEl, dateEl);
                } else if (typeof details.appendChild === 'function') {
                    details.appendChild(oresEl);
                }
            } else if (typeof listItem.appendChild === 'function') {
                listItem.appendChild(oresEl);
            }
        }

        editor.appendChild(listItem);

        if (prev) {
            const shinyEl = listItem.querySelector('.shiny-val');
            const glowyEl = listItem.querySelector('.glowy-val');
            const starryEl = listItem.querySelector('.starry-val');

            const ores = item.oresPreCompletion || {};
            updateCalculatedValue(shinyEl, ores.shiny || 0);
            updateCalculatedValue(glowyEl, ores.glowy || 0);
            updateCalculatedValue(starryEl, ores.starry || 0);
        }

        effectiveLevels[levelTrackingKey] = item.targetLevel;
    });

    renderSuggestionsAndErrors(globalPriorityList, suggestions);
}

/**
 * Updates priority item values in place without rebuilding the DOM.
 */
export function updateDraggableListValues() {
    const editor = document.getElementById('priority-list-editor');
    if (!editor) return;

    const { globalPriorityList, suggestions } = getGlobalPriorityList();
    const { errorItems } = getStepOrderErrors(globalPriorityList);
    const equipmentsWithErrors = new Set();
    errorItems.forEach(itemKey => {
        const equipName = itemKey.split('-').slice(0, -1).join('-');
        equipmentsWithErrors.add(equipName);
    });

    const effectiveLevels = {};
    const domItems = editor.querySelectorAll('.priority-list-editor-item');

    globalPriorityList.forEach((item, index) => {
        const domItem = domItems[index];
        if (!domItem) return;

        const heroName = item.heroName;
        const equipName = item.name;
        const levelTrackingKey = `${heroName}|${item.key || equipName}`;

        let startLevel;
        if (equipmentsWithErrors.has(equipName)) {
            startLevel = 'XX';
        } else if (!effectiveLevels[levelTrackingKey]) {
            const heroEq = state.heroes[heroName]?.equipment;
            startLevel = (heroEq?.[item.key] || heroEq?.[equipName])?.level || 1;
        } else {
            startLevel = effectiveLevels[levelTrackingKey];
        }

        let completionDateText;
        const itemKey = `${item.name}-${item.step}`;
        const hasOrderError = errorItems.has(itemKey);

        if (hasOrderError) {
            completionDateText = translate('errors.fixOrder');
        } else if (item.error) {
            completionDateText = item.message;
        } else if (item.completionDate) {
            const currentLang = state.uiSettings?.language || 'en';
            const formattedCompletion = formatDate(item.completionDate, { month: 'short', day: 'numeric', year: 'numeric' }, currentLang);
            completionDateText = item.blockedByReleaseDate
                ? translate('views.planner.completeOnRelease', { date: formattedCompletion })
                : translate('views.planner.completeBy', { date: formattedCompletion });
        } else {
            completionDateText = translate('views.planner.notEnoughIncome');
        }

        const dateEl = domItem.querySelector('.priority-item-date');
        if (dateEl) dateEl.textContent = completionDateText;

        const nameEl = domItem.querySelector('.item-name');
        if (nameEl) {
            nameEl.textContent = translate('views.planner.stepLevelRange', { n: item.step, x: startLevel, y: item.targetLevel });
        }

        const shinyEl = domItem.querySelector('.shiny-val');
        const glowyEl = domItem.querySelector('.glowy-val');
        const starryEl = domItem.querySelector('.starry-val');

        if (item.oresPreCompletion) {
            updateCalculatedValue(shinyEl, item.oresPreCompletion.shiny || 0);
            updateCalculatedValue(glowyEl, item.oresPreCompletion.glowy || 0);
            updateCalculatedValue(starryEl, item.oresPreCompletion.starry || 0);
        }

        effectiveLevels[levelTrackingKey] = item.targetLevel;
    });

    renderSuggestionsAndErrors(globalPriorityList, suggestions);
}

/**
 * Full render for priority editor container, hero equipment grid, and draggable list.
 */
export function renderPriorityEditor() {
    const modalBody = document.getElementById('priority-list-modal-body');
    if (!modalBody) return;

    const { gridContainer } = initializePriorityEditorShell(modalBody);
    const { globalPriorityList, suggestions } = getGlobalPriorityList();

    if (gridContainer) {
        renderHeroEquipmentGrid(gridContainer, globalPriorityList);
    }

    renderDraggableList(globalPriorityList, suggestions);
}
