import { ORE_TYPES, STORAGE_LIMITS } from '../../core/constants.js';
import { translate } from '../../i18n/translator.js';

import { selectIsEquipmentMaxed, selectStorageMetrics } from '../../core/selectors.js';
import { state } from '../../core/state.js';

import { checkAndGenerateRecurringChips } from '../../utils/chipManager.js';
import { formatDate, formatRelativeUnit, getDateOfWeek, getISOWeekNumber, getMaxDate, getMinDate } from '../../utils/dateUtils.js';
import { formatUnitValue } from '../../utils/numberFormatter.js';
import { escapeHTML } from '../../utils/stringUtils.js';

import { generateMonthGrid, generateWeekGrid } from './calendarGridDisplay.js';
import {
    renderMonthChips,
    updateActiveChip,
    updateHeader
} from './calendarMonthChipsDisplay.js';
import { getCurrentView, getEquipmentSchedule } from './calendarScheduler.js';
import { renderIncomeChips } from './incomeChipsDisplay.js';
import { calculateStorageForecast } from '../../domain/equipment/storageForecastDomain.js';

let animateNextRender = false;
let activeEquipmentSchedule = { milestones: {}, ranges: [] };
let activeStorageForecast = null;
/** @type {number | null} */
let pendingBufferRafId = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let pendingBufferTimerId = null;
/** @type {(() => void) | null} */
let pendingBufferFlushFn = null;

/**
 * Cancels any pending post-paint adjacent calendar buffer mount job.
 */
function cancelPendingCalendarBuffers() {
    if (pendingBufferRafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(pendingBufferRafId);
        pendingBufferRafId = null;
    }
    if (pendingBufferTimerId !== null) {
        clearTimeout(pendingBufferTimerId);
        pendingBufferTimerId = null;
    }
    pendingBufferFlushFn = null;
}

/**
 * Synchronously mounts any pending adjacent swipe-buffer calendar grids before a gesture starts.
 * @returns {boolean} True if a pending buffer mount ran synchronously.
 */
export function flushPendingCalendarBuffers() {
    const flushFn = pendingBufferFlushFn;
    cancelPendingCalendarBuffers();
    if (typeof flushFn === 'function') {
        flushFn();
        return true;
    }
    return false;
}

/**
 * Schedules adjacent swipe-buffer grid mounting post-paint while keeping it flushable on gesture start.
 * @param {() => void} mountFn
 */
function scheduleCalendarBufferMount(mountFn) {
    cancelPendingCalendarBuffers();
    pendingBufferFlushFn = mountFn;
    const runFlush = () => {
        pendingBufferTimerId = null;
        flushPendingCalendarBuffers();
    };
    if (typeof requestAnimationFrame === 'function') {
        pendingBufferRafId = requestAnimationFrame(() => {
            pendingBufferRafId = null;
            pendingBufferTimerId = setTimeout(runFlush, 0);
        });
    } else {
        pendingBufferTimerId = setTimeout(runFlush, 0);
    }
}

/**
 * Gets the current active storage forecast.
 * @returns {any}
 */
export function getActiveStorageForecast() {
    return activeStorageForecast;
}

const COUNTDOWN_TILE_CLASSES = {
    shiny: 'storage-countdown-tile--shiny',
    glowy: 'storage-countdown-tile--glowy',
    starry: 'storage-countdown-tile--starry'
};

/**
 * Patches an existing countdown telemetry tile element in place to avoid tearing down SVG/image nodes.
 *
 * @param {HTMLButtonElement} tileEl
 * @param {{ ore: string, dateStr: string, oreShort: string, isFull: boolean, valueText: string, ariaText: string, pct: number }} model
 */
