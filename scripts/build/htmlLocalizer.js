const fs = require('fs');
const path = require('path');
const { safeJsonParse } = require('../../server/utils/jsonUtils');

const localesMap = {
    en: 'en_US',
    de: 'de_DE',
    tr: 'tr_TR',
    cs: 'cs_CZ',
    da: 'da_DK',
    nl: 'nl_NL',
    fi: 'fi_FI',
    fr: 'fr_FR',
    el: 'el_GR',
    he: 'he_IL',
    hu: 'hu_HU',
    it: 'it_IT',
    ja: 'ja_JP',
    ko: 'ko_KR',
    no: 'nb_NO',
    nb: 'nb_NO',
    pl: 'pl_PL',
    'pt-PT': 'pt_PT',
    'pt-BR': 'pt_BR',
    ro: 'ro_RO',
    ru: 'ru_RU',
    sr: 'sr_RS',
    'es-ES': 'es_ES',
    'sv-SE': 'sv_SE',
    uk: 'uk_UA',
    vi: 'vi_VN',
    zh: 'zh_CN',
    'zh-CN': 'zh_CN',
    'zh-TW': 'zh_TW'
};

function getNestedValue(obj, keyPath) {
    return keyPath.split('.').reduce((acc, part) => (acc && acc[part] !== undefined) ? acc[part] : undefined, obj);
}

function extractJsonArgs(attrs, attrName) {
    if (!attrs) return null;
    const regex = new RegExp(`\\b${attrName}\\s*=\\s*(?:'([^']*)'|"([^"]*)")`, 'i');
    const match = attrs.match(regex);
    if (!match) return null;
    const raw = (match[1] ?? match[2] ?? '').replace(/&quot;/g, '"');
    const parsed = safeJsonParse(raw, null);
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : null;
}

function resolveArgValues(translations, argsObj, lang, getDynamicTranslationArgs, enTranslations, seen = new Set()) {
    if (!argsObj || typeof argsObj !== 'object') return {};
    const resolved = {};
    for (const [paramKey, paramVal] of Object.entries(argsObj)) {
        if (typeof paramVal === 'string' && paramVal.startsWith('@')) {
            const refKey = paramVal.slice(1);
            if (!seen.has(refKey)) {
                const nextSeen = new Set(seen);
                nextSeen.add(refKey);
                resolved[paramKey] = resolveTranslation(translations, refKey, lang, getDynamicTranslationArgs, enTranslations, null, nextSeen) ?? '';
            } else {
                resolved[paramKey] = '';
            }
        } else {
            resolved[paramKey] = paramVal;
        }
    }
    return resolved;
}

function resolveTranslation(translations, key, lang, getDynamicTranslationArgs, enTranslations = null, staticArgs = null, seen = new Set()) {
    let isFallbackToEnglish = false;
    let val = getNestedValue(translations, key);
    if (typeof val !== 'string' && enTranslations) {
        val = getNestedValue(enTranslations, key);
        if (typeof val === 'string') {
            isFallbackToEnglish = true;
        }
    }
    if (typeof val !== 'string') return null;

    const dynamicArgs = getDynamicTranslationArgs
        ? getDynamicTranslationArgs(key, lang, (k) => getNestedValue(translations, k) || (enTranslations && getNestedValue(enTranslations, k)) || '')
        : {};
    const mergedArgs = {
        ...resolveArgValues(translations, staticArgs, lang, getDynamicTranslationArgs, enTranslations, seen),
        ...resolveArgValues(translations, dynamicArgs, lang, getDynamicTranslationArgs, enTranslations, seen)
    };
    if (Object.keys(mergedArgs).length > 0) {
        for (const [paramKey, paramVal] of Object.entries(mergedArgs)) {
            val = val.replace(new RegExp(`\\{${paramKey}\\}`, 'g'), String(paramVal));
        }
    }

    if (isFallbackToEnglish && lang !== 'en') {
        return `[EN] ${val}`;
    }

    return val;
}

