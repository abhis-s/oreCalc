/**
 * Interaction bindings for Account & Security Page operations.
 * Tier 4: Interaction Engine.
 */

import { translate } from '../../i18n/translator.js';
import { showAlert, showConfirm } from '../../ui/noticeModal.js';
import { showToast } from '../../ui/toast.js';
import {
    getAuthenticatedUser,
    logout
} from '../../services/authClientService.js';
import {
    addPasskey,
    deletePasskey,
    fetchPasskeys,
    getSuggestedPasskeyName
} from '../../services/authPasskeyClientService.js';
import { revokeCurrentSession } from '../../services/authSessionClientService.js';
import { saveUserData } from '../../services/apiService.js';
import { initializeState, state } from '../../core/state.js';
import { saveState, setResettingState } from '../../core/localStorageManager.js';
import { openAuthModal, resolveErrorMessage } from '../auth/authModalInputs.js';
import { requestReauth } from '../auth/reauthModalInputs.js';
import { logger } from '../../utils/logger.js';
import { parseBackupPayload } from '../../utils/jsonUtils.js';
import { syncPlayerTagToUrl } from '../../core/playerUrlRouter.js';
import { getActiveUserId } from '../../core/storageKeys.js';
import { isValidUUID } from '../../utils/uuidGenerator.js';
import { importUserData } from '../../services/cloudSaveService.js';
import { hideCardHelpPopover } from '../../utils/cardHelpPopover.js';
import { enhanceClipboardInput, triggerAutoPaste } from '../common/clipboardInputController.js';
import {
    getAvatarMilestoneContext,
    renderAvatarLockStates,
    toggleAvatarTray
} from './accountPageAvatarDisplay.js';
import {
    hasRealPlayerProfile,
    renderPasskeysInlineList,
    toggleSupporterCodeDrawer,
    toggleSupporterPanel
} from './accountPageDisplay.js';
import { renderPasswordSection } from './accountPagePasswordDisplay.js';
import {
    renderAccountGuestPairingCard,
    setGuestPairingActiveTab,
    toggleGuestPairingDrawer
} from './accountPageSessionsDisplay.js';
import { initAccountAvatarModule } from './accountPageAvatarInputs.js';
import { initAccountErasure } from './accountPageErasure.js';
import { initAccountPasswordModule } from './accountPagePassword.js';
import { initAccountSessionsModule } from './accountPageSessions.js';
import { initAccountSupporterModule } from './accountPageSupporter.js';

/** @type {Array<{ credentialID: string, deviceName: string, createdAt: number }>} */
let cachedPasskeys = [];
let isPasskeySubmitting = false;
let isAccountInputsInitialized = false;
let passkeyRefreshSeq = 0;

/**
 * Handles signing out the active user session with user confirmation.
 */
async function handleSignOut() {
    const confirmed = await showConfirm(translate('auth.signOutConfirm'));
    if (confirmed) {
        await revokeCurrentSession();
        setResettingState(true);
        syncPlayerTagToUrl(null);
        logout();
        if (typeof window !== 'undefined' && window.location) {
            if (window.location.hash || window.location.search) {
                const preservedState = window.history?.state ? { ...window.history.state } : null;
                history.replaceState(preservedState, '', window.location.pathname);
            }
            window.location.href = window.location.origin + window.location.pathname;
        }
    }
}

/**
 * Serializes application state and downloads an offline JSON backup archive.
 */
function handleExportBackup() {
    const user = getAuthenticatedUser();
    const currentUserId = localStorage.getItem('clashCalc_userId') || localStorage.getItem('oreCalc_userId') || 'account';
    const dataToExport = {
        ...state,
        ...(user ? { account: { username: user.username, exportedAt: new Date().toISOString() } } : {}),
        userId: currentUserId
    };
    const dateStr = new Date().toISOString().slice(0, 10);
    const fileName = user
        ? `ClashCalc-Backup_${user.username}_${dateStr}.json`
        : `ClashCalc-Data_${currentUserId}.json`;
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(dataToExport, null, 2));
    const downloadAnchorNode = document.createElement('a');
    downloadAnchorNode.setAttribute('href', dataStr);
    downloadAnchorNode.setAttribute('download', fileName);
    document.body.appendChild(downloadAnchorNode);
    downloadAnchorNode.click();
    downloadAnchorNode.remove();
}

