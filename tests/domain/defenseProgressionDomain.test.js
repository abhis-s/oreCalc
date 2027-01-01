/**
 * Test Suite: Defense Progression Domain
 * Feature Domain: Damage Calculator Defense Hitpoints, Levels & Supercharge Tiers
 *
 * Verifies hitpoint resolution, level snapping, supercharge progression,
 * seasonal defense availability, building group partitioning, and display sorting
 * universally across all entries in defenseTargetsData.
 */

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const _testDir = path.dirname(fileURLToPath(import.meta.url));
const _targetsDir = path.resolve(_testDir, '../../js/data/targets');
const _originalFetch = globalThis.fetch;
globalThis.fetch = (url) => {
    const file = String(url).split('/').pop();
    const data = JSON.parse(readFileSync(path.resolve(_targetsDir, file), 'utf8'));
    return Promise.resolve({ json: () => Promise.resolve(data) });
};
after(() => {
    globalThis.fetch = _originalFetch;
});

import { MAX_TOWN_HALL } from '../../js/core/constants.js';
import { preloadDefensesData, getDefensesData } from '../../js/data/defenseTargetsData.js';
import {
    getClusterPresetsForTownHall,
    resolveClusterCraftedTarget
} from '../../js/data/clusterPresetsData.js';
import {
    isTownHallDefenseLevel,
    isDefensiveStructure,
    canEquipmentTarget,
    isUnitTarget,
    getDefenseMaxHp,
    getMaxSuperchargeTier,
    getMaxSuperchargeTierForTownHall,
    isSuperchargeAvailableForTownHall,
    getMaxDefenseLevelForTownHall,
    isClusterDefenseSunsetForTownHall,
    isDefenseInSeason,
    getDefaultSuperchargeTier,
    isHeroDefense,
    getMinDefenseLevel,
    getValidDefenseLevels,
    snapDefenseLevel,
    getPrevDefenseLevel,
    getNextDefenseLevel,
    getDefenseCategoryTier,
    getBuildingGroupId,
    partitionDefensesForModal,
    compareDefensesForDisplay
} from '../../js/domain/damage/defenseProgressionDomain.js';

await preloadDefensesData();

test('Defense Hitpoints Resolution (getDefenseMaxHp) matches registry and is monotonic across all defenses', () => {
    const defs = getDefensesData();
    const entries = Object.entries(defs);
    assert.ok(entries.length > 0);

    for (const [key, def] of entries) {
        if (!def?.levels || typeof def.levels !== 'object') continue;
        const levels = getValidDefenseLevels(key, def.maxLevel);
        let prevHp = 0;
        for (const lvl of levels) {
            const hp = getDefenseMaxHp(key, lvl);
            assert.ok(Number.isFinite(hp) && hp > 0, `${key} L${lvl}`);
            assert.ok(hp >= prevHp, `${key} L${lvl}: ${hp} < ${prevHp}`);
            prevHp = hp;
        }
    }

    assert.equal(getDefenseMaxHp('nonexistent_defense', 1), 0);
    assert.equal(getDefenseMaxHp('air_defense', 999), 0);
});

test('Supercharge Tier Calculations (getMaxSuperchargeTier & getDefaultSuperchargeTier)', () => {
    const maxTier = getMaxSuperchargeTierForTownHall(MAX_TOWN_HALL);
    assert.ok(maxTier >= 1);
    assert.equal(getMaxSuperchargeTierForTownHall(MAX_TOWN_HALL - 1), 0);
    assert.equal(getMaxSuperchargeTierForTownHall(16), 0);

    const defs = getDefensesData();
    const infMaxLvl = defs.inferno_tower.maxLevel;
    assert.equal(getMaxSuperchargeTier('inferno_tower', infMaxLvl - 1), 0);

    const defaultTier = getDefaultSuperchargeTier('inferno_tower', infMaxLvl, MAX_TOWN_HALL);
    assert.ok(defaultTier >= 0 && defaultTier <= 3);
    assert.equal(getDefaultSuperchargeTier('inferno_tower', infMaxLvl, MAX_TOWN_HALL - 1), 0);
});

test('Town Hall Level Progression Caps (getMaxDefenseLevelForTownHall)', () => {
    const infoMax = getMaxDefenseLevelForTownHall('air_defense', MAX_TOWN_HALL);
    assert.equal(infoMax.status, 'available');
    assert.equal(infoMax.level, getDefensesData().air_defense.maxLevel);

    const infoTH9 = getMaxDefenseLevelForTownHall('eagle_artillery', 9);
    assert.equal(infoTH9.status, 'locked');
});

