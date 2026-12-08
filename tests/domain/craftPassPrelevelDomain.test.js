import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
    isEligibleForCraftPassPrelevel,
    getCraftPassPrelevelUpdates
} from '../../js/domain/equipment/craftPassPrelevelDomain.js';
import { createComingSoonEquipmentItem } from '../../js/domain/equipment/comingSoonEquipmentDomain.js';
import { getDefaultEquipmentUnlockLevel } from '../../js/domain/income/heroJourneyResolution.js';

describe('Craft Pass Pre-Level Domain Suite', () => {
    describe('isEligibleForCraftPassPrelevel', () => {
        test('qualifies unowned Blizzard Axe while unreleased (2026-12 and 2027-01+) and enforces 2027-01 releaseMonth cutoff once released', () => {
            const state = { playerProfile: null };
            const janStart = new Date(Date.UTC(2027, 0, 9, 0, 0, 0));
            const janEnd = new Date(Date.UTC(2027, 0, 31, 23, 59, 59));
            assert.equal(isEligibleForCraftPassPrelevel('blizzardAxe', 'legendary', state, '2026-12'), true);
            assert.equal(isEligibleForCraftPassPrelevel('Blizzard Axe', 'legendary', state, janStart), true);
            assert.equal(isEligibleForCraftPassPrelevel('blizzardAxe', 'legendary', state, janEnd), true);
            assert.equal(isEligibleForCraftPassPrelevel('blizzardAxe', 'legendary', state, '2027-05'), true);

            const releasedRegistry = {
                royalChampion: {
                    equipment: [{ key: 'blizzardAxe', name: 'Blizzard Axe', type: 'Legendary', releaseMonth: '2027-01', isUnreleased: false }]
                }
            };
            const febFirst = new Date(Date.UTC(2027, 1, 1, 0, 0, 0));
            assert.equal(isEligibleForCraftPassPrelevel('blizzardAxe', 'legendary', state, janEnd, releasedRegistry), true);
            assert.equal(isEligibleForCraftPassPrelevel('blizzardAxe', 'legendary', state, febFirst, releasedRegistry), false);
            assert.equal(isEligibleForCraftPassPrelevel('blizzardAxe', 'legendary', state, '2027-02', releasedRegistry), false);
        });

        test('disqualifies Blizzard Axe when already owned by the player', () => {
            const state = {
                playerProfile: {
                    ownedEquipment: ['Blizzard Axe']
                }
            };
            assert.equal(isEligibleForCraftPassPrelevel('blizzardAxe', 'legendary', state, '2026-12'), false);
        });

        test('qualifies unowned custom Coming Soon equipment when rarity is legendary regardless of date', () => {
            const state = { playerProfile: null };
            assert.equal(isEligibleForCraftPassPrelevel('comingSoon', 'legendary', state, '2026-12'), true);
            assert.equal(isEligibleForCraftPassPrelevel('comingSoon', 'legendary', state, '2028-05'), true);
        });

        test('disqualifies custom Coming Soon equipment when rarity is common or epic', () => {
            const state = { playerProfile: null };
            assert.equal(isEligibleForCraftPassPrelevel('comingSoon', 'epic', state, '2026-12'), false);
            assert.equal(isEligibleForCraftPassPrelevel('comingSoon', 'common', state, '2026-12'), false);
        });

        test('disqualifies released live non-legendary equipment even if unowned', () => {
            const state = {
                playerProfile: {
                    ownedEquipment: []
                }
            };
            assert.equal(isEligibleForCraftPassPrelevel('spikyBall', 'epic', state, '2026-12'), false);
            assert.equal(isEligibleForCraftPassPrelevel('giantGauntlet', 'epic', state, '2026-12'), false);
            assert.equal(isEligibleForCraftPassPrelevel('barbarianPuppet', 'common', state, '2026-12'), false);
        });

        test('applies releaseMonth window and isUnreleased rules generically across registered legendaries', () => {
            const state = { playerProfile: null };
            const mockHeroRegistry = {
                barbarianKing: {
                    equipment: [
                        { key: 'futureLegendary', name: 'Future Legendary', type: 'legendary', releaseMonth: '2027-04', isUnreleased: true },
                        { key: 'aprilLegendary', name: 'April Legendary', type: 'legendary', releaseMonth: '2027-04' },
                        { key: 'undatedLegendary', name: 'Undated Legendary', type: 'legendary' }
                    ]
                },
                royalChampion: {
                    equipment: [
                        { key: 'futureEpic', name: 'Future Epic', type: 'epic', releaseMonth: '2027-04', isUnreleased: true }
                    ]
                }
            };

            assert.equal(isEligibleForCraftPassPrelevel('futureLegendary', 'legendary', state, '2026-12', mockHeroRegistry), true);
            assert.equal(isEligibleForCraftPassPrelevel('futureLegendary', 'legendary', state, '2028-05', mockHeroRegistry), true);
            assert.equal(isEligibleForCraftPassPrelevel('aprilLegendary', 'legendary', state, '2027-03', mockHeroRegistry), true);
            assert.equal(isEligibleForCraftPassPrelevel('aprilLegendary', 'legendary', state, '2027-04', mockHeroRegistry), true);
            assert.equal(isEligibleForCraftPassPrelevel('aprilLegendary', 'legendary', state, '2027-05', mockHeroRegistry), false);
            assert.equal(isEligibleForCraftPassPrelevel('undatedLegendary', 'legendary', state, '2026-12', mockHeroRegistry), false);
            assert.equal(isEligibleForCraftPassPrelevel('futureEpic', 'epic', state, '2026-12', mockHeroRegistry), false);
        });
    });

    describe('getCraftPassPrelevelUpdates', () => {
        test('computes Level 15 updates for unowned Blizzard Axe and Coming Soon Legendary without mutating input', () => {
            const heroesState = {
                barbarianKing: {
                    equipment: {
                        blizzardAxe: { level: 1, checked: false },
                        comingSoon: { level: 1, checked: true, type: 'Legendary' }
                    }
                }
            };
            const appState = { playerProfile: null };

            const updates = getCraftPassPrelevelUpdates(heroesState, true, appState, '2026-12');

            assert.deepEqual(updates, [
                { heroKey: 'barbarianKing', equipKey: 'blizzardAxe', nextLevel: 15 },
                { heroKey: 'barbarianKing', equipKey: 'comingSoon', nextLevel: 15 }
            ]);
            // Pure: input state is never mutated
            assert.equal(heroesState.barbarianKing.equipment.blizzardAxe.level, 1);
            assert.equal(heroesState.barbarianKing.equipment.comingSoon.level, 1);
        });

        test('resets only Level 15 pre-leveled items back to Level 1 when Craft Pass is disabled and preserves manual levels', () => {
            const heroesState = {
                barbarianKing: {
                    equipment: {
                        blizzardAxe: { level: 15, checked: false },
                        comingSoon: { level: 22, checked: true, type: 'legendary' }
                    }
                }
            };
            const appState = { playerProfile: null };

            // Enabling does not lower manual level 22
            assert.deepEqual(getCraftPassPrelevelUpdates(heroesState, true, appState, '2026-12'), []);

            // Disabling resets level 15 back to 1 but preserves manual level 22
            assert.deepEqual(getCraftPassPrelevelUpdates(heroesState, false, appState, '2026-12'), [
                { heroKey: 'barbarianKing', equipKey: 'blizzardAxe', nextLevel: 1 }
            ]);
        });

        test('strictly never emits updates for owned equipment during Craft Pass state changes', () => {
            const heroesState = {
                barbarianKing: {
                    equipment: {
                        blizzardAxe: { level: 23, checked: true }
                    }
                }
            };
            const appState = {
                playerProfile: {
                    ownedEquipment: ['Blizzard Axe']
                }
            };

            assert.deepEqual(getCraftPassPrelevelUpdates(heroesState, true, appState, '2026-12'), []);
            assert.deepEqual(getCraftPassPrelevelUpdates(heroesState, false, appState, '2026-12'), []);
        });

        test('updates official isUnreleased and releaseMonth-active legendary equipment across month boundaries', () => {
            const mockHeroRegistry = {
                barbarianKing: {
                    equipment: [
                        { key: 'blizzardAxe', name: 'Blizzard Axe', type: 'legendary', releaseMonth: '2026-12' },
                        { key: 'aprilLegendary', name: 'April Legendary', type: 'legendary', releaseMonth: '2027-04' },
                        { key: 'futureLegendary', name: 'Future Legendary', type: 'legendary', releaseMonth: '2027-08', isUnreleased: true }
                    ]
                },
                royalChampion: {
                    equipment: [
                        { key: 'futureEpic', name: 'Future Epic', type: 'epic', releaseMonth: '2027-04', isUnreleased: true }
                    ]
                }
            };
            const heroesState = {
                barbarianKing: {
                    equipment: {
                        blizzardAxe: { level: 1, checked: false },
                        aprilLegendary: { level: 1, checked: false },
                        futureLegendary: { level: 1, checked: false },
                        comingSoon: { level: 1, checked: true, type: 'legendary' }
                    }
                },
                royalChampion: {
                    equipment: {
                        futureEpic: { level: 1, checked: false }
                    }
                }
            };
            const appState = { playerProfile: null };

            assert.deepEqual(getCraftPassPrelevelUpdates(heroesState, true, appState, '2026-12', mockHeroRegistry), [
                { heroKey: 'barbarianKing', equipKey: 'blizzardAxe', nextLevel: 15 },
                { heroKey: 'barbarianKing', equipKey: 'aprilLegendary', nextLevel: 15 },
                { heroKey: 'barbarianKing', equipKey: 'futureLegendary', nextLevel: 15 },
                { heroKey: 'barbarianKing', equipKey: 'comingSoon', nextLevel: 15 }
            ]);

            assert.deepEqual(getCraftPassPrelevelUpdates(heroesState, true, appState, '2027-04', mockHeroRegistry), [
                { heroKey: 'barbarianKing', equipKey: 'aprilLegendary', nextLevel: 15 },
                { heroKey: 'barbarianKing', equipKey: 'futureLegendary', nextLevel: 15 },
                { heroKey: 'barbarianKing', equipKey: 'comingSoon', nextLevel: 15 }
            ]);

            assert.deepEqual(getCraftPassPrelevelUpdates(heroesState, true, appState, '2027-05', mockHeroRegistry), [
                { heroKey: 'barbarianKing', equipKey: 'futureLegendary', nextLevel: 15 },
                { heroKey: 'barbarianKing', equipKey: 'comingSoon', nextLevel: 15 }
            ]);
        });
    });

    describe('createComingSoonEquipmentItem with Craft Pass integration', () => {
        test('creates Legendary item at Level 15 when Craft Pass is bought', () => {
            const item = createComingSoonEquipmentItem('legendary', true);
            assert.equal(item.level, 15);
            assert.equal(item.type, 'legendary');
            assert.equal(item.isCustom, true);
        });

        test('creates Legendary item at Level 1 when Craft Pass is not bought', () => {
            const item = createComingSoonEquipmentItem('legendary', false);
            assert.equal(item.level, 1);
            assert.equal(item.type, 'legendary');
        });

        test('creates Epic and Common items at Level 1 regardless of Craft Pass state', () => {
            const epicItem = createComingSoonEquipmentItem('epic', true);
            assert.equal(epicItem.level, 1);
            assert.equal(epicItem.type, 'epic');

            const commonItem = createComingSoonEquipmentItem('common', true);
            assert.equal(commonItem.level, 1);
            assert.equal(commonItem.type, 'common');
        });

        test('getDefaultEquipmentUnlockLevel does not apply Craft Pass prelevel to comingSoon or epic items', () => {
            const stateWithCraftPass = {
                playerProfile: null,
                income: { craftPass: { craftPass: true } },
                heroes: {
                    barbarianKing: {
                        equipment: {
                            comingSoon: { level: 1, type: 'common', isCustom: true }
                        }
                    }
                }
            };
            assert.equal(getDefaultEquipmentUnlockLevel('barbarianKing', 'comingSoon', stateWithCraftPass), 1);
            assert.equal(getDefaultEquipmentUnlockLevel('barbarianKing', 'Giant Gauntlet', stateWithCraftPass), 1);
        });
    });
});
