import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
    STORAGE_LIMITS,
    STORAGE_OVERFLOW_LIMITS,
    STORAGE_GOAL_PRESETS,
    STORAGE_STEPS,
    MEDAL_STEPS,
    CUSTOM_CHIP_LIMITS,
    CALENDAR_SETTINGS_DEFAULTS,
    STAR_BONUS_2X_DEFAULTS,
    STORAGE_KEYS,
    MAX_TOWN_HALL,
    MAX_SAVED_PLAYERS,
    UNRANKED_LEAGUE_ID,
    LEGENDS_LEAGUE_ID,
    FREE_WEEKLY_GLOWY
} from '../../js/core/constants.js';

import { CLAN_WAR_DEFAULTS, calculateClanWarIncome } from '../../js/domain/income/clanWarIncome.js';
import { CWL_DEFAULTS, calculateCwlIncome } from '../../js/domain/income/cwlIncome.js';
import { WAR_ORE_MAX_LIMITS, warOreTownHallValues, getWarOreValue } from '../../js/data/incomeSources/warOres.js';
import { raidMedalTraderData, gemTraderData, eventTraderData } from '../../js/data/incomeSources/traders.js';
import { shopOfferData } from '../../js/data/incomeSources/shopOffers.js';
import { eventPassData } from '../../js/data/incomeSources/eventPass.js';
import { townHallStarBonusData } from '../../js/data/incomeSources/starBonus.js';
import { supercellEventsData } from '../../js/data/incomeSources/supercellEvents.js';
import { conversionRates, oreMaxValues, storageCapacities } from '../../js/data/oreConversionData.js';
import { EQUIPMENT_MAX_LEVELS, getEquipmentMaxLevel, getTownHallCaps, getRequiredTownHall, heroUnlockTownHallMap } from '../../js/data/equipmentCommonData.js';
import { CRAFT_PASS_PRELEVEL } from '../../js/data/incomeSources/craftPass.js';
import { heroData } from '../../js/data/heroData.js';
import { leagueTiers } from '../../js/data/leagueTiers.js';
import { currencyData, priceTierRegistry } from '../../js/data/pricingData.js';
import { incomeData, getSourceById } from '../../js/data/incomeSourceRegistry.js';
import { DEFAULT_CUSTOM_CHIP_SETTINGS } from '../../js/core/state.js';

const projectRoot = process.cwd();

function extractInputAttributes(htmlContent) {
    const inputRegex = /<input\b([^>]*)>/gi;
    const inputs = [];
    let match;
    while ((match = inputRegex.exec(htmlContent)) !== null) {
        const attrStr = match[1];
        const attrRegex = /([a-zA-Z0-9_-]+)(?:=["']([^"']*)["'])?/g;
        const attrs = {};
        let attrMatch;
        while ((attrMatch = attrRegex.exec(attrStr)) !== null) {
            attrs[attrMatch[1]] = attrMatch[2] !== undefined ? attrMatch[2] : true;
        }
        inputs.push(attrs);
    }
    return inputs;
}