test('Seasonal Defense In-Season Filtering (isDefenseInSeason)', () => {
    assert.equal(isDefenseInSeason('air_defense'), true);
    assert.equal(isDefenseInSeason('eagle_artillery'), true);
    assert.equal(isDefenseInSeason('unknown_building_xyz'), false);

    // Explicit UTC start/expiry boundaries using synthetic metadata (no hardcoded defense keys)
    const syntheticCrafted = {
        id: 'synthetic_crafted',
        subCategory: 'crafted',
        seasonStarts: '2026-12-31T08:02:00Z',
        seasonExpires: '2027-05-31T07:59:59Z'
    };
    assert.equal(isDefenseInSeason(syntheticCrafted, '2026-12-31T08:01:59Z'), false);
    assert.equal(isDefenseInSeason(syntheticCrafted, '2026-12-31T08:02:00Z'), true);
    assert.equal(isDefenseInSeason(syntheticCrafted, '2027-05-31T07:59:59Z'), true);
    assert.equal(isDefenseInSeason(syntheticCrafted, '2027-05-31T08:00:00Z'), false);
});

test('Active Seasonal Defense Freshness Guard (active now or upcoming within inter-season gap)', () => {
    const now = new Date();
    const nowMs = now.getTime();
    const MAX_UPCOMING_GAP_MS = 48 * 60 * 60 * 1000;
    const craftedEntries = Object.entries(getDefensesData())
        .filter(([, def]) => def?.subCategory === 'crafted');
    const activeCrafted = craftedEntries.filter(([, def]) => isDefenseInSeason(def, now));
    const upcomingCrafted = craftedEntries.filter(([, def]) => {
        if (!def.seasonStarts) return false;
        const startMs = new Date(def.seasonStarts).getTime();
        if (!Number.isFinite(startMs) || startMs <= nowMs) return false;
        if (startMs - nowMs > MAX_UPCOMING_GAP_MS) return false;
        return isDefenseInSeason(def, startMs);
    });

    assert.ok(
        activeCrafted.length > 0 || upcomingCrafted.length > 0,
        `No crafted/seasonal defense is active or scheduled within 48h for current UTC time ${now.toISOString()}. ` +
        `Update js/data/targets/buildings.json with the current or upcoming season's crafted defenses.`
    );
});

test('Cluster Presets Dynamic Resolution, Fallback & Inter-Season Expiry', () => {
    const defs = getDefensesData();
    const syntheticDefs = {
        ...defs,
        synth_preferred: {
            id: 'synth_preferred',
            size: [3, 3],
            minTH: 12,
            maxLevel: 10,
            category: 'building',
            subCategory: 'crafted',
            seasonStarts: '2026-12-31T08:02:00Z',
            seasonExpires: '2027-05-31T07:59:59Z'
        },
        synth_fallback: {
            id: 'synth_fallback',
            size: [3, 3],
            minTH: 12,
            maxLevel: 10,
            category: 'building',
            subCategory: 'crafted',
            seasonStarts: '2026-12-31T08:02:00Z',
            seasonExpires: '2027-05-31T07:59:59Z'
        }
    };
    const synthOnlyCrafted = {
        inferno_tower: defs.inferno_tower,
        synth_preferred: syntheticDefs.synth_preferred,
        synth_fallback: syntheticDefs.synth_fallback
    };

    // Prefers explicit preferred key when eligible
    assert.equal(
        resolveClusterCraftedTarget(synthOnlyCrafted, MAX_TOWN_HALL, '2027-01-15T12:00:00Z', 'synth_preferred'),
        'synth_preferred'
    );
    // Falls back to another eligible in-season crafted defense when preferred is absent
    assert.equal(
        resolveClusterCraftedTarget(synthOnlyCrafted, MAX_TOWN_HALL, '2027-01-15T12:00:00Z', 'deleted_preferred'),
        'synth_preferred'
    );
    // Falls back when preferred is expired
    const expiredPreferredMap = {
        ...synthOnlyCrafted,
        synth_preferred: { ...synthOnlyCrafted.synth_preferred, seasonExpires: '2026-12-30T07:59:59Z' }
    };
    assert.equal(
        resolveClusterCraftedTarget(expiredPreferredMap, MAX_TOWN_HALL, '2027-01-15T12:00:00Z', 'synth_preferred'),
        'synth_fallback'
    );
    // Returns null during inter-season 24h gap (after 07:59:59Z expiry, before next season start)
    assert.equal(
        resolveClusterCraftedTarget(synthOnlyCrafted, MAX_TOWN_HALL, '2027-05-31T12:00:00Z', 'synth_preferred'),
        null
    );

    // Every preset target returned for TH 16..MAX_TOWN_HALL must be unlocked, not sunset, and in season
    const now = new Date();
    for (let th = 16; th <= MAX_TOWN_HALL; th++) {
        const presets = getClusterPresetsForTownHall(th, now);
        assert.ok(presets.length > 0, `TH${th} presets`);
        for (const preset of presets) {
            for (const key of preset.targets) {
                const def = defs[key];
                assert.ok(def, `TH${th} preset ${preset.id} target ${key} exists`);
                assert.ok(!def.minTH || th >= def.minTH, `TH${th} ${key} unlocked`);
                assert.equal(isClusterDefenseSunsetForTownHall(def, th), false, `TH${th} ${key} not sunset`);
                assert.equal(isDefenseInSeason(def, now), true, `TH${th} ${key} in season`);
            }
        }
    }

    // Past all crafted seasonExpires (inter-season gap or outdated client cache), preset_1 drops crafted slot and adjusts count
    const futureAfterExpiry = new Date('2099-01-01T00:00:00Z');
    const expiredPresets = getClusterPresetsForTownHall(MAX_TOWN_HALL, futureAfterExpiry);
    const preset1Expired = expiredPresets.find(p => p.id === 'preset_1');
    assert.ok(preset1Expired);
    assert.equal(
        preset1Expired.targets.some(key => defs[key]?.subCategory === 'crafted'),
        false
    );
    assert.equal(preset1Expired.targets.length, preset1Expired.baseTargetCount - 1);
});

