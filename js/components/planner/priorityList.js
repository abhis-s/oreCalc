import { translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';
import { resolvePriorityListEquipmentStatus } from '../../domain/planner/stepRecommendationDomain.js';

import { formatDate } from '../../utils/dateUtils.js';
import { getEquipmentDisplayName } from '../../utils/equipmentMetadata.js';
import { formatNumber } from '../../utils/numberFormatter.js';
import { escapeHTML } from '../../utils/stringUtils.js';
import { getSVG } from '../../utils/svgManager.js';

import { openPriorityListModal } from './priorityListModalInputs.js';
import { getGlobalPriorityList, getStepOrderErrors } from './priorityListScheduler.js';

let loadingTimeoutId = null;
let forceRender = false;

/**
 * Formats an ore count into a compact label (e.g. 56060 -> "56.1k") while keeping values < 1000 exact.
 * @param {number} value
 * @returns {string}
 */
function formatCompactOreCount(value) {
    const safe = Math.max(0, Number(value) || 0);
    if (safe < 1000) return String(Math.round(safe));
    return `${(Math.round(safe / 100) / 10).toFixed(1).replace(/\.0$/, '')}k`;
}

/**
 * Renders the jumping dots loader inside the priority list container.
 * @param {HTMLElement} container
 */
function renderPriorityListLoader(container) {
    container.innerHTML = `
        <div class="priority-list-loader">
            <span class="button-loader"><span></span><span></span><span></span></span>
        </div>
    `;
}

/**
 * Creates a compact action button for priority list card empty states.
 * @param {string} iconName
 * @param {string} label
 * @returns {HTMLButtonElement}
 */
function createCardActionButton(iconName, label) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'priority-card-action-btn';
    btn.innerHTML = `<clashcalc-assets-svg name="${escapeHTML(iconName)}" width="15" height="15"></clashcalc-assets-svg><span>${escapeHTML(label)}</span>`;
    btn.addEventListener('click', () => {
        openPriorityListModal();
    });
    return btn;
}

/**
 * Renders empty state content inside the priority list card based on overall equipment status.
 * @param {HTMLElement} container
 * @param {ReturnType<typeof resolvePriorityListEquipmentStatus>} eqStatus
 */
