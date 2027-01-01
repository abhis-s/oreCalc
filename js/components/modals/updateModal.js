import { setTranslatedText, translate } from '../../i18n/translator.js';
import { getPwaUpdateState } from '../../services/pwaService.js';
import { showToast } from '../../ui/toast.js';
import { closeModalAnimated, onModalClose, openModal } from '../../utils/modalHistoryManager.js';
import { formatUnitValue } from '../../utils/numberFormatter.js';

let countdownInterval = null;
let activeCountdownUpdater = null;
let hasAddedGrace = false;
let hasShownDownloadingToast = false;
const boundUpdateModals = new WeakSet();

function clearCountdownInterval() {
    if (countdownInterval) {
        clearInterval(countdownInterval);
        countdownInterval = null;
    }
    activeCountdownUpdater = null;
}

function applyTimerColor(element, timeLeft) {
    if (!element) return;
    const sixHoursMs = 6 * 60 * 60 * 1000;
    const oneHourMs = 1 * 60 * 60 * 1000;

    element.classList.toggle('update-timer--critical', timeLeft < oneHourMs);
    element.classList.toggle('update-timer--warning', timeLeft >= oneHourMs && timeLeft < sixHoursMs);
}

/**
 * Formats remaining update countdown using days, hours, and minutes only (clamping < 1 min to 1 min).
 * @param {number} timeLeftMs - Remaining milliseconds.
 * @param {'narrow' | 'short'} unitDisplay - Intl unit display width.
 * @returns {string} Localized countdown string.
 */
