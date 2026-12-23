/**
 * @fileoverview Centralized dynamic translation parameter resolver.
 * Provides declarative resolution for i18n placeholders ({url}, {displayUrl}, {link})
 * across build scripts, dev server, and client-side rendering.
 */

import { getFanContentPolicyUrl } from '../data/languagesData.js';

/**
 * Registry of dynamic parameter resolver functions for specific i18n translation keys.
 * @type {Record<string, (lang: string, getTranslation: (key: string) => string) => Record<string, string>>}
 */
const I18N_DYNAMIC_PARAMS = {
    'app.supercellDisclaimer': (lang) => {
        const url = getFanContentPolicyUrl(lang);
        return {
            url,
            displayUrl: url.replace(/^https?:\/\//, '')
        };
    },
    'views.settings.about.translateHelp': (_lang, getTranslation) => {
        const crowdinText = (typeof getTranslation === 'function' ? getTranslation('views.settings.about.crowdin') : '') || 'Help Us Translate';
        return {
            link: `<a href="https://crowdin.com/project/orecalc" target="_blank" rel="noopener noreferrer" class="theme-link">${crowdinText}</a>`
        };
    },
    'views.settings.bugReport.info': () => ({
        link: '<a href="https://github.com/abhis-s/oreCalc/issues" target="_blank" rel="noopener noreferrer" class="theme-link">GitHub Issues</a>'
    }),
    'views.settings.bugReport.statusInfo': (_lang, getTranslation) => {
        const statusText = (typeof getTranslation === 'function' ? getTranslation('views.settings.about.serviceStatus') : '') || 'Service Status';
        return {
            link: `<a href="https://status.clashcalc.com/" target="_blank" rel="noopener noreferrer" class="theme-link">${statusText}</a>`
        };
    },
    'views.settings.bugReport.privacyInfo': (lang, getTranslation) => {
        const privacyText = (typeof getTranslation === 'function' ? getTranslation('nav.privacy') : '') || 'Privacy Policy';
        return {
            link: `<a href="#" id="bug-report-privacy-link" class="theme-link">${privacyText}</a>`
        };
    },
    'views.settings.contact.privacyInfo': (lang, getTranslation) => {
        const privacyText = (typeof getTranslation === 'function' ? getTranslation('nav.privacy') : '') || 'Privacy Policy';
        return {
            link: `<a href="#" id="contact-privacy-link" class="theme-link">${privacyText}</a>`
        };
    },
    'views.settings.feedback.privacyInfo': (lang, getTranslation) => {
        const privacyText = (typeof getTranslation === 'function' ? getTranslation('nav.privacy') : '') || 'Privacy Policy';
        return {
            link: `<a href="#" id="feedback-privacy-link" class="theme-link">${privacyText}</a>`
        };
    },
    'views.settings.projectCosts.modal.disclaimer': () => ({
        link: '<a href="https://buymeacoffee.com/orecalc" target="_blank" rel="noopener noreferrer">Buy Me a Coffee</a>'
    })
};

/**
 * Resolves dynamic translation arguments for a given i18n key and language.
 *
 * @param {string} key - The dot-notated i18n translation key.
 * @param {string} [lang='en'] - The active language code (e.g. 'en', 'de', 'tr', 'zh').
 * @param {(key: string) => string} [getTranslation] - Function to retrieve another translation string.
 * @returns {Record<string, string>} Resolved replacement parameters object.
 */
export function getDynamicTranslationArgs(key, lang = 'en', getTranslation = () => '') {
    const resolver = I18N_DYNAMIC_PARAMS[key];
    return resolver ? resolver(lang, getTranslation) : {};
}
