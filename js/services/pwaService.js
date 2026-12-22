import { logger } from '../utils/logger.js';

/** @type {any} */
let deferredInstallPrompt = null;

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredInstallPrompt = e;
        if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function') {
            document.dispatchEvent(new CustomEvent('pwa:installable'));
        }
    });

    window.addEventListener('appinstalled', () => {
        deferredInstallPrompt = null;
        if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function') {
            document.dispatchEvent(new CustomEvent('pwa:installed'));
        }
    });
}

/**
 * Returns true if the application is running in a standalone PWA display mode.
 * @returns {boolean}
 */
export function isRunningStandalone() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;

    const isStandalone = Boolean(window.matchMedia('(display-mode: standalone)')?.matches);
    const isWco = Boolean(window.matchMedia('(display-mode: window-controls-overlay)')?.matches);
    const isMinimalUi = Boolean(window.matchMedia('(display-mode: minimal-ui)')?.matches);
    const isIosStandalone = Boolean(typeof navigator !== 'undefined' && (/** @type {any} */ (navigator).standalone));
    const isAndroidTwa = typeof document !== 'undefined' && Boolean(document.referrer?.startsWith('android-app://'));

    return isStandalone || isWco || isMinimalUi || isIosStandalone || isAndroidTwa;
}

/**
 * Detects iOS and iPadOS browsers that support "Add to Home Screen" (Safari, Chrome CriOS, Firefox FxiOS, Edge),
 * while filtering out browsers that strip it (Brave for iOS) and in-app WebViews.
 *
 * @returns {boolean}
 */
function isSupportedIosOrIpadBrowser() {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    const isIos = /iphone|ipod/i.test(ua);
    const isIpad = /ipad/i.test(ua) || (/macintosh/i.test(ua) && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1);
    if (!isIos && !isIpad) return false;

    // Filter out Brave for iOS and in-app social WebViews that strip Home Screen actions
    const isUnsupported = /brave|fb_iab|fban|instagram|twitter|bytedance|micromessenger/i.test(ua);
    return !isUnsupported;
}

/**
 * Detects macOS Safari desktop browsers (Safari 17+) that support "Add to Dock".
 *
 * @returns {boolean}
 */
function isSupportedMacSafari() {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    const isMacDesktop = /macintosh/i.test(ua) && !(typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1);
    if (!isMacDesktop) return false;

    // Must be Safari and not Chromium, Firefox, Edge, Opera, Vivaldi, or Brave
    const isSafari = /safari/i.test(ua) && !/chrome|chromium|crios|fxios|edg|firefox|opr|vivaldi|brave/i.test(ua);
    if (!isSafari) return false;

    // Safari 17+ on macOS Sonoma/Sequoia introduced "Add to Dock"
    const versionMatch = ua.match(/version\/(\d+)/i);
    if (versionMatch) {
        const safariVersion = Number(versionMatch[1]) || 0;
        return safariVersion >= 17;
    }

    return true;
}

/**
 * Checks whether PWA installation is currently supported and available in this browser session.
 * Returns true if:
 * 1. Not currently running in standalone PWA mode, AND
 * 2. Either native `beforeinstallprompt` has fired (Chromium on Android / Desktop), OR
 * 3. Running in a supported iOS / iPadOS browser (Safari, Chrome CriOS, Firefox FxiOS, Edge), OR
 * 4. Running in macOS Safari (Safari 17+ supporting "Add to Dock").
 *
 * @returns {boolean}
 */
export function isPwaInstallSupported() {
    if (isRunningStandalone()) return false;
    if (deferredInstallPrompt !== null) return true;
    return isSupportedIosOrIpadBrowser() || isSupportedMacSafari();
}

/**
 * Triggers the native browser PWA installation prompt or displays platform installation guidance.
 * @returns {Promise<'accepted'|'dismissed'|'ios-guidance'|'macos-safari-guidance'|'unsupported'|'already-installed'>}
 */
