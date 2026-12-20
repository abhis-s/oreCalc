/**
 * Canonical Entity Display Name Resolvers & Metadata.
 * Tier 2: Pure Metadata & String Formatting Utility.
 */

import { isComingSoonEquipment } from '../core/constants.js';
import { equipmentDamageData } from '../data/equipmentDamageData.js';
import { HERO_KEY_TO_NAME } from '../data/heroData.js';
import { translate } from '../i18n/translator.js';
import { toCamelCase } from './stringUtils.js';

const HERO_NAME_MAP = HERO_KEY_TO_NAME;

/**
 * Resolves the canonical i18n dictionary key for a hero equipment name.
 *
 * @param {string} equipKey - Canonical equipment identifier or display name.
 * @returns {string} i18n key path.
 */
export function getEquipmentNameI18nKey(equipKey) {
    if (!equipKey) return '';
    const camel = toCamelCase(equipKey);
    if (isComingSoonEquipment(camel)) {
        return 'views.equipment.comingSoon';
    }
    return `entities.equipment.${camel}`;
}

/**
 * Resolves localized display name for hero equipment.
 *
 * @param {string} equipKey - Canonical equipment identifier (e.g. 'giant_gauntlet', 'Giant Gauntlet').
 * @returns {string} Localized equipment title.
 */
export function getEquipmentDisplayName(equipKey) {
    if (!equipKey) return '';
    const i18nKey = getEquipmentNameI18nKey(equipKey);
    const translated = translate(i18nKey);
    if (translated && translated !== i18nKey && !translated.startsWith('entities.')) {
        return translated;
    }
    return equipmentDamageData[equipKey]?.name || equipKey;
}

/**
 * Resolves localized display name for heroes.
 *
 * @param {string} heroKey - Canonical hero identifier (e.g. 'barbarian_king', 'Barbarian King').
 * @returns {string} Localized hero title.
 */
export function getHeroDisplayName(heroKey) {
    if (!heroKey) return translate('views.equipment.heroEquipment');
    const camel = toCamelCase(heroKey);
    const translated = translate(`entities.heroes.${camel}`);
    if (translated && !translated.startsWith('entities.')) {
        return translated;
    }
    return HERO_NAME_MAP[camel] || HERO_NAME_MAP[heroKey] || heroKey;
}

/**
 * Resolves localized display name for defenses, structures, and targeted units/heroes.
 *
 * @param {string} defKey - Canonical defense identifier (e.g. 'air_defense', 'archer_queen').
 * @returns {string} Localized target title.
 */
export function getDefenseDisplayName(defKey) {
    if (!defKey) return '';
    const camel = toCamelCase(defKey);
    const defTranslated = translate(`entities.defenses.${camel}`);
    if (defTranslated && !defTranslated.startsWith('entities.')) {
        return defTranslated;
    }
    const guardianTranslated = translate(`entities.guardians.${camel}`);
    if (guardianTranslated && !guardianTranslated.startsWith('entities.')) {
        return guardianTranslated;
    }
    const heroTranslated = translate(`entities.heroes.${camel}`);
    if (heroTranslated && !heroTranslated.startsWith('entities.')) {
        return heroTranslated;
    }
    return HERO_NAME_MAP[camel] || HERO_NAME_MAP[defKey] || defKey.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}
