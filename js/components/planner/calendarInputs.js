import { translate } from '../../i18n/translator.js';

import { CALENDAR_SETTINGS_DEFAULTS } from '../../core/constants.js';
import { selectIsEquipmentMaxed } from '../../core/selectors.js';
import { state } from '../../core/state.js';
import { handleStateUpdate } from '../../core/stateManager.js';

import { autoPlaceIncomeChips } from '../../utils/autoPlaceChips.js';
import { clearMonthCalendarChips } from '../../utils/chipManager.js';
import { getISOWeekNumber } from '../../utils/dateUtils.js';
import { closeModalAnimated, openModal } from '../../utils/modalHistoryManager.js';

import { handleChipDropOnCalendar, handleDragLeave, handleDragOver, handleDrop } from './calendarDragDrop.js';
import { getActiveStorageForecast, positionTrackAtIndex, renderCalendar, setAnimateNextRender } from './calendarDisplay.js';
import {
    getActiveTrackIndex,
    handleMediaQueryChange,
    handleTouchEnd,
    handleTouchMove,
    handleTouchStart,
    handleWheel
} from './calendarGestures.js';
import {
    handleDayCellMouseEnter,
    handleDayCellMouseLeave,
    handleEquipmentBadgeMouseEnter,
    handleEquipmentBadgeMouseLeave
} from './calendarMilestonesDisplay.js';
import { renderMonthChips } from './calendarMonthChipsDisplay.js';
import { getCurrentView, getEquipmentSchedule, setCurrentView } from './calendarScheduler.js';
import { showDayOverviewPopover } from './dayOverviewPopover.js';
import { renderIncomeChips } from './incomeChipsDisplay.js';
import { showConfirm } from '../../ui/noticeModal.js';

/**
 * Handles click interactions on month chips to navigate the calendar to the target month.
 * @param {MouseEvent|KeyboardEvent|any} e - Native click or keydown event.
 */
export function handleMonthChipClick(e) {
    const chip = e.target?.closest?.('.month-chip') || e.currentTarget;
    if (!chip || !chip.dataset) return;
    const year = chip.dataset.year;
    const month = chip.dataset.month;
    if (!year || !month) return;
    const newMonth = `${year}-${month}`;

    if (state.planner.calendar.view.month !== newMonth) {
        handleStateUpdate(() => {
            state.planner.calendar.view.month = newMonth;
            const firstDayOfMonth = new Date(Date.UTC(parseInt(year, 10), parseInt(month, 10) - 1, 1));
            const [firstWeekYear, firstWeekNumber] = getISOWeekNumber(firstDayOfMonth);
            state.planner.calendar.view.week = `${firstWeekYear}-${String(firstWeekNumber).padStart(2, '0')}`;
        });
        setAnimateNextRender(true);
        renderCalendar(state.planner);
    }
}

/**
 * Handles click interactions on week chips to navigate the calendar to the target week.
 * @param {MouseEvent|KeyboardEvent|any} e - Native click or keydown event.
 */
export function handleWeekChipClick(e) {
    e.stopPropagation?.();
    const chip = e.target?.closest?.('.week-chip') || e.currentTarget;
    if (!chip || !chip.dataset) return;
    const year = chip.dataset.year;
    const week = chip.dataset.week;
    if (!year || !week) return;
    const newWeek = `${year}-${String(week).padStart(2, '0')}`;

    if (state.planner.calendar.view.week !== newWeek) {
        handleStateUpdate(() => {
            state.planner.calendar.view.week = newWeek;
        });
        setAnimateNextRender(true);
        renderCalendar(state.planner);
    }
}

const mediaQuery = window.matchMedia('(max-width: 630px)');
const boundCalendarElements = new WeakSet();
let hasAttachedCalendarGlobalListeners = false;

/**
 * Initializes calendar container touch gestures, drag-and-drop listeners, and settings modal handlers.
 */