export async function promptPwaInstall() {
    if (isRunningStandalone()) {
        return 'already-installed';
    }

    if (deferredInstallPrompt) {
        try {
            await deferredInstallPrompt.prompt();
            const choice = await deferredInstallPrompt.userChoice;
            deferredInstallPrompt = null;
            return choice.outcome === 'accepted' ? 'accepted' : 'dismissed';
        } catch (err) {
            logger.warn('Failed to invoke native PWA install prompt:', err);
        }
    }

    if (isSupportedMacSafari()) {
        if (typeof document !== 'undefined') {
            document.dispatchEvent(new CustomEvent('app:pwa-install-guide', { detail: { platform: 'mac-safari' } }));
        }
        return 'macos-safari-guidance';
    }

    if (isSupportedIosOrIpadBrowser()) {
        if (typeof document !== 'undefined') {
            document.dispatchEvent(new CustomEvent('app:pwa-install-guide', { detail: { platform: 'ios' } }));
        }
        return 'ios-guidance';
    }

    if (typeof document !== 'undefined') {
        document.dispatchEvent(new CustomEvent('app:pwa-install-guide', { detail: { platform: 'unsupported' } }));
    }
    return 'unsupported';
}

function safeSessionGet(key) {
    try {
        return typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(key) : null;
    } catch (_) {
        return null;
    }
}

function safeSessionSet(key, value) {
    try {
        if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(key, value);
    } catch (_) {}
}

function safeSessionRemove(key) {
    try {
        if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(key);
    } catch (_) {}
}

/** @typedef {'idle' | 'downloading' | 'installing' | 'waiting'} PwaUpdateState */

/** @type {PwaUpdateState} */
let currentPwaUpdateState = 'idle';
const trackedWorkers = new WeakSet();
const waitingWorkers = new WeakSet();
/** @type {((worker: any) => void) | null} */
let activeWaitingHandler = null;
let hasActiveController = typeof navigator !== 'undefined' && 'serviceWorker' in navigator
    ? Boolean(navigator.serviceWorker?.controller)
    : false;

/**
 * Updates the centralized PWA update lifecycle state and notifies listeners.
 * @param {PwaUpdateState} nextState
 * @param {Record<string, any>} [detail]
 */
function setPwaUpdateState(nextState, detail = {}) {
    if (currentPwaUpdateState === nextState) return;
    currentPwaUpdateState = nextState;
    if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function') {
        document.dispatchEvent(new CustomEvent('app:pwa-update-state', {
            detail: { state: nextState, ...detail }
        }));
    }
}

/**
 * Returns the current Service Worker update lifecycle state.
 * @returns {PwaUpdateState}
 */
export function getPwaUpdateState() {
    if (currentPwaUpdateState !== 'idle') {
        return currentPwaUpdateState;
    }
    return safeSessionGet('oreCalcUpdateDetectedAt') ? 'waiting' : 'idle';
}

/**
 * Attaches statechange listeners to an installing Service Worker update.
 * Ignores initial Service Worker installations where no active controller exists yet.
 * @param {ServiceWorker | null | undefined} worker
 */
function trackInstallingWorker(worker) {
    if (!worker || typeof worker !== 'object' || trackedWorkers.has(worker)) return;
    const isUpdate = hasActiveController || (typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker?.controller));
    if (!isUpdate) return;

    trackedWorkers.add(worker);
    setPwaUpdateState('downloading');

    worker.addEventListener('statechange', () => {
        const hasCtrl = hasActiveController || (typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker?.controller));
        if (worker.state === 'installing') {
            setPwaUpdateState('installing');
        } else if (worker.state === 'installed') {
            if (hasCtrl) {
                if (activeWaitingHandler) {
                    activeWaitingHandler(worker);
                } else {
                    setPwaUpdateState('waiting', { registration: worker });
                }
            }
        } else if (worker.state === 'redundant' || worker.state === 'activated') {
            setPwaUpdateState('idle');
        }
    });
}