function renderPriorityCardEmptyState(container, eqStatus) {
    const upcomingCount = eqStatus.plannableUnreleasedCount + eqStatus.plannableCustomSoonCount;

    if (eqStatus.status === 'trueMaxed') {
        const emptyState = document.createElement('div');
        emptyState.className = 'maxed-empty-state planner-maxed-empty-state';
        emptyState.innerHTML = `
            <clashcalc-assets-svg name="trophy" class="empty-state-icon" height="40" width="40"></clashcalc-assets-svg>
            <h4 class="empty-state-title" data-i18n="views.equipment.emptyState.maxedTitle">${escapeHTML(translate('views.equipment.emptyState.maxedTitle'))}</h4>
            <p class="empty-state-desc" data-i18n="views.planner.trueMaxedDesc">${escapeHTML(translate('views.planner.trueMaxedDesc'))}</p>
        `;
        container.appendChild(emptyState);
        return;
    }

    if (eqStatus.status === 'releasedMaxedUnreleasedAvailable') {
        const emptyState = document.createElement('div');
        emptyState.className = 'maxed-empty-state planner-maxed-empty-state';
        emptyState.innerHTML = `
            <clashcalc-assets-svg name="trophy" class="empty-state-icon" height="40" width="40"></clashcalc-assets-svg>
            <h4 class="empty-state-title" data-i18n="views.equipment.emptyState.maxedTitle">${escapeHTML(translate('views.equipment.emptyState.maxedTitle'))}</h4>
            <p class="empty-state-desc" data-i18n="views.planner.releasedMaxedDesc">${escapeHTML(translate('views.planner.releasedMaxedDesc'))}</p>
        `;
        emptyState.appendChild(createCardActionButton(
            'experiment',
            translate('views.planner.unreleasedAvailableHint', { count: upcomingCount })
        ));
        container.appendChild(emptyState);
        return;
    }

    if (eqStatus.status === 'customMaxReached') {
        const emptyState = document.createElement('div');
        emptyState.className = 'maxed-empty-state planner-maxed-empty-state';
        emptyState.innerHTML = `
            <clashcalc-assets-svg name="sliders" class="empty-state-icon empty-state-icon--accent" height="40" width="40"></clashcalc-assets-svg>
            <h4 class="empty-state-title" data-i18n="views.planner.customMaxReachedTitle">${escapeHTML(translate('views.planner.customMaxReachedTitle'))}</h4>
            <p class="empty-state-desc" data-i18n="views.planner.customMaxReachedDesc">${escapeHTML(translate('views.planner.customMaxReachedDesc'))}</p>
        `;
        emptyState.appendChild(createCardActionButton('plus', translate('views.planner.addUpgradePlan')));
        container.appendChild(emptyState);
        return;
    }

    if (eqStatus.status === 'trackedMaxedWithExcluded') {
        const emptyState = document.createElement('div');
        emptyState.className = 'maxed-empty-state planner-maxed-empty-state';
        emptyState.innerHTML = `
            <clashcalc-assets-svg name="check-circle-filled" class="empty-state-icon empty-state-icon--accent" height="40" width="40"></clashcalc-assets-svg>
            <h4 class="empty-state-title" data-i18n="views.planner.trackedMaxedTitle">${escapeHTML(translate('views.planner.trackedMaxedTitle'))}</h4>
            <p class="empty-state-desc" data-i18n="views.planner.trackedMaxedDesc">${escapeHTML(translate('views.planner.trackedMaxedDesc'))}</p>
        `;
        emptyState.appendChild(createCardActionButton('plus', translate('views.planner.addUpgradePlan')));
        container.appendChild(emptyState);
        return;
    }

    const emptyWrapper = document.createElement('div');
    emptyWrapper.className = 'priority-card-empty';

    const placeholder = document.createElement('p');
    placeholder.className = 'priority-card-empty__desc';
    placeholder.dataset.i18n = 'views.planner.noPriorityItems';
    placeholder.textContent = translate('views.planner.noPriorityItems');
    emptyWrapper.appendChild(placeholder);

    if (eqStatus.remainingTrackedUpgradesCount > 0) {
        const meta = document.createElement('p');
        meta.className = 'priority-card-empty__meta';
        meta.textContent = translate('views.planner.priorityEmptyRemaining', {
            count: eqStatus.remainingTrackedUpgradesCount
        });
        emptyWrapper.appendChild(meta);
    }

    emptyWrapper.appendChild(createCardActionButton('plus', translate('views.planner.addUpgradePlan')));
    container.appendChild(emptyWrapper);
}

/**
 * Initializes and renders the Planner priority list card, header controls, edit button, and equipment rows.
 * @param {any} [options={}] - Configuration options.
 */