/**
 * Validates, confirms, and restores application state from a JSON backup file.
 *
 * @param {File} file - Selected JSON backup file.
 */
async function handleRestoreBackupFile(file) {
    if (!file) return;

    try {
        const text = await file.text();
        const importedData = parseBackupPayload(text, file.name);

        if (!importedData) {
            await showAlert(translate('alerts.restoreBackupInvalid'));
            return;
        }

        const confirmed = await showConfirm(translate('confirms.restoreBackup'));
        if (!confirmed) return;

        initializeState(importedData);
        state.timestamp = new Date().toISOString();
        saveState(state, true);

        const currentUserId = localStorage.getItem('clashCalc_userId') || localStorage.getItem('oreCalc_userId');
        if (currentUserId) {
            await saveUserData(currentUserId, state);
        }

        await showAlert(translate('alerts.restoreBackupSuccess'));
        if (typeof window !== 'undefined' && window.location) {
            window.location.href = window.location.origin + window.location.pathname;
        }
    } catch (err) {
        logger.error('[Account] Failed to restore backup:', err);
        await showAlert(translate('alerts.restoreBackupInvalid'));
    }
}

/**
 * Loads registered passkey authenticators from server and updates the inline view.
 */
export async function refreshInlinePasskeys() {
    const seq = ++passkeyRefreshSeq;
    try {
        const passkeys = await fetchPasskeys();
        if (seq !== passkeyRefreshSeq || !getAuthenticatedUser()) return;
        cachedPasskeys = Array.isArray(passkeys) ? passkeys : [];
        renderPasskeysInlineList(cachedPasskeys);
    } catch {
        if (seq !== passkeyRefreshSeq || !getAuthenticatedUser()) return;
        cachedPasskeys = [];
        renderPasskeysInlineList([]);
    }

    const user = getAuthenticatedUser();
    if (!user) return;
    renderPasswordSection(user.hasPassword !== false, cachedPasskeys.length);
    renderAvatarLockStates(getAvatarMilestoneContext(user, cachedPasskeys));

    const nameInput = /** @type {HTMLInputElement | null} */ (document.getElementById('account-add-passkey-name'));
    if (nameInput) {
        const suggested = getSuggestedPasskeyName();
        if (suggested) {
            nameInput.placeholder = suggested;
        }
    }
}

/**
 * Handles adding an additional passkey credential directly from the in-page form.
 */
async function handleAddPasskeySubmit() {
    if (isPasskeySubmitting) return;

    const input = /** @type {HTMLInputElement | null} */ (document.getElementById('account-add-passkey-name'));
    const manualName = input?.value?.trim() || '';

    if (manualName) {
        const isDuplicate = cachedPasskeys.some(
            (pk) => (pk.deviceName || '').trim().toLowerCase() === manualName.toLowerCase()
        );
        if (isDuplicate) {
            showToast(translate('apiErrors.duplicateDeviceName'), 'error');
            return;
        }
    }

    isPasskeySubmitting = true;

    try {
        const reauthToken = await requestReauth({
            scope: 'addPasskey',
            hasPasskeys: cachedPasskeys.length > 0,
            hasPassword: getAuthenticatedUser()?.hasPassword !== false
        });
        if (!reauthToken) return;

        await addPasskey(manualName, cachedPasskeys, { reauthToken });
        if (input) input.value = '';
        await refreshInlinePasskeys();
        showToast(translate('auth.passkeyAddedSuccess'), 'success');
    } catch (err) {
        if (err.message !== 'passkeyCancelled') {
            showToast(resolveErrorMessage(err), 'error');
        }
    } finally {
        isPasskeySubmitting = false;
    }
}

/**
 * Handles deleting a registered passkey credential from the inline list.
 *
 * @param {string} credentialId - Target credential identifier to purge.
 */
