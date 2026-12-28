import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    heroJourneyNodes,
    heroMaxLevelsPerTH,
    oreChestRewardsAccelerated,
    oreChestRewardsNormal
} from '../../js/data/heroJourneyData.js';
import { heroData } from '../../js/data/heroData.js';
import {
    getHeroMaxLevelForTH,
    getMaxCumulativeHeroLevel,
    getMaxCumulativeLevelForTH,
    getMaxCumulativeLevelsByTH,
    getMaxTownHallLevel,
    getCumulativeHeroLevel,
    getRawCumulativeHeroLevel,
    getTownHallLevel,
    getNodeTownHallLevel,
    getTownHallStartLevel,
    getEquipmentUnlockLevelForTH,
    hasSyncedHeroInfo,
    isDefaultOrGuestPlayer,
    isTrueMaxCumulativeLevel
} from '../../js/domain/income/heroJourneyLevels.js';
import {
    getEffectiveQuestNodeTH,
    getQuestChestReward,
    calculateHeroJourneyUpcomingOres
} from '../../js/domain/income/heroJourneyIncome.js';
import { getResolvedEquipmentReward, getDefaultEquipmentUnlockLevel } from '../../js/domain/income/heroJourneyResolution.js';

/**
 * Builds a maxed ownedHeroes map for a given Town Hall directly from heroMaxLevelsPerTH.
 * @param {number} th
 */
function buildMaxedOwnedHeroesForTH(th) {
    const ownedHeroes = {};
    for (const [heroKey, caps] of Object.entries(heroMaxLevelsPerTH)) {
        const displayName = heroData[heroKey]?.name || heroKey;
        const level = caps[th] || 0;
        if (level > 0) {
            ownedHeroes[displayName] = { level };
        }
    }
    return ownedHeroes;
}

test('getMaxCumulativeLevelsByTH returns memoized monotonically increasing caps per Town Hall', () => {
    const caps = getMaxCumulativeLevelsByTH();
    const maxTH = getMaxTownHallLevel();
    let prev = 0;
    for (let th = 7; th <= maxTH; th++) {
        assert.ok(caps[th] >= prev && caps[th] > 0, `TH${th}`);
        prev = caps[th];
    }

    const capsSecondCall = getMaxCumulativeLevelsByTH();
    assert.equal(caps, capsSecondCall);
});

test('getCumulativeHeroLevel computes sum of active hero levels correctly', () => {
    const mockState = {
        heroes: {
            'Barbarian King': { level: 50 },
            'Archer Queen': { level: 50 },
            'Grand Warden': { level: 30 },
            'Royal Champion': { level: 20 }
        }
    };
    assert.equal(getCumulativeHeroLevel(mockState), 150);
});

test('getTownHallLevel extracts TH correctly with dynamic max TH fallback', () => {
    assert.equal(getTownHallLevel({ playerProfile: { townHallLevel: 15 } }), 15);
    assert.equal(getTownHallLevel({}), getMaxTownHallLevel());
});

test('getQuestChestReward matches registry and is monotonic across all Town Halls', () => {
    const maxTH = getMaxTownHallLevel();
    let prevNormalShiny = 0;
    let prevAccelShiny = 0;

    for (let th = 8; th <= maxTH; th++) {
        const normal = getQuestChestReward(th, 'normal');
        const expectedNormal = oreChestRewardsNormal[th];
        assert.equal(normal.shiny, expectedNormal.shiny.avg);
        assert.equal(normal.glowy, expectedNormal.glowy.avg);
        assert.equal(normal.starry, expectedNormal.starry.avg);
        assert.equal(normal.minShiny, expectedNormal.shiny.min);
        assert.equal(normal.maxShiny, expectedNormal.shiny.max);
        assert.ok(normal.shiny >= prevNormalShiny, `TH${th}`);
        prevNormalShiny = normal.shiny;

        const accel = getQuestChestReward(th, 'accelerated');
        const expectedAccel = oreChestRewardsAccelerated[th];
        assert.equal(accel.shiny, expectedAccel.shiny.avg);
        assert.equal(accel.glowy, expectedAccel.glowy.avg);
        assert.equal(accel.starry, expectedAccel.starry.avg);
        assert.ok(accel.shiny >= normal.shiny, `TH${th}`);
        assert.ok(accel.shiny >= prevAccelShiny, `TH${th}`);
        prevAccelShiny = accel.shiny;
    }
});

