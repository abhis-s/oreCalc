import { currencyData } from '../data/pricingData.js';
import { getLocale } from '../data/languagesData.js';
import { state } from '../core/state.js';

const numberFormatCache = new Map();
let currentLocaleCode = 'en';

/**
 * Resolves current language code for formatting, prioritizing state if available.
 * @returns {string}
 */
function resolveLanguage() {
    return state?.uiSettings?.language || currentLocaleCode || 'en';
}

/**
 * Sets the active locale used for number and currency formatting.
 * Decouples formatting utility from Tier 3 state.
 * @param {string} [lang]
 */
export function setNumberFormatterLocale(lang) {
    if (typeof lang === 'string' && lang.trim()) {
        currentLocaleCode = lang.trim();
    }
}

/**
 * Retrieves a cached Intl.NumberFormat instance.
 *
 * @param {string} locale - Locale code.
 * @param {Intl.NumberFormatOptions} [options] - Formatter configuration options.
 * @returns {Intl.NumberFormat} Formatter instance.
 */
const MAX_NUMBER_FORMAT_CACHE_SIZE = 50;

function getCachedNumberFormat(locale, options) {
    const key = options ? `${locale}|${JSON.stringify(options)}` : locale;
    let formatter = numberFormatCache.get(key);
    if (!formatter) {
        if (numberFormatCache.size >= MAX_NUMBER_FORMAT_CACHE_SIZE) {
            numberFormatCache.delete(numberFormatCache.keys().next().value);
        }
        formatter = new Intl.NumberFormat(locale, options);
        numberFormatCache.set(key, formatter);
    }
    return formatter;
}

/**
 * Formats an integer using current UI locale.
 *
 * @param {number} number - Number to format.
 * @returns {string} Formatted string.
 */
export function formatNumber(number) {
    const language = resolveLanguage();
    const locale = getLocale(language);
    return getCachedNumberFormat(locale).format(number);
}

/**
 * Formats a number in localized compact notation via Intl.NumberFormat
 * (e.g. "50K", "50.000", "50 B", "5万").
 *
 * @param {number} value - Number to format.
 * @param {{ maximumFractionDigits?: number, locale?: string }} [options={}]
 * @returns {string} Localized compact number string.
 */
export function formatCompactNumber(value, options = {}) {
    const { maximumFractionDigits = 1, locale: explicitLocale } = options;
    const safeVal = Math.max(0, Number(value) || 0);
    const locale = getLocale(explicitLocale || resolveLanguage());
    const clampedDecimals = Math.min(5, Math.max(0, maximumFractionDigits));
    return getCachedNumberFormat(locale, {
        notation: 'compact',
        compactDisplay: 'short',
        maximumFractionDigits: clampedDecimals,
        useGrouping: true
    }).format(safeVal);
}

/**
 * Formats a numeric value with a localized CLDR unit via Intl.NumberFormat.
 *
 * @param {number} value - Numeric magnitude to format.
 * @param {'year' | 'month' | 'day' | 'hour' | 'minute' | 'second'} unit - Canonical CLDR unit name.
 * @param {{ unitDisplay?: 'short' | 'narrow' | 'long', decimals?: number, locale?: string }} [options={}]
 * @returns {string} Localized value with unit.
 */
export function formatUnitValue(value, unit, options = {}) {
    const { unitDisplay = 'short', decimals, locale: explicitLocale } = options;
    const safeVal = Number(value) || 0;
    const locale = getLocale(explicitLocale || resolveLanguage());
    /** @type {Intl.NumberFormatOptions} */
    const formatOptions = { style: 'unit', unit, unitDisplay };
    if (decimals !== undefined) {
        const clamped = Math.min(5, Math.max(0, decimals));
        formatOptions.minimumFractionDigits = clamped;
        formatOptions.maximumFractionDigits = clamped;
    }
    return getCachedNumberFormat(locale, formatOptions).format(safeVal);
}

/**
 * Extracts the localized unit suffix (including any locale-required preceding separator)
 * via Intl.NumberFormat.formatToParts for suffix-only slots.
 *
 * @param {'year' | 'month' | 'day' | 'hour' | 'minute' | 'second'} unit - Canonical CLDR unit name.
 * @param {{ value?: number, unitDisplay?: 'short' | 'narrow' | 'long', locale?: string }} [options={}]
 * @returns {string} Localized suffix string.
 */
export function getUnitSuffix(unit, options = {}) {
    const { value = 2, unitDisplay = 'short', locale: explicitLocale } = options;
    const locale = getLocale(explicitLocale || resolveLanguage());
    const parts = getCachedNumberFormat(locale, { style: 'unit', unit, unitDisplay }).formatToParts(value);
    const unitIndex = parts.findIndex(p => p.type === 'unit');
    if (unitIndex === -1) return '';
    const prev = parts[unitIndex - 1];
    const separator = prev?.type === 'literal' ? prev.value : '';
    return `${separator}${parts[unitIndex].value}`;
}

/**
 * Formats a monetary value according to locale and currency decimal specifications.
 *
 * @param {number} number - Currency amount in major units.
 * @param {string} [currencyCode='USD'] - ISO currency code.
 * @returns {string} Formatted currency string.
 */
