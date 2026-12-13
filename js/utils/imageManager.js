/**
 * imageManager.js
 * Centralized utility for managing and rendering WebP/AVIF responsive images.
 * Provides a helper to generate HTML <picture> markup and defines the custom element <orecalc-assets-image>.
 */

import { escapeHTML } from './stringUtils.js';
import { ASSET_VERSIONS } from '../data/assetVersionsData.js';

/**
 * Appends a ?v=<hash> cache-busting query string when the asset exists in ASSET_VERSIONS.
 *
 * @param {string} url - Asset URL path.
 * @param {string} versionKey - Canonical base path without extension (e.g. "/assets/shiny_ore").
 * @returns {string}
 */
function appendAssetVersion(url, versionKey) {
    if (!Object.hasOwn(ASSET_VERSIONS, versionKey) || url.includes('?')) {
        return url;
    }
    return `${url}?v=${ASSET_VERSIONS[versionKey]}`;
}

/**
 * Returns the HTML <picture> markup for a given image source path.
 * Resolves standard (200px) and thumbnail (72px) versions for sub-folder assets.
 *
 * @param {string} src - The image path (e.g. "assets/equipment/barbarian_king/BK_rage_vial.png")
 * @param {string} className - Optional CSS class name to apply.
 * @param {string} size - The size tier: 'standard' or 'thumbnail'.
 * @param {string} alt - The alt text description.
 * @param {string|number|null} width - Optional width attribute.
 * @param {string|number|null} height - Optional height attribute.
 * @param {string} loading - The loading attribute ('lazy' or 'eager').
 * @param {string|null} fetchpriority - Optional fetchpriority attribute ('high', 'low', 'auto').
 * @returns {string} The HTML <picture> markup.
 */
export function getImage(src, className = '', size = 'standard', alt = '', width = null, height = null, loading = 'lazy', fetchpriority = null) {
    if (!src || typeof src !== 'string') return '';

    // Disallow data URIs completely
    if (src.startsWith('data:')) {
        return '';
    }

    const defaultDimension = size === 'thumbnail' ? '100' : '200';
    const imgWidth = escapeHTML(width || defaultDimension);
    const imgHeight = escapeHTML(height || defaultDimension);

    const loadingAttr = loading === 'eager' ? 'loading="eager"' : 'loading="lazy"';
    const priorityAttr = fetchpriority ? ` fetchpriority="${escapeHTML(fetchpriority)}"` : '';
    const safeAlt = escapeHTML(alt);
    const safeClass = escapeHTML(className);

    // Handle external URLs (HTTP / HTTPS) and runtime Blob object URLs
    if (src.startsWith('http://') || src.startsWith('https://') || src.startsWith('blob:')) {
        const safeSrc = escapeHTML(src);
        return `<img src="${safeSrc}" alt="${safeAlt}" class="${safeClass}" width="${imgWidth}" height="${imgHeight}" ${loadingAttr}${priorityAttr} decoding="async" draggable="false">`;
    }

    // Emote assets in assets/avatars/emotes/ are pre-compiled standalone animated and static WebP files
    if (src.includes('assets/avatars/emotes/')) {
        const cleanSrc = src.startsWith('/') ? src : `/${src}`;
        const versionKey = cleanSrc.replace(/-(?:100|200)(?:-static)?\.webp(?:\?.*)?$/, '');
        const safeSrc = escapeHTML(appendAssetVersion(cleanSrc, versionKey));
        return `<img src="${safeSrc}" alt="${safeAlt}" class="${safeClass}" width="${imgWidth}" height="${imgHeight}" ${loadingAttr}${priorityAttr} decoding="async" draggable="false">`;
    }

    let base = src.split('?')[0];
    if (base.endsWith('.png') || base.endsWith('.webp') || base.endsWith('.avif')) {
        base = base.substring(0, base.lastIndexOf('.'));
    }
    if (!base.startsWith('/')) {
        base = `/${base}`;
    }

    // Sub-folder assets (equipment, heroes, guardians, supercharge, etc.) are resized and get suffixes.
    // Top-level assets (like shiny_ore, crown, favicon) keep their original resolutions.
    const isSubfolderAsset = /assets\/[^/]+\//.test(base);

    const suffix = isSubfolderAsset ? (size === 'thumbnail' ? '-100' : '-200') : '';

    const avifUrl = escapeHTML(appendAssetVersion(`${base}${suffix}.avif`, base));
    const webpUrl = escapeHTML(appendAssetVersion(`${base}${suffix}.webp`, base));

    return `<picture class="${safeClass}">
        <source srcset="${avifUrl}" type="image/avif">
        <source srcset="${webpUrl}" type="image/webp">
        <img src="${webpUrl}" alt="${safeAlt}" class="${safeClass}" width="${imgWidth}" height="${imgHeight}" ${loadingAttr}${priorityAttr} decoding="async" draggable="false">
    </picture>`;
}

if (typeof HTMLElement !== 'undefined') {
    class OrecalcAssetsImage extends HTMLElement {
        static get observedAttributes() {
            return ['src', 'class', 'size', 'alt', 'width', 'height', 'loading', 'fetchpriority'];
        }

        get src() {
            return this.getAttribute('src');
        }

        set src(value) {
            this.setAttribute('src', value);
        }

        connectedCallback() {
            if (!this._hasRendered) {
                this.render();
            }
        }

        attributeChangedCallback(name, oldValue, newValue) {
            if (oldValue === newValue) return;
            if (!this.isConnected && !this._hasRendered) return;
            if (this._hasRendered) {
                const existingImg = this.querySelector('img');
                if (existingImg) {
                    if (name === 'class') {
                        const nextClass = newValue || '';
                        const existingPicture = this.querySelector('picture');
                        if (existingPicture) {
                            existingPicture.className = nextClass;
                        }
                        existingImg.className = nextClass;
                        return;
                    }
                    if (name === 'alt') {
                        existingImg.alt = newValue || '';
                        return;
                    }
                }
            }
            this.render();
        }

        render() {
            this._hasRendered = true;
            const src = this.getAttribute('src');
            const className = this.getAttribute('class') || '';
            const size = this.getAttribute('size') || 'standard';
            const alt = this.getAttribute('alt') || '';
            const width = this.getAttribute('width');
            const height = this.getAttribute('height');
            const loading = this.getAttribute('loading') || 'lazy';
            const fetchpriority = this.getAttribute('fetchpriority');

            if (!src) {
                this.replaceChildren();
                return;
            }

            this.innerHTML = getImage(src, className, size, alt, width, height, loading, fetchpriority);
        }
    }

    class ClashcalcAssetsImage extends OrecalcAssetsImage {}

    if (typeof customElements !== 'undefined') {
        if (!customElements.get('orecalc-assets-image')) {
            customElements.define('orecalc-assets-image', OrecalcAssetsImage);
        }
        if (!customElements.get('clashcalc-assets-image')) {
            customElements.define('clashcalc-assets-image', ClashcalcAssetsImage);
        }
    }
}
