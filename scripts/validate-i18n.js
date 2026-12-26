const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const { parseChangelogMarkdown } = require('./build/changelogParser.js');

const projectRoot = path.resolve(__dirname, '..');
const i18nDir = path.join(projectRoot, 'js/i18n');
const enFilePath = path.join(i18nDir, 'en.json');
const languagesDataPath = path.join(projectRoot, 'js/data/languagesData.js');

function getAllKeys(obj, prefix = '') {
    let keys = {};
    for (const key in obj) {
        if (!Object.hasOwn(obj, key)) continue;
        const fullKey = prefix ? `${prefix}.${key}` : key;
        if (typeof obj[key] === 'object' && obj[key] !== null && !Array.isArray(obj[key])) {
            Object.assign(keys, getAllKeys(obj[key], fullKey));
        } else {
            keys[fullKey] = obj[key];
        }
    }
    return keys;
}

/**
 * Centrally documented allowlist of justified duplicate string values in en.json.
 * Any duplicate value in en.json must be explicitly registered here with
 * a clear linguistic, architectural, or domain justification.
 * @type {Record<string, string>}
 */
const ALLOWED_DUPLICATE_KEYS = {
    // 1. Linguistic: Verb action vs Completion status (Turkish: Tamam vs Tamamlandı; Chinese: 完成 vs 已完成)
    'actions.done': 'Linguistic: Action verb (Turkish: Tamam) vs time status (Turkish: Tamamlandı)',
    'time.done': 'Linguistic: Action verb (Turkish: Tamam) vs time status (Turkish: Tamamlandı)',

    // 2. Linguistic: Action button verb vs Changelog category badge (German: Reparieren vs Fehlerbehebung; Turkish: Düzelt vs Düzeltme)
    'actions.fix': 'Linguistic: Action button verb vs Changelog entry category badge',
    'views.changelog.type.fix': 'Linguistic: Action button verb vs Changelog entry category badge',

    // 3. UI Context: Navigation dock label vs Context bar header label (Turkish: Yolculuk vs Kahraman Yolculuğu)
    'nav.context.heroJourney': 'UI Context: Context bar full label vs compact navigation dock label',
    'nav.dock.heroJourney': 'UI Context: Navigation dock compact label vs context bar full label',

    // 4. Linguistic: Substitute item reward vs Algorithmic fallback rule (German: Ersatz vs Alternativ; Turkish: Yedek vs Alternatif)
    'views.heroJourney.nodes.fallbackLabel': 'Linguistic: Substitute item reward (German: Ersatz) vs fallback calculation (German: Alternativ)',
    'views.income.prospector.tips.fallback': 'Linguistic: Substitute item reward (German: Ersatz) vs fallback calculation (German: Alternativ)',

    // 5. UI Context: Compact shortcut pill vs Event table column header
    'views.income.shortcuts.eventTrader': 'UI Context: Compact shortcut pill vs Event table column header',
    'views.income.supercellEvents.tableEvent': 'UI Context: Compact shortcut pill vs Event table column header',

    // 6. Linguistic: Income revenue origin vs Source code repository link (Chinese: 来源 vs 源码)
    'views.income.source': 'Linguistic: Income revenue stream (Chinese: 来源) vs Source code repository link (Chinese: 源码)',
    'views.settings.about.sourceLink': 'Linguistic: Income revenue stream (Chinese: 来源) vs Source code repository link (Chinese: 源码)',

    // 7. Linguistic/Domain: Equipment ability trigger mode (Chinese: 主动) vs Active village profile status badge
    'views.equipment.active': 'Linguistic/Domain: Equipment ability trigger mode (Chinese: 主动) vs Active village profile status (views.spotright.activeVillage)',
    'views.spotright.activeVillage': 'Linguistic/Domain: Active village profile status badge vs Equipment ability trigger mode (views.equipment.active)',

    // 8. Linguistic: Keyboard spacebar key (German: Leertaste) vs spell housing space (German: Wohnraum)
    'views.damageCalc.clusterPlanner.spellSpaceLabel': 'Linguistic: Spell housing space (German: Wohnraum) vs keyboard spacebar key (views.shortcuts.keys.keyboardSpace)',
    'views.shortcuts.keys.keyboardSpace': 'Linguistic: Keyboard spacebar key (German: Leertaste) vs spell housing space (views.damageCalc.clusterPlanner.spellSpaceLabel)'
};

// Scoped per-locale registry of keys permitted to match en.json verbatim.
// '*' applies to every locale; language keys cover verified cognates, official game terms, or keycaps.
const ALLOWED_ENGLISH_BY_LOCALE = Object.freeze({
    '*': new Set([
        'app.brandToolName',
        'auth.providerWindows',
        'views.damageCalc.brandToolName',
        'views.settings.about.github',
        'views.shortcuts.keys.keyboardEsc',
        'views.shortcuts.keys.keyboardTab'
    ]),
    de: new Set([
        'actions.ok',
        'app.optional',
        'app.version',
        'auth.avatarAlt',
        'auth.avatars.golem',
        'auth.avatars.pekka',
        'auth.defaultPasskeyName',
        'auth.passkeys',
        'auth.prestige',
        'entities.defenses.monolith',
        'entities.leagues.golem_19',
        'entities.leagues.golem_20',
        'entities.leagues.golem_21',
        'entities.leagues.pekka_22',
        'entities.leagues.pekka_23',
        'entities.leagues.pekka_24',
        'nav.dock.hub',
        'nav.drawerTitle',
        'status.info',
        'status.offline',
        'status.online',
        'time.secondsSuffix',
        'validation.level',
        'validation.max',
        'validation.maxValue',
        'validation.min',
        'validation.minValue',
        'views.changelog.type.feature',
        'views.changelog.type.fix',
        'views.damageCalc.popovers.simulationBadge',
        'views.damageCalc.zapQuake.tradeoffOptimalBadge',
        'views.equipment.lvl',
        'views.equipment.modifiers.standard',
        'views.guidedSetup.clan',
        'views.heroJourney.filters.filterSkins',
        'views.heroJourney.nodes.nodeLevel',
        'views.heroJourney.nodes.questTitleFormat',
        'views.heroJourney.nodes.thStartLvl',
        'views.heroJourney.page.tableColDetails',
        'views.income.chips',
        'views.income.craftPass.prelevelBadge',
        'views.income.eventPass.supercellStore',
        'views.income.shortcuts.eventPass',
        'views.income.shortcuts.eventTrader',
        'views.income.shortcuts.shopOffers',
        'views.income.shortcuts.starBonus',
        'views.income.shortcuts.starBonus2x',
        'views.income.shortcuts.starBonus4x',
        'views.income.shortcuts.supercellEvents',
        'views.income.supercellEvents.live',
        'views.income.supercellEvents.tableEvent',
        'views.landing.badgeTracker',
        'views.landing.drawerSubtitle',
        'views.settings.about.buyMeACoffee',
        'views.settings.about.statusShort',
        'views.settings.feedback.title',
        'views.shortcuts.categories.global'
    ]),
    tr: new Set([
        'actions.ok',
        'auth.avatarAlt',
        'auth.avatars.goblin',
        'auth.avatars.golem',
        'auth.avatars.pekka',
        'entities.leagues.golem_19',
        'entities.leagues.golem_20',
        'entities.leagues.golem_21',
        'entities.leagues.pekka_22',
        'entities.leagues.pekka_23',
        'entities.leagues.pekka_24',
        'entities.leagues.titan_25',
        'entities.leagues.titan_26',
        'entities.leagues.titan_27',
        'nav.dock.hub',
        'time.yearsSuffix',
        'validation.min',
        'views.income.shortcuts.supercellEvents',
        'views.shortcuts.keys.keyboardCommand',
        'views.shortcuts.keys.keyboardCtrl',
        'views.shortcuts.keys.keyboardEnter',
        'views.shortcuts.keys.keyboardShift'
    ]),
    zh: new Set([
        'views.settings.options.emailPlaceholder',
        'views.shortcuts.keys.keyboardCommand',
        'views.shortcuts.keys.keyboardCtrl',
        'views.shortcuts.keys.keyboardShift'
    ])
});