export function formatCurrency(number, currencyCode = 'USD') {
    const language = resolveLanguage();
    const locale = getLocale(language);
    const decimals = currencyData[currencyCode]?.decimals ?? 2;
    return getCachedNumberFormat(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(number);
}

/**
 * Cancels any active requestAnimationFrame animation on a DOM element.
 * @param {HTMLElement | any} element
 */
export function cancelAnimation(element) {
    if (element?.__animationFrameId) {
        cancelAnimationFrame(element.__animationFrameId);
        element.__animationFrameId = null;
    }
    if (element) {
        element.__currentAnimatedValue = undefined;
    }
}

/**
 * Animates a numeric transition in a DOM text element using requestAnimationFrame and quartic-out easing.
 * If an animation is already in flight on the element, it smoothly continues from the current interpolated value.
 * @param {HTMLElement | any} element - DOM element to animate.
 * @param {number} start - Starting numeric value.
 * @param {number} end - Target numeric value.
 * @param {number} [duration=750] - Animation duration in ms.
 * @param {(val: number) => string} [formatFn=val => val] - Text formatting function.
 */
export function animateValue(element, start, end, duration = 750, formatFn = val => String(val)) {
    if (!element) return;

    const effectiveStart = (element.__animationFrameId && typeof element.__currentAnimatedValue === 'number')
        ? element.__currentAnimatedValue
        : start;

    if (element.__animationFrameId) {
        cancelAnimationFrame(element.__animationFrameId);
        element.__animationFrameId = null;
    }

    if (effectiveStart === end) {
        element.__currentAnimatedValue = end;
        element.textContent = formatFn(end);
        return;
    }

    const startTime = performance.now();

    function update(currentTime) {
        if (!element.isConnected) {
            cancelAnimationFrame(element.__animationFrameId);
            element.__animationFrameId = null;
            element.__currentAnimatedValue = undefined;
            return;
        }

        const elapsed = currentTime - startTime;
        const progress = Math.min(elapsed / duration, 1);

        // Quartic Out easing (matches cubic-bezier(0.25, 1, 0.5, 1)):
        const easeProgress = 1 - Math.pow(1 - progress, 4);

        const currentVal = effectiveStart + (end - effectiveStart) * easeProgress;
        element.__currentAnimatedValue = currentVal;
        element.textContent = formatFn(currentVal);

        if (progress < 1) {
            element.__animationFrameId = requestAnimationFrame(update);
        } else {
            element.__animationFrameId = null;
            element.__currentAnimatedValue = end;
        }
    }

    element.__currentAnimatedValue = effectiveStart;
    element.__animationFrameId = requestAnimationFrame(update);
}

/**
 * Formats a floating-point number with specified decimal precision using current UI locale.
 *
 * @param {number} number - Number to format.
 * @param {number} decimals - Maximum decimal fraction digits.
 * @param {number} [integerDigits=1] - Minimum integer digits.
 * @returns {string} Formatted decimal string.
 */
export function formatFloat(number, decimals, integerDigits = 1) {
    const safeNum = (typeof number === 'number' && !isNaN(number)) ? number : (Number(number) || 0);
    const language = resolveLanguage();
    const locale = getLocale(language);
    const clampedDecimals = Math.min(5, Math.max(0, decimals));
    const clampedIntegers = Math.min(5, Math.max(1, integerDigits));
    return getCachedNumberFormat(locale, {
        minimumIntegerDigits: clampedIntegers,
        minimumFractionDigits: clampedDecimals,
        maximumFractionDigits: clampedDecimals
    }).format(safeNum);
}

function parseLocalizedFloat(str) {
    if (!str || typeof str !== 'string') return 0;
    const clean = str.replace(/[^0-9.,-]/g, '').trim();
    if (!clean) return 0;
    const hasDot = clean.includes('.');
    const hasComma = clean.includes(',');
    if (hasDot && hasComma) {
        if (clean.lastIndexOf(',') > clean.lastIndexOf('.')) {
            return parseFloat(clean.replace(/\./g, '').replace(',', '.')) || 0;
        }
        return parseFloat(clean.replace(/,/g, '')) || 0;
    }
    if (hasComma) {
        return parseFloat(clean.replace(',', '.')) || 0;
    }
    return parseFloat(clean) || 0;
}

/**
 * Updates a DOM element's text with smooth animation or immediate update.
 * @param {HTMLElement | any} element - DOM element to update.
 * @param {number} targetValue - Target numeric value.
 * @param {number} [decimalPlaces=0] - Decimal places for formatting.
 * @param {number} [integerDigits=1] - Minimum integer digits.
 * @param {number} [duration=500] - Animation duration in ms.
 */
export function updateCalculatedValue(element, targetValue, decimalPlaces = 0, integerDigits = 1, duration = 500) {
    if (!element) return;

    if (decimalPlaces > 0 || integerDigits > 1) {
        const decimals = Math.min(5, decimalPlaces);
        const integers = Math.min(5, integerDigits);
        const prevVal = typeof element._currentNumericValue === 'number'
            ? element._currentNumericValue
            : parseLocalizedFloat(element.textContent);
        const endVal = targetValue || 0;
        element._currentNumericValue = endVal;

        if (element.textContent && Math.abs(prevVal - endVal) > 0.0001) {
            animateValue(element, prevVal, endVal, duration, val => formatFloat(val, decimals, integers));
        } else {
            element.textContent = formatFloat(endVal, decimals, integers);
        }
    } else {
        const cleanText = element.textContent.replace(/[^0-9-]/g, '');
        const prevVal = typeof element._currentNumericValue === 'number'
            ? Math.round(element._currentNumericValue)
            : (parseInt(cleanText, 10) || 0);
        const endVal = Math.round(targetValue || 0);
        element._currentNumericValue = endVal;

        if (element.textContent && prevVal !== endVal) {
            animateValue(element, prevVal, endVal, duration, val => formatNumber(Math.round(val)));
        } else {
            element.textContent = formatNumber(endVal);
        }
    }
}
