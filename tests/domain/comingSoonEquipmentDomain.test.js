import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { eventPassBaseScheduleData } from '../../js/data/incomeSources/eventPass.js';
import {
    hasComingSoonEquipment,
    getComingSoonEquipment,
    hasAnyCustomComingSoonEquipment,
    getActiveCustomComingSoon,
    canAddComingSoonEquipment,
    createComingSoonEquipmentItem,
    withoutComingSoonEquipment,
    getHeroEquipmentList,
    findHeroEquipment,
    resolveEquipmentType,
    isValidReleaseMonth,
    resolveEquipmentReleaseDate,
    resolvePendingReleaseDate,
    getUpcomingReleaseMonths
} from '../../js/domain/equipment/comingSoonEquipmentDomain.js';

describe('Custom Coming Soon Equipment Domain Engine', () => {
    test('createComingSoonEquipmentItem produces pure descriptor with validated rarity', () => {
        const epicItem = createComingSoonEquipmentItem('epic');
        assert.deepEqual(epicItem, {
            level: 1,
            checked: true,
            type: 'epic',
            isCustom: true
        });

        const commonItem = createComingSoonEquipmentItem('common');
        assert.deepEqual(commonItem, {
            level: 1,
            checked: true,
            type: 'common',
            isCustom: true
        });
    });

    test('hasComingSoonEquipment accurately identifies presence of placeholder equipment', () => {
        const cleanHero = { equipment: { barbarianPuppet: { level: 18, checked: true } } };
        assert.equal(hasComingSoonEquipment(cleanHero), false);

        const heroWithSoon = {
            equipment: {
                barbarianPuppet: { level: 18, checked: true },
                comingSoon: { level: 1, checked: true, type: 'epic', isCustom: true }
            }
        };
        assert.equal(hasComingSoonEquipment(heroWithSoon), true);

        const heroWithDisplaySoon = {
            equipment: {
                'Coming Soon': { level: 5, checked: true, type: 'common', isCustom: true }
            }
        };
        assert.equal(hasComingSoonEquipment(heroWithDisplaySoon), true);
    });

    test('getComingSoonEquipment extracts normalized equipment details', () => {
        const heroState = {
            equipment: {
                'Coming Soon': { level: 12, checked: false, type: 'common', isCustom: true }
            }
        };
        const details = getComingSoonEquipment(heroState);
        assert.ok(details);
        assert.equal(details.key, 'comingSoon');
        assert.equal(details.name, 'Coming Soon');
        assert.equal(details.level, 12);
        assert.equal(details.checked, false);
        assert.equal(details.type, 'common');
        assert.equal(details.isCustom, true);
    });

    test('canAddComingSoonEquipment strictly enforces max 1 coming soon equipment globally', () => {
        const heroesMap = {
            barbarianKing: {
                equipment: {
                    giantGauntlet: { level: 27, checked: true }
                }
            },
            archerQueen: {
                equipment: {
                    invisibilityCloak: { level: 18, checked: true }
                }
            }
        };

        assert.equal(canAddComingSoonEquipment(heroesMap), true);
        heroesMap.barbarianKing.equipment.comingSoon = createComingSoonEquipmentItem('epic');

        // Cannot add when one already exists globally
        assert.equal(canAddComingSoonEquipment(heroesMap), false);
        assert.equal(hasComingSoonEquipment(heroesMap.archerQueen), false);
    });

    test('hasAnyCustomComingSoonEquipment and getActiveCustomComingSoon track global custom state', () => {
        const heroesMap = {
            barbarianKing: {
                equipment: {
                    giantGauntlet: { level: 27, checked: true }
                }
            },
            archerQueen: {
                equipment: {
                    comingSoon: { level: 1, checked: true, type: 'epic', isCustom: true }
                }
            }
        };

        assert.equal(hasAnyCustomComingSoonEquipment(heroesMap), true);
        const active = getActiveCustomComingSoon(heroesMap);
        assert.ok(active);
        assert.equal(active.heroKey, 'archerQueen');
        assert.equal(active.item.type, 'epic');

        delete heroesMap.archerQueen.equipment.comingSoon;
        assert.equal(hasAnyCustomComingSoonEquipment(heroesMap), false);
        assert.equal(getActiveCustomComingSoon(heroesMap), null);
    });

    test('getHeroEquipmentList unifies static and dynamic custom equipment', () => {
        const heroDef = {
            name: 'Barbarian King',
            equipment: [
                { name: 'Barbarian Puppet', key: 'barbarianPuppet', type: 'common', image: 'assets/equipment/bk_puppet.png' },
                { name: 'Blizzard Axe', key: 'blizzardAxe', type: 'legendary', costSchedule: 'modern', image: 'assets/equipment/bk_blizzard_axe.png', isUnreleased: true }
            ]
        };

        const listWithoutSoon = getHeroEquipmentList(heroDef, null);
        assert.equal(listWithoutSoon.length, 2);
        assert.equal(listWithoutSoon[0].key, 'barbarianPuppet');
        assert.equal(listWithoutSoon[0].isCustom, false);
        assert.equal(listWithoutSoon[0].isUnreleased, false);
        assert.equal(listWithoutSoon[1].key, 'blizzardAxe');
        assert.equal(listWithoutSoon[1].isUnreleased, true);

        const heroState = {
            equipment: {
                comingSoon: createComingSoonEquipmentItem('epic')
            }
        };

        const listWithSoon = getHeroEquipmentList(heroDef, heroState);
        assert.equal(listWithSoon.length, 3);
        assert.equal(listWithSoon[2].key, 'comingSoon');
        assert.equal(listWithSoon[2].name, 'Coming Soon');
        assert.equal(listWithSoon[2].type, 'epic');
        assert.equal(listWithSoon[2].isCustom, true);
        assert.equal(listWithSoon[2].isUnreleased, false);
    });

    test('findHeroEquipment and resolveEquipmentType resolve standard and custom equipment polymorphically', () => {
        const heroDef = {
            name: 'Barbarian King',
            equipment: [
                { name: 'Barbarian Puppet', key: 'barbarianPuppet', type: 'common', image: 'assets/equipment/bk_puppet.png' }
            ]
        };
        const heroState = {
            equipment: {
                comingSoon: createComingSoonEquipmentItem('epic')
            }
        };

        const standardByName = findHeroEquipment(heroDef, 'Barbarian Puppet', heroState);
        assert.ok(standardByName);
        assert.equal(standardByName.key, 'barbarianPuppet');

        const standardByKey = findHeroEquipment(heroDef, 'barbarianPuppet', heroState);
        assert.ok(standardByKey);
        assert.equal(standardByKey.name, 'Barbarian Puppet');

        const customByName = findHeroEquipment(heroDef, 'Coming Soon', heroState);
        assert.ok(customByName);
        assert.equal(customByName.key, 'comingSoon');
        assert.equal(customByName.type, 'epic');

        const customByKey = findHeroEquipment(heroDef, 'comingSoon', heroState);
        assert.ok(customByKey);
        assert.equal(customByKey.name, 'Coming Soon');

        assert.equal(resolveEquipmentType(heroDef, 'Barbarian Puppet', heroState), 'common');
        assert.equal(resolveEquipmentType(heroDef, 'Coming Soon', heroState), 'epic');
        assert.equal(resolveEquipmentType(heroDef, 'nonExistent', heroState), 'epic');
    });

    test('withoutComingSoonEquipment returns a cloned hero state without coming soon keys and never mutates input', () => {
        const heroState = {
            equipment: {
                barbarianPuppet: { level: 18, checked: true },
                comingSoon: createComingSoonEquipmentItem('epic')
            }
        };

        const cleaned = withoutComingSoonEquipment(heroState);
        assert.equal(cleaned.equipment.comingSoon, undefined);
        assert.ok(cleaned.equipment.barbarianPuppet);
        // Original input remains untouched
        assert.ok(heroState.equipment.comingSoon);

        // Safe on null/empty
        assert.equal(withoutComingSoonEquipment(null), null);
        assert.deepEqual(withoutComingSoonEquipment({}), {});
    });

    test('release month validation and Event Pass-anchored date resolution work generically', () => {
        const releaseDay = eventPassBaseScheduleData.dateStart;
        const baseNow = new Date();
        const futureYear = baseNow.getUTCFullYear() + 1;
        const futureMonth = `${futureYear}-03`;

        assert.equal(isValidReleaseMonth(futureMonth), true);
        assert.equal(isValidReleaseMonth(`${futureYear}-13`), false);
        assert.equal(isValidReleaseMonth(`${futureYear}-3`), false);
        assert.equal(isValidReleaseMonth(null), false);

        const resolved = resolveEquipmentReleaseDate({ releaseMonth: futureMonth });
        assert.ok(resolved instanceof Date);
        assert.equal(resolved.getUTCFullYear(), futureYear);
        assert.equal(resolved.getUTCMonth(), 2);
        assert.equal(resolved.getUTCDate(), releaseDay);
        assert.equal(resolveEquipmentReleaseDate({ releaseMonth: 'invalid' }), null);
        assert.equal(resolveEquipmentReleaseDate(null, null), null);

        // Already-released items with historical releaseMonth are not gated as pending
        assert.equal(
            resolvePendingReleaseDate({ key: 'releasedItem', name: 'Released', isUnreleased: false, releaseMonth: futureMonth }),
            null
        );
        // Unreleased and custom items are gated using the Event Pass start day
        const unreleasedDate = resolvePendingReleaseDate({ key: 'futureItem', name: 'Future', isUnreleased: true, releaseMonth: futureMonth });
        assert.equal(unreleasedDate?.getTime(), resolved.getTime());
        const customDate = resolvePendingReleaseDate({ key: 'comingSoon', name: 'Coming Soon' }, { isCustom: true, releaseMonth: futureMonth });
        assert.equal(customDate?.getTime(), resolved.getTime());

        const createdWithMonth = createComingSoonEquipmentItem('epic', false, futureMonth);
        assert.equal(createdWithMonth.releaseMonth, futureMonth);
        const createdWithInvalid = createComingSoonEquipmentItem('epic', false, 'bad-month');
        assert.equal('releaseMonth' in createdWithInvalid, false);
    });

    test('getUpcomingReleaseMonths caps options at 6 and rolls to next month on or after release day', () => {
        const releaseDay = eventPassBaseScheduleData.dateStart;
        const refYear = new Date().getUTCFullYear() + 1;

        const beforeRelease = new Date(Date.UTC(refYear, 0, Math.max(1, releaseDay - 1)));
        const monthsBefore = getUpcomingReleaseMonths(beforeRelease, 6, releaseDay);
        assert.equal(monthsBefore.length, 6);
        assert.equal(monthsBefore[0], `${refYear}-01`);
        assert.equal(monthsBefore[5], `${refYear}-06`);

        const onRelease = new Date(Date.UTC(refYear, 0, releaseDay));
        const monthsOn = getUpcomingReleaseMonths(onRelease, 6, releaseDay);
        assert.equal(monthsOn.length, 6);
        assert.equal(monthsOn[0], `${refYear}-02`);
        assert.equal(monthsOn[5], `${refYear}-07`);
    });
});
