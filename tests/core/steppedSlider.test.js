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
    assert.equal((fiveTicks.match(/<span\b/g) || []).length, 5);
    assert.ok(fiveTicks.includes('aria-hidden="true"'));

    const sixteenTicks = renderSliderTicksHtml(1, 16);
    assert.equal((sixteenTicks.match(/<span\b/g) || []).length, 16);

    // Wide range safety guard (e.g. 0 to 2000)
    const wideTicks = renderSliderTicksHtml(0, 100);
    assert.equal(wideTicks, '');
});

test('renderSteppedSliderHtml - Value clamping and disabled state', () => {
    const clampedUnder = renderSteppedSliderHtml({ min: 5, max: 10, value: 2 });
    assert.ok(clampedUnder.includes('value="5"'));

    const clampedOver = renderSteppedSliderHtml({ min: 1, max: 10, value: 15 });
    assert.ok(clampedOver.includes('value="10"'));

    const disabledHtml = renderSteppedSliderHtml({ min: 1, max: 5, value: 1, disabled: true });
    assert.ok(/\bdisabled\b/.test(disabledHtml));

    const withoutTicksHtml = renderSteppedSliderHtml({ min: 1, max: 5, value: 1, withTicks: false });
    assert.equal((withoutTicksHtml.match(/<span\b/g) || []).length, 0);
});

test('renderSliderTicksHtml and renderSteppedSliderHtml - maxAllowed disables steps beyond limit', () => {
    // 1. renderSliderTicksHtml with maxAllowed = 10 on range 1 to 16
    const ticksHtml = renderSliderTicksHtml(1, 16, 10);
    assert.equal((ticksHtml.match(/<span\b/g) || []).length, 16);
    assert.equal((ticksHtml.match(/\bis-disabled\b/g) || []).length, 6);

    // 2. renderSteppedSliderHtml with maxAllowed = 10 on range 1 to 16
    const sliderHtml = renderSteppedSliderHtml({
        min: 1,
        max: 16,
        value: 12,
        maxAllowed: 10,
        id: 'full-size-slider',
        withTicks: true
    });

    assert.ok(sliderHtml.includes('id="full-size-slider"'));
    assert.ok(sliderHtml.includes('min="1"'));
    assert.ok(sliderHtml.includes('max="16"'));
    assert.ok(sliderHtml.includes('value="10"'));
    assert.ok(sliderHtml.includes('data-max-allowed="10"'));
    const ratioMatch = sliderHtml.match(/--slider-locked-ratio:\s*([0-9.]+)/);
    assert.ok(ratioMatch, 'expected locked ratio custom property when maxAllowed < max');
    assert.equal(Number(ratioMatch[1]), 0.6);
});

test('renderSliderTicksHtml and renderSteppedSliderHtml - Supports custom discrete tickValues', () => {
    // Barbarian King discrete levels (1, 5, 10, ..., 110: 23 ticks)
    const heroLevels = [1];
    for (let lvl = 5; lvl <= 110; lvl += 5) heroLevels.push(lvl);
    assert.equal(heroLevels.length, 23);

    // TH14 limit = 80
    const ticksHtml = renderSliderTicksHtml(1, 110, 80, heroLevels);
    assert.equal((ticksHtml.match(/<span\b/g) || []).length, 23);
    // Steps beyond 80: 85, 90, 95, 100, 105, 110 -> 6 disabled ticks
    assert.equal((ticksHtml.match(/\bis-disabled\b/g) || []).length, 6);

    const sliderHtml = renderSteppedSliderHtml({
        min: 1,
        max: 110,
        value: 75,
        maxAllowed: 80,
        tickValues: heroLevels,
        withTicks: true
    });
    assert.ok(sliderHtml.includes('value="75"'));
    assert.ok(sliderHtml.includes('data-max-allowed="80"'));
    assert.equal((sliderHtml.match(/<span\b/g) || []).length, 23);
});
