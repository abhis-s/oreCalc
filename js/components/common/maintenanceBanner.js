import { fetchClashApiStatus } from '../../services/apiService.js';
import { showTopBanner, hideTopBanner } from './topBanner.js';

const BANNER_ID = 'clash-maintenance';
const BANNER_PRIORITY = 20;
const DISMISSED_OUTAGE_KEY = 'clashCalc_dismissedOutageId';
const BANNER_WINDOW_MS = 5 * 60 * 1000;
const VISIBILITY_RECHECK_COOLDOWN_MS = 60 * 1000;
const BANNER_MESSAGE_KEY = 'status.clashServerIssuesBanner';

function getDismissedOutageId() {
    if (typeof sessionStorage === 'undefined') return '';
    try {
        return sessionStorage.getItem(DISMISSED_OUTAGE_KEY) || '';
    } catch {
        return '';
    }
}

function setDismissedOutageId(outageId) {
    if (typeof sessionStorage === 'undefined' || !outageId) return;
    try {
        sessionStorage.setItem(DISMISSED_OUTAGE_KEY, outageId);
    } catch {
        // Ignore private browsing or storage quota failures
    }
}

/**
 * Initializes Clash of Clans API maintenance status tracking and displays it via `topBanner`.
 * Synchronizes with `/api/status` on startup/focus and reacts to live proxy 503 events.
 *
 * @param {HTMLElement | null} [headerEl=null] - Anchor header element ensuring the page chrome is mounted.
 * @returns {() => void} Cleanup function detaching listeners and expiry timers.
 */
export function initMaintenanceBanner(headerEl = null) {
    if (typeof document === 'undefined' || !headerEl) {
        return () => {};
    }

    let isDisposed = false;
    let isBannerShown = false;
    let activeOutageId = '';
    let expiryTimerId = null;
    let lastStatusCheckAt = 0;

    const clearExpiryTimer = () => {
        if (expiryTimerId) {
            clearTimeout(expiryTimerId);
            expiryTimerId = null;
        }
    };

    const dismissMaintenanceBanner = (animate = false) => {
        clearExpiryTimer();
        isBannerShown = false;
        hideTopBanner(BANNER_ID, { animate });
    };

    /** @param {{ maintenance: boolean, lastFailureAt?: number | null, outageStartedAt?: number | string | null, bannerExpiresAt?: number | null, variant?: 'default' | 'warning' | 'error' }} params */
    const applyStatus = ({ maintenance, lastFailureAt, outageStartedAt, bannerExpiresAt, variant = 'warning' }) => {
        if (isDisposed) return;

        const now = Date.now();
        const failureTs = Number(lastFailureAt) || 0;
        const expiresAt = Number(bannerExpiresAt) || (failureTs > 0 ? failureTs + BANNER_WINDOW_MS : 0);

        if (!maintenance || !expiresAt || now >= expiresAt) {
            dismissMaintenanceBanner(false);
            return;
        }

        const resolvedOutageId = String(outageStartedAt || failureTs || 'active');
        activeOutageId = resolvedOutageId;

        if (getDismissedOutageId() === resolvedOutageId) {
            dismissMaintenanceBanner(false);
            return;
        }

        isBannerShown = true;
        showTopBanner({
            id: BANNER_ID,
            variant,
            icon: 'warning',
            messageKey: BANNER_MESSAGE_KEY,
            actionLink: {
                labelKey: 'views.settings.about.serviceStatus',
                isStatusLink: true
            },
            dismissible: true,
            priority: BANNER_PRIORITY,
            onDismiss: () => {
                clearExpiryTimer();
                isBannerShown = false;
                if (activeOutageId) {
                    setDismissedOutageId(activeOutageId);
                }
            }
        });

        clearExpiryTimer();
        expiryTimerId = setTimeout(() => {
            if (!isDisposed) {
                dismissMaintenanceBanner(true);
            }
        }, Math.max(0, expiresAt - now));
    };

    const refreshStatusFromServer = async (force = false) => {
        if (isDisposed) return;
        const now = Date.now();
        if (!force && (now - lastStatusCheckAt) < VISIBILITY_RECHECK_COOLDOWN_MS) {
            return;
        }
        lastStatusCheckAt = now;
        const status = await fetchClashApiStatus();
        applyStatus({
            maintenance: status.clashApiMaintenance,
            lastFailureAt: status.lastFailureAt,
            outageStartedAt: status.outageStartedAt,
            bannerExpiresAt: status.bannerExpiresAt
        });
    };

    const handleLiveStatusEvent = (event) => {
        const detail = /** @type {CustomEvent} */ (event).detail;
        if (!detail?.maintenance) return;
        const lastFailureAt = Number(detail.lastFailureAt) || Date.now();
        /** @type {'default' | 'warning' | 'error'} */
        const variant = detail.variant === 'error' || detail.variant === 'default' ? detail.variant : 'warning';
        applyStatus({
            maintenance: true,
            lastFailureAt,
            outageStartedAt: activeOutageId && isBannerShown ? activeOutageId : lastFailureAt,
            bannerExpiresAt: lastFailureAt + BANNER_WINDOW_MS,
            variant
        });
    };

    const handleVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
            void refreshStatusFromServer(false);
        }
    };

    document.addEventListener('app:clash-api-status', handleLiveStatusEvent);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    void refreshStatusFromServer(true);

    return () => {
        isDisposed = true;
        dismissMaintenanceBanner(false);
        document.removeEventListener('app:clash-api-status', handleLiveStatusEvent);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
}
