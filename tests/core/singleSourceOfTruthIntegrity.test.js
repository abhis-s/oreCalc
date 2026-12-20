import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { STORAGE_LIMITS } from '../../js/core/constants.js';
import { storageCapacities } from '../../js/data/oreConversionData.js';
import { getEquipmentMaxLevel, getTownHallCaps, getRequiredTownHall, heroUnlockTownHallMap } from '../../js/data/equipmentCommonData.js';
import { heroData } from '../../js/data/heroData.js';

const projectRoot = process.cwd();

describe('Single Source of Truth Integrity Test Suite', () => {

    describe('1. Ore Storage Capacity SSOT Reference (oreConversionData.js)', () => {
        test('storageCapacities is directly identical to STORAGE_LIMITS (SSOT reference)', () => {
            assert.strictEqual(storageCapacities, STORAGE_LIMITS);
        });
    });

    describe('2. Equipment Level Caps & Definitions (equipmentCommonData.js)', () => {

        test('getRequiredTownHall derives consistently from getTownHallCaps across all rarities, levels, and hero unlock gates', () => {
            const rarityCapKeys = [
                { rarity: 'common', capKey: 'commonMax' },
                { rarity: 'epic', capKey: 'epicMax' },
                { rarity: 'legendary', capKey: 'legendaryMax' }
            ];

            for (const { rarity, capKey } of rarityCapKeys) {
                const maxLvl = getEquipmentMaxLevel(rarity);
                for (let lvl = 1; lvl <= maxLvl; lvl++) {
                    const reqTH = getRequiredTownHall(lvl, rarity);
                    assert.ok(getTownHallCaps(reqTH)[capKey] >= lvl, `${rarity} Lv ${lvl} requires TH ${reqTH}`);
                    if (reqTH > 8) {
                        assert.ok(
                            getTownHallCaps(reqTH - 1)[capKey] < lvl,
                            `${rarity} Lv ${lvl} should not be reachable at TH ${reqTH - 1}`
                        );
                    }
                }
            }

            for (const [heroKey, unlockTH] of Object.entries(heroUnlockTownHallMap)) {
                assert.equal(getRequiredTownHall(1, 'common', heroKey), Math.max(8, unlockTH), heroKey);
                assert.equal(
                    getRequiredTownHall(20, 'legendary', heroKey),
                    Math.max(unlockTH, getRequiredTownHall(20, 'legendary')),
                    heroKey
                );
            }
        });

        test('All equipment JSON definition files match rarity level caps', () => {
            const equipmentDir = path.join(projectRoot, 'js', 'data', 'equipment');
            const files = fs.readdirSync(equipmentDir).filter(f => f.endsWith('.json'));
            assert.ok(files.length > 0);

            for (const file of files) {
                const filePath = path.join(equipmentDir, file);
                const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));

                assert.ok(data.id, file);
                assert.ok(['common', 'epic', 'legendary'].includes(data.rarity), `${file}: ${data.rarity}`);

                const expectedMaxLevel = getEquipmentMaxLevel(data.rarity);
                const levelKeys = Object.keys(data.levels || {}).map(Number);
                const maxDefinedLevel = Math.max(...levelKeys);

                assert.equal(maxDefinedLevel, expectedMaxLevel, file);

                if (data.costSchedule !== undefined) {
                    assert.ok(['classic', 'modern'].includes(data.costSchedule), `${file}: ${data.costSchedule}`);
                }
            }
        });

        test('All hero equipment definitions in heroData.js have valid rarities, release months, and matching JSON definitions', () => {
            const equipmentDir = path.join(projectRoot, 'js', 'data', 'equipment');
            const files = fs.readdirSync(equipmentDir).filter(f => f.endsWith('.json'));
            const jsonIds = new Set();
            for (const file of files) {
                const data = JSON.parse(fs.readFileSync(path.join(equipmentDir, file), 'utf8'));
                jsonIds.add(data.id);
            }
            const yearMonthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

            for (const [heroKey, hero] of Object.entries(heroData)) {
                assert.ok(Array.isArray(hero.equipment), heroKey);
                for (const eq of hero.equipment) {
                    assert.ok(['common', 'epic', 'legendary'].includes(eq.type), `${heroKey}.${eq.key}: ${eq.type}`);
                    if (eq.type === 'legendary' || eq.isUnreleased === true) {
                        assert.equal(typeof eq.releaseMonth, 'string', `${heroKey}.${eq.key} missing releaseMonth`);
                        assert.match(eq.releaseMonth, yearMonthPattern, `${heroKey}.${eq.key}: invalid releaseMonth "${eq.releaseMonth}"`);
                    } else if (eq.releaseMonth !== undefined) {
                        assert.match(String(eq.releaseMonth), yearMonthPattern, `${heroKey}.${eq.key}: invalid releaseMonth "${eq.releaseMonth}"`);
                    }
                    const snakeCaseId = eq.key.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);
                    assert.ok(jsonIds.has(snakeCaseId), `${heroKey}.${eq.key} (${snakeCaseId})`);
                }
            }
        });

        test('All equipment JSON files define unique stat keys per category', () => {
            const equipmentDir = path.join(projectRoot, 'js', 'data', 'equipment');
            const files = fs.readdirSync(equipmentDir).filter(f => f.endsWith('.json')).sort();

            for (const file of files) {
                const filePath = path.join(equipmentDir, file);
                const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
                const seenKeysByCategory = { ability: new Set(), heroBoost: new Set() };

                assert.ok(Array.isArray(data.statsMeta), file);
                assert.ok(data.levels && typeof data.levels === 'object', file);

                for (const meta of data.statsMeta) {
                    const cat = meta.category || 'ability';
                    if (!seenKeysByCategory[cat]) seenKeysByCategory[cat] = new Set();
                    assert.ok(
                        !seenKeysByCategory[cat].has(meta.key),
                        `${file} (${cat}): duplicate ${meta.key}`
                    );
                    seenKeysByCategory[cat].add(meta.key);
                }
            }
        });

        test('Equipment statsMeta categories are strictly contiguous with all ability stats preceding heroBoost', () => {
            const equipmentDir = path.join(projectRoot, 'js', 'data', 'equipment');
            const files = fs.readdirSync(equipmentDir).filter(f => f.endsWith('.json'));

            for (const file of files) {
                const filePath = path.join(equipmentDir, file);
                const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
                const cats = data.statsMeta.map(m => m.category || 'ability');

                let seenHeroBoost = false;
                for (const cat of cats) {
                    if (cat === 'heroBoost') {
                        seenHeroBoost = true;
                    } else if (cat === 'ability' && seenHeroBoost) {
                        assert.fail(`${file} has an 'ability' stat after a 'heroBoost' stat. All ability stats must be grouped before heroBoost stats.`);
                    }
                }
            }
        });

        test('Equipment stats conform to category and modifiable flag invariants', () => {
            const equipmentDir = path.join(projectRoot, 'js', 'data', 'equipment');
            const files = fs.readdirSync(equipmentDir).filter(f => f.endsWith('.json'));
            const nonModifiableKeys = new Set(['attackSpeedIncrease', 'selfHealingPerSecond']);
            const modifiableKeys = new Set(['damagePerSecondIncrease', 'hitpointIncrease']);

            for (const file of files) {
                const filePath = path.join(equipmentDir, file);
                const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
                const expectedCount = data.statsMeta.length;

                for (const meta of data.statsMeta) {
                    if (meta.key === 'healthRecovery') {
                        assert.equal(meta.category, 'ability', `${file}: healthRecovery`);
                    }
                    if (meta.category === 'heroBoost') {
                        if (nonModifiableKeys.has(meta.key)) {
                            assert.equal(meta.isModifiable, false, `${file}: ${meta.key}`);
                        } else if (modifiableKeys.has(meta.key)) {
                            assert.equal(meta.isModifiable, true, `${file}: ${meta.key}`);
                        }
                    }
                }

                for (const [level, values] of Object.entries(data.levels)) {
                    assert.equal(values.length, expectedCount, `${file} L${level}`);
                }
            }
        });
    });
});
