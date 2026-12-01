import { translate } from '../../i18n/translator.js';
import { toCamelCase } from '../../utils/stringUtils.js';

import { getSVG } from '../../utils/svgManager.js';

import { getStepOrderErrors } from './priorityListScheduler.js';

let suggestionsHidden = false;
let previousValidPriorityOrder = null;

/**
 * Returns whether optimization suggestions are currently hidden in the Priority List modal.
 * @returns {boolean} True if suggestions are hidden.
 */
export function getSuggestionsHidden() {
    return suggestionsHidden;
}

/**
 * Sets whether optimization suggestions are hidden in the Priority List modal.
 * @param {boolean} val - True to hide suggestions.
 */
export function setSuggestionsHidden(val) {
    suggestionsHidden = val;
}

/**
 * Returns the cached previous valid priority sequence order.
 * @returns {Array<any>|null} Previous valid priority order array.
 */
export function getPreviousValidPriorityOrder() {
    return previousValidPriorityOrder;
}

/**
 * Stores the previous valid priority sequence order for undo/fallback resolution.
 * @param {Array<any>|null} val - Array of priority order items.
 */
export function setPreviousValidPriorityOrder(val) {
    previousValidPriorityOrder = val;
}

/**
 * Renders optimization suggestions and order validation error alerts.
 * @param {Array<any>} globalPriorityList
 * @param {Array<any>|null} suggestions
 */
export function renderSuggestionsAndErrors(globalPriorityList, suggestions) {
    const errorContainer = document.getElementById('priority-list-message-container');
    const unhideBtn = document.getElementById('unhide-suggestion-btn');
    const listItems = document.querySelectorAll('.priority-list-editor-item');

    if (!errorContainer) return;

    errorContainer.replaceChildren();
    errorContainer.style.display = 'none';
    errorContainer.classList.remove('suggestion-only', 'error');
    if (unhideBtn) {
        unhideBtn.hidden = true;
        unhideBtn.style.display = 'none';
    }

    listItems.forEach(item => item.classList.remove('error', 'suggestion'));
    document.querySelectorAll('.suggestion-bar').forEach(bar => bar.remove());

    const { hasError, errorItems } = getStepOrderErrors(globalPriorityList);

    if (!hasError) {
        previousValidPriorityOrder = null;
    } else {
        const canUndo = previousValidPriorityOrder !== null && previousValidPriorityOrder.length > 0;
        const iconName = canUndo ? 'undo' : 'check';
        const buttonTextKey = canUndo ? 'actions.undo' : 'actions.fix';

        errorContainer.classList.add('error');
        errorContainer.innerHTML += `
            <div class="error-messages-wrapper">
                <p class="error-message">
                    ${getSVG('error', 'error-icon', 20, 20, 'currentColor')}
                    <span>${translate('views.planner.orderError')}</span>
                </p>
            </div>
            <button id="fix-order-btn" class="fix-order-btn success-btn">
                ${getSVG(iconName, '', 18, 18, 'currentColor')}
                <span>${translate(buttonTextKey)}</span>
            </button>
        `;

        listItems.forEach(item => {
            const htmlItem = /** @type {HTMLElement} */ (item);
            const key = `${htmlItem.dataset.equipName}-${htmlItem.dataset.step}`;
            if (errorItems.has(key)) {
                item.classList.add('error');
            }
        });
    }

    const hasSuggestions = suggestions && suggestions.length > 0;

    if (hasSuggestions && !hasError) {
        if (!suggestionsHidden) {
            let suggestionsHtml = `<div class="suggestion-messages-wrapper">`;
            suggestionsHtml += suggestions.map(s => `
                <p class="suggestion-message">
                    ${getSVG('suggestion', 'suggestion-icon', 16, 16, 'currentColor')}
                    <span>${s.message}</span>
                </p>
            `).join('');
            suggestionsHtml += `</div>`;

            errorContainer.classList.add('app-message-box', 'suggestion-only');
            suggestionsHtml += `<button class="hide-suggestion-btn app-message-box-btn" id="hide-suggestion-btn">${translate('actions.hide')}</button>`;

            errorContainer.innerHTML += suggestionsHtml;

            suggestions.forEach(suggestion => {
                const { itemToMove, itemsToMove, moveBefore } = suggestion;
                const items = itemsToMove || (itemToMove ? [itemToMove] : []);

                items.forEach(itm => {
                    const itmHeroKey = toCamelCase(itm.heroName || '');
                    const itmEquipKey = toCamelCase(itm.name || '');
                    const itemToMoveElement = Array.from(listItems).find(el => {
                        const htmlEl = /** @type {HTMLElement} */ (el);
                        const matchHero = htmlEl.dataset.heroKey === itmHeroKey || htmlEl.dataset.heroName === itm.heroName;
                        const matchEquip = htmlEl.dataset.equipKey === itmEquipKey || htmlEl.dataset.equipName === itm.name;
                        return matchHero && matchEquip && htmlEl.dataset.step == itm.step;
                    });
                    if (itemToMoveElement) {
                        itemToMoveElement.classList.add('suggestion');
                    }
                });

                if (moveBefore) {
                    const beforeHeroKey = toCamelCase(moveBefore.heroName || '');
                    const beforeEquipKey = toCamelCase(moveBefore.name || '');
                    const moveBeforeElement = Array.from(listItems).find(el => {
                        const htmlEl = /** @type {HTMLElement} */ (el);
                        const matchHero = htmlEl.dataset.heroKey === beforeHeroKey || htmlEl.dataset.heroName === moveBefore.heroName;
                        const matchEquip = htmlEl.dataset.equipKey === beforeEquipKey || htmlEl.dataset.equipName === moveBefore.name;
                        return matchHero && matchEquip && htmlEl.dataset.step == moveBefore.step;
                    });
                    if (moveBeforeElement) {
                        if (!moveBeforeElement.previousElementSibling?.classList.contains('suggestion-bar')) {
                            const suggestionBar = document.createElement('div');
                            suggestionBar.className = 'suggestion-bar';
                            moveBeforeElement.parentNode.insertBefore(suggestionBar, moveBeforeElement);
                        }
                    }
                }
            });
        } else if (!hasError && suggestionsHidden) {
            if (unhideBtn) {
                unhideBtn.hidden = false;
                unhideBtn.style.display = 'flex';
                const badge = unhideBtn.querySelector('#suggestion-badge');
                if (badge) badge.textContent = String(suggestions.length);
            }
        }
    }

    if (hasError || (hasSuggestions && !suggestionsHidden)) {
        errorContainer.style.display = 'flex';
    }
}