/**
 * Triggers a Service Worker update check and returns the resulting lifecycle state.
 * @returns {Promise<PwaUpdateState>}
 */
export async function checkForPwaUpdate() {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
        return getPwaUpdateState();
    }

    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) {
        return getPwaUpdateState();
    }

    if (reg.waiting) {
        if (activeWaitingHandler) {
            activeWaitingHandler(reg.waiting);
        } else {
            setPwaUpdateState('waiting');
        }
        return 'waiting';
    }

    if (reg.installing && navigator.serviceWorker.controller) {
        trackInstallingWorker(reg.installing);
        return getPwaUpdateState();
    }

    await reg.update();

    if (reg.waiting) {
        if (activeWaitingHandler) {
            activeWaitingHandler(reg.waiting);
        } else {
            setPwaUpdateState('waiting');
        }
        return 'waiting';
    }

    if (reg.installing && navigator.serviceWorker.controller) {
        trackInstallingWorker(reg.installing);
    }

    return getPwaUpdateState();
}

/**
 * Strips any transient cache-busting reload query parameter from the current URL.
 */
function cleanupTransientReloadParam() {
    try {
        if (typeof window === 'undefined' || !window.location || !window.history?.replaceState) return;
        const url = new URL(window.location.href);
        if (url.searchParams.has('reload')) {
            url.searchParams.delete('reload');
            window.history.replaceState(window.history.state, '', url.toString());
        }
    } catch (_) {}
}

/**
 * Unregisters all Service Workers, drops Cache Storage, actively revalidates
 * same-origin page/assets to overwrite HTTP disk cache, and performs a cache-busted reload.
 * @returns {Promise<void>}
 */
async function forceHardCacheBypassReload() {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        try {
            const registrations = await navigator.serviceWorker.getRegistrations();
            await Promise.allSettled(registrations.map(reg => reg.unregister()));
        } catch (err) {
            logger.error('Failed to unregister service workers:', err);
        }
    }

    if (typeof window !== 'undefined' && 'caches' in window) {
        try {
            const cacheNames = await window.caches.keys();
            await Promise.allSettled(cacheNames.map(name => window.caches.delete(name)));
        } catch (err) {
            logger.error('Failed to clear caches:', err);
        }
    }

    safeSessionRemove('clashCalc_lastSwReload');
    safeSessionRemove('oreCalcUpdateDetectedAt');
    setPwaUpdateState('idle');

    if (typeof window !== 'undefined' && window.location && typeof fetch === 'function') {
        try {
            const origin = window.location.origin;
            const urlsToRevalidate = new Set([
                `${origin}${window.location.pathname}${window.location.search}`,
                new URL('/service-worker.js', origin).href
            ]);

            if (typeof document !== 'undefined') {
                document.querySelectorAll('link[rel="stylesheet"][href], script[src]').forEach(el => {
                    const rawAttr = el.getAttribute('href') || el.getAttribute('src');
                    if (!rawAttr) return;
                    try {
                        const parsed = new URL(rawAttr, window.location.href);
                        if (parsed.origin === origin) {
                            urlsToRevalidate.add(parsed.href);
                        }
                    } catch (_) {}
                });
            }

            await Promise.race([
                Promise.allSettled(
                    [...urlsToRevalidate].map(u => fetch(u, { cache: 'reload', credentials: 'same-origin' }))
                ),
                new Promise(resolve => setTimeout(resolve, 4000))
            ]);
        } catch (_) {}
    }

    if (typeof window !== 'undefined' && window.location) {
        const url = new URL(window.location.href);
        url.searchParams.set('reload', String(Date.now()));
        if (typeof window.location.replace === 'function') {
            window.location.replace(url.toString());
        } else if (typeof window.location.reload === 'function') {
            window.location.reload();
        }
    }
}

/** @type {Promise<void> | null} */
let activeReloadPromise = null;