test('calculateHeroJourneyUpcomingOres returns 0 for synced true-max player and scales with acceleratedRewards below max', () => {
    const maxTH = getMaxTownHallLevel();
    const trackMax = getMaxCumulativeHeroLevel();
    const maxedOwnedHeroes = buildMaxedOwnedHeroesForTH(maxTH);
    const maxedState = {
        playerProfile: {
            tag: '8PJYGUJC',
            townHallLevel: maxTH,
            ownedHeroes: maxedOwnedHeroes
        }
    };

    assert.equal(hasSyncedHeroInfo(maxedState), true);
    assert.equal(getCumulativeHeroLevel(maxedState), trackMax);
    assert.equal(isTrueMaxCumulativeLevel(trackMax), true);
    assert.deepEqual(calculateHeroJourneyUpcomingOres(maxedState), { shiny: 0, glowy: 0, starry: 0 });

    // Below max (10 levels below trackMax): upcoming ores must be non-negative, and accelerated >= normal
    const partialHeroes = Object.entries(maxedOwnedHeroes).map(([name, info], idx) => ({
        name,
        level: idx === 0 ? Math.max(1, info.level - 50) : info.level,
        village: 'home'
    }));
    const normalUpcoming = calculateHeroJourneyUpcomingOres({
        playerProfile: { tag: '8PJYGUJC', townHallLevel: maxTH, heroes: partialHeroes },
        heroJourney: { acceleratedRewards: false }
    });
    const accelUpcoming = calculateHeroJourneyUpcomingOres({
        playerProfile: { tag: '8PJYGUJC', townHallLevel: maxTH, heroes: partialHeroes },
        heroJourney: { acceleratedRewards: true }
    });
    assert.ok(normalUpcoming.shiny + normalUpcoming.glowy + normalUpcoming.starry > 0);
    assert.ok(accelUpcoming.shiny >= normalUpcoming.shiny);
    assert.ok(accelUpcoming.glowy >= normalUpcoming.glowy);
    assert.ok(accelUpcoming.starry >= normalUpcoming.starry);
});

test('hasSyncedHeroInfo and isDefaultOrGuestPlayer distinguish synced profiles from default/guest state', () => {
    assert.equal(isDefaultOrGuestPlayer({}), true);
    assert.equal(isDefaultOrGuestPlayer({ playerProfile: { tag: 'DEFAULT0' } }), true);
    assert.equal(isDefaultOrGuestPlayer({ playerProfile: { tag: 'default_guest' } }), true);
    assert.equal(isDefaultOrGuestPlayer({ playerProfile: { tag: '8PJYGUJC' } }), false);

    assert.equal(hasSyncedHeroInfo({}), false);
    assert.equal(hasSyncedHeroInfo({ playerProfile: { tag: 'DEFAULT0' } }), false);
    assert.equal(hasSyncedHeroInfo({ playerProfile: { tag: '8PJYGUJC' } }), true);
    assert.equal(hasSyncedHeroInfo({
        savedPlayerTags: ['8PJYGUJC'],
        allPlayersData: { '8PJYGUJC': { playerProfile: { tag: '8PJYGUJC' } } }
    }), true);
});

test('getNodeTownHallLevel, getTownHallStartLevel, getEquipmentUnlockLevelForTH, and getEffectiveQuestNodeTH resolve tier boundaries', () => {
    const caps = getMaxCumulativeLevelsByTH();
    const maxTH = getMaxTownHallLevel();

    assert.equal(getNodeTownHallLevel(1), 7);
    assert.equal(getNodeTownHallLevel(caps[10]), 10);
    assert.equal(getNodeTownHallLevel(caps[10] + 1), 11);
    assert.equal(getNodeTownHallLevel(9999), maxTH);

    assert.equal(getTownHallStartLevel(7), 1);
    assert.equal(getTownHallStartLevel(10), caps[9] + 1);
    assert.equal(getTownHallStartLevel(maxTH), caps[maxTH - 1] + 1);

    // Equipment unlock level is monotonically non-decreasing across TH8..maxTH
    let prevUnlock = 0;
    for (let th = 8; th <= maxTH; th++) {
        const unlockLvl = getEquipmentUnlockLevelForTH(th);
        assert.ok(unlockLvl >= prevUnlock && unlockLvl >= 1, `TH${th}`);
        prevUnlock = unlockLvl;
    }

    const lowHeroHighThState = {
        playerProfile: {
            tag: '8PJYGUJC',
            townHallLevel: 17,
            ownedHeroes: { 'Barbarian King': { level: 5 } }
        }
    };
    // Claimed node (level 5 <= cumulative 5) retains its original nodeTH (7)
    assert.equal(getEffectiveQuestNodeTH({ level: 5 }, lowHeroHighThState), 7);
    // Unclaimed node (level 20 > cumulative 5) scales up to playerTH (17)
    assert.equal(getEffectiveQuestNodeTH({ level: 20 }, lowHeroHighThState), 17);

    // Guest and unsynced profiles never TH-scale quest nodes beyond each node's own TH
    const questNodes = heroJourneyNodes.filter(n => n.type === 'quest');
    const guestStates = [
        null,
        {},
        { playerProfile: { tag: 'DEFAULT0', townHallLevel: maxTH } },
        { savedPlayerTags: ['DEFAULT0'], playerProfile: { townHallLevel: maxTH } }
    ];
    for (const guestState of guestStates) {
        for (const node of questNodes) {
            assert.equal(getEffectiveQuestNodeTH(node, guestState), getNodeTownHallLevel(node.level), `L${node.level}`);
        }
    }
});

