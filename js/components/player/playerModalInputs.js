import { translate } from '../../i18n/translator.js';

import { resolveAppRoute } from '../../core/appShellNavigator.js';
import { findRouteByPath } from '../../core/languageRouter.js';
import { saveState } from '../../core/localStorageManager.js';
import { removePlayerTag } from '../../core/playerStorage.js';
import { state } from '../../core/state.js';
import { handleStateUpdate } from '../../core/stateManager.js';

import { validatePlayerTagInput } from '../../utils/playerTagValidator.js';
import { canDismissModalOnEscape } from '../../utils/modalHistoryManager.js';

import {
    getForcedVerification,
    renderPlayerModal,
    resetModalState,
    setForcedVerification,
    updateLoadButtonState
} from './playerModalDisplay.js';
import { loadAndProcessPlayerData } from '../../services/serverResponseHandler.js';
import { triggerCloudSave } from '../../services/cloudSaveService.js';
import { showConfirm } from '../../ui/noticeModal.js';
import { showApiErrorToast } from '../../ui/toast.js';
import { syncPlayerTagToUrl } from '../../core/playerUrlRouter.js';

const boundPlayerModals = new WeakSet();
const boundPlayerKeydownScopes = new WeakSet();
let hasAttachedPlayerModalKeydown = false;
/** @type {HTMLElement | null} */
let activeBoundPlayerModal = null;

/**
 * Resets player modal initialization state so event listeners can rebind on newly mounted dialogs.
 */
export function resetPlayerModalState() {
    activeBoundPlayerModal = null;
    hasAttachedPlayerModalKeydown = false;
}

function handlePlayerModalKeydown(event) {
    if (event.key !== 'Escape') return;
    const activeModal = document.getElementById('add-player-modal');
    if (!activeModal || activeModal !== activeBoundPlayerModal) return;
    if (!canDismissModalOnEscape(activeModal)) return;
    renderPlayerModal(false, '', '', false);
}

/**
 * Programmatically switches to the OreCalc Home tab when active on the ore-calculator route.
 */
function navigateToOreCalcHomeTab() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    if (resolveAppRoute(window.location?.pathname) !== 'ore-calculator') return;
    const homeTabButton = /** @type {HTMLElement | null} */ (
        document.querySelector('.app-header__tab[data-tab="home"], .tab-button[data-tab="home"], .nav-button[data-tab="home"]')
    );
    if (homeTabButton) {
        homeTabButton.click();
    }
}

function syncUrlTagIfSupported(tag) {
    if (typeof window !== 'undefined' && window.location?.pathname) {
        const route = findRouteByPath(window.location.pathname);
        if (route && !route.supportsTag) return;
    }
    syncPlayerTagToUrl(tag);
}

async function checkAndPromptCloudSync() {
    if (state.uiSettings?.cloudSync === false) {
        const shouldEnable = await showConfirm(
            translate('alerts.enableCloudSyncPrompt'),
            'status.info',
            'actions.enable',
            'actions.cancel'
        );
        if (shouldEnable) {
            handleStateUpdate(() => {
                state.uiSettings.cloudSync = true;
            });
            saveState(state, true);
            triggerCloudSave();
        }
    }
}

/**
 * Initializes Add Player modal event listeners, form inputs, and verification bindings.
 * @param {any} [scope=null] - Optional route lifecycle scope for listener cleanup.
 */