// Self-invalidating baseline of en.json edits verified not to alter target locale meaning.
// If en.json changes again for any listed key, the stored source no longer matches and triggers [WARN].
const REVIEWED_STALE_SOURCES = Object.freeze({
    de: Object.freeze({
        'views.equipment.rarityMaxLevel': 'Max Lvl {level}',
        'views.tour.heroJourneyDesc': 'Track your progress through Hero Journey as you level up your heroes and unlock milestone rewards, including ore chests, equipment, and hero skins.'
    }),
    tr: Object.freeze({
        'views.planner.priorityPlaceholder': 'Your priority list is empty. Click on any equipment above to add an upgrade plan.'
    }),
    zh: Object.freeze({
        'entities.stats.recallHealPercent': 'Recall Heal Percent',
        'views.equipment.rarityMaxLevel': 'Max Lvl {level}',
        'views.planner.priorityPlaceholder': 'Your priority list is empty. Click on any equipment above to add an upgrade plan.'
    })
});

function isPurePlaceholderFormat(value) {
    if (typeof value !== 'string') return false;
    return value.replace(/\{[^{}]+\}/g, '').replace(/[^a-zA-Z]/g, '').length === 0;
}

function isAllowedEnglishIdentity(lang, key, value) {
    if (isPurePlaceholderFormat(value)) return true;
    if (ALLOWED_ENGLISH_BY_LOCALE['*'].has(key)) return true;
    return Boolean(ALLOWED_ENGLISH_BY_LOCALE[lang]?.has(key));
}

function validateRegistryKeys(enKeysMap) {
    const errors = [];
    for (const [scope, keySet] of Object.entries(ALLOWED_ENGLISH_BY_LOCALE)) {
        for (const key of keySet) {
            if (!(key in enKeysMap)) {
                errors.push(`[ERROR] Stale key "${key}" in ALLOWED_ENGLISH_BY_LOCALE[${scope}] does not exist in en.json.`);
            }
        }
    }
    for (const [lang, entries] of Object.entries(REVIEWED_STALE_SOURCES)) {
        for (const key of Object.keys(entries)) {
            if (!(key in enKeysMap)) {
                errors.push(`[ERROR] Stale key "${key}" in REVIEWED_STALE_SOURCES[${lang}] does not exist in en.json.`);
            }
        }
    }
    return errors;
}

function findDisallowedEnglishIdentities(lang, langKeysMap, enKeysMap) {
    const errors = [];
    for (const [key, langVal] of Object.entries(langKeysMap)) {
        if (typeof langVal !== 'string' || typeof enKeysMap[key] !== 'string') continue;
        if (langVal === enKeysMap[key] && !isAllowedEnglishIdentity(lang, key, langVal)) {
            errors.push(`[ERROR] [${lang}] Untranslated string matches en.json without scoped allowlist entry: "${key}" (${JSON.stringify(langVal)})`);
        }
    }
    return errors;
}

function normalizeStaleSourceText(value) {
    if (typeof value !== 'string') return '';
    return normalizeComparisonText(value.replace(/['’]s\b/gi, ''));
}

/**
 * Normalizes a translation string for comparison by lowercasing and collapsing punctuation and whitespace.
 * @param {string} value
 * @returns {string}
 */
function normalizeComparisonText(value) {
    if (typeof value !== 'string') return '';
    return value
        .trim()
        .toLowerCase()
        .replace(/[.,;:!?'"`“”‘’()-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Detects unauthorized duplicate string values, casing discrepancies, or punctuation-normalized
 * near-duplicates in en.json.
 * @param {Record<string, string>} enKeysMap
 * @param {Record<string, string>} [allowedDuplicates=ALLOWED_DUPLICATE_KEYS]
 * @returns {{ unauthorizedDuplicates: Array<{ value: string, collidingKeys: string[], unallowedKeys: string[] }>, caseDiscrepancies: Array<{ lower: string, variations: string[], keys: string[] }>, nearDuplicates: Array<{ normalized: string, variations: string[], keys: string[] }> }}
 */
function findDuplicateEnStrings(enKeysMap, allowedDuplicates = ALLOWED_DUPLICATE_KEYS) {
    const valueToKeys = {};
    const lowerToValues = {};
    const normalizedToValues = {};

    for (const [key, rawVal] of Object.entries(enKeysMap)) {
        if (typeof rawVal !== 'string') continue;
        const val = rawVal.trim();
        if (!valueToKeys[val]) valueToKeys[val] = [];
        valueToKeys[val].push(key);

        const lower = val.toLowerCase();
        if (!lowerToValues[lower]) lowerToValues[lower] = [];
        lowerToValues[lower].push({ key, val });

        const normalized = normalizeComparisonText(val);
        if (normalized) {
            if (!normalizedToValues[normalized]) normalizedToValues[normalized] = [];
            normalizedToValues[normalized].push({ key, val });
        }
    }

    const unauthorizedDuplicates = [];
    for (const [val, keys] of Object.entries(valueToKeys)) {
        if (keys.length > 1) {
            const unallowed = keys.filter(k => !allowedDuplicates[k]);
            if (unallowed.length > 0) {
                unauthorizedDuplicates.push({
                    value: val,
                    collidingKeys: keys,
                    unallowedKeys: unallowed
                });
            }
        }
    }

    const caseDiscrepancies = [];
    for (const [lower, items] of Object.entries(lowerToValues)) {
        const uniqueOriginals = new Set(items.map(i => i.val));
        if (uniqueOriginals.size > 1) {
            caseDiscrepancies.push({
                lower,
                variations: Array.from(uniqueOriginals),
                keys: items.map(i => `${i.key} ("${i.val}")`)
            });
        }
    }

    const nearDuplicates = [];
    for (const [normalized, items] of Object.entries(normalizedToValues)) {
        const unallowed = items.filter(i => !allowedDuplicates[i.key]);
        if (unallowed.length > 1 && new Set(unallowed.map(i => i.val)).size > 1) {
            nearDuplicates.push({
                normalized,
                variations: Array.from(new Set(unallowed.map(i => i.val))),
                keys: unallowed.map(i => `${i.key} ("${i.val}")`)
            });
        }
    }

    return { unauthorizedDuplicates, caseDiscrepancies, nearDuplicates };
}

/**
 * Checks a locale dictionary for invisible zero-width characters and duplicate attributes within HTML tags.
 * @param {string} lang
 * @param {Record<string, string>} keysMap
 * @returns {string[]} Error messages
 */
function findDictionaryIntegrityIssues(lang, keysMap) {
    const errors = [];
    for (const [key, val] of Object.entries(keysMap)) {
        if (typeof val !== 'string') continue;
        if (/[\u200B-\u200D\uFEFF]/.test(val)) {
            errors.push(`[ERROR] [${lang}] Invisible zero-width character found in key "${key}"`);
        }
        if (/\s\*$/.test(val.trim())) {
            errors.push(`[ERROR] [${lang}] Mandatory field asterisk must be rendered in UI markup/CSS, not in dictionary key "${key}"`);
        }
        const tagMatches = val.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*)>/gi);
        for (const tagMatch of tagMatches) {
            const attrsStr = tagMatch[2] || '';
            const seenAttrs = new Set();
            const attrMatches = attrsStr.matchAll(/\b([a-z][a-z0-9:-]*)\s*=/gi);
            for (const attrMatch of attrMatches) {
                const attrName = attrMatch[1].toLowerCase();
                if (seenAttrs.has(attrName)) {
                    errors.push(`[ERROR] [${lang}] Duplicate HTML attribute "${attrName}" inside <${tagMatch[1]}> in key "${key}"`);
                }
                seenAttrs.add(attrName);
            }
        }
    }
    return errors;
}

/**
 * Detects empty or placeholder-only pass-through strings in en.json (no surrounding text).
 * @param {Record<string, string>} enKeysMap
 * @returns {Array<{ key: string, value: string }>}
 */
function findPlaceholderOnlyStrings(enKeysMap) {
    const violations = [];
    for (const [key, rawVal] of Object.entries(enKeysMap)) {
        if (typeof rawVal !== 'string') continue;
        if (rawVal.replace(/\{\w+\}/g, '').trim() === '') {
            violations.push({ key, value: rawVal });
        }
    }
    return violations;
}

function extractPlaceholders(str) {
    if (typeof str !== 'string') return [];
    const matches = str.match(/\{(\w+)\}/g);
    return matches ? matches.map(m => m.slice(1, -1)) : [];
}

function extractHtmlTags(str) {
    if (typeof str !== 'string') return [];
    const matches = str.match(/<\/?([a-z1-6]+)(?:\s+[^>]*)?>/gi);
    return matches ? matches.map(m => m.toLowerCase().replace(/\s+[^>]*>/, '>')) : [];
}

// Check alphabetical sorting of object keys recursively
function checkAlphabeticalSort(obj, pathPrefix = '') {
    const errors = [];
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
        return errors;
    }
    const keys = Object.keys(obj);
    const sortedKeys = keys.toSorted((a, b) => a.localeCompare(b));
    for (let i = 0; i < keys.length; i++) {
        if (keys[i] !== sortedKeys[i]) {
            errors.push(`At "${pathPrefix || 'root'}": key "${keys[i]}" should be after "${sortedKeys[i]}"`);
            break;
        }
    }
    for (const k of keys) {
        if (typeof obj[k] === 'object' && obj[k] !== null && !Array.isArray(obj[k])) {
            const nextPrefix = pathPrefix ? `${pathPrefix}.${k}` : k;
            errors.push(...checkAlphabeticalSort(obj[k], nextPrefix));
        }
    }
    return errors;
}

function findCodeFiles(dir, codeFiles = []) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (['node_modules', 'dist', 'scratch', '.git', '.vscode', '.agents', 'scripts'].includes(entry.name)) continue;
            findCodeFiles(fullPath, codeFiles);
        } else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.html'))) {
            codeFiles.push(fullPath);
        }
    }
    return codeFiles;
}

