import { CUSTOM_SHOP_OFFER_LIMITS, ORE_TYPES } from '../../core/constants.js';
import { shopOfferData, SHOP_OFFER_ORDER } from '../../data/incomeSources/shopOffers.js';

import { state } from '../../core/state.js';
import { handleStateUpdate } from '../../core/stateManager.js';

import { bindNumericInput, bindSelectInput } from '../common/formBindingUtils.js';
import { initializeOfferGrid } from '../common/offerGrid.js';
import { dom } from '../../dom/domElements.js';
import { renderShopOfferGrid, renderShopOfferRow, renderShopOfferSelectorContent } from './shopOffersDisplay.js';

const boundShopOffersLanguageScopes = new WeakSet();
let hasAttachedShopOffersLanguageListener = false;

function ensureCustomShopOfferState() {
    if (!state.income.shopOffers) {
        state.income.shopOffers = { selectedSet: 'custom' };
    }
    const existing = state.income.shopOffers.custom || {};
    state.income.shopOffers.custom = {
        shiny: Number(existing.shiny) || 0,
        glowy: Number(existing.glowy) || 0,
        starry: Number(existing.starry) || 0,
        priceTier: typeof existing.priceTier === 'string' ? existing.priceTier : ''
    };
    return state.income.shopOffers.custom;
}

function updateShopOfferState(offerId, oreType, count) {
    const selector = dom.income?.shopOffers?.dropdown;
    const setKey = selector ? selector.value : '0';
    if (setKey === '0' || setKey === 'custom') return;

    handleStateUpdate(() => {
        if (!state.income.shopOffers) {
            state.income.shopOffers = { selectedSet: setKey };
        }
        state.income.shopOffers.selectedSet = setKey;
        if (!state.income.shopOffers[setKey]) {
            state.income.shopOffers[setKey] = {};
        }

        if (count > 0) {
            state.income.shopOffers[setKey][offerId] = count;
        } else {
            delete state.income.shopOffers[setKey][offerId];
        }
    });
}

/**
 * Initializes Shop Offers dropdown bindings, custom inputs, offer grid interactions, and state updates.
 * @param {any} [scope=null] - Optional route lifecycle scope for language change listener cleanup.
 */
export function initializeShopOffers(scope = null) {
    const selector = dom.income?.shopOffers?.dropdown;
    const container = dom.income?.shopOffers?.checkboxes;
    if (!selector || !container) return;

    renderShopOfferSelectorContent();

    bindSelectInput(selector, {
        numeric: false,
        onUpdate: (newSetKey) => {
            const setKey = String(newSetKey);
            if (!state.income.shopOffers) state.income.shopOffers = {};
            state.income.shopOffers.selectedSet = setKey;
            if (setKey === 'custom') {
                ensureCustomShopOfferState();
            } else if (!state.income.shopOffers[setKey]) {
                state.income.shopOffers[setKey] = {};
            }
        },
        afterUpdate: () => {
            renderShopOfferGrid(state.income.shopOffers);
        }
    });

    const customCostDropdown = dom.income?.shopOffers?.customCostDropdown;
    if (customCostDropdown) {
        bindSelectInput(customCostDropdown, {
            numeric: false,
            onUpdate: (newTier) => {
                const custom = ensureCustomShopOfferState();
                custom.priceTier = String(newTier || '');
            }
        });
    }

    const customInputs = dom.income?.shopOffers?.customInputs;
    if (customInputs) {
        for (const ore of ORE_TYPES) {
            const input = customInputs[ore];
            if (!input) continue;
            const { max } = CUSTOM_SHOP_OFFER_LIMITS[ore];
            bindNumericInput(input, {
                inputName: ore,
                validation: true,
                popover: {
                    min: 0,
                    max,
                    showRange: true
                },
                onUpdate: (val) => {
                    const custom = ensureCustomShopOfferState();
                    custom[ore] = val;
                }
            });
        }
    }

    if (scope && typeof scope.listen === 'function') {
        if (!boundShopOffersLanguageScopes.has(scope)) {
            boundShopOffersLanguageScopes.add(scope);
            scope.listen(document, 'languageChanged', renderShopOfferSelectorContent);
        }
    } else if (!hasAttachedShopOffersLanguageListener && typeof document !== 'undefined') {
        hasAttachedShopOffersLanguageListener = true;
        document.addEventListener('languageChanged', renderShopOfferSelectorContent);
    }

    const getDynamicOffers = () => {
        const sel = selector.value;
        if (sel === '0' || sel === 'custom' || !shopOfferData[sel] || shopOfferData[sel].disabled) return [];
        return Object.entries(shopOfferData[sel])
            .filter(([id]) => id !== 'townHallLevel' && id !== 'disabled' && id !== 'name')
            .sort(([idA], [idB]) => (SHOP_OFFER_ORDER[idA] || 99) - (SHOP_OFFER_ORDER[idB] || 99))
            .map(([id, data]) => ({ ...data, id }));
    };

    initializeOfferGrid({
        container,
        offers: [],
        onStateChange: updateShopOfferState,
        renderRow: renderShopOfferRow,
        getDynamicOffers
    });
}