/**
 * Returns true if a Service Worker update activation or cache-bypass reload is currently in flight.
 * @returns {boolean}
 */
export function isPwaReloadInProgress() {
    return activeReloadPromise !== null;
}

/**
 * Activates a pending waiting Service Worker update if present, or falls back
 * to unregistering Service Workers, clearing Cache Storage, and performing a cache-busted reload.
 * @returns {Promise<void>}
 */
export function applyPendingUpdateOrHardReload() {
    if (activeReloadPromise) {
        return activeReloadPromise;
    }

    activeReloadPromise = (async () => {
        const pwaState = getPwaUpdateState();
        const hasDetectedUpdate = Boolean(safeSessionGet('oreCalcUpdateDetectedAt'));

        if (pwaState === 'waiting' || hasDetectedUpdate) {
            let reg = null;
            if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof navigator.serviceWorker.getRegistration === 'function') {
                try {
                    reg = await navigator.serviceWorker.getRegistration();
                } catch (err) {
                    logger.error('Failed to inspect service worker registration:', err);
                }
            }

            if (reg?.waiting) {
                let didControllerChange = false;
                const controllerChanged = new Promise((resolve) => {
                    const timer = setTimeout(resolve, 1500);
                    navigator.serviceWorker.addEventListener('controllerchange', () => {
                        didControllerChange = true;
                        clearTimeout(timer);
                        resolve(undefined);
                    }, { once: true });
                });
                try {
                    reg.waiting.postMessage({ type: 'SKIP_WAITING' });
                    await controllerChanged;
                } catch (err) {
                    logger.error('Failed to notify waiting service worker:', err);
                }
                safeSessionRemove('oreCalcUpdateDetectedAt');
                setPwaUpdateState('idle');
                if (!(didControllerChange && typeof window !== 'undefined' && window.__WB__)) {
                    if (typeof window !== 'undefined' && window.location?.reload) {
                        window.location.reload();
                    }
                }
                return;
            }
        }

        await forceHardCacheBypassReload();
    })().finally(() => {
        activeReloadPromise = null;
    });

    return activeReloadPromise;
}

/**
 * Service Worker & PWA Lifecycle Manager
 * Implements user-controlled update prompt with safe background auto-activation on tab hide.
 */
