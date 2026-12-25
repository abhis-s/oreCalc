import { deepFreeze } from '../../utils/objectUtils.js';

const SHOP_OFFER_ORDER = deepFreeze({
    'shiny_large': 1,
    'starry': 2,
    'glowy': 3,
    'shiny_small': 4,
    'shiny': 4
});

export const shopOfferData = deepFreeze({
    "0": { shiny: 0, glowy: 0, starry: 0 },
    "newSet": {
        name: "New Set",
        shiny_large: {
            shiny: 15000,
            glowy: 0,
            starry: 0,
            priceTier: 'tier10',
            maxPacks: 2,
        },
        glowy: {
            shiny: 0,
            glowy: 900,
            starry: 0,
            priceTier: 'tier5',
            maxPacks: 2,
        },
        starry: {
            shiny: 0,
            glowy: 0,
            starry: 90,
            priceTier: 'tier5',
            maxPacks: 2,
        },
        shiny_small: {
            shiny: 7500,
            glowy: 0,
            starry: 0,
            priceTier: 'tier5',
            maxPacks: 2,
        },
    },
});

/**
 * Returns sorted shop offer pack entries for a preset set key.
 *
 * @param {string} setKey - Set key in `shopOfferData` (e.g. `'newSet'`).
 * @returns {Array<{ id: string, shiny: number, glowy: number, starry: number, priceTier: string, maxPacks: number }>}
 */
export function getShopOfferEntries(setKey) {
    if (!setKey || setKey === '0' || !Object.hasOwn(shopOfferData, setKey)) return [];
    const setObj = /** @type {Record<string, any>} */ (shopOfferData[setKey]);
    return Object.entries(setObj)
        .filter(([id, val]) => id !== 'name' && Boolean(val) && typeof val === 'object')
        .sort(([idA], [idB]) => (SHOP_OFFER_ORDER[idA] || 99) - (SHOP_OFFER_ORDER[idB] || 99))
        .map(([id, offer]) => ({ ...offer, id }));
}