function injectOrReplaceAttribute(tagHtml, attrName, attrValue) {
    const escapedValue = attrValue.replace(/"/g, '&quot;');
    const attrRegex = new RegExp(`(?<!-)\\b${attrName}="[^"]*"`, 'i');
    if (attrRegex.test(tagHtml)) {
        return tagHtml.replace(attrRegex, `${attrName}="${escapedValue}"`);
    }
    if (tagHtml.endsWith('/>')) {
        return tagHtml.slice(0, -2) + ` ${attrName}="${escapedValue}"/>`;
    }
    return tagHtml.slice(0, -1) + ` ${attrName}="${escapedValue}">`;
}

/**
 * Compiles localized HTML with injected hreflang tags, OpenGraph metadata,
 * title/description tags, and pre-rendered data-i18n attributes.
 *
 * @param {string} baseHtml - The raw compiled base HTML string.
 * @param {string} lang - Language code ('en', 'de', etc.).
 * @param {string[]} supportedLanguages - List of enabled language codes.
 * @param {boolean} [isRoot=false] - Whether this is the root route.
 * @param {Function} [getDynamicTranslationArgs] - Dynamic translation args resolver.
 * @param {string} [routePath=''] - Route path.
 * @param {Function} [getSupercellEquipmentBlogUrl=null] - Localized blog URL resolver.
 * @returns {string} Fully localized HTML string.
 */
function generateLocalizedHtml(baseHtml, lang, supportedLanguages, isRoot = false, getDynamicTranslationArgs = null, projectRoot = process.cwd(), routePath = '', getSupercellEquipmentBlogUrl = null) {
    const i18nFilePath = path.join(projectRoot, `js/i18n/${lang}.json`);
    if (!fs.existsSync(i18nFilePath)) {
        return baseHtml;
    }
    const translations = safeJsonParse(fs.readFileSync(i18nFilePath, 'utf8'), {});
    const enFilePath = path.join(projectRoot, 'js/i18n/en.json');
    const enTranslations = (lang !== 'en' && fs.existsSync(enFilePath))
        ? safeJsonParse(fs.readFileSync(enFilePath, 'utf8'), null)
        : null;

    let resolvedRoutePath = routePath;
    if (!resolvedRoutePath) {
        const canonicalMatch = baseHtml.match(/<link rel="canonical" href="https:\/\/(?:clashcalc\.com|orecalc\.tech)\/([^"\/]+)\/"\s*\/?>/);
        if (canonicalMatch && !['de', 'tr', 'zh'].includes(canonicalMatch[1])) {
            resolvedRoutePath = canonicalMatch[1];
        }
    }

    const titleKey = resolvedRoutePath === 'hero-journey'
        ? 'views.heroJourney.page.metaTitle'
        : (resolvedRoutePath === 'damage-calculator'
            ? 'views.damageCalc.meta.title'
            : (resolvedRoutePath === 'account'
                ? 'views.account.meta.title'
                : (resolvedRoutePath === 'app-management'
                    ? 'views.appManagement.meta.title'
                    : (resolvedRoutePath === '' ? 'views.landing.metaTitle' : 'app.title'))));
    const title = (resolvedRoutePath === 'hero-journey' && (translations.views?.heroJourney?.page?.metaTitle || enTranslations?.views?.heroJourney?.page?.metaTitle))
        ? (translations.views?.heroJourney?.page?.metaTitle || enTranslations?.views?.heroJourney?.page?.metaTitle)
        : (resolvedRoutePath === 'damage-calculator' && (translations.views?.damageCalc?.meta?.title || enTranslations?.views?.damageCalc?.meta?.title))
            ? (translations.views?.damageCalc?.meta?.title || enTranslations?.views?.damageCalc?.meta?.title)
            : (resolvedRoutePath === 'account' && (translations.views?.account?.meta?.title || enTranslations?.views?.account?.meta?.title))
                ? (translations.views?.account?.meta?.title || enTranslations?.views?.account?.meta?.title)
                : (resolvedRoutePath === 'app-management' && (translations.views?.appManagement?.meta?.title || enTranslations?.views?.appManagement?.meta?.title))
                    ? (translations.views?.appManagement?.meta?.title || enTranslations?.views?.appManagement?.meta?.title)
                    : (resolvedRoutePath === '' && (translations.views?.landing?.metaTitle || enTranslations?.views?.landing?.metaTitle)
                        ? (translations.views?.landing?.metaTitle || enTranslations?.views?.landing?.metaTitle)
                        : (translations.app?.title || enTranslations?.app?.title || 'Clash of Clans Ore Calculator & Equipment Planner | ClashCalc'));
    const description = (resolvedRoutePath === 'hero-journey' && (translations.views?.heroJourney?.page?.metaDescription || enTranslations?.views?.heroJourney?.page?.metaDescription))
        ? (translations.views?.heroJourney?.page?.metaDescription || enTranslations?.views?.heroJourney?.page?.metaDescription)
        : (resolvedRoutePath === 'damage-calculator' && (translations.views?.damageCalc?.meta?.description || enTranslations?.views?.damageCalc?.meta?.description))
            ? (translations.views?.damageCalc?.meta?.description || enTranslations?.views?.damageCalc?.meta?.description)
            : (resolvedRoutePath === 'account' && (translations.views?.account?.meta?.description || enTranslations?.views?.account?.meta?.description))
                ? (translations.views?.account?.meta?.description || enTranslations?.views?.account?.meta?.description)
                : (resolvedRoutePath === 'app-management' && (translations.views?.appManagement?.meta?.description || enTranslations?.views?.appManagement?.meta?.description))
                    ? (translations.views?.appManagement?.meta?.description || enTranslations?.views?.appManagement?.meta?.description)
                    : (resolvedRoutePath === '' && (translations.views?.landing?.metaDescription || enTranslations?.views?.landing?.metaDescription)
                        ? (translations.views?.landing?.metaDescription || enTranslations?.views?.landing?.metaDescription)
                        : (translations.app?.description || enTranslations?.app?.description || ''));
    const locale = localesMap[lang] || `${lang}_${lang.toUpperCase()}`;
    const url = isRoot
        ? (resolvedRoutePath ? `https://clashcalc.com/${resolvedRoutePath}/` : 'https://clashcalc.com/')
        : (resolvedRoutePath ? `https://clashcalc.com/${lang}/${resolvedRoutePath}/` : `https://clashcalc.com/${lang}/`);

    let html = baseHtml;
    html = html.replace(/<html lang="[^"]*">/, `<html lang="${lang}">`);
    html = html.replace(/<title[^>]*>.*?<\/title>/s, `<title data-i18n="${titleKey}">${title}</title>`);
    html = html.replace(/<meta\b(?=[^>]*\bname="description")[^>]*>/is, `<meta name="description" content="${description}">`);
    html = html.replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${url}">`);

    const hreflangTags = supportedLanguages.map(l => {
        const prefix = l === 'en' ? '' : l + '/';
        const sub = resolvedRoutePath ? `${resolvedRoutePath}/` : '';
        return `<link rel="alternate" hreflang="${l}" href="https://clashcalc.com/${prefix}${sub}" />`;
    }).concat([`<link rel="alternate" hreflang="x-default" href="https://clashcalc.com/${resolvedRoutePath ? resolvedRoutePath + '/' : ''}" />`]).join('\n    ');
    html = html.replace(/(<link rel="alternate" hreflang="[^"]*" href="[^"]*" \/>\s*)+/g, `${hreflangTags}\n    `);
    html = html.replace(/<meta property="og:title" content="[^"]*">/g, `<meta property="og:title" content="${title}">`);
    html = html.replace(/<meta property="og:description"\s+content="[^"]*">/g, `<meta property="og:description" content="${description}">`);
    html = html.replace(/<meta property="og:url" content="[^"]*">/g, `<meta property="og:url" content="${url}">`);
    if (html.includes('<meta property="og:locale"')) {
        html = html.replace(/<meta property="og:locale" content="[^"]*">/, `<meta property="og:locale" content="${locale}">`);
    } else {
        html = html.replace(/<meta property="og:type" content="website">/, `<meta property="og:type" content="website">\n    <meta property="og:locale" content="${locale}">`);
    }
    html = html.replace(/<meta property="twitter:title" content="[^"]*">/g, `<meta property="twitter:title" content="${title}">`);
    html = html.replace(/<meta property="twitter:description"\s+content="[^"]*">/g, `<meta property="twitter:description" content="${description}">`);
    html = html.replace(/<meta property="twitter:url" content="[^"]*">/g, `<meta property="twitter:url" content="${url}">`);
    html = html.replace(/"description": "[^"]*"/, `"description": "${description.replace(/"/g, '\\"')}"`);
    html = html.replace(/"url": "[^"]*"/, `"url": "${url}"`);

    if (lang !== 'en') {
        html = html.replace(/(<a\s+[^>]*\bclass="[^"]*(?:brand-title-link|landing-brand)[^"]*"[^>]*\bhref=")\/(")/g, `$1/${lang}/$2`);
        html = html.replace(/(<a\s+[^>]*\bhref=")\/("[^>]*\bclass="[^"]*(?:brand-title-link|landing-brand)[^"]*")/g, `$1/${lang}/$2`);
        if (typeof getSupercellEquipmentBlogUrl === 'function') {
            const blogUrl = getSupercellEquipmentBlogUrl(lang);
            if (blogUrl) {
                html = html.replace(/(<a\s+[^>]*\bid="eq-economy-notice-article-link"[^>]*\bhref=")[^"]*(")/g, `$1${blogUrl}$2`);
            }
        }
    }

    // Pre-render static body elements marked with data-i18n
    html = html.replace(/<([a-z1-6]+)([^>]*?)\s+data-i18n="([^"]+)"([^>]*)>([\s\S]*?)<\/\1>/gi, (match, tagName, attrsBefore, key, attrsAfter) => {
        if (tagName.toLowerCase() === 'title') {
            return match;
        }
        const staticArgs = extractJsonArgs(`${attrsBefore} ${attrsAfter}`, 'data-i18n-args');
        const val = resolveTranslation(translations, key, lang, getDynamicTranslationArgs, enTranslations, staticArgs);
        if (val !== null && val.trim()) {
            return `<${tagName}${attrsBefore} data-i18n="${key}"${attrsAfter}>${val}</${tagName}>`;
        }
        return match;
    });

    html = html.replace(/<([a-z1-6]+)([^>]*?\s+data-i18n-placeholder="([^"]+)"[^>]*)>/gi, (match, tagName, allAttrs, key) => {
        const staticArgs = extractJsonArgs(allAttrs, 'data-i18n-placeholder-args');
        const val = resolveTranslation(translations, key, lang, getDynamicTranslationArgs, enTranslations, staticArgs);
        if (val !== null) {
            return injectOrReplaceAttribute(match, 'placeholder', val);
        }
        return match;
    });

    html = html.replace(/<([a-z1-6]+)([^>]*?\s+data-i18n-title="([^"]+)"[^>]*)>/gi, (match, tagName, allAttrs, key) => {
        const staticArgs = extractJsonArgs(allAttrs, 'data-i18n-title-args');
        const val = resolveTranslation(translations, key, lang, getDynamicTranslationArgs, enTranslations, staticArgs);
        if (val !== null) {
            return injectOrReplaceAttribute(match, 'title', val);
        }
        return match;
    });

    html = html.replace(/<([a-z1-6]+)([^>]*?\s+data-i18n-aria-label="([^"]+)"[^>]*)>/gi, (match, tagName, allAttrs, key) => {
        const staticArgs = extractJsonArgs(allAttrs, 'data-i18n-aria-label-args');
        const val = resolveTranslation(translations, key, lang, getDynamicTranslationArgs, enTranslations, staticArgs);
        if (val !== null) {
            return injectOrReplaceAttribute(match, 'aria-label', val);
        }
        return match;
    });

    html = html.replace(/<([a-z1-6]+)([^>]*?\s+data-i18n-alt="([^"]+)"[^>]*)>/gi, (match, tagName, allAttrs, key) => {
        const staticArgs = extractJsonArgs(allAttrs, 'data-i18n-alt-args');
        const val = resolveTranslation(translations, key, lang, getDynamicTranslationArgs, enTranslations, staticArgs);
        if (val !== null) {
            return injectOrReplaceAttribute(match, 'alt', val);
        }
        return match;
    });

    return html;
}

module.exports = {
    generateLocalizedHtml,
    localesMap
};
