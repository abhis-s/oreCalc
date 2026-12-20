import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { APP_LEGAL_ROUTES, APP_ROUTES } from '../../js/data/appRoutesData.js';
import { SUPPORTED_LANGUAGES } from '../../js/data/languagesData.js';
import { buildLocalizedRouteHref, isLegalRoute } from '../../js/core/languageRouter.js';

describe('Legal route accessibility and localization invariants', () => {
    it('recognizes every registered legal route across all available languages', () => {
        assert.ok(APP_LEGAL_ROUTES.length > 0, 'APP_LEGAL_ROUTES must define at least one legal route');
        assert.ok(SUPPORTED_LANGUAGES.length > 0, 'SUPPORTED_LANGUAGES must define at least one language');

        for (const legalRoute of APP_LEGAL_ROUTES) {
            const candidateLangs = new Set([
                ...SUPPORTED_LANGUAGES,
                ...legalRoute.supportedLanguages
            ]);

            for (const lang of candidateLangs) {
                const href = buildLocalizedRouteHref(legalRoute.path, { lang, preserveTag: false });
                const expectedHref = legalRoute.supportedLanguages.includes(lang) && lang !== 'en'
                    ? `/${lang}${legalRoute.path}`
                    : legalRoute.path;

                assert.equal(
                    href,
                    expectedHref,
                    `Expected ${legalRoute.path} for language "${lang}" to resolve to ${expectedHref}`
                );
                assert.equal(
                    isLegalRoute(href),
                    true,
                    `Expected legal route ${href} to remain exempt from blocking overlays`
                );
                assert.equal(
                    isLegalRoute(`${href}?from=ban`),
                    true,
                    `Expected legal route ${href} with query params to remain exempt from blocking overlays`
                );
            }
        }
    });

    it('never classifies registered application routes as legal routes across supported languages', () => {
        assert.ok(APP_ROUTES.length > 0, 'APP_ROUTES must define at least one app route');

        for (const appRoute of APP_ROUTES) {
            for (const lang of SUPPORTED_LANGUAGES) {
                const href = buildLocalizedRouteHref(appRoute.path, { lang, preserveTag: false });
                assert.equal(
                    isLegalRoute(href),
                    false,
                    `Expected app route ${href} not to be classified as a legal route`
                );
            }
        }
    });

    it('returns false for empty or malformed inputs', () => {
        assert.equal(isLegalRoute(''), false);
        assert.equal(isLegalRoute(null), false);
        assert.equal(isLegalRoute(undefined), false);
    });
});
