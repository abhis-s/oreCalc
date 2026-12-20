import { EQUIPMENT_RECOMMENDATIONS_LAST_UPDATED, getEquipmentUpgradeCost } from '../../data/equipmentCommonData.js';
import { CRAFT_PASS_PRELEVEL, craftPassData } from '../../data/incomeSources/craftPass.js';
import { townHallStarBonusData } from '../../data/incomeSources/starBonus.js';
import { getSupercellEventUrl } from '../../data/languagesData.js';
import { currencyData } from '../../data/pricingData.js';
import { translate } from '../../i18n/translator.js';

import { MAX_TOWN_HALL } from '../../core/constants.js';
import { state } from '../../core/state.js';
import { getCraftPassChestReward } from '../../domain/income/craftPassIncome.js';
import { getTownHallIconUrl } from '../../domain/townHall/townHallSchedule.js';

import { getAddPlayerHelpContent, hideCardHelpPopover, isCardHelpPopoverPinned, showCardHelpPopover } from '../../utils/cardHelpPopover.js';
import { formatRegionalDate } from '../../utils/dateUtils.js';
import { toMajorUnits } from '../../utils/incomeUtils.js';
import { formatNumber, updateCalculatedValue } from '../../utils/numberFormatter.js';
import { escapeHTML } from '../../utils/stringUtils.js';
import { renderExternalLinkHtml } from '../../utils/svgManager.js';

import { bindSelectInput } from '../common/formBindingUtils.js';
import { getBattleModifierInfoPopoverContent } from '../common/battleModifierSwitcher.js';
import { openSupportModal } from '../appSettings/settingsSupportModals.js';
import { dom } from '../../dom/domElements.js';

let hasAttachedIncomeHelpListeners = false;

/**
 * Initializes global income card event listeners, help popovers, and timeframe selector.
 */
