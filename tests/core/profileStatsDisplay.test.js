import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { renderProfileStatsHtml } from '../../js/components/common/profileStatsDisplay.js';

describe('Profile Stats Display Suite', () => {
    test('renders non-maxed ore rows with optional subtext and footer', () => {
        const html = renderProfileStatsHtml({
            overall: {
                label: 'Overall',
                percentage: 50
            },
            ores: [
                {
                    type: 'shiny',
                    label: 'Shiny Ore',
                    icon: 'assets/shiny_ore.png',
                    percentage: 40,
                    storagePct: 75,
                    subtextHtml: '<span>12 days left</span>'
                },
                {
                    type: 'glowy',
                    label: 'Glowy Ore',
                    icon: 'assets/glowy_ore.png',
                    percentage: 80,
                    storagePct: 0
                }
            ],
            footerHtml: '<div>Sync Notice</div>'
        });

        assert.ok(!html.includes('fully-maxed'));
        assert.ok(html.includes('data-ore="shiny"'));
        assert.ok(html.includes('data-ore="glowy"'));
        assert.ok(html.includes('12 days left'));
        assert.ok(html.includes('Sync Notice'));
    });

    test('handles maxed progress state by hiding ore rows and applying fully-maxed styling', () => {
        const html = renderProfileStatsHtml({
            overall: {
                label: 'Overall Progress',
                percentage: 100,
                isMaxed: true
            },
            ores: [
                {
                    type: 'shiny',
                    label: 'Shiny Ore',
                    icon: 'assets/shiny_ore.png',
                    percentage: 100
                }
            ]
        });

        assert.ok(html.includes('home-profile-overall-progress fully-maxed'));
        assert.ok(html.includes('maxed-fill'));
        assert.ok(!html.includes('home-profile-stats-row'));
        assert.ok(!html.includes('data-ore="shiny"'));
    });

    test('escapes labels and alt attributes to prevent XSS injection', () => {
        const html = renderProfileStatsHtml({
            overall: {
                label: '<script>alert("hack")</script>',
                icon: 'assets/ore.png',
                percentage: 10
            },
            ores: [
                {
                    type: 'shiny',
                    label: '<b>Bold</b>',
                    alt: '" onclick="evil()',
                    icon: 'assets/shiny.png',
                    percentage: 20
                }
            ]
        });

        assert.ok(!html.includes('<script>alert("hack")</script>'));
        assert.ok(html.includes('&lt;script&gt;alert(&quot;hack&quot;)&lt;/script&gt;'));
        assert.ok(!html.includes('<b>Bold</b>'));
        assert.ok(html.includes('&lt;b&gt;Bold&lt;/b&gt;'));
        assert.ok(!html.includes('" onclick="evil()'));
        assert.ok(html.includes('&quot; onclick=&quot;evil()'));
    });
});
