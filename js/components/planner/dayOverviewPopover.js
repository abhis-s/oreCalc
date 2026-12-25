/**
 * dayOverviewPopover.js
 * Accessible singleton Popover controller managing positioning, dismiss lifecycle,
 * and interactive day-reassignment / removal actions.
 */

import { state } from '../../core/state.js';
import { translate } from '../../i18n/translator.js';
import { formatDate } from '../../utils/dateUtils.js';

import { getActiveStorageForecast } from './calendarDisplay.js';
import { reassignChipToDate } from './calendarDragDrop.js';
import { getActiveTrackIndex } from './calendarGestures.js';
import { getEquipmentSchedule } from './calendarScheduler.js';
import { openCreateCustomChipsModal } from './createCustomChipsModalInputs.js';
import {
    buildDayOverviewPopoverHtml,
    buildReassignPanelHtml,
    resolveDayChipItems
} from './dayOverviewPopoverDisplay.js';
import { handleChipDropOnContainer } from './incomeChipsInputs.js';

let dayPopoverElem = null;
let activeDayCell = null;
let isListenersBound = false;
let isRefreshingPopover = false;

/**
 * Finds the active day cell element matching a YYYY-MM-DD date on the current calendar slide.
 * @param {string} dateStr
 * @returns {HTMLElement | null}
 */
function findRenderedDayCell(dateStr) {
    const track = document.getElementById('calendar-track');
    if (!track) return null;
    const activeIndex = Math.min(Math.max(0, track.children.length - 1), getActiveTrackIndex());
    const activeSlide = track.children[activeIndex] || track.firstElementChild;
    return /** @type {HTMLElement | null} */ (
        activeSlide?.querySelector(`.day-cell[data-date="${dateStr}"]:not(.other-month)`)
        || activeSlide?.querySelector(`.day-cell[data-date="${dateStr}"]`)
    );
}

/**
 * Hides and closes the day overview popover.
 */
function hideDayOverviewPopover() {
    if (activeDayCell && typeof activeDayCell.removeAttribute === 'function') {
        activeDayCell.removeAttribute('aria-describedby');
    }
    if (dayPopoverElem) {
        dayPopoverElem.classList.remove('show');
    }
    activeDayCell = null;
}

function bindGlobalDismissListeners() {
    if (isListenersBound || typeof document === 'undefined') return;
    isListenersBound = true;

    document.addEventListener('pointerdown', (e) => {
        if (!dayPopoverElem || !dayPopoverElem.classList.contains('show')) return;
        const target = /** @type {Node | null} */ (e.target);
        if (target && dayPopoverElem.contains(target)) return;
        if (activeDayCell && target && (activeDayCell === target || activeDayCell.contains(target))) return;
        hideDayOverviewPopover();
    }, { capture: true, passive: true });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && dayPopoverElem?.classList.contains('show')) {
            const cellToRefocus = activeDayCell;
            hideDayOverviewPopover();
            cellToRefocus?.focus?.();
        }
    });

    const handleScrollOrResize = (e) => {
        if (!dayPopoverElem || !dayPopoverElem.classList.contains('show')) return;
        if (e?.target && typeof dayPopoverElem.contains === 'function') {
            try {
                if (dayPopoverElem.contains(/** @type {Node} */ (e.target))) return;
            } catch (_) {}
        }
        hideDayOverviewPopover();
    };

    window.addEventListener('scroll', handleScrollOrResize, { capture: true, passive: true });
    window.addEventListener('resize', handleScrollOrResize, { passive: true });

    document.addEventListener('calendarRendered', () => {
        if (isRefreshingPopover) return;
        if (!activeDayCell || !activeDayCell.isConnected) {
            hideDayOverviewPopover();
        }
    });
}

function getOrCreateDayPopover() {
    if (!dayPopoverElem) {
        dayPopoverElem = document.getElementById('day-overview-popover');
    }
    if (!dayPopoverElem) {
        dayPopoverElem = document.createElement('div');
        dayPopoverElem.id = 'day-overview-popover';
        dayPopoverElem.className = 'day-overview-popover';
        dayPopoverElem.setAttribute('role', 'dialog');
        dayPopoverElem.setAttribute('tabindex', '-1');
        dayPopoverElem.setAttribute('aria-label', translate('views.planner.dayOverview.title'));
        document.body.appendChild(dayPopoverElem);
    }
    bindGlobalDismissListeners();
    return dayPopoverElem;
}

/**
 * Displays the day overview popover for a specific day cell.
 * @param {HTMLElement} dayCell
 * @param {Date} date
 * @param {Object} plannerState
 * @param {Object} activeEquipmentSchedule
 * @param {any} [storageForecast]
 * @param {boolean} [forceOpen=false]
 */
