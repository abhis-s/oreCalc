/**
 * Test Suite: Building Asset Integrity
 * Feature Domain: Static Game Assets & Defenses Registry
 *
 * Verifies that all Home Village structures defined in getDefensesData().js have
 * complete, valid, non-zero-byte asset files in assets/buildings/<id>/level_<N>.png,
 * and that all heroes and guardians have valid asset files.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const _testDir = path.dirname(fileURLToPath(import.meta.url));
const _targetsDir = path.resolve(_testDir, '../../js/data/targets');
globalThis.fetch = (url) => {
    const file = String(url).split('/').pop();
    const data = JSON.parse(readFileSync(path.resolve(_targetsDir, file), 'utf8'));
    return Promise.resolve({ json: () => Promise.resolve(data) });
};

import { preloadDefensesData, getDefensesData } from '../../js/data/defenseTargetsData.js';
import { getBuildingAssetUrl } from '../../js/core/buildingAssetHelper.js';
await preloadDefensesData();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const ASSET_MANIFEST = JSON.parse(readFileSync(path.join(REPO_ROOT, 'asset-manifest.json'), 'utf8'));
const MANIFEST_ORIGINALS = Array.isArray(ASSET_MANIFEST.originals) ? ASSET_MANIFEST.originals : [];
const MANIFEST_SIZES = ASSET_MANIFEST.sizes && typeof ASSET_MANIFEST.sizes === 'object' ? ASSET_MANIFEST.sizes : {};

test('Building Assets - Directory exists for canonical defenses and structures', () => {
    assert.ok(MANIFEST_ORIGINALS.length > 0);

    const buildingEntries = Object.entries(getDefensesData()).filter(([_, d]) => d.category !== 'hero' && d.category !== 'guardian');
    assert.ok(buildingEntries.length > 0);
    assert.strictEqual(Object.hasOwn(getDefensesData(), 'blacksmith'), false);
    assert.strictEqual(Object.hasOwn(getDefensesData(), 'walls'), false);

    for (const [key] of buildingEntries) {
        if (key === 'town_hall') {
            assert.ok(MANIFEST_ORIGINALS.some(p => p.startsWith('assets/th/th')), 'assets/th/th');
            continue;
        }
        const prefix = `assets/buildings/${key}/`;
        assert.ok(MANIFEST_ORIGINALS.some(p => p.startsWith(prefix)), prefix);
    }
});

test('Building Assets - Every level from 1 to maxLevel resolves to a non-zero size asset via getBuildingAssetUrl', () => {
    const buildingEntries = Object.entries(getDefensesData()).filter(([_, d]) => d.category !== 'hero' && d.category !== 'guardian');
    for (const [key, def] of buildingEntries) {
        const maxLvl = def.maxLevel || 1;

        for (let lvl = 1; lvl <= maxLvl; lvl++) {
            const assetUrl = getBuildingAssetUrl(key, lvl);
            assert.ok(assetUrl, `${key} L${lvl}`);
            const assetKey = assetUrl.replace(/^\//, '');
            const size = MANIFEST_SIZES[assetKey];
            assert.ok(Number.isFinite(size) && size > 0, `${key} L${lvl}: ${assetKey} size=${size}`);
        }
    }
});

test('Crafted Building Assets - Tier fallback resolves intermediate levels to anchor assets (1, 4, 7, 10)', () => {
    const craftedKeys = Object.entries(getDefensesData())
        .filter(([_, d]) => d.subCategory === 'crafted')
        .map(([key]) => key);
    assert.ok(craftedKeys.length > 0);
    for (const key of craftedKeys) {
        assert.strictEqual(getBuildingAssetUrl(key, 1), `/assets/buildings/${key}/level_1.png`);
        assert.strictEqual(getBuildingAssetUrl(key, 2), `/assets/buildings/${key}/level_1.png`);
        assert.strictEqual(getBuildingAssetUrl(key, 3), `/assets/buildings/${key}/level_1.png`);
        assert.strictEqual(getBuildingAssetUrl(key, 4), `/assets/buildings/${key}/level_4.png`);
        assert.strictEqual(getBuildingAssetUrl(key, 5), `/assets/buildings/${key}/level_4.png`);
        assert.strictEqual(getBuildingAssetUrl(key, 6), `/assets/buildings/${key}/level_4.png`);
        assert.strictEqual(getBuildingAssetUrl(key, 7), `/assets/buildings/${key}/level_7.png`);
        assert.strictEqual(getBuildingAssetUrl(key, 8), `/assets/buildings/${key}/level_7.png`);
        assert.strictEqual(getBuildingAssetUrl(key, 9), `/assets/buildings/${key}/level_7.png`);
        assert.strictEqual(getBuildingAssetUrl(key, 10), `/assets/buildings/${key}/level_10.png`);
    }
});

test('Hero & Guardian Assets - All hero and guardian assets exist with non-zero size', () => {
    const defenses = getDefensesData();
    const heroKeys = Object.entries(defenses).filter(([_, d]) => d.category === 'hero').map(([k]) => k);
    assert.ok(heroKeys.length > 0);
    for (const key of heroKeys) {
        assert.ok(defenses[key], key);
        const url = getBuildingAssetUrl(key, 1);
        assert.ok(url.startsWith('/assets/heroes/'), `${key}: ${url}`);
        const assetKey = url.replace(/^\//, '');
        assert.ok(Number.isFinite(MANIFEST_SIZES[assetKey]) && MANIFEST_SIZES[assetKey] > 0, assetKey);
    }

    const guardianKeys = Object.entries(defenses).filter(([_, d]) => d.category === 'guardian').map(([k]) => k);
    assert.ok(guardianKeys.length > 0);
    for (const key of guardianKeys) {
        assert.ok(defenses[key], key);
        const url = getBuildingAssetUrl(key, 1);
        assert.ok(url.startsWith('/assets/guardians/'), `${key}: ${url}`);
        const assetKey = url.replace(/^\//, '');
        assert.ok(Number.isFinite(MANIFEST_SIZES[assetKey]) && MANIFEST_SIZES[assetKey] > 0, assetKey);
    }
});
