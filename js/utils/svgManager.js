/**
 * svgManager.js
 * Centralized helper for rendering external SVG sprite <use> markup and
 * registering <orecalc-assets-svg> / <clashcalc-assets-svg> custom elements.
 */

import { escapeHTML } from './stringUtils.js';
import { SVG_ICON_IDS } from '../data/svgIconIdsData.js';

const DEFAULT_VIEWBOX = '0 0 24 24';

const SVG_VIEWBOXES = {
    'github': '0 0 496 512',
    'bmc': '0 0 884 1279'
};

/**
 * Resolves the active SVG sprite sheet URL across bundled production builds,
 * injected window.__ENV__ metadata, and unbundled development servers.
 *
 * @returns {string} Root-relative sprite sheet URL.
 */
function resolveSpriteUrl() {
    const bundled = typeof globalThis !== 'undefined' ? globalThis.__SVG_SPRITE_URL__ : undefined;
    if (typeof bundled === 'string' && bundled.trim()) {
        return bundled.trim();
    }
    if (typeof window !== 'undefined' && typeof window.__ENV__?.SVG_SPRITE_URL === 'string' && window.__ENV__.SVG_SPRITE_URL.trim()) {
        return window.__ENV__.SVG_SPRITE_URL.trim();
    }
    return '/icons/sprite.svg';
}

/**
 * Returns the SVG markup for a given icon ID.
 * @param {string} id - The icon ID.
 * @param {string} [className=''] - Optional CSS class name.
 * @param {number|string} [height=24] - Optional height (default 24).
 * @param {number|string} [width=24] - Optional width (default 24).
 * @param {string} [fill='currentColor'] - Optional fill color (default currentColor).
 * @returns {string} The SVG string.
 */
export function getSVG(id, className = '', height = 24, width = 24, fill = 'currentColor') {
    if (!id) return '';
    const viewBox = SVG_VIEWBOXES[id] || DEFAULT_VIEWBOX;
    const safeClassName = escapeHTML(className);
    const safeHeight = escapeHTML(height);
    const safeWidth = escapeHTML(width);
    const safeFill = escapeHTML(fill);
    const safeHref = escapeHTML(`${resolveSpriteUrl()}#icon-${id}`);

    return `<svg class="${safeClassName}" height="${safeHeight}" width="${safeWidth}" viewBox="${viewBox}" fill="${safeFill}">
        <use href="${safeHref}"></use>
    </svg>`;
}

/**
 * Renders an external anchor link paired with the open-in-new sprite icon.
 * @param {string} url - Destination URL.
 * @param {string} label - Visible anchor text.
 * @param {string} [className='theme-link'] - CSS class name(s) applied to the link.
 * @returns {string} External link HTML markup.
 */
export function renderExternalLinkHtml(url, label, className = 'theme-link') {
    const classAttr = className ? ` class="${escapeHTML(className)}"` : '';
    const safeHref = escapeHTML(`${resolveSpriteUrl()}#icon-open-in-new`);
    return `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer"${classAttr}>${escapeHTML(label)}<svg class="open-in-new-icon" viewBox="${DEFAULT_VIEWBOX}"><use href="${safeHref}"></use></svg></a>`;
}

/**
 * Checks whether an SVG symbol exists in the canonical sprite registry or current document DOM.
 * @param {string} id - The symbol ID to inspect (with or without 'icon-' prefix or leading '#').
 * @returns {boolean} True if the icon is available.
 */
export function symbolExists(id) {
    if (!id) return false;
    const clean = id.startsWith('#') ? id.slice(1) : id;
    const iconName = clean.startsWith('icon-') ? clean.slice(5) : clean;
    if (SVG_ICON_IDS.has(iconName)) {
        return true;
    }
    if (typeof document !== 'undefined') {
        return Boolean(document.getElementById(`icon-${iconName}`));
    }
    return false;
}

if (typeof HTMLElement !== 'undefined') {
    class OrecalcAssetsSvg extends HTMLElement {
        /** @type {string} */
        _renderedSvgKey = '';

        static get observedAttributes() {
            return ['name', 'height', 'width', 'fill'];
        }

        connectedCallback() {
            this.render();
        }

        /**
         * Re-renders only when an observed SVG attribute actually changes value.
         *
         * @param {string} _name
         * @param {string | null} oldValue
         * @param {string | null} newValue
         */
        attributeChangedCallback(_name, oldValue, newValue) {
            if (oldValue === newValue) return;
            this.render();
        }

        render() {
            const name = this.getAttribute('name');
            const height = this.getAttribute('height') || '24';
            const width = this.getAttribute('width') || '24';
            const fill = this.getAttribute('fill') || 'currentColor';

            if (!name) {
                this._renderedSvgKey = '';
                this.replaceChildren();
                return;
            }

            const renderKey = `${name}|${height}|${width}|${fill}|${resolveSpriteUrl()}`;
            if (this._renderedSvgKey === renderKey && this.firstElementChild) {
                return;
            }

            this._renderedSvgKey = renderKey;
            this.innerHTML = getSVG(name, '', height, width, fill);
        }
    }

    class ClashcalcAssetsSvg extends OrecalcAssetsSvg {}

    if (typeof customElements !== 'undefined') {
        if (!customElements.get('orecalc-assets-svg')) {
            customElements.define('orecalc-assets-svg', OrecalcAssetsSvg);
        }
        if (!customElements.get('clashcalc-assets-svg')) {
            customElements.define('clashcalc-assets-svg', ClashcalcAssetsSvg);
        }
    }
}
