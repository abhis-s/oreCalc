/**
 * Account & Security Page Orchestrator.
 * Tier 4: Main Application Entrypoint for /account/
 */

import { renderNavigationDrawerContent } from './components/common/navigationDrawerDisplay.js';
import { navigateTo } from './core/appShellNavigator.js';
import { buildLocalizedRouteHref, getLanguageFromPath } from './core/languageRouter.js';
import { initializeState, state } from './core/state.js';
import { handleStateUpdate } from './core/stateManager.js';
import { getSavedProfiles, setActivePlayerTag } from './core/playerStorage.js';
import { saveState } from './core/localStorageManager.js';
import { cleanupOrphanedPlayerPartitions } from './core/stateCleanup.js';
import {
    bootstrapShellLanguageAndStorage,
    finalizeRouteMount,
    initSharedShellChrome,
    mountWhenReady
} from './core/shellBootstrapper.js';
import { translate } from './i18n/translator.js';
import { RouteLifecycleScope } from './core/routeLifecycleScope.js';
import {
    consumePendingPairReauthToken,
    fetchAccountDetails,
    getAuthenticatedUser,
    isAuthenticated,
    initCrossTabAuthSync,
    logout
} from './services/authClientService.js';
import { createPairingToken, revokeCurrentSession } from './services/authSessionClientService.js';
import { getAvatarSrc } from './utils/avatarUtils.js';
import { initializeAppData } from './services/cloudSaveService.js';
import { renderAccountPageShell } from './components/account/accountPageDisplay.js';
import { initAccountPageInputs, refreshInlinePasskeys } from './components/account/accountPageInputs.js';
import { renderPasswordSection } from './components/account/accountPagePasswordDisplay.js';
import { loadAndRenderSessions } from './components/account/accountPageSessions.js';
import { openAuthModal } from './components/auth/authModalInputs.js';
import { requestReauth } from './components/auth/reauthModalInputs.js';
import { showAddPlayerModal } from './components/player/playerModalInputs.js';
import './utils/imageManager.js';
import './utils/svgManager.js';
import './console.js';

/** @type {RouteLifecycleScope | null} */
let accountLifecycleScope = null;
let isMounted = false;
/** @type {Promise<void> | null} */
let activeMountPromise = null;

/**
 * Initializes and populates the navigation drawer for the account page.
 */
function renderDrawer() {
    if (!isMounted) return;
    const savedProfiles = getSavedProfiles();
    const activeProfile = savedProfiles[0];
    renderNavigationDrawerContent({
        drawerEl: document.getElementById('navigation-drawer'),
        activeTool: 'account',
        playerTag: activeProfile?.cleanTag || '',
        profileData: activeProfile ? {
            name: activeProfile.name,
            tag: activeProfile.tag,
            townHallLevel: activeProfile.townHallLevel,
            trophies: activeProfile.trophies,
            cachedData: activeProfile.cachedData
        } : null,
        onAccountSwitch: (targetTag) => {
            setActivePlayerTag(targetTag);
            void navigateTo(buildLocalizedRouteHref('/', { lang: getLanguageFromPath() || 'en' }), { replaceHistory: true });
        },
        onGuestLoad: () => showAddPlayerModal()
    });
}

/**
 * Main application initialization sequence.
 *
 * @param {RouteLifecycleScope} scope
 */
