/**
 * js/core/constants.js
 * Centralized, frozen gameplay constants and application boundaries.
 */

export const MAX_TOWN_HALL = 19;
export const MAX_SAVED_PLAYERS = 12;
export const MAX_RECENT_SEARCHES = 5;
export const UNRANKED_LEAGUE_ID = 105000000;
export const LEGENDS_LEAGUE_ID = 105000036;

export const FREE_WEEKLY_GLOWY = 10;

export const ORE_TYPES = Object.freeze(/** @type {const} */ (['shiny', 'glowy', 'starry']));

export const ZERO_ORES = Object.freeze({
    shiny: 0,
    glowy: 0,
    starry: 0
});

export const STORAGE_LIMITS = Object.freeze({
    shiny: 50000,
    glowy: 5000,
    starry: 1000
});

const STORAGE_OVERFLOW_MULTIPLIER = 2.0;

export const STORAGE_OVERFLOW_LIMITS = Object.freeze({
    shiny: STORAGE_LIMITS.shiny * STORAGE_OVERFLOW_MULTIPLIER,
    glowy: STORAGE_LIMITS.glowy * STORAGE_OVERFLOW_MULTIPLIER,
    starry: STORAGE_LIMITS.starry * STORAGE_OVERFLOW_MULTIPLIER
});

export const STORAGE_GOAL_PRESETS = Object.freeze({
    AUTO: 'auto',
    MAX_STORAGE: 'maxStorage',
    NEXT_EPIC: 'nextEpic',
    NONE: 'none'
});

export const STORAGE_STEPS = Object.freeze({
    shiny: 100,
    glowy: 10,
    starry: 1
});

export const MEDAL_STEPS = Object.freeze({
    raidMedals: 50,
    bonusTrackMedals: 40,
    purchasedMedals: 50
});

export const CUSTOM_CHIP_LIMITS = Object.freeze({
    shiny: { max: 25000, maxlength: 5 },
    glowy: { max: 2500, maxlength: 4 },
    starry: { max: 500, maxlength: 3 }
});

export const CUSTOM_SHOP_OFFER_LIMITS = Object.freeze({
    shiny: Object.freeze({ max: STORAGE_LIMITS.shiny / 2, step: 1000, maxlength: 5 }),
    glowy: Object.freeze({ max: STORAGE_LIMITS.glowy / 2, step: 50, maxlength: 4 }),
    starry: Object.freeze({ max: STORAGE_LIMITS.starry / 2, step: 10, maxlength: 3 })
});

export const CALENDAR_SETTINGS_DEFAULTS = Object.freeze({
    firstDayOfWeek: 'auto',
    autoPlaceScope: 'month',
    showChipIcons: true,
    showEquipmentMilestones: true,
    highlightUpgradeRanges: true,
    showStorageMilestones: true
});

export const STAR_BONUS_2X_DEFAULTS = Object.freeze({
    frequency: 2,
    duration: 5,
    minFrequency: 1,
    maxFrequency: 4,
    minDuration: 0,
    maxDuration: 7
});

export const LEGACY_PLAYER_PREFIX = 'oreCalc_player_';
export const CANONICAL_PLAYER_PREFIX = 'clashCalc_player_';

export const DEVICE_LOCAL_UI_KEYS = Object.freeze([
    'screenWakeLock',
    'hapticsEnabled',
    'startupRoute',
    'hideProfileStats',
    'cardLayout',
    'lastSeenReleaseVersion',
    'lastSeenBuildVersion',
    'lastSeenMilestoneHash'
]);

export const STORAGE_KEY_MAP = Object.freeze({
    appSettings: Object.freeze({
        canonical: 'clashCalc_appSettings',
        legacy: 'oreCalc_appSettings'
    }),
    playerTags: Object.freeze({
        canonical: 'clashCalc_playerTags',
        legacy: 'oreCalc_playerTags'
    }),
    userId: Object.freeze({
        canonical: 'clashCalc_userId',
        legacy: 'oreCalc_userId'
    }),
    playerPrefix: Object.freeze({
        canonical: CANONICAL_PLAYER_PREFIX,
        legacy: LEGACY_PLAYER_PREFIX
    }),
    migratedToClashCalc: Object.freeze({
        canonical: 'clashCalc_migratedToClashCalc',
        legacy: 'oreCalc_migratedToClashCalc'
    }),
    migratedUserId: Object.freeze({
        canonical: 'clashCalc_migratedUserId',
        legacy: 'oreCalc_migratedUserId'
    })
});

export const STORAGE_KEYS = Object.freeze({
    STATE: 'oreCalculatorState',
    APP_VERSION: 'oreCalc_appVersion',
    USER_ID: 'oreCalc_userId',
    PLAYER_PREFIX: 'oreCalc_player_',
    MIGRATED_TO_CLASHCALC: 'oreCalc_migratedToClashCalc',
    MIGRATED_USER_ID: 'oreCalc_migratedUserId'
});

export const MOTION_DURATION_INSTANT_MS = 100;
export const MOTION_DURATION_FAST_MS = 150;
export const MOTION_DURATION_EXIT_MS = 180;
export const MOTION_DURATION_BASE_MS = 250;
export const MOTION_DURATION_MODERATE_MS = 300;
export const MOTION_DURATION_SLOW_MS = 400;

export const HEADER_BREAKPOINT_DESKTOP = 780;
export const HEADER_DROPDOWN_COMFORTABLE_WIDTH = 140;
export const HEADER_DROPDOWN_MIN_WIDTH = 76;

export const COMING_SOON_EQUIPMENT_MAPPINGS = Object.freeze([
    Object.freeze({
        heroKeys: Object.freeze(['dragonDuke', 'Dragon Duke']),
        sourceKeys: Object.freeze(['comingSoon', 'Coming Soon']),
        targetName: 'Revenge Deck',
        targetKey: 'revengeDeck'
    })
]);

/**
 * Checks whether an equipment identifier represents placeholder "Coming Soon" equipment.
 * @param {string} equipKey - Equipment key or name to check.
 * @returns {boolean} True if identifier represents coming soon equipment.
 */
export function isComingSoonEquipment(equipKey) {
    if (!equipKey || typeof equipKey !== 'string') return false;
    const normalized = equipKey.trim().toLowerCase().replace(/[\s_-]+/g, '');
    return normalized === 'comingsoon';
}
