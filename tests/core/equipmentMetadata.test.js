import { describe, test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '../..');

const enJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'js/i18n/en.json'), 'utf8'));
globalThis.fetch = async (url) => {
    if (String(url).includes('/en.json')) return { ok: true, json: async () => enJson };
    return { ok: false, status: 404 };
};

const { state } = await import('../../js/core/state.js');
const { loadTranslations } = await import('../../js/i18n/translator.js');
const {
    getEquipmentDisplayName,
    getHeroDisplayName,
    getDefenseDisplayName
} = await import('../../js/utils/equipmentMetadata.js');
const { getSupercellEquipmentBlogUrl } = await import('../../js/data/languagesData.js');

describe('Equipment Metadata & Entity Display Names Suite', () => {
    before(async () => {
        if (!state.uiSettings) state.uiSettings = {};
        state.uiSettings.language = 'en';
        await loadTranslations('en');
    });

    test('getEquipmentDisplayName resolves known equipment and falls back gracefully', () => {
        assert.strictEqual(getEquipmentDisplayName(''), '');
        assert.strictEqual(getEquipmentDisplayName(null), '');

        // Giant Gauntlet has localized name
        const name1 = getEquipmentDisplayName('giant_gauntlet');
        assert.ok(typeof name1 === 'string' && name1.length > 0);
        assert.ok(!name1.startsWith('entities.'));

        // CamelCase / TitleCase variation
        const name2 = getEquipmentDisplayName('Giant Gauntlet');
        assert.strictEqual(name2, name1);

        // Fallback for unknown equipment key
        const unknown = getEquipmentDisplayName('unknown_custom_ore_gear');
        assert.strictEqual(unknown, 'unknown_custom_ore_gear');
    });

    test('getHeroDisplayName resolves known heroes and defaults properly', () => {
        assert.strictEqual(getHeroDisplayName(''), 'Hero Equipment');
        assert.strictEqual(getHeroDisplayName(null), 'Hero Equipment');

        const bk = getHeroDisplayName('barbarian_king');
        assert.ok(typeof bk === 'string' && bk.length > 0);
        assert.ok(!bk.startsWith('entities.'));

        const camelBk = getHeroDisplayName('barbarianKing');
        assert.strictEqual(camelBk, bk);

        const unknown = getHeroDisplayName('goblin_king');
        assert.strictEqual(unknown, 'goblin_king');
    });

    test('getDefenseDisplayName formats defense titles and handles unknown keys', () => {
        assert.strictEqual(getDefenseDisplayName(''), '');
        assert.strictEqual(getDefenseDisplayName(null), '');

        const ad = getDefenseDisplayName('air_defense');
        assert.ok(typeof ad === 'string' && ad.length > 0);
        assert.ok(!ad.startsWith('entities.'));

        // Unknown defense key title-cases words from snake_case
        const customDef = getDefenseDisplayName('mega_tesla_tower');
        assert.strictEqual(customDef, 'Mega Tesla Tower');
    });

    test('getSupercellEquipmentBlogUrl resolves localized and fallback Supercell blog URLs', () => {
        const enUrl = 'https://supercell.com/en/games/clashofclans/blog/news/an-all-new-equipment-rarity-is-coming-to-clash-of-clans-2/';
        const deUrl = 'https://supercell.com/en/games/clashofclans/de/blog/news/an-all-new-equipment-rarity-is-coming-to-clash-of-clans/';
        const zhUrl = 'https://supercell.com/en/games/clashofclans/zh-hans/blog/news/an-all-new-equipment-rarity-is-coming-to-clash-of-clans/';

        assert.equal(getSupercellEquipmentBlogUrl('en'), enUrl);
        assert.equal(getSupercellEquipmentBlogUrl('de'), deUrl);
        assert.equal(getSupercellEquipmentBlogUrl('zh'), zhUrl);
        assert.equal(getSupercellEquipmentBlogUrl('zh-CN'), zhUrl);
        assert.equal(getSupercellEquipmentBlogUrl('tr'), enUrl);
        assert.equal(getSupercellEquipmentBlogUrl(''), enUrl);
        assert.equal(getSupercellEquipmentBlogUrl(null), enUrl);
        assert.equal(getSupercellEquipmentBlogUrl(undefined), enUrl);
    });
});