test('Discrete Level Stepping & Snapping', () => {
    const validLevels = getValidDefenseLevels('air_defense', 5);
    assert.deepEqual(validLevels, [1, 2, 3, 4, 5]);

    assert.equal(snapDefenseLevel('air_defense', 3.4, 5), 3);
    assert.equal(getPrevDefenseLevel('air_defense', 4), 3);
    assert.equal(getNextDefenseLevel('air_defense', 3, 5), 4);
    assert.equal(getNextDefenseLevel('air_defense', 5, 5), 5);
});

test('Building Group ID and Category Tiers', () => {
    assert.equal(getBuildingGroupId('air_defense', MAX_TOWN_HALL), 'defenses');
    assert.equal(getBuildingGroupId('barbarian_king', MAX_TOWN_HALL), 'heroes');
    assert.equal(getBuildingGroupId('town_hall', MAX_TOWN_HALL), 'defenses');

    const tierAD = getDefenseCategoryTier('air_defense', getDefensesData().air_defense);
    assert.ok(tierAD >= 0);
});

test('Modal Defense Partitioning and Sorting', () => {
    const { defenses, unavailable } = partitionDefensesForModal(MAX_TOWN_HALL);
    assert.ok(defenses.length > 0);
    assert.ok(Array.isArray(unavailable));

    const cmp = compareDefensesForDisplay('air_defense', getDefensesData().air_defense, 'cannon', getDefensesData().cannon, MAX_TOWN_HALL);
    assert.equal(typeof cmp, 'number');
});

test('Target Capability & Structure Predicates', () => {
    assert.equal(isDefensiveStructure('air_defense', 11), true);
    assert.equal(isTownHallDefenseLevel(11), false);
    assert.equal(isTownHallDefenseLevel(12), true);
    assert.equal(canEquipmentTarget('giant_arrow', 'air_defense'), true);
    assert.equal(isUnitTarget('air_defense'), false);
    assert.equal(isUnitTarget('barbarian_king'), true);
    assert.equal(isHeroDefense('barbarian_king'), true);
    assert.equal(isHeroDefense('air_defense'), false);
    assert.ok(getMinDefenseLevel('air_defense') >= 1);
});

test('Supercharge Town Hall Availability (isSuperchargeAvailableForTownHall)', () => {
    assert.equal(isSuperchargeAvailableForTownHall(), true);
    assert.equal(isSuperchargeAvailableForTownHall(MAX_TOWN_HALL), true);
    assert.equal(isSuperchargeAvailableForTownHall(MAX_TOWN_HALL + 1), true);
    assert.equal(isSuperchargeAvailableForTownHall(MAX_TOWN_HALL - 1), false);
});

test('Cluster Planner Sunset Lifecycle (isClusterDefenseSunsetForTownHall) holds universally from registry metadata', () => {
    const defs = getDefensesData();
    let checkedSunsetCount = 0;

    for (const [key, def] of Object.entries(defs)) {
        if (typeof def?.maxTH === 'number') {
            checkedSunsetCount++;
            const sunsetAt = key === 'eagle_artillery' ? def.maxTH + 1 : def.maxTH;
            assert.equal(isClusterDefenseSunsetForTownHall(key, sunsetAt - 1), false, `${key} TH${sunsetAt - 1}`);
            assert.equal(isClusterDefenseSunsetForTownHall(key, sunsetAt), true, `${key} TH${sunsetAt}`);
            assert.equal(isClusterDefenseSunsetForTownHall(def, sunsetAt), true, `${key} TH${sunsetAt}`);
        } else if (def?.subCategory === 'defense') {
            assert.equal(isClusterDefenseSunsetForTownHall(key, MAX_TOWN_HALL), false, `${key} TH${MAX_TOWN_HALL}`);
        }
    }

    assert.ok(checkedSunsetCount > 0);
});