test('getResolvedEquipmentReward resolves all equipment nodes cleanly and triggers Starry Ore fallback when pool is fully owned', () => {
    const equipNodes = heroJourneyNodes.filter(n => n.type === 'equipment');
    assert.ok(equipNodes.length > 0);

    for (const node of equipNodes) {
        const resolved = getResolvedEquipmentReward(node, {});
        assert.ok(resolved.resolvedKey, `L${node.level}`);
        assert.ok(resolved.equipmentLevel >= 1, `L${node.level}`);
        assert.equal(resolved.isFallbackStarry, false, `L${node.level}`);
    }

    // Verify synced player owning every equipment item triggers Starry fallback on an equipment node
    const allOwnedEquipment = {};
    for (const hero of Object.values(heroData)) {
        for (const eq of hero.equipment || []) {
            allOwnedEquipment[eq.name] = 18;
        }
    }
    const sampleNode = equipNodes[0];
    const resolvedOwned = getResolvedEquipmentReward(sampleNode, {
        playerProfile: { tag: '#PLAYER1', ownedEquipment: allOwnedEquipment }
    });
    assert.equal(resolvedOwned.isFallbackStarry, true);
    assert.ok(resolvedOwned.fallbackStarry > 0);

    // Planner checkbox decoupling: checking planner does NOT trigger fallback for guest
    const resolvedPlannerOnly = getResolvedEquipmentReward(sampleNode, {
        heroes: {
            'Barbarian King': {
                equipment: { 'Giant Gauntlet': { level: 18, checked: true } }
            }
        }
    });
    assert.equal(resolvedPlannerOnly.isFallbackStarry, false);

    // getDefaultEquipmentUnlockLevel returns a positive integer for resolved equipment
    const firstHeroKey = Object.keys(heroData)[0];
    const firstEquipKey = heroData[firstHeroKey].equipment[0].key;
    assert.ok(getDefaultEquipmentUnlockLevel(firstHeroKey, firstEquipKey) >= 1);
});

test('getCumulativeHeroLevel and getRawCumulativeHeroLevel respect TH caps without premature clamping', () => {
    const maxTH = getMaxTownHallLevel();
    const trackMax = getMaxCumulativeHeroLevel();
    assert.equal(getMaxCumulativeLevelForTH(maxTH), trackMax);
    assert.equal(getMaxCumulativeLevelForTH(17), getMaxCumulativeLevelsByTH()[17]);
    assert.equal(getMaxCumulativeLevelForTH(6), 0);

    const bkMax = heroMaxLevelsPerTH.barbarianKing[maxTH];
    const aqMax = heroMaxLevelsPerTH.archerQueen[maxTH];
    const twoHeroState = {
        playerProfile: {
            townHallLevel: maxTH,
            heroes: [
                { name: 'Barbarian King', level: bkMax, village: 'home' },
                { name: 'Archer Queen', level: aqMax, village: 'home' }
            ]
        }
    };
    assert.equal(getRawCumulativeHeroLevel(twoHeroState), bkMax + aqMax);
    assert.equal(getCumulativeHeroLevel(twoHeroState), bkMax + aqMax);
});

test('getHeroMaxLevelForTH matches heroMaxLevelsPerTH across hero keys and display names', () => {
    const maxTH = getMaxTownHallLevel();
    for (const [heroKey, caps] of Object.entries(heroMaxLevelsPerTH)) {
        const displayName = heroData[heroKey]?.name || heroKey;
        assert.equal(getHeroMaxLevelForTH(heroKey, maxTH), caps[maxTH]);
        assert.equal(getHeroMaxLevelForTH(displayName, maxTH), caps[maxTH]);
        assert.equal(getHeroMaxLevelForTH(heroKey, 1), 0);
    }
});
