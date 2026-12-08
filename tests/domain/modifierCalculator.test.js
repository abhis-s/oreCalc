import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    computeEffectiveLevels,
    getRecommendedLevelForTownHall,
    isStatModifiable,
    isStatRange,
    getStatMaxNumber,
    scaleStatValue,
    areStatValuesEqual,
    formatStatValue,
    interpolateStatValue,
    computeStatDiffValue,
    computeStatDelta,
    formatDiffVal,
    resolveModifierRecommendation,
    getDefaultModifierKey,
    ESPORTS_COMMON_DOWNGRADE,
    ESPORTS_EPIC_DOWNGRADE,
    ESPORTS_LEGENDARY_DOWNGRADE,
    MODIFIER_HERO_BOOST_MULTIPLIERS
} from '../../js/domain/equipment/modifierCalculator.js';

test('computeEffectiveLevels calculates standard modifier levels with clamping', () => {
    const standard = computeEffectiveLevels(10, 18, 'Common', 'standard');
    assert.deepEqual(standard, {
        effectiveLevel: 10,
        effectiveMaxLevel: 18,
        trueMaxLevel: 18,
        isDowngraded: false,
        downgrade: 0
    });

    const overMax = computeEffectiveLevels(25, 18, 'Common', 'standard');
    assert.equal(overMax.effectiveLevel, 18);

    const underMin = computeEffectiveLevels(0, 18, 'Common', 'standard');
    assert.equal(underMin.effectiveLevel, 1);
});

test('computeEffectiveLevels applies esports downgrades for Common and Epic rarities', () => {
    const commonEsports = computeEffectiveLevels(18, 18, 'Common', 'esports');
    assert.deepEqual(commonEsports, {
        effectiveLevel: 15,
        effectiveMaxLevel: 15,
        trueMaxLevel: 18,
        isDowngraded: true,
        downgrade: ESPORTS_COMMON_DOWNGRADE
    });

    const epicEsports = computeEffectiveLevels(27, 27, 'Epic', 'esports');
    assert.deepEqual(epicEsports, {
        effectiveLevel: 21,
        effectiveMaxLevel: 21,
        trueMaxLevel: 27,
        isDowngraded: true,
        downgrade: ESPORTS_EPIC_DOWNGRADE
    });

    const legendaryEsports = computeEffectiveLevels(33, 33, 'Legendary', 'esports');
    assert.deepEqual(legendaryEsports, {
        effectiveLevel: 24,
        effectiveMaxLevel: 24,
        trueMaxLevel: 33,
        isDowngraded: true,
        downgrade: ESPORTS_LEGENDARY_DOWNGRADE
    });

    const lowLevelEsports = computeEffectiveLevels(2, 18, 'Common', 'esports');
    assert.equal(lowLevelEsports.effectiveLevel, 1);
});

test('getRecommendedLevelForTownHall returns appropriate TH recommendation or fallback', () => {
    const rec = {
        recommendedLevels: {
            default: 15,
            byTownHall: {
                8: 6,
                11: 9,
                14: 12,
                16: 15
            }
        }
    };

    assert.equal(getRecommendedLevelForTownHall(rec, 14), 12);
    assert.equal(getRecommendedLevelForTownHall(rec, 15), 12);
    assert.equal(getRecommendedLevelForTownHall(rec, 7), 15);
    assert.equal(getRecommendedLevelForTownHall(null, 16), null);
    assert.equal(getRecommendedLevelForTownHall({}, 16), null);
});

test('isStatModifiable accurately detects modifiable heroBoost stats and custom overrides', () => {
    assert.equal(isStatModifiable({ isModifiable: true }), true);
    assert.equal(isStatModifiable({ isModifiable: false, category: 'heroBoost' }), false);

    assert.equal(isStatModifiable({ category: 'heroBoost' }), true);
    assert.equal(isStatModifiable({ category: 'heroBoost', key: 'damagePerSecondIncrease' }), true);
    assert.equal(isStatModifiable({ category: 'heroBoost', key: 'hitpointIncrease' }), true);

    assert.equal(isStatModifiable({ category: 'ability' }), false);
    assert.equal(isStatModifiable({ category: 'ability', key: 'damagePerShotIncrease' }), false);
    assert.equal(isStatModifiable({ category: 'ability', key: 'healthRecovery' }), false);
    assert.equal(isStatModifiable(null), false);
    assert.equal(isStatModifiable(undefined), false);
});

