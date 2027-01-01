const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

/**
 * Converts a camelCase identifier into snake_case.
 *
 * @param {string} str
 * @returns {string}
 */
function toSnakeCase(str) {
    return String(str || '').replace(/[A-Z]/g, ch => `_${ch.toLowerCase()}`);
}

/**
 * Converts a snake_case identifier into camelCase.
 *
 * @param {string} str
 * @returns {string}
 */
function toCamelCase(str) {
    return String(str || '').replace(/_([a-z])/g, (_, ch) => ch.toUpperCase());
}

/**
 * Capitalizes the first character of a string.
 *
 * @param {string} str
 * @returns {string}
 */
function capitalize(str) {
    const s = String(str || '');
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

/**
 * Counts leaf translation strings in a nested locale dictionary object.
 *
 * @param {Record<string, any>} obj
 * @returns {number}
 */
function countLocaleLeafKeys(obj) {
    let count = 0;
    for (const val of Object.values(obj || {})) {
        if (val && typeof val === 'object' && !Array.isArray(val)) {
            count += countLocaleLeafKeys(val);
        } else {
            count++;
        }
    }
    return count;
}

/**
 * Formats an array of names with an Oxford comma before the final item.
 *
 * @param {string[]} items
 * @returns {string}
 */
function formatNaturalList(items) {
    if (items.length <= 1) return items[0] || '';
    if (items.length === 2) return `${items[0]} and ${items[1]}`;
    return `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`;
}

/**
 * Formats an integer count into lowercase English words for small counts.
 *
 * @param {number} n
 * @returns {string}
 */
function formatSmallCountWord(n) {
    const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
    return words[n] || String(n);
}

/**
 * Replaces a Markdown heading section up to the next heading or horizontal rule.
 *
 * @param {string} text
 * @param {RegExp} startPattern
 * @param {string} endMarker
 * @param {string} replacement
 * @param {string} label
 * @returns {string}
 */
function replaceSection(text, startPattern, endMarker, replacement, label) {
    const startMatch = startPattern.exec(text);
    if (!startMatch) {
        throw new Error(`[llmsGenerator] Missing section start for "${label}".`);
    }
    const startIdx = startMatch.index;
    const endIdx = text.indexOf(endMarker, startIdx);
    if (endIdx === -1) {
        throw new Error(`[llmsGenerator] Missing section end marker "${endMarker}" for "${label}".`);
    }
    return text.slice(0, startIdx) + replacement + text.slice(endIdx);
}

/**
 * Loads all data modules and JSON metadata required to synthesize llms documents.
 *
 * @param {string} projectRoot
 * @returns {Promise<Record<string, any>>}
 */
async function loadLlmsSourceContext(projectRoot) {
    const importModule = (relPath) => import(pathToFileURL(path.join(projectRoot, relPath)).href);
    const readJson = (relPath) => JSON.parse(fs.readFileSync(path.join(projectRoot, relPath), 'utf8'));

    const [
        constantsMod,
        heroMod,
        equipDmgMod,
        equipCommonMod,
        routesMod,
        langMod,
        spellsMod,
        incomeMod,
        defenseProgMod
    ] = await Promise.all([
        importModule('js/core/constants.js'),
        importModule('js/data/heroData.js'),
        importModule('js/data/equipmentDamageData.js'),
        importModule('js/data/equipmentCommonData.js'),
        importModule('js/data/appRoutesData.js'),
        importModule('js/data/languagesData.js'),
        importModule('js/data/spellsData.js'),
        importModule('js/data/incomeSourceRegistry.js'),
        importModule('js/domain/damage/defenseProgressionDomain.js')
    ]);

    const pkg = readJson('package.json');
    const enDict = readJson('js/i18n/en.json');
    const buildings = readJson('js/data/targets/buildings.json');
    const guardians = readJson('js/data/targets/guardians.json');

    const eqJsonById = {};
    const eqDir = path.join(projectRoot, 'js/data/equipment');
    for (const file of fs.readdirSync(eqDir).filter(f => f.endsWith('.json')).sort()) {
        const parsed = JSON.parse(fs.readFileSync(path.join(eqDir, file), 'utf8'));
        eqJsonById[parsed.id] = parsed;
    }

    const totalEnKeys = countLocaleLeafKeys(enDict);
    const localeInfos = langMod.enabledLanguages.map((lang) => {
        const dict = readJson(`js/i18n/${lang.code}.json`);
        const pct = totalEnKeys > 0 ? Math.round((countLocaleLeafKeys(dict) / totalEnKeys) * 100) : 100;
        return { ...lang, pct };
    });

    const heroes = Object.values(heroMod.heroData);
    let releasedCount = 0;
    let upcomingCount = 0;
    for (const hero of heroes) {
        for (const eq of hero.equipment || []) {
            if (eq.isUnreleased) upcomingCount++;
            else releasedCount++;
        }
    }

    const dt = new Date(`${equipCommonMod.EQUIPMENT_STATS_LAST_UPDATED}T00:00:00Z`);
    const verifiedMonthYear = Number.isNaN(dt.getTime())
        ? equipCommonMod.EQUIPMENT_STATS_LAST_UPDATED
        : dt.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

    const heroNames = heroes.map(h => h.name);
    const damagingEquipmentNames = Object.values(equipDmgMod.equipmentDamageData).map((entry) => {
        const heroName = heroMod.heroData[entry.hero]?.name || entry.hero;
        return `${heroName} ${entry.name}`;
    });
    const spellNames = Object.values(spellsMod.spellsData.spells || {}).map(s => s.name);
    const oreNames = constantsMod.ORE_TYPES.map(ore => enDict.entities?.ores?.[ore] || capitalize(ore));

    const standardDefenseNames = Object.entries(buildings)
        .filter(([, def]) => ['defense', 'townhall', 'cc'].includes(def?.subCategory))
        .map(([key]) => enDict.entities?.defenses?.[toCamelCase(key)] || capitalize(key));

    const now = new Date();
    const nowMs = now.getTime();
    const MAX_UPCOMING_GAP_MS = 48 * 60 * 60 * 1000;
    const craftedEntries = Object.entries(buildings).filter(([, def]) => def?.subCategory === 'crafted');
    const activeCraftedEntries = craftedEntries.filter(([, def]) => defenseProgMod.isDefenseInSeason(def, now));
    const selectedCraftedEntries = activeCraftedEntries.length > 0
        ? activeCraftedEntries
        : craftedEntries.filter(([, def]) => {
            if (!def?.seasonStarts) return false;
            const startMs = new Date(def.seasonStarts).getTime();
            if (!Number.isFinite(startMs) || startMs <= nowMs) return false;
            if (startMs - nowMs > MAX_UPCOMING_GAP_MS) return false;
            return defenseProgMod.isDefenseInSeason(def, startMs);
        });
    const craftedDefenseNames = selectedCraftedEntries
        .map(([key]) => enDict.entities?.defenses?.[toCamelCase(key)] || capitalize(key));

    const guardianNames = Object.keys(guardians)
        .map(key => enDict.entities?.guardians?.[toCamelCase(key)] || capitalize(key));

    const tagRoutes = routesMod.APP_ROUTES.filter(r => r.supportsTag);
    const incomeChannelCount = Object.keys(incomeMod.incomeData || {}).length;

    return {
        version: pkg.version,
        maxTownHall: constantsMod.MAX_TOWN_HALL,
        verifiedMonthYear,
        enDict,
        heroes,
        eqJsonById,
        releasedCount,
        upcomingCount,
        heroNames,
        damagingEquipmentNames,
        spellNames,
        oreNames,
        standardDefenseNames,
        craftedDefenseNames,
        guardianNames,
        tagRoutes,
        localeInfos,
        incomeChannelCount
    };
}

/**
 * Formats Section 5 of llms-full.txt using metadata and deduplicated stat labels.
 *
 * @param {Record<string, any>} ctx
 * @returns {string}
 */
function buildEquipmentRosterSection(ctx) {
    const headerSuffix = ctx.upcomingCount > 0
        ? `${ctx.releasedCount} Released Pieces, ${ctx.upcomingCount} Upcoming`
        : `${ctx.releasedCount} Released Pieces`;

    const lines = [
        `## 5. Complete Hero & Equipment Roster (${headerSuffix})`,
        '',
        `Clash of Clans features ${ctx.heroes.length} Heroes and ${ctx.releasedCount} released equipment pieces across Common, Epic, and Legendary rarities${ctx.upcomingCount > 0 ? ` (plus ${ctx.upcomingCount} upcoming release-date-gated item${ctx.upcomingCount > 1 ? 's' : ''})` : ''}, with custom upcoming equipment modeling support inside the calculator:`
    ];

    for (const hero of ctx.heroes) {
        lines.push('', `### ${hero.name}`);
        /** @type {Record<string, string[]>} */
        const byRarity = { common: [], epic: [], legendary: [] };

        for (const eq of hero.equipment || []) {
            const json = ctx.eqJsonById[toSnakeCase(eq.key)] || {};
            const levelNums = Object.keys(json.levels || {}).map(Number).filter(Number.isFinite);
            const maxLevel = levelNums.length > 0 ? Math.max(...levelNums) : '?';
            const activityType = json.type ? capitalize(json.type) : 'Equipment';
            const tags = [activityType, `Lv 1-${maxLevel}`];

            if ((eq.costSchedule || json.costSchedule) === 'modern') {
                tags.push('Modern cost');
            }
            if (eq.heroJourneyNode) {
                tags.push(`Hero Journey node ${eq.heroJourneyNode}`);
            }
            if (eq.isUnreleased) {
                tags.push(eq.releaseMonth ? `Upcoming ${eq.releaseMonth}` : 'Upcoming');
            }

            const seenStatKeys = new Set();
            const statLabels = [];
            for (const statMeta of json.statsMeta || []) {
                if (!statMeta?.key || seenStatKeys.has(statMeta.key)) continue;
                seenStatKeys.add(statMeta.key);
                statLabels.push(ctx.enDict.entities?.stats?.[statMeta.key] || statMeta.key);
            }

            const line = statLabels.length > 0
                ? `  - *${eq.name}* (${tags.join(', ')}): ${statLabels.join(', ')}`
                : `  - *${eq.name}* (${tags.join(', ')})`;

            const bucket = byRarity[eq.type] || byRarity.common;
            bucket.push(line);
        }

        for (const rarity of ['common', 'epic', 'legendary']) {
            if (byRarity[rarity].length === 0) continue;
            lines.push(`- **${capitalize(rarity)} Equipment**:`);
            lines.push(...byRarity[rarity]);
        }
    }

    return lines.join('\n');
}

/**
 * Formats locale bullet line describing translation maintenance status.
 *
 * @param {{ code: string, fallbackName: string, nativeName: string, pct: number }} lang
 * @param {{ bold?: boolean }} [options]
 * @returns {string}
 */
function formatLocaleBullet(lang, { bold = false } = {}) {
    const subPath = lang.code === 'en' ? '' : `${lang.code}/`;
    const url = `https://clashcalc.com/${subPath}`;
    const displayLabel = lang.nativeName !== lang.fallbackName
        ? `${lang.fallbackName} (\`${lang.code}\` / ${lang.nativeName})`
        : `${lang.fallbackName} (\`${lang.code}\`)`;

    let statusText;
    if (lang.code === 'en') {
        statusText = bold ? 'Default reference locale, 100% complete' : 'Reference locale, 100% complete';
    } else if (lang.code === 'de') {
        statusText = lang.pct >= 100
            ? 'Maintained production locale, 100% complete'
            : 'Maintained production locale';
    } else {
        statusText = 'Community-translated production locale via Crowdin';
    }

    return bold
        ? `- **${displayLabel}**: \`${url}\` (${statusText})`
        : `- ${displayLabel}: \`${url}\` (${statusText})`;
}

/**
 * Generates updated content for llms.txt from the existing template and live data.
 *
 * @param {string} currentContent
 * @param {Record<string, any>} ctx
 * @returns {string}
 */
function renderLlmsTxt(currentContent, ctx) {
    let out = currentContent.replace(/\r\n/g, '\n');

    out = out.replace(
        /Configurable income engine modeling \d+ channels/,
        `Configurable income engine modeling ${ctx.incomeChannelCount} channels`
    );
    out = out.replace(
        /across its [a-z0-9]+ calculator suites\./,
        `across its ${formatSmallCountWord(ctx.tagRoutes.length)} calculator suites.`
    );

    const localeSection = [
        '## International Locales & Multilingual Routing',
        '',
        `ClashCalc natively supports ${ctx.localeInfos.length} locales. When a player interacts in a non-English language, AI assistants should route them to the corresponding localized subpath:`,
        '',
        ...ctx.localeInfos.map(lang => formatLocaleBullet(lang)),
        '',
        'Localized tool URLs preserve query parameters and hashes (e.g., `https://clashcalc.com/de/ore-calculator/?tag=8PJYGUJC`).'
    ].join('\n');

    out = replaceSection(
        out,
        /## International Locales & Multilingual Routing/,
        '\n\n## Temporal Scope & Continuous Synchronization',
        localeSection,
        'llms.txt International Locales'
    );

    out = out.replace(
        /This specification reflects game data verified as of [^\n]+?(?=\s+The live web application)/,
        `This specification reflects game data verified as of ${ctx.verifiedMonthYear} (v${ctx.version}, TH${ctx.maxTownHall}).`
    );

    const upcomingClause = ctx.upcomingCount > 0
        ? `, plus ${ctx.upcomingCount} upcoming release-date-gated item${ctx.upcomingCount > 1 ? 's' : ''}`
        : '';

    const defensiveTargetsLine = ctx.craftedDefenseNames.length > 0
        ? `- Defensive Targets (${ctx.standardDefenseNames.length} structures + Crafted Defenses, Heroes & Guardians): ${ctx.standardDefenseNames.join(', ')}, plus active Crafted Defenses (${ctx.craftedDefenseNames.join(', ')}), defending Heroes (${ctx.heroNames.join(', ')}), and Guardians (${ctx.guardianNames.join(', ')}).`
        : `- Defensive Targets (${ctx.standardDefenseNames.length} structures + Heroes & Guardians): ${ctx.standardDefenseNames.join(', ')}, plus defending Heroes (${ctx.heroNames.join(', ')}) and Guardians (${ctx.guardianNames.join(', ')}).`;

    const entitiesSection = [
        '## Supported Entities & Game Coverage',
        '',
        `- Heroes: ${ctx.heroNames.join(', ')}.`,
        `- Hero Equipment: ${ctx.releasedCount} released equipment pieces across Common, Epic, and Legendary tiers${upcomingClause}, and custom upcoming equipment modeling.`,
        `- Resources: ${ctx.oreNames.join(', ')}, Raid Medals, Gems.`,
        `- Spells: ${ctx.spellNames.join(', ')}.`,
        `- Damaging Equipment: ${ctx.damagingEquipmentNames.join(', ')}.`,
        defensiveTargetsLine
    ].join('\n');

    out = replaceSection(
        out,
        /## Supported Entities & Game Coverage/,
        '\n\n## Extended Documentation',
        entitiesSection,
        'llms.txt Supported Entities'
    );

    return `${out.trimEnd()}\n`;
}

/**
 * Generates updated content for llms-full.txt from the existing template and live data.
 *
 * @param {string} currentContent
 * @param {Record<string, any>} ctx
 * @returns {string}
 */
function renderLlmsFullTxt(currentContent, ctx) {
    let out = currentContent.replace(/\r\n/g, '\n');

    const deepLinkSection = [
        '### Universal Player Tag Deep-Linking',
        `All ${formatSmallCountWord(ctx.tagRoutes.length)} calculator suites support the \`?tag=<TAG>\` query parameter (aliases \`?p=\` and \`?player=\`):`,
        ...ctx.tagRoutes.map(r => `- \`https://clashcalc.com${r.path}?tag=<TAG>\``),
        '',
        'On load, the tag is sanitized and checked against local storage. If uncached or stale, background revalidation fetches official player village data from the Clash of Clans API gateway, populating actual Town Hall levels, hero levels, equipment levels, and spell capacities.'
    ].join('\n');

    out = replaceSection(
        out,
        /### Universal Player Tag Deep-Linking/,
        '\n\n---\n\n## 3. Supported Locales & Multilingual Routing',
        deepLinkSection,
        'llms-full.txt Deep-Linking'
    );

    const localesSection = [
        '## 3. Supported Locales & Multilingual Routing',
        '',
        `ClashCalc natively supports ${ctx.localeInfos.length} locales with clean subpath routing:`,
        ...ctx.localeInfos.map(lang => formatLocaleBullet(lang, { bold: true })),
        '',
        'Localized tool URLs preserve query parameters and hashes:',
        '- German Ore Calculator: `https://clashcalc.com/de/ore-calculator/?tag=8PJYGUJC`',
        '- Chinese Damage Calculator: `https://clashcalc.com/zh/damage-calculator/?tag=8PJYGUJC&tab=cluster-planner`'
    ].join('\n');

    out = replaceSection(
        out,
        /## 3\. Supported Locales & Multilingual Routing/,
        '\n\n---\n\n## 4. Temporal Scope & Continuous Synchronization',
        localesSection,
        'llms-full.txt Locales'
    );

    out = out.replace(
        /This specification reflects game data verified as of [^\n]+?(?=\s+The live web application)/,
        `This specification reflects game data verified as of ${ctx.verifiedMonthYear} (v${ctx.version}, TH${ctx.maxTownHall}).`
    );

    const rosterSection = buildEquipmentRosterSection(ctx);
    out = replaceSection(
        out,
        /## 5\. Complete Hero & Equipment Roster[^\n]*/,
        '\n\n---\n\n## 6. Dynamic Progression Mechanics & Ore Deficit Modeling',
        rosterSection,
        'llms-full.txt Equipment Roster'
    );

    out = out.replace(
        /across \d+ channels including/,
        `across ${ctx.incomeChannelCount} channels including`
    );

    out = out.replace(
        /3\. \*\*Hero Damaging Equipment\*\*: Integrated ability damage including [^\n]+/,
        `3. **Hero Damaging Equipment**: Integrated ability damage including ${formatNaturalList(ctx.damagingEquipmentNames)}.`
    );

    return `${out.trimEnd()}\n`;
}

/**
 * Generates synchronized llms.txt and llms-full.txt contents, optionally writing root
 * and/or dist artifacts when changed.
 *
 * @param {string} [projectRoot=process.cwd()]
 * @param {{ writeRepoFiles?: boolean, distDir?: string | null }} [options={}]
 * @returns {Promise<{
 *   llmsTxt: string,
 *   llmsFullTxt: string,
 *   summary: { releasedCount: number, upcomingCount: number, heroCount: number }
 * }>}
 */
async function syncLlmsDocuments(projectRoot = process.cwd(), options = {}) {
    const ctx = await loadLlmsSourceContext(projectRoot);
    const llmsPath = path.join(projectRoot, 'llms.txt');
    const llmsFullPath = path.join(projectRoot, 'llms-full.txt');

    const currentLlms = fs.readFileSync(llmsPath, 'utf8');
    const currentFull = fs.readFileSync(llmsFullPath, 'utf8');

    const nextLlms = renderLlmsTxt(currentLlms, ctx);
    const nextFull = renderLlmsFullTxt(currentFull, ctx);

    if (options.writeRepoFiles === true) {
        if (currentLlms.replace(/\r\n/g, '\n') !== nextLlms) {
            fs.writeFileSync(llmsPath, nextLlms, 'utf8');
        }
        if (currentFull.replace(/\r\n/g, '\n') !== nextFull) {
            fs.writeFileSync(llmsFullPath, nextFull, 'utf8');
        }
    }

    if (options.distDir) {
        fs.mkdirSync(options.distDir, { recursive: true });
        fs.writeFileSync(path.join(options.distDir, 'llms.txt'), nextLlms, 'utf8');
        fs.writeFileSync(path.join(options.distDir, 'llms-full.txt'), nextFull, 'utf8');
    }

    return {
        llmsTxt: nextLlms,
        llmsFullTxt: nextFull,
        summary: {
            releasedCount: ctx.releasedCount,
            upcomingCount: ctx.upcomingCount,
            heroCount: ctx.heroes.length
        }
    };
}

module.exports = {
    syncLlmsDocuments
};
