import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRelativeDateTime } from '../../js/utils/dateUtils.js';
import { formatInvoiceMonth } from '../../js/components/appSettings/settingsRunningCostsModal.js';
import { state } from '../../js/core/state.js';

test('dateFormatInvariants - Invoice & Relative Date Formatting Suite', async (t) => {
    const originalLanguage = state.uiSettings?.language;

    t.afterEach(() => {
        if (!state.uiSettings) {
            state.uiSettings = {};
        }
        state.uiSettings.language = originalLanguage || 'en';
    });

    await t.test('formatInvoiceMonth formats YYYY-MM with long textual month and year', () => {
        state.uiSettings = { language: 'en' };
        assert.equal(formatInvoiceMonth('2026-05'), 'May 2026');

        state.uiSettings = { language: 'de' };
        assert.equal(formatInvoiceMonth('2026-05'), 'Mai 2026');

        state.uiSettings = { language: 'tr' };
        assert.equal(formatInvoiceMonth('2026-05'), 'Mayıs 2026');

        state.uiSettings = { language: 'zh' };
        assert.equal(formatInvoiceMonth('2026-05'), '2026年5月');
    });

    await t.test('formatRelativeDateTime formats Today, Yesterday, and older dates cleanly across locales', () => {
        const refNow = new Date(2026, 10, 23, 14, 30, 0);
        const sameDay = new Date(2026, 10, 23, 9, 15, 0);
        const yesterday = new Date(2026, 10, 22, 23, 45, 0);
        const olderDate = new Date(2026, 10, 10, 16, 0, 0);

        assert.ok(formatRelativeDateTime(sameDay, 'en', refNow).startsWith('Today, '));
        assert.ok(formatRelativeDateTime(yesterday, 'en', refNow).startsWith('Yesterday, '));
        assert.ok(formatRelativeDateTime(sameDay, 'de', refNow).startsWith('Heute, '));
        assert.ok(formatRelativeDateTime(yesterday, 'de', refNow).startsWith('Gestern, '));
        assert.ok(formatRelativeDateTime(sameDay, 'tr', refNow).startsWith('Bugün, '));
        assert.ok(formatRelativeDateTime(yesterday, 'tr', refNow).startsWith('Dün, '));
        assert.ok(formatRelativeDateTime(sameDay, 'zh', refNow).startsWith('今天, '));
        assert.ok(formatRelativeDateTime(yesterday, 'zh', refNow).startsWith('昨天, '));

        const olderEn = formatRelativeDateTime(olderDate, 'en', refNow);
        assert.ok(!olderEn.includes('Today') && !olderEn.includes('Yesterday'));
        assert.ok(olderEn.includes('Nov'));
        assert.equal(formatRelativeDateTime(new Date('invalid'), 'en', refNow), '');
    });
});