function syncCountdownTile(tileEl, model) {
    if (tileEl.dataset.targetDate !== model.dateStr) {
        tileEl.dataset.targetDate = model.dateStr;
    }
    if (tileEl.title !== model.ariaText) {
        tileEl.title = model.ariaText;
    }
    if (tileEl.getAttribute('aria-label') !== model.ariaText) {
        tileEl.setAttribute('aria-label', model.ariaText);
    }
    tileEl.classList.toggle('is-full', model.isFull);

    const nameEl = tileEl.querySelector('.storage-countdown-name');
    if (nameEl && nameEl.textContent !== model.oreShort) {
        nameEl.textContent = model.oreShort;
    }
    const valueEl = tileEl.querySelector('.storage-countdown-value');
    if (valueEl && valueEl.textContent !== model.valueText) {
        valueEl.textContent = model.valueText;
    }
    const fillEl = /** @type {HTMLElement | null} */ (tileEl.querySelector('.storage-countdown-meter-fill'));
    const widthStr = `${model.pct}%`;
    if (fillEl && fillEl.style.width !== widthStr) {
        fillEl.style.width = widthStr;
    }
}

/**
 * Renders or updates the compact storage full countdown telemetry strip above the calendar track.
 *
 * @param {HTMLElement | null} container
 * @param {any} forecast
 */
function renderStorageCountdownStrip(container, forecast) {
    if (!container) return;

    if (!forecast || !forecast.firstFullDates) {
        if (!container.hidden || container.childElementCount > 0) {
            container.hidden = true;
            container.replaceChildren();
        }
        return;
    }

    const fullShortText = translate('views.equipment.storageFullShort');
    const todayShortText = translate('views.planner.dayOverview.todayBadge');
    const metrics = selectStorageMetrics(state);
    const currentLang = state.uiSettings?.language || 'en';

    /** @type {Array<{ ore: string, dateStr: string, oreShort: string, isFull: boolean, valueText: string, ariaText: string, pct: number }>} */
    const tileModels = [];
    for (const ore of ORE_TYPES) {
        const fullInfo = forecast.firstFullDates[ore];
        if (!fullInfo) continue;

        const oreShort = translate(`entities.ores.${ore}Short`);
        const oreName = translate(`entities.ores.${ore}`);
        const isFull = Boolean(fullInfo.alreadyFull);
        const valueText = isFull
            ? fullShortText
            : (fullInfo.daysFromToday === 0 ? todayShortText : formatUnitValue(fullInfo.daysFromToday, 'day', { unitDisplay: 'narrow' }));
        const ariaText = isFull
            ? translate('views.planner.storageAlreadyFull', { ore: oreName })
            : translate('views.planner.storageFullWhen', {
                ore: oreName,
                when: formatRelativeUnit(fullInfo.daysFromToday, 'day', { locale: currentLang })
            });
        const limit = STORAGE_LIMITS[ore] || 1;
        const rawAmount = Number(state.storedOres?.[ore]) || 0;
        const pct = metrics?.[ore]?.clampedPct ?? Math.min(100, Math.round((rawAmount / limit) * 100));

        tileModels.push({ ore, dateStr: fullInfo.dateStr, oreShort, isFull, valueText, ariaText, pct });
    }

    if (tileModels.length === 0) {
        if (!container.hidden || container.childElementCount > 0) {
            container.hidden = true;
            container.replaceChildren();
        }
        return;
    }

    const titleText = translate('views.planner.storageCountdownStrip');
    const existingInner = container.querySelector('.calendar-storage-countdown-inner');
    const existingTiles = existingInner
        ? /** @type {HTMLButtonElement[]} */ ([...existingInner.querySelectorAll('.storage-countdown-tile')])
        : [];
    const canPatchInPlace = existingTiles.length === tileModels.length && existingTiles.every((el, idx) => {
        const fill = /** @type {HTMLElement | null} */ (el.querySelector('.storage-countdown-meter-fill'));
        return fill?.dataset?.ore === tileModels[idx].ore;
    });

    if (canPatchInPlace && existingInner) {
        const titleSpan = existingInner.querySelector('[data-i18n="views.planner.storageCountdownStrip"]');
        if (titleSpan && titleSpan.textContent !== titleText) {
            titleSpan.textContent = titleText;
        }
        existingTiles.forEach((tileEl, idx) => syncCountdownTile(tileEl, tileModels[idx]));
        container.hidden = false;
        return;
    }

    const tilesMarkup = tileModels.map(m => {
        const tileClass = COUNTDOWN_TILE_CLASSES[m.ore];
        const fullClass = m.isFull ? ' is-full' : '';
        return `
            <button type="button" class="storage-countdown-tile ${tileClass}${fullClass}" data-target-date="${m.dateStr}" title="${escapeHTML(m.ariaText)}" aria-label="${escapeHTML(m.ariaText)}">
                <span class="storage-countdown-tile-main">
                    <clashcalc-assets-image src="assets/${m.ore}_ore.png" loading="eager" class="storage-countdown-icon"></clashcalc-assets-image>
                    <span class="storage-countdown-name">${escapeHTML(m.oreShort)}</span>
                    <span class="storage-countdown-value">${escapeHTML(m.valueText)}</span>
                </span>
                <span class="storage-countdown-meter" aria-hidden="true">
                    <span class="storage-countdown-meter-fill" data-ore="${m.ore}"></span>
                </span>
            </button>
        `;
    }).join('');

    container.innerHTML = `
        <div class="calendar-storage-countdown-inner">
            <span class="storage-countdown-title">
                <clashcalc-assets-svg name="timer" class="storage-countdown-title-icon"></clashcalc-assets-svg>
                <span data-i18n="views.planner.storageCountdownStrip">${escapeHTML(titleText)}</span>
            </span>
            <div class="storage-countdown-tiles">
                ${tilesMarkup}
            </div>
        </div>
    `;

    const renderedTiles = /** @type {HTMLButtonElement[]} */ ([...container.querySelectorAll('.storage-countdown-tile')]);
    renderedTiles.forEach((tileEl, idx) => syncCountdownTile(tileEl, tileModels[idx]));

    container.hidden = false;
}