export function initializePlayerModal(scope = null) {
    const modal = typeof document !== 'undefined' ? document.getElementById('add-player-modal') : null;
    const cancelButton = typeof document !== 'undefined'
        ? (document.getElementById('cancel-add-player-modal-btn') || document.getElementById('cancel-add-player-button'))
        : null;
    const loadButton = /** @type {HTMLButtonElement | null} */ (typeof document !== 'undefined' ? document.getElementById('load-player-modal-btn') : null);
    const verifyButton = /** @type {HTMLButtonElement | null} */ (typeof document !== 'undefined' ? document.getElementById('verify-player-modal-btn') : null);
    const guidedSetupButton = typeof document !== 'undefined' ? document.getElementById('add-player-guided-setup-btn') : null;
    const playerTagInput = /** @type {HTMLInputElement | null} */ (typeof document !== 'undefined' ? document.getElementById('player-tag-input-modal') : null);
    const tokenInput = /** @type {HTMLInputElement | null} */ (typeof document !== 'undefined' ? document.getElementById('add-player-token-input') : null);
    const errorMessageElement = typeof document !== 'undefined' ? document.getElementById('player-tag-error-message') : null;
    const closeBtn = typeof document !== 'undefined' ? document.getElementById('close-add-player-modal-btn') : null;

    if (!modal || !cancelButton || !loadButton || !playerTagInput) return;

    activeBoundPlayerModal = modal;

    if (scope && typeof scope.listen === 'function') {
        if (!boundPlayerKeydownScopes.has(scope)) {
            boundPlayerKeydownScopes.add(scope);
            scope.listen(document, 'keydown', handlePlayerModalKeydown);
            scope.track?.(() => {
                if (activeBoundPlayerModal === modal) {
                    activeBoundPlayerModal = null;
                }
            });
        }
    } else if (!hasAttachedPlayerModalKeydown && typeof document.addEventListener === 'function') {
        hasAttachedPlayerModalKeydown = true;
        document.addEventListener('keydown', handlePlayerModalKeydown);
    }

    if (boundPlayerModals.has(modal)) return;
    boundPlayerModals.add(modal);

    if (modal && cancelButton && loadButton && playerTagInput) {
        if (guidedSetupButton && !document.getElementById('guided-setup-modal')) {
            guidedSetupButton.hidden = true;
        }

        updateLoadButtonState(playerTagInput, loadButton);

        const closeHandler = () => {
            if (getForcedVerification()) {
                const tag = playerTagInput.value.trim();
                if (state.savedPlayerTags.filter(t => t !== 'DEFAULT0').length > 1) {
                    removePlayerTag(tag);
                    window.location.reload();
                } else {
                    setForcedVerification(false);
                    renderPlayerModal(false, '', '', false);
                }
            } else {
                renderPlayerModal(false, '', '', false);
            }
        };

        cancelButton.addEventListener('click', closeHandler);
        closeBtn?.addEventListener('click', closeHandler);

        guidedSetupButton?.addEventListener('click', () => {
            const currentTag = playerTagInput.value.trim();
            renderPlayerModal(false, '', '', false);
            import('../guidedSetup/guidedSetupModalInputs.js').then(({ openGuidedSetupModal }) => {
                openGuidedSetupModal({ initialTag: currentTag });
            });
        });

        loadButton.addEventListener('click', async () => {
            const { cleanedTag, isValid } = validatePlayerTagInput(playerTagInput, errorMessageElement);

            if (isValid && cleanedTag) {
                const originalText = loadButton.textContent;
                try {
                    loadButton.disabled = true;
                    loadButton.textContent = translate('status.loading');

                    const result = await loadAndProcessPlayerData(cleanedTag);

                    if (result.success) {
                        syncUrlTagIfSupported(result.cleanTag || cleanedTag);
                        renderPlayerModal(false, '', '', false);
                        navigateToOreCalcHomeTab();
                        document.dispatchEvent(new CustomEvent('app:playerDropdownSync'));
                        if (result.isMaintenanceFallback) {
                            showApiErrorToast('apiErrors.inMaintenance', { bypassCooldown: true });
                        }
                        await checkAndPromptCloudSync();
                    } else {
                        renderPlayerModal(true, cleanedTag, result.message, true, result.errorType);
                    }
                } catch (err) {
                    const rawErr = err?.message || 'apiErrors.500';
                    const isKey = typeof rawErr === 'string' && (rawErr.startsWith('apiErrors.') || rawErr.startsWith('errors.'));
                    const errorText = isKey ? translate(rawErr) : rawErr;
                    renderPlayerModal(true, cleanedTag, translate('errors.fetchPlayerFailed', { error: errorText }), true, isKey ? rawErr : null);
                } finally {
                    loadButton.disabled = false;
                    loadButton.textContent = originalText;
                }
            } else if (!cleanedTag) {
                renderPlayerModal(true, '', translate('errors.playerTagRequired'), true);
            }
        });

        verifyButton?.addEventListener('click', async () => {
            const tag = playerTagInput.value.trim();
            const token = tokenInput ? tokenInput.value.trim() : '';

            if (!token) {
                if (errorMessageElement) {
                    errorMessageElement.textContent = translate('errors.tokenRequired');
                    errorMessageElement.classList.add('show');
                }

                if (tokenInput) {
                    tokenInput.classList.add('input-error');
                    tokenInput.setAttribute('aria-invalid', 'true');
                    tokenInput.classList.remove('shake');
                    void tokenInput.offsetWidth; // Force reflow
                    tokenInput.classList.add('shake');
                }
                return;
            }

            const originalText = verifyButton.textContent;
            try {
                verifyButton.disabled = true;
                verifyButton.textContent = translate('status.processing');

                // Directly attempt to load with the token. The server will verify it.
                const loadResult = await loadAndProcessPlayerData(tag, { verifyToken: token });

                if (loadResult.success) {
                    syncUrlTagIfSupported(loadResult.cleanTag || tag);
                    setForcedVerification(false);
                    renderPlayerModal(false, '', '', false);
                    navigateToOreCalcHomeTab();
                    document.dispatchEvent(new CustomEvent('app:playerDropdownSync'));
                    await checkAndPromptCloudSync();
                } else {

                    if (errorMessageElement) {
                        errorMessageElement.textContent = loadResult.message;
                        errorMessageElement.classList.add('show');
                    }
                    if (tokenInput) {
                        tokenInput.classList.add('input-error');
                        tokenInput.setAttribute('aria-invalid', 'true');
                        tokenInput.classList.remove('shake');
                        void tokenInput.offsetWidth; // Force reflow
                        tokenInput.classList.add('shake');
                    }
                }
            } catch (err) {
                if (errorMessageElement) {
                    errorMessageElement.textContent = translate('errors.verificationFailed');
                    errorMessageElement.classList.add('show');
                }
                if (tokenInput) {
                    tokenInput.classList.add('input-error');
                    tokenInput.setAttribute('aria-invalid', 'true');
                    tokenInput.classList.remove('shake');
                    void tokenInput.offsetWidth; // Force reflow
                    tokenInput.classList.add('shake');
                }
            } finally {
                verifyButton.disabled = false;
                verifyButton.textContent = originalText;
            }
        });

        playerTagInput?.addEventListener('input', (e) => {
            e.target.value = e.target.value.toUpperCase();
            validatePlayerTagInput(playerTagInput, errorMessageElement, { allowEmpty: true });
            updateLoadButtonState(playerTagInput, loadButton);
        });

        tokenInput?.addEventListener('input', (e) => {
            e.target.value = e.target.value.replace(/[^a-z0-9]/gi, '');
            tokenInput.classList.remove('input-error', 'shake');
            tokenInput.removeAttribute('aria-invalid');
            if (errorMessageElement) {
                errorMessageElement.textContent = '';
                errorMessageElement.classList.remove('show');
            }
        });

        playerTagInput?.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                if (event.isComposing || event.keyCode === 229) return;
                event.preventDefault();
                if (loadButton && loadButton.style.display !== 'none' && !loadButton.disabled) {
                    loadButton.click();
                } else if (verifyButton && verifyButton.style.display !== 'none' && !verifyButton.disabled) {
                    verifyButton.click();
                }
            }
        });
    }

    if (modal) {
        modal.addEventListener('click', (event) => {
            const target = /** @type {HTMLElement | null} */ (event.target);
            const termsLink = target?.closest('#add-player-terms-link');
            const privacyLink = target?.closest('#add-player-privacy-link');

            if (termsLink) {
                event.preventDefault();
                import('../appSettings/settingsLegalModals.js').then(m => m.openTermsOfUseModal());
                return;
            }

            if (privacyLink) {
                event.preventDefault();
                import('../appSettings/settingsLegalModals.js').then(m => m.openPrivacyModal());
                return;
            }

            if (event.target === modal) {
                renderPlayerModal(false, '', '', false);
            }
        });

        renderPlayerModal(false, '', '', false);
    }
}

/**
 * Opens the Add Player modal with optional pre-filled tag and forced verification mode.
 * @param {string} [tag=''] - Pre-filled player tag.
 * @param {boolean} [forced=false] - True if API token verification is required.
 */
export function showAddPlayerModal(tag = '', forced = false) {
    if (typeof document !== 'undefined') {
        const isHub = typeof window !== 'undefined' && window.location?.pathname && resolveAppRoute(window.location.pathname) === 'hub';
        if (isHub) {
            const landingInput = /** @type {HTMLInputElement | null} */ (document.getElementById('landing-search-input'));
            if (landingInput) {
                landingInput.focus?.();
                landingInput.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
                return;
            }
        }
        const modal = document.getElementById('add-player-modal');
        if (!modal) {
            return;
        }
    }
    setForcedVerification(forced);
    if (tag) {
        renderPlayerModal(true, tag, translate('apiErrors.protectedTag'), true, 'apiErrors.protectedTag');
    } else {
        resetModalState();
        renderPlayerModal(true, '', '', false);
    }
}