export function initializePriorityList(options = {}) {
    const priorityListCard = document.getElementById('orecalc-planner-priority-list-card');
    if (!priorityListCard) return;

    priorityListCard.replaceChildren();

    const header = document.createElement('div');
    header.classList.add('priority-list-header');

    const title = document.createElement('h3');
    title.className = 'priority-list-title';

    const titleText = document.createElement('span');
    titleText.dataset.i18n = 'views.planner.priorityList';
    titleText.textContent = translate('views.planner.priorityList');
    title.appendChild(titleText);

    const infoBtn = document.createElement('button');
    infoBtn.type = 'button';
    infoBtn.className = 'info-btn';
    infoBtn.dataset.info = 'views.planner.priorityListHelp';
    infoBtn.setAttribute('aria-label', translate('actions.showInfo'));
    infoBtn.dataset.i18nAriaLabel = 'actions.showInfo';
    infoBtn.innerHTML = '<clashcalc-assets-svg name="info" class="info-icon" height="16" width="16"></clashcalc-assets-svg>';
    title.appendChild(infoBtn);

    header.appendChild(title);

    const editButton = document.createElement('button');
    editButton.type = 'button';
    editButton.classList.add('edit-priority-list-btn');
    editButton.setAttribute('aria-label', translate('views.planner.editPriorityList'));
    editButton.innerHTML = getSVG('edit', '', 24, 24, 'currentColor');
    editButton.addEventListener('click', () => {
        openPriorityListModal();
    });
    header.appendChild(editButton);

    priorityListCard.appendChild(header);

    const priorityListContainer = document.createElement('div');
    priorityListContainer.id = 'priority-list-container';
    priorityListContainer.classList.add('priority-list-content');
    priorityListCard.appendChild(priorityListContainer);

    const isCalendarHydrated = state.planner?.calendar?.isHydrated === true;

    if (isCalendarHydrated) {
        forceRender = false;
        if (loadingTimeoutId !== null) {
            clearTimeout(loadingTimeoutId);
            loadingTimeoutId = null;
        }
    }

    const { globalPriorityList, suggestions } = getGlobalPriorityList();
    const { errorItems } = getStepOrderErrors(globalPriorityList);

    const visiblePriorityList = globalPriorityList.filter(item => {
        const heroEq = state.heroes[item.heroName]?.equipment;
        const currentLevel = (heroEq?.[item.key] || heroEq?.[item.name])?.level || 1;
        return item.targetLevel > currentLevel;
    });

    if (visiblePriorityList.length === 0) {
        const eqStatus = resolvePriorityListEquipmentStatus(state.heroes, state.planner);
        renderPriorityCardEmptyState(priorityListContainer, eqStatus);
        return;
    }

    if ((!isCalendarHydrated && !forceRender) || options.loading) {
        renderPriorityListLoader(priorityListContainer);

        if (!loadingTimeoutId && !isCalendarHydrated && !forceRender) {
            loadingTimeoutId = setTimeout(() => {
                forceRender = true;
                loadingTimeoutId = null;
                initializePriorityList();
            }, 1500);
        }
        return;
    }

    let firstErrorIndex = -1;
    visiblePriorityList.forEach((item, index) => {
        const itemKey = `${item.name}-${item.step}`;
        if ((errorItems.has(itemKey) || (item.error && item.message)) && firstErrorIndex === -1) {
            firstErrorIndex = index;
        }
    });

    const itemsToShow = firstErrorIndex === -1 ? visiblePriorityList : visiblePriorityList.slice(0, firstErrorIndex);
    const currentLang = state.uiSettings?.language || 'en';
    const currentYear = new Date().getFullYear();

    const hasOrderOrIncomeIssue = firstErrorIndex !== -1 || visiblePriorityList.some(it => !it.completionDate);
    const lastItem = visiblePriorityList.at(-1);
    const oreTotals = visiblePriorityList.reduce((acc, item) => {
        acc.shiny += item.requiredOres?.shiny || 0;
        acc.glowy += item.requiredOres?.glowy || 0;
        acc.starry += item.requiredOres?.starry || 0;
        return acc;
    }, { shiny: 0, glowy: 0, starry: 0 });

    let daysLeft = null;
    if (!hasOrderOrIncomeIssue && lastItem?.completionDate) {
        const now = new Date();
        const startUtcMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
        const endUtcMs = Date.UTC(
            lastItem.completionDate.getUTCFullYear(),
            lastItem.completionDate.getUTCMonth(),
            lastItem.completionDate.getUTCDate()
        );
        daysLeft = Math.max(0, Math.round((endUtcMs - startUtcMs) / 86400000));
    }

    const summaryGrid = document.createElement('div');
    summaryGrid.className = 'priority-list-summary';

    const planTile = document.createElement('div');
    planTile.className = 'priority-summary-tile';

    const planLabel = document.createElement('span');
    planLabel.className = 'priority-summary-tile__label';
    planLabel.dataset.i18n = 'nav.planner';
    planLabel.textContent = translate('nav.planner');
    planTile.appendChild(planLabel);

    const planValueRow = document.createElement('div');
    planValueRow.className = 'priority-summary-tile__value';
    const stepsText = document.createElement('span');
    stepsText.textContent = translate('views.planner.planStepsCount', { count: visiblePriorityList.length });
    planValueRow.appendChild(stepsText);

    const statusPillVariantClasses = {
        error: 'priority-list-status-pill--error',
        tip: 'priority-list-status-pill--tip'
    };

    const appendStatusPill = ({ variant, svgName, label, countText = '' }) => {
        const statusPill = document.createElement('button');
        statusPill.type = 'button';
        statusPill.className = `priority-list-status-pill ${statusPillVariantClasses[variant]}`;
        statusPill.setAttribute('aria-label', label);
        statusPill.title = label;
        const countMarkup = countText ? `<span>${escapeHTML(countText)}</span>` : '';
        statusPill.innerHTML = `<clashcalc-assets-svg name="${svgName}" width="12" height="12" aria-hidden="true"></clashcalc-assets-svg>${countMarkup}`;
        statusPill.addEventListener('click', () => {
            openPriorityListModal();
        });
        planValueRow.appendChild(statusPill);
    };

    if (hasOrderOrIncomeIssue) {
        const errorLabel = firstErrorIndex !== -1
            ? translate('views.planner.resolveErrorsToViewPlan')
            : translate('views.planner.notEnoughIncome');
        appendStatusPill({ variant: 'error', svgName: 'error', label: errorLabel });
    } else if (suggestions && suggestions.length > 0) {
        const tipLabel = translate('views.planner.tipsCount', { count: suggestions.length });
        appendStatusPill({ variant: 'tip', svgName: 'suggestion', label: tipLabel, countText: String(suggestions.length) });
    }
    planTile.appendChild(planValueRow);
    summaryGrid.appendChild(planTile);

    const createNeedsAttentionValue = () => {
        const errorValueRow = document.createElement('div');
        errorValueRow.className = 'priority-summary-tile__value priority-summary-tile__value--error';
        const errorSpan = document.createElement('span');
        errorSpan.dataset.i18n = 'views.planner.needsAttention';
        errorSpan.textContent = translate('views.planner.needsAttention');
        errorValueRow.appendChild(errorSpan);
        return errorValueRow;
    };

    const finishTile = document.createElement('div');
    finishTile.className = 'priority-summary-tile';

    const finishLabel = document.createElement('span');
    finishLabel.className = 'priority-summary-tile__label';
    finishLabel.dataset.i18n = 'time.remainingTitle';
    finishLabel.textContent = translate('time.remainingTitle');
    finishTile.appendChild(finishLabel);

    if (hasOrderOrIncomeIssue) {
        finishTile.appendChild(createNeedsAttentionValue());
    } else {
        const finishValueRow = document.createElement('div');
        finishValueRow.className = 'priority-summary-tile__value priority-summary-tile__value--accent';
        if (lastItem?.completionDate) {
            /** @type {Intl.DateTimeFormatOptions} */
            const finalDateOpts = lastItem.completionDate.getFullYear() !== currentYear
                ? { month: 'short', day: 'numeric', year: 'numeric' }
                : { month: 'short', day: 'numeric' };
            const dateSpan = document.createElement('span');
            dateSpan.textContent = formatDate(lastItem.completionDate, finalDateOpts, currentLang);
            finishValueRow.appendChild(dateSpan);
        }
        if (daysLeft !== null) {
            const daysChip = document.createElement('span');
            daysChip.className = 'priority-summary-days';
            daysChip.textContent = `${daysLeft}${translate('time.daysSuffix')}`;
            finishValueRow.appendChild(daysChip);
        }
        finishTile.appendChild(finishValueRow);
    }
    summaryGrid.appendChild(finishTile);

    const oresTile = document.createElement('div');
    oresTile.className = 'priority-summary-tile priority-summary-tile--ores';

    const oresLabel = document.createElement('span');
    oresLabel.className = 'priority-summary-tile__label';
    oresLabel.dataset.i18n = 'views.income.ores.requiredTitle';
    oresLabel.textContent = translate('views.income.ores.requiredTitle');
    oresTile.appendChild(oresLabel);

    if (hasOrderOrIncomeIssue) {
        oresTile.appendChild(createNeedsAttentionValue());
    } else {
        const oresRow = document.createElement('div');
        oresRow.className = 'priority-summary-ores';
        const oreTypes = oreTotals.starry > 0 ? ['shiny', 'glowy', 'starry'] : ['shiny', 'glowy'];
        const oreTitleParts = [];
        oreTypes.forEach(ore => {
            const amount = oreTotals[ore] || 0;
            const oreName = translate(`entities.ores.${ore}`);
            oreTitleParts.push(`${formatNumber(amount)} ${oreName}`);
            const chip = document.createElement('span');
            chip.className = 'priority-summary-ore-chip';
            chip.innerHTML = `${escapeHTML(formatCompactOreCount(amount))} <clashcalc-assets-image src="assets/${ore}_ore.png" alt="${escapeHTML(oreName)}" size="thumbnail"></clashcalc-assets-image>`;
            oresRow.appendChild(chip);
        });
        oresTile.title = oreTitleParts.join(' \u00B7 ');
        oresTile.appendChild(oresRow);
    }
    summaryGrid.appendChild(oresTile);

    priorityListContainer.appendChild(summaryGrid);

    const effectiveLevels = {};

    itemsToShow.forEach(item => {
        const equipTrackingKey = `${item.heroName}|${item.key || item.name}`;
        const heroEq = state.heroes[item.heroName]?.equipment;
        const startLevel = effectiveLevels[equipTrackingKey]
            || (heroEq?.[item.key] || heroEq?.[item.name])?.level
            || 1;

        const listItem = document.createElement('div');
        listItem.classList.add('priority-list-item');

        const equipmentInfo = document.createElement('div');
        equipmentInfo.classList.add('equipment-info');

        const imageContainer = document.createElement('div');
        imageContainer.classList.add('equipment-image-container');

        const equipmentImage = document.createElement('clashcalc-assets-image');
        const equipDisplayName = getEquipmentDisplayName(item.key || item.name);
        equipmentImage.setAttribute('src', item.image);
        equipmentImage.setAttribute('alt', equipDisplayName);
        equipmentImage.setAttribute('class', 'equipment-image');
        equipmentImage.setAttribute('size', 'thumbnail');

        const levelBox = document.createElement('div');
        levelBox.classList.add('equipment-level-box');
        levelBox.textContent = item.targetLevel;

        imageContainer.appendChild(equipmentImage);
        imageContainer.appendChild(levelBox);

        const headerRow = document.createElement('div');
        headerRow.className = 'priority-item-header';

        const equipmentName = document.createElement('span');
        equipmentName.className = 'priority-item-name';
        equipmentName.textContent = translate('views.planner.nameStep', { equipmentName: equipDisplayName, step: item.step });
        headerRow.appendChild(equipmentName);

        const levelTransition = document.createElement('span');
        levelTransition.className = 'priority-item-levels';
        levelTransition.innerHTML = `${escapeHTML(translate('views.equipment.lvl'))} ${escapeHTML(String(startLevel))} <clashcalc-assets-svg name="forward" class="priority-item-arrow" width="11" height="11"></clashcalc-assets-svg> ${escapeHTML(String(item.targetLevel))}`;
        headerRow.appendChild(levelTransition);

        let completionDateText;
        if (item.completionDate) {
            /** @type {Intl.DateTimeFormatOptions} */
            const dateOpts = item.completionDate.getFullYear() !== currentYear
                ? { month: 'short', day: 'numeric', year: 'numeric' }
                : { month: 'short', day: 'numeric' };
            const formattedCompletion = formatDate(item.completionDate, dateOpts, currentLang);
            completionDateText = item.blockedByReleaseDate
                ? translate('views.planner.completeOnRelease', { date: formattedCompletion })
                : translate('views.planner.completeBy', { date: formattedCompletion });
        } else {
            completionDateText = translate('views.planner.notEnoughIncome');
        }

        const metaRow = document.createElement('div');
        metaRow.className = 'priority-item-meta';

        const completionDateElement = document.createElement('span');
        completionDateElement.classList.add('priority-item-date');
        if (!item.completionDate) {
            completionDateElement.classList.add('error');
        }
        completionDateElement.textContent = completionDateText;
        metaRow.appendChild(completionDateElement);

        if (item.completionDate && !item.blockedByReleaseDate && item.bottleneckOre) {
            const bottleneckIcon = document.createElement('clashcalc-assets-image');
            const oreLabel = translate(`entities.ores.${item.bottleneckOre}`);
            bottleneckIcon.setAttribute('src', `assets/${item.bottleneckOre}_ore.png`);
            bottleneckIcon.setAttribute('alt', oreLabel);
            bottleneckIcon.setAttribute('class', 'priority-item-bottleneck-icon');
            bottleneckIcon.setAttribute('size', 'thumbnail');
            bottleneckIcon.title = `${translate('views.income.ores.bottleneckLabel')}: ${oreLabel}`;
            metaRow.appendChild(bottleneckIcon);
        }

        const itemTextContent = document.createElement('div');
        itemTextContent.classList.add('item-text-content');
        itemTextContent.appendChild(headerRow);
        itemTextContent.appendChild(metaRow);
        equipmentInfo.appendChild(imageContainer);
        equipmentInfo.appendChild(itemTextContent);
        listItem.appendChild(equipmentInfo);
        priorityListContainer.appendChild(listItem);

        effectiveLevels[equipTrackingKey] = item.targetLevel;
    });

    if (firstErrorIndex !== -1) {
        if (itemsToShow.length > 0) {
            const separator = document.createElement('div');
            separator.className = 'priority-error-truncated-separator';
            priorityListContainer.appendChild(separator);
        }

        const errorMsg = document.createElement('p');
        errorMsg.className = 'priority-error-truncated-msg';
        errorMsg.innerHTML = `${getSVG('error', '', 18, 18, 'currentColor')} <span data-i18n="views.planner.resolveErrorsToViewPlan">${escapeHTML(translate('views.planner.resolveErrorsToViewPlan'))}</span>`;
        priorityListContainer.appendChild(errorMsg);
    }
}

document.addEventListener('priorityListUpdated', () => {
    initializePriorityList();
});