/**
 * Validates a single dynamic template literal or concatenation pattern for namespace sanity and semantic correctness.
 * @param {string} pattern - Raw pattern e.g. "views.equipment.${effectiveRarity.toLowerCase()}"
 * @param {string} filePath - Path to source file
 * @param {number} lineNum - Line number
 * @param {Record<string, string>} enKeysMap - Flattened map of all reference keys in en.json
 * @returns {string[]} List of error messages (empty if valid)
 */
function validateTemplateLiteral(pattern, filePath, lineNum, enKeysMap) {
    const errors = [];
    const relPath = path.relative(projectRoot, filePath);

    // Extract static namespace prefix up to the first ${
    const prefixMatch = pattern.match(/^([a-zA-Z0-9_.-]+\.)\$\{/);
    if (!prefixMatch) {
        errors.push(`[ERROR] Unrecognized dynamic translation pattern \`${pattern}\` at ${relPath}:${lineNum}`);
        return errors;
    }

    const prefix = prefixMatch[1];

    // Verify prefix root exists in enKeysMap
    const hasKeysWithPrefix = Object.keys(enKeysMap).some(k => k.startsWith(prefix));
    if (!hasKeysWithPrefix) {
        errors.push(`[ERROR] Non-existent namespace prefix "${prefix}" in template literal \`${pattern}\` at ${relPath}:${lineNum}`);
    }

    // Semantic misuse check: equipment rarities/types/categories used under entities.equipment.* instead of views.equipment.*
    if (prefix === 'entities.equipment.') {
        if (/\b(rarity|effectiveRarity|type|effectiveType|category|group\.category)\b/i.test(pattern)) {
            errors.push(`[ERROR] Namespace misuse: Equipment rarity, type, or category queried under "entities.equipment.*" instead of "views.equipment.*" in \`${pattern}\` at ${relPath}:${lineNum}`);
        }
    }

    // Semantic misuse check: equipment item names queried under views.equipment.* instead of entities.equipment.*
    if (prefix === 'views.equipment.' && !prefix.startsWith('views.equipment.modifiers.')) {
        if (/\b(toCamelCase|equipName|equipmentName|node\.equipmentKey|eqKeyStr|data\?\.id)\b/i.test(pattern)) {
            errors.push(`[ERROR] Namespace misuse: Equipment item name queried under "views.equipment.*" instead of "entities.equipment.*" in \`${pattern}\` at ${relPath}:${lineNum}`);
        }
    }

    return errors;
}

/**
 * Scans code files for translation references (static strings, data-i18n attributes, template literals, concatenations).
 * @param {string[]} files - List of code file paths
 * @param {Record<string, string>} enKeysMap - Flattened map of all reference keys in en.json
 * @returns {{ usedKeysInCode: Set<string>, dynamicPatterns: Array<{ pattern: string, file: string, line: number }>, errors: string[] }}
 */
function scanCodebaseKeys(files, enKeysMap) {
    const usedKeysInCode = new Set();
    const dynamicPatterns = [];
    const errors = [];

    for (const filePath of files) {
        if (filePath.includes('js/i18n/')) continue;
        const content = fs.readFileSync(filePath, 'utf8');
        const lines = content.split('\n');

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const lineNum = i + 1;
            const trimmed = line.trim();
            if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;

            // A. Match translate('static.key') or setTranslatedText(el, 'static.key')
            const staticMatches = line.matchAll(/(?:\btranslate\(|\bsetTranslatedText\(\s*(?:[^(),;]+|\([^()]*\))+,)\s*['"]([a-zA-Z0-9_.-]+)['"]/g);
            for (const match of staticMatches) {
                const k = match[1];
                if (k !== 'key.name' && !k.endsWith('.')) {
                    usedKeysInCode.add(k);
                }
            }

            // B. Match data-i18n="static.key" or data-i18n-*="static.key" (ignoring flag attributes like data-i18n-html or data-i18n-args)
            const dataI18nMatches = line.matchAll(/data-i18n(?:-(?!html|args)[a-z-]+)?=\s*['"]([a-zA-Z0-9_.-]+)['"]/g);
            for (const match of dataI18nMatches) {
                const k = match[1];
                if (k !== 'key.name' && !k.endsWith('.')) {
                    usedKeysInCode.add(k);
                }
            }

            // B2. Match @<i18nKey> references inside data-i18n*-args JSON attributes
            const dataI18nArgsMatches = line.matchAll(/data-i18n(?:-[a-z-]+)?-args\s*=\s*(['"])([\s\S]*?)\1/g);
            for (const argsMatch of dataI18nArgsMatches) {
                const argKeyRefs = argsMatch[2].matchAll(/@((?:actions|alerts|apiErrors|app|auth|colors|confirms|entities|errors|legal|nav|player|status|time|validation|views)\.[a-zA-Z0-9_.-]+)/g);
                for (const refMatch of argKeyRefs) {
                    usedKeysInCode.add(refMatch[1]);
                }
            }

            // C. Match template literals: translate(`...`) or setTranslatedText(el, `...`)
            const templateMatches = line.matchAll(/(?:\btranslate\(|\bsetTranslatedText\(\s*(?:[^(),;]+|\([^()]*\))+,)\s*(?:[^`()]*\|\|\s*)?`([^`]+)`/g);
            for (const match of templateMatches) {
                const rawTemplate = match[1];
                if (!rawTemplate.includes('${')) {
                    // Static template literal without interpolation
                    if (rawTemplate !== 'key.name' && !rawTemplate.endsWith('.')) {
                        usedKeysInCode.add(rawTemplate);
                    }
                } else {
                    // Dynamic template literal with interpolation
                    dynamicPatterns.push({ pattern: rawTemplate, file: filePath, line: lineNum });
                    const patternErrors = validateTemplateLiteral(rawTemplate, filePath, lineNum, enKeysMap);
                    errors.push(...patternErrors);
                }
            }

            // D. Match string concatenations: translate('entities.equipment.' + ...) or setTranslatedText(el, 'prefix.' + ...)
            const concatMatches = line.matchAll(/(?:\btranslate\(|\bsetTranslatedText\(\s*(?:[^(),;]+|\([^()]*\))+,)\s*['"]([a-zA-Z0-9_.-]+\.)['"]\s*\+\s*([^),]+)/g);
            for (const match of concatMatches) {
                const synthesized = `${match[1]}\${${match[2].trim()}}`;
                dynamicPatterns.push({ pattern: synthesized, file: filePath, line: lineNum });
                const patternErrors = validateTemplateLiteral(synthesized, filePath, lineNum, enKeysMap);
                errors.push(...patternErrors);
            }

            // E. Match ambient canonical namespace string literals across production code
            // (e.g. showConfirm(msg, 'actions.confirm', 'actions.clear'), notice titleKey/okBtnKey, configs)
            const isTestFile = filePath.includes('/tests/') || filePath.includes('\\tests\\');
            if (!isTestFile) {
                const codePart = line.replace(/\/\/.*$/, '');
                if (!/\.(startsWith|endsWith|includes)\(/.test(codePart)) {
                    const namespaceMatches = codePart.matchAll(/['"`]((?:actions|alerts|apiErrors|app|auth|colors|confirms|entities|errors|legal|nav|player|status|time|validation|views)\.[a-zA-Z0-9_.-]+)['"`]/g);
                    for (const match of namespaceMatches) {
                        const k = match[1];
                        if (k !== 'key.name' && !k.endsWith('.') && !/\.(css|js|png|html|svg|json)$/i.test(k)) {
                            usedKeysInCode.add(k);
                        }
                    }
                }
            }
        }

        // F. Match explicit i18n key object properties across stripped production JS (supports multiline & backticks)
        const isTestFile = filePath.includes('/tests/') || filePath.includes('\\tests\\');
        if (!isTestFile && filePath.endsWith('.js')) {
            const strippedJs = content.replace(
                /\/\*[\s\S]*?\*\/|\/\/.*$|(['"`])(?:\\.|(?!\1)[^\\])*\1/gm,
                (m, quote) => (quote ? m : ' ')
            );
            const propKeyMatches = strippedJs.matchAll(
                /\b(?:label|toast|title|message|desc|description|i18n|okBtn|cancelBtn|confirmBtn|placeholder|subtitle|tooltip|ariaLabel)Key\s*:\s*(['"`])([a-zA-Z0-9_-]+\.[a-zA-Z0-9_.-]+)\1/g
            );
            for (const match of propKeyMatches) {
                const k = match[2];
                if (k && k !== 'key.name' && !k.endsWith('.') && !/\.(css|js|png|html|svg|json|webp|avif)$/i.test(k)) {
                    usedKeysInCode.add(k);
                }
            }
        }
    }

    return { usedKeysInCode, dynamicPatterns, errors };
}

function validateDomainEnumerations(enKeysMap, rootDir = projectRoot) {
    const errors = [];
    let count = 0;

    const rarities = ['common', 'epic', 'legendary'];
    for (const r of rarities) {
        const key = `views.equipment.${r}`;
        count++;
        if (!(key in enKeysMap)) {
            errors.push(`[ERROR] Missing equipment rarity key in en.json: ${key}`);
        }
    }

    const equipTypes = ['active', 'passive'];
    for (const t of equipTypes) {
        const key = `views.equipment.${t}`;
        count++;
        if (!(key in enKeysMap)) {
            errors.push(`[ERROR] Missing equipment type key in en.json: ${key}`);
        }
    }

    const statCategories = ['ability', 'heroBoost'];
    for (const c of statCategories) {
        const key = `views.equipment.${c}`;
        count++;
        if (!(key in enKeysMap)) {
            errors.push(`[ERROR] Missing equipment stat category key in en.json: ${key}`);
        }
    }

    const oreTypes = ['shiny', 'glowy', 'starry', 'shinyShort', 'glowyShort', 'starryShort'];
    for (const o of oreTypes) {
        const key = `entities.ores.${o}`;
        count++;
        if (!(key in enKeysMap)) {
            errors.push(`[ERROR] Missing ore type key in en.json: ${key}`);
        }
    }

    const dynamicHeroes = ['barbarianKing', 'archerQueen', 'grandWarden', 'royalChampion', 'minionPrince', 'dragonDuke'];
    for (const h of dynamicHeroes) {
        const key = `entities.heroes.${h}`;
        count++;
        if (!(key in enKeysMap)) {
            errors.push(`[ERROR] Missing hero entity key in en.json: ${key}`);
        }
    }

    const modifiers = ['standard', 'esports', 'leagueContext', 'effectiveLevel', 'effectiveMaxLevel'];
    for (const m of modifiers) {
        const key = `views.equipment.modifiers.${m}`;
        count++;
        if (!(key in enKeysMap)) {
            errors.push(`[ERROR] Missing equipment modifier key in en.json: ${key}`);
        }
    }

    const unitTypes = ['archer', 'barbarian', 'giantGiant', 'healer', 'henchmen', 'hogRider', 'lavaloon', 'snake'];
    for (const u of unitTypes) {
        const key = `entities.unitTypes.${u}`;
        count++;
        if (!(key in enKeysMap)) {
            errors.push(`[ERROR] Missing unit type key in en.json: ${key}`);
        }
    }

    const magicItems = ['heroPotion', 'mightyMorsel', 'bookOfHeroes', 'runeOfElixir', 'petPotion', 'runeOfDarkElixir'];
    for (const mi of magicItems) {
        const itemKey = `entities.magicItems.${mi}`;
        const descKey = `entities.magicItemDescriptions.${mi}`;
        count += 2;
        if (!(itemKey in enKeysMap)) {
            errors.push(`[ERROR] Missing magic item key in en.json: ${itemKey}`);
        }
        if (!(descKey in enKeysMap)) {
            errors.push(`[ERROR] Missing magic item description key in en.json: ${descKey}`);
        }
    }

    const skins = ['majesticBarbarianKing', 'majesticArcherQueen', 'majesticMinionPrince', 'majesticGrandWarden', 'majesticRoyalChampion', 'majesticDragonDuke'];
    for (const s of skins) {
        const key = `entities.skins.${s}`;
        count++;
        if (!(key in enKeysMap)) {
            errors.push(`[ERROR] Missing skin entity key in en.json: ${key}`);
        }
    }

    const resources = ['darkElixir', 'elixir'];
    for (const res of resources) {
        const key = `entities.resources.${res}`;
        count++;
        if (!(key in enKeysMap)) {
            errors.push(`[ERROR] Missing resource entity key in en.json: ${key}`);
        }
    }

    const defensesList = [
        'airDefense', 'airSweeper', 'archerTower', 'bombTower', 'buildersHut',
        'cakeAPult', 'cannon', 'clanCastle', 'darkElixirStorage', 'eagleArtillery',
        'elixirStorage', 'firecrackerTower', 'firespitter', 'goldStorage', 'heroHunter', 'hiddenTesla',
        'hotCandle', 'infernoTower', 'monolith',
        'mortar', 'multiArcherTower', 'multiGearTower', 'revengeTower', 'ricochetCannon',
        'scattershot', 'spikyTower', 'storages', 'spellTower', 'superWizardTower', 'townHall',
        'wizardTower', 'xBow'
    ];
    for (const def of defensesList) {
        const key = `entities.defenses.${def}`;
        count++;
        if (!(key in enKeysMap)) {
            errors.push(`[ERROR] Missing defense entity key in en.json: ${key}`);
        }
    }

    const guardiansList = ['logger', 'longshot', 'smasher'];
    for (const guardian of guardiansList) {
        const key = `entities.guardians.${guardian}`;
        count++;
        if (!(key in enKeysMap)) {
            errors.push(`[ERROR] Missing guardian entity key in en.json: ${key}`);
        }
    }

    const spellsList = ['earthquake', 'lightning'];
    for (const spell of spellsList) {
        const key = `entities.spells.${spell}`;
        count++;
        if (!(key in enKeysMap)) {
            errors.push(`[ERROR] Missing spell entity key in en.json: ${key}`);
        }
    }

    const equipDir = path.join(rootDir, 'js/data/equipment');
    if (fs.existsSync(equipDir)) {
        const equipFiles = fs.readdirSync(equipDir).filter(f => f.endsWith('.json'));
        for (const eqf of equipFiles) {
            const eqData = JSON.parse(fs.readFileSync(path.join(equipDir, eqf), 'utf8'));
            const camelId = (eqData.id || eqf.replace('.json', '')).replace(/_([a-z])/g, (_, c) => c.toUpperCase());
            const key = `entities.equipment.${camelId}`;
            count++;
            if (!(key in enKeysMap)) {
                errors.push(`[ERROR] Missing equipment entity key in en.json: ${key}`);
            }
            if (Array.isArray(eqData.staticStats)) {
                eqData.staticStats.forEach(s => {
                    if (s.key) {
                        count++;
                        if (!(`entities.stats.${s.key}` in enKeysMap)) {
                            errors.push(`[ERROR] Missing equipment stat key in en.json: entities.stats.${s.key}`);
                        }
                    }
                });
            }
            if (Array.isArray(eqData.statsMeta)) {
                eqData.statsMeta.forEach(s => {
                    if (s.key) {
                        count++;
                        if (!(`entities.stats.${s.key}` in enKeysMap)) {
                            errors.push(`[ERROR] Missing equipment stat key in en.json: entities.stats.${s.key}`);
                        }
                    }
                });
            }
        }
    }

    return { errors, count };
}

/**
 * Audits en.json canonical dictionary for unreferenced keys outside dynamic domain namespaces.
 * @param {Record<string, string>} enKeysMap
 * @param {string[]} codeFiles
 * @param {Set<string>} usedKeysInCode
 * @returns {string[]} List of unreferenced keys
 */
function auditUnusedKeys(enKeysMap, codeFiles, usedKeysInCode) {
    const dynamicPrefixes = [
        'entities.',
        'apiErrors.',
        'theme.',
        'languages.',
        'rarity.',
        'player.roles.',
        'views.equipment.',
        'views.changelog.type.',
        'views.income.shortcuts.',
        'views.income.supercellEvents.',
        'app.description',
        'time.'
    ];

    const fileContents = codeFiles.map(f => fs.readFileSync(f, 'utf8'));
    const unreferencedKeys = [];

    for (const key of Object.keys(enKeysMap)) {
        if (usedKeysInCode.has(key)) continue;
        if (dynamicPrefixes.some(p => key.startsWith(p) || key === p)) continue;
        const isFound = fileContents.some(content => content.includes(key));
        if (!isFound) {
            unreferencedKeys.push(key);
        }
    }

    return unreferencedKeys;
}

function runValidatorCli() {
    // Load local .env quietly when present so maintainers can enable I18N_STRICT_DE=1 locally
    try {
        require('dotenv').config({ path: path.join(projectRoot, '.env'), quiet: true });
    } catch (_) {
        // dotenv is a devDependency and intentionally absent in production container builds
    }

    const strictDe = resolveStrictDeMode();
    console.log('--- ClashCalc Canonical i18n & Translation Linter ---\n');

    if (!fs.existsSync(enFilePath)) {
        console.error('[ERROR] Reference translation file en.json missing!');
        process.exit(1);
    }

    let enData;
    try {
        enData = JSON.parse(fs.readFileSync(enFilePath, 'utf8'));
    } catch (err) {
        console.error(`[ERROR] Failed to parse en.json: ${err.message}`);
        process.exit(1);
    }

    const enKeysMap = getAllKeys(enData);
    const totalEnKeys = Object.keys(enKeysMap).length;
    console.log(`[OK] Reference canonical dictionary (en.json): ${totalEnKeys} keys loaded.\n`);

    let hasErrors = false;

    const enSortErrors = checkAlphabeticalSort(enData);
    if (enSortErrors.length > 0) {
        console.error(`[ERROR] en.json has unsorted keys:\n  ${enSortErrors.join('\n  ')}`);
        hasErrors = true;
    } else {
        console.log('[OK] en.json keys are strictly sorted in alphabetical order (A-Z).');
    }

    console.log('\n--- Checking Codebase Translation Key References & Template Literals ---');
    const codeFiles = findCodeFiles(projectRoot);
    const { usedKeysInCode, dynamicPatterns, errors: scanErrors } = scanCodebaseKeys(codeFiles, enKeysMap);

    let missingInEnCount = 0;
    for (const key of usedKeysInCode) {
        if (key.endsWith('.') || key.includes('${') || key.includes('+')) continue;
        if (!(key in enKeysMap)) {
            console.warn(`[WARN] Codebase references key "${key}" which is MISSING from en.json`);
            missingInEnCount++;
        }
    }

    if (missingInEnCount === 0) {
        console.log(`[OK] All ${usedKeysInCode.size} static translation keys referenced in codebase exist in en.json.`);
    } else {
        console.warn(`[WARN] Found ${missingInEnCount} translation key(s) used in code but missing from en.json.`);
        hasErrors = true;
    }

    if (scanErrors.length > 0) {
        console.error(`[ERROR] Template literal / namespace scan errors:\n  ${scanErrors.join('\n  ')}`);
        hasErrors = true;
    } else {
        console.log(`[OK] All ${dynamicPatterns.length} dynamic template literal and concatenation patterns verified with valid namespaces.`);
    }

    console.log('\n--- Statically Verifying Dynamic Domain Entities & Enumerations ---');
    const { errors: domainErrors, count: domainCount } = validateDomainEnumerations(enKeysMap, projectRoot);
    if (domainErrors.length > 0) {
        console.error(`[ERROR] Domain enumeration verification failed:\n  ${domainErrors.join('\n  ')}`);
        hasErrors = true;
    } else {
        console.log(`[OK] All ${domainCount} dynamic domain entities and enumerations verify cleanly in en.json.`);
    }

    console.log('\n--- Unused Translation Key Audit ---');
    const unusedKeys = auditUnusedKeys(enKeysMap, codeFiles, usedKeysInCode);
    if (unusedKeys.length > 0) {
        console.warn(`[WARN] Found ${unusedKeys.length} potentially unused translation key(s) in en.json:\n  ${unusedKeys.slice(0, 10).map(k => ' - ' + k).join('\n  ')}${unusedKeys.length > 10 ? `\n  ... and ${unusedKeys.length - 10} more` : ''}`);
    } else {
        console.log('[OK] 0 unreferenced keys detected in canonical en.json dictionary.');
    }

    console.log('\n--- Canonical en.json Duplicate String Audit ---');
    const { unauthorizedDuplicates, caseDiscrepancies, nearDuplicates } = findDuplicateEnStrings(enKeysMap, ALLOWED_DUPLICATE_KEYS);
    if (unauthorizedDuplicates.length > 0) {
        hasErrors = true;
        console.error(`[ERROR] Found ${unauthorizedDuplicates.length} unauthorized duplicate string value(s) in en.json:`);
        unauthorizedDuplicates.forEach(dup => {
            console.error(`   - "${dup.value}" is shared by [${dup.collidingKeys.join(', ')}]. Unauthorized: [${dup.unallowedKeys.join(', ')}]`);
        });
        console.error('   Rule: Reuse existing canonical key or register justified false-friends in ALLOWED_DUPLICATE_KEYS.');
    } else if (caseDiscrepancies.length > 0) {
        hasErrors = true;
        console.error(`[ERROR] Found ${caseDiscrepancies.length} accidental case variation(s) in en.json:`);
        caseDiscrepancies.forEach(cd => {
            console.error(`   - Variations [${cd.variations.join(', ')}] across keys: ${cd.keys.join(', ')}`);
        });
    } else if (nearDuplicates.length > 0) {
        hasErrors = true;
        console.error(`[ERROR] Found ${nearDuplicates.length} punctuation/whitespace near-duplicate string value(s) in en.json:`);
        nearDuplicates.forEach(nd => {
            console.error(`   - Variations [${nd.variations.join(', ')}] across keys: ${nd.keys.join(', ')}`);
        });
    } else {
        console.log('[OK] 0 unauthorized duplicate strings in en.json (all duplicate values strictly allowlisted).');
    }

    const placeholderOnlyViolations = findPlaceholderOnlyStrings(enKeysMap);
    if (placeholderOnlyViolations.length > 0) {
        hasErrors = true;
        console.error(`[ERROR] Found ${placeholderOnlyViolations.length} placeholder-only pass-through string(s) in en.json:`);
        placeholderOnlyViolations.forEach(({ key, value }) => {
            console.error(`   - ${key}: "${value}"`);
        });
    } else {
        console.log('[OK] 0 placeholder-only pass-through strings in en.json.');
    }

    let enabledLangCodes = ['en', 'de', 'tr', 'zh'];
    try {
        if (fs.existsSync(languagesDataPath)) {
            const langContent = fs.readFileSync(languagesDataPath, 'utf8');
            const matches = [...langContent.matchAll(/code:\s*'([^']+)'[^}]*enabled:\s*true/g)].map(m => m[1]);
            if (matches.length > 0) enabledLangCodes = matches;
        }
    } catch (e) {
    }

    const registryErrors = validateRegistryKeys(enKeysMap);
    if (registryErrors.length > 0) {
        hasErrors = true;
        registryErrors.forEach(err => console.error(err));
    }

    const { hasErrors: dictErrors, report, errors: validationErrors } = validateDictionaries(
        i18nDir,
        enKeysMap,
        totalEnKeys,
        enabledLangCodes,
        { strictDe, checkEnglishIdentity: true }
    );

    if (dictErrors) {
        hasErrors = true;
        validationErrors.forEach(err => console.error(err));
    }

    const changelogMdPath = path.join(projectRoot, 'CHANGELOG.md');
    if (fs.existsSync(changelogMdPath)) {
        const changelogRaw = fs.readFileSync(changelogMdPath, 'utf8');
        const headingWarnings = [];
        const releases = parseChangelogMarkdown(changelogRaw, {
            onWarning: (warning) => headingWarnings.push(warning)
        });

        headingWarnings.forEach(({ line, heading, release }) => {
            hasErrors = true;
            console.error(`[ERROR] Unrecognized CHANGELOG.md section heading "### ${heading}" in ${release} at line ${line}.`);
        });

        const deFilePath = path.join(i18nDir, 'de.json');
        let deKeysMap = {};
        if (fs.existsSync(deFilePath)) {
            try {
                deKeysMap = getAllKeys(JSON.parse(fs.readFileSync(deFilePath, 'utf8')));
            } catch (_) {
                // Invalid de.json syntax is already reported cleanly by validateDictionaries() above
            }
        }
        const usedTypes = new Set(releases.flatMap(r => r.changes.map(c => c.type)));
        for (const changeType of usedTypes) {
            const typeKey = `views.changelog.type.${changeType}`;
            if (!(typeKey in enKeysMap)) {
                hasErrors = true;
                console.error(`[ERROR] CHANGELOG.md badge key missing in en.json: ${typeKey}`);
            }
            if (!(typeKey in deKeysMap)) {
                if (strictDe) {
                    hasErrors = true;
                    console.error(`[ERROR] CHANGELOG.md badge key missing in de.json: ${typeKey}`);
                } else {
                    console.warn(`[WARN] CHANGELOG.md badge key missing in de.json (non-strict mode): ${typeKey}`);
                }
            }
        }
    }

    console.log(`\n[i18n] Translation Quality Report (${report.length} locales, ${totalEnKeys} keys; de strict mode: ${strictDe ? 'ON' : 'OFF'}):`);
    let hasCommunityMissing = false;
    report.forEach(r => {
        if (r.lang === 'en') {
            console.log(`[i18n]   ${r.lang} (${r.file}): 100.0% -> REFERENCE`);
        } else {
            console.log(`[i18n]   ${r.lang} (${r.file}): ${r.completion} (${r.missing} missing, ${r.obsolete} obsolete) -> ${r.status}`);
            if (r.missing > 0 && !r.isStrictDeveloperLocale) {
                hasCommunityMissing = true;
            }
        }
    });

    const deReport = report.find(r => r.lang === 'de');
    if (deReport && (deReport.missing > 0 || deReport.obsolete > 0)) {
        if (strictDe) {
            console.log('\n[INFO] Strict German completeness check is active (--strict-de / I18N_STRICT_DE=1). Contributors adding English-only strings do not need strict German parity.');
        } else {
            console.log('\n[i18n] Note: German (de.json) has incomplete/obsolete keys (non-blocking). Set I18N_STRICT_DE=1 or run "pnpm run i18n:strict" for strict maintainer validation.');
        }
    }

    if (hasCommunityMissing) {
        console.log('\n[i18n] Note: Missing strings in community translations (non-en, non-de) will be imported directly on GitHub using Crowdin CI.');
    }

    const targetLangs = report.map(r => r.lang).filter(lang => lang !== 'en').sort();
    const staleVerbose = process.argv.includes('--stale-verbose') || process.argv.includes('--verbose');
    const staleAuditResult = auditStaleTranslations(projectRoot, i18nDir, enKeysMap, targetLangs);
    printStaleTranslationReport(staleAuditResult, { verbose: staleVerbose });

    if (hasErrors) {
        console.error('\n[ERROR] i18n validation failed! Please fix errors above.');
        process.exit(1);
    } else {
        console.log('\n[SUCCESS] All i18n translation files passed canonical validation successfully.');
    }
}

/**
 * Loads first-parent commit metadata and file blobs under `i18nRelDir` via a single batched git call.
 * Returns `{ skipped: true, reason }` in shallow checkouts or environments without git history.
 * @param {string} repoRoot
 * @param {string} i18nRelDir
 */
function readGitI18nHistory(repoRoot, i18nRelDir) {
    try {
        const inside = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
            cwd: repoRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore']
        }).trim();
        if (inside !== 'true') {
            return { skipped: true, reason: 'not inside a git working tree' };
        }
        const shallow = execFileSync('git', ['rev-parse', '--is-shallow-repository'], {
            cwd: repoRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore']
        }).trim();
        if (shallow === 'true') {
            return { skipped: true, reason: 'shallow git clone detected' };
        }
    } catch (e) {
        return { skipped: true, reason: 'git history unavailable' };
    }

    let logOut = '';
    try {
        logOut = execFileSync('git', [
            'log', '--first-parent', '--reverse', '--name-only', '--no-renames',
            '--format=__COMMIT__%H\t%ad\t%s', '--date=short', '--', `${i18nRelDir}/`
        ], {
            cwd: repoRoot,
            encoding: 'utf8',
            maxBuffer: 20 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'ignore']
        });
    } catch (e) {
        return { skipped: true, reason: 'unable to read git log for i18n dictionaries' };
    }

    const escapedDir = i18nRelDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const localePathRegex = new RegExp(`^${escapedDir}/([a-zA-Z-]+)\\.json$`);
    const commits = [];
    let current = null;

    for (const line of logOut.split('\n')) {
        if (!line) continue;
        if (line.startsWith('__COMMIT__')) {
            const [hash, date, ...subjectParts] = line.slice(10).split('\t');
            current = {
                hash,
                short: hash.slice(0, 7),
                date,
                subject: subjectParts.join('\t'),
                files: []
            };
            commits.push(current);
        } else if (current && localePathRegex.test(line.trim())) {
            current.files.push(line.trim());
        }
    }

    if (commits.length < 2) {
        return { skipped: true, reason: 'fewer than 2 i18n history commits available' };
    }

    const queries = [];
    for (const commit of commits) {
        for (const filePath of commit.files) {
            queries.push(`${commit.hash}:${filePath}`);
        }
    }

    const blobs = new Map();
    if (queries.length > 0) {
        const batchBuf = execFileSync('git', ['cat-file', '--batch'], {
            cwd: repoRoot,
            input: `${queries.join('\n')}\n`,
            encoding: null,
            maxBuffer: 100 * 1024 * 1024,
            stdio: ['pipe', 'pipe', 'ignore']
        });

        let offset = 0;
        let queryIdx = 0;
        while (offset < batchBuf.length && queryIdx < queries.length) {
            const newlineIdx = batchBuf.indexOf(0x0a, offset);
            if (newlineIdx === -1) break;
            const header = batchBuf.subarray(offset, newlineIdx).toString('utf8');
            offset = newlineIdx + 1;
            const query = queries[queryIdx++];
            if (header.endsWith(' missing')) continue;

            const sizeIdx = header.lastIndexOf(' ');
            const byteLength = Number(header.slice(sizeIdx + 1));
            blobs.set(query, batchBuf.subarray(offset, offset + byteLength).toString('utf8'));
            offset += byteLength + 1; // Skip trailing LF emitted after each git object
        }
    }

    return { skipped: false, commits, blobs };
}

/**
 * Truncates long preview text for compact warning lines while collapsing newlines.
 * @param {string} value
 * @param {number} [maxLen=72]
 * @returns {string}
 */
function truncateAuditText(value, maxLen = 72) {
    const clean = String(value).replace(/\s+/g, ' ').trim();
    if (maxLen <= 0 || clean.length <= maxLen) return clean;
    return `${clean.slice(0, maxLen - 3)}...`;
}

/**
 * Detects translations whose English source value in `en.json` changed in place after
 * the target locale last modified that key, grouping word changes separately from minor edits.
 * @param {string} repoRoot
 * @param {string} targetDir
 * @param {Record<string, string>} enKeysMap
 * @param {string[]} targetLangs
 */
function auditStaleTranslations(repoRoot, targetDir, enKeysMap, targetLangs) {
    const i18nRelDir = path.relative(repoRoot, targetDir).replace(/\\/g, '/');
    const history = readGitI18nHistory(repoRoot, i18nRelDir);
    if (history.skipped) {
        return history;
    }

    const trackedLangs = ['en', ...targetLangs];
    const prev = {};
    const lastWrite = {};
    for (const lang of trackedLangs) {
        prev[lang] = {};
        lastWrite[lang] = {};
    }

    const steps = history.commits.map((commit, idx) => ({
        idx,
        short: commit.short,
        date: commit.date,
        files: commit.files,
        hash: commit.hash,
        isWorkingTree: false
    }));
    steps.push({
        idx: steps.length,
        short: 'WORKING_TREE',
        date: 'local',
        files: trackedLangs.map(lang => `${i18nRelDir}/${lang}.json`),
        hash: 'WORKING_TREE',
        isWorkingTree: true
    });

    for (const step of steps) {
        const curr = {};
        for (const lang of trackedLangs) curr[lang] = prev[lang];

        for (const relFile of step.files) {
            const lang = path.basename(relFile, '.json');
            if (!curr[lang]) continue;

            if (step.isWorkingTree && lang === 'en') {
                curr.en = enKeysMap;
                continue;
            }

            const query = `${step.hash}:${relFile}`;
            if (!step.isWorkingTree && !history.blobs.has(query)) {
                curr[lang] = {};
                continue;
            }

            try {
                const raw = step.isWorkingTree
                    ? fs.readFileSync(path.join(repoRoot, relFile), 'utf8')
                    : history.blobs.get(query);
                if (typeof raw === 'string') {
                    curr[lang] = getAllKeys(JSON.parse(raw));
                }
            } catch (e) {
                // Skip historical malformed snapshots without wiping accumulated state
            }
        }

        for (const lang of trackedLangs) {
            for (const [key, val] of Object.entries(curr[lang])) {
                if (typeof val === 'string' && prev[lang][key] !== val) {
                    lastWrite[lang][key] = {
                        idx: step.idx,
                        short: step.short,
                        date: step.date,
                        val,
                        enAtTime: curr.en[key]
                    };
                }
            }
        }

        for (const lang of trackedLangs) prev[lang] = curr[lang];
    }

    const enNow = prev.en;
    const byLocale = {};

    for (const lang of targetLangs) {
        const wordStale = [];
        const minorStale = [];
        const reviewedStale = [];

        for (const key of Object.keys(prev[lang]).sort()) {
            if (!(key in enNow) || typeof enNow[key] !== 'string') continue;
            const localeWrite = lastWrite[lang][key];
            const enWrite = lastWrite.en[key];
            if (!localeWrite || !enWrite || localeWrite.enAtTime === undefined) continue;
            if (localeWrite.enAtTime === enNow[key] || enWrite.idx <= localeWrite.idx) continue;

            const entry = {
                key,
                oldEn: localeWrite.enAtTime,
                newEn: enNow[key],
                localeLast: localeWrite,
                enLast: enWrite
            };

            if (normalizeStaleSourceText(localeWrite.enAtTime) === normalizeStaleSourceText(enNow[key])) {
                minorStale.push(entry);
            } else if (REVIEWED_STALE_SOURCES[lang]?.[key] === enNow[key]) {
                reviewedStale.push(entry);
            } else {
                wordStale.push(entry);
            }
        }

        byLocale[lang] = { wordStale, minorStale, reviewedStale };
    }

    return { skipped: false, commitCount: history.commits.length, byLocale };
}

/**
 * Prints a non-blocking soft-warning report for translations outpaced by in-place en.json updates.
 * @param {{ skipped: boolean, reason?: string, byLocale?: Record<string, { wordStale: any[], minorStale: any[], reviewedStale?: any[] }> }} auditResult
 * @param {{ verbose?: boolean }} [options={}]
 */
function printStaleTranslationReport(auditResult, { verbose = false } = {}) {
    console.log('\n--- Stale Translation Audit (Normalized Git Source Diff) ---');
    if (auditResult.skipped) {
        console.log(`[INFO] Stale translation audit skipped (${auditResult.reason}).`);
        return;
    }

    const langs = Object.keys(auditResult.byLocale || {}).sort();
    let hasAnyWordStale = false;

    for (const lang of langs) {
        const { wordStale, minorStale, reviewedStale = [] } = auditResult.byLocale[lang];
        const suppressedNotes = [];
        if (minorStale.length > 0) suppressedNotes.push(`${minorStale.length} minor casing/punctuation/apostrophe edit(s) ignored`);
        if (reviewedStale.length > 0) suppressedNotes.push(`${reviewedStale.length} reviewed equivalent(s)`);
        const suffix = suppressedNotes.length > 0 ? ` (${suppressedNotes.join('; ')})` : '';

        if (wordStale.length > 0) {
            hasAnyWordStale = true;
            console.warn(`[WARN] [${lang}] ${wordStale.length} key(s) may be stale (en.json wording changed after ${lang} last updated them${suppressedNotes.length > 0 ? `; ${suppressedNotes.join('; ')}` : ''}):`);

            const maxItems = verbose ? wordStale.length : 10;
            for (const item of wordStale.slice(0, maxItems)) {
                const maxPreviewLen = verbose ? 0 : 72;
                const oldPreview = JSON.stringify(truncateAuditText(item.oldEn, maxPreviewLen));
                const newPreview = JSON.stringify(truncateAuditText(item.newEn, maxPreviewLen));
                const commitSuffix = verbose ? ` [${item.enLast.date} ${item.enLast.short}]` : '';
                console.warn(`   - ${item.key}${commitSuffix}: ${oldPreview} -> ${newPreview}`);
            }

            if (!verbose && wordStale.length > 10) {
                console.warn(`   ... and ${wordStale.length - 10} more (run "node scripts/validate-i18n.js --stale-verbose" for full details)`);
            }
        } else if (suppressedNotes.length > 0) {
            console.log(`[OK] [${lang}] 0 word-level stale keys${suffix}.`);
        } else {
            console.log(`[OK] [${lang}] 0 stale keys relative to en.json git history.`);
        }

        if (verbose && minorStale.length > 0) {
            console.log(`[INFO] [${lang}] Ignored minor casing/punctuation/apostrophe en.json edits (${minorStale.length}):`);
            for (const item of minorStale) {
                console.log(`   - ${item.key} [${item.enLast.date} ${item.enLast.short}]: ${JSON.stringify(item.oldEn)} -> ${JSON.stringify(item.newEn)}`);
            }
        }
        if (verbose && reviewedStale.length > 0) {
            console.log(`[INFO] [${lang}] Reviewed non-breaking en.json wording edits (${reviewedStale.length}):`);
            for (const item of reviewedStale) {
                console.log(`   - ${item.key} [${item.enLast.date} ${item.enLast.short}]: ${JSON.stringify(item.oldEn)} -> ${JSON.stringify(item.newEn)}`);
            }
        }
    }

    if (hasAnyWordStale && !verbose) {
        console.log('[INFO] Stale audit issues soft warnings only. Run "node scripts/validate-i18n.js --stale-verbose" to inspect full strings.');
    }
}

/**
 * Determines whether missing/obsolete keys in de.json should fail CLI validation.
 * CLI flags take precedence over environment variables; defaults to false so contributor
 * local workflows and container builds never break on English-only changes.
 *
 * @param {string[]} [argv=process.argv]
 * @param {Record<string, string | undefined>} [env=process.env]
 * @returns {boolean}
 */
function resolveStrictDeMode(argv = process.argv, env = process.env) {
    if (Array.isArray(argv)) {
        if (argv.includes('--allow-incomplete-de')) return false;
        if (argv.includes('--strict-de')) return true;
    }
    const raw = typeof env?.I18N_STRICT_DE === 'string' ? env.I18N_STRICT_DE.trim().toLowerCase() : '';
    if (raw === '0' || raw === 'false') return false;
    if (raw === '1' || raw === 'true') return true;
    return false;
}

function validateDictionaries(i18nDir, enKeysMap, totalEnKeys, enabledLangCodes = ['en', 'de', 'tr', 'zh'], options = {}) {
    const { strictDe = true, checkEnglishIdentity = false } = options;
    const files = fs.readdirSync(i18nDir).filter(file => file.endsWith('.json'));
    const report = [];
    let hasErrors = false;
    const errors = [];

    for (const file of files) {
        const lang = path.basename(file, '.json');
        const filePath = path.join(i18nDir, file);

        let data;
        const rawContent = fs.readFileSync(filePath, 'utf8');
        try {
            data = JSON.parse(rawContent);
        } catch (err) {
            errors.push(`[ERROR] ${file}: Invalid JSON syntax - ${err.message}`);
            hasErrors = true;
            continue;
        }

        const lines = rawContent.split('\n');
        const middleBlankLines = [];
        for (let i = 0; i < lines.length - 1; i++) {
            if (lines[i].trim() === '') {
                middleBlankLines.push(i + 1);
            }
        }
        if (middleBlankLines.length > 0) {
            errors.push(`[ERROR] [${lang}] Found blank line(s) in middle of ${file} at line(s): ${middleBlankLines.join(', ')}`);
            hasErrors = true;
        }

        const sortErrors = checkAlphabeticalSort(data);
        if (sortErrors.length > 0) {
            errors.push(`[ERROR] [${lang}] Unsorted keys in ${file}:\n  ${sortErrors.join('\n  ')}`);
            hasErrors = true;
        }

        const langKeysMap = getAllKeys(data);
        const integrityIssues = findDictionaryIntegrityIssues(lang, langKeysMap);
        if (integrityIssues.length > 0) {
            errors.push(...integrityIssues);
            hasErrors = true;
        }

        if (lang === 'en') {
            report.push({
                lang,
                file,
                total: totalEnKeys,
                missing: 0,
                obsolete: 0,
                completion: '100.0%',
                status: 'REFERENCE',
                isStrictDeveloperLocale: true
            });
            continue;
        }

        if (Object.keys(langKeysMap).length === 0) {
            hasErrors = true;
            errors.push(`[ERROR] [${lang}] Translation file "${file}" is empty (0 keys).`);
            continue;
        }
        let missingCount = 0;
        let obsoleteCount = 0;
        let placeholderErrors = 0;

        for (const [key, enValue] of Object.entries(enKeysMap)) {
            if (!(key in langKeysMap) || langKeysMap[key] === undefined || langKeysMap[key] === '') {
                missingCount++;
                continue;
            }

            const langValue = langKeysMap[key];

            const enPlaceholders = extractPlaceholders(enValue);
            const langPlaceholders = extractPlaceholders(langValue);

            for (const ph of enPlaceholders) {
                if (!langPlaceholders.includes(ph)) {
                    placeholderErrors++;
                    errors.push(`[ERROR] [${lang}] Missing required placeholder {${ph}} in key "${key}"`);
                }
            }

            for (const ph of langPlaceholders) {
                if (!enPlaceholders.includes(ph)) {
                    placeholderErrors++;
                    errors.push(`[ERROR] [${lang}] Unexpected placeholder {${ph}} in key "${key}"`);
                }
            }
        }

        for (const key of Object.keys(langKeysMap)) {
            if (!(key in enKeysMap)) {
                obsoleteCount++;
            }
        }

        const englishIdentityIssues = checkEnglishIdentity
            ? findDisallowedEnglishIdentities(lang, langKeysMap, enKeysMap)
            : [];
        if (englishIdentityIssues.length > 0) {
            errors.push(...englishIdentityIssues);
            hasErrors = true;
        }

        const foundCount = totalEnKeys - missingCount;
        const completionPctNum = (foundCount / totalEnKeys) * 100;
        const completionPct = completionPctNum.toFixed(1) + '%';
        const isEnabled = enabledLangCodes.includes(lang);
        const isStrictDeveloperLocale = ['en', 'de'].includes(lang);
        const enforceCompleteParity = lang === 'en' || (lang === 'de' && strictDe);

        let status = isEnabled ? 'ENABLED (PROD)' : 'PENDING (DRAFT)';

        if (placeholderErrors > 0 || sortErrors.length > 0 || englishIdentityIssues.length > 0 || (enforceCompleteParity && (missingCount > 0 || obsoleteCount > 0))) {
            hasErrors = true;
            if (placeholderErrors > 0) status += ' [PLACEHOLDER ERROR]';
            if (sortErrors.length > 0) status += ' [UNSORTED]';
            if (englishIdentityIssues.length > 0) status += ' [UNTRANSLATED ENGLISH]';
            if (missingCount > 0) status += ' [MISSING KEYS]';
            if (obsoleteCount > 0) status += ' [OBSOLETE KEYS]';
        } else if (missingCount > 0 || obsoleteCount > 0) {
            if (missingCount > 0) status += ' [INCOMPLETE]';
            if (obsoleteCount > 0) status += ' [OBSOLETE KEYS]';
        }

        report.push({
            lang,
            file,
            total: totalEnKeys,
            missing: missingCount,
            obsolete: obsoleteCount,
            completion: completionPct,
            status,
            isStrictDeveloperLocale
        });
    }

    return { hasErrors, report, errors };
}

if (require.main === module) {
    runValidatorCli();
}

module.exports = {
    getAllKeys,
    extractPlaceholders,
    extractHtmlTags,
    checkAlphabeticalSort,
    findCodeFiles,
    validateTemplateLiteral,
    scanCodebaseKeys,
    validateDomainEnumerations,
    validateDictionaries,
    ALLOWED_DUPLICATE_KEYS,
    findDuplicateEnStrings,
    isAllowedEnglishIdentity,
    resolveStrictDeMode,
    runValidatorCli
};