test('formatDiffVal formats positive, negative, zero, and unit-based differences', () => {
    assert.equal(formatDiffVal(0), '0');
    assert.equal(formatDiffVal(NaN), '0');
    assert.equal(formatDiffVal(null), '0');

    assert.equal(formatDiffVal(15), '+15');
    assert.equal(formatDiffVal(-8), '-8');
    assert.equal(formatDiffVal(12.5), '+12.5');

    assert.equal(formatDiffVal(1.5, 'seconds'), '+1.5s');
    assert.equal(formatDiffVal(-0.8, 'seconds'), '-0.8s');
    assert.equal(formatDiffVal(2, 'tiles'), '+2 tiles');

    assert.equal(formatDiffVal(25, 'percentage'), '+25%');
    assert.equal(formatDiffVal(-10.5, 'percent'), '-10.5%');

    assert.equal(formatDiffVal({ min: 0, max: 0 }, 'percentage'), '0');
    assert.equal(formatDiffVal({ min: 0, max: 20 }), '+20');
    assert.equal(formatDiffVal({ min: 5, max: 0 }), '+5');
    assert.equal(formatDiffVal({ min: 5, max: 5 }, 'percentage'), '+5%');
    assert.equal(formatDiffVal({ min: 5, max: 15 }, 'percentage'), '+5 - 15%');
    assert.equal(formatDiffVal({ min: -10, max: -5 }, 'tiles'), '-10 - 5 tiles');
    assert.equal(formatDiffVal({ min: -5, max: 10 }), '-5 / +10');
});

test('resolveModifierRecommendation resolves unreleased status and modifier overrides', () => {
    const unreleased = resolveModifierRecommendation({}, 'standard', 16, 18, true);
    assert.equal(unreleased.recStatus, 'unreleased');
    assert.equal(unreleased.targetRecLevel, null);

    const nullRec = resolveModifierRecommendation(null);
    assert.equal(nullRec.recStatus, null);

    const modRec = {
        recStatus: 'recommended',
        recommendedLevels: { default: 18 },
        modifiers: {
            esports: {
                recStatus: 'not_recommended'
            }
        }
    };
    const esportsResolved = resolveModifierRecommendation(modRec, 'esports', 16, 18);
    assert.equal(esportsResolved.recStatus, 'not_recommended');
});

test('getDefaultModifierKey resolves Legends league IDs and names to corresponding modifier keys', () => {
    assert.equal(getDefaultModifierKey(105000036), 'legend1');
    assert.equal(getDefaultModifierKey(105000035), 'legend2');
    assert.equal(getDefaultModifierKey(105000034), 'legend3');

    assert.equal(getDefaultModifierKey(0, 'Legend I'), 'legend1');
    assert.equal(getDefaultModifierKey(0, 'Legend II'), 'legend2');
    assert.equal(getDefaultModifierKey(0, 'Legend III'), 'legend3');

    assert.equal(getDefaultModifierKey(105000000, 'Titan I'), 'standard');
});

test('MODIFIER_HERO_BOOST_MULTIPLIERS correctly maps league hero boost multipliers from canonical data', () => {
    assert.equal(MODIFIER_HERO_BOOST_MULTIPLIERS.standard, 1.00);
    assert.equal(MODIFIER_HERO_BOOST_MULTIPLIERS.legend3, 0.90);
    assert.equal(MODIFIER_HERO_BOOST_MULTIPLIERS.legend2, 0.85);
    assert.equal(MODIFIER_HERO_BOOST_MULTIPLIERS.legend1, 0.80);
    assert.equal(MODIFIER_HERO_BOOST_MULTIPLIERS.esports, 0.75);
});