export function initializeCalendarEventListeners() {
    const calendarContainer = document.getElementById('calendar-container');
    const deleteCurrentMonthChipsBtn = document.getElementById('delete-current-month-chips-btn');
    const deleteAllChipsBtn = document.getElementById('delete-all-chips-btn');
    const calendarSettingsBtn = document.getElementById('calendar-settings-btn');
    const autoPlaceChipsBtn = document.getElementById('auto-place-chips-btn');

    const calendarSettingsModal = document.getElementById('calendar-settings-modal');
    const closeCalendarSettingsModalBtn = document.getElementById('close-calendar-settings-modal-btn');
    const cancelCalendarSettingsBtn = document.getElementById('cancel-calendar-settings-modal-btn') || document.getElementById('cancel-calendar-settings-btn');
    const saveCalendarSettingsBtn = document.getElementById('save-calendar-settings-modal-btn') || document.getElementById('save-calendar-settings-btn');
    const firstDaySelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('calendar-first-day-select'));
    const showIconsSwitch = /** @type {HTMLInputElement|null} */ (document.getElementById('calendar-show-icons-switch'));
    const showEquipmentMilestonesSwitch = /** @type {HTMLInputElement|null} */ (document.getElementById('calendar-show-equipment-milestones-switch'));
    const highlightUpgradeRangesSwitch = /** @type {HTMLInputElement|null} */ (document.getElementById('calendar-highlight-upgrade-ranges-switch'));
    const storageMilestonesSwitch = /** @type {HTMLInputElement|null} */ (document.getElementById('calendar-show-storage-milestones-switch'));
    const autoPlaceScopeSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('calendar-auto-place-scope-select'));
    const countdownStrip = document.getElementById('calendar-storage-countdown-strip');

    setCurrentView(mediaQuery.matches ? 'weekly' : 'monthly');

    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let jumpHighlightTimer;

    if (countdownStrip && !boundCalendarElements.has(countdownStrip)) {
        boundCalendarElements.add(countdownStrip);
        countdownStrip.addEventListener('click', (e) => {
            const target = /** @type {HTMLElement|null} */ (e.target);
            const tile = /** @type {HTMLElement|null} */ (target?.closest('.storage-countdown-tile'));
            if (!tile || !tile.dataset.targetDate) return;
            const targetDateStr = tile.dataset.targetDate;
            const [y, m, d] = targetDateStr.split('-');
            const targetMonth = `${y}-${m}`;
            const targetDateObj = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
            const [weekYear, weekNum] = getISOWeekNumber(targetDateObj);
            const targetWeek = `${weekYear}-${String(weekNum).padStart(2, '0')}`;

            handleStateUpdate(() => {
                state.planner.calendar.view.month = targetMonth;
                state.planner.calendar.view.week = targetWeek;
            });
            setAnimateNextRender(true);
            renderCalendar(state.planner);

            const track = document.getElementById('calendar-track');
            if (!track) return;
            const activeIndex = Math.min(Math.max(0, track.children.length - 1), getActiveTrackIndex());
            const activeSlide = track.children[activeIndex] || track.firstElementChild;
            const targetCell =
                activeSlide?.querySelector(`.day-cell[data-date="${targetDateStr}"]:not(.other-month)`)
                || activeSlide?.querySelector(`.day-cell[data-date="${targetDateStr}"]`);
            if (targetCell instanceof HTMLElement) {
                targetCell.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                targetCell.classList.remove('storage-jump-highlight');
                void targetCell.offsetWidth;
                targetCell.classList.add('storage-jump-highlight');
                clearTimeout(jumpHighlightTimer);
                jumpHighlightTimer = setTimeout(() => {
                    targetCell.classList.remove('storage-jump-highlight');
                }, 1300);
            }
        });
    }

    if (calendarContainer && !boundCalendarElements.has(calendarContainer)) {
        boundCalendarElements.add(calendarContainer);
        if (typeof ResizeObserver === 'function') {
            let lastObservedWidth = Math.round(calendarContainer.getBoundingClientRect().width);
            const containerResizeObserver = new ResizeObserver((entries) => {
                const width = Math.round(entries[0]?.contentRect?.width || 0);
                if (width <= 0 || width === lastObservedWidth) return;
                lastObservedWidth = width;
                const track = document.getElementById('calendar-track');
                if (!track) return;
                const activeIndex = Math.min(Math.max(0, track.children.length - 1), getActiveTrackIndex());
                positionTrackAtIndex(activeIndex);
            });
            containerResizeObserver.observe(calendarContainer);
        }
        calendarContainer.addEventListener('wheel', handleWheel, { passive: false });
        calendarContainer.addEventListener('touchstart', handleTouchStart, { passive: true });
        calendarContainer.addEventListener('touchmove', handleTouchMove, { passive: false });
        calendarContainer.addEventListener('touchend', handleTouchEnd, { passive: true });
        calendarContainer.addEventListener('touchcancel', handleTouchEnd, { passive: true });
        calendarContainer.addEventListener('dragover', handleDragOver);
        calendarContainer.addEventListener('dragleave', handleDragLeave);
        calendarContainer.addEventListener('drop', handleDrop);
        calendarContainer.addEventListener('mouseover', (e) => {
            const target = /** @type {HTMLElement | null} */ (e.target);
            if (!target) return;

            const badge = /** @type {HTMLElement | null} */ (target.closest('.calendar-equipment-badge'));
            if (badge) {
                const item = /** @type {any} */ (badge).__milestoneItem;
                if (item) {
                    handleEquipmentBadgeMouseEnter(/** @type {any} */ ({ currentTarget: badge, stopPropagation: () => {} }), item);
                    return;
                }
            }

            const dayCell = /** @type {HTMLElement | null} */ (target.closest('.day-cell'));
            if (dayCell && !dayCell.classList.contains('other-month')) {
                const related = /** @type {Node | null} */ (e.relatedTarget);
                if (related && dayCell.contains(related)) return;
                const activeEquipmentSchedule = getEquipmentSchedule();
                handleDayCellMouseEnter(/** @type {any} */ ({ currentTarget: dayCell }), activeEquipmentSchedule);
            }
        });

        calendarContainer.addEventListener('mouseout', (e) => {
            const target = /** @type {HTMLElement | null} */ (e.target);
            if (!target) return;

            const badge = /** @type {HTMLElement | null} */ (target.closest('.calendar-equipment-badge'));
            if (badge) {
                const related = /** @type {Node | null} */ (e.relatedTarget);
                if (!related || !badge.contains(related)) {
                    handleEquipmentBadgeMouseLeave(/** @type {any} */ ({ currentTarget: badge }));
                }
                return;
            }

            const dayCell = /** @type {HTMLElement | null} */ (target.closest('.day-cell'));
            if (dayCell) {
                const related = /** @type {Node | null} */ (e.relatedTarget);
                if (!related || !dayCell.contains(related)) {
                    handleDayCellMouseLeave();
                }
            }
        });

        calendarContainer.addEventListener('click', (e) => {
            if (state.isChipDragging) return;
            const target = /** @type {HTMLElement} */ (e.target);
            if (target?.closest?.('.calendar-equipment-badge')) return;
            const dayCell = /** @type {HTMLElement|null} */ (target?.closest?.('.day-cell'));
            if (!dayCell) return;

            const hasChips = dayCell.querySelector('.income-chip');
            const isSpecialDay = dayCell.classList.contains('equipment-completion-day') || dayCell.classList.contains('equipment-accumulating') || dayCell.classList.contains('storage-full-day');
            if (hasChips || isSpecialDay) {
                const dateStr = dayCell.dataset.date;
                if (dateStr) {
                    const [y, m, d] = dateStr.split('-').map(Number);
                    const date = new Date(Date.UTC(y, m - 1, d));
                    const schedule = getEquipmentSchedule();
                    showDayOverviewPopover(dayCell, date, state.planner, schedule, getActiveStorageForecast());
                }
            }
        });
    }

    const monthChipContainer = document.getElementById('month-chip-container');
    if (monthChipContainer && !boundCalendarElements.has(monthChipContainer)) {
        boundCalendarElements.add(monthChipContainer);
        monthChipContainer.addEventListener('click', (e) => {
            const weekChip = e.target?.closest?.('.week-chip');
            if (weekChip) {
                handleWeekChipClick(e);
                return;
            }
            const monthChip = e.target?.closest?.('.month-chip');
            if (monthChip) {
                handleMonthChipClick(e);
            }
        });
        monthChipContainer.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                const weekChip = e.target?.closest?.('.week-chip');
                if (weekChip) {
                    e.preventDefault();
                    handleWeekChipClick(e);
                    return;
                }
                const monthChip = e.target?.closest?.('.month-chip');
                if (monthChip) {
                    e.preventDefault();
                    handleMonthChipClick(e);
                }
            }
        });
        if (monthChipContainer.children.length === 0) {
            renderMonthChips();
        }
    }

    if (deleteCurrentMonthChipsBtn && !boundCalendarElements.has(deleteCurrentMonthChipsBtn)) {
        boundCalendarElements.add(deleteCurrentMonthChipsBtn);
        deleteCurrentMonthChipsBtn.addEventListener('click', async () => {
            const confirm = await showConfirm(translate('views.planner.confirmDeleteMonth'));
            if (!confirm) return;
            handleStateUpdate(() => {
                if (!state.planner?.calendar?.view?.month) return;
                const [year, month] = state.planner.calendar.view.month.split('-');
                const monthYearKey = `${year}-${month}`;
                clearMonthCalendarChips(monthYearKey);
            });
            setAnimateNextRender(true);
            renderCalendar(state.planner);
            if (state.planner?.calendar?.view?.month) {
                const [yearStr, monthStr] = state.planner.calendar.view.month.split('-');
                renderIncomeChips(parseInt(yearStr, 10), parseInt(monthStr, 10) - 1);
            }
        });
    }

    if (deleteAllChipsBtn && !boundCalendarElements.has(deleteAllChipsBtn)) {
        boundCalendarElements.add(deleteAllChipsBtn);
        deleteAllChipsBtn.addEventListener('click', async () => {
            const confirm = await showConfirm(translate('views.planner.confirmDeleteAll'));
            if (!confirm) return;
            handleStateUpdate(() => {
                state.planner.calendar.dates = {};
                state.planner.calendar.customChips = [];
                state.planner.calendar.customChipData = {};
            });
            setAnimateNextRender(true);
            renderCalendar(state.planner);
            if (state.planner?.calendar?.view?.month) {
                const [yearStr, monthStr] = state.planner.calendar.view.month.split('-');
                renderIncomeChips(parseInt(yearStr, 10), parseInt(monthStr, 10) - 1);
            }
        });
    }

    if (autoPlaceChipsBtn && !boundCalendarElements.has(autoPlaceChipsBtn)) {
        boundCalendarElements.add(autoPlaceChipsBtn);
        autoPlaceChipsBtn.addEventListener('click', () => {
            const [yearStr, monthStr] = state.planner.calendar.view.month.split('-');
            setAnimateNextRender('auto-placed');
            autoPlaceIncomeChips(monthStr, yearStr);
        });
    }

    if (calendarSettingsBtn && !boundCalendarElements.has(calendarSettingsBtn)) {
        boundCalendarElements.add(calendarSettingsBtn);
        calendarSettingsBtn.addEventListener('click', () => {
            const settings = state.planner.calendar.settings;
            if (firstDaySelect) firstDaySelect.value = settings.firstDayOfWeek;
            if (showIconsSwitch) showIconsSwitch.checked = settings.showChipIcons;
            if (showEquipmentMilestonesSwitch) showEquipmentMilestonesSwitch.checked = settings.showEquipmentMilestones !== false;
            if (storageMilestonesSwitch) storageMilestonesSwitch.checked = settings.showStorageMilestones !== false;
            if (highlightUpgradeRangesSwitch) highlightUpgradeRangesSwitch.checked = settings.highlightUpgradeRanges !== false;
            if (autoPlaceScopeSelect) autoPlaceScopeSelect.value = settings.autoPlaceScope;

            const storageWrapper = document.getElementById('calendar-storage-milestones-setting-wrapper');
            const isMaxed = selectIsEquipmentMaxed(state);
            if (storageWrapper) storageWrapper.hidden = !isMaxed;

            if (calendarSettingsModal) openModal(calendarSettingsModal);
        });
    }

    if (closeCalendarSettingsModalBtn && !boundCalendarElements.has(closeCalendarSettingsModalBtn)) {
        boundCalendarElements.add(closeCalendarSettingsModalBtn);
        closeCalendarSettingsModalBtn.addEventListener('click', () => {
            if (calendarSettingsModal) closeModalAnimated(calendarSettingsModal);
        });
    }

    if (cancelCalendarSettingsBtn && !boundCalendarElements.has(cancelCalendarSettingsBtn)) {
        boundCalendarElements.add(cancelCalendarSettingsBtn);
        cancelCalendarSettingsBtn.addEventListener('click', () => {
            if (calendarSettingsModal) closeModalAnimated(calendarSettingsModal);
        });
    }

    if (saveCalendarSettingsBtn && !boundCalendarElements.has(saveCalendarSettingsBtn)) {
        boundCalendarElements.add(saveCalendarSettingsBtn);
        saveCalendarSettingsBtn.addEventListener('click', () => {
            handleStateUpdate(() => {
                state.planner.calendar.settings = {
                    firstDayOfWeek: firstDaySelect ? firstDaySelect.value : CALENDAR_SETTINGS_DEFAULTS.firstDayOfWeek,
                    showChipIcons: showIconsSwitch ? showIconsSwitch.checked : CALENDAR_SETTINGS_DEFAULTS.showChipIcons,
                    showEquipmentMilestones: showEquipmentMilestonesSwitch ? showEquipmentMilestonesSwitch.checked : CALENDAR_SETTINGS_DEFAULTS.showEquipmentMilestones,
                    showStorageMilestones: storageMilestonesSwitch ? storageMilestonesSwitch.checked : CALENDAR_SETTINGS_DEFAULTS.showStorageMilestones,
                    highlightUpgradeRanges: highlightUpgradeRangesSwitch ? highlightUpgradeRangesSwitch.checked : CALENDAR_SETTINGS_DEFAULTS.highlightUpgradeRanges,
                    autoPlaceScope: autoPlaceScopeSelect ? autoPlaceScopeSelect.value : CALENDAR_SETTINGS_DEFAULTS.autoPlaceScope
                };
            });
            if (calendarSettingsModal) {
                closeModalAnimated(calendarSettingsModal, () => {
                    setAnimateNextRender(true);
                    renderCalendar(state.planner);
                });
            } else {
                setAnimateNextRender(true);
                renderCalendar(state.planner);
            }
        });
    }

    if (!hasAttachedCalendarGlobalListeners) {
        hasAttachedCalendarGlobalListeners = true;

        mediaQuery.addEventListener('change', handleMediaQueryChange);

        window.addEventListener('resize', () => {
            const currentView = getCurrentView();
            if (currentView === 'monthly' || currentView === 'weekly') {
                const track = document.getElementById('calendar-track');
                if (track) {
                    const activeIndex = Math.min(Math.max(0, track.children.length - 1), getActiveTrackIndex());
                    positionTrackAtIndex(activeIndex);
                }
            }
        });

        document.addEventListener('languageChanged', () => {
            if (!document.getElementById('calendar-container')) return;
            setAnimateNextRender(true);
            renderCalendar(state.planner);
            renderMonthChips();
        });

        document.addEventListener('chipDropOnCalendar', (e) => {
            const customEv = /** @type {CustomEvent} */ (e);
            const { incomeChipData, chipContainer } = customEv.detail || {};
            if (incomeChipData && chipContainer) {
                handleChipDropOnCalendar(incomeChipData, chipContainer);
            }
        });

        document.addEventListener('calendarChipsPlaced', () => {
            if (!document.getElementById('calendar-container')) return;
            renderCalendar(state.planner);
        });
    }
}
