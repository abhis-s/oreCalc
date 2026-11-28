import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { heroData } from '../../js/data/heroData.js';
import {
    buildSpotrightRegistry,
    HERO_ACRONYMS,
    EQUIPMENT_ACRONYMS,
    DAMAGE_EQUIPMENT_MAP
} from '../../js/components/spotright/spotrightRegistry.js';
import {
    extractScopePrefix,
    getScopeSuggestions,
    isSubsequence,
    scoreSpotrightItem,
    searchSpotright
} from '../../js/components/spotright/spotrightMatcher.js';

describe('Spotright Search Engine & Matcher (Pure Registry Contracts)', () => {
    const registry = buildSpotrightRegistry();

    test('isSubsequence verifies in-order character occurrences', () => {
        assert.equal(isSubsequence('spk', 'spiky ball'), true);
        assert.equal(isSubsequence('eb', 'earthquake boots'), true);
        assert.equal(isSubsequence('xyz', 'earthquake boots'), false);
        assert.equal(isSubsequence('sb', 'spiky ball'), true);
        assert.equal(isSubsequence('bs', 'spiky ball'), false);
    });

    test('pre-indexed registry stays in parity with heroData heroes and equipment', () => {
        const expectedHeroCount = Object.keys(heroData).length;
        const expectedEquipCount = Object.values(heroData).reduce(
            (sum, h) => sum + (h.equipment?.length || 0),
            0
        );

        const heroes = registry.filter(i => i.type === 'hero');
        const equipment = registry.filter(i => i.type === 'equipment' && (i.rarity === 'legendary' || i.rarity === 'epic' || i.rarity === 'common'));
        const tools = registry.filter(i => i.scopes?.includes('tools'));
        const settingsAndModals = registry.filter(i => i.scopes?.includes('settings'));

        assert.equal(heroes.length, expectedHeroCount, 'Registry hero count must match heroData');
        assert.equal(equipment.length, expectedEquipCount, 'Registry equipment count must match heroData');
        assert.ok(tools.length >= 5, 'Must contain core tools and navigation views');
        assert.ok(settingsAndModals.length >= 5, 'Must contain primary settings actions and modals');
        assert.ok(Object.keys(DAMAGE_EQUIPMENT_MAP).length > 0, 'Must map damaging equipment pieces');
    });

    test('acronym registry maps every hero in heroData to a valid lowercase acronym', () => {
        for (const heroKey of Object.keys(heroData)) {
            assert.match(HERO_ACRONYMS[heroKey] || '', /^[a-z]{2,3}$/, `Hero ${heroKey} must have an acronym`);
        }
        assert.ok(Object.keys(EQUIPMENT_ACRONYMS).length > 0);
    });

    test('scoreSpotrightItem scores composite matches and returns 0 for non-matches', () => {
        const electroBoots = registry.find(i => i.id === 'equip-royalChampion-electroBoots');
        assert.ok(electroBoots);
        assert.ok(scoreSpotrightItem('rc eb', electroBoots) >= 260);
        assert.equal(scoreSpotrightItem('xyz', electroBoots), 0);
    });

    test('collision tiebreakers prioritize heroes over common equipment and epics over commons', () => {
        const mp = searchSpotright('mp', registry);
        assert.equal(mp.matches[0]?.id, 'hero-minionPrince');

        const eb = searchSpotright('eb', registry);
        assert.equal(eb.matches[0]?.id, 'equip-royalChampion-electroBoots');
        assert.equal(eb.matches[1]?.id, 'equip-barbarianKing-earthquakeBoots');

        const fb = searchSpotright('fb', registry);
        assert.equal(fb.matches[0]?.id, 'equip-grandWarden-fireball');
        assert.equal(fb.matches[1]?.id, 'equip-dragonDuke-flameBlower');
    });

    test('composite multi-token and compact queries disambiguate colliding acronyms', () => {
        const rcEb = searchSpotright('rc eb', registry);
        assert.equal(rcEb.matches[0]?.id, 'equip-royalChampion-electroBoots');
        assert.equal(rcEb.matches.some(m => m.id === 'equip-barbarianKing-earthquakeBoots'), false);

        const bkEb = searchSpotright('bk eb', registry);
        assert.equal(bkEb.matches[0]?.id, 'equip-barbarianKing-earthquakeBoots');

        const compact = searchSpotright('rceb', registry);
        assert.equal(compact.matches[0]?.id, 'equip-royalChampion-electroBoots');
    });

    test('hero expansion ranks the hero first followed by all of that hero\'s equipment', () => {
        const aqEquipCount = heroData.archerQueen.equipment.length;
        const result = searchSpotright('aq', registry, aqEquipCount + 1);
        assert.equal(result.matches[0]?.id, 'hero-archerQueen');
        const equipMatches = result.matches.slice(1);
        assert.equal(equipMatches.length, aqEquipCount);
        for (const item of equipMatches) {
            assert.equal(item.heroKey, 'archerQueen');
        }
    });

    test('inline autocomplete triggers on unambiguous prefix and suppresses on acronym collisions', () => {
        const prefix = searchSpotright('gia', registry);
        assert.ok(prefix.autocomplete !== null);
        assert.ok(prefix.autocomplete.fullTitle.toLowerCase().startsWith('gia'));

        const collision = searchSpotright('eb', registry);
        assert.equal(collision.autocomplete, null);

        const empty = searchSpotright('', registry);
        assert.equal(empty.autocomplete, null);
        assert.ok(empty.matches.length > 0);
        assert.equal(empty.matches[0].scopes?.includes('tools'), true);
    });

    test('extractScopePrefix and getScopeSuggestions parse valid slash scope commands', () => {
        const parsed = extractScopePrefix('/e gauntlet');
        assert.ok(parsed);
        assert.equal(parsed.scope, 'equipment');
        assert.equal(parsed.remainingQuery, 'gauntlet');

        const suggestions = getScopeSuggestions('/to');
        assert.ok(Array.isArray(suggestions) && suggestions.length > 0);
    });

    test('all registry items define valid metadata and executable actions', () => {
        for (const item of registry) {
            assert.ok(item.id, 'Item must have an id');
            assert.ok(item.type, 'Item must have a type');
            assert.ok(Array.isArray(item.scopes), 'Item must have a scopes array');
            assert.ok(item.parent, 'Item must have a parent');
            assert.ok(item.title, 'Item must have a title');
            assert.ok(item.normalizedTitle, 'Item must have a normalizedTitle');
            assert.ok(item.category, 'Item must have a category');
            assert.ok(item.icon, 'Item must have an icon');
            assert.ok(item.iconType, 'Item must have an iconType');
            assert.equal(typeof item.priorityTier, 'number');
            assert.equal(typeof item.execute, 'function', `Item ${item.id} must define execute()`);
        }
    });
});