async function handleDeletePasskey(credentialId) {
    if (!credentialId || isPasskeySubmitting) return;

    const user = getAuthenticatedUser();
    if (user?.hasPassword === false && cachedPasskeys.length <= 1) {
        showToast(translate('apiErrors.lastCredentialRequired'), 'error');
        return;
    }

    const confirmed = await showConfirm(
        translate('auth.confirmDeletePasskey'),
        'actions.confirm',
        'actions.delete',
        'actions.cancel'
    );
    if (!confirmed) return;

    isPasskeySubmitting = true;

    try {
        const reauthToken = await requestReauth({
            scope: 'deletePasskey',
            hasPasskeys: cachedPasskeys.length > 0,
            hasPassword: user?.hasPassword !== false
        });
        if (!reauthToken) return;

        await deletePasskey(credentialId, { reauthToken });
        await refreshInlinePasskeys();
        showToast(translate('auth.passkeyRemovedSuccess'), 'success');
    } catch (err) {
        if (err?.message === 'passkeyNotFound' || err?.message?.includes('passkeyNotFound')) {
            await refreshInlinePasskeys();
        } else {
            showToast(resolveErrorMessage(err), 'error');
        }
    } finally {
        isPasskeySubmitting = false;
    }
}

/**
 * Wires up interactive controls for the guest mobile device pairing drawer.
 *
 * @param {import('../../core/routeLifecycleScope.js').RouteLifecycleScope | null} [scope=null]
 */
