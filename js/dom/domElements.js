import { getAppSettingsDOMElements } from './appSettingsDom.js';
import { getEquipmentDOMElements } from './equipmentDom.js';
import { getIncomeDOMElements } from './incomeDom.js';
import { getNavigationDOMElements } from './navigationDom.js';
import { getPlannerDOMElements } from './plannerDom.js';
import { getPlayerDOMElements } from './playerDom.js';
import { populateOreContainer } from '../components/common/oreDisplayFactory.js';
import { populateTimeframeGrid } from '../components/common/timeframeGridFactory.js';
import { incomeData } from '../data/incomeSourceRegistry.js';

/**
 * Global cached DOM elements map.
 * @type {Record<string, any>}
 */
export const dom = {};

/**
 * Hydrates a `<template>` into its target container element, replacing the template node.
 * @param {Element | null} container - Target container holding the template.
 * @param {string} templateId - DOM ID of the `<template>` element.
 * @returns {boolean} True when template content was hydrated.
 */
export function hydrateTemplate(container, templateId) {
    const tpl = typeof document !== 'undefined' ? document.getElementById(templateId) : null;
    if (!container || !tpl || !('content' in tpl)) return false;
    container.replaceChildren(/** @type {HTMLTemplateElement} */ (tpl).content);
    return true;
}

/**
 * Populates dynamic structural placeholders and refreshes cached DOM references for a lazy tab.
 * @param {string} tabId - Canonical tab container ID (e.g. 'equipment-tab').
 */
export function hydrateTabDOMElements(tabId) {
    if (tabId === 'equipment-tab') {
        populateOreContainer('orecalc-equipment-results-card', {
            type: 'value',
            idFormat: (oreType) => `eq-${oreType}-ore-result`
        });
        populateOreContainer('orecalc-equipment-storage-card', {
            type: 'input',
            idFormat: (oreType) => `eq-${oreType}-ore-storage`
        });
        dom.equipment = getEquipmentDOMElements();
    } else if (tabId === 'income-tab') {
        for (const source of Object.values(incomeData)) {
            if (source.cardConfig && document.getElementById(source.cardConfig.containerId)) {
                populateTimeframeGrid(source.cardConfig.containerId, source.cardConfig.timeframes, source.cardConfig.idPrefix);
            }
        }
        dom.income = getIncomeDOMElements();
        dom.appSettings = getAppSettingsDOMElements();
    } else if (tabId === 'planner-tab') {
        dom.planner = getPlannerDOMElements();
    }
}

/**
 * Dynamically populates reusable ore displays and initializes global DOM element cache tree.
 */
export function initializeDOMElements() {
    populateOreContainer('orecalc-home-quantity-card', {
        type: 'value',
        idFormat: (oreType) => `home-result-quantity-${oreType}`
    });

    populateOreContainer('orecalc-home-time-card', {
        type: 'time',
        timeIdFormat: (oreType, unit) => `home-result-time-${oreType}-${unit}`,
        dateIdFormat: (oreType) => `home-result-date-${oreType}`
    });

    if (document.getElementById('orecalc-equipment-results-card')) {
        populateOreContainer('orecalc-equipment-results-card', {
            type: 'value',
            idFormat: (oreType) => `eq-${oreType}-ore-result`
        });
    }

    if (document.getElementById('orecalc-equipment-storage-card')) {
        populateOreContainer('orecalc-equipment-storage-card', {
            type: 'input',
            idFormat: (oreType) => `eq-${oreType}-ore-storage`
        });
    }

    for (const source of Object.values(incomeData)) {
        if (source.cardConfig && document.getElementById(source.cardConfig.containerId)) {
            populateTimeframeGrid(source.cardConfig.containerId, source.cardConfig.timeframes, source.cardConfig.idPrefix);
        }
    }

    const { drawer, tabs, fab } = getNavigationDOMElements();

    Object.assign(dom, {
        preloader: document.getElementById('preloader'),
        overlay: document.getElementById('overlay'),

        controls: {
            saveButton: document.getElementById('floating-save-btn'),
            resetDataButton: document.getElementById('reset-data-btn'),
        },

        header: {
            container: document.querySelector('.app-header, .header-container'),
            placeholder: document.querySelector('.app-header-placeholder, .header-placeholder'),
        },

        drawer: drawer,
        tabs: tabs,
        fab: fab,

        player: getPlayerDOMElements(),
        equipment: getEquipmentDOMElements(),
        income: getIncomeDOMElements(),
        planner: getPlannerDOMElements(),
        appSettings: getAppSettingsDOMElements(),
    });
}
