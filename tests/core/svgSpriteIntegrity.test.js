import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

import { SVG_ICON_IDS } from '../../js/data/svgIconIdsData.js';
import { getSVG, renderExternalLinkHtml, symbolExists } from '../../js/utils/svgManager.js';

const require = createRequire(import.meta.url);
const {
    loadIconRegistry,
    collectReferencedIcons,
    buildSvgSprite
} = require('../../scripts/build/iconSpriteBuilder.js');

describe('SVG Sprite Integrity, Registry Parity & Symbol Completeness Suite', () => {
    const projectRoot = process.cwd();

    test('icons/icons-registry.json keys are sorted alphabetically and build cleanly into an optimized sprite', () => {
        const registry = loadIconRegistry(projectRoot);
        const keys = Object.keys(registry);
        assert.ok(keys.length > 50);

        const sortedKeys = [...keys].sort((a, b) => a.localeCompare(b));
        assert.deepEqual(keys, sortedKeys, 'icons/icons-registry.json keys must remain sorted A-Z');

        const sprite = buildSvgSprite(projectRoot);
        assert.equal(sprite.iconIds.length, keys.length);
        assert.match(sprite.spriteFilename, /^sprite\.[0-9a-f]{8}\.svg$/);

        const definedSymbols = new Set(
            [...sprite.svgContent.matchAll(/<symbol id="icon-([a-zA-Z0-9_-]+)"/g)].map(m => m[1])
        );
        assert.deepEqual([...definedSymbols].sort(), sortedKeys);
    });

    test('every SVG icon referenced across codebase is defined in the generated sprite and zero unused symbols remain', () => {
        const sprite = buildSvgSprite(projectRoot);
        const definedSymbols = new Set(sprite.iconIds);
        const referencedIcons = collectReferencedIcons(projectRoot);

        const missingIcons = [];
        for (const [iconName, locations] of referencedIcons.entries()) {
            if (!definedSymbols.has(iconName)) {
                missingIcons.push({ iconName, locations });
            }
        }

        assert.strictEqual(
            missingIcons.length,
            0,
            `Missing SVG symbols in icons/icons-registry.json:\n${JSON.stringify(missingIcons, null, 2)}`
        );

        const unusedIcons = [];
        for (const definedId of definedSymbols) {
            if (!referencedIcons.has(definedId)) {
                unusedIcons.push(definedId);
            }
        }

        assert.strictEqual(
            unusedIcons.length,
            0,
            `Found unused SVG icons in icons/icons-registry.json:\n${JSON.stringify(unusedIcons, null, 2)}`
        );
    });

    test('partials/load-failure-screen.html uses self-contained inline <svg> paths with zero external or #icon- sprite dependencies', () => {
        const failureScreenPath = path.join(projectRoot, 'partials/load-failure-screen.html');
        assert.ok(fs.existsSync(failureScreenPath));

        const content = fs.readFileSync(failureScreenPath, 'utf8');
        assert.equal(/<use\b/i.test(content), false, 'load-failure-screen.html must not depend on external or hidden <use> sprites');
        assert.equal(/#icon-/i.test(content), false, 'load-failure-screen.html must not reference #icon- fragments');

        const inlineSvgs = [...content.matchAll(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi)];
        assert.ok(inlineSvgs.length > 0, 'load-failure-screen.html should render self-contained inline SVG icons');
        for (const [svgTag] of inlineSvgs) {
            assert.match(svgTag, /viewBox="0 0 24 24"/);
            assert.match(svgTag, /<path\s+d="/);
        }
    });

    test('js/data/svgIconIdsData.js and svgManager runtime helpers stay synchronized with icons/icons-registry.json', () => {
        const registry = loadIconRegistry(projectRoot);
        const registryIds = Object.keys(registry).sort();
        assert.deepEqual([...SVG_ICON_IDS].sort(), registryIds);

        assert.equal(symbolExists('settings'), true);
        assert.equal(symbolExists('#icon-user'), true);
        assert.equal(symbolExists('icon-bmc'), true);
        assert.equal(symbolExists('nonexistent-icon-id'), false);

        const bmcSvg = getSVG('bmc', 'brand-icon', 16, 16);
        assert.ok(bmcSvg.includes('viewBox="0 0 884 1279"'));
        assert.ok(bmcSvg.includes('/icons/sprite.svg#icon-bmc'));

        const settingsSvg = getSVG('settings', '', 20, 20);
        assert.ok(settingsSvg.includes('viewBox="0 0 24 24"'));
        assert.ok(settingsSvg.includes('/icons/sprite.svg#icon-settings'));

        const extLink = renderExternalLinkHtml('https://clashcalc.com', 'ClashCalc');
        assert.ok(extLink.includes('/icons/sprite.svg#icon-open-in-new'));
    });
});