async function initAccountApp(scope) {
    window.isAppStartingUp = true;
    await bootstrapShellLanguageAndStorage({ hydrateState: true });
    if (!isMounted) return;

    initSharedShellChrome({
        headerOptions: {
            headerElement: '.app-header',
            hasTabs: false,
            hasPlayerDropdown: false,
            hasPill: true,
            bindDrawer: true
        },
        accountOptions: {
            hasAccountSync: false,
            hasClickableAvatar: false
        },
        includePlayerModal: true
    });

    initAccountPageInputs(scope);
    initCrossTabAuthSync();
    renderDrawer();

    const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const isNativeAuth = searchParams?.get('nativeAuth') === '1';
    const nativeAuthMode = searchParams?.get('nativeMode') === 'register' ? 'register' : 'signin';
    let isHandingOffNativeAuth = false;

    const syncNativeSsoConsentView = (isAuthedUser, currentUser = null) => {
        const ssoView = document.getElementById('account-native-sso-view');
        const guestView = document.getElementById('account-guest-view');
        const authView = document.getElementById('account-auth-view');
        if (!ssoView || !guestView || !authView) return;

        if (!isNativeAuth || !isAuthedUser || !currentUser?.username) {
            isHandingOffNativeAuth = false;
            ssoView.setAttribute('hidden', '');
            setNativeSsoError('');
            return;
        }

        guestView.setAttribute('hidden', '');
        authView.setAttribute('hidden', '');
        ssoView.removeAttribute('hidden');

        const avatarImg = document.getElementById('account-sso-avatar-img');
        if (avatarImg) {
            avatarImg.setAttribute('src', getAvatarSrc(currentUser.avatar || 'archer', { animated: false, size: '200' }));
        }

        const descEl = document.getElementById('account-sso-desc');
        if (descEl) {
            descEl.textContent = translate('auth.nativeSso.desc', { username: currentUser.username });
        }

        const authorizeBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('account-sso-authorize-btn'));
        if (authorizeBtn && !isHandingOffNativeAuth) {
            authorizeBtn.disabled = false;
            authorizeBtn.textContent = translate('auth.nativeSso.authorize');
        }
    };

    const setNativeSsoError = (message = '') => {
        const errorEl = document.getElementById('account-sso-error');
        const textEl = document.getElementById('account-sso-error-text');
        if (!errorEl) return;
        if (message) {
            if (textEl) textEl.textContent = message;
            errorEl.classList.add('show');
        } else {
            if (textEl) textEl.textContent = '';
            errorEl.classList.remove('show');
        }
    };

    const handoffToNativeApp = async () => {
        if (!isNativeAuth || isHandingOffNativeAuth || !isAuthenticated()) return false;
        isHandingOffNativeAuth = true;
        setNativeSsoError('');
        const authorizeBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('account-sso-authorize-btn'));
        if (authorizeBtn) {
            authorizeBtn.disabled = true;
            authorizeBtn.textContent = translate('auth.nativeSso.authorizing');
        }
        try {
            let reauthToken = consumePendingPairReauthToken();
            if (!reauthToken) {
                reauthToken = await requestReauth({
                    scope: 'pairDevice',
                    descriptionKey: 'auth.reauth.pairDeviceDesc'
                });
                if (!reauthToken || !isMounted) {
                    isHandingOffNativeAuth = false;
                    if (authorizeBtn) {
                        authorizeBtn.disabled = false;
                        authorizeBtn.textContent = translate('auth.nativeSso.authorize');
                    }
                    return false;
                }
            }
            const { pairingToken } = await createPairingToken({ reauthToken });
            if (pairingToken && isMounted) {
                window.location.replace(`clashcalc://auth?pair=${encodeURIComponent(pairingToken)}`);
                return true;
            }
        } catch (_) {}
        isHandingOffNativeAuth = false;
        if (authorizeBtn) {
            authorizeBtn.disabled = false;
            authorizeBtn.textContent = translate('auth.nativeSso.authorize');
        }
        setNativeSsoError(translate('auth.nativeSso.handoffFailed'));
        return false;
    };

    const ssoAuthorizeBtn = document.getElementById('account-sso-authorize-btn');
    if (ssoAuthorizeBtn) {
        scope.listen(ssoAuthorizeBtn, 'click', () => {
            void handoffToNativeApp();
        });
    }

    const ssoSwitchBtn = document.getElementById('account-sso-switch-btn');
    if (ssoSwitchBtn) {
        scope.listen(ssoSwitchBtn, 'click', async () => {
            /** @type {HTMLButtonElement} */ (ssoSwitchBtn).disabled = true;
            isHandingOffNativeAuth = false;
            setNativeSsoError('');
            try {
                await revokeCurrentSession();
            } catch (_) {}
            logout({ keepResetLock: false });
            openAuthModal('signin', { issuePairReauth: isNativeAuth });
            /** @type {HTMLButtonElement} */ (ssoSwitchBtn).disabled = false;
        });
    }

    const ssoCancelBtn = document.getElementById('account-sso-cancel-btn');
    if (ssoCancelBtn) {
        scope.listen(ssoCancelBtn, 'click', () => {
            setNativeSsoError('');
            window.location.replace('clashcalc://auth?cancel=1');
        });
    }

    const isAuth = isAuthenticated();
    const user = getAuthenticatedUser();
    renderAccountPageShell(isAuth, user);
    syncNativeSsoConsentView(isAuth, user);

    if (isNativeAuth && !isAuth) {
        openAuthModal(nativeAuthMode, { issuePairReauth: true });
    }

    if (typeof window !== 'undefined' && window.location.hash) {
        const targetEl = document.getElementById(window.location.hash.substring(1));
        if (targetEl && typeof targetEl.scrollIntoView === 'function') {
            targetEl.scrollIntoView({ behavior: 'smooth' });
        }
    }

    const syncAccountCloudData = () => {
        initializeAppData().then((cloudData) => {
            if (!isMounted) return;
            if (cloudData) {
                const activeLanguage = getLanguageFromPath() || state.uiSettings?.language || 'en';
                initializeState(cloudData);
                if (activeLanguage) {
                    state.uiSettings.language = activeLanguage;
                }
                saveState(state, true);
                cleanupOrphanedPlayerPartitions(state);
            }
            const currentUser = getAuthenticatedUser();
            renderAccountPageShell(true, currentUser);
            syncNativeSsoConsentView(true, currentUser);
            renderDrawer();
        }).catch(() => {});
    };

    if (isAuth) {
        fetchAccountDetails().then((details) => {
            if (!isMounted) return;
            if (details) {
                const updatedUser = getAuthenticatedUser();
                renderAccountPageShell(true, updatedUser);
                renderPasswordSection(
                    details.hasPassword !== false,
                    typeof details.passkeysCount === 'number' ? details.passkeysCount : undefined
                );
                syncNativeSsoConsentView(true, updatedUser);
            }
        }).catch(() => {});
        void refreshInlinePasskeys();
        loadAndRenderSessions();
        syncAccountCloudData();
    }

    scope.listen(document, 'auth:state-change', (e) => {
        if (!isMounted) return;
        const authed = isAuthenticated();
        const action = /** @type {CustomEvent} */ (e)?.detail?.action;
        if (authed && isNativeAuth && (action === 'login' || action === 'register')) {
            syncNativeSsoConsentView(true, getAuthenticatedUser());
            void handoffToNativeApp();
            return;
        }
        const isLightweightProfileUpdate = action === 'profile-update' ||
            action === 'supporter-update' ||
            action === 'supporter-redeemed';
        renderAccountPageShell(authed, getAuthenticatedUser());
        syncNativeSsoConsentView(authed, getAuthenticatedUser());
        if (authed && !isLightweightProfileUpdate) {
            void refreshInlinePasskeys();
            loadAndRenderSessions();
            if (action === 'pairing-claim' || action === 'login') {
                syncAccountCloudData();
            }
        }
        renderDrawer();
    });

    scope.listen(document, 'languageChanged', () => {
        if (!isMounted) return;
        const authed = isAuthenticated();
        const currentUser = getAuthenticatedUser();
        renderAccountPageShell(authed, currentUser);
        syncNativeSsoConsentView(authed, currentUser);
        if (authed) {
            void refreshInlinePasskeys();
            loadAndRenderSessions();
        }
        renderDrawer();
    });

    scope.listen(document, 'app:playerDropdownSync', () => {
        if (!isMounted) return;
        const currentProfiles = getSavedProfiles();
        if (Array.isArray(currentProfiles) && currentProfiles.length > 0) {
            handleStateUpdate(() => {
                state.savedPlayerTags = currentProfiles.map(p => p.cleanTag);
            }, true);
        }
        const authed = isAuthenticated();
        const currentUser = getAuthenticatedUser();
        renderAccountPageShell(authed, currentUser);
        syncNativeSsoConsentView(authed, currentUser);
        renderDrawer();
    });
}

/**
 * Mounts the Account & Security application.
 * @param {Object} [options={}]
 * @param {boolean} [options.force=false]
 * @returns {Promise<void>}
 */
export async function mount(options = {}) {
    if (activeMountPromise) return activeMountPromise;
    if (isMounted && !options.force) return;

    activeMountPromise = (async () => {
        isMounted = true;
        accountLifecycleScope?.dispose();
        const scope = new RouteLifecycleScope();
        accountLifecycleScope = scope;
        await initAccountApp(scope);
        if (!isMounted) return;
        finalizeRouteMount('account', { mount, destroy });
    })();

    try {
        await activeMountPromise;
    } finally {
        activeMountPromise = null;
    }
}

/**
 * Destroys and cleans up active Account page controllers.
 */
export function destroy() {
    activeMountPromise = null;
    if (!isMounted) return;
    isMounted = false;
    accountLifecycleScope?.dispose();
    accountLifecycleScope = null;
}

mountWhenReady(mount);
