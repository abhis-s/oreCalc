/**
 * Interaction bindings for Header Account Button, Modular Account Popover, and Account Modals.
 * Tier 4: Interaction Engine.
 */

import { translate } from '../../i18n/translator.js';
import { showConfirm } from '../../ui/noticeModal.js';
import { showToast } from '../../ui/toast.js';
import { getAuthenticatedUser, logout } from '../../services/authClientService.js';
import { revokeCurrentSession, validateAndRenewSession } from '../../services/authSessionClientService.js';
import { setResettingState } from '../../core/localStorageManager.js';
import { openAuthModal } from '../auth/authModalInputs.js';
import { syncPlayerTagToUrl } from '../../core/playerUrlRouter.js';
import { updateAccountUI, configureAccountPopover, togglePopoverPanel } from './settingsAccountDisplay.js';
import { promptPwaInstall } from '../../services/pwaService.js';
import { showUpdateModal } from '../modals/updateModal.js';
import { isEmoteAvatar, playAvatarAnimationOnce } from '../../utils/avatarUtils.js';
import {
    consumeHelpPopoverEscapeDismissal,
    hideCardHelpPopover,
    isCardHelpPopoverOpen,
    showCardHelpPopover
} from '../../utils/cardHelpPopover.js';
import { renderExternalLinkHtml } from '../../utils/svgManager.js';

let activeAccountDismissListener = null;
let activeAccountEscapeListener = null;
let hasAttachedSessionVisibilityListener = false;
let hasAttachedAccountGlobalListeners = false;

/**
 * Validates the active authenticated session and surfaces an expiry toast if invalidated.
 */
async function runSessionValidationCheck() {
    if (!getAuthenticatedUser()) return;
    const result = await validateAndRenewSession();
    if (result.status === 'expired') {
        showToast(translate('auth.sessionExpired') || 'Your session has expired. Please sign in again.', 'warning');
    }
}

/**
 * Toggles or sets the open state of the header account popover.
 * @param {boolean} [forceState]
 */
function toggleAccountPopover(forceState) {
    const popover = /** @type {HTMLElement | null} */ (document.getElementById('app-account-popover'));
    const btn = /** @type {HTMLElement | null} */ (document.getElementById('header-account-btn'));
    if (!popover || !btn) return;

    const isOpen = forceState !== undefined ? forceState : !popover.classList.contains('is-open');

    if (isOpen) {
        popover.removeAttribute('hidden');
        popover.style.display = 'flex';
        void popover.offsetHeight;
        popover.classList.add('is-open');
        btn.classList.add('is-open');
        btn.setAttribute('aria-expanded', 'true');

        if (!activeAccountDismissListener) {
            activeAccountDismissListener = (e) => {
                const target = /** @type {HTMLElement} */ (e.target);
                if (!popover.contains(target) && !btn.contains(target) && !target.closest?.('#card-help-popover')) {
                    toggleAccountPopover(false);
                }
            };
            document.addEventListener('pointerdown', activeAccountDismissListener, { passive: true });
        }

        if (!activeAccountEscapeListener) {
            activeAccountEscapeListener = (e) => {
                if (e.key === 'Escape') {
                    if (consumeHelpPopoverEscapeDismissal() || isCardHelpPopoverOpen()) {
                        return;
                    }
                    toggleAccountPopover(false);
                    btn.focus();
                }
            };
            document.addEventListener('keydown', activeAccountEscapeListener);
        }
    } else {
        if (isCardHelpPopoverOpen()) {
            hideCardHelpPopover();
        }
        popover.classList.remove('is-open');
        btn.classList.remove('is-open');
        btn.setAttribute('aria-expanded', 'false');

        setTimeout(() => {
            if (!popover.classList.contains('is-open')) {
                popover.setAttribute('hidden', '');
                popover.style.display = 'none';
            }
        }, 150);

        if (activeAccountDismissListener) {
            document.removeEventListener('pointerdown', activeAccountDismissListener);
            activeAccountDismissListener = null;
        }
        if (activeAccountEscapeListener) {
            document.removeEventListener('keydown', activeAccountEscapeListener);
            activeAccountEscapeListener = null;
        }
    }
}

/**
 * Initializes account card buttons, header button, backup/restore, and account lifecycle listeners.
 * @param {import('./settingsAccountDisplay.js').AccountPopoverOptions} [options={}]
 */
