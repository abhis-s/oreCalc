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

    populateOreContainer('orecalc-equipment-results-card', {
        type: 'value',
        idFormat: (oreType) => `eq-${oreType}-ore-result`
    });

    populateOreContainer('orecalc-equipment-storage-card', {
        type: 'input',
        idFormat: (oreType) => `eq-${oreType}-ore-storage`
    });

    for (const source of Object.values(incomeData)) {
        if (source.cardConfig) {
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
