import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ASSET_VERSIONS } from '../../js/data/assetVersionsData.js';
import { getImage } from '../../js/utils/imageManager.js';

describe('Image Manager & Asset Normalization Suite', () => {
    it('normalizes unrooted relative asset paths to root-relative paths', () => {
        const markupRoot = getImage('assets/sample_asset.png');
        assert.match(markupRoot, /src="\/assets\/sample_asset/);
        assert.doesNotMatch(markupRoot, /src="assets\/sample_asset/);

        const markupSubfolder = getImage('assets/nested/sample_icon.png');
        assert.match(markupSubfolder, /src="\/assets\/nested\/sample_icon-200\.webp/);
        assert.doesNotMatch(markupSubfolder, /src="assets\/nested\/sample_icon/);
    });

    it('preserves already root-relative asset paths', () => {
        const markup = getImage('/assets/nested/sample_icon.png');
        assert.match(markup, /src="\/assets\/nested\/sample_icon-200\.webp/);
    });

    it('preserves external HTTP and HTTPS URLs', () => {
        const externalUrl = 'https://api-assets.clashofclans.com/leaguetiers/125/yyYo5DUFeFBZvmMEQh0ZxvG-1sUOZ_S3kDMB7RllXX0.png';
        const markup = getImage(externalUrl, 'custom-class', 'standard', 'League Icon');

        assert.match(markup, new RegExp(`src="${externalUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
        assert.match(markup, /class="custom-class"/);
        assert.match(markup, /alt="League Icon"/);
    });

    it('generates responsive picture markup with manifest cache-busting for subfolder assets', () => {
        const equipEntry = Object.entries(ASSET_VERSIONS).find(([key]) => /^\/assets\/equipment\//.test(key));
        assert.ok(equipEntry, 'expected at least one equipment asset in ASSET_VERSIONS');
        const [assetBase, assetHash] = equipEntry;

        const equipMarkup = getImage(`${assetBase.slice(1)}.png`, 'equip-img', 'thumbnail', 'Equipment Icon');

        assert.match(equipMarkup, /<picture\b/);
        assert.match(equipMarkup, /type="image\/avif"/);
        assert.match(equipMarkup, /type="image\/webp"/);
        assert.ok(equipMarkup.includes(`${assetBase}-100.avif?v=${assetHash}`));
        assert.ok(equipMarkup.includes(`${assetBase}-100.webp?v=${assetHash}`));
    });

    it('escapes special characters in alt text, class names, and attributes', () => {
        const markup = getImage('assets/sample_asset.png', 'class"onload="alert(1)', 'standard', '<img onerror="alert(1)">');

        assert.doesNotMatch(markup, /onload="alert/);
        assert.doesNotMatch(markup, /<img onerror=/);
        assert.match(markup, /&lt;img onerror=&quot;alert\(1\)&quot;&gt;/);
    });

    it('renders standalone img tags for pre-compiled emote WebPs and runtime blob URLs', () => {
        const emoteEntry = Object.entries(ASSET_VERSIONS).find(([key]) => key.startsWith('/assets/avatars/emotes/'));
        assert.ok(emoteEntry, 'expected at least one emote asset in ASSET_VERSIONS');
        const [emoteBase, emoteHash] = emoteEntry;

        const emoteMarkup = getImage(`${emoteBase.slice(1)}-100-static.webp`, 'avatar-img', 'thumbnail', 'Emote');
        assert.doesNotMatch(emoteMarkup, /<picture/);
        assert.ok(emoteMarkup.includes(`src="${emoteBase}-100-static.webp?v=${emoteHash}"`));

        const blobUrl = 'blob:https://clashcalc.com/12345678-1234-1234-1234-123456789abc';
        const blobMarkup = getImage(blobUrl, 'avatar-img', 'thumbnail', 'Animated Emote');
        assert.doesNotMatch(blobMarkup, /<picture/);
        assert.ok(blobMarkup.includes(`src="${blobUrl}"`));
    });

    it('returns empty string for empty, null, undefined, or data URI inputs', () => {
        assert.equal(getImage(''), '');
        assert.equal(getImage(null), '');
        assert.equal(getImage(undefined), '');
        assert.equal(getImage('data:image/png;base64,iVBORw0KGgo='), '');
    });
});