function initGuestDeviceSync(scope = null) {
    const toggleBtn = document.getElementById('account-guest-btn-toggle-pairing');
    const tabQr = document.getElementById('account-guest-tab-qr');
    const tabInput = document.getElementById('account-guest-tab-sync-code');
    const gotoInputBtn = document.getElementById('account-guest-goto-sync-code-btn');
    const cancelInputBtn = document.getElementById('account-guest-cancel-sync-code-btn');
    const copyBtn = document.getElementById('account-guest-copy-btn');
    const userIdDisplay = document.getElementById('account-guest-user-id');
    const syncInput = /** @type {HTMLInputElement | null} */ (document.getElementById('account-guest-sync-input'));
    const statusMsg = document.getElementById('account-guest-sync-status');
    const confirmBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('account-guest-btn-confirm-sync'));

    if (syncInput) {
        enhanceClipboardInput(syncInput);
    }

    const listen = (target, type, handler) => {
        if (!target) return;
        if (scope && typeof scope.listen === 'function') {
            scope.listen(target, type, handler);
        } else {
            target.addEventListener(type, handler);
        }
    };

    listen(toggleBtn, 'click', () => {
        toggleGuestPairingDrawer();
    });

    listen(tabQr, 'click', () => {
        setGuestPairingActiveTab('qr');
    });

    listen(tabInput, 'click', () => {
        setGuestPairingActiveTab('input');
        if (syncInput) void triggerAutoPaste(syncInput);
    });

    [tabQr, tabInput].forEach((tab, index, list) => {
        listen(tab, 'keydown', (e) => {
            let nextIndex = -1;
            if (e.key === 'ArrowRight') nextIndex = (index + 1) % list.length;
            else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + list.length) % list.length;
            else if (e.key === 'Home') nextIndex = 0;
            else if (e.key === 'End') nextIndex = list.length - 1;
            if (nextIndex === -1) return;
            e.preventDefault();
            if (nextIndex === 0) {
                setGuestPairingActiveTab('qr');
            } else {
                setGuestPairingActiveTab('input');
                if (syncInput) void triggerAutoPaste(syncInput);
            }
            list[nextIndex]?.focus();
        });
    });

    listen(gotoInputBtn, 'click', () => {
        setGuestPairingActiveTab('input');
        if (syncInput) void triggerAutoPaste(syncInput);
    });

    listen(cancelInputBtn, 'click', () => {
        setGuestPairingActiveTab('qr');
    });

    const handleCopy = async () => {
        const userId = getActiveUserId(true);
        if (!userId) return;
        try {
            await navigator.clipboard.writeText(userId);
            showToast(translate('alerts.copySuccess') || 'User ID copied!', 'info');
        } catch {
            showToast(translate('alerts.copiedFailed') || 'Failed to copy User ID.', 'error');
        }
    };

    listen(copyBtn, 'click', handleCopy);
    listen(userIdDisplay, 'click', handleCopy);

    const clearSyncStatus = () => {
        if (statusMsg) {
            statusMsg.textContent = '';
            statusMsg.className = 'account-input-status-pill';
        }
        syncInput?.classList.remove('input-error', 'shake');
        syncInput?.removeAttribute('aria-invalid');
        if (confirmBtn) confirmBtn.disabled = true;
    };

    const showSyncError = (message, shake = false) => {
        if (statusMsg) {
            statusMsg.textContent = message;
            statusMsg.className = 'account-input-status-pill show error';
        }
        if (syncInput) {
            syncInput.classList.add('input-error');
            syncInput.setAttribute('aria-invalid', 'true');
            if (shake) {
                syncInput.classList.remove('shake');
                void syncInput.offsetWidth;
                syncInput.classList.add('shake');
            }
        }
        if (confirmBtn) confirmBtn.disabled = true;
    };

    const validateSyncInput = (showIncompleteError = false) => {
        if (!syncInput) return;
        let val = syncInput.value.trim();

        let extractedFromUrl = false;
        if (val.includes('userId=')) {
            try {
                const url = new URL(val);
                const extractedId = url.searchParams.get('userId');
                if (extractedId) {
                    val = extractedId;
                    syncInput.value = val;
                    extractedFromUrl = true;
                }
            } catch {
                const match = val.match(/userId=([a-f0-9-]+)/i);
                if (match && match[1]) {
                    val = match[1];
                    syncInput.value = val;
                    extractedFromUrl = true;
                }
            }
        }

        const currentUserId = getActiveUserId();

        if (!val) {
            clearSyncStatus();
        } else if (isValidUUID(val)) {
            if (val === currentUserId) {
                showSyncError(translate('alerts.sameUserId'), showIncompleteError);
            } else {
                if (statusMsg) {
                    statusMsg.textContent = extractedFromUrl ? translate('alerts.uuidDetected') : translate('alerts.validUserId');
                    statusMsg.className = 'account-input-status-pill show success';
                }
                syncInput.classList.remove('input-error', 'shake');
                syncInput.removeAttribute('aria-invalid');
                if (confirmBtn) confirmBtn.disabled = false;
            }
        } else {
            const isPartialUuid = val.length < 36 && /^[a-f0-9-]+$/i.test(val);
            const isPartialUrl = /^https?:\/\//i.test(val);
            if (!showIncompleteError && (isPartialUuid || isPartialUrl)) {
                clearSyncStatus();
                return;
            }
            showSyncError(translate('alerts.invalidUserId'), showIncompleteError);
        }
    };

    listen(syncInput, 'input', () => validateSyncInput(false));
    listen(syncInput, 'blur', () => validateSyncInput(true));

    listen(confirmBtn, 'click', async () => {
        if (!syncInput) return;
        const val = syncInput.value.trim();
        if (!isValidUUID(val)) return;

        const originalText = confirmBtn.textContent;
        try {
            confirmBtn.disabled = true;
            confirmBtn.textContent = translate('status.processing');
            await importUserData(val);
        } catch (err) {
            logger.error('[GuestSync] Import failed:', err);
            showToast(translate('apiErrors.default'), 'error');
        } finally {
            confirmBtn.disabled = false;
            confirmBtn.textContent = originalText;
        }
    });

    const handlePlayerDropdownSync = () => {
        if (!getAuthenticatedUser()) {
            const hasRealPlayer = hasRealPlayerProfile();
            renderAccountGuestPairingCard(hasRealPlayer);
        }
    };

    if (scope && typeof scope.listen === 'function') {
        scope.listen(document, 'app:playerDropdownSync', handlePlayerDropdownSync);
    } else if (!isAccountInputsInitialized) {
        isAccountInputsInitialized = true;
        document.addEventListener('app:playerDropdownSync', handlePlayerDropdownSync);
    }
}