test('computeEffectiveLevels leaves levels un-downgraded across Legend tiers', () => {
    for (const leg of ['legend1', 'legend2', 'legend3']) {
        const res = computeEffectiveLevels(18, 18, 'Common', leg);
        assert.equal(res.effectiveLevel, 18);
        assert.equal(res.isDowngraded, false);
        assert.equal(res.downgrade, 0);
    }
});

test('isStatRange and getStatMaxNumber handle scalars, valid ranges, and invalid inputs', () => {
    assert.equal(isStatRange({ min: 30, max: 55 }), true);
    assert.equal(isStatRange({ min: 0, max: 0 }), true);
    assert.equal(isStatRange({ min: 30 }), false);
    assert.equal(isStatRange({ min: NaN, max: 55 }), false);
    assert.equal(isStatRange(42), false);
    assert.equal(isStatRange(null), false);

    assert.equal(getStatMaxNumber(42), 42);
    assert.equal(getStatMaxNumber({ min: 40, max: 350 }), 350);
    assert.equal(getStatMaxNumber('Fast'), null);
    assert.equal(getStatMaxNumber(undefined), null);
});

test('scaleStatValue, areStatValuesEqual, and formatStatValue support scalar and { min, max } values', () => {
    assert.equal(scaleStatValue(100, 1.07), 107);
    assert.deepEqual(scaleStatValue({ min: 40, max: 350 }, 0.5), { min: 20, max: 175 });
    assert.equal(scaleStatValue('Aura', 1.2), 'Aura');

    assert.equal(areStatValuesEqual(10, 10), true);
    assert.equal(areStatValuesEqual({ min: 30, max: 55 }, { min: 30, max: 55 }), true);
    assert.equal(areStatValuesEqual({ min: 30, max: 55 }, { min: 30, max: 56 }), false);
    assert.equal(areStatValuesEqual({ min: 30, max: 55 }, 55), false);

    assert.equal(formatStatValue(null), '-');
    assert.equal(formatStatValue(undefined), '-');
    assert.equal(formatStatValue(120, 'seconds'), '120s');
    assert.equal(formatStatValue({ min: 30, max: 55 }, 'percentage'), '30 - 55%');
    assert.equal(formatStatValue({ min: 40, max: 40 }, 'tiles'), '40 tiles');
    assert.equal(formatStatValue({ min: 40.4, max: 350.6 }, undefined, { forceInt: true }), '40 - 351');
});

test('interpolateStatValue, computeStatDiffValue, and computeStatDelta handle ranges cleanly', () => {
    assert.equal(interpolateStatValue(0, 100, 0.5), 50);
    assert.deepEqual(interpolateStatValue(0, { min: 40, max: 350 }, 0.5), { min: 20, max: 175 });
    assert.deepEqual(interpolateStatValue({ min: 20, max: 100 }, { min: 40, max: 350 }, 0.5), { min: 30, max: 225 });
    assert.equal(interpolateStatValue('a', 'b', 0.5), 'b');

    assert.equal(computeStatDiffValue(350, 200), 150);
    assert.deepEqual(computeStatDiffValue({ min: 40, max: 350 }, { min: 40, max: 300 }), { min: 0, max: 50 });
    assert.equal(computeStatDiffValue({ min: 40, max: 350 }, 300), null);

    assert.equal(computeStatDelta({ min: 40, max: 350 }, { min: 40, max: 300 }, 'flat'), '+50');
    assert.equal(computeStatDelta({ min: 30, max: 55 }, { min: 25, max: 50 }, 'flat'), '+5');
    assert.equal(computeStatDelta({ min: 45, max: 350 }, { min: 40, max: 300 }, 'flat'), '+5 / +50');
    assert.equal(computeStatDelta({ min: 40, max: 300 }, { min: 40, max: 300 }, 'flat'), '');
    assert.equal(computeStatDelta(120, 100, 'percent'), '+20%');
});
