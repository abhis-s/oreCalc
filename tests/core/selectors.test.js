import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    selectActivePlayerTag,
    selectPlayerProfile,
    selectIsEquipmentMaxed,
    selectStorageMetrics
} from '../../js/core/selectors.js';

test('selectActivePlayerTag extracts active tag with DEFAULT0 fallback', () => {
    assert.equal(selectActivePlayerTag({ savedPlayerTags: ['PLAYER1', 'PLAYER2'] }), 'PLAYER1');
    assert.equal(selectActivePlayerTag({ savedPlayerTags: [] }), 'DEFAULT0');
    assert.equal(selectActivePlayerTag({}), 'DEFAULT0');
    assert.equal(selectActivePlayerTag(null), 'DEFAULT0');
    assert.equal(selectActivePlayerTag(undefined), 'DEFAULT0');
});

test('selectPlayerProfile resolves root or partitioned player profile', () => {
    const rootState = {
        playerProfile: { name: 'RootChief', townHallLevel: 17 }
    };
    assert.deepEqual(selectPlayerProfile(rootState), { name: 'RootChief', townHallLevel: 17 });

    const partitionedState = {
        savedPlayerTags: ['PLAYER1'],
        allPlayersData: {
            PLAYER1: { playerProfile: { name: 'PartitionChief', townHallLevel: 18 } }
        }
    };
    assert.deepEqual(selectPlayerProfile(partitionedState), { name: 'PartitionChief', townHallLevel: 18 });
    assert.equal(selectPlayerProfile({ savedPlayerTags: ['MISSING'], allPlayersData: {} }), null);
    assert.equal(selectPlayerProfile(null), null);
});

test('selectors return safe defaults on empty or null states', () => {
    assert.equal(selectPlayerProfile(null), null);
    assert.equal(selectIsEquipmentMaxed(null), false);
    assert.equal(selectStorageMetrics(null), null);
});

test('post-max and storage selectors extract values from derived state', () => {
    const testState = {
        derived: {
            isEquipmentMaxed: true,
            storageMetrics: { allFull: true }
        }
    };

    assert.equal(selectIsEquipmentMaxed(testState), true);
    assert.deepEqual(selectStorageMetrics(testState), { allFull: true });
});
