import test from 'node:test';
import assert from 'node:assert/strict';
import {
    renderSteppedSliderHtml,
    renderSliderTicksHtml
} from '../../js/components/common/steppedSlider.js';

test('renderSliderTicksHtml - Edge cases and count verification', () => {
    assert.equal(renderSliderTicksHtml(1, 1), '');
    assert.equal(renderSliderTicksHtml(5, 2), '');
    assert.equal(renderSliderTicksHtml(1, 0), '');

    const fiveTicks = renderSliderTicksHtml(1, 5);
    const tickMatches = fiveTicks.match(/class="calc-slider-tick"/g) || [];
    assert.equal(tickMatches.length, 5);
    assert.ok(fiveTicks.includes('aria-hidden="true"'));

    const sixteenTicks = renderSliderTicksHtml(1, 16);
    const sixteenMatches = sixteenTicks.match(/class="calc-slider-tick"/g) || [];
    assert.equal(sixteenMatches.length, 16);

    // Wide range safety guard (e.g. 0 to 2000)
    const wideTicks = renderSliderTicksHtml(0, 100);
    assert.equal(wideTicks, '');
});

test('renderSteppedSliderHtml - Renders container, input, and ticks accurately', () => {
    const html = renderSteppedSliderHtml({
        min: 1,
        max: 5,
        value: 3,
        id: 'test-slider',
        className: 'test-slider-class',
        wrapClassName: 'test-wrap-class',
        dataAttributes: {
            defenseKey: 'monolith',
            action: 'level-change'
        },
        ariaLabel: 'Monolith Level',
        withTicks: true
    });

    assert.ok(html.includes('class="calc-stepped-slider test-wrap-class"'));
    assert.ok(html.includes('id="test-slider"'));
    assert.ok(html.includes('class="calc-slider test-slider-class"'));
    assert.ok(html.includes('min="1"'));
    assert.ok(html.includes('max="5"'));
    assert.ok(html.includes('value="3"'));
    assert.ok(html.includes('data-defense-key="monolith"'));
    assert.ok(html.includes('data-action="level-change"'));
    assert.ok(html.includes('aria-label="Monolith Level"'));
    assert.ok(html.includes('class="calc-slider-ticks"'));

    const ticks = html.match(/class="calc-slider-tick"/g) || [];
    assert.equal(ticks.length, 5);
});

test('renderSteppedSliderHtml - Value clamping and disabled state', () => {
    const clampedUnder = renderSteppedSliderHtml({ min: 5, max: 10, value: 2 });
    assert.ok(clampedUnder.includes('value="5"'));

    const clampedOver = renderSteppedSliderHtml({ min: 1, max: 10, value: 15 });
    assert.ok(clampedOver.includes('value="10"'));

    const disabledHtml = renderSteppedSliderHtml({ min: 1, max: 5, value: 1, disabled: true });
    assert.ok(disabledHtml.includes('disabled'));

    const withoutTicksHtml = renderSteppedSliderHtml({ min: 1, max: 5, value: 1, withTicks: false });
    assert.ok(!withoutTicksHtml.includes('calc-slider-ticks'));
});

test('renderSliderTicksHtml and renderSteppedSliderHtml - maxAllowed disables steps beyond limit', () => {
    // 1. renderSliderTicksHtml with maxAllowed = 10 on range 1 to 16
    const ticksHtml = renderSliderTicksHtml(1, 16, 10);
    const allTicks = ticksHtml.match(/class="calc-slider-tick/g) || [];
    const disabledTicks = ticksHtml.match(/class="calc-slider-tick is-disabled"/g) || [];

    assert.equal(allTicks.length, 16);
    assert.equal(disabledTicks.length, 6);

    // 2. renderSteppedSliderHtml with maxAllowed = 10 on range 1 to 16
    const sliderHtml = renderSteppedSliderHtml({
        min: 1,
        max: 16,
        value: 12,
        maxAllowed: 10,
        id: 'full-size-slider',
        withTicks: true
    });

    assert.ok(sliderHtml.includes('min="1"'));
    assert.ok(sliderHtml.includes('max="16"'));
    assert.ok(sliderHtml.includes('value="10"'));
    assert.ok(sliderHtml.includes('data-max-allowed="10"'));
    assert.ok(sliderHtml.includes('has-disabled-steps'));
    assert.ok(sliderHtml.includes('calc-slider-locked-track'));
    assert.ok(sliderHtml.includes('--slider-locked-ratio: 0.6000'));
    assert.ok(sliderHtml.includes('--slider-locked-start: 60.00%'));
});

test('renderSliderTicksHtml and renderSteppedSliderHtml - Supports custom discrete tickValues', () => {
    // Barbarian King discrete levels (1, 5, 10, ..., 110: 23 ticks)
    const heroLevels = [1];
    for (let lvl = 5; lvl <= 110; lvl += 5) heroLevels.push(lvl);
    assert.equal(heroLevels.length, 23);

    // TH14 limit = 80
    const ticksHtml = renderSliderTicksHtml(1, 110, 80, heroLevels);
    const allTicks = ticksHtml.match(/class="calc-slider-tick/g) || [];
    const disabledTicks = ticksHtml.match(/class="calc-slider-tick is-disabled"/g) || [];

    assert.equal(allTicks.length, 23);
    // Steps beyond 80: 85, 90, 95, 100, 105, 110 -> 6 disabled ticks
    assert.equal(disabledTicks.length, 6);

    const sliderHtml = renderSteppedSliderHtml({
        min: 1,
        max: 110,
        value: 75,
        maxAllowed: 80,
        tickValues: heroLevels,
        withTicks: true
    });
    assert.ok(sliderHtml.includes('calc-slider-ticks'));
    assert.equal((sliderHtml.match(/\bcalc-slider-tick\b/g) || []).length, 23);
});
