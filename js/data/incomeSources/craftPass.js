import { deepFreeze } from '../../utils/objectUtils.js';

export const CRAFT_PASS_PRELEVEL = 15;

export const craftPassChestRewards = deepFreeze({
    8:  { shiny: { min: 100, max: 300, avg: 200 },   glowy: { min: 10, max: 30, avg: 20 },   starry: { min: 1, max: 3, avg: 2 } },
    9:  { shiny: { min: 150, max: 350, avg: 250 },   glowy: { min: 15, max: 35, avg: 25 },   starry: { min: 1, max: 3, avg: 2 } },
    10: { shiny: { min: 200, max: 400, avg: 300 },   glowy: { min: 20, max: 40, avg: 30 },   starry: { min: 2, max: 4, avg: 3 } },
    11: { shiny: { min: 250, max: 450, avg: 350 },   glowy: { min: 25, max: 45, avg: 35 },   starry: { min: 2, max: 4, avg: 3 } },
    12: { shiny: { min: 300, max: 500, avg: 400 },   glowy: { min: 30, max: 50, avg: 40 },   starry: { min: 3, max: 5, avg: 4 } },
    13: { shiny: { min: 400, max: 600, avg: 500 },   glowy: { min: 40, max: 60, avg: 50 },   starry: { min: 4, max: 6, avg: 5 } },
    14: { shiny: { min: 500, max: 700, avg: 600 },   glowy: { min: 50, max: 70, avg: 60 },   starry: { min: 5, max: 7, avg: 6 } },
    15: { shiny: { min: 600, max: 800, avg: 700 },   glowy: { min: 60, max: 80, avg: 70 },   starry: { min: 6, max: 8, avg: 7 } },
    16: { shiny: { min: 700, max: 900, avg: 800 },   glowy: { min: 70, max: 90, avg: 80 },   starry: { min: 7, max: 9, avg: 8 } },
    17: { shiny: { min: 800, max: 1000, avg: 900 },  glowy: { min: 80, max: 100, avg: 90 },  starry: { min: 8, max: 10, avg: 9 } },
    18: { shiny: { min: 900, max: 1100, avg: 1000 }, glowy: { min: 90, max: 110, avg: 100 }, starry: { min: 9, max: 11, avg: 10 } },
    19: { shiny: { min: 1000, max: 1200, avg: 1100 }, glowy: { min: 100, max: 120, avg: 110 }, starry: { min: 10, max: 12, avg: 11 } }
});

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
