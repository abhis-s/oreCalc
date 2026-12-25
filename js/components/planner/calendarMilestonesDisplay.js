import { translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';

import { calculateCumulativeOres } from '../../utils/chipManager.js';
import { formatDate } from '../../utils/dateUtils.js';
import { getEquipmentDisplayName } from '../../utils/equipmentMetadata.js';
import { formatNumber } from '../../utils/numberFormatter.js';
import { escapeHTML } from '../../utils/stringUtils.js';

import { getHeroColor, getMidnightUTCTime } from './calendarScheduler.js';

/**
 * Tooltip handler for equipment milestone badge mouse enter.
 * @param {MouseEvent} e
 * @param {Object} item
 */
export function handleEquipmentBadgeMouseEnter(e, item) {
    e.stopPropagation();
    const badge = /** @type {HTMLElement} */ (e.currentTarget);

    const existingTooltip = document.getElementById('active-calendar-tooltip');
    if (existingTooltip) existingTooltip.remove();

    const tooltip = document.createElement('div');
    tooltip.classList.add('ore-tooltip');
    tooltip.id = 'active-calendar-tooltip';
    tooltip.setAttribute('role', 'tooltip');
    badge.setAttribute('aria-describedby', 'active-calendar-tooltip');

    const rawEquipName = item.key || item.name || '';
    const translatedEquipName = getEquipmentDisplayName(rawEquipName);
    const targetLvl = item.targetLevel || 1;
    const lvlPrefix = translate('views.equipment.lvl');
    const currentLang = state.uiSettings?.language || 'en';
    const bottleneckHtml = item.bottleneckOre
        ? `<div class="tooltip-bottleneck">${escapeHTML(translate('views.income.ores.bottleneckLabel'))}: ${escapeHTML(translate(`entities.ores.${item.bottleneckOre}`))}</div>`
        : (item.blockedByReleaseDate && item.releaseDate
            ? `<div class="tooltip-bottleneck">${escapeHTML(translate('views.equipment.estimatedRelease', { date: formatDate(item.releaseDate, { month: 'short', day: 'numeric', year: 'numeric' }, currentLang) }))}</div>`
            : '');

    let requiredHtml = '';
    if (item.requiredOres) {
        requiredHtml = `
            <div class="tooltip-req-ores">
                ${item.requiredOres.shiny > 0 ? `<span>${formatNumber(item.requiredOres.shiny)} <clashcalc-assets-image src="assets/shiny_ore.png" alt="${translate('entities.ores.shiny')}"></clashcalc-assets-image></span>` : ''}
                ${item.requiredOres.glowy > 0 ? `<span>${formatNumber(item.requiredOres.glowy)} <clashcalc-assets-image src="assets/glowy_ore.png" alt="${translate('entities.ores.glowy')}"></clashcalc-assets-image></span>` : ''}
                ${item.requiredOres.starry > 0 ? `<span>${formatNumber(item.requiredOres.starry)} <clashcalc-assets-image src="assets/starry_ore.png" alt="${translate('entities.ores.starry')}"></clashcalc-assets-image></span>` : ''}
            </div>
        `;
    }

    tooltip.innerHTML = `
        <div class="tooltip-header" style="color: ${escapeHTML(getHeroColor(item.heroName))};">${escapeHTML(translatedEquipName)} (${escapeHTML(lvlPrefix)} ${escapeHTML(String(targetLvl))})</div>
        ${item.message ? `<div class="tooltip-message">${escapeHTML(item.message)}</div>` : ''}
        ${bottleneckHtml}
        ${requiredHtml}
    `;

    document.body.appendChild(tooltip);

    tooltip.style.position = 'absolute';

    const rect = badge.getBoundingClientRect();
    const tooltipRect = tooltip.getBoundingClientRect();
    const scrollX = window.scrollX || window.pageXOffset;
    const scrollY = window.scrollY || window.pageYOffset;

    let centerX = rect.left + rect.width / 2;
    const margin = 10;

    if (centerX - tooltipRect.width / 2 < margin) {
        centerX = margin + tooltipRect.width / 2;
    } else if (centerX + tooltipRect.width / 2 > window.innerWidth - margin) {
        centerX = window.innerWidth - margin - tooltipRect.width / 2;
    }

    let top = rect.top + scrollY - 8;
    let transform = 'translate(-50%, -100%)';

    if (rect.top - tooltipRect.height - 8 < margin && rect.bottom + tooltipRect.height + 8 < window.innerHeight) {
        top = rect.bottom + scrollY + 8;
        transform = 'translate(-50%, 0)';
    }

    tooltip.style.left = `${centerX + scrollX}px`;
    tooltip.style.top = `${top}px`;
    tooltip.style.transform = transform;
}

/**
 * Tooltip handler for equipment milestone badge mouse leave.
 * @param {MouseEvent} [e]
 */
export function handleEquipmentBadgeMouseLeave(e) {
    if (e?.currentTarget && typeof e.currentTarget.removeAttribute === 'function') {
        e.currentTarget.removeAttribute('aria-describedby');
    }
    const tooltip = document.getElementById('active-calendar-tooltip');
    if (tooltip) tooltip.remove();
}

/**
 * Tooltip handler for day cell hover.
 * @param {MouseEvent} e
 * @param {{ milestones?: Record<string, Array<any>>, ranges?: Array<{ start: number, end: number, item: any }> }} [activeEquipmentSchedule]
 */
export function handleDayCellMouseEnter(e, activeEquipmentSchedule = { milestones: {}, ranges: [] }) {
    const dayCell = /** @type {HTMLElement} */ (e.currentTarget);
    const dateString = dayCell.dataset.date;
    if (!dateString) return;

    const [year, month, day] = dateString.split('-').map(Number);
    const targetDate = new Date(Date.UTC(year, month - 1, day));
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    if (targetDate < today) return;

    const existingTooltip = document.getElementById('active-calendar-tooltip');
    if (existingTooltip) existingTooltip.remove();

    const currentLang = state.uiSettings?.language || 'en';
    const cumulativeOres = calculateCumulativeOres(targetDate, state.storedOres);
    const formattedDate = formatDate(targetDate, { month: 'short', day: 'numeric', weekday: 'short' }, currentLang);

    const cellTime = getMidnightUTCTime(targetDate);
    const activeRange = activeEquipmentSchedule.ranges ? activeEquipmentSchedule.ranges.find(r => cellTime >= r.start && cellTime <= r.end) : null;
    let inProgressHtml = '';

    if (activeRange && activeRange.item) {
        const dayMilestones = activeEquipmentSchedule.milestones?.[dateString] || [];
        let displayItem = activeRange.item;
        for (const m of dayMilestones) {
            if (
                m.heroName === activeRange.item.heroName &&
                m.name === activeRange.item.name &&
                (m.targetLevel || 0) > (displayItem.targetLevel || 0)
            ) {
                displayItem = m;
            }
        }
        const compDateObj = new Date(activeRange.end);
        const compDateFormatted = formatDate(compDateObj, { month: 'short', day: 'numeric', weekday: 'short' }, currentLang);
        const heroColor = getHeroColor(displayItem.heroName);
        const translatedItemName = getEquipmentDisplayName(displayItem.key || displayItem.name);
        const lvlPrefix = translate('views.equipment.lvl');

        const safeHeroColor = escapeHTML(heroColor);
        const safeItemName = escapeHTML(translatedItemName);
        inProgressHtml = `
            <div class="tooltip-in-progress">
                <div class="in-progress-title">${escapeHTML(translate('views.income.ores.byLabel'))}: ${escapeHTML(compDateFormatted)}</div>
                <div class="in-progress-badge" style="--equip-color: ${safeHeroColor}; border-color: ${safeHeroColor};">
                    ${displayItem.image ? `<clashcalc-assets-image src="${escapeHTML(displayItem.image)}" class="in-progress-icon" alt="${safeItemName}"></clashcalc-assets-image>` : `<span class="in-progress-fallback">${escapeHTML((displayItem.name || '').substring(0, 2).toUpperCase())}</span>`}
                    <span class="in-progress-level">${escapeHTML(lvlPrefix)} ${escapeHTML(String(displayItem.targetLevel ?? ''))}</span>
                </div>
            </div>
        `;
    }

    let storageFullHtml = '';
    const storageOresAttr = dayCell.dataset.storageFullOres;
    if (storageOresAttr) {
        const itemsHtml = storageOresAttr
            .split(',')
            .filter(Boolean)
            .map(ore => {
                const safeOre = escapeHTML(ore);
                const safeOreName = escapeHTML(translate(`entities.ores.${ore}`));
                return `
                    <div class="tooltip-storage-full-item">
                        <clashcalc-assets-image src="assets/${safeOre}_ore.png" class="ore-icon-small" alt="${safeOreName}"></clashcalc-assets-image>
                        <span>${escapeHTML(translate('views.planner.storageAlreadyFull', { ore: safeOreName }))}</span>
                    </div>
                `;
            })
            .join('');
        if (itemsHtml) {
            storageFullHtml = `<div class="tooltip-storage-full">${itemsHtml}</div>`;
        }
    }

    const tooltip = document.createElement('div');
    tooltip.classList.add('ore-tooltip');
    tooltip.id = 'active-calendar-tooltip';
    tooltip.setAttribute('role', 'tooltip');
    dayCell.setAttribute('aria-describedby', 'active-calendar-tooltip');
    tooltip.innerHTML = `
        <div class="tooltip-header">${formattedDate}</div>
        <div class="ore-count-item"><span>${formatNumber(cumulativeOres.shiny)}</span> <clashcalc-assets-image src="assets/shiny_ore.png" alt="${translate('entities.ores.shiny')}" class="ore-icon-small"></clashcalc-assets-image></div>
        <div class="ore-count-item"><span>${formatNumber(cumulativeOres.glowy)}</span> <clashcalc-assets-image src="assets/glowy_ore.png" alt="${translate('entities.ores.glowy')}" class="ore-icon-small"></clashcalc-assets-image></div>
        <div class="ore-count-item"><span>${formatNumber(cumulativeOres.starry)}</span> <clashcalc-assets-image src="assets/starry_ore.png" alt="${translate('entities.ores.starry')}" class="ore-icon-small"></clashcalc-assets-image></div>
        ${storageFullHtml}
        ${inProgressHtml}
    `;

    document.body.appendChild(tooltip);

    tooltip.style.position = 'absolute';

    const rect = dayCell.getBoundingClientRect();
    const tooltipRect = tooltip.getBoundingClientRect();
    const scrollX = window.scrollX || window.pageXOffset;
    const scrollY = window.scrollY || window.pageYOffset;

    let centerX = rect.left + rect.width / 2;
    const margin = 10;

    if (centerX - tooltipRect.width / 2 < margin) {
        centerX = margin + tooltipRect.width / 2;
    } else if (centerX + tooltipRect.width / 2 > window.innerWidth - margin) {
        centerX = window.innerWidth - margin - tooltipRect.width / 2;
    }

    let top = rect.top + scrollY - 8;
    let transform = 'translate(-50%, -100%)';

    if (rect.top - tooltipRect.height - 8 < margin && rect.bottom + tooltipRect.height + 8 < window.innerHeight) {
        top = rect.bottom + scrollY + 8;
        transform = 'translate(-50%, 0)';
    }

    tooltip.style.left = `${centerX + scrollX}px`;
    tooltip.style.top = `${top}px`;
    tooltip.style.transform = transform;
}

/**
 * Tooltip handler for day cell mouse leave.
 * @param {MouseEvent} [e]
 */
export function handleDayCellMouseLeave(e) {
    if (e?.currentTarget && typeof e.currentTarget.removeAttribute === 'function') {
        e.currentTarget.removeAttribute('aria-describedby');
    }
    const tooltip = document.getElementById('active-calendar-tooltip');
    if (tooltip) tooltip.remove();
}
