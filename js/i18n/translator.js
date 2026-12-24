import { state } from '../core/state.js';
import { setNumberFormatterLocale } from '../utils/numberFormatter.js';

const translations = {};
const inFlightLoads = new Map();
const LOCALE_FETCH_TIMEOUT_MS = 4000;
const LOCALE_RETRY_DELAYS_MS = [150, 350];

/**
 * Waits briefly between transient fetch retries.
 * @param {number} ms - Delay duration in milliseconds.
 * @returns {Promise<void>}
 */
function waitRetryDelay(ms) {
    if (ms <= 0 || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        return Promise.resolve();
    }
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Fetches a locale dictionary with per-attempt timeout, transient retries, and CacheStorage fallback.
 * @param {string} lang - Canonical locale code.
 * @returns {Promise<object>} Parsed dictionary object.
 */
async function fetchLocaleDictionary(lang) {
    const url = `/js/i18n/${lang}.json`;
    let lastError = null;

    for (let attempt = 0; attempt <= LOCALE_RETRY_DELAYS_MS.length; attempt++) {
        if (attempt > 0) {
            await waitRetryDelay(LOCALE_RETRY_DELAYS_MS[attempt - 1]);
        }

        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timeoutId = controller ? setTimeout(() => controller.abort(), LOCALE_FETCH_TIMEOUT_MS) : null;

        try {
            const fetchOptions = attempt > 0
                ? { cache: 'no-store', ...(controller ? { signal: controller.signal } : {}) }
                : (controller ? { signal: controller.signal } : undefined);

            const response = fetchOptions !== undefined
                ? await fetch(url, /** @type {RequestInit} */ (fetchOptions))
                : await fetch(url);

            if (!response.ok) {
                const status = Number(response.status) || 0;
                const err = new Error(`Failed to load translation file for ${lang}`);
                if (status >= 400 && status < 500) {
                    lastError = err;
                    break;
                }
                throw err;
            }
            return await response.json();
        } catch (err) {
            lastError = err;
        } finally {
            if (timeoutId !== null) {
                clearTimeout(timeoutId);
            }
        }
    }

    if (typeof caches !== 'undefined' && typeof caches.match === 'function') {
        try {
            const cachedRes = await caches.match(url, { ignoreSearch: true });
            if (cachedRes && cachedRes.ok) {
                return await cachedRes.json();
            }
        } catch (_) {}
    }

    throw lastError || new Error(`Failed to load translation file for ${lang}`);
}

/**
 * Returns whether at least one locale dictionary has been loaded into memory.
 * @returns {boolean} True when any non-empty dictionary is available.
 */
export function hasAnyTranslations() {
    return Object.values(translations).some(
        (dict) => Boolean(dict && typeof dict === 'object' && Object.keys(dict).length > 0)
    );
}

/**
 * Returns whether a normalized locale dictionary is already loaded in memory.
 * @param {string} [language='en'] - Locale code or 'auto'.
 * @returns {boolean} True when that locale dictionary is loaded and non-empty.
 */
export function isLanguageLoaded(language = 'en') {
    const targetLanguage = (!language || language === 'auto') ? 'en' : language;
    const dict = Object.hasOwn(translations, targetLanguage) ? translations[targetLanguage] : null;
    return Boolean(dict && typeof dict === 'object' && Object.keys(dict).length > 0);
}

/**
 * Loads a JSON translation dictionary for a specified locale and caches it.
 * @param {string} language - 2-letter language code (e.g. 'en', 'de').
 * @returns {Promise<void>}
 */
export async function loadTranslations(language) {
    const targetLanguage = (!language || language === 'auto') ? 'en' : language;
    setNumberFormatterLocale(targetLanguage);

    const loadLocale = (lang) => {
        if (inFlightLoads.has(lang)) {
            return inFlightLoads.get(lang);
        }

        const promise = (async () => {
            try {
                const dict = await fetchLocaleDictionary(lang);
                if (dict && typeof dict === 'object') {
                    translations[lang] = dict;
                }
            } catch (error) {
                console.error(error);
                if (lang !== 'en') {
                    await loadLocale('en');
                }
            } finally {
                inFlightLoads.delete(lang);
            }
        })();

        inFlightLoads.set(lang, promise);
        return promise;
    };

    const promises = [loadLocale(targetLanguage)];
    if (targetLanguage !== 'en' && !translations['en']) {
        promises.push(loadLocale('en'));
    }
    await Promise.all(promises);
}

function getNestedTranslation(language, key) {
    if (!translations[language] || typeof translations[language] !== 'object' || typeof key !== 'string') {
        return undefined;
    }

    const keyParts = key.split('.');
    let current = translations[language];
    for (const part of keyParts) {
        if (current === undefined || current === null || typeof current !== 'object') {
            return undefined;
        }
        if (!Object.hasOwn(current, part)) {
            return undefined;
        }
        current = current[part];
    }

    return current;
}

/**
 * Translates an i18n dot-notated key into localized copy with variable interpolations and fallbacks.
 * @param {string} key - Dot-notated translation path.
 * @param {...*} args - Optional key-value object of interpolation replacements.
 * @returns {string} Localized text string.
 */
export function translate(key, ...args) {
    const rawLang = state.uiSettings?.language;
    const language = (!rawLang || rawLang === 'auto') ? 'en' : rawLang;

    if (typeof key === 'string' && key.startsWith('apiErrors.rateLimitedWithTime:')) {
        const rawSec = key.split(':')[1];
        const parsedSeconds = Number(rawSec);
        const clampedSeconds = Number.isFinite(parsedSeconds) && parsedSeconds > 0
            ? Math.min(86400, parsedSeconds)
            : 60;
        const minutes = Math.max(1, Math.ceil(clampedSeconds / 60));
        let translation;
        let isFallbackToEnglish = false;

        translation = getNestedTranslation(language, 'apiErrors.rateLimitedWithTimeMinutes');
        if (translation === undefined) {
            translation = getNestedTranslation('en', 'apiErrors.rateLimitedWithTimeMinutes') || "Too many requests. Please try again after {minutes} minutes.";
            isFallbackToEnglish = true;
        }
        translation = translation.replace('{minutes}', String(minutes));

        if (isFallbackToEnglish && language !== 'en') {
            return `[EN] ${translation}`;
        }
        return translation;
    }

    let translation = getNestedTranslation(language, key);

    let isFallbackToEnglish = false;
    if (translation === undefined) {
        translation = getNestedTranslation('en', key);
        if (translation !== undefined) {
            isFallbackToEnglish = true;
        } else {
            translation = key; // Fallback to key if English not found either
        }
    }

    if (typeof translation !== 'string') {
        translation = typeof key === 'string' ? key : '';
    }

    if (args.length > 0 && typeof args[0] === 'object' && args[0] !== null) {
        const replacements = args[0];
        translation = translation.replace(/\{(\w+)\}/g, (placeholderWithBraces, placeholderKey) => {
            if (!Object.hasOwn(replacements, placeholderKey)) return placeholderWithBraces;
            const val = replacements[placeholderKey];
            if (typeof val === 'string' && val.startsWith('@') && !key.startsWith('@')) {
                return translate(val.slice(1));
            }
            return val;
        });
    }

    if (isFallbackToEnglish && language !== 'en') { // Prepend [EN] if fallback to English and not already English
        return `[EN] ${translation}`;
    }

    return translation;
}

/**
 * Binds a translation key (and optional interpolation args) to an element and updates its text content.
 * @param {Element | null | undefined} el
 * @param {string} key
 * @param {Record<string, any>} [args]
 */
export function setTranslatedText(el, key, args) {
    if (!el || !key) return;
    if (el.getAttribute('data-i18n') !== key) {
        el.setAttribute('data-i18n', key);
    }
    let nextText;
    if (args && typeof args === 'object') {
        const serializedArgs = JSON.stringify(args);
        if (el.getAttribute('data-i18n-args') !== serializedArgs) {
            el.setAttribute('data-i18n-args', serializedArgs);
        }
        nextText = translate(key, args);
    } else {
        if (el.hasAttribute('data-i18n-args')) {
            el.removeAttribute('data-i18n-args');
        }
        nextText = translate(key);
    }
    if (el.textContent !== nextText) {
        el.textContent = nextText;
    }
}
