import { translate } from '../../i18n/translator.js';
import { state } from '../../core/state.js';
import { resolvePendingReleaseDate } from '../../domain/equipment/comingSoonEquipmentDomain.js';
import { formatStatValue, resolveModifierRecommendation } from '../../domain/equipment/modifierCalculator.js';
import { formatDate } from '../../utils/dateUtils.js';
import { escapeHTML } from '../../utils/stringUtils.js';

/**
 * Applies unreleased badge markup, estimated release month label, and tooltip attributes.
 * Shared across full equipment details and empty-state modal views.
 *
 * @param {HTMLElement | null} recBadge
 * @param {{ key?: string, id?: string, name?: string, isUnreleased?: boolean, isCustom?: boolean, releaseMonth?: string | null } | null | undefined} data
 */
export function applyUnreleasedBadge(recBadge, data) {
    if (!recBadge) return;
    recBadge.hidden = false;
    recBadge.className = 'eq-badge badge-unreleased';

    const releaseDate = resolvePendingReleaseDate({
        key: data?.key || data?.id,
        name: data?.name,
        isUnreleased: true,
        isCustom: data?.isCustom,
        releaseMonth: data?.releaseMonth
    });

    recBadge.setAttribute('data-info', 'views.equipment.recUnreleasedHelp');

    if (releaseDate) {
        const currentLang = state.uiSettings?.language || 'en';
        const estMonthLabel = formatDate(releaseDate, { month: 'short', year: 'numeric' }, currentLang);
        const fullDateLabel = formatDate(releaseDate, { month: 'short', day: 'numeric', year: 'numeric' }, currentLang);
        const badgeText = translate('views.equipment.unreleasedEstMonth', { date: estMonthLabel });
        const safeArgs = escapeHTML(JSON.stringify({ date: estMonthLabel }));
        recBadge.innerHTML = `<clashcalc-assets-svg name="experiment" class="badge-icon"></clashcalc-assets-svg> <span data-i18n="views.equipment.unreleasedEstMonth" data-i18n-args="${safeArgs}">${escapeHTML(badgeText)}</span>`;
        recBadge.setAttribute('data-info-footer', translate('views.equipment.estimatedRelease', { date: fullDateLabel }));
    } else {
        recBadge.innerHTML = `<clashcalc-assets-svg name="experiment" class="badge-icon"></clashcalc-assets-svg> <span data-i18n="views.equipment.unreleased">${escapeHTML(translate('views.equipment.unreleased'))}</span>`;
        recBadge.removeAttribute('data-info-footer');
    }
}

/**
 * Renders recommendation badge with icon, target level, and localized tooltips.
 *
 * @param {HTMLElement | null} recBadge
 * @param {Object | null} data
 * @param {string} equipmentName
 * @param {Object | null} rec
 * @param {string} activeModifierTab
 * @param {number} userTH
 * @param {number} calculatedMaxLevel
 * @param {boolean} isEquipmentMaxed
 */
