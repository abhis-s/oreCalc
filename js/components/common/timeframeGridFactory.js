import { ORE_TYPES } from '../../core/constants.js';
import { translate } from '../../i18n/translator.js';

/**
 * Normalizes a timeframe row descriptor into canonical `{ key, labelKey }` fields.
 * @param {string | { key: string, labelKey?: string }} entry
 * @returns {{ key: string, labelKey: string }}
 */
function normalizeTimeframeEntry(entry) {
    if (typeof entry === 'string') {
        return { key: entry, labelKey: `time.${entry}` };
    }
    const key = entry?.key || '';
    const labelKey = entry?.labelKey || `time.${key}`;
    return { key, labelKey };
}

function createTimeframeGrid(timeframes, idPrefix) {
    const container = document.createElement('div');
    container.className = 'four-col-grid generated';

    timeframes.forEach(entry => {
        const { key, labelKey } = normalizeTimeframeEntry(entry);
        const row = document.createElement('div');
        row.className = 'grid-row';

        const label = document.createElement('div');
        label.className = 'grid-label';
        label.dataset.timeframeKey = key;
        label.dataset.i18n = labelKey;
        label.textContent = translate(labelKey);
        row.appendChild(label);

        ORE_TYPES.forEach(ore => {
            const valDisplay = document.createElement('div');
            valDisplay.className = 'grid-value-display';

            const span = document.createElement('span');
            const timeframeKebab = String(key).replace(/[A-Z]/g, m => `-${m.toLowerCase()}`);
            span.id = `inc-${idPrefix}-${ore}-${timeframeKebab}-value`;
            span.className = 'calculated';
            valDisplay.appendChild(span);

            valDisplay.appendChild(document.createTextNode(' '));

            const img = document.createElement('clashcalc-assets-image');
            img.setAttribute('src', `assets/${ore}_ore.png`);
            const capitalizedOre = ore.charAt(0).toUpperCase() + ore.slice(1);
            img.setAttribute('alt', `${capitalizedOre} Ore`);
            img.dataset.i18nAlt = `entities.ores.${ore}`;
            img.setAttribute('class', 'ore-image');
            valDisplay.appendChild(img);

            row.appendChild(valDisplay);
        });

        container.appendChild(row);
    });

    return container;
}

/**
 * Injects a generated 4-column timeframe grid into an income card wrapper element.
 * @param {string} containerId - Target DOM element ID.
 * @param {Array<string | { key: string, labelKey?: string }>} timeframes - List of timeframe keys or `{ key, labelKey }` descriptors.
 * @param {string} idPrefix - ID prefix for child value elements.
 */
export function populateTimeframeGrid(containerId, timeframes, idPrefix) {
    const containerEl = document.getElementById(containerId);
    if (!containerEl) return;

    let wrapper = containerEl.querySelector('.timeframe-income');
    if (!wrapper) {
        wrapper = document.createElement('div');
        wrapper.className = 'timeframe-income';
        containerEl.appendChild(wrapper);
    }

    const existing = wrapper.querySelectorAll('.four-col-grid.generated');
    existing.forEach(el => el.remove());

    const grid = createTimeframeGrid(timeframes, idPrefix);
    wrapper.appendChild(grid);
}

/**
 * Updates the localized label of an existing timeframe grid row when changed.
 * @param {string} containerId - Target card container ID.
 * @param {string} key - Timeframe row key matching `data-timeframe-key`.
 * @param {string} labelKey - Canonical i18n translation key for the row label.
 */
export function setTimeframeRowLabel(containerId, key, labelKey) {
    const containerEl = document.getElementById(containerId);
    const label = /** @type {HTMLElement | null} */ (containerEl?.querySelector(`.grid-label[data-timeframe-key="${key}"]`));
    if (!label) return;

    const nextText = translate(labelKey);
    if (label.dataset.i18n !== labelKey) {
        label.dataset.i18n = labelKey;
    }
    if (label.textContent !== nextText) {
        label.textContent = nextText;
    }
}
