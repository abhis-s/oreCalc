import { ORE_TYPES } from '../../core/constants.js';
import { shopOfferData, SHOP_OFFER_ORDER } from '../../data/incomeSources/shopOffers.js';
import { currencyData, priceTierRegistry } from '../../data/pricingData.js';
import { translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';

import { getCurrencySymbol, getPriceForTier, toMajorUnits } from '../../utils/incomeUtils.js';
import { formatCurrency, formatNumber, updateCalculatedValue } from '../../utils/numberFormatter.js';

import { renderOfferGrid } from '../common/offerGrid.js';
import { dom } from '../../dom/domElements.js';

function getActivePricingContext() {
    const currencyCode = state.uiSettings?.currency?.code || 'USD';
    const activeTag = state.savedPlayerTags?.[0] || 'DEFAULT0';
    const customPricing = state.allPlayersData?.[activeTag]?.currency?.globalPricing?.[currencyCode] || null;
    return { currencyCode, customPricing };
}

function resolveSelectedShopOfferSet(shopOfferState) {
    let selected = shopOfferState?.selectedSet;
    if (selected === undefined || selected === null) {
        const firstKey = Object.keys(shopOfferState || {}).find(
            k => k !== 'selectedSet' && k !== 'enabled' && k !== 'purchases' && k !== 'custom' && Boolean(shopOfferData[k] && !shopOfferData[k].disabled)
        );
        selected = firstKey || '0';
    }
    return String(selected);
}

function renderShopOfferCustomCostOptions(selectedTier = '') {
    const costSelect = dom.income?.shopOffers?.customCostDropdown;
    if (!costSelect) return;

    const { currencyCode, customPricing } = getActivePricingContext();
    const currencySymbol = getCurrencySymbol(currencyCode);
    const targetValue = typeof selectedTier === 'string' && Object.hasOwn(priceTierRegistry, selectedTier) ? selectedTier : '';

    costSelect.replaceChildren();

    const noneOption = document.createElement('option');
    noneOption.value = '';
    noneOption.dataset.i18n = 'app.none';
    noneOption.textContent = translate('app.none');
    costSelect.appendChild(noneOption);

    for (const tierKey of Object.keys(priceTierRegistry)) {
        const currencyValue = getPriceForTier(tierKey, currencyCode, customPricing);
        const option = document.createElement('option');
        option.value = tierKey;
        option.textContent = `${currencySymbol} ${formatCurrency(toMajorUnits(currencyValue, currencyCode), currencyCode)}`;
        costSelect.appendChild(option);
    }

    costSelect.value = targetValue;
}

/**
 * Renders the options inside the Shop Offer set selection dropdown.
 */
export function renderShopOfferSelectorContent() {
    const selector = dom.income?.shopOffers?.dropdown;
    if (!selector) return;

    const selectedValue = selector.value;
    selector.replaceChildren();

    for (const key in shopOfferData) {
        if (shopOfferData[key]?.disabled) continue;
        const option = document.createElement('option');
        option.value = key;
        const thLevel = shopOfferData[key]?.townHallLevel;
        if (key === '0') {
            option.dataset.i18n = 'app.none';
            option.textContent = translate('app.none');
        } else if (key === 'newSet' || shopOfferData[key]?.name === 'New Set') {
            option.dataset.i18n = 'views.income.shopOffers.newSet';
            option.textContent = translate('views.income.shopOffers.newSet');
        } else if (thLevel) {
            option.dataset.i18n = 'views.income.shopOffers.thSet';
            option.dataset.i18nArgs = JSON.stringify({ th: thLevel });
            option.textContent = translate('views.income.shopOffers.thSet', { th: thLevel });
        } else {
            option.textContent = key;
        }
        selector.appendChild(option);
    }

    const customOption = document.createElement('option');
    customOption.value = 'custom';
    customOption.dataset.i18n = 'views.income.shopOffers.custom';
    customOption.textContent = translate('views.income.shopOffers.custom');
    selector.appendChild(customOption);

    selector.value = selectedValue;

    if (dom.income?.shopOffers?.customCostDropdown) {
        const currentTier = state.income?.shopOffers?.custom?.priceTier ?? dom.income.shopOffers.customCostDropdown.value ?? '';
        renderShopOfferCustomCostOptions(currentTier);
    }
}

/**
 * Renders a single Shop Offer row element with dropdown and checkboxes.
 * @param {any} offer - Shop Offer configuration object.
 * @param {number} offerState - Current purchased quantity for this offer.
 * @returns {HTMLDivElement} Rendered offer grid row DOM element.
 */
export function renderShopOfferRow(offer, offerState) {
    const row = document.createElement('div');
    row.className = 'offer-grid-row';

    const costDisplay = document.createElement('div');
    costDisplay.className = 'offer-cost-display';
    const { currencyCode, customPricing } = getActivePricingContext();
    const currencyValue = getPriceForTier(offer.priceTier, currencyCode, customPricing);
    const currencySymbol = getCurrencySymbol(currencyCode);

    costDisplay.innerHTML = `<span>${currencySymbol} ${formatCurrency(toMajorUnits(currencyValue, currencyCode), currencyCode)}</span>`;

    const oreType = offer.shiny ? 'shiny' : offer.glowy ? 'glowy' : offer.starry ? 'starry' : (offer.id?.includes('glowy') ? 'glowy' : offer.id?.includes('starry') ? 'starry' : 'shiny');
    const oreValue = (offer.shiny || offer.glowy || offer.starry) || 0;
    const oreImage = `assets/${oreType}_ore.png`;
    const oreDisplay = document.createElement('div');
    oreDisplay.className = 'offer-ore-display';
    oreDisplay.innerHTML = `<span>${formatNumber(Math.round(oreValue))}</span><clashcalc-assets-image src="${oreImage}" alt="${translate('entities.ores.' + oreType)}" class="ore-image" size="thumbnail"></clashcalc-assets-image>`;

    row.appendChild(costDisplay);
    row.appendChild(oreDisplay);

    const offerKebab = String(offer.id || '').replace(/_/g, '-');
    const dropdownDiv = document.createElement('div');
    dropdownDiv.className = 'offer-dropdown-instance';
    const select = document.createElement('select');
    select.className = 'offer-select dropdown-style';
    select.id = `shop-offers-${offerKebab}-select`;
    select.name = `shop-offers-${offerKebab}-select`;
    select.dataset.offerId = offer.id;

    const oreName = translate('entities.ores.' + oreType);
    const offerName = `${formatNumber(Math.round(oreValue))} ${oreName}`;
    select.setAttribute('aria-label', translate('views.income.ores.packInput', { name: offerName }));

    const maxPacks = typeof offer.maxPacks === 'number' ? offer.maxPacks : 2;
    for (let i = 0; i <= maxPacks; i++) {
        const option = document.createElement('option');
        option.value = String(i);
        option.textContent = String(i);
        select.appendChild(option);
    }
    select.value = String(offerState || 0);
    dropdownDiv.appendChild(select);
    row.appendChild(dropdownDiv);

    for (let i = 1; i <= 2; i++) {
        const checkboxDiv = document.createElement('div');
        checkboxDiv.className = 'offer-checkbox-instance';
        if (i <= maxPacks) {
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.dataset.offerId = offer.id;
            checkbox.dataset.instance = String(i);
            checkbox.id = `cb-${offerKebab}-${i}`;
            checkbox.name = `cb-${offerKebab}-${i}`;
            checkbox.checked = i <= offerState;

            const oreName = translate('entities.ores.' + oreType);
            const offerName = `${formatNumber(Math.round(oreValue))} ${oreName}`;
            checkbox.setAttribute('aria-label', translate('views.income.ores.packCheckbox', {
                num: i,
                name: offerName
            }));

            checkboxDiv.appendChild(checkbox);

            const checkIcon = document.createElement('clashcalc-assets-svg');
            checkIcon.setAttribute('name', 'check-simple');
            checkIcon.setAttribute('class', 'offer-checkbox-icon');
            checkIcon.setAttribute('width', '14');
            checkIcon.setAttribute('height', '14');
            checkIcon.setAttribute('aria-hidden', 'true');
            checkboxDiv.appendChild(checkIcon);
        }
        row.appendChild(checkboxDiv);
    }

    return row;
}

/**
 * Synchronizes the Shop Offer set dropdown selection with active state.
 * @param {import('../../core/types.js').ShopOffersIncomeState} shopOfferState - Active Shop Offers state object.
 */
export function renderShopOfferSelector(shopOfferState) {
    const selector = dom.income?.shopOffers?.dropdown;
    if (selector) {
        selector.value = resolveSelectedShopOfferSet(shopOfferState);
    }
}

/**
 * Renders the Shop Offers grid (or custom monthly ore panel) based on active set selection and purchase states.
 * @param {import('../../core/types.js').ShopOffersIncomeState} shopOfferState - Active Shop Offers state object.
 */
export function renderShopOfferGrid(shopOfferState) {
    const container = dom.income?.shopOffers?.checkboxes;
    if (!container) return;

    const setKey = resolveSelectedShopOfferSet(shopOfferState);
    const isCustom = setKey === 'custom';

    const customCostRow = dom.income?.shopOffers?.customCostRow;
    const customPanel = dom.income?.shopOffers?.customPanel;
    if (customCostRow) customCostRow.hidden = !isCustom;
    if (customPanel) customPanel.hidden = !isCustom;
    container.hidden = isCustom;

    if (isCustom) {
        if (container.dataset.renderedSet !== 'custom') {
            container.replaceChildren();
            container.style.transition = '';
            container.style.opacity = '';
            container.style.transform = '';
            container.dataset.renderedSet = 'custom';
        }
        const custom = shopOfferState?.custom || {};
        renderShopOfferCustomCostOptions(custom.priceTier || '');

        const customInputs = dom.income?.shopOffers?.customInputs;
        if (customInputs) {
            const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
            for (const ore of ORE_TYPES) {
                const input = customInputs[ore];
                if (!input) continue;
                const nextVal = String(Number(custom[ore]) || 0);
                if (activeEl !== input) {
                    input.value = nextVal;
                }
                input.dataset.lastValidValue = nextVal;
            }
        }
        return;
    }

    const offersForSet = (setKey !== '0' && shopOfferData[setKey] && !shopOfferData[setKey].disabled) ?
        Object.entries(shopOfferData[setKey])
            .filter(([offerId]) => offerId !== 'townHallLevel' && offerId !== 'disabled' && offerId !== 'name')
            .sort(([idA], [idB]) => (SHOP_OFFER_ORDER[idA] || 99) - (SHOP_OFFER_ORDER[idB] || 99))
            .map(([offerId, offer]) => ({
                ...offer,
                id: offerId
            }))
        : [];

    const rows = container.querySelectorAll('.offer-grid-row');
    const isSetChanged = container.dataset.renderedSet !== setKey;
    const needsFullRender = isSetChanged || rows.length === 0 || rows.length !== offersForSet.length;

    if (needsFullRender) {
        container.dataset.renderedSet = setKey;
        renderOfferGrid({
            container,
            offers: offersForSet,
            stateSelector: (offer) => {
                const currentSetPurchases = shopOfferState[setKey] || {};
                return currentSetPurchases[offer.id] || 0;
            },
            renderRow: renderShopOfferRow
        });
    } else {
        const { currencyCode, customPricing } = getActivePricingContext();
        const currencySymbol = getCurrencySymbol(currencyCode);

        offersForSet.forEach((offer, index) => {
            const currentSetPurchases = shopOfferState[setKey] || {};
            const offerState = currentSetPurchases[offer.id] || 0;

            const row = rows[index];
            if (row) {
                const costDisplay = row.querySelector('.offer-cost-display');
                if (costDisplay) {
                    const currencyValue = getPriceForTier(offer.priceTier, currencyCode, customPricing);
                    costDisplay.innerHTML = `<span>${currencySymbol} ${formatCurrency(toMajorUnits(currencyValue, currencyCode), currencyCode)}</span>`;
                }
            }

            const select = container.querySelector(`select[data-offer-id="${offer.id}"]`);
            if (select && Number(select.value) !== offerState) {
                select.value = offerState;
            }

            for (let i = 1; i <= 2; i++) {
                const checkbox = container.querySelector(`input[type="checkbox"][data-offer-id="${offer.id}"][data-instance="${i}"]`);
                if (checkbox) {
                    const expectedChecked = i <= offerState;
                    if (checkbox.checked !== expectedChecked) {
                        checkbox.checked = expectedChecked;
                    }
                }
            }
        });
    }
}

/**
 * Renders calculated Shop Offer ore totals and currency pricing summaries.
 * @param {import('../../core/types.js').IncomeResult} shopOfferIncome - Calculated Shop Offer monthly income object.
 * @param {import('../../core/types.js').UISettingsState} uiSettings - User interface and currency settings state.
 */
export function renderShopOfferIncomeTabDisplay(shopOfferIncome, uiSettings) {
    const currencySelect = dom.appSettings?.currencySelect;
    if (currencySelect && uiSettings?.currency?.code && currencySelect.value !== uiSettings.currency.code) {
        currencySelect.value = uiSettings.currency.code;
    }

    const incomeTabDisplayElements = dom.income.shopOffers.display;
    if (!incomeTabDisplayElements) return;

    updateCalculatedValue(incomeTabDisplayElements.shiny, shopOfferIncome.monthly?.shiny || 0);
    updateCalculatedValue(incomeTabDisplayElements.glowy, shopOfferIncome.monthly?.glowy || 0);
    updateCalculatedValue(incomeTabDisplayElements.starry, shopOfferIncome.monthly?.starry || 0);
    updateCalculatedValue(incomeTabDisplayElements.eur, toMajorUnits(shopOfferIncome.monthly?.EUR || 0, 'EUR'), currencyData.EUR?.decimals ?? 2);
    updateCalculatedValue(incomeTabDisplayElements.usd, toMajorUnits(shopOfferIncome.monthly?.USD || 0, 'USD'), currencyData.USD?.decimals ?? 2);
    if (incomeTabDisplayElements.dynamic) {
        let displayCurrencyCode = uiSettings.currency.code.toUpperCase();
        let displaySymbol = currencyData[uiSettings.currency.code]?.symbol || '';

        if (displayCurrencyCode === 'USD' || displayCurrencyCode === 'EUR' || displayCurrencyCode === 'GBP') {
            displayCurrencyCode = 'GBP';
            displaySymbol = currencyData['GBP']?.symbol || '£';
        }

        const dynamicValue = (shopOfferIncome.monthly?.[displayCurrencyCode] || 0);
        const dynamicDecimals = currencyData[displayCurrencyCode]?.decimals ?? 2;
        updateCalculatedValue(incomeTabDisplayElements.dynamic, toMajorUnits(dynamicValue, displayCurrencyCode), dynamicDecimals);
        incomeTabDisplayElements.dynamicCurrencySymbol.textContent = displaySymbol;
    }
}
