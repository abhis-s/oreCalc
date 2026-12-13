import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { calculateEquipmentProgress, getOverallGradient } from '../../js/domain/equipment/equipmentProgressDomain.js';
import { getEquipmentMaxLevel, getEquipmentUpgradeCost } from '../../js/data/equipmentCommonData.js';

describe('Equipment Progress & Ore Investment Domain Suite', () => {
    test('calculateEquipmentProgress returns zero progress for empty equipment state', () => {
        const progress = calculateEquipmentProgress({});
        assert.equal(progress.overall, 0);
        assert.equal(progress.shiny, 0);
        assert.equal(progress.glowy, 0);
        assert.equal(progress.starry, 0);
        assert.equal(progress.shinySpent, 0);
        assert.ok(progress.shinyTotal > 0);
    });

    test('calculateEquipmentProgress calculates partial progress accurately', () => {
        const owned = {
            barbarianPuppet: 10,
            rageVial: 15
        };

        const progress = calculateEquipmentProgress(owned);
        assert.ok(progress.overall > 0 && progress.overall < 100);
        assert.ok(progress.shinySpent > 0);
        assert.ok(progress.glowySpent > 0);
        assert.equal(progress.starrySpent, 0);
    });

    test('calculateEquipmentProgress filters to unlocked heroes when ownedHeroes is provided', () => {
        const fullProgress = calculateEquipmentProgress({}, null);
        const bkOnlyProgress = calculateEquipmentProgress({}, { barbarianKing: true });

        // Barbarian King only has a fraction of total game equipment
        assert.ok(bkOnlyProgress.shinyTotal < fullProgress.shinyTotal);
        assert.ok(bkOnlyProgress.glowyTotal < fullProgress.glowyTotal);
    });

    test('calculateEquipmentProgress supports player profile wrapper object', () => {
        const epicMax = getEquipmentMaxLevel('epic');
        const playerData = {
            ownedEquipment: {
                giantGauntlet: epicMax
            },
            ownedHeroes: {
                barbarianKing: true
            }
        };

        let expectedStarry = 0;
        for (let lvl = 2; lvl <= epicMax; lvl++) {
            expectedStarry += getEquipmentUpgradeCost(lvl, 'epic', 'classic').starry || 0;
        }

        const progress = calculateEquipmentProgress(playerData);
        assert.ok(progress.epic.spent.starry > 0);
        assert.equal(progress.epic.spent.starry, expectedStarry);
    });

    test('getOverallGradient generates valid linear gradients across ore ratios', () => {
        const emptyGrad = getOverallGradient({ shiny: 0, glowy: 0, starry: 0 });
        const shinyGrad = getOverallGradient({ shiny: 10, glowy: 0, starry: 0 });
        const glowyGrad = getOverallGradient({ shiny: 0, glowy: 10, starry: 0 });
        const starryGrad = getOverallGradient({ shiny: 0, glowy: 0, starry: 10 });
        const mixedGrad = getOverallGradient({ shiny: 10, glowy: 10, starry: 10 });

        for (const grad of [emptyGrad, shinyGrad, glowyGrad, starryGrad, mixedGrad]) {
            assert.match(grad, /^linear-gradient\(90deg, .+ 0%, .+ 100%\)$/);
        }
        assert.equal(new Set([shinyGrad, glowyGrad, starryGrad]).size, 3);
        assert.equal(getOverallGradient({ overall: 100, shiny: 100, glowy: 100, starry: 100 }), '');
    });
});
