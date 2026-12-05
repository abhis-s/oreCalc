/**
 * Queries and caches DOM element references for the App Settings tab and related modals.
 *
 * @returns {Record<string, any>} App settings DOM element references.
 */
export function getAppSettingsDOMElements() {
    return {
        currencySelect: document.getElementById('currency-select'),
        languageSelect: document.getElementById('app-language-select') || document.getElementById('settings-language-select') || document.getElementById('language-select'),
        openGlobalPricingBtn: document.getElementById('open-global-pricing-btn'),
        globalPricingModal: document.getElementById('global-pricing-modal'),
        closeGlobalPricingModalBtn: document.getElementById('close-global-pricing-modal-btn'),
        globalPricingCurrencySelect: document.getElementById('global-pricing-currency-select'),
        globalPricingGridBody: document.getElementById('global-pricing-grid-body'),
        globalPricingCustomHeader: document.getElementById('global-pricing-custom-header'),
        saveGlobalPricingBtn: document.getElementById('save-global-pricing-btn'),
        resetGlobalPricingBtn: document.getElementById('reset-global-pricing-btn'),
        cancelGlobalPricingBtn: document.getElementById('cancel-global-pricing-modal-btn')
    };
}
