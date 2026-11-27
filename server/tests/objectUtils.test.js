'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { deepFreeze } = require('../utils/objectUtils.js');

describe('objectUtils - deepFreeze', () => {
    test('returns primitives, null, and undefined unchanged without throwing', () => {
        assert.equal(deepFreeze(null), null);
        assert.equal(deepFreeze(undefined), undefined);
        assert.equal(deepFreeze(42), 42);
        assert.equal(deepFreeze('clash'), 'clash');
        assert.equal(deepFreeze(true), true);
    });

    test('recursively freezes nested objects and arrays and blocks mutations in strict mode', () => {
        const input = {
            name: 'root',
            nested: {
                level: 18,
                tags: ['a', { inner: 1 }]
            }
        };

        const frozen = deepFreeze(input);
        assert.equal(frozen, input);
        assert.equal(Object.isFrozen(frozen), true);
        assert.equal(Object.isFrozen(frozen.nested), true);
        assert.equal(Object.isFrozen(frozen.nested.tags), true);
        assert.equal(Object.isFrozen(frozen.nested.tags[1]), true);

        assert.throws(() => {
            // @ts-ignore
            frozen.name = 'mutated';
        }, TypeError);

        assert.throws(() => {
            // @ts-ignore
            frozen.nested.level = 99;
        }, TypeError);

        assert.throws(() => {
            // @ts-ignore
            frozen.nested.tags.push('b');
        }, TypeError);

        assert.throws(() => {
            // @ts-ignore
            frozen.nested.tags[1].inner = 2;
        }, TypeError);
    });

    test('handles circular object references without infinite recursion', () => {
        /** @type {any} */
        const cyclic = { label: 'node' };
        cyclic.self = cyclic;

        const frozen = deepFreeze(cyclic);
        assert.equal(Object.isFrozen(frozen), true);
        assert.equal(frozen.self, frozen);
    });
});