/**
 * Positions the calendar carousel track at the specified index.
 * @param {number} index
 * @param {boolean} [animated=false]
 */
export function positionTrackAtIndex(index, animated = false) {
    const calendarContainer = document.getElementById('calendar-container');
    const calendarTrack = document.getElementById('calendar-track');
    if (!calendarContainer || !calendarTrack) return;

    calendarTrack.style.transition = animated ? 'transform 0.22s ease-out' : 'none';
    calendarTrack.style.transform = `translateX(${-(index * 100) / 3}%)`;

    const activeGrid = calendarTrack.children[index];
    if (activeGrid) {
        requestAnimationFrame(() => {
            const height = /** @type {HTMLElement} */ (activeGrid).offsetHeight;
            if (height > 0) {
                calendarContainer.style.transition = animated ? 'height 0.22s cubic-bezier(0.4, 0, 0.2, 1)' : 'none';
                calendarContainer.style.height = `${height}px`;
            } else {
                calendarContainer.style.height = '';
            }
        });
    } else {
        calendarContainer.style.height = '';
    }
}

/**
 * Sets animation parameters for the next calendar render.
 * @param {boolean|string} [val]
 * @param {number} [delay=0.2]
 */
export function setAnimateNextRender(val, delay = 0.2) {
    animateNextRender = false;
}

/**
 * Renders the full calendar track grids, headers, and unplaced income chips.
 * @param {Object} plannerState
 */
