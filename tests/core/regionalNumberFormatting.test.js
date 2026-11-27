import test from 'node:test';
import assert from 'node:assert/strict';
import { formatFloat, formatNumber, formatCurrency } from '../../js/utils/numberFormatter.js';
import { state } from '../../js/core/state.js';

test('regionalNumberFormatting - Regional Formatting & Delimiter Suite', async (t) => {
    const originalLanguage = state.uiSettings?.language;

    t.afterEach(() => {
        if (!state.uiSettings) {
            state.uiSettings = {};
        }
        state.uiSettings.language = originalLanguage || 'en';
    });

    await t.test('formatNumber formats integers with thousands separator according to active language', () => {
        state.uiSettings = { language: 'en' };
        assert.equal(formatNumber(1092), '1,092');
        assert.equal(formatNumber(1234567), '1,234,567');
        assert.equal(formatNumber(500), '500');

        state.uiSettings = { language: 'de' };
        assert.equal(formatNumber(1092), '1.092');
        assert.equal(formatNumber(1234567), '1.234.567');
        assert.equal(formatNumber(500), '500');
    });

    await t.test('formatNumber formats decimals with regional decimal point according to active language', () => {
        state.uiSettings = { language: 'en' };
        assert.equal(formatNumber(37.5), '37.5');
        assert.equal(formatNumber(71.25), '71.25');

        state.uiSettings = { language: 'de' };
        assert.equal(formatNumber(37.5), '37,5');
        assert.equal(formatNumber(71.25), '71,25');
    });

    await t.test('formatCurrency formats currency amounts with two decimal places according to active language', () => {
        state.uiSettings = { language: 'en' };
        assert.equal(formatCurrency(1.99), '1.99');
        assert.equal(formatCurrency(12.5), '12.50');

        state.uiSettings = { language: 'de' };
        assert.equal(formatCurrency(1.99), '1,99');
        assert.equal(formatCurrency(12.5), '12,50');
    });

    await t.test('formatFloat formats decimal numbers with fixed precision and regional decimal point', () => {
        state.uiSettings = { language: 'en' };
        assert.equal(formatFloat(3.5, 1), '3.5');
        assert.equal(formatFloat(4, 1), '4.0');
        assert.equal(formatFloat(29.04, 1), '29.0');
        assert.equal(formatFloat(0, 1), '0.0');

        state.uiSettings = { language: 'de' };
        assert.equal(formatFloat(3.5, 1), '3,5');
        assert.equal(formatFloat(4, 1), '4,0');
        assert.equal(formatFloat(29.04, 1), '29,0');
        assert.equal(formatFloat(0, 1), '0,0');
    });
});