function formatUpdateTimeLeft(timeLeftMs, unitDisplay) {
    const safeMs = Math.max(0, timeLeftMs);
    const days = Math.floor(safeMs / (24 * 60 * 60 * 1000));
    const hours = Math.floor((safeMs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
    const minutes = Math.floor((safeMs % (60 * 60 * 1000)) / (60 * 1000));
    const parts = [];
    if (days > 0) parts.push(formatUnitValue(days, 'day', { unitDisplay }));
    if (hours > 0 || days > 0) parts.push(formatUnitValue(hours, 'hour', { unitDisplay }));
    if (days === 0 && hours === 0) {
        parts.push(formatUnitValue(Math.max(1, minutes), 'minute', { unitDisplay }));
    } else if (minutes > 0 || unitDisplay === 'short') {
        parts.push(formatUnitValue(minutes, 'minute', { unitDisplay }));
    }
    return parts.join(' ');
}

/**
 * Synchronizes update-pending badge indicator classes across all Settings navigation buttons.
 */
export function updateNavigationBadges() {
    const pwaState = getPwaUpdateState();
    const detectedAtRaw = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('clashCalc_updateDetectedAt') : null;
    const isInProgress = pwaState === 'downloading' || pwaState === 'installing';
    const hasPending = !isInProgress && (pwaState === 'waiting' || Boolean(detectedAtRaw));
    const showPopoverRow = hasPending || isInProgress;

    const headerAccountBtn = document.getElementById('header-account-btn');
    if (headerAccountBtn) {
        headerAccountBtn.classList.toggle('update-pending', hasPending);
    }

    const headerAccountDot = document.getElementById('header-account-update-dot');
    if (headerAccountDot) {
        headerAccountDot.classList.toggle('is-hidden', !hasPending);
        headerAccountDot.hidden = !hasPending;
    }

    const updateEntries = [
        {
            btn: /** @type {HTMLButtonElement|null} */ (document.getElementById('account-popover-update-btn')),
            badge: document.getElementById('account-popover-update-badge')
        },
        {
            btn: /** @type {HTMLButtonElement|null} */ (document.getElementById('account-popover-guest-update-btn')),
            badge: document.getElementById('account-popover-guest-update-badge')
        }
    ];
    const i18nKey = hasPending
        ? 'status.updateAvailable'
        : (pwaState === 'installing' ? 'status.installing' : 'status.downloading');

    updateEntries.forEach(({ btn, badge }) => {
        if (btn) {
            btn.classList.toggle('is-hidden', !showPopoverRow);
            btn.hidden = !showPopoverRow;
            btn.disabled = isInProgress;
            btn.classList.toggle('account-popover-nav-item--update-downloading', isInProgress);

            const textEl = btn.querySelector('.account-popover-nav-text');
            if (textEl) {
                setTranslatedText(textEl, i18nKey);
            }
        }
        if (badge) {
            badge.classList.toggle('is-hidden', !hasPending);
            badge.hidden = !hasPending;
        }
    });

    if (typeof document !== 'undefined') {
        document.dispatchEvent(new CustomEvent('app:update-pending', { detail: { hasPending } }));
    }

    if (hasPending && detectedAtRaw) {
        let detectedAt = parseInt(detectedAtRaw, 10);
        if (isNaN(detectedAt) || detectedAt <= 0 || detectedAt > Date.now()) {
            detectedAt = Date.now();
        }
        const limitMs = 48 * 60 * 60 * 1000;
        const timeLeft = Math.max(0, limitMs - (Date.now() - detectedAt));
        const timerText = formatUpdateTimeLeft(timeLeft, 'narrow');

        const timerEls = [
            document.getElementById('account-popover-update-timer'),
            document.getElementById('account-popover-guest-update-timer')
        ];
        timerEls.forEach(el => {
            if (el) {
                el.textContent = timerText;
                applyTimerColor(el, timeLeft);
            }
        });
    }
}

/**
 * Displays the Service Worker update available dialog with dynamic countdown timer.
 * @param {any} [wb] - Workbox PWA service worker instance.
 */
export function showUpdateModal(wb) {
    const activeWb = wb || (typeof window !== 'undefined' ? window.__WB__ : null);
    const modal = document.getElementById('update-available-modal');
    const reloadBtn = document.getElementById('update-reload-btn');
    const countdownText = document.getElementById('update-force-countdown-text');

    if (!modal) return;

    if (!boundUpdateModals.has(modal)) {
        boundUpdateModals.add(modal);
        onModalClose(modal, clearCountdownInterval);
    }

    // Check or set the update detected timestamp
    let detectedAtStr = sessionStorage.getItem('clashCalc_updateDetectedAt');
    if (!detectedAtStr) {
        detectedAtStr = Date.now().toString();
        sessionStorage.setItem('clashCalc_updateDetectedAt', detectedAtStr);
    }

    // Apply badge immediate update
    updateNavigationBadges();

    const forceReload = () => {
        clearCountdownInterval();

        // Safeguard to prevent infinite reload loops (e.g. if blocked by another tab)
        const lastReload = sessionStorage.getItem('clashCalc_lastSwReload');
        const now = Date.now();
        if (lastReload && (now - parseInt(lastReload, 10) < 15000)) {
            console.warn('Update reload loop detected. Aborting forced reload.');
            return;
        }

        hasShownDownloadingToast = false;
        sessionStorage.removeItem('clashCalc_updateDetectedAt');
        updateNavigationBadges();

        if (activeWb && typeof activeWb.addEventListener === 'function' && typeof activeWb.messageSkipWaiting === 'function') {
            let hasReloaded = false;
            const triggerPageReload = () => {
                if (hasReloaded) return;
                hasReloaded = true;
                sessionStorage.setItem('clashCalc_lastSwReload', Date.now().toString());
                window.location.reload();
            };
            activeWb.addEventListener('controlling', triggerPageReload);
            activeWb.messageSkipWaiting();
            setTimeout(triggerPageReload, 1500);
        } else {
            sessionStorage.setItem('clashCalc_lastSwReload', now.toString());
            window.location.reload();
        }
    };

    const updateCountdown = () => {
        const currentDetectedAtStr = sessionStorage.getItem('clashCalc_updateDetectedAt');

        if (!currentDetectedAtStr) {
            clearCountdownInterval();
            closeModalAnimated(modal);
            return;
        }

        let currentDetectedAt = parseInt(currentDetectedAtStr, 10);
        const limitMs = 48 * 60 * 60 * 1000; // 48 hours

        // Handle negative, NaN, or future offsets
        if (isNaN(currentDetectedAt) || currentDetectedAt <= 0 || currentDetectedAt > Date.now()) {
            currentDetectedAt = Date.now();
            sessionStorage.setItem('clashCalc_updateDetectedAt', currentDetectedAt.toString());
        }

        const elapsed = Date.now() - currentDetectedAt;
        let timeLeft = limitMs - elapsed;

        if (timeLeft <= 0) {
            forceReload();
            return;
        }

        // Apply 2 minutes grace adjustment when time left drops below 1 hour
        const oneHourMs = 1 * 60 * 60 * 1000;
        if (timeLeft > 0 && timeLeft < oneHourMs) {
            if (!hasAddedGrace) {
                let newDetectedAt = currentDetectedAt + (2 * 60 * 1000); // Shift forward to extend deadline by 2 mins
                let newTimeLeft = limitMs - (Date.now() - newDetectedAt);
                if (newTimeLeft > oneHourMs) {
                    newDetectedAt = Date.now() - limitMs + oneHourMs; // Cap at 1 hour max
                }
                currentDetectedAt = newDetectedAt;
                sessionStorage.setItem('clashCalc_updateDetectedAt', currentDetectedAt.toString());
                hasAddedGrace = true;

                timeLeft = limitMs - (Date.now() - currentDetectedAt);
            }
        }

        if (timeLeft < 0) {
            timeLeft = 0;
        }

        if (countdownText) {
            const timeStr = formatUpdateTimeLeft(timeLeft, 'short');

            countdownText.textContent = translate('status.updateForcedIn', { time: timeStr });
            applyTimerColor(countdownText, timeLeft);
        }
    };

    // Clean up previous interval if running
    clearCountdownInterval();

    // Initial check
    let initialDetectedAt = parseInt(detectedAtStr, 10);
    const limitMs = 48 * 60 * 60 * 1000; // 48 hours
    if (isNaN(initialDetectedAt) || initialDetectedAt <= 0 || initialDetectedAt > Date.now()) {
        initialDetectedAt = Date.now();
    }
    const initialElapsed = Date.now() - initialDetectedAt;
    if (initialElapsed >= limitMs) {
        forceReload();
        return;
    }

    activeCountdownUpdater = updateCountdown;
    updateCountdown();
    countdownInterval = setInterval(updateCountdown, 60000); // Check every 1 minute (60,000 ms)

    if (reloadBtn) {
        reloadBtn.onclick = () => {
            forceReload();
        };
    }

    openModal(modal);
}

if (typeof document !== 'undefined') {
    document.addEventListener('app:translate', () => {
        updateNavigationBadges();
        activeCountdownUpdater?.();
    });

    document.addEventListener('app:pwa-update-waiting', (e) => {
        const wb = /** @type {CustomEvent} */ (e).detail?.wb;
        updateNavigationBadges();
        try {
            if (wb) {
                showUpdateModal(wb);
            }
        } catch (_) {}
    });

    document.addEventListener('app:pwa-update-cleared', () => {
        updateNavigationBadges();
    });

    document.addEventListener('app:pwa-update-state', (e) => {
        const state = /** @type {CustomEvent} */ (e).detail?.state;
        if (state === 'idle') {
            hasShownDownloadingToast = false;
        } else if (state === 'downloading' && !hasShownDownloadingToast) {
            hasShownDownloadingToast = true;
            showToast(translate('status.updateDownloading'), 'info');
        }
        updateNavigationBadges();
    });
}