export function initializeIncomeCardHandler() {
    const timeframeSelect = dom.income?.home?.incomeCard?.timeframe;
    bindSelectInput(timeframeSelect, {
        onUpdate: (value) => {
            state.uiSettings.summaryTimeframe = value;
        }
    });

    if (hasAttachedIncomeHelpListeners) return;
    hasAttachedIncomeHelpListeners = true;

    const isOreCalcRoute = () => typeof window === 'undefined' || !window.location?.pathname || window.location.pathname.includes('/ore-calculator');

    document.addEventListener('click', (e) => {
        if (!isOreCalcRoute()) return;
        const isNodeChipOrPopover = e.target.closest('.hero-journey-node-chip, .card-help-popover');
        if (isNodeChipOrPopover) return;

        const bugReportLink = e.target.closest('.open-inaccuracies-link, .open-bug-report-link');
        if (bugReportLink) {
            e.preventDefault();
            e.stopPropagation();
            hideCardHelpPopover();
            openSupportModal('bug');
            return;
        }

        const btn = e.target.closest('[data-info], .info-btn');
        if (btn) {
            e.stopPropagation();
            const text = getIncomeCardPopoverContent(btn);
            showCardHelpPopover(btn, text, { isToggle: true });
        } else {
            hideCardHelpPopover();
        }
    });

    document.addEventListener('mouseover', (e) => {
        if (!isOreCalcRoute()) return;
        if (e.pointerType === 'touch' || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
        const targetBtn = /** @type {HTMLElement | null} */ (/** @type {Element | null} */ (e.target)?.closest?.('.eq-badge[data-info], .hero-journey-upcoming-badge[data-info], .info-btn, [data-info]'));
        if (targetBtn) {
            const text = getIncomeCardPopoverContent(targetBtn);
            if (text) {
                showCardHelpPopover(targetBtn, text, { isToggle: false });
            }
        }
    });

    document.addEventListener('mouseout', (e) => {
        if (!isOreCalcRoute()) return;
        if (e.pointerType === 'touch' || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
        const targetBtn = /** @type {HTMLElement | null} */ (/** @type {Element | null} */ (e.target)?.closest?.('.eq-badge[data-info], .hero-journey-upcoming-badge[data-info], .info-btn, .info-button, [data-info]'));
        if (targetBtn) {
            const related = /** @type {Node | null} */ (e.relatedTarget);
            const popoverEl = document.getElementById('card-help-popover');
            if (!related || (!targetBtn.contains(related) && !popoverEl?.contains(related))) {
                if (!isCardHelpPopoverPinned()) {
                    hideCardHelpPopover();
                }
            }
        }
    });

    const handleScrollDismiss = (e) => {
        const popoverEl = document.getElementById('card-help-popover');
        if (e?.target && popoverEl?.contains?.(/** @type {Node} */ (e.target))) {
            return;
        }
        hideCardHelpPopover();
    };

    window.addEventListener('scroll', handleScrollDismiss, { capture: true, passive: true });
    window.addEventListener('resize', hideCardHelpPopover, { passive: true });
}

function resolveActiveTownHall(minTH = 1) {
    let currentTH = MAX_TOWN_HALL;
    if (state.playerProfile?.townHallLevel) {
        currentTH = Number(state.playerProfile.townHallLevel) || MAX_TOWN_HALL;
    } else {
        const activeTag = state.savedPlayerTags?.[0];
        const activePlayer = state.allPlayersData?.[activeTag];
        if (activePlayer?.playerProfile?.townHallLevel) {
            currentTH = Number(activePlayer.playerProfile.townHallLevel) || MAX_TOWN_HALL;
        }
    }
    return Math.min(Math.max(currentTH, minTH), MAX_TOWN_HALL);
}

function renderPopoverChestBreakdown(label, entries) {
    const chips = entries.map(({ ore, altKey, text }) => `
        <div class="chest-ore-inline-chip">
            <span><strong>${text}</strong></span>
            <clashcalc-assets-image src="assets/${ore}_ore.png" alt="${translate(altKey)}" class="ore-mini-icon"></clashcalc-assets-image>
        </div>
    `).join('');
    return `
        <div class="popover-chest-breakdown">
            <div class="popover-range-label">${label}</div>
            <div class="popover-chest-ranges-row">${chips}</div>
        </div>
    `;
}

function getCraftPassChestsPopoverContent() {
    const currentTH = resolveActiveTownHall(8);
    const reward = getCraftPassChestReward(currentTH);
    const chests = state.income?.craftPass?.craftPass ? craftPassData.paid.chests : craftPassData.free.chests;
    const shinyCount = chests?.shiny || 0;
    const glowyCount = chests?.glowy || 0;
    const starryCount = chests?.starry || 0;
    const thBadge = translate('views.equipment.thShort', { level: currentTH });

    const header = `
        <clashcalc-assets-image src="/assets/heroJourney/chest_ore.png" class="popover-img" alt="${translate('views.income.craftPass.chestsAlt')}" width="22" height="22"></clashcalc-assets-image>
        <div class="popover-title-group">
            <div class="popover-title">${translate('views.income.craftPass.chestsPopoverTitle')}</div>
            <div class="popover-badge">${thBadge}</div>
        </div>
    `;

    const avgSection = renderPopoverChestBreakdown(
        translate('views.income.craftPass.chestsAvgLabel', { th: currentTH }),
        [
            { ore: 'shiny', altKey: 'entities.ores.shiny', text: formatNumber(reward.shiny * shinyCount) },
            { ore: 'glowy', altKey: 'entities.ores.glowy', text: formatNumber(reward.glowy * glowyCount) },
            { ore: 'starry', altKey: 'entities.ores.starry', text: formatNumber(reward.starry * starryCount) }
        ]
    );

    const rangeSection = renderPopoverChestBreakdown(
        translate('views.income.craftPass.perChestRangeLabel'),
        [
            { ore: 'shiny', altKey: 'entities.ores.shiny', text: `${formatNumber(reward.minShiny)} - ${formatNumber(reward.maxShiny)}` },
            { ore: 'glowy', altKey: 'entities.ores.glowy', text: `${formatNumber(reward.minGlowy)} - ${formatNumber(reward.maxGlowy)}` },
            { ore: 'starry', altKey: 'entities.ores.starry', text: `${formatNumber(reward.minStarry)} - ${formatNumber(reward.maxStarry)}` }
        ]
    );

    const body = `<p>${translate('views.income.craftPass.chestsPopoverBody', { shiny: shinyCount, glowy: glowyCount, starry: starryCount })}</p>${avgSection}${rangeSection}`;
    return { header, body, footer: null };
}

function getCraftPassPrelevelPopoverContent() {
    const savedOres = { shiny: 0, glowy: 0, starry: 0 };
    for (let lvl = 2; lvl <= CRAFT_PASS_PRELEVEL; lvl++) {
        const step = getEquipmentUpgradeCost(lvl, 'legendary', 'modern');
        savedOres.shiny += step.shiny || 0;
        savedOres.glowy += step.glowy || 0;
        savedOres.starry += step.starry || 0;
    }

    const header = `
        <clashcalc-assets-image src="/assets/equipment/barbarian_king/BK_blizzard_axe.png" alt="${translate('entities.equipment.blizzardAxe')}" class="popover-img" width="22" height="22"></clashcalc-assets-image>
        <div class="popover-title-group">
            <div class="popover-title">${translate('views.income.craftPass.prelevelPopoverTitle')}</div>
            <div class="popover-badge">${translate('views.income.craftPass.prelevelBadge', { level: CRAFT_PASS_PRELEVEL })}</div>
        </div>
    `;

    const savedSection = renderPopoverChestBreakdown(
        translate('views.income.craftPass.prelevelOreValueLabel', { level: CRAFT_PASS_PRELEVEL }),
        [
            { ore: 'shiny', altKey: 'entities.ores.shiny', text: formatNumber(savedOres.shiny) },
            { ore: 'glowy', altKey: 'entities.ores.glowy', text: formatNumber(savedOres.glowy) },
            { ore: 'starry', altKey: 'entities.ores.starry', text: formatNumber(savedOres.starry) }
        ]
    );

    const body = `<p>${translate('views.income.craftPass.prelevelPopoverBody', { level: CRAFT_PASS_PRELEVEL })}</p>${savedSection}`;
    return { header, body, footer: null };
}

function getStarBonusThRewardsPopoverContent() {
    const currentTH = resolveActiveTownHall(1);
    const iconSrc = getTownHallIconUrl(currentTH);

    const title = translate('views.income.starBonus.thRewardsTitle');
    const dailyBadge = translate('time.daily');
    const activeLabel = translate('views.spotright.activeVillage');
    const currentRewards = townHallStarBonusData[currentTH] || { shiny: 0, glowy: 0, starry: 0 };
    const formatNum = (num) => formatNumber(num || 0);

    const header = `
        <clashcalc-assets-image src="${iconSrc}" class="popover-img" alt="${translate('views.equipment.thShort', { level: currentTH })}" width="22" height="22"></clashcalc-assets-image>
        <div class="popover-title-group">
            <div class="popover-title">${title}</div>
            <div class="popover-badge">${dailyBadge}</div>
        </div>
    `;

    const heroHtml = `
        <div class="th-rewards-hero">
            <div class="th-rewards-hero-left">
                <clashcalc-assets-image src="${iconSrc}" class="th-rewards-hero-img" alt="${translate('views.equipment.thShort', { level: currentTH })}" width="32" height="32"></clashcalc-assets-image>
                <span class="th-rewards-hero-title">${translate('views.equipment.thShort', { level: currentTH })}</span>
                <span class="th-rewards-hero-badge">${activeLabel}</span>
            </div>
            <div class="th-rewards-hero-ores">
                <span class="th-rewards-hero-ore-item shiny"><clashcalc-assets-image src="assets/shiny_ore.png" alt="${translate('entities.ores.shiny')}" width="12" height="12"></clashcalc-assets-image> ${formatNum(currentRewards.shiny)}</span>
                <span class="th-rewards-hero-ore-item glowy"><clashcalc-assets-image src="assets/glowy_ore.png" alt="${translate('entities.ores.glowy')}" width="12" height="12"></clashcalc-assets-image> ${formatNum(currentRewards.glowy)}</span>
                <span class="th-rewards-hero-ore-item starry"><clashcalc-assets-image src="assets/starry_ore.png" alt="${translate('entities.ores.starry')}" width="12" height="12"></clashcalc-assets-image> ${formatNum(currentRewards.starry)}</span>
            </div>
        </div>
    `;

    const col1Levels = [8, 9, 10, 11, 12, 13];
    const col2Levels = Object.keys(townHallStarBonusData)
        .map(Number)
        .filter(lvl => lvl >= 14)
        .sort((a, b) => a - b);

    const renderRow = (lvl) => {
        const rewards = townHallStarBonusData[lvl] || { shiny: 0, glowy: 0, starry: 0 };
        const isCurrent = lvl === currentTH;
        return `
            <div class="th-rewards-row ${isCurrent ? 'is-current' : ''}">
                <span class="th-rewards-th-tag">${translate('views.equipment.thShort', { level: lvl })}</span>
                <span class="th-rewards-ores">
                    <span class="th-rewards-ore-val shiny">${formatNum(rewards.shiny)}</span>
                    <span class="th-rewards-ore-sep">&middot;</span>
                    <span class="th-rewards-ore-val glowy">${formatNum(rewards.glowy)}</span>
                    <span class="th-rewards-ore-sep">&middot;</span>
                    <span class="th-rewards-ore-val starry">${formatNum(rewards.starry)}</span>
                </span>
            </div>
        `;
    };

    const body = `
        ${heroHtml}
        <div class="th-rewards-grid">
            <div class="th-rewards-col">${col1Levels.map(renderRow).join('')}</div>
            <div class="th-rewards-col">${col2Levels.map(renderRow).join('')}</div>
        </div>
    `;

    const footer = translate('views.income.starBonus.thUnlockNote');

    return { header, body, footer };
}

/**
 * Resolves formatted popover header, body, and footer content for income card help triggers.
 * @param {Element|string|any} btnOrKey - Target button element or string translation key.
 * @returns {string|{ header?: string|null, body: string, footer?: string|null }}
 */
function getIncomeCardPopoverContent(btnOrKey) {
    const infoKey = typeof btnOrKey === 'string' ? btnOrKey : btnOrKey.getAttribute('data-info');
    let header = null;
    let body = '';
    let footer = null;

    if (typeof btnOrKey === 'object' && btnOrKey) {
        const headerKey = btnOrKey.getAttribute('data-info-header-key') || btnOrKey.getAttribute('data-info-title-key');
        if (headerKey) {
            header = translate(headerKey);
        }
    }

    if (infoKey === 'modifier') {
        return getBattleModifierInfoPopoverContent();
    }
    if (infoKey === 'player.addPlayerHelp') {
        body = getAddPlayerHelpContent();
    } else if (infoKey === 'views.income.craftPass.chestsPopoverTitle') {
        return getCraftPassChestsPopoverContent();
    } else if (infoKey === 'views.income.craftPass.prelevelPopoverTitle') {
        return getCraftPassPrelevelPopoverContent();
    } else if (infoKey === 'views.income.starBonus.thRewardsTitle') {
        return getStarBonusThRewardsPopoverContent();
    } else if (infoKey === 'entities.magicItemDescriptions.starBonusSnack') {
        const itemNameText = translate('entities.magicItems.starBonusSnack');
        const descText = translate(infoKey);
        const magicItemBadge = translate('views.heroJourney.nodes.magicItemBadge');
        const headerHtml = `
            <clashcalc-assets-image src="/assets/magicItems/starBonusSnack.png" alt="${itemNameText}" class="popover-img" width="22" height="22"></clashcalc-assets-image>
            <div class="popover-title-group">
                <span class="popover-title">${itemNameText}</span>
                <span class="popover-badge">${magicItemBadge}</span>
            </div>
        `;
        body = `<p>${descText}</p>`;
        return { header: headerHtml, body, footer: null };
    } else if (infoKey === 'views.income.supercellEvents.help') {
        const currentLang = state.uiSettings?.language || 'en';
        const eventLink = renderExternalLinkHtml(
            getSupercellEventUrl(currentLang),
            translate('views.income.supercellEvents.officialSiteName')
        );
        body = translate(infoKey, { link: eventLink });
    } else if (infoKey === 'views.income.eventPass.bonusTrackMedalsHelp') {
        const currentLang = state.uiSettings?.language || 'en';
        const storeLang = currentLang === 'de' ? 'de' : 'en';
        const storeLink = renderExternalLinkHtml(
            `https://store.supercell.com/${storeLang}/clashofclans`,
            translate('views.income.eventPass.supercellStore')
        );
        body = translate(infoKey, { link: storeLink });
    } else if (infoKey === 'views.equipment.badgeRarityHelp' && typeof btnOrKey === 'object' && btnOrKey) {
        const rarity = btnOrKey.getAttribute('data-info-rarity') || btnOrKey.textContent.trim();
        body = translate('views.equipment.badgeRarityHelp', { rarity });
    } else if (infoKey === 'views.equipment.heroJourneyPreLevelInfo' && typeof btnOrKey === 'object' && btnOrKey) {
        const th = btnOrKey.getAttribute('data-info-th') || '';
        const node = btnOrKey.getAttribute('data-info-node') || '';
        const level = btnOrKey.getAttribute('data-info-level') || '';
        body = translate('views.equipment.heroJourneyPreLevelInfo', { th, node, level });
    } else {
        body = translate(infoKey);
    }

    // Allow element to supply custom footer text or translation key via data attributes
    if (typeof btnOrKey === 'object' && btnOrKey) {
        const customFooterKey = btnOrKey.getAttribute('data-info-footer-key');
        const customFooter = btnOrKey.getAttribute('data-info-footer');
        if (customFooterKey) {
            footer = translate(customFooterKey);
        } else if (customFooter) {
            footer = escapeHTML(customFooter);
        }
    }

    // Automatic recommendation last updated date footer for rec badges
    if (!footer && infoKey && infoKey.startsWith('views.equipment.rec')) {
        const formattedDate = formatRegionalDate(EQUIPMENT_RECOMMENDATIONS_LAST_UPDATED);
        footer = translate('views.equipment.recommendationsLastUpdated', { date: formattedDate });
    }

    return header ? { header, body, footer } : { body, footer };
}

/**
 * Renders summary ore totals and currency costs in the Home income card.
 * @param {Partial<import('../../core/types.js').IncomeTimeframeRates>} [totalIncome] - Aggregated ore income totals across all sources.
 * @param {Partial<import('../../core/types.js').UISettingsState>} [uiSettings] - Active UI settings object.
 * @param {Record<string, number>} [totalMoneyCost] - Aggregated monetary and resource costs.
 */
export function renderIncomeCard(totalIncome = {}, uiSettings = {}, totalMoneyCost = {}) {
    const timeframeSelect = dom.income?.home?.incomeCard?.timeframe;

    if (!timeframeSelect) return;

    const timeframe = uiSettings?.summaryTimeframe || 'monthly';
    timeframeSelect.value = timeframe;

    const footerShiny = dom.income?.home?.incomeCard?.table?.totalRow?.shiny;
    const footerGlowy = dom.income?.home?.incomeCard?.table?.totalRow?.glowy;
    const footerStarry = dom.income?.home?.incomeCard?.table?.totalRow?.starry;

    updateCalculatedValue(footerShiny, totalIncome?.shiny || 0);
    updateCalculatedValue(footerGlowy, totalIncome?.glowy || 0);
    updateCalculatedValue(footerStarry, totalIncome?.starry || 0);

    const homeResourceElements = dom.income?.home?.incomeCard?.resources;
    if (homeResourceElements?.moneyValue) {
        const currencyCode = uiSettings?.currency?.code || 'USD';
        const selectedCurrencyKey = currencyCode.toUpperCase();
        const moneyValue = totalMoneyCost?.[selectedCurrencyKey] ?? totalMoneyCost?.USD ?? 0;
        const symbol = currencyData[currencyCode]?.symbol || '$';
        const decimals = currencyData[currencyCode]?.decimals ?? 2;
        updateCalculatedValue(homeResourceElements.moneyValue, toMajorUnits(moneyValue, currencyCode), decimals);
        if (homeResourceElements.moneySymbol && homeResourceElements.moneySymbol.textContent !== symbol) {
            homeResourceElements.moneySymbol.textContent = symbol;
        }
    }
}
