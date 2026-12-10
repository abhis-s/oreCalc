import { deepFreeze } from '../../utils/objectUtils.js';

export const CRAFT_PASS_PRELEVEL = 15;

// Craft Pass ore chests pay half of the equivalent Hero Journey chests.
export const CRAFT_PASS_CHEST_SCALE = 0.5;

export const craftPassData = deepFreeze({
    free: {
        shiny: 4000,
        glowy: 150,
        starry: 32,
        chests: { shiny: 3, glowy: 3, starry: 2 },
        priceTier: null
    },
    paid: {
        shiny: 18500,
        glowy: 900,
        starry: 177,
        chests: { shiny: 3, glowy: 3, starry: 2 },
        priceTier: 'tier10'
    }
});

export const craftPassScheduleData = deepFreeze({
    type: 'bimonthly',
    dateStart: 9,
    dateEnd: 23,
    availableMonths: {
        2026: [12],
        2027: [],
        2028: [],
        2029: [],
        2030: []
    }
});
