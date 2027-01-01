/**
 * App Management Inputs Controller.
 * Handles interactive event listeners for the App Management route.
 * Tier 4: Inputs Controller Module.
 */

import { setTranslatedText, translate } from '../../i18n/translator.js';
import {
    setStartupRoutePreference,
    clearTemporaryAssetCaches,
    getAppStorageUsage,
    toggleWakeLock,
    getWakeLockPreference,
    isWakeLockSupported,
    getEnvironmentDiagnostics
} from '../../services/appManagementService.js';
import { detectBrowserEngine } from '../../utils/devicePlatform.js';
import {
    isHapticsSupported,
    getHapticsPreference,
    setHapticsPreference,
    triggerHaptic
} from '../../services/hapticService.js';
import {
    isRunningStandalone,
    isPwaInstallSupported,
    promptPwaInstall,
    getPwaUpdateState,
    checkForPwaUpdate
} from '../../services/pwaService.js';
import {
    renderStorageUsage,
    renderUpdateLifecycle,
    formatDiagnosticsReport,
    getAppVersionString,
    renderViewportDimensions,
    renderNetworkStatus
} from './appManagementDisplay.js';

/**
 * Maps centralized PWA update lifecycle states to App Management view states.
 * @param {import('../../services/pwaService.js').PwaUpdateState | undefined} pwaState
 * @returns {import('./appManagementDisplay.js').UpdateLifecycleState}
 */
function mapPwaStateToLifecycle(pwaState) {
    if (pwaState === 'waiting') return 'installed';
    if (pwaState === 'downloading') return 'downloading';
    if (pwaState === 'installing') return 'installing';
    return 'idle';
}

function updateDisplayModePresentation() {
    const isStandalone = isRunningStandalone();
    const heroDesc = document.getElementById('app-hero-desc');
    if (heroDesc) {
        setTranslatedText(heroDesc, isStandalone ? 'views.appManagement.subtitle' : 'views.appManagement.hero.browserSubtitle');
    }
    const startupRow = document.getElementById('app-setting-startup');
    if (startupRow) {
        startupRow.hidden = !isStandalone;
    }
    const webkitNotice = document.getElementById('app-storage-webkit-notice');
    if (webkitNotice) {
        webkitNotice.hidden = !(detectBrowserEngine() === 'WebKit' && !isStandalone);
    }
}

function updateInstallButtonVisibility() {
    const installContainer = document.getElementById('app-hero-install-container');
    if (!installContainer) return;
    const shouldShow = isPwaInstallSupported() && !isRunningStandalone();
    installContainer.hidden = !shouldShow;
}

/**
 * Initializes all interactive input bindings on the App Management page.
 * @param {import('../../core/routeLifecycleScope.js').RouteLifecycleScope} scope
 */