export function showDayOverviewPopover(dayCell, date, plannerState, activeEquipmentSchedule, storageForecast = null, forceOpen = false) {
    if (!dayCell) return;
    const popover = getOrCreateDayPopover();

    if (!forceOpen && activeDayCell === dayCell && popover.classList.contains('show')) {
        hideDayOverviewPopover();
        return;
    }

    if (activeDayCell && activeDayCell !== dayCell) {
        activeDayCell.removeAttribute('aria-describedby');
    }

    activeDayCell = dayCell;
    dayCell.setAttribute('aria-describedby', 'day-overview-popover');

    const displayYear = date.getUTCFullYear();
    const displayMonth = String(date.getUTCMonth() + 1).padStart(2, '0');
    const displayDay = String(date.getUTCDate()).padStart(2, '0');
    const dateStr = `${displayYear}-${displayMonth}-${displayDay}`;

    const now = new Date();
    const todayStr = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;
    const isToday = dateStr === todayStr;

    const currentLang = state.uiSettings?.language || 'en';
    const formattedDateHeader = formatDate(date, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric'
    }, currentLang);

    const { items, totals } = resolveDayChipItems(date, plannerState);
    const milestones = activeEquipmentSchedule?.milestones?.[dateStr] || [];
    const { html, fillWidths } = buildDayOverviewPopoverHtml({
        formattedDateHeader,
        isToday,
        totals,
        milestones,
        dateStr,
        todayStr,
        storageForecast,
        items
    });

    popover.innerHTML = html;

    fillWidths.forEach(({ ore, pct }) => {
        const fillEl = /** @type {HTMLElement | null} */ (popover.querySelector(`.day-storage-tile-meter-fill[data-storage-ore="${ore}"]`));
        if (fillEl) {
            fillEl.style.width = `${pct}%`;
        }
    });

    const positionPopover = () => {
        if (activeDayCell !== dayCell || !popover.classList.contains('show')) return;
        const popoverRect = popover.getBoundingClientRect();
        const cellRect = dayCell.getBoundingClientRect();

        const viewportHeight = window.innerHeight;
        const viewportWidth = window.innerWidth;
        const topSafeMargin = viewportWidth < 780 ? 68 : 82;
        const bottomSafeMargin = viewportWidth < 780 ? 84 : 16;
        const popoverHeight = popoverRect.height || 260;
        const popoverWidth = popoverRect.width || 336;

        let top = cellRect.bottom + 8;
        if (top + popoverHeight > viewportHeight - bottomSafeMargin) {
            const aboveTop = cellRect.top - popoverHeight - 8;
            top = aboveTop >= topSafeMargin
                ? aboveTop
                : Math.max(topSafeMargin, viewportHeight - bottomSafeMargin - popoverHeight);
        }

        const left = Math.max(12, Math.min(cellRect.left + (cellRect.width / 2) - (popoverWidth / 2), viewportWidth - popoverWidth - 12));
        popover.style.top = `${top}px`;
        popover.style.left = `${left}px`;
    };

    popover.onclick = (e) => {
        const target = /** @type {HTMLElement | null} */ (e.target);
        const btn = target?.closest?.('[data-action]');
        if (!btn) return;
        e.stopPropagation();

        const action = btn.getAttribute('data-action');
        if (action === 'close-popover') {
            hideDayOverviewPopover();
            return;
        }

        if (action === 'edit-chip') {
            hideDayOverviewPopover();
            openCreateCustomChipsModal();
            return;
        }

        const rowEl = btn.closest('.day-overview-chip-row');
        const idxAttr = btn.getAttribute('data-item-index') ?? rowEl?.getAttribute('data-item-index');
        const itemIdx = idxAttr !== null ? Number(idxAttr) : -1;
        const chipItem = items[itemIdx];
        if (!chipItem) return;

        if (action === 'return-chip') {
            isRefreshingPopover = true;
            handleChipDropOnContainer({ ...chipItem, originalDate: dateStr });
            setTimeout(() => {
                const refreshedCell = findRenderedDayCell(dateStr);
                isRefreshingPopover = false;
                if (refreshedCell) {
                    showDayOverviewPopover(refreshedCell, date, state.planner, getEquipmentSchedule(), getActiveStorageForecast(), true);
                } else {
                    hideDayOverviewPopover();
                }
            }, 0);
            return;
        }

        if (action === 'toggle-reassign') {
            const panel = /** @type {HTMLElement | null} */ (popover.querySelector(`.day-overview-reassign-panel[data-reassign-index="${itemIdx}"]`));
            if (!panel) return;
            const willOpen = panel.hidden;

            popover.querySelectorAll('.day-overview-reassign-panel').forEach(p => {
                /** @type {HTMLElement} */ (p).hidden = true;
            });
            popover.querySelectorAll('[data-action="toggle-reassign"]').forEach(b => b.setAttribute('aria-expanded', 'false'));

            if (willOpen) {
                if (!panel.hasChildNodes()) {
                    const panelHtml = buildReassignPanelHtml(chipItem, dateStr, currentLang);
                    if (!panelHtml) return;
                    panel.innerHTML = panelHtml;
                }
                panel.hidden = false;
                btn.setAttribute('aria-expanded', 'true');
                requestAnimationFrame(positionPopover);
            } else {
                requestAnimationFrame(positionPopover);
            }
            return;
        }

        if (action === 'apply-reassign') {
            const targetDateStr = btn.getAttribute('data-target-date');
            if (!targetDateStr || targetDateStr === dateStr) return;

            isRefreshingPopover = true;
            reassignChipToDate(chipItem, dateStr, targetDateStr);
            const refreshedCell = findRenderedDayCell(dateStr);
            isRefreshingPopover = false;
            if (refreshedCell) {
                showDayOverviewPopover(refreshedCell, date, state.planner, getEquipmentSchedule(), getActiveStorageForecast(), true);
            } else {
                hideDayOverviewPopover();
            }
        }
    };

    popover.classList.add('show');
    positionPopover();
    requestAnimationFrame(positionPopover);
}