export function renderCalendar(plannerState) {
    if (!plannerState || !plannerState.calendar?.view?.month) return;

    const isPlannerTab = state.activeTab === 'planner-tab';
    if (!isPlannerTab) {
        plannerState.calendar.isDirty = true;
        return;
    }

    plannerState.calendar.isDirty = false;
    cancelPendingCalendarBuffers();
    document.getElementById('active-calendar-tooltip')?.remove();
    document.querySelectorAll('.active-chip-tooltip-element').forEach(el => el.remove());

    checkAndGenerateRecurringChips();

    const calendarContainer = document.getElementById('calendar-container');
    const calendarTrack = document.getElementById('calendar-track');
    if (!calendarTrack) return;

    const previousHeight = (calendarContainer && calendarTrack.children.length > 0) ? calendarContainer.offsetHeight : 0;
    if (previousHeight > 0 && calendarContainer) {
        calendarContainer.style.minHeight = `${previousHeight}px`;
    }

    calendarTrack.replaceChildren();

    const settings = state.planner.calendar.settings;
    if (settings.showEquipmentMilestones !== false || settings.highlightUpgradeRanges !== false) {
        activeEquipmentSchedule = getEquipmentSchedule();
    } else {
        activeEquipmentSchedule = { milestones: {}, ranges: [] };
    }

    const countdownStrip = document.getElementById('calendar-storage-countdown-strip');
    const isEquipmentMaxed = selectIsEquipmentMaxed(state);
    const showStorageMilestones = isEquipmentMaxed && settings.showStorageMilestones !== false;
    if (showStorageMilestones) {
        const today = new Date();
        const maxBound = getMaxDate();
        const endDate = new Date(Date.UTC(maxBound.year, maxBound.month, 0));
        activeStorageForecast = calculateStorageForecast(state, today, endDate, activeEquipmentSchedule);
        renderStorageCountdownStrip(countdownStrip, activeStorageForecast);
    } else {
        activeStorageForecast = null;
        if (countdownStrip) {
            countdownStrip.hidden = true;
            countdownStrip.replaceChildren();
        }
    }

    const currentView = getCurrentView();

    if (currentView === 'monthly') {
        calendarTrack.classList.remove('weekly-view-grid');
        const [yearStr, monthStr] = plannerState.calendar.view.month.split('-');
        const currentYear = parseInt(yearStr, 10);
        const currentMonth = parseInt(monthStr, 10) - 1;

        const currentDate = new Date(Date.UTC(currentYear, currentMonth, 1));
        const currentMonthGrid = generateMonthGrid(currentDate, plannerState, activeEquipmentSchedule, activeStorageForecast);
        calendarTrack.appendChild(currentMonthGrid);
        positionTrackAtIndex(0);

        const currentLang = state.uiSettings?.language || 'en';
        updateHeader(formatDate(currentDate, { month: 'long', year: 'numeric' }, currentLang));
        renderIncomeChips(currentYear, currentMonth);

        // Mount adjacent swipe buffer months after first paint while keeping them flushable on swipe start
        const hasPrev = currentYear > getMinDate().year || (currentYear === getMinDate().year && currentMonth > getMinDate().month - 1);
        scheduleCalendarBufferMount(() => {
            if (calendarTrack.isConnected && calendarTrack.children.length === 1 && calendarTrack.contains(currentMonthGrid)) {
                if (hasPrev) {
                    const prevDate = new Date(Date.UTC(currentYear, currentMonth - 1, 1));
                    const prevMonthGrid = generateMonthGrid(prevDate, plannerState, activeEquipmentSchedule, activeStorageForecast);
                    calendarTrack.insertBefore(prevMonthGrid, currentMonthGrid);
                }
                const nextDate = new Date(Date.UTC(currentYear, currentMonth + 1, 1));
                const nextMonthGrid = generateMonthGrid(nextDate, plannerState, activeEquipmentSchedule, activeStorageForecast);
                calendarTrack.appendChild(nextMonthGrid);

                positionTrackAtIndex(hasPrev ? 1 : 0);
            }
        });
    } else if (currentView === 'weekly') {
        calendarTrack.classList.add('weekly-view-grid');
        const [yearStr, weekStr] = plannerState.calendar.view.week.split('-');
        const currentYear = parseInt(yearStr, 10);
        const currentWeek = parseInt(weekStr, 10);

        const currentWeekStartDate = getDateOfWeek(currentWeek, currentYear);
        const currentWeekGrid = generateWeekGrid(currentWeekStartDate, plannerState, activeEquipmentSchedule, activeStorageForecast);
        calendarTrack.appendChild(currentWeekGrid);
        positionTrackAtIndex(0);

        const minDate = new Date(Date.UTC(getMinDate().year, getMinDate().month - 1, 1));
        const [minYearWeek, minWeekNumber] = getISOWeekNumber(minDate);
        const hasPrevWeek = currentYear > minYearWeek || (currentYear === minYearWeek && currentWeek > minWeekNumber);

        scheduleCalendarBufferMount(() => {
            if (calendarTrack.isConnected && calendarTrack.children.length === 1 && calendarTrack.contains(currentWeekGrid)) {
                if (hasPrevWeek) {
                    const prevWeekDate = new Date(currentWeekStartDate);
                    prevWeekDate.setUTCDate(prevWeekDate.getUTCDate() - 7);
                    const [prevWeekYear, prevWeekNumber] = getISOWeekNumber(prevWeekDate);
                    const prevWeekStartDate = getDateOfWeek(prevWeekNumber, prevWeekYear);
                    const prevWeekGrid = generateWeekGrid(prevWeekStartDate, plannerState, activeEquipmentSchedule, activeStorageForecast);
                    calendarTrack.insertBefore(prevWeekGrid, currentWeekGrid);
                }
                const nextWeekDate = new Date(currentWeekStartDate);
                nextWeekDate.setUTCDate(nextWeekDate.getUTCDate() + 7);
                const [nextWeekYear, nextWeekNumber] = getISOWeekNumber(nextWeekDate);
                const nextWeekStartDate = getDateOfWeek(nextWeekNumber, nextWeekYear);
                const nextWeekGrid = generateWeekGrid(nextWeekStartDate, plannerState, activeEquipmentSchedule, activeStorageForecast);
                calendarTrack.appendChild(nextWeekGrid);

                positionTrackAtIndex(hasPrevWeek ? 1 : 0);
            }
        });

        const weekEndDate = new Date(currentWeekStartDate);
        weekEndDate.setUTCDate(weekEndDate.getUTCDate() + 6);

        let displayMonth = currentWeekStartDate.getUTCMonth();
        let displayYear = currentWeekStartDate.getUTCFullYear();

        const minBound = getMinDate();
        const maxBound = getMaxDate();

        if (displayYear < minBound.year || (displayYear === minBound.year && displayMonth < minBound.month - 1)) {
            displayMonth = minBound.month - 1;
            displayYear = minBound.year;
        } else if (weekEndDate.getUTCFullYear() > maxBound.year || (weekEndDate.getUTCFullYear() === maxBound.year && weekEndDate.getUTCMonth() > maxBound.month - 1)) {
            displayMonth = maxBound.month - 1;
            displayYear = maxBound.year;
        }

        const currentLang = state.uiSettings?.language || 'en';
        const monthName = formatDate(new Date(Date.UTC(displayYear, displayMonth, 1)), { month: 'short' }, currentLang);
        updateHeader(translate('time.weekOfYear', { week: currentWeek, year: currentYear, month: monthName }));
        renderIncomeChips(displayYear, displayMonth);
    }

    const monthChipContainer = document.getElementById('month-chip-container');
    if (monthChipContainer && monthChipContainer.children.length === 0) {
        renderMonthChips();
    } else {
        updateActiveChip();
    }

    if (animateNextRender) {
        setTimeout(() => {
            animateNextRender = false;
        }, 500);
    }

    requestAnimationFrame(() => {
        if (calendarContainer) {
            calendarContainer.style.minHeight = '';
        }
    });

    if (typeof document !== 'undefined') {
        document.dispatchEvent(new CustomEvent('calendarRendered'));
    }
}
