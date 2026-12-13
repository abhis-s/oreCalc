import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { renderProfileHeaderHtml, getLeagueI18nKey } from '../../js/components/common/profileHeaderDisplay.js';
import { translate } from '../../js/i18n/translator.js';
import { applyProgressDelta } from '../../js/components/home/homeProfileAnimations.js';

describe('Profile Header Display Suite', () => {
    describe('getLeagueI18nKey', () => {
        test('resolves unranked key for null or missing league data', () => {
            assert.strictEqual(getLeagueI18nKey(null), 'entities.leagues.unranked');
            assert.strictEqual(getLeagueI18nKey({}), 'entities.leagues.unranked');
        });

        test('resolves canonical keys for standard league tiers', () => {
            assert.strictEqual(getLeagueI18nKey({ name: 'Unranked' }), 'entities.leagues.unranked');
            assert.strictEqual(getLeagueI18nKey({ name: 'Skeleton 1' }), 'entities.leagues.skeleton_1');
            assert.strictEqual(getLeagueI18nKey({ name: 'Archer 7' }), 'entities.leagues.archer_7');
            assert.strictEqual(getLeagueI18nKey({ name: 'Legend I' }), 'entities.leagues.legendI');
            assert.strictEqual(getLeagueI18nKey({ name: 'Legend II' }), 'entities.leagues.legendII');
        });
    });

    describe('renderProfileHeaderHtml', () => {
        test('escapes player name and tag against XSS injection', () => {
            const player = {
                name: '<script>alert(1)</script>',
                tag: '#<script>',
                townHallLevel: 16,
                clan: {
                    name: '<b>BadClan</b>',
                    badgeUrls: { small: '' }
                }
            };

            const html = renderProfileHeaderHtml({
                profile: player,
                isGuest: false,
                thLevel: 16
            });

            assert.ok(!html.includes('<script>alert(1)</script>'));
            assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
            assert.ok(html.includes('&lt;b&gt;BadClan&lt;/b&gt;'));
        });

        test('renders mandatory connect profile button for guest users', () => {
            const htmlGuest = renderProfileHeaderHtml({
                profile: null,
                isGuest: true
            });
            assert.ok(htmlGuest.includes('unconnected-connect-btn'));
            assert.ok(htmlGuest.includes('name="plus"'));
            assert.ok(htmlGuest.includes(translate('views.home.profile.connectBtn')));

            const htmlDefaultTag = renderProfileHeaderHtml({
                profile: { tag: 'DEFAULT0', name: 'Guest' },
                isGuest: false
            });
            assert.ok(htmlDefaultTag.includes('unconnected-connect-btn'));
            assert.ok(htmlDefaultTag.includes('name="plus"'));
        });

        test('renders maxEquipment badge with placeholders for guest and live counts for connected player', () => {
            const guestHtml = renderProfileHeaderHtml({
                profile: null,
                isGuest: true,
                maxEquipment: true
            });
            assert.ok(guestHtml.includes('player-maxed-equip-mini'));
            assert.ok(guestHtml.includes('--/--'));

            const connectedHtml = renderProfileHeaderHtml({
                profile: { tag: '#ABC', name: 'Chief' },
                isGuest: false,
                maxEquipment: { current: 15, total: 32, prev: 14 }
            });
            assert.ok(connectedHtml.includes('player-maxed-equip-mini'));
            assert.ok(connectedHtml.includes('data-target-maxed="15"'));
            assert.ok(connectedHtml.includes('data-prev-maxed="14"'));
            assert.ok(connectedHtml.includes('data-total-equip="32"'));
            assert.ok(connectedHtml.includes('14/32'));
        });

        test('dynamically renders collapse chevron button based on hasCollapsibleStats', () => {
            const player = { tag: '#123', name: 'Chief' };

            const expandedHtml = renderProfileHeaderHtml({
                profile: player,
                isGuest: false,
                hasCollapsibleStats: true,
                isCollapsed: false
            });
            assert.ok(expandedHtml.includes('profile-collapse-toggle-btn'));
            assert.ok(expandedHtml.includes('name="chevron-up"'));
            assert.ok(expandedHtml.includes('aria-expanded="true"'));

            const collapsedHtml = renderProfileHeaderHtml({
                profile: player,
                isGuest: false,
                hasCollapsibleStats: true,
                isCollapsed: true
            });
            assert.ok(collapsedHtml.includes('profile-collapse-toggle-btn'));
            assert.ok(collapsedHtml.includes('name="chevron-down"'));
            assert.ok(collapsedHtml.includes('aria-expanded="false"'));

            const noStatsHtml = renderProfileHeaderHtml({
                profile: player,
                isGuest: false,
                hasCollapsibleStats: false
            });
            assert.ok(!noStatsHtml.includes('profile-collapse-toggle-btn'));

            const guestHtml = renderProfileHeaderHtml({
                profile: null,
                isGuest: true,
                hasCollapsibleStats: true
            });
            assert.ok(!guestHtml.includes('profile-collapse-toggle-btn'));
        });
    });

    describe('Profile Incremental Delta Guard', () => {
        test('applyProgressDelta returns false if container lacks home-profile-header', () => {
            const dummyContainer = {
                querySelector: () => null,
                classList: { toggle: () => {} }
            };
            const result = applyProgressDelta(
                /** @type {any} */ (dummyContainer),
                { overall: 50 },
                { overall: 60 },
                {},
                /** @type {any} */ ({})
            );
            assert.strictEqual(result, false);

            assert.strictEqual(applyProgressDelta(null, { overall: 50 }, { overall: 60 }, {}, /** @type {any} */ ({})), false);
        });
    });
});