describe('Single Source of Truth Integrity Test Suite', () => {

    describe('1. Core Application Limits & Constants (constants.js)', () => {
        test('STORAGE_LIMITS is strictly frozen and defines canonical ore capacities', () => {
            assert.ok(Object.isFrozen(STORAGE_LIMITS));
            assert.equal(STORAGE_LIMITS.shiny, 50000);
            assert.equal(STORAGE_LIMITS.glowy, 5000);
            assert.equal(STORAGE_LIMITS.starry, 1000);
        });

        test('STORAGE_OVERFLOW_LIMITS is strictly frozen and defines max overflow bounds', () => {
            assert.ok(Object.isFrozen(STORAGE_OVERFLOW_LIMITS));
            assert.equal(STORAGE_OVERFLOW_LIMITS.shiny, 100000);
            assert.equal(STORAGE_OVERFLOW_LIMITS.glowy, 10000);
            assert.equal(STORAGE_OVERFLOW_LIMITS.starry, 2000);
        });

        test('STORAGE_GOAL_PRESETS is strictly frozen and defines canonical goal identifiers', () => {
            assert.ok(Object.isFrozen(STORAGE_GOAL_PRESETS));
            assert.equal(STORAGE_GOAL_PRESETS.AUTO, 'auto');
            assert.equal(STORAGE_GOAL_PRESETS.MAX_STORAGE, 'maxStorage');
            assert.equal(STORAGE_GOAL_PRESETS.NEXT_EPIC, 'nextEpic');
            assert.equal(STORAGE_GOAL_PRESETS.NONE, 'none');
        });

        test('STORAGE_STEPS is strictly frozen and defines input steppers', () => {
            assert.ok(Object.isFrozen(STORAGE_STEPS));
            assert.equal(STORAGE_STEPS.shiny, 100);
            assert.equal(STORAGE_STEPS.glowy, 10);
            assert.equal(STORAGE_STEPS.starry, 1);
        });

        test('MEDAL_STEPS is strictly frozen and defines input steppers', () => {
            assert.ok(Object.isFrozen(MEDAL_STEPS));
            assert.equal(MEDAL_STEPS.raidMedals, 50);
            assert.equal(MEDAL_STEPS.bonusTrackMedals, 40);
            assert.equal(MEDAL_STEPS.purchasedMedals, 50);
        });

        test('CUSTOM_CHIP_LIMITS is strictly frozen and defines max and maxlength bounds', () => {
            assert.ok(Object.isFrozen(CUSTOM_CHIP_LIMITS));
            assert.deepEqual(CUSTOM_CHIP_LIMITS.shiny, { max: 25000, maxlength: 5 });
            assert.deepEqual(CUSTOM_CHIP_LIMITS.glowy, { max: 2500, maxlength: 4 });
            assert.deepEqual(CUSTOM_CHIP_LIMITS.starry, { max: 500, maxlength: 3 });
        });

        test('CALENDAR_SETTINGS_DEFAULTS is strictly frozen and defines valid planner defaults', () => {
            assert.ok(Object.isFrozen(CALENDAR_SETTINGS_DEFAULTS));
            assert.equal(CALENDAR_SETTINGS_DEFAULTS.firstDayOfWeek, 'auto');
            assert.equal(CALENDAR_SETTINGS_DEFAULTS.autoPlaceScope, 'month');
            assert.equal(CALENDAR_SETTINGS_DEFAULTS.showChipIcons, true);
            assert.equal(CALENDAR_SETTINGS_DEFAULTS.showEquipmentMilestones, true);
            assert.equal(CALENDAR_SETTINGS_DEFAULTS.highlightUpgradeRanges, true);
            assert.equal(CALENDAR_SETTINGS_DEFAULTS.showStorageMilestones, true);
        });

        test('STAR_BONUS_2X_DEFAULTS is strictly frozen and defines multiplier bounds', () => {
            assert.ok(Object.isFrozen(STAR_BONUS_2X_DEFAULTS));
            assert.equal(STAR_BONUS_2X_DEFAULTS.frequency, 2);
            assert.equal(STAR_BONUS_2X_DEFAULTS.duration, 5);
            assert.equal(STAR_BONUS_2X_DEFAULTS.minFrequency, 1);
            assert.equal(STAR_BONUS_2X_DEFAULTS.maxFrequency, 4);
            assert.equal(STAR_BONUS_2X_DEFAULTS.minDuration, 0);
            assert.equal(STAR_BONUS_2X_DEFAULTS.maxDuration, 7);
        });

        test('STORAGE_KEYS is strictly frozen and defines canonical localStorage namespaces', () => {
            assert.ok(Object.isFrozen(STORAGE_KEYS));
            assert.equal(STORAGE_KEYS.STATE, 'oreCalculatorState');
            assert.equal(STORAGE_KEYS.APP_VERSION, 'oreCalc_appVersion');
            assert.equal(STORAGE_KEYS.USER_ID, 'oreCalc_userId');
            assert.equal(STORAGE_KEYS.PLAYER_PREFIX, 'oreCalc_player_');
            assert.equal(STORAGE_KEYS.MIGRATED_TO_CLASHCALC, 'oreCalc_migratedToClashCalc');
            assert.equal(STORAGE_KEYS.MIGRATED_USER_ID, 'oreCalc_migratedUserId');
            assert.equal(STORAGE_KEYS.SETTINGS, undefined);
            assert.equal(STORAGE_KEYS.SAVED_TAGS, undefined);
            assert.equal(Object.keys(STORAGE_KEYS).length, 6);
        });

        test('DEFAULT_CUSTOM_CHIP_SETTINGS is strictly frozen and defines canonical defaults for all chip types', () => {
            assert.ok(Object.isFrozen(DEFAULT_CUSTOM_CHIP_SETTINGS));
            assert.ok(DEFAULT_CUSTOM_CHIP_SETTINGS.custom !== undefined);
            assert.ok(DEFAULT_CUSTOM_CHIP_SETTINGS.starBonus !== undefined);
            assert.ok(DEFAULT_CUSTOM_CHIP_SETTINGS.clanWar !== undefined);
            assert.ok(DEFAULT_CUSTOM_CHIP_SETTINGS.prospector !== undefined);
        });

        test('Primitive constants have expected invariant values', () => {
            assert.equal(MAX_SAVED_PLAYERS, 12);
            assert.equal(UNRANKED_LEAGUE_ID, 105000000);
            assert.equal(LEGENDS_LEAGUE_ID, 105000036);
            assert.equal(FREE_WEEKLY_GLOWY, 10);
        });
    });

    describe('2. Domain Calculation Defaults & War Ore Bounds', () => {
        test('CLAN_WAR_DEFAULTS is frozen and provides correct domain bounds', () => {
            assert.ok(Object.isFrozen(CLAN_WAR_DEFAULTS));
            assert.equal(CLAN_WAR_DEFAULTS.WARS_PER_MONTH, 8);
            assert.equal(CLAN_WAR_DEFAULTS.MIN_WARS, 0);
            assert.equal(CLAN_WAR_DEFAULTS.MAX_WARS, 15);
            assert.equal(CLAN_WAR_DEFAULTS.WIN_RATE, 50);
            assert.equal(CLAN_WAR_DEFAULTS.DRAW_RATE, 0);
            assert.equal(CLAN_WAR_DEFAULTS.ATTACKS_PER_EVENT, 2);

            const emptyIncome = calculateClanWarIncome();
            assert.equal(emptyIncome.monthly.shiny, 0);
            assert.equal(emptyIncome.monthly.glowy, 0);
            assert.equal(emptyIncome.monthly.starry, 0);
        });

        test('CWL_DEFAULTS is frozen and provides correct domain bounds', () => {
            assert.ok(Object.isFrozen(CWL_DEFAULTS));
            assert.equal(CWL_DEFAULTS.HITS_PER_SEASON, 7);
            assert.equal(CWL_DEFAULTS.MIN_HITS, 0);
            assert.equal(CWL_DEFAULTS.MAX_HITS, 7);
            assert.equal(CWL_DEFAULTS.WIN_RATE, 50);
            assert.equal(CWL_DEFAULTS.DRAW_RATE, 0);
            assert.equal(CWL_DEFAULTS.ATTACKS_PER_EVENT, 1);

            const emptyIncome = calculateCwlIncome();
            assert.equal(emptyIncome.monthly.shiny, 0);
            assert.equal(emptyIncome.monthly.glowy, 0);
            assert.equal(emptyIncome.monthly.starry, 0);
        });

        test('WAR_ORE_MAX_LIMITS is frozen and matches maximum Town Hall 16 war rewards', () => {
            assert.ok(Object.isFrozen(WAR_ORE_MAX_LIMITS));
            assert.equal(WAR_ORE_MAX_LIMITS.shiny, 1110);
            assert.equal(WAR_ORE_MAX_LIMITS.glowy, 39);
            assert.equal(WAR_ORE_MAX_LIMITS.starry, 6);

            assert.equal(getWarOreValue('shiny', 16), WAR_ORE_MAX_LIMITS.shiny);
            assert.equal(getWarOreValue('glowy', 16), WAR_ORE_MAX_LIMITS.glowy);
            assert.equal(getWarOreValue('starry', 16), WAR_ORE_MAX_LIMITS.starry);
        });

        test('getWarOreValue correctly clamps across boundary Town Halls', () => {
            assert.equal(getWarOreValue('shiny', 1), 380);
            assert.equal(getWarOreValue('glowy', 5), 15);
            assert.equal(getWarOreValue('starry', 7), 0);

            assert.equal(getWarOreValue('shiny', 18), 1110);
            assert.equal(getWarOreValue('glowy', 20), 39);
            assert.equal(getWarOreValue('starry', 99), 6);
        });
    });

    describe('3. Trader Datasets & Offer IDs Normalization (traders.js)', () => {
        test('All 9 normalized trader IDs exist and are mutually unique', () => {
            const raidIds = raidMedalTraderData.map(o => o.id);
            const gemIds = gemTraderData.map(o => o.id);
            const eventIds = eventTraderData.map(o => o.id);

            assert.deepEqual(raidIds, ['raid_starry', 'raid_glowy', 'raid_shiny']);
            assert.deepEqual(gemIds, ['gem_starry', 'gem_glowy', 'gem_shiny']);
            assert.deepEqual(eventIds, ['event_starry', 'event_glowy', 'event_shiny']);

            const allIds = [...raidIds, ...gemIds, ...eventIds];
            assert.equal(new Set(allIds).size, 9);
        });

        test('Raid Medal Trader data maintains correct currencies and pack caps', () => {
            assert.equal(raidMedalTraderData.length, 3);
            for (const offer of raidMedalTraderData) {
                assert.equal(offer.currency, 'raid_medals');
                assert.equal(offer.maxPacks, 2);
                assert.ok(offer.cost > 0);
            }
        });

        test('Gem Trader data maintains correct currencies and pack caps', () => {
            assert.equal(gemTraderData.length, 3);
            for (const offer of gemTraderData) {
                assert.equal(offer.currency, 'gems');
                assert.ok(offer.maxPacks > 0);
                assert.ok(offer.cost > 0);
            }
            const starry = gemTraderData.find(o => o.id === 'gem_starry');
            const glowy = gemTraderData.find(o => o.id === 'gem_glowy');
            const shiny = gemTraderData.find(o => o.id === 'gem_shiny');
            assert.equal(starry.cost, 150);
            assert.equal(starry.maxPacks, 5);
            assert.equal(starry.starry, 15);
            assert.equal(starry.recommendedPacks, 2);
            assert.equal(glowy.cost, 90);
            assert.equal(glowy.maxPacks, 5);
            assert.equal(glowy.glowy, 60);
            assert.equal(shiny.cost, 75);
            assert.equal(shiny.maxPacks, 10);
            assert.equal(shiny.shiny, 300);
        });

        test('Event Trader data maintains correct currencies and pack caps', () => {
            assert.equal(eventTraderData.length, 3);
            for (const offer of eventTraderData) {
                assert.equal(offer.currency, 'event_medals');
                assert.ok(offer.maxPacks > 0);
                assert.ok(offer.cost > 0);
            }
            const starry = eventTraderData.find(o => o.id === 'event_starry');
            const glowy = eventTraderData.find(o => o.id === 'event_glowy');
            const shiny = eventTraderData.find(o => o.id === 'event_shiny');
            assert.equal(starry.maxPacks, 8);
            assert.equal(glowy.maxPacks, 10);
            assert.equal(shiny.maxPacks, 40);
        });
    });

    describe('4. Prospector & Ore Conversion Alignment (oreConversionData.js)', () => {
        test('conversionRates and oreMaxValues are strictly frozen with correct ratios', () => {
            assert.ok(Object.isFrozen(conversionRates));
            assert.ok(Object.isFrozen(oreMaxValues));
            assert.deepEqual(conversionRates, { shiny: 2000, glowy: 120, starry: 2 });
            assert.deepEqual(oreMaxValues, { shiny: 2000, glowy: 120, starry: 2 });
        });

        test('storageCapacities is directly identical to STORAGE_LIMITS (SSOT reference)', () => {
            assert.strictEqual(storageCapacities, STORAGE_LIMITS);
            assert.deepEqual(storageCapacities, { shiny: 50000, glowy: 5000, starry: 1000 });
        });
    });

    describe('5. Equipment Level Caps & Definitions (equipmentCommonData.js)', () => {
        test('EQUIPMENT_MAX_LEVELS is strictly frozen and getEquipmentMaxLevel resolves accurately', () => {
            assert.ok(Object.isFrozen(EQUIPMENT_MAX_LEVELS));
            assert.equal(EQUIPMENT_MAX_LEVELS.common, 18);
            assert.equal(EQUIPMENT_MAX_LEVELS.epic, 27);

            assert.equal(getEquipmentMaxLevel('common'), 18);
            assert.equal(getEquipmentMaxLevel('Common'), 18);
            assert.equal(getEquipmentMaxLevel('epic'), 27);
            assert.equal(getEquipmentMaxLevel('Legendary'), 33);
            assert.equal(getEquipmentMaxLevel('Epic'), 27);
            assert.equal(getEquipmentMaxLevel(), 18);
        });

        test('getTownHallCaps enforces monotonic Blacksmith progression caps across TH 1-19 and reaches EQUIPMENT_MAX_LEVELS', () => {
            const expectedCapsByTH = {
                8: { commonMax: 9, epicMax: 12, legendaryMax: 15 },
                9: { commonMax: 9, epicMax: 12, legendaryMax: 15 },
                10: { commonMax: 12, epicMax: 15, legendaryMax: 18 },
                11: { commonMax: 12, epicMax: 15, legendaryMax: 18 },
                12: { commonMax: 15, epicMax: 18, legendaryMax: 21 },
                13: { commonMax: 15, epicMax: 18, legendaryMax: 21 },
                14: { commonMax: 18, epicMax: 21, legendaryMax: 24 },
                15: { commonMax: 18, epicMax: 24, legendaryMax: 27 },
                16: { commonMax: 18, epicMax: 27, legendaryMax: 30 },
                17: { commonMax: 18, epicMax: 27, legendaryMax: 30 },
                18: { commonMax: 18, epicMax: 27, legendaryMax: 33 },
                19: { commonMax: 18, epicMax: 27, legendaryMax: 33 }
            };

            let prev = { commonMax: 0, epicMax: 0, legendaryMax: 0 };
            for (let th = 8; th <= MAX_TOWN_HALL; th++) {
                const caps = getTownHallCaps(th);
                assert.ok(Object.isFrozen(caps), `TH ${th} caps should be frozen`);
                assert.equal(caps.commonMax, expectedCapsByTH[th].commonMax, `TH ${th} commonMax`);
                assert.equal(caps.epicMax, expectedCapsByTH[th].epicMax, `TH ${th} epicMax`);
                assert.equal(caps.legendaryMax, expectedCapsByTH[th].legendaryMax, `TH ${th} legendaryMax`);
                assert.ok(caps.commonMax >= prev.commonMax, `TH ${th} commonMax monotonic`);
                assert.ok(caps.epicMax >= prev.epicMax, `TH ${th} epicMax monotonic`);
                assert.ok(caps.legendaryMax >= prev.legendaryMax, `TH ${th} legendaryMax monotonic`);
                prev = caps;
            }

            assert.deepEqual(getTownHallCaps(7), getTownHallCaps(8));
            assert.deepEqual(getTownHallCaps(1), getTownHallCaps(8));
            assert.deepEqual(getTownHallCaps(MAX_TOWN_HALL + 1), getTownHallCaps(MAX_TOWN_HALL));

            const maxCaps = getTownHallCaps(MAX_TOWN_HALL);
            assert.equal(maxCaps.commonMax, EQUIPMENT_MAX_LEVELS.common);
            assert.equal(maxCaps.epicMax, EQUIPMENT_MAX_LEVELS.epic);
            assert.equal(maxCaps.legendaryMax, EQUIPMENT_MAX_LEVELS.legendary);
            assert.ok(CRAFT_PASS_PRELEVEL <= getTownHallCaps(8).legendaryMax);
        });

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

            assert.equal(getRequiredTownHall(15, 'legendary', 'barbarianKing'), 8);
            assert.equal(getRequiredTownHall(16, 'legendary', 'barbarianKing'), 10);
            assert.equal(getRequiredTownHall(27, 'legendary', 'barbarianKing'), 15);
            assert.equal(getRequiredTownHall(28, 'legendary', 'barbarianKing'), 16);
            assert.equal(getRequiredTownHall(30, 'legendary', 'barbarianKing'), 16);
            assert.equal(getRequiredTownHall(31, 'legendary', 'barbarianKing'), 18);
            assert.equal(getRequiredTownHall(33, 'legendary', 'barbarianKing'), 18);

            for (const [heroKey, unlockTH] of Object.entries(heroUnlockTownHallMap)) {
                assert.equal(getRequiredTownHall(1, 'common', heroKey), Math.max(8, unlockTH), heroKey);
                assert.equal(
                    getRequiredTownHall(20, 'legendary', heroKey),
                    Math.max(unlockTH, getRequiredTownHall(20, 'legendary')),
                    heroKey
                );
            }
        });

        test('All 45 equipment JSON definition files match rarity level caps', () => {
            const equipmentDir = path.join(projectRoot, 'js', 'data', 'equipment');
            const files = fs.readdirSync(equipmentDir).filter(f => f.endsWith('.json'));
            assert.equal(files.length, 45);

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
                    if (eq.type === 'legendary') {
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

        test('All 45 equipment JSON files define unique stat keys and valid en.json entity stats', () => {
            const equipmentDir = path.join(projectRoot, 'js', 'data', 'equipment');
            const enJsonPath = path.join(projectRoot, 'js/i18n/en.json');
            const enJson = JSON.parse(fs.readFileSync(enJsonPath, 'utf8'));
            const validStatKeys = new Set(Object.keys(enJson.entities?.stats || {}));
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

                    assert.ok(
                        validStatKeys.has(meta.key),
                        `${file}: missing en.json entities.stats.${meta.key}`
                    );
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

    describe('6. League Tiers & Constants Alignment (leagueTiers.js)', () => {
        test('leagueTiers contains 37 items with sequential IDs matching constants', () => {
            assert.ok(Array.isArray(leagueTiers.items));
            assert.equal(leagueTiers.items.length, 37);

            const unrankedItem = leagueTiers.items[0];
            assert.equal(unrankedItem.id, UNRANKED_LEAGUE_ID);
            assert.equal(unrankedItem.name, 'Unranked');
            assert.ok(typeof unrankedItem.iconUrls?.small === 'string' && unrankedItem.iconUrls.small.length > 0);

            const legendsItem = leagueTiers.items[36];
            assert.equal(legendsItem.id, LEGENDS_LEAGUE_ID);
            assert.equal(legendsItem.name, 'Legend I');

            for (let i = 0; i < 37; i++) {
                assert.equal(leagueTiers.items[i].id, 105000000 + i);
            }
        });
    });

    describe('7. Pricing & Currency Registries (pricingData.js)', () => {
        test('currencyData defines all 11 supported fiat currencies with active symbols and decimal factors', () => {
            const supportedCurrencies = ['EUR', 'USD', 'GBP', 'AUD', 'CAD', 'CHF', 'CNY', 'INR', 'JPY', 'NZD', 'TRY'];
            assert.equal(Object.keys(currencyData).length, 11);
            for (const code of supportedCurrencies) {
                assert.ok(currencyData[code], code);
                assert.equal(currencyData[code].enabled, true, code);
                assert.ok(currencyData[code].symbol && currencyData[code].symbol.length > 0, code);
                assert.equal(typeof currencyData[code].decimals, 'number', code);
            }
            assert.equal(currencyData.JPY.decimals, 0);
            assert.equal(currencyData.USD.decimals, 2);
            assert.equal(currencyData.INR.decimals, 2);
        });

        test('priceTierRegistry provides valid integer minor unit pricing across all tiers', () => {
            const tiers = ['tier1', 'tier3', 'tier4', 'tier5', 'tier6', 'tier7', 'tier10', 'tier15', 'tier20', 'tier50', 'tier100', 'tier200'];
            const supportedCurrencies = ['EUR', 'USD', 'GBP', 'AUD', 'CAD', 'CHF', 'CNY', 'INR', 'JPY', 'NZD', 'TRY'];
            for (const tier of tiers) {
                assert.ok(priceTierRegistry[tier], tier);
                for (const code of supportedCurrencies) {
                    const price = priceTierRegistry[tier][code];
                    assert.ok(typeof price === 'number' && price > 0, `${tier}.${code}`);
                    assert.ok(Number.isInteger(price), `${tier}.${code}=${price}`);
                }
                assert.ok(priceTierRegistry[tier].USD >= 99, `${tier}.USD`);
                assert.ok(priceTierRegistry[tier].INR >= 8900, `${tier}.INR`);
                assert.ok(priceTierRegistry[tier].JPY >= 160, `${tier}.JPY`);
            }
        });
    });

    describe('8. Income Source Registry Invariants (incomeSourceRegistry.js)', () => {
        test('Master catalog incomeData contains all standard income sources', () => {
            const expectedSources = [
                'starBonus',
                'shopOffers',
                'raidMedalTrader',
                'gemTrader',
                'eventPass',
                'eventTrader',
                'craftPass',
                'clanWar',
                'cwl',
                'supercellEvents',
                'prospector'
            ];

            for (const sourceId of expectedSources) {
                assert.ok(incomeData[sourceId], sourceId);
                assert.equal(incomeData[sourceId].id, sourceId, sourceId);
            }
        });

        test('getSourceById resolves primary sources and star bonus subcategories', () => {
            assert.equal(getSourceById('clanWar')?.id, 'clanWar');
            assert.equal(getSourceById('cwl')?.id, 'cwl');
            assert.equal(getSourceById('starBonus2x')?.id, 'starBonus2x');
            assert.equal(getSourceById('starBonus4x')?.id, 'starBonus4x');
            assert.equal(getSourceById('nonExistentSource'), null);
        });
    });

    describe('9. Static HTML Template Attribute Invariant Checker', () => {
        test('Stored ore inputs across equipment.html, stored-ores-modal.html, and guided-setup-modal.html match STORAGE_LIMITS and STORAGE_STEPS', () => {
            const files = [
                path.join(projectRoot, 'partials', 'tabs', 'equipment.html'),
                path.join(projectRoot, 'partials', 'modals', 'stored-ores-modal.html'),
                path.join(projectRoot, 'partials', 'modals', 'guided-setup-modal.html')
            ];

            for (const filePath of files) {
                const fileName = path.basename(filePath);
                const content = fs.readFileSync(filePath, 'utf8');
                const inputs = extractInputAttributes(content);

                const shinyInputs = inputs.filter(i => String(i.id).includes('shiny') && (String(i.id).includes('storage') || String(i.id).includes('stored')));
                assert.ok(shinyInputs.length > 0, `${fileName} shiny`);
                for (const input of shinyInputs) {
                    assert.equal(input.min, '0', `${fileName}#${input.id}`);
                    assert.equal(input.max, String(STORAGE_LIMITS.shiny), `${fileName}#${input.id}`);
                    assert.equal(input.step, String(STORAGE_STEPS.shiny), `${fileName}#${input.id}`);
                    assert.equal(input.maxlength, '5', `${fileName}#${input.id}`);
                }

                const glowyInputs = inputs.filter(i => String(i.id).includes('glowy') && (String(i.id).includes('storage') || String(i.id).includes('stored')));
                assert.ok(glowyInputs.length > 0, `${fileName} glowy`);
                for (const input of glowyInputs) {
                    assert.equal(input.min, '0', `${fileName}#${input.id}`);
                    assert.equal(input.max, String(STORAGE_LIMITS.glowy), `${fileName}#${input.id}`);
                    assert.equal(input.step, String(STORAGE_STEPS.glowy), `${fileName}#${input.id}`);
                    assert.equal(input.maxlength, '4', `${fileName}#${input.id}`);
                }

                const starryInputs = inputs.filter(i => String(i.id).includes('starry') && (String(i.id).includes('storage') || String(i.id).includes('stored')));
                assert.ok(starryInputs.length > 0, `${fileName} starry`);
                for (const input of starryInputs) {
                    assert.equal(input.min, '0', `${fileName}#${input.id}`);
                    assert.equal(input.max, String(STORAGE_LIMITS.starry), `${fileName}#${input.id}`);
                    assert.equal(input.step, String(STORAGE_STEPS.starry), `${fileName}#${input.id}`);
                    assert.equal(input.maxlength, '4', `${fileName}#${input.id}`);
                }
            }
        });

        test('Custom chip ore inputs in create-custom-chips.html match CUSTOM_CHIP_LIMITS and STORAGE_STEPS', () => {
            const filePath = path.join(projectRoot, 'partials', 'modals', 'create-custom-chips.html');
            const content = fs.readFileSync(filePath, 'utf8');
            const inputs = extractInputAttributes(content);

            const chipSources = ['extras', 'shop-offers', 'gem-trader', 'raid-medal-trader', 'event-trader', 'event-pass', 'supercell-events'];

            for (const source of chipSources) {
                const shinyInput = inputs.find(i => i.id === `custom-chip-${source}-shiny`);
                assert.ok(shinyInput, `custom-chip-${source}-shiny`);
                assert.equal(shinyInput.min, '0');
                assert.equal(shinyInput.max, String(CUSTOM_CHIP_LIMITS.shiny.max));
                assert.equal(shinyInput.step, String(STORAGE_STEPS.shiny));
                assert.equal(shinyInput.maxlength, String(CUSTOM_CHIP_LIMITS.shiny.maxlength));

                const glowyInput = inputs.find(i => i.id === `custom-chip-${source}-glowy`);
                assert.ok(glowyInput, `custom-chip-${source}-glowy`);
                assert.equal(glowyInput.min, '0');
                assert.equal(glowyInput.max, String(CUSTOM_CHIP_LIMITS.glowy.max));
                assert.equal(glowyInput.step, String(STORAGE_STEPS.glowy));
                assert.equal(glowyInput.maxlength, String(CUSTOM_CHIP_LIMITS.glowy.maxlength));

                const starryInput = inputs.find(i => i.id === `custom-chip-${source}-starry`);
                assert.ok(starryInput, `custom-chip-${source}-starry`);
                assert.equal(starryInput.min, '0');
                assert.equal(starryInput.max, String(CUSTOM_CHIP_LIMITS.starry.max));
                assert.equal(starryInput.step, String(STORAGE_STEPS.starry));
                assert.equal(starryInput.maxlength, String(CUSTOM_CHIP_LIMITS.starry.maxlength));
            }
        });

        test('Medal inputs in income.html match MEDAL_STEPS', () => {
            const incomePath = path.join(projectRoot, 'partials', 'tabs', 'income.html');
            const incomeInputs = extractInputAttributes(fs.readFileSync(incomePath, 'utf8'));

            const raidMedals = incomeInputs.find(i => i.id === 'inc-raid-medals-total-input');
            assert.ok(raidMedals);
            assert.equal(raidMedals.step, String(MEDAL_STEPS.raidMedals));

            const bonusTrackMedals = incomeInputs.find(i => i.id === 'inc-bonus-track-medals-input');
            assert.ok(bonusTrackMedals);
            assert.equal(bonusTrackMedals.step, String(MEDAL_STEPS.bonusTrackMedals));

            const purchasedMedals = incomeInputs.find(i => i.id === 'inc-event-purchased-medals-input');
            assert.ok(purchasedMedals);
            assert.equal(purchasedMedals.step, String(MEDAL_STEPS.purchasedMedals));
        });

        test('Clan War and CWL inputs in income.html and create-custom-chips.html match domain constants', () => {
            const incomePath = path.join(projectRoot, 'partials', 'tabs', 'income.html');
            const incomeInputs = extractInputAttributes(fs.readFileSync(incomePath, 'utf8'));

            const cwWars = incomeInputs.find(i => i.id === 'inc-clan-war-wars-per-month-input');
            assert.ok(cwWars);
            assert.equal(cwWars.min, String(CLAN_WAR_DEFAULTS.MIN_WARS));
            assert.equal(cwWars.max, String(CLAN_WAR_DEFAULTS.MAX_WARS));

            const cwShiny = incomeInputs.find(i => i.id === 'inc-clan-war-shiny-bonus-input');
            assert.ok(cwShiny);
            assert.equal(cwShiny.max, String(WAR_ORE_MAX_LIMITS.shiny));

            const cwGlowy = incomeInputs.find(i => i.id === 'inc-clan-war-glowy-bonus-input');
            assert.ok(cwGlowy);
            assert.equal(cwGlowy.max, String(WAR_ORE_MAX_LIMITS.glowy));

            const cwStarry = incomeInputs.find(i => i.id === 'inc-clan-war-starry-bonus-input');
            assert.ok(cwStarry);
            assert.equal(cwStarry.max, String(WAR_ORE_MAX_LIMITS.starry));

            const cwlHits = incomeInputs.find(i => i.id === 'inc-cwl-hits-per-season-input');
            assert.ok(cwlHits);
            assert.equal(cwlHits.min, String(CWL_DEFAULTS.MIN_HITS));
            assert.equal(cwlHits.max, String(CWL_DEFAULTS.MAX_HITS));

            const cwlShiny = incomeInputs.find(i => i.id === 'inc-cwl-shiny-bonus-input');
            assert.ok(cwlShiny);
            assert.equal(cwlShiny.max, String(WAR_ORE_MAX_LIMITS.shiny));

            const cwlGlowy = incomeInputs.find(i => i.id === 'inc-cwl-glowy-bonus-input');
            assert.ok(cwlGlowy);
            assert.equal(cwlGlowy.max, String(WAR_ORE_MAX_LIMITS.glowy));

            const cwlStarry = incomeInputs.find(i => i.id === 'inc-cwl-starry-bonus-input');
            assert.ok(cwlStarry);
            assert.equal(cwlStarry.max, String(WAR_ORE_MAX_LIMITS.starry));

            const chipsPath = path.join(projectRoot, 'partials', 'modals', 'create-custom-chips.html');
            const chipInputs = extractInputAttributes(fs.readFileSync(chipsPath, 'utf8'));

            const chipCwCount = chipInputs.find(i => i.id === 'custom-chip-clan-war-count');
            assert.ok(chipCwCount);
            assert.equal(chipCwCount.max, String(CLAN_WAR_DEFAULTS.MAX_WARS));

            const chipCwlCount = chipInputs.find(i => i.id === 'custom-chip-cwl-count');
            assert.ok(chipCwlCount);
            assert.equal(chipCwlCount.max, String(CWL_DEFAULTS.MAX_HITS));
        });

        test('Star Bonus 2x modal inputs in star-bonus-multiplier.html match STAR_BONUS_2X_DEFAULTS', () => {
            const filePath = path.join(projectRoot, 'partials', 'modals', 'star-bonus-multiplier.html');
            const inputs = extractInputAttributes(fs.readFileSync(filePath, 'utf8'));

            const freq = inputs.find(i => i.id === 'inc-star-bonus-2x-frequency-input');
            assert.ok(freq);
            assert.equal(freq.min, String(STAR_BONUS_2X_DEFAULTS.minFrequency));
            assert.equal(freq.max, String(STAR_BONUS_2X_DEFAULTS.maxFrequency));
            assert.equal(freq.value, String(STAR_BONUS_2X_DEFAULTS.frequency));

            const dur = inputs.find(i => i.id === 'inc-star-bonus-2x-duration-input');
            assert.ok(dur);
            assert.equal(dur.min, String(STAR_BONUS_2X_DEFAULTS.minDuration));
            assert.equal(dur.max, String(STAR_BONUS_2X_DEFAULTS.maxDuration));
            assert.equal(dur.value, String(STAR_BONUS_2X_DEFAULTS.duration));
        });
    });

    describe('10. Deep Dataset Freezing & Runtime Immutability Hardening', () => {
        test('Trader datasets (traders.js) are deeply frozen across arrays and offer objects', () => {
            assert.ok(Object.isFrozen(raidMedalTraderData));
            for (const offer of raidMedalTraderData) {
                assert.ok(Object.isFrozen(offer), offer.id);
            }

            assert.ok(Object.isFrozen(gemTraderData));
            for (const offer of gemTraderData) {
                assert.ok(Object.isFrozen(offer), offer.id);
            }

            assert.ok(Object.isFrozen(eventTraderData));
            for (const offer of eventTraderData) {
                assert.ok(Object.isFrozen(offer), offer.id);
            }

            assert.ok(Object.isFrozen(eventTraderData));

            assert.throws(() => {
                raidMedalTraderData[0].cost = 0;
            }, TypeError);
        });

        test('Shop offer dataset (shopOffers.js) is deeply frozen across all Town Hall tiers', () => {
            assert.ok(Object.isFrozen(shopOfferData));
            for (const thKey of Object.keys(shopOfferData)) {
                const thRecord = shopOfferData[thKey];
                assert.ok(Object.isFrozen(thRecord), thKey);
                for (const prop of Object.keys(thRecord)) {
                    if (typeof thRecord[prop] === 'object' && thRecord[prop] !== null) {
                        assert.ok(Object.isFrozen(thRecord[prop]), `${thKey}.${prop}`);
                    }
                }
            }

            assert.throws(() => {
                // @ts-ignore
                shopOfferData['16'].shiny_large.shiny = 99999;
            }, TypeError);
        });

        test('Event pass dataset (eventPass.js) is deeply frozen across tiers', () => {
            assert.ok(Object.isFrozen(eventPassData));
            assert.ok(Object.isFrozen(eventPassData.free));
            assert.ok(Object.isFrozen(eventPassData.event));

            assert.throws(() => {
                eventPassData.event.starry = 999;
            }, TypeError);
        });

        test('Star bonus dataset (starBonus.js) is deeply frozen across Town Hall tiers', () => {
            assert.ok(Object.isFrozen(townHallStarBonusData));
            for (const th of Object.keys(townHallStarBonusData)) {
                assert.ok(Object.isFrozen(townHallStarBonusData[th]), `TH${th}`);
            }

            assert.throws(() => {
                // @ts-ignore
                townHallStarBonusData[18].shiny = 100000;
            }, TypeError);

            assert.throws(() => {
                // @ts-ignore
                townHallStarBonusData[19] = { shiny: 999, glowy: 99, starry: 9 };
            }, TypeError);
        });

        test('Supercell events dataset (supercellEvents.js) is deeply frozen across rewards and event schedules', () => {
            assert.ok(Object.isFrozen(supercellEventsData));
            assert.ok(Object.isFrozen(supercellEventsData.rewards));
            for (const year of Object.keys(supercellEventsData.rewards)) {
                assert.ok(Object.isFrozen(supercellEventsData.rewards[year]), year);
                for (const eventKey of Object.keys(supercellEventsData.rewards[year])) {
                    assert.ok(Object.isFrozen(supercellEventsData.rewards[year][eventKey]), `${year}.${eventKey}`);
                }
            }

            assert.ok(Object.isFrozen(supercellEventsData.events));
            for (const year of Object.keys(supercellEventsData.events)) {
                assert.ok(Object.isFrozen(supercellEventsData.events[year]), year);
                for (const ev of supercellEventsData.events[year]) {
                    assert.ok(Object.isFrozen(ev), `${year}.${ev.name}`);
                }
            }

            assert.throws(() => {
                supercellEventsData.rewards[2025].monthlyQualifiers.shiny = 0;
            }, TypeError);
        });

        test('Pricing datasets (pricingData.js) are deeply frozen across currency and tier registries', () => {
            assert.ok(Object.isFrozen(currencyData));
            for (const code of Object.keys(currencyData)) {
                assert.ok(Object.isFrozen(currencyData[code]), code);
            }

            assert.ok(Object.isFrozen(priceTierRegistry));
            for (const tier of Object.keys(priceTierRegistry)) {
                const record = priceTierRegistry[tier];
                assert.ok(Object.isFrozen(record), tier);
                if (record.i18nArgs) {
                    assert.ok(Object.isFrozen(record.i18nArgs), `${tier}.i18nArgs`);
                }
            }

            assert.throws(() => {
                // @ts-ignore
                priceTierRegistry.tier1.USD = 0;
            }, TypeError);
        });

        test('League tiers dataset (leagueTiers.js) is deeply frozen across items, icons, and pagination', () => {
            assert.ok(Object.isFrozen(leagueTiers));
            assert.ok(Object.isFrozen(leagueTiers.items));
            for (const tier of leagueTiers.items) {
                assert.ok(Object.isFrozen(tier), tier.name);
                assert.ok(Object.isFrozen(tier.iconUrls), tier.name);
            }
            assert.ok(Object.isFrozen(leagueTiers.paging));
            assert.ok(Object.isFrozen(leagueTiers.paging.cursors));

            assert.throws(() => {
                leagueTiers.items[0].name = 'Hacked';
            }, TypeError);
        });

        test('Hero dataset (heroData.js) is deeply frozen across hero records, equipment arrays, and equipment items', () => {
            assert.ok(Object.isFrozen(heroData));
            for (const heroKey of Object.keys(heroData)) {
                const hero = heroData[heroKey];
                assert.ok(Object.isFrozen(hero), heroKey);
                assert.ok(Object.isFrozen(hero.equipment), heroKey);
                for (const eq of hero.equipment) {
                    assert.ok(Object.isFrozen(eq), `${heroKey}.${eq.key}`);
                }
            }

            assert.throws(() => {
                heroData.barbarianKing.equipment[0].name = 'Hack';
            }, TypeError);
        });

        test('War ores and domain constants are deeply frozen', () => {
            assert.ok(Object.isFrozen(warOreTownHallValues));
            assert.ok(Object.isFrozen(warOreTownHallValues.shiny));
            assert.ok(Object.isFrozen(warOreTownHallValues.glowy));
            assert.ok(Object.isFrozen(warOreTownHallValues.starry));

            assert.ok(Object.isFrozen(WAR_ORE_MAX_LIMITS));
            assert.ok(Object.isFrozen(CLAN_WAR_DEFAULTS));
            assert.ok(Object.isFrozen(CWL_DEFAULTS));

            assert.throws(() => {
                warOreTownHallValues.shiny[16] = 9999;
            }, TypeError);
        });
    });
});
