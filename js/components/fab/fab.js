import { translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';

import { loadAndProcessPlayerData } from '../../services/serverResponseHandler.js';

import { dom } from '../../dom/domElements.js';
import { showAlert } from '../../ui/noticeModal.js';
import { showApiErrorToast } from '../../ui/toast.js';
import { isAuthenticated } from '../../services/authClientService.js';

function toggleFabMenu() {
    const { main, menu } = dom.fab;
    const overlay = dom.overlay || document.getElementById('overlay');

    if (!main || !menu) return;
    const isActive = main.classList.toggle('is-active');
    main.setAttribute('aria-expanded', isActive ? 'true' : 'false');
    menu.classList.toggle('show', isActive);
    if (overlay) {
        overlay.classList.toggle('show', isActive);
    }
    document.body.classList.toggle('open-fab', isActive);
}

/**
 * Closes the Floating Action Button (FAB) menu and dismisses backdrop overlays.
 */
export function closeFabMenu() {
    const { main, menu } = dom.fab;
    const overlay = dom.overlay || document.getElementById('overlay');

    if (main) {
        main.classList.remove('is-active');
        main.setAttribute('aria-expanded', 'false');
    }
    if (menu) {
        menu.classList.remove('show');
    }
    if (overlay) {
        overlay.classList.remove('show');
    }
    if (typeof document !== 'undefined' && document.body?.classList) {
        document.body.classList.remove('open-fab');
    }
}

/**
 * Initializes FAB menu click, swipe backdrop, and quick refresh pill actions.
 */
export function initializeFab() {
    const { main, pills } = dom.fab;
    const overlay = dom.overlay || document.getElementById('overlay');

    if (!main) return;

    main.addEventListener('click', toggleFabMenu);
    if (overlay) {
        overlay.addEventListener('click', () => {
            if (main.classList.contains('is-active')) {
                closeFabMenu();
            }
        });
        overlay.addEventListener('touchmove', (e) => {
            if (main.classList.contains('is-active')) {
                if (e.cancelable) e.preventDefault();
            }
        }, { passive: false });
        overlay.addEventListener('wheel', (e) => {
            if (main.classList.contains('is-active')) {
                if (e.cancelable) e.preventDefault();
            }
        }, { passive: false });
    }

    pills.refresh?.addEventListener('click', async () => {
        const activeTag = state.savedPlayerTags[0];
        if (!activeTag) return;

        try {
            pills.refresh.classList.add('saving');
            const result = await loadAndProcessPlayerData(activeTag, { updateOrder: false });

            pills.refresh.classList.remove('saving');
            if (result.isMaintenanceFallback) {
                pills.refresh.classList.add('error');
                setTimeout(() => pills.refresh.classList.remove('error'), 3000);
                showApiErrorToast('apiErrors.inMaintenance', { bypassCooldown: true });
            } else if (result.success) {
                pills.refresh.classList.add('success');
                setTimeout(() => {
                    pills.refresh.classList.remove('success');
                    closeFabMenu();
                }, 1500);
            } else {
                pills.refresh.classList.add('error');
                setTimeout(() => pills.refresh.classList.remove('error'), 3000);
                const errorDetail = result.errorType ? translate(result.errorType) : result.message;
                await showAlert(translate('alerts.refreshFailed', { error: errorDetail }));
            }
        } catch (error) {
            console.error("Refresh failed:", error);
            pills.refresh.classList.remove('saving');
            pills.refresh.classList.add('error');
            setTimeout(() => pills.refresh.classList.remove('error'), 3000);
        }
    });

}

/**
 * Updates disabled states and cloud sync button visibility for FAB controls.
 * @param {string} playerTag - Active player tag.
 */
export function renderFab(playerTag) {
    const isDisabled = !playerTag || (state.savedPlayerTags.length === 1 && state.savedPlayerTags[0] === 'DEFAULT0') || (!state.savedPlayerTags.includes(playerTag) && state.savedPlayerTags.length > 1);

    if (dom.fab.main) {
        dom.fab.main.disabled = isDisabled;
        if (isDisabled) {
            closeFabMenu();
        }
    }

    const floatingSaveBtn = dom.controls?.saveButton;
    const fabSaveDataPill = dom.fab?.pills?.saveData;
    const isCloudSyncDisabled = !isAuthenticated() && state.uiSettings.cloudSync === false;

    if (floatingSaveBtn) {
        floatingSaveBtn.disabled = isDisabled;
        if (isCloudSyncDisabled) {
            floatingSaveBtn.style.display = 'none';
        } else {
            floatingSaveBtn.style.display = '';
        }
    }

    if (fabSaveDataPill) {
        if (isCloudSyncDisabled) {
            fabSaveDataPill.style.display = 'none';
        } else {
            fabSaveDataPill.style.display = '';
        }
    }
}