export function initAppManagementInputs(scope) {
    if (typeof document === 'undefined' || !scope) return;

    // 0. Hero Card Direct Install Action & Reactive Display Mode Refinements
    const installContainer = document.getElementById('app-hero-install-container');
    const installBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('app-hero-install-btn'));

    updateInstallButtonVisibility();
    updateDisplayModePresentation();

    // Reactive Update & Lifecycle Engine
    const lifecycleRow = document.getElementById('app-lifecycle-row');
    const checkUpdateBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('app-check-update-btn'));
    /** @type {import('./appManagementDisplay.js').UpdateLifecycleState} */
    let currentUpdateState = 'idle';

    /**
     * @param {import('./appManagementDisplay.js').UpdateLifecycleState} newState
     */
    const setUpdateState = (newState) => {
        currentUpdateState = newState;
        if (lifecycleRow) {
            renderUpdateLifecycle(lifecycleRow, currentUpdateState, isRunningStandalone());
        }
    };

    scope.listen(document, 'pwa:installable', updateInstallButtonVisibility);
    scope.listen(document, 'pwa:installed', () => {
        const container = document.getElementById('app-hero-install-container');
        if (container) container.hidden = true;
        updateDisplayModePresentation();
    });
    scope.listen(document, 'languageChanged', updateDisplayModePresentation);
    scope.listen(document, 'app:update-pending', (e) => {
        if (/** @type {CustomEvent} */ (e).detail?.hasPending) {
            setUpdateState('installed');
        }
    });
    scope.listen(document, 'app:pwa-update-state', (e) => {
        const state = /** @type {CustomEvent} */ (e).detail?.state;
        setUpdateState(mapPwaStateToLifecycle(state));
    });
    if (typeof window !== 'undefined') {
        scope.listen(window, 'resize', () => {
            const viewportEl = document.getElementById('app-diag-viewport');
            renderViewportDimensions(viewportEl, window.innerWidth, window.innerHeight);
        }, { passive: true });

        const handleNetworkChange = () => {
            const networkEl = document.getElementById('app-diag-network-status');
            const isOnline = typeof navigator !== 'undefined' ? (navigator.onLine ?? true) : true;
            renderNetworkStatus(networkEl, isOnline);
        };
        scope.listen(window, 'online', handleNetworkChange);
        scope.listen(window, 'offline', handleNetworkChange);
    }

    if (installBtn) {
        scope.listen(installBtn, 'click', async () => {
            installBtn.disabled = true;
            try {
                const outcome = await promptPwaInstall();
                if (outcome === 'accepted' || isRunningStandalone()) {
                    if (installContainer) installContainer.hidden = true;
                }
            } finally {
                installBtn.disabled = false;
            }
        });
    }

    const startupSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('app-startup-select'));
    if (startupSelect) {
        scope.listen(startupSelect, 'change', () => {
            setStartupRoutePreference(startupSelect.value);
        });
    }

    const clearCacheBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('app-clear-cache-btn'));
    const storageUsageText = document.getElementById('app-storage-usage-text');

    if (clearCacheBtn) {
        scope.listen(clearCacheBtn, 'click', async () => {
            clearCacheBtn.disabled = true;
            const originalText = clearCacheBtn.textContent;
            try {
                await clearTemporaryAssetCaches();
                if (!scope.active) return;
                clearCacheBtn.textContent = translate('views.appManagement.storage.cleared');
                scope.setTimeout(() => {
                    clearCacheBtn.textContent = originalText;
                    clearCacheBtn.disabled = false;
                }, 2500);
                const updatedSize = await getAppStorageUsage();
                if (!scope.active) return;
                renderStorageUsage(storageUsageText, updatedSize);
            } catch (_) {
                clearCacheBtn.disabled = false;
            }
        });
    }

    setUpdateState(mapPwaStateToLifecycle(getPwaUpdateState()));

    if (checkUpdateBtn) {
        scope.listen(checkUpdateBtn, 'click', async () => {
            if (currentUpdateState === 'installed') {
                checkUpdateBtn.disabled = true;
                try {
                    if (typeof sessionStorage !== 'undefined') {
                        sessionStorage.removeItem('clashCalc_updateDetectedAt');
                    }
                } catch (_) {}
                let didTriggerSkipWaiting = false;
                if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
                    const controllerChanged = new Promise((resolve) => {
                        const timer = setTimeout(resolve, 1500);
                        navigator.serviceWorker.addEventListener('controllerchange', () => {
                            clearTimeout(timer);
                            resolve(undefined);
                        }, { once: true });
                    });
                    try {
                        const reg = await navigator.serviceWorker.getRegistration();
                        if (reg?.waiting) {
                            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
                            didTriggerSkipWaiting = true;
                        } else if (typeof window !== 'undefined' && window.__WB__) {
                            window.__WB__.messageSkipWaiting();
                            didTriggerSkipWaiting = true;
                        }
                    } catch (_) {}
                    if (didTriggerSkipWaiting) {
                        await controllerChanged;
                    }
                }
                if (typeof window !== 'undefined' && window.location?.reload) {
                    window.location.reload();
                }
                return;
            }

            setUpdateState('checking');
            try {
                const nextState = await checkForPwaUpdate();
                if (!scope.active) return;
                if (nextState !== 'idle') {
                    setUpdateState(mapPwaStateToLifecycle(nextState));
                    return;
                }
                scope.setTimeout(() => {
                    if (currentUpdateState === 'checking') {
                        setUpdateState('up-to-date');
                    }
                }, 800);
            } catch (_) {
                if (scope.active) {
                    setUpdateState('idle');
                }
            }
        });
    }

    const wakeLockSwitch = /** @type {HTMLInputElement|null} */ (document.getElementById('app-wake-lock-switch'));
    if (wakeLockSwitch) {
        if (!isWakeLockSupported()) {
            wakeLockSwitch.disabled = true;
            const parentGroup = wakeLockSwitch.closest('.management-item-row');
            parentGroup?.classList.add('is-unsupported');
        } else {
            const isPreferred = getWakeLockPreference();
            wakeLockSwitch.checked = isPreferred;
            if (isPreferred) {
                toggleWakeLock(true).catch(() => {});
            }
            scope.listen(wakeLockSwitch, 'change', async () => {
                await toggleWakeLock(wakeLockSwitch.checked);
            });
        }
    }

    const hapticSwitch = /** @type {HTMLInputElement|null} */ (document.getElementById('app-haptic-switch'));
    const hapticRow = document.getElementById('app-setting-haptics');
    const hapticDesc = document.getElementById('app-haptic-desc');
    if (hapticSwitch) {
        if (!isHapticsSupported()) {
            hapticSwitch.disabled = true;
            hapticSwitch.checked = false;
            hapticRow?.classList.add('is-unsupported');
            if (hapticDesc) {
                hapticDesc.textContent = `${translate('views.appManagement.preferences.tactileHapticsDesc')} ${translate('status.unsupported')}`;
            }
        } else {
            hapticSwitch.checked = getHapticsPreference();
            scope.listen(hapticSwitch, 'change', () => {
                setHapticsPreference(hapticSwitch.checked);
                if (hapticSwitch.checked) {
                    triggerHaptic('toggle');
                }
            });
        }
    }

    // Copy Diagnostics Button
    const copyDiagBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('app-copy-diagnostics-btn'));
    const copyDiagBtnText = document.getElementById('app-copy-diagnostics-btn-text');
    if (copyDiagBtn) {
        scope.listen(copyDiagBtn, 'click', async () => {
            const diagnostics = getEnvironmentDiagnostics();
            const versionStr = getAppVersionString();
            const report = formatDiagnosticsReport(diagnostics, versionStr);

            try {
                if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                    await navigator.clipboard.writeText(report);
                }
                if (!scope.active) return;
                copyDiagBtn.disabled = true;
                if (copyDiagBtnText) {
                    const originalText = copyDiagBtnText.textContent;
                    copyDiagBtnText.textContent = translate('status.copied');
                    scope.setTimeout(() => {
                        copyDiagBtnText.textContent = originalText;
                        copyDiagBtn.disabled = false;
                    }, 2500);
                }
            } catch (_) {
                copyDiagBtn.disabled = false;
            }
        });
    }

    // Initial Viewport & Network presentation
    if (typeof window !== 'undefined') {
        const viewportEl = document.getElementById('app-diag-viewport');
        renderViewportDimensions(viewportEl, window.innerWidth, window.innerHeight);

        const networkEl = document.getElementById('app-diag-network-status');
        const isOnline = typeof navigator !== 'undefined' ? (navigator.onLine ?? true) : true;
        renderNetworkStatus(networkEl, isOnline);
    }
}
