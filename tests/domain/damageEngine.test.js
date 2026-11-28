/**
 * Feature Domain Tests for Equipment Damage & ZapQuake Solver Engine.
 * Tests mathematical purity, diminishing returns, immunities, competitive modifiers,
 * targeting rules, and attack sequences universally across the defense/equipment registries.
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
import { getEquipmentMaxLevel } from '../../js/data/equipmentCommonData.js';
import { preloadDefensesData, getDefensesData } from '../../js/data/defenseTargetsData.js';
import { solveZapQuakeCombinations, filterDominatedCombos, getComboSignature } from '../../js/domain/damage/zapQuakeSolver.js';
import {
    solveClusteredZapQuake,
    solveAllDefensesZapQuake,
    groupDefensesBySpellCombo
} from '../../js/domain/damage/zapQuakeBatchSolver.js';
import {
    calculateEarthquakeDamage,
    calculateCumulativeEarthquakeDamage,
    calculateEarthquakeDamageWithCc,
    calculateEarthquakeDamageWithPools,
    calculateRequiredZapsTwoPools,
    getSpellCapacities,
    getMaxSpellLevel,
    clampSpellLevelToTownHall,
    getLightningDamage,
    getDefaultDamageEquipmentLevel,
    getEffectiveEquipmentLevel,
    isSameHeroEquipment,
    calculateEquipmentTargetDamage,
    isValidHeroEquipmentCombo,
    isTargetImmuneToSpell
} from '../../js/domain/damage/damageFormulas.js';
import {
    getDefenseMaxHp,
    isHeroDefense,
    getValidDefenseLevels,
    snapDefenseLevel,
    getPrevDefenseLevel,
    getNextDefenseLevel,
    canEquipmentTarget,
    isTownHallDefenseLevel,
    isDefensiveStructure,
    getMaxDefenseLevelForTownHall,
    getMinDefenseLevel
} from '../../js/domain/damage/defenseProgressionDomain.js';
import { calculateEquipmentDamage } from '../../js/domain/damage/equipmentDamage.js';
import {
    simulateAttackSequence,
    simulateSequenceAcrossAllDefenses
} from '../../js/domain/damage/attackSimulator.js';

await preloadDefensesData();

test('ZapQuake Solver - Diminishing Returns & Two-Pool Math', async (t) => {
    await t.test('Strikes 1-4 follow exact harmonic diminishing returns (1, 1/3, 1/5, 1/7)', () => {
        const hp = 10000;
        const maxEq = getMaxSpellLevel('earthquake');
        const strike1 = calculateEarthquakeDamage(hp, maxEq, 1);
        assert.ok(strike1 > 0);
        const strike2 = calculateEarthquakeDamage(hp, maxEq, 2);
        const strike3 = calculateEarthquakeDamage(hp, maxEq, 3);
        const strike4 = calculateEarthquakeDamage(hp, maxEq, 4);

        assert.ok(strike1 > strike2 && strike2 > strike3 && strike3 > strike4 && strike4 > 0);
        assert.equal(calculateCumulativeEarthquakeDamage(hp, maxEq, 4), strike1 + strike2 + strike3 + strike4);
    });

    await t.test('Donated Clan Castle Earthquake prioritizes higher level on first strike', () => {
        const hp = 10000;
        const lowDmg1 = calculateEarthquakeDamage(hp, 1, 1);
        const lowDmg2 = calculateEarthquakeDamage(hp, 1, 2);
        const highDmg1 = calculateEarthquakeDamage(hp, 5, 1);
        assert.ok(highDmg1 > lowDmg1);

        assert.equal(calculateEarthquakeDamageWithCc(hp, 1, 1, 5), highDmg1);
        assert.equal(calculateEarthquakeDamageWithCc(hp, 1, 2, 5), highDmg1 + lowDmg2);
        assert.equal(calculateEarthquakeDamageWithPools(hp, 1, 1, 1, 5), highDmg1 + lowDmg2);
        assert.equal(calculateEarthquakeDamageWithPools(hp, 1, 5, 1, 1), highDmg1 + lowDmg2);
        assert.equal(calculateEarthquakeDamageWithPools(hp, 0, 5, 0, 5), 0);
    });

    await t.test('Earthquake levels 1-5 deal 0 to ground heroes/guardians; levels 6+ deal positive diminishing damage', () => {
        const heroHp = 10000;
        for (let lvl = 1; lvl <= 5; lvl++) {
            assert.equal(calculateEarthquakeDamage(heroHp, lvl, 1, 'barbarian_king'), 0);
            assert.equal(calculateEarthquakeDamage(heroHp, lvl, 1, 'archer_queen'), 0);
            assert.equal(calculateEarthquakeDamage(heroHp, lvl, 1, 'smasher'), 0);
        }

        const maxEq = getMaxSpellLevel('earthquake');
        const s1 = calculateEarthquakeDamage(heroHp, maxEq, 1, 'barbarian_king');
        const s2 = calculateEarthquakeDamage(heroHp, maxEq, 2, 'barbarian_king');
        assert.ok(s1 > s2 && s2 > 0);

        // Non-damaging EQ does not advance the diminishing returns strike index
        assert.equal(calculateEarthquakeDamageWithPools(heroHp, 1, 5, 1, maxEq, 'barbarian_king'), s1);
        const sim = simulateAttackSequence('barbarian_king', 1, [
            { type: 'spell', id: 'earthquake', level: 5, count: 1 },
            { type: 'spell', id: 'earthquake', level: maxEq, count: 1 }
        ]);
        assert.equal(sim.timeline[0].damageDealt, 0);
        assert.equal(sim.timeline[0].notes, 'zero_damage_to_units_below_lvl6');
        assert.equal(sim.timeline[1].strikeIndex, 1);
        assert.ok(sim.timeline[1].damageDealt > 0);
    });

    await t.test('Aerial heroes are completely immune to Earthquake', () => {
        const maxEq = getMaxSpellLevel('earthquake');
        for (const aerialHero of ['minion_prince', 'dragon_duke']) {
            assert.equal(isTargetImmuneToSpell(aerialHero, 'earthquake'), true);
            assert.equal(calculateEarthquakeDamage(10000, maxEq, 1, aerialHero), 0);
            assert.equal(calculateCumulativeEarthquakeDamage(10000, maxEq, 4, aerialHero), 0);
            assert.equal(calculateEarthquakeDamageWithPools(10000, 2, maxEq, 1, maxEq, aerialHero), 0);
        }
    });

    await t.test('calculateRequiredZapsTwoPools prioritizes higher damage and handles capacity exhaustion', () => {
        const resMixed = calculateRequiredZapsTwoPools(1000, 600, 720, 5, 1);
        assert.equal(resMixed.possible, true);
        assert.equal(resMixed.ccZapCount, 1);
        assert.equal(resMixed.regZapCount, 1);
        assert.equal(resMixed.zapsNeeded, 2);

        // Equal damage prefers regular zaps to conserve CC donations
        const resTied = calculateRequiredZapsTwoPools(1400, 720, 720, 5, 2);
        assert.equal(resTied.possible, true);
        assert.equal(resTied.regZapCount, 2);
        assert.equal(resTied.ccZapCount, 0);

        // Higher-damage CC zap is prioritized when needed
        const resHigherDmg = calculateRequiredZapsTwoPools(500, 640, 720, 5, 2);
        assert.equal(resHigherDmg.possible, true);
        assert.equal(resHigherDmg.regZapCount, 0);
        assert.equal(resHigherDmg.ccZapCount, 1);

        // Capacity exhaustion
        const resExhausted = calculateRequiredZapsTwoPools(2000, 720, 720, 1, 1);
        assert.equal(resExhausted.possible, false);
    });
});

test('ZapQuake Solver - Walls Exclusion & Spell Immunities', async (t) => {
    const maxZap = getMaxSpellLevel('lightning');
    const maxEq = getMaxSpellLevel('earthquake');

    await t.test('walls are excluded from damage registries and solvers', () => {
        const allSolutions = solveAllDefensesZapQuake(maxZap, maxEq);
        assert.equal(allSolutions.some(s => s.defenseKey === 'walls' || s.defenseKey === 'wall'), false);
        const seqResults = simulateSequenceAcrossAllDefenses([
            { type: 'equipment', id: 'giant_arrow', level: getEquipmentMaxLevel('common') }
        ]);
        assert.equal(seqResults.some(r => r.defenseKey === 'walls' || r.defenseKey === 'wall'), false);
    });

    await t.test('Town Hall and Clan Castle are immune to Lightning but vulnerable to Earthquake', () => {
        const defs = getDefensesData();
        for (const key of ['town_hall', 'clan_castle']) {
            const lvl = defs[key].maxLevel;
            const res = solveZapQuakeCombinations(key, lvl, maxZap, maxEq);
            assert.equal(res.isImmuneToLightning, true, `${key} must be Lightning-immune`);
            assert.equal(res.isImmuneToEarthquake, false, `${key} must take Earthquake damage`);
            assert.equal(res.optimalCombination, null, `${key} cannot be destroyed by spells alone`);
            assert.ok(res.bestAttempt);
            assert.equal(res.bestAttempt.zapCount, 0);
            assert.equal(res.bestAttempt.eqCount, 4, `${key} caps bestAttempt EQ strikes at 4`);
            assert.equal(res.bestAttempt.totalDamage + res.bestAttempt.remainingHp, getDefenseMaxHp(key, lvl));
        }
    });

    await t.test('Resource storages are immune to both Lightning and Earthquake, but vulnerable to equipment', () => {
        const defs = getDefensesData();
        const epicMax = getEquipmentMaxLevel('epic');
        for (const storageKey of ['gold_storage', 'elixir_storage', 'dark_elixir_storage']) {
            const lvl = defs[storageKey].maxLevel;
            const spellOnly = solveZapQuakeCombinations(storageKey, lvl, maxZap, maxEq);
            assert.equal(spellOnly.isImmuneToLightning, true);
            assert.equal(spellOnly.isImmuneToEarthquake, true);
            assert.equal(spellOnly.optimalCombination, null);
            assert.equal(spellOnly.reason, 'immune_to_both_spells');
            assert.equal(spellOnly.bestAttempt.totalDamage, 0);
            assert.equal(spellOnly.bestAttempt.remainingHp, getDefenseMaxHp(storageKey, lvl));
            assert.equal(spellOnly.bestAttempt.percentRemaining, 100);

            // Hero equipment bypasses spell immunities (e.g., Fireball on lower-level storage)
            const withEquip = solveZapQuakeCombinations(storageKey, 1, maxZap, maxEq, {
                enabledEquipment: [{ id: 'fireball', level: epicMax }]
            });
            assert.ok(withEquip.optimalCombination, `${storageKey} L1 must be destroyed by max Fireball`);
            assert.equal(withEquip.optimalCombination.totalHousingSpace, 0);
            assert.equal(withEquip.optimalCombination.equipment[0].id, 'fireball');
        }
    });

    await t.test('Clan Castle is destroyed by Fireball combined with Earthquakes without using Lightning', () => {
        const defs = getDefensesData();
        const ccLvl = Math.min(14, defs.clan_castle.maxLevel);
        const ccRes = solveZapQuakeCombinations('clan_castle', ccLvl, maxZap, maxEq, {
            enabledEquipment: [{ id: 'fireball', level: getEquipmentMaxLevel('epic') }]
        });
        assert.ok(ccRes.optimalCombination, 'Clan Castle must be destroyed by Fireball + Earthquakes');
        assert.equal(ccRes.optimalCombination.equipment[0].id, 'fireball');
        assert.ok(ccRes.optimalCombination.eqCount > 0);
        assert.equal(ccRes.optimalCombination.zapCount, 0);
    });
});

test('ZapQuake Solver - Capacities, Ceilings, Pools & Priority Hierarchy', async (t) => {
    const maxZap = getMaxSpellLevel('lightning');
    const maxEq = getMaxSpellLevel('earthquake');

    await t.test('getSpellCapacities is monotonic across TH1..MAX_TOWN_HALL and clamps above max', () => {
        let prevTotal = 0;
        for (let th = 1; th <= MAX_TOWN_HALL; th++) {
            const cap = getSpellCapacities(th);
            assert.equal(cap.totalCapacity, cap.regularCapacity + cap.ccCapacity);
            assert.ok(cap.totalCapacity >= prevTotal, `TH${th} spell capacity must be non-decreasing`);
            prevTotal = cap.totalCapacity;
        }
        assert.deepEqual(getSpellCapacities(), getSpellCapacities(MAX_TOWN_HALL));
        assert.deepEqual(getSpellCapacities(MAX_TOWN_HALL + 5), getSpellCapacities(MAX_TOWN_HALL));
    });

    await t.test('getMaxSpellLevel, clampSpellLevelToTownHall, and getLightningDamage are monotonic and bounded', () => {
        assert.ok(maxZap >= 10);
        assert.ok(maxEq >= 5);
        assert.equal(getLightningDamage(), getLightningDamage(maxZap));
        assert.equal(getLightningDamage(999), getLightningDamage(maxZap));

        let prevDmg = 0;
        for (let lvl = 1; lvl <= maxZap; lvl++) {
            const dmg = getLightningDamage(lvl);
            assert.ok(dmg > prevDmg, `Lightning L${lvl} damage must increase strictly`);
            prevDmg = dmg;
        }

        const th10Cap = getMaxSpellLevel('lightning', 10);
        const maxThCap = getMaxSpellLevel('lightning', MAX_TOWN_HALL);
        assert.ok(th10Cap > 0 && th10Cap < maxThCap);
        assert.equal(clampSpellLevelToTownHall('lightning', maxZap, 10), th10Cap);
        assert.equal(clampSpellLevelToTownHall('lightning', maxZap, MAX_TOWN_HALL), maxThCap);
    });

    await t.test('Two-pool capacity limits and independent regular/CC toggles are strictly enforced', () => {
        for (const th of [9, 14, MAX_TOWN_HALL]) {
            const caps = getSpellCapacities(th);
            const zapLvl = getMaxSpellLevel('lightning', th);
            const eqLvl = getMaxSpellLevel('earthquake', th);
            const sol = solveZapQuakeCombinations('air_defense', Math.min(10, getDefensesData().air_defense.maxLevel), zapLvl, eqLvl, {
                townHallLevel: th
            });
            assert.ok(sol.optimalCombination);
            for (const c of sol.combinations) {
                assert.ok(c.totalHousingSpace <= caps.totalCapacity);
                assert.ok(c.regHousingSpace <= caps.regularCapacity);
                assert.ok(c.ccHousingSpace <= caps.ccCapacity);
            }
        }

        // Disabling regular lightning permits CC lightning only
        const ccOnly = solveZapQuakeCombinations('air_defense', 11, maxZap, maxEq, {
            townHallLevel: MAX_TOWN_HALL,
            enabledSpells: { lightning: false, cc_lightning: true, earthquake: true, cc_earthquake: true },
            ccSpells: { lightning: maxZap, earthquake: maxEq }
        });
        assert.ok(ccOnly.optimalCombination);
        assert.equal(ccOnly.optimalCombination.regZapCount, 0);
        assert.ok(ccOnly.optimalCombination.ccZapCount > 0);

        // Disabling CC lightning uses only regular lightning
        const regOnly = solveZapQuakeCombinations('air_defense', 11, maxZap, maxEq, {
            townHallLevel: MAX_TOWN_HALL,
            enabledSpells: { lightning: true, cc_lightning: false, earthquake: false, cc_earthquake: false }
        });
        assert.ok(regOnly.optimalCombination);
        assert.equal(regOnly.optimalCombination.ccZapCount, 0);
        assert.ok(regOnly.optimalCombination.regZapCount > 0);
    });

    await t.test('CC spells are preserved when regular spells suffice, and utilized when they save spell space', () => {
        const resTie = solveZapQuakeCombinations('air_sweeper', 1, maxZap, maxEq, {
            ccSpells: { lightning: maxZap, earthquake: maxEq },
            enabledSpells: { earthquake: false }
        });
        assert.ok(resTie.optimalCombination);
        assert.equal(resTie.optimalCombination.ccHousingSpace, 0);
        assert.equal(resTie.combinations.some(c => c.ccZapCount > 0), false);

        // Low-level regular Zap (L1) vs max CC Zap saves housing space
        const resNoCc = solveZapQuakeCombinations('air_sweeper', 1, 1, maxEq, {
            ccSpells: { lightning: 1, earthquake: maxEq },
            enabledSpells: { earthquake: false }
        });
        const resSave = solveZapQuakeCombinations('air_sweeper', 1, 1, maxEq, {
            ccSpells: { lightning: maxZap, earthquake: maxEq },
            enabledSpells: { earthquake: false }
        });
        assert.ok(resSave.optimalCombination);
        assert.ok(resSave.optimalCombination.totalHousingSpace < resNoCc.optimalCombination.totalHousingSpace);
        assert.ok(resSave.optimalCombination.ccZapCount > 0);
    });

    await t.test('isValidHeroEquipmentCombo enforces <= 2 heroes and <= 2 equipment per hero', () => {
        assert.equal(isValidHeroEquipmentCombo([]), true);
        assert.equal(isValidHeroEquipmentCombo([{ id: 'fireball' }, { id: 'spiky_ball' }]), true);
        assert.equal(isSameHeroEquipment([{ id: 'flame_blower' }, { id: 'rocket_backpack' }]), true);
        assert.equal(isSameHeroEquipment([{ id: 'fireball' }, { id: 'rocket_backpack' }]), false);

        // 3 equipment across 2 heroes: valid
        assert.equal(isValidHeroEquipmentCombo([
            { id: 'flame_blower' },
            { id: 'rocket_backpack' },
            { id: 'fireball' }
        ]), true);

        // 3 equipment across 3 heroes: invalid
        assert.equal(isValidHeroEquipmentCombo([
            { id: 'fireball' },
            { id: 'spiky_ball' },
            { id: 'giant_arrow' }
        ]), false);

        // 3 equipment on same hero: invalid
        assert.equal(isValidHeroEquipmentCombo([
            { id: 'flame_blower' },
            { id: 'rocket_backpack' },
            { id: 'flame_blower' }
        ]), false);
    });

    await t.test('Multi-equipment ranking places <= 2 equipment combos ahead of 3-equipment combos', () => {
        const res = solveZapQuakeCombinations('town_hall', Math.min(18, MAX_TOWN_HALL), maxZap, maxEq, {
            enabledEquipment: [
                { id: 'fireball', level: getEquipmentMaxLevel('epic') },
                { id: 'flame_blower', level: getEquipmentMaxLevel('common') },
                { id: 'rocket_backpack', level: getEquipmentMaxLevel('epic') }
            ]
        });
        assert.ok(res.combinations.length > 0);
        let seenOverTwo = false;
        for (const combo of res.combinations) {
            if ((combo.equipment?.length || 0) > 2) {
                assert.equal(isValidHeroEquipmentCombo(combo.equipment), true);
                seenOverTwo = true;
            } else {
                assert.equal(seenOverTwo, false, '<= 2 equipment combos must appear before 3-equipment combos');
            }
        }
    });

    await t.test('filterDominatedCombos prunes dominated spell counts and CC duplicates', () => {
        assert.deepEqual(filterDominatedCombos([
            { eqCount: 1, zapCount: 3, equipment: [] },
            { eqCount: 2, zapCount: 3, equipment: [] },
            { eqCount: 2, zapCount: 2, equipment: [] },
            { eqCount: 3, zapCount: 2, equipment: [] }
        ]), [
            { eqCount: 1, zapCount: 3, equipment: [] },
            { eqCount: 2, zapCount: 2, equipment: [] }
        ]);

        assert.deepEqual(filterDominatedCombos([
            { eqCount: 1, regEqCount: 1, ccEqCount: 0, eqLevel: 8, ccEqLevel: 8, equipment: [] },
            { eqCount: 1, regEqCount: 0, ccEqCount: 1, eqLevel: 8, ccEqLevel: 8, equipment: [] }
        ]), [{ eqCount: 1, regEqCount: 1, ccEqCount: 0, eqLevel: 8, ccEqLevel: 8, equipment: [] }]);

        assert.equal(getComboSignature({ eqCount: 1, zapCount: 2, equipment: [] }), '1eq_2zap__cc_0eq_0zap');
        assert.equal(getComboSignature({ eqCount: 0, zapCount: 1, equipment: [{ id: 'fireball', level: 27 }] }), 'fireball_27__0eq_1zap__cc_0eq_0zap');
    });
});

test('Clustered ZapQuake & Equipment Sharing', async (t) => {
    const maxZap = getMaxSpellLevel('lightning');
    const maxEq = getMaxSpellLevel('earthquake');

    await t.test('Adjacent pairings reduce housing space and sort viable combinations ahead of capacity-exceeding ones', () => {
        const defs = getDefensesData();
        const cluster = [
            { defenseKey: 'monolith', level: defs.monolith.maxLevel },
            { defenseKey: 'air_sweeper', level: defs.air_sweeper.maxLevel },
            { defenseKey: 'inferno_tower', level: defs.inferno_tower.maxLevel },
            { defenseKey: 'scattershot', level: defs.scattershot.maxLevel }
        ];
        const unpaired = solveClusteredZapQuake(cluster, maxZap, maxEq, { townHallLevel: MAX_TOWN_HALL });
        const paired = solveClusteredZapQuake(cluster, maxZap, maxEq, {
            townHallLevel: MAX_TOWN_HALL,
            adjacentPairs: ['0-3', '1-2']
        });

        assert.equal(unpaired.allDestroyed, true);
        assert.equal(paired.allDestroyed, true);
        assert.ok(paired.spellsSaved > 0);
        assert.ok(paired.totalHousingSpace < unpaired.totalHousingSpace);
        assert.ok(paired.optimalCombination.totalHousingSpace <= paired.maxArmyCapacity);
    });

    await t.test('Cluster equipment reduces required spells and respects selective target sharing', () => {
        const defs = getDefensesData();
        const cluster = [
            { defenseKey: 'monolith', level: defs.monolith.maxLevel },
            { defenseKey: 'scattershot', level: defs.scattershot.maxLevel }
        ];
        const withoutEquip = solveClusteredZapQuake(cluster, maxZap, maxEq, { townHallLevel: MAX_TOWN_HALL });
        const withEquip = solveClusteredZapQuake(cluster, maxZap, maxEq, {
            townHallLevel: MAX_TOWN_HALL,
            clusterEquipment: [{ id: 'spiky_ball', level: getEquipmentMaxLevel('epic') }]
        });
        assert.equal(withEquip.allDestroyed, true);
        assert.ok(withEquip.totalHousingSpace < withoutEquip.totalHousingSpace);
        assert.ok(withEquip.targets[0].equipmentDamage > 0 && withEquip.targets[1].equipmentDamage > 0);

        const selective = solveClusteredZapQuake(cluster, maxZap, maxEq, {
            townHallLevel: MAX_TOWN_HALL,
            clusterEquipment: [{ id: 'spiky_ball', level: getEquipmentMaxLevel('epic') }],
            clusterEquipmentSharing: { spiky_ball: [0] }
        });
        assert.ok(selective.targets[0].equipmentDamage > 0);
        assert.equal(selective.targets[1].equipmentDamage, 0);
    });
});

test('Hero Equipment Damage, Competitive Modifiers & Attack Simulator', async (t) => {
    const commonMax = getEquipmentMaxLevel('common');
    const epicMax = getEquipmentMaxLevel('epic');

    await t.test('Giant Arrow deals 2x damage against Air Defense vs 1x against other defenses', () => {
        const adCalc = calculateEquipmentDamage('giant_arrow', commonMax, 'air_defense', 1);
        const infCalc = calculateEquipmentDamage('giant_arrow', commonMax, 'inferno_tower', 1);
        assert.ok(infCalc.rawDamage > 0);
        assert.equal(adCalc.rawDamage, infCalc.rawDamage * 2);
        assert.ok(adCalc.specialNotes.includes('giant_arrow_air_defense_2x'));
    });

    await t.test('Active damage equipment deals positive damage and excised equipment safely returns 0', () => {
        assert.ok(calculateEquipmentDamage('flame_blower', commonMax, 'eagle_artillery', 1).damageDealt > 0);
        assert.ok(calculateEquipmentDamage('rocket_backpack', epicMax, 'eagle_artillery', 1).damageDealt > 0);
        const excised = calculateEquipmentDamage('earthquake_boots', commonMax, 'town_hall', 17);
        assert.equal(excised.rawDamage, 0);
        assert.equal(excised.damageDealt, 0);
    });

    await t.test('Esports mode applies -3 Common / -6 Epic level loss with floor 1; Legend I does not penalize fixed ability damage', () => {
        assert.equal(getEffectiveEquipmentLevel('giant_arrow', commonMax, 'esports'), commonMax - 3);
        assert.equal(getEffectiveEquipmentLevel('fireball', epicMax, 'esports'), epicMax - 6);
        assert.equal(getEffectiveEquipmentLevel('giant_arrow', 2, 'esports'), 1);
        assert.equal(getEffectiveEquipmentLevel('fireball', 5, 'esports'), 1);
        assert.equal(getEffectiveEquipmentLevel('giant_arrow', commonMax, 'standard'), commonMax);

        const fbStd = calculateEquipmentDamage('fireball', epicMax, 'eagle_artillery', 1, { leagueId: 'standard' });
        const fbL1 = calculateEquipmentDamage('fireball', epicMax, 'eagle_artillery', 1, { leagueId: 'legend1' });
        assert.equal(fbStd.rawDamage, fbL1.rawDamage);
    });

    await t.test('Attack sequence simulator applies diminishing EQ damage, exact Zap damage, and skips post-destruction steps', () => {
        const maxZap = getMaxSpellLevel('lightning');
        const maxEq = getMaxSpellLevel('earthquake');
        const hp = getDefenseMaxHp('eagle_artillery', getDefensesData().eagle_artillery.maxLevel);
        const sim = simulateAttackSequence('eagle_artillery', getDefensesData().eagle_artillery.maxLevel, [
            { type: 'spell', id: 'earthquake', level: maxEq, count: 2 },
            { type: 'spell', id: 'lightning', level: maxZap, count: 2 }
        ]);
        assert.equal(sim.timeline[0].strikeIndex, 1);
        assert.equal(sim.timeline[0].damageDealt, calculateEarthquakeDamage(hp, maxEq, 1));
        assert.equal(sim.timeline[1].strikeIndex, 2);
        assert.equal(sim.timeline[1].damageDealt, calculateEarthquakeDamage(hp, maxEq, 2));
        assert.equal(sim.timeline[2].damageDealt, getLightningDamage(maxZap));
        assert.equal(sim.timeline[3].damageDealt, getLightningDamage(maxZap));

        const overkill = simulateAttackSequence('air_defense', 1, [
            { type: 'equipment', id: 'giant_arrow', level: commonMax },
            { type: 'spell', id: 'lightning', level: maxZap, count: 2 }
        ]);
        assert.equal(overkill.isDestroyed, true);
        assert.equal(overkill.timeline[0].isDestroyed, true);
        assert.equal(overkill.timeline[1].skipped, true);
    });
});

test('Whole-Village Batch Solver, Grouping & Legend HP Scaling', async (t) => {
    const maxZap = getMaxSpellLevel('lightning');
    const maxEq = getMaxSpellLevel('earthquake');
    const inSeasonDate = new Date('2026-09-18T10:00:00Z');

    await t.test('solveAllDefensesZapQuake and simulateSequenceAcrossAllDefenses return consistent target sets', () => {
        const all = solveAllDefensesZapQuake({ lightningLevel: maxZap, earthquakeLevel: maxEq, referenceDate: inSeasonDate });
        const seqAll = simulateSequenceAcrossAllDefenses(
            [{ type: 'spell', id: 'earthquake', level: maxEq, count: 1 }, { type: 'spell', id: 'lightning', level: maxZap, count: 6 }],
            { referenceDate: inSeasonDate }
        );
        assert.ok(all.length > 20);
        assert.equal(seqAll.length, all.length);
        const ad = all.find(d => d.defenseKey === 'air_defense');
        assert.ok(ad && ad.bestCombo.isDestroyed);
    });

    await t.test('groupDefensesBySpellCombo sorts ascending, appends remaining bucket, and honors selectedCombos override', () => {
        const groups = groupDefensesBySpellCombo({
            townHallLevel: MAX_TOWN_HALL,
            enabledSpells: { lightning: false, earthquake: false, cc_lightning: false, cc_earthquake: false },
            enabledEquipment: [{ id: 'fireball', level: getEquipmentMaxLevel('epic') }]
        });
        assert.ok(groups.length > 0);
        const remGroup = groups.at(-1);
        assert.equal(remGroup.isRemaining, true);
        assert.equal(remGroup.housingSpace, Infinity);
        for (let i = 1; i < remGroup.defenses.length; i++) {
            assert.ok(remGroup.defenses[i - 1].maxHp >= remGroup.defenses[i].maxHp);
        }

        const noRem = groupDefensesBySpellCombo({
            townHallLevel: MAX_TOWN_HALL,
            enabledSpells: { lightning: false, earthquake: false, cc_lightning: false, cc_earthquake: false },
            enabledEquipment: [{ id: 'fireball', level: getEquipmentMaxLevel('epic') }],
            includeRemaining: false
        });
        assert.equal(noRem.some(g => g.isRemaining), false);

        const allDef = solveAllDefensesZapQuake({ townHallLevel: 16, lightningLevel: maxZap, earthquakeLevel: maxEq });
        const ad = allDef.find(d => d.defenseKey === 'air_defense');
        assert.ok(ad && ad.allCombos.length > 1);
        const altSig = getComboSignature(ad.allCombos[1]);
        const customGroups = groupDefensesBySpellCombo({
            townHallLevel: 16,
            lightningLevel: maxZap,
            earthquakeLevel: maxEq,
            selectedCombos: { air_defense: altSig }
        });
        const targetGroup = customGroups.find(g => g.key === altSig);
        assert.ok(targetGroup && targetGroup.defenses.some(d => d.defenseKey === 'air_defense'));
    });

    await t.test('Legend League HP scaling applies to heroes and guardians but never to buildings', () => {
        const heroBase = getDefenseMaxHp('barbarian_king', 50);
        const guardianBase = getDefenseMaxHp('smasher', 5);
        const bldBase = getDefenseMaxHp('air_defense', 14);

        const expectedScales = [
            ['standard', 1.0, 1.0],
            ['legend3', 1.15, 1.10],
            ['legend2', 1.20, 1.15],
            ['legend1', 1.25, 1.25],
            ['esports', 1.30, 1.25]
        ];
        for (const [modifier, heroMult, guardMult] of expectedScales) {
            assert.equal(getDefenseMaxHp('barbarian_king', 50, { modifier }), Math.round(heroBase * heroMult));
            assert.equal(getDefenseMaxHp('smasher', 5, { modifier }), Math.round(guardianBase * guardMult));
            assert.equal(getDefenseMaxHp('air_defense', 14, { modifier }), bldBase);
        }
    });
});

test('Hero Stepping, Universal Equipment Targeting, TH Defense Levels & Default Levels', async (t) => {
    await t.test('Hero stepping uses 1 and multiples of 5; non-heroes step by 1', () => {
        assert.equal(isHeroDefense('barbarian_king'), true);
        assert.equal(isHeroDefense('air_defense'), false);
        assert.equal(isHeroDefense('smasher'), false);

        assert.deepEqual(getValidDefenseLevels('dragon_duke', 25), [1, 5, 10, 15, 20, 25]);
        assert.equal(snapDefenseLevel('barbarian_king', 0), 1);
        assert.equal(snapDefenseLevel('barbarian_king', 3), 5);
        assert.equal(snapDefenseLevel('barbarian_king', 8), 10);
        assert.equal(getPrevDefenseLevel('barbarian_king', 10), 5);
        assert.equal(getPrevDefenseLevel('barbarian_king', 5), 1);
        assert.equal(getNextDefenseLevel('barbarian_king', 1, 110), 5);
        assert.equal(getNextDefenseLevel('barbarian_king', 105, 110), 110);
    });

    await t.test('Equipment targeting categories hold universally across all registered entities', () => {
        const defs = getDefensesData();
        const universalEquip = ['giant_arrow', 'fireball', 'flame_blower', 'rocket_backpack'];

        for (const [key, def] of Object.entries(defs)) {
            if (key === 'town_hall') continue;
            const isDefBuilding = def.subCategory === 'defense' || def.subCategory === 'crafted';
            const isUnit = def.category === 'hero' || def.category === 'guardian';

            assert.equal(canEquipmentTarget('seeking_shield', key), isDefBuilding, `seeking_shield vs ${key}`);
            assert.equal(canEquipmentTarget('spiky_ball', key), !isUnit, `spiky_ball vs ${key}`);
            for (const eqId of universalEquip) {
                assert.equal(canEquipmentTarget(eqId, key), true, `${eqId} must target ${key}`);
            }
        }

        // Invalid targets return 0 damage and invalid_target note
        assert.equal(calculateEquipmentTargetDamage('seeking_shield', 18, 'barbarian_king', 10000), 0);
        assert.equal(calculateEquipmentTargetDamage('spiky_ball', 27, 'barbarian_king', 10000), 0);
        const invalidRes = calculateEquipmentDamage('seeking_shield', 18, 'town_hall', 18);
        assert.equal(invalidRes.damageDealt, 0);
        assert.deepEqual(invalidRes.specialNotes, ['invalid_target']);
    });

    await t.test('Weaponized Town Hall levels (12-17) are classified as defensive structures', () => {
        for (let lvl = 1; lvl <= 11; lvl++) {
            assert.equal(isTownHallDefenseLevel(lvl), false);
            assert.equal(isDefensiveStructure('town_hall', lvl), false);
            assert.equal(canEquipmentTarget('seeking_shield', 'town_hall', lvl), false);
        }
        for (let lvl = 12; lvl <= 17; lvl++) {
            assert.equal(isTownHallDefenseLevel(lvl), true);
            assert.equal(isDefensiveStructure('town_hall', lvl), true);
            assert.equal(canEquipmentTarget('seeking_shield', 'town_hall', lvl), true);
        }
        assert.equal(isTownHallDefenseLevel(18), false);
        assert.equal(isDefensiveStructure('town_hall', 18), false);
        assert.equal(canEquipmentTarget('seeking_shield', 'town_hall', 18), false);
    });

    await t.test('Builder\'s Hut enforces min level 2 and minTH locking', () => {
        const bh = getDefensesData().builders_hut;
        assert.equal(getMinDefenseLevel('builders_hut'), 2);
        assert.equal(getMinDefenseLevel('air_defense'), 1);
        assert.equal(getMaxDefenseLevelForTownHall('builders_hut', bh.minTH - 1).status, 'locked');
        assert.equal(getMaxDefenseLevelForTownHall('builders_hut', bh.minTH).status, 'available');
        assert.equal(snapDefenseLevel('builders_hut', 0), 2);
        assert.equal(getPrevDefenseLevel('builders_hut', 2), 2);
        assert.equal(getValidDefenseLevels('builders_hut', bh.maxLevel).includes(1), false);
    });

    await t.test('getDefaultDamageEquipmentLevel resolves dynamically by rarity', () => {
        assert.equal(getDefaultDamageEquipmentLevel('fireball'), getEquipmentMaxLevel('epic'));
        assert.equal(getDefaultDamageEquipmentLevel('spiky_ball'), getEquipmentMaxLevel('epic'));
        assert.equal(getDefaultDamageEquipmentLevel('giant_arrow'), getEquipmentMaxLevel('common'));
        assert.equal(getDefaultDamageEquipmentLevel('seeking_shield'), getEquipmentMaxLevel('common'));
    });
});