/**
 * Initializes all event listeners for the Account & Security page.
 *
 * @param {import('../../core/routeLifecycleScope.js').RouteLifecycleScope | null} [scope=null]
 */
export function initAccountPageInputs(scope = null) {
    const guestSignInBtn = document.getElementById('account-guest-signin-btn');
    guestSignInBtn?.addEventListener('click', () => openAuthModal('signin'));

    const guestCreateBtn = document.getElementById('account-guest-create-btn');
    guestCreateBtn?.addEventListener('click', () => openAuthModal('register'));

    const supporterBadgeBtn = document.getElementById('account-profile-supporter-btn');
    supporterBadgeBtn?.addEventListener('click', () => {
        const isOpen = toggleSupporterPanel();
        if (isOpen) {
            hideCardHelpPopover();
            toggleAvatarTray(false);
        }
    });

    const toggleSupporterCodeBtn = document.getElementById('account-btn-toggle-supporter-code');
    toggleSupporterCodeBtn?.addEventListener('click', () => {
        const isOpen = toggleSupporterCodeDrawer();
        if (isOpen) {
            document.getElementById('account-supporter-code-input')?.focus();
        }
    });

    const signOutBtn = document.getElementById('account-btn-signout');
    signOutBtn?.addEventListener('click', handleSignOut);

    // In-Page Passkeys Form & List
    const addPasskeyBtn = document.getElementById('account-btn-add-passkey');
    addPasskeyBtn?.addEventListener('click', handleAddPasskeySubmit);

    const addPasskeyInput = document.getElementById('account-add-passkey-name');
    addPasskeyInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            if (e.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            handleAddPasskeySubmit();
        }
    });

    const passkeysListEl = document.getElementById('account-passkeys-items-list');
    passkeysListEl?.addEventListener('click', (e) => {
        const delBtn = /** @type {HTMLElement} */ (e.target).closest('.account-passkey-item__delete-btn');
        if (delBtn) {
            const credentialId = delBtn.getAttribute('data-credential-id') || '';
            handleDeletePasskey(credentialId);
        }
    });

    const exportBackupBtn = document.getElementById('account-btn-export-backup');
    exportBackupBtn?.addEventListener('click', handleExportBackup);

    const guestExportBackupBtn = document.getElementById('account-guest-export-backup');
    guestExportBackupBtn?.addEventListener('click', handleExportBackup);

    const restoreFileInput = /** @type {HTMLInputElement | null} */ (document.getElementById('account-restore-file-input'));
    const restoreBackupBtn = document.getElementById('account-btn-restore-backup');
    restoreBackupBtn?.addEventListener('click', () => {
        restoreFileInput?.click();
    });

    restoreFileInput?.addEventListener('change', (e) => {
        const file = /** @type {HTMLInputElement} */ (e.target).files?.[0];
        if (file) {
            handleRestoreBackupFile(file).finally(() => {
                if (restoreFileInput) restoreFileInput.value = '';
            });
        }
    });

    const guestRestoreFileInput = /** @type {HTMLInputElement | null} */ (document.getElementById('account-guest-restore-file-input'));
    const guestRestoreBackupBtn = document.getElementById('account-guest-restore-backup');
    guestRestoreBackupBtn?.addEventListener('click', () => {
        guestRestoreFileInput?.click();
    });

    guestRestoreFileInput?.addEventListener('change', (e) => {
        const file = /** @type {HTMLInputElement} */ (e.target).files?.[0];
        if (file) {
            handleRestoreBackupFile(file).finally(() => {
                if (guestRestoreFileInput) guestRestoreFileInput.value = '';
            });
        }
    });

    initAccountAvatarModule(scope);
    initAccountErasure();
    initGuestDeviceSync(scope);
    initAccountPasswordModule();
    initAccountSessionsModule(scope);
    initAccountSupporterModule();
}
