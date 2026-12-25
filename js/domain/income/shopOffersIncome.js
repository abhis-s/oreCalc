import { CUSTOM_SHOP_OFFER_LIMITS } from '../../core/constants.js';
import { shopOfferData } from '../../data/incomeSources/shopOffers.js';
import { currencyData, priceTierRegistry } from '../../data/pricingData.js';
import { getPriceForTier } from '../../utils/incomeUtils.js';

/**
 * Calculates multi-currency costs for a specific price tier given a purchase count.
 *
 * @param {string} priceTier - Price tier registry identifier (e.g. 'tier1').
 * @param {number} purchasedCount - Number of offer packs purchased.
 * @param {Record<string, Record<string, number>> | null} [globalPricing=null] - Optional custom pricing overrides keyed by currency code.
 * @returns {Record<string, number>} Currency costs keyed by ISO currency code.
 */
function calculateOfferCosts(priceTier, purchasedCount, globalPricing = null) {
    const costs = {};

    for (const currencyCode in currencyData) {
        const customForCurrency = globalPricing?.[currencyCode] || null;
        costs[currencyCode] = getPriceForTier(priceTier, currencyCode, customForCurrency) * purchasedCount;
    }

    return costs;
}

/**
 * Clamps a custom shop offer ore value to an integer within [0, max].
 *
 * @param {unknown} value - Raw ore value.
 * @param {number} max - Upper cap for the ore type.
 * @returns {number} Clamped integer ore amount.
 */
function clampCustomOfferOre(value, max) {
    return Math.min(Math.max(Math.trunc(Number(value) || 0), 0), max);
}

/**
 * Calculates ore income and multi-currency costs for Town Hall specific shop offer bundles or custom monthly shop offers.
 *
 * @param {import('../../core/types.js').ShopOffersIncomeState | Record<string, any>} [shopOfferState={ selectedSet: 0, '0': {} }] - Shop offers state.
 * @param {Record<string, Record<string, number>> | null} [globalPricing=null] - Optional custom pricing overrides keyed by currency code.
 * @returns {{ daily: import('../../core/types.js').IncomeTimeframeRates, weekly: import('../../core/types.js').IncomeTimeframeRates, monthly: import('../../core/types.js').IncomeTimeframeRates, bimonthly: import('../../core/types.js').IncomeTimeframeRates }} Breakdown of rates across timeframes.
 */
export function calculateShopOfferIncome(shopOfferState = { selectedSet: 0, '0': {} }, globalPricing = null) {
    let totalShiny = 0;
    let totalGlowy = 0;
    let totalStarry = 0;
    const totalCosts = {};

    let selected = shopOfferState.selectedSet;
    if (selected === undefined || selected === null) {
        const firstKey = Object.keys(shopOfferState).find(k => (
            k !== '0' &&
            k !== 'selectedSet' &&
            k !== 'enabled' &&
            k !== 'purchases' &&
            Object.hasOwn(shopOfferData, k)
        ));
        selected = firstKey || '0';
    }
    const setKey = String(selected);

    if (setKey === 'custom') {
        const custom = shopOfferState.custom || {};
        totalShiny = clampCustomOfferOre(custom.shiny, CUSTOM_SHOP_OFFER_LIMITS.shiny.max);
        totalGlowy = clampCustomOfferOre(custom.glowy, CUSTOM_SHOP_OFFER_LIMITS.glowy.max);
        totalStarry = clampCustomOfferOre(custom.starry, CUSTOM_SHOP_OFFER_LIMITS.starry.max);

        const priceTier = typeof custom.priceTier === 'string' ? custom.priceTier : '';
        if (priceTier && Object.hasOwn(priceTierRegistry, priceTier)) {
            const offerCosts = calculateOfferCosts(priceTier, 1, globalPricing);
            for (const currencyCode in offerCosts) {
                totalCosts[currencyCode] = (totalCosts[currencyCode] || 0) + offerCosts[currencyCode];
            }
        }
    } else if (setKey && setKey !== '0' && Object.hasOwn(shopOfferData, setKey)) {
        const currentSetData = shopOfferData[setKey];
        const currentSetPurchases = shopOfferState[setKey] || {};

        for (const offerKey in currentSetPurchases) {
            const purchasedCount = currentSetPurchases[offerKey];
            const offer = currentSetData ? currentSetData[offerKey] : null;
            if (purchasedCount > 0 && offer) {
                totalShiny += (offer.shiny || 0) * purchasedCount;
                totalGlowy += (offer.glowy || 0) * purchasedCount;
                totalStarry += (offer.starry || 0) * purchasedCount;

                if (offer.priceTier) {
                    const offerCosts = calculateOfferCosts(offer.priceTier, purchasedCount, globalPricing);
                    for (const currencyCode in offerCosts) {
                        totalCosts[currencyCode] = (totalCosts[currencyCode] || 0) + offerCosts[currencyCode];
                    }
                }
            }
        }
    }

    const monthly = { shiny: totalShiny, glowy: totalGlowy, starry: totalStarry, ...totalCosts };
    const daily = { shiny: monthly.shiny / 30, glowy: monthly.glowy / 30, starry: monthly.starry / 30 };
    const weekly = { shiny: daily.shiny * 7, glowy: daily.glowy * 7, starry: daily.starry * 7 };
    const bimonthly = { shiny: monthly.shiny * 2, glowy: monthly.glowy * 2, starry: monthly.starry * 2 };

    for (const currencyCode in totalCosts) {
        daily[currencyCode] = monthly[currencyCode] / 30;
        weekly[currencyCode] = daily[currencyCode] * 7;
        bimonthly[currencyCode] = monthly[currencyCode] * 2;
    }

    return { daily, weekly, monthly, bimonthly };
}