export function initializePwaService() {
    cleanupTransientReloadParam();

    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || typeof window === 'undefined' || !('workbox' in window)) {
        return;
    }
    if (window.__WB__) {
        return;
    }

    const wb = new window.workbox.Workbox('/service-worker.js');
    window.__WB__ = wb;

    let refreshing = false;
    let hasController = Boolean(navigator.serviceWorker?.controller);
    hasActiveController = hasController;
    let activeVisibilityHandler = null;

    const markSWUpdated = () => {
        try {
            const isCanonical = typeof window !== 'undefined' && window.location?.hostname
                ? !window.location.hostname.toLowerCase().includes('orecalc.tech')
                : false;
            const targetKey = isCanonical ? 'clashCalc_SWUpdatedTime' : 'oreCalc_SWUpdatedTime';
            localStorage.setItem(targetKey, new Date().toISOString());
            localStorage.removeItem('oreCalcSWUpdatedTime');
            if (isCanonical) {
                localStorage.removeItem('oreCalc_SWUpdatedTime');
            }
        } catch (_) {}
    };

    const handleSWWaiting = (reg) => {
        if (reg && typeof reg === 'object') {
            if (waitingWorkers.has(reg)) {
                setPwaUpdateState('waiting', { wb, registration: reg });
                return;
            }
            waitingWorkers.add(reg);
        }

        logger.log('A new version of OreCalc is available and waiting.');
        if (!safeSessionGet('oreCalcUpdateDetectedAt')) {
            safeSessionSet('oreCalcUpdateDetectedAt', Date.now().toString());
        }
        setPwaUpdateState('waiting', { wb, registration: reg });
        if (typeof document !== 'undefined') {
            document.dispatchEvent(new CustomEvent('app:pwa-update-waiting', { detail: { wb, registration: reg } }));
        }

        if (typeof document !== 'undefined') {
            if (activeVisibilityHandler) {
                document.removeEventListener('visibilitychange', activeVisibilityHandler);
            }
            activeVisibilityHandler = () => {
                if (document.visibilityState === 'hidden') {
                    logger.log('Tab hidden while update waiting. Triggering background skipWaiting...');
                    wb.messageSkipWaiting();
                    document.removeEventListener('visibilitychange', activeVisibilityHandler);
                    activeVisibilityHandler = null;
                }
            };
            document.addEventListener('visibilitychange', activeVisibilityHandler);
        }
    };
    activeWaitingHandler = handleSWWaiting;

    // Reload cleanly ONLY when replacing an active controller to avoid aborting first-visit loads
    wb.addEventListener('controlling', () => {
        if (!hasController) {
            hasController = true;
            hasActiveController = true;
            markSWUpdated();
            return;
        }
        if (refreshing) return;
        const lastSwReload = Number(safeSessionGet('clashCalc_lastSwReload') || 0);
        const now = Date.now();
        if (lastSwReload && (now - lastSwReload < 10000)) {
            logger.warn('Service worker controlling reload loop detected. Aborting reload.');
            return;
        }
        safeSessionSet('clashCalc_lastSwReload', String(now));
        refreshing = true;
        markSWUpdated();
        window.location.reload();
    });

    // Handle scenario where update is waiting
    wb.addEventListener('waiting', (event) => {
        handleSWWaiting(event.sw);
    });

    // Listen for server-forced update events (e.g., on 426 responses)
    if (typeof document !== 'undefined') {
        document.addEventListener('app:api-version-force-update', () => {
            const lastReload = safeSessionGet('clashCalc_lastSwReload');
            const now = Date.now();
            if (lastReload && (now - Number(lastReload) < 15000)) {
                logger.warn('Forced update reload loop detected. Aborting automatic reload.');
                return;
            }
            safeSessionRemove('oreCalcUpdateDetectedAt');
            setPwaUpdateState('idle');

            wb.register().then(reg => {
                if (reg && reg.waiting) {
                    wb.messageSkipWaiting();
                } else {
                    safeSessionSet('clashCalc_lastSwReload', now.toString());
                    markSWUpdated();
                    window.location.reload();
                }
            }).catch(() => {});
        });
    }

    wb.register().then(reg => {
        if (reg) {
            const swTime = localStorage.getItem('clashCalc_SWUpdatedTime') || localStorage.getItem('oreCalc_SWUpdatedTime') || localStorage.getItem('oreCalcSWUpdatedTime');
            if (!swTime) {
                markSWUpdated();
            }
            if (reg.waiting) {
                handleSWWaiting(reg.waiting);
            } else if (reg.installing) {
                trackInstallingWorker(reg.installing);
            } else {
                safeSessionRemove('oreCalcUpdateDetectedAt');
                setPwaUpdateState('idle');
                if (typeof document !== 'undefined') {
                    document.dispatchEvent(new CustomEvent('app:pwa-update-cleared'));
                }
            }

            reg.addEventListener('updatefound', () => {
                markSWUpdated();
                if (reg.installing) {
                    trackInstallingWorker(reg.installing);
                }
            });

            // Check for updates periodically (every 6 hours) when online and visible
            setInterval(() => {
                if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
                if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
                if (!reg.active && !reg.installing && !reg.waiting) return;
                wb.update().catch(err => {
                    const isInvalidated = err?.name === 'InvalidStateError' || /no longer, usable/i.test(String(err?.message || err || ''));
                    if (isInvalidated) {
                        logger.warn('SW manual update check skipped (worker invalidated):', err);
                    } else {
                        logger.error('SW manual update check failed:', err);
                    }
                });
            }, 6 * 60 * 60 * 1000);
        }
    }).catch(err => logger.error('SW registration failed:', err));
}