export function renderRecommendationBadge(recBadge, data, equipmentName, rec, activeModifierTab, userTH, calculatedMaxLevel, isEquipmentMaxed) {
    if (!recBadge) return;
    recBadge.style.display = '';
    const { recStatus, targetRecLevel, isAutoMax } = resolveModifierRecommendation(rec, activeModifierTab, userTH, calculatedMaxLevel, Boolean(data?.isUnreleased));
    const isUnreleased = Boolean(data?.isUnreleased || (data?.id || equipmentName).toLowerCase().includes('coming_soon') || recStatus === 'unreleased');
    const isMustHave = recStatus === 'must_have';
    const isNotRecommended = recStatus === 'not_recommended';
    const isNiche = recStatus === 'niche';
    const isRecommended = recStatus === 'recommended';

    const showLevelInBadge = !isEquipmentMaxed;
    const lvlPrefix = translate('views.equipment.lvl');
    const formattedLevel = (showLevelInBadge && targetRecLevel) ? `${lvlPrefix} ${targetRecLevel}` : '';
    const levelDisplay = (showLevelInBadge && isAutoMax) ? `${translate('validation.max')} (${formattedLevel})` : formattedLevel;

    if (isUnreleased) {
        applyUnreleasedBadge(recBadge, data);
    } else {
        recBadge.removeAttribute('data-info-footer');
        if (isMustHave) {
            recBadge.hidden = false;
            const recText = levelDisplay ? `${translate('views.equipment.mustHave')}: ${levelDisplay}` : translate('views.equipment.mustHave');
            recBadge.innerHTML = `<clashcalc-assets-svg name="thumbs-double" class="badge-icon"></clashcalc-assets-svg> <span>${recText}</span>`;
            recBadge.className = 'eq-badge badge-must-have';
            recBadge.setAttribute('data-info', 'views.equipment.recMustHaveHelp');
        } else if (isNotRecommended) {
            recBadge.hidden = false;
            const notRecText = translate('views.equipment.notRecommended');
            recBadge.innerHTML = `<clashcalc-assets-svg name="thumbs-down" class="badge-icon"></clashcalc-assets-svg> <span>${notRecText}</span>`;
            recBadge.className = 'eq-badge badge-not-recommended';
            recBadge.setAttribute('data-info', 'views.equipment.recNotRecommendedHelp');
        } else if (isNiche) {
            recBadge.hidden = false;
            const recText = levelDisplay ? `${translate('views.equipment.niche')}: ${levelDisplay}` : translate('views.equipment.niche');
            recBadge.innerHTML = `<clashcalc-assets-svg name="extension" class="badge-icon"></clashcalc-assets-svg> <span>${recText}</span>`;
            recBadge.className = 'eq-badge badge-niche';
            recBadge.setAttribute('data-info', 'views.equipment.recNicheHelp');
        } else if (isRecommended) {
            recBadge.hidden = false;
            const recText = levelDisplay ? `${translate('validation.recommended')}: ${levelDisplay}` : translate('validation.recommended');
            recBadge.innerHTML = `<clashcalc-assets-svg name="thumbs-up" class="badge-icon"></clashcalc-assets-svg> <span>${recText}</span>`;
            recBadge.className = 'eq-badge badge-recommended';
            recBadge.setAttribute('data-info', 'views.equipment.recRecommendedHelp');
        } else {
            recBadge.hidden = true;
            recBadge.removeAttribute('data-info');
        }
    }
}

/**
 * Renders dismissible strategy note banner.
 *
 * @param {HTMLElement | null} recBannerContainer
 * @param {HTMLElement | null} unhideNoteBtn
 * @param {string} equipId
 * @param {boolean} isUnreleased
 * @param {boolean} isEquipmentMaxed
 * @param {Object | null} rec
 * @param {string} activeModifierTab
 * @param {number} userTH
 * @param {number} calculatedMaxLevel
 * @param {boolean} isNoteHidden
 */
