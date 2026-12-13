import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { deepFreeze } from '../../js/utils/objectUtils.js';

describe('deepFreeze Utility Test Suite', () => {

    describe('1. Primitive Value Handling', () => {
        test('Returns primitives unmodified without throwing errors', () => {
            assert.equal(deepFreeze(null), null);
            assert.equal(deepFreeze(undefined), undefined);
            assert.equal(deepFreeze(42), 42);
            assert.equal(deepFreeze('clash'), 'clash');
            assert.equal(deepFreeze(true), true);
            assert.equal(deepFreeze(false), false);

            const sym = Symbol('test');
            assert.equal(deepFreeze(sym), sym);

            const big = BigInt(123456);
            assert.equal(deepFreeze(big), big);
        });
    });

    describe('2. Deep Nested Object Immutability', () => {
        test('Recursively freezes deeply nested objects down to leaf nodes', () => {
            const complexData = {
                level1: {
                    level2: {
                        level3: {
                            leafValue: 'immutable',
                            count: 99
                        }
                    }
                }
            };

            const frozen = deepFreeze(complexData);

            assert.ok(Object.isFrozen(frozen));
            assert.ok(Object.isFrozen(frozen.level1));
            assert.ok(Object.isFrozen(frozen.level1.level2));
            assert.ok(Object.isFrozen(frozen.level1.level2.level3));

            assert.throws(() => {
                frozen.level1.level2.level3.leafValue = 'mutated';
            }, TypeError);

            assert.throws(() => {
                // @ts-ignore
                frozen.level1.level2.newBranch = {};
            }, TypeError);
        });
    });

    describe('3. Nested Collection Immutability', () => {
        test('Freezes objects containing nested arrays with nested objects', () => {
            const catalogue = {
                category: 'ores',
                tiers: [
                    { name: 'Common', caps: [9, 12, 15, 18] },
                    { name: 'Epic', caps: [12, 15, 18, 21, 24, 27] }
                ]
            };

            const frozen = deepFreeze(catalogue);

            assert.ok(Object.isFrozen(frozen));
            assert.ok(Object.isFrozen(frozen.tiers));
            assert.ok(Object.isFrozen(frozen.tiers[0]));
            assert.ok(Object.isFrozen(frozen.tiers[0].caps));
            assert.ok(Object.isFrozen(frozen.tiers[1]));
            assert.ok(Object.isFrozen(frozen.tiers[1].caps));

            assert.throws(() => {
                frozen.tiers[0].caps[0] = 99;
            }, TypeError);

            assert.throws(() => {
                // @ts-ignore
                frozen.tiers[1].caps.push(30);
            }, TypeError);
        });
    });

    describe('4. Idempotency & Circular Safety', () => {
        test('Handles already frozen objects idempotently without error', () => {
            const obj = { a: 1 };
            Object.freeze(obj);

            const frozen = deepFreeze(obj);
            assert.strictEqual(frozen, obj);
            assert.ok(Object.isFrozen(frozen));

            const doubleFrozen = deepFreeze(frozen);
            assert.strictEqual(doubleFrozen, frozen);
        });

        test('Safely freezes circular object references without stack overflow', () => {
            const circular = { a: 1 };
            circular.self = circular;
            const frozen = deepFreeze(circular);
            assert.ok(Object.isFrozen(frozen));
            assert.strictEqual(frozen.self, frozen);
        });
    });
});