export function initializeSettingsAccount(options = {}) {
    configureAccountPopover(options);
    updateAccountUI(getAuthenticatedUser());
    toggleAccountPopover(false);

    if (getAuthenticatedUser()) {
        void runSessionValidationCheck();
    }

    if (!hasAttachedSessionVisibilityListener && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        hasAttachedSessionVisibilityListener = true;
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && getAuthenticatedUser()) {
                void runSessionValidationCheck();
            }
        });
    }

    const headerBtn = document.getElementById('header-account-btn');
    if (headerBtn?.getAttribute?.('data-account-initialized') === 'true' || headerBtn?.dataset?.accountInitialized === 'true') {
        return;
    }
    headerBtn?.setAttribute?.('data-account-initialized', 'true');
    if (headerBtn?.dataset) {
        headerBtn.dataset.accountInitialized = 'true';
    }

    if (!hasAttachedAccountGlobalListeners && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        hasAttachedAccountGlobalListeners = true;
        document.addEventListener('auth:state-change', () => {
            updateAccountUI(getAuthenticatedUser());
        });

        document.addEventListener('languageChanged', () => {
            updateAccountUI(getAuthenticatedUser());
        });

        document.addEventListener('pwa:installable', () => {
            updateAccountUI(getAuthenticatedUser());
        });

        document.addEventListener('pwa:installed', () => {
            updateAccountUI(getAuthenticatedUser());
        });
    }

    const handleLogout = async () => {
        toggleAccountPopover(false);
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
    };

    const popoverLogoutBtn = document.getElementById('account-popover-logout-btn');
    popoverLogoutBtn?.addEventListener('click', handleLogout);

    const triggerHeaderAvatarAnimation = () => {
        const user = getAuthenticatedUser();
        const avatar = user?.avatar;
        if (!avatar || !isEmoteAvatar(avatar)) return;
        const headerAvatarImg = document.getElementById('header-account-avatar-img');
        if (headerAvatarImg) {
            playAvatarAnimationOnce(headerAvatarImg, avatar, '100');
        }
    };

    headerBtn?.addEventListener('pointerenter', triggerHeaderAvatarAnimation);
    headerBtn?.addEventListener('focus', triggerHeaderAvatarAnimation);
    headerBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        triggerHeaderAvatarAnimation();
        toggleAccountPopover();
    });

    const triggerPopoverAvatarAnimation = () => {
        const user = getAuthenticatedUser();
        const avatar = user?.avatar;
        if (!avatar || !isEmoteAvatar(avatar)) return;
        const popoverImg = document.getElementById('account-popover-avatar-img');
        if (popoverImg) {
            playAvatarAnimationOnce(popoverImg, avatar, '100');
        }
    };

    const popoverAvatarBtn = document.getElementById('account-popover-avatar-link');
    popoverAvatarBtn?.addEventListener('pointerenter', triggerPopoverAvatarAnimation);
    popoverAvatarBtn?.addEventListener('focus', triggerPopoverAvatarAnimation);
    popoverAvatarBtn?.addEventListener('click', (e) => {
        triggerPopoverAvatarAnimation();
        if (popoverAvatarBtn.classList.contains('is-static') || popoverAvatarBtn.getAttribute('aria-disabled') === 'true') {
            e.preventDefault();
            return;
        }
        toggleAccountPopover(false);
    });

    const popoverManageBtn = document.getElementById('account-popover-manage-link');
    popoverManageBtn?.addEventListener('click', () => {
        toggleAccountPopover(false);
    });

    const handleUpdateClick = (e) => {
        if (/** @type {HTMLButtonElement|null} */ (e.currentTarget)?.disabled) return;
        toggleAccountPopover(false);
        showUpdateModal(typeof window !== 'undefined' ? window.__WB__ : null);
    };

    const popoverUpdateBtn = document.getElementById('account-popover-update-btn');
    popoverUpdateBtn?.addEventListener('click', handleUpdateClick);

    const popoverGuestUpdateBtn = document.getElementById('account-popover-guest-update-btn');
    popoverGuestUpdateBtn?.addEventListener('click', handleUpdateClick);

    const panelsContainer = document.getElementById('account-popover-panels');
    panelsContainer?.addEventListener('click', (e) => {
        const target = /** @type {HTMLElement} */ (e.target);
        const summaryBtn = target.closest('.account-popover-panel-summary');
        if (!summaryBtn) return;
        const panel = summaryBtn.closest('[data-popover-panel]');
        if (!panel) return;
        const panelId = panel.getAttribute('data-popover-panel');
        if (panelId) togglePopoverPanel(panelId);
    });

    const popoverSignInBtn = document.getElementById('account-popover-signin-btn');
    popoverSignInBtn?.addEventListener('click', () => {
        toggleAccountPopover(false);
        openAuthModal('signin');
    });

    const popoverGuestAvatarBtn = document.getElementById('account-popover-guest-avatar-link');
    popoverGuestAvatarBtn?.addEventListener('click', () => {
        toggleAccountPopover(false);
    });

    const popoverGuestManageBtn = document.getElementById('account-popover-guest-manage-link');
    popoverGuestManageBtn?.addEventListener('click', () => {
        toggleAccountPopover(false);
    });

    const popoverAppManageBtn = document.getElementById('account-popover-app-manage-link');
    popoverAppManageBtn?.addEventListener('click', () => {
        toggleAccountPopover(false);
    });

    const popoverGuestAppManageBtn = document.getElementById('account-popover-guest-app-manage-link');
    popoverGuestAppManageBtn?.addEventListener('click', () => {
        toggleAccountPopover(false);
    });

    const crowdinInfoBtn = document.getElementById('app-language-crowdin-info-btn');
    crowdinInfoBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const crowdinLink = renderExternalLinkHtml(
            'https://crowdin.com/project/orecalc',
            translate('views.settings.about.crowdin')
        );
        showCardHelpPopover(
            crowdinInfoBtn,
            translate('views.settings.about.translateHelp', { link: crowdinLink }),
            { isToggle: true }
        );
    });

    const handleInstallClick = async () => {
        toggleAccountPopover(false);
        await promptPwaInstall();
    };

    const popoverInstallBtn = document.getElementById('account-popover-install-btn');
    popoverInstallBtn?.addEventListener('click', handleInstallClick);

    const popoverGuestInstallBtn = document.getElementById('account-popover-guest-install-btn');
    popoverGuestInstallBtn?.addEventListener('click', handleInstallClick);
}