export function renderStrategyBanner(recBannerContainer, unhideNoteBtn, equipId, isUnreleased, isEquipmentMaxed, rec, activeModifierTab, userTH, calculatedMaxLevel, isNoteHidden) {
    const { recStatus } = resolveModifierRecommendation(rec, activeModifierTab, userTH, calculatedMaxLevel, isUnreleased);
    const isNotRecommended = recStatus === 'not_recommended';
    const isNiche = recStatus === 'niche';

    let noteText = null;
    let bannerType = 'recommended';
    if (isUnreleased) {
        bannerType = 'unreleased';
        noteText = translate('views.equipment.recUnreleasedHelp');
    } else if (isEquipmentMaxed) {
        noteText = null;
    } else {
        if (isNotRecommended) {
            bannerType = 'not_recommended';
            noteText = translate('views.equipment.recNotRecommendedHelp');
        } else if (isNiche) {
            bannerType = 'niche';
            noteText = translate('views.equipment.recNicheHelp');
        }
    }

    if (!noteText) {
        if (recBannerContainer) recBannerContainer.replaceChildren();
        if (unhideNoteBtn) {
            unhideNoteBtn.hidden = true;
        }
    } else if (isNoteHidden) {
        if (recBannerContainer) recBannerContainer.replaceChildren();
        if (unhideNoteBtn) {
            unhideNoteBtn.hidden = false;
        }
    } else {
        if (unhideNoteBtn) {
            unhideNoteBtn.hidden = true;
        }
        if (recBannerContainer) {
            let bannerThemeClass = 'banner-recommended';
            let bannerIconName = 'thumbs-up';
            if (bannerType === 'unreleased') {
                bannerThemeClass = 'banner-unreleased';
                bannerIconName = 'experiment';
            } else if (bannerType === 'must_have') {
                bannerThemeClass = 'banner-must-have';
                bannerIconName = 'thumbs-double';
            } else if (bannerType === 'not_recommended') {
                bannerThemeClass = 'banner-not-recommended';
                bannerIconName = 'thumbs-down';
            } else if (bannerType === 'niche') {
                bannerThemeClass = 'banner-niche';
                bannerIconName = 'suggestion';
            }
            const hideLabel = translate('actions.hide');
            recBannerContainer.innerHTML = `
                <div class="eq-details-desc-banner rec-banner-card app-message-box ${bannerThemeClass}">
                    <div class="banner-messages-wrapper app-message-box-content">
                        <div class="banner-message app-message-box-item">
                            <clashcalc-assets-svg name="${bannerIconName}" class="banner-icon"></clashcalc-assets-svg>
                            <span class="banner-text">${noteText}</span>
                        </div>
                    </div>
                    <button type="button" class="hide-suggestion-btn dismiss-banner-btn app-message-box-btn">${hideLabel}</button>
                </div>
            `;
        }
    }
}

/**
 * Renders key-value properties grid.
 *
 * @param {HTMLElement | null} propsGrid
 * @param {Object | null} data
 */
export function renderPropertiesGrid(propsGrid, data) {
    if (!propsGrid) return;
    if (data?.properties && data.properties.length > 0) {
        propsGrid.style.display = 'grid';
        propsGrid.innerHTML = data.properties.map(p => `
            <div class="prop-item">
                <span class="prop-label">${p.labelKey ? translate(p.labelKey) : p.label}</span>
                <span class="prop-value">${p.valueKey ? translate(p.valueKey) : p.value}</span>
            </div>
        `).join('');
    } else {
        propsGrid.style.display = 'none';
    }
}

/**
 * Renders static general stats section.
 *
 * @param {HTMLElement | null} staticStatsContent
 * @param {Object | null} data
 */
export function renderStaticStats(staticStatsContent, data) {
    if (!staticStatsContent) return;
    if (data?.staticStats && data.staticStats.length > 0) {
        const unitOptions = {
            secondsSuffix: translate('time.secondsSuffix') || 's',
            tilesSuffix: translate('views.equipment.tilesSuffix') || 'tiles'
        };

        const rowsHTML = data.staticStats.map(stat => {
            const label = translate(`entities.stats.${stat.key}`);
            const formattedVal = formatStatValue(stat.value, stat.valueUnit, unitOptions);
            return `
                <div class="stat-progress-row">
                    <div class="stat-label-line">
                        <span class="stat-name">${label}</span>
                        <span class="stat-val">${formattedVal}</span>
                    </div>
                </div>
            `;
        }).join('');

        staticStatsContent.innerHTML = `
            <div class="eq-details-stats-progress-list">
                ${rowsHTML}
            </div>
        `;
        staticStatsContent.style.display = 'block';
    } else {
        staticStatsContent.replaceChildren();
        staticStatsContent.style.display = 'none';
    }
}
