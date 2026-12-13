/**
 * Pure DOM rendering for Header Account Button and Modular Account Popover.
 * Tier 4: UI Renderer.
 */

import { getLanguageFromPath } from '../../core/languageRouter.js';
import { state } from '../../core/state.js';
import { translate } from '../../i18n/translator.js';
import { escapeHTML } from '../../utils/stringUtils.js';
import { getAvatarSrc, isBonusAvatar, stopAvatarAnimation, syncSupporterIconState } from '../../utils/avatarUtils.js';
import { isRunningStandalone, isPwaInstallSupported } from '../../services/pwaService.js';

/**
 * Returns localized route prefix based on active URL path or uiSettings.
 * @returns {string}
 */
function getActiveRoutePrefix() {
    const lang = getLanguageFromPath() || state.uiSettings?.language || 'en';
    return (lang === 'en' || lang === 'auto') ? '' : `/${lang}`;
}

/**
 * Updates an anchor tag href to preserve the current language prefix.
 * @param {HTMLElement|null} el
 * @param {string} subPath - Subpath starting with '/' (e.g. '/account/').
 */
function updateLocalizedHref(el, subPath) {
    if (!el || typeof el.setAttribute !== 'function') return;
    const prefix = getActiveRoutePrefix();
    el.setAttribute('href', `${prefix}${subPath}`);
}

/**
 * @typedef {Object} AccountPopoverCustomPanel
 * @property {string} id - Unique panel identifier.
 * @property {string} [title] - Fallback title string.
 * @property {string} [i18nKey] - Translation key for summary title.
 * @property {string} [icon] - SVG asset name.
 * @property {string} [contentHtml] - HTML string to render in panel body.
 * @property {(bodyEl: HTMLElement) => void} [onRender] - Custom lifecycle hook.
 */

/**
 * @typedef {Object} AccountPopoverOptions
 * @property {boolean} [hasAccountSync=true] - Whether "Account & Cloud Sync" menu option is present.
 * @property {boolean} [hasClickableAvatar=true] - Whether avatar links to /account/ or is non-clickable.
 * @property {boolean} [hasSettingsPanel=true] - Whether the built-in settings panel is present.
 * @property {string[]} [expandedPanels=[]] - Panel IDs explicitly requested to start expanded.
 * @property {string[]} [settingsItems=[]] - Optional setting item keys to include (e.g. ['cardLayout']). Mandatory items (language, theme, accent-color) are always included when hasSettingsPanel is true.
 * @property {AccountPopoverCustomPanel[]} [customPanels=[]] - Extra panels provided by the page.
 */

/** @type {AccountPopoverOptions} */
let currentPopoverOptions = {
    hasAccountSync: true,
    hasClickableAvatar: true,
    hasSettingsPanel: true,
    expandedPanels: [],
    settingsItems: [],
    customPanels: []
};

/** @type {Set<HTMLElement>} */
const renderedCustomPanels = new Set();

/**
 * Toggles a popover panel's expanded state.
 * @param {string} panelId
 * @param {boolean} [forceState]
 */
export function togglePopoverPanel(panelId, forceState) {
    const escapedPanelId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(panelId)
        : String(panelId).replace(/["\\]/g, '\\$&');
    const panel = document.querySelector(`[data-popover-panel="${escapedPanelId}"]`);
    if (!panel) return;

    const summaryBtn = panel.querySelector('.account-popover-panel-summary');
    const isExpanded = forceState !== undefined ? forceState : !panel.classList.contains('is-expanded');

    panel.classList.toggle('is-expanded', isExpanded);
    if (summaryBtn) {
        summaryBtn.setAttribute('aria-expanded', String(isExpanded));
    }
}

/**
 * Configures the modular account popover based on page-provided options.
 * @param {AccountPopoverOptions} [options={}]
 */
export function configureAccountPopover(options = {}) {
    currentPopoverOptions = {
        hasAccountSync: options.hasAccountSync !== false,
        hasClickableAvatar: options.hasClickableAvatar !== false,
        hasSettingsPanel: options.hasSettingsPanel !== false,
        expandedPanels: Array.isArray(options.expandedPanels) ? [...options.expandedPanels] : [],
        settingsItems: Array.isArray(options.settingsItems) ? [...options.settingsItems] : [],
        customPanels: Array.isArray(options.customPanels) ? [...options.customPanels] : []
    };

    applyPopoverConfiguration({ applyInitialExpansion: true });
}

/**
 * Applies the current popover configuration to the DOM.
 * @param {{ applyInitialExpansion?: boolean }} [options={}]
 */
function applyPopoverConfiguration({ applyInitialExpansion = true } = {}) {
    const popover = document.getElementById('app-account-popover');
    if (!popover) return;

    const manageBtn = document.getElementById('account-popover-manage-link');
    const guestManageBtn = document.getElementById('account-popover-guest-manage-link');
    [manageBtn, guestManageBtn].forEach(btn => {
        if (!btn) return;
        if (currentPopoverOptions.hasAccountSync) {
            btn.classList.remove('is-hidden');
            btn.removeAttribute('hidden');
        } else {
            btn.classList.add('is-hidden');
            btn.setAttribute('hidden', '');
        }
    });

    const isStandalone = isRunningStandalone();
    const canInstall = !isStandalone && isPwaInstallSupported();
    const isAppManagementPage = typeof window !== 'undefined' && Boolean(window.location?.pathname?.includes('/app-management'));

    const installBtn = document.getElementById('account-popover-install-btn');
    if (installBtn) {
        if (canInstall) {
            installBtn.classList.remove('is-hidden');
            installBtn.removeAttribute('hidden');
        } else {
            installBtn.classList.add('is-hidden');
            installBtn.setAttribute('hidden', '');
        }
    }

    const appManageLink = document.getElementById('account-popover-app-manage-link');
    if (appManageLink) {
        if (isStandalone && !isAppManagementPage) {
            updateLocalizedHref(appManageLink, '/app-management/');
            appManageLink.classList.remove('is-hidden');
            appManageLink.removeAttribute('hidden');
        } else {
            appManageLink.classList.add('is-hidden');
            appManageLink.setAttribute('hidden', '');
        }
    }

    const guestInstallBtn = document.getElementById('account-popover-guest-install-btn');
    if (guestInstallBtn) {
        if (canInstall) {
            guestInstallBtn.classList.remove('is-hidden');
            guestInstallBtn.removeAttribute('hidden');
        } else {
            guestInstallBtn.classList.add('is-hidden');
            guestInstallBtn.setAttribute('hidden', '');
        }
    }

    const guestAppManageLink = document.getElementById('account-popover-guest-app-manage-link');
    if (guestAppManageLink) {
        if (isStandalone && !isAppManagementPage) {
            updateLocalizedHref(guestAppManageLink, '/app-management/');
            guestAppManageLink.classList.remove('is-hidden');
            guestAppManageLink.removeAttribute('hidden');
        } else {
            guestAppManageLink.classList.add('is-hidden');
            guestAppManageLink.setAttribute('hidden', '');
        }
    }

    const avatarBtn = document.getElementById('account-popover-avatar-link');
    if (avatarBtn) {
        if (currentPopoverOptions.hasClickableAvatar) {
            updateLocalizedHref(avatarBtn, '/account/');
            avatarBtn.removeAttribute('role');
            avatarBtn.removeAttribute('tabindex');
            avatarBtn.removeAttribute('aria-disabled');
            avatarBtn.classList.remove('is-static');
        } else {
            avatarBtn.removeAttribute('href');
            avatarBtn.setAttribute('role', 'img');
            avatarBtn.setAttribute('tabindex', '-1');
            avatarBtn.setAttribute('aria-disabled', 'true');
            avatarBtn.classList.add('is-static');
        }
    }

    const settingsPanel = document.querySelector('[data-popover-panel="settings"]');
    if (settingsPanel) {
        if (currentPopoverOptions.hasSettingsPanel) {
            settingsPanel.classList.remove('is-hidden');
            settingsPanel.removeAttribute('hidden');
            if (!Object.hasOwn(settingsPanel, 'open')) {
                Object.defineProperty(settingsPanel, 'open', {
                    get() { return settingsPanel.classList.contains('is-expanded'); },
                    set(val) { togglePopoverPanel('settings', Boolean(val)); },
                    configurable: true
                });
            }

            const MANDATORY_SETTINGS_ITEMS = new Set(['language', 'theme', 'accent-color']);
            const requestedItems = new Set(
                (currentPopoverOptions.settingsItems || []).map(item =>
                    item.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()
                )
            );

            const settingItemEls = popover.querySelectorAll('[data-setting-item]');
            settingItemEls.forEach(el => {
                const key = el.getAttribute('data-setting-item');
                if (!key) return;
                const isMandatory = MANDATORY_SETTINGS_ITEMS.has(key);
                const isRequested = isMandatory || requestedItems.has(key);

                if (isRequested) {
                    el.classList.remove('is-hidden');
                    el.removeAttribute('hidden');
                } else {
                    el.classList.add('is-hidden');
                    el.setAttribute('hidden', '');
                }
            });
        } else {
            settingsPanel.classList.add('is-hidden');
            settingsPanel.setAttribute('hidden', '');
        }
    }

    const panelsContainer = document.getElementById('account-popover-panels');
    const desiredCustomIds = new Set((currentPopoverOptions.customPanels || []).map(def => def.id));

    for (const stalePanel of renderedCustomPanels) {
        const staleId = stalePanel.getAttribute?.('data-popover-panel');
        if (!staleId || !desiredCustomIds.has(staleId)) {
            if (typeof stalePanel.remove === 'function') {
                stalePanel.remove();
            } else {
                stalePanel.parentNode?.removeChild?.(stalePanel);
            }
            renderedCustomPanels.delete(stalePanel);
        }
    }

    if (panelsContainer && typeof panelsContainer.querySelectorAll === 'function') {
        panelsContainer.querySelectorAll('[data-custom-panel="true"]').forEach(existingCustom => {
            const panelId = existingCustom.getAttribute('data-popover-panel');
            if (!panelId || !desiredCustomIds.has(panelId)) {
                if (typeof existingCustom.remove === 'function') {
                    existingCustom.remove();
                } else {
                    existingCustom.parentNode?.removeChild?.(existingCustom);
                }
            }
        });
    }

    const newlyCreatedCustomPanelIds = new Set();

    if (panelsContainer && currentPopoverOptions.customPanels.length > 0) {
        for (const customDef of currentPopoverOptions.customPanels) {
            const escapedDefId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
                ? CSS.escape(customDef.id)
                : String(customDef.id).replace(/["\\]/g, '\\$&');
            let customPanel = panelsContainer.querySelector(`[data-popover-panel="${escapedDefId}"]`);
            if (!customPanel) {
                customPanel = document.createElement('div');
                customPanel.className = 'account-popover-panel';
                customPanel.setAttribute('data-popover-panel', customDef.id);
                customPanel.setAttribute('data-custom-panel', 'true');
                customPanel.id = `account-popover-panel-${customDef.id}`;

                const safeId = escapeHTML(customDef.id);
                const icon = escapeHTML(customDef.icon || 'settings-filled');
                const i18nAttr = customDef.i18nKey ? ` data-i18n="${escapeHTML(customDef.i18nKey)}"` : '';
                const titleText = escapeHTML(customDef.title || customDef.id);

                customPanel.innerHTML = `
                    <button type="button" class="account-popover-panel-summary" id="account-popover-panel-${safeId}-summary"
                        aria-expanded="false" aria-controls="account-popover-panel-${safeId}-body">
                        <span class="account-popover-prefs-title">
                            <clashcalc-assets-svg name="${icon}" width="16" height="16" class="pref-label-icon"></clashcalc-assets-svg>
                            <span${i18nAttr}>${titleText}</span>
                        </span>
                        <clashcalc-assets-svg name="chevron-down" width="14" height="14" class="account-popover-prefs-chevron"></clashcalc-assets-svg>
                    </button>
                    <div id="account-popover-panel-${safeId}-body" class="account-popover-panel-body" role="region" aria-labelledby="account-popover-panel-${safeId}-summary">
                        <div class="account-popover-panel-inner">
                            ${customDef.contentHtml || ''}
                        </div>
                    </div>
                `;
                panelsContainer.appendChild(customPanel);
                renderedCustomPanels.add(/** @type {HTMLElement} */ (customPanel));
                newlyCreatedCustomPanelIds.add(customDef.id);

                if (typeof customDef.onRender === 'function') {
                    const bodyInner = customPanel.querySelector('.account-popover-panel-inner');
                    if (bodyInner) customDef.onRender(/** @type {HTMLElement} */ (bodyInner));
                }
            }
        }
    }

    const allPanels = popover.querySelectorAll('[data-popover-panel]');
    let hasVisiblePanels = false;
    allPanels.forEach(p => {
        const pId = p.getAttribute('data-popover-panel');
        const isHidden = p.classList.contains('is-hidden') || p.hasAttribute('hidden');
        if (!isHidden) hasVisiblePanels = true;
        if (pId && (applyInitialExpansion || newlyCreatedCustomPanelIds.has(pId))) {
            const shouldExpand = currentPopoverOptions.expandedPanels.includes(pId);
            togglePopoverPanel(pId, shouldExpand);
        }
    });

    const divider = document.getElementById('account-popover-panel-divider');
    if (divider) {
        if (hasVisiblePanels) {
            divider.classList.remove('is-hidden');
            divider.removeAttribute('hidden');
        } else {
            divider.classList.add('is-hidden');
            divider.setAttribute('hidden', '');
        }
    }
}

/**
 * Updates all account identity UI elements across header and modular popover.
 *
 * @param {{ username: string, avatar?: string, isSupporter?: boolean }|null} authUser
 */
export function updateAccountUI(authUser) {
    const headerBtn = document.getElementById('header-account-btn');
    const headerIconWrapper = document.getElementById('header-account-icon-wrapper');
    const headerAvatarImg = document.getElementById('header-account-avatar-img');

    const popoverAuthSection = document.getElementById('account-popover-auth-section');
    const popoverGuestSection = document.getElementById('account-popover-guest-section');
    const popoverUsername = document.getElementById('account-popover-username');
    const popoverSupporterIcon = document.getElementById('account-popover-supporter-icon');
    const popoverAvatarImg = document.getElementById('account-popover-avatar-img');

    updateLocalizedHref(document.getElementById('account-popover-avatar-link'), '/account/');
    updateLocalizedHref(document.getElementById('account-popover-manage-link'), '/account/');
    updateLocalizedHref(document.getElementById('account-popover-guest-avatar-link'), '/account/');
    updateLocalizedHref(document.getElementById('account-popover-guest-manage-link'), '/account/');

    if (authUser && authUser.username) {
        const avatar = authUser.avatar || 'archer';
        const isBonus = isBonusAvatar(avatar);
        const isSupporter = Boolean(authUser.isSupporter);

        if (popoverUsername) {
            popoverUsername.textContent = authUser.username;
        }
        syncSupporterIconState(
            popoverSupporterIcon,
            isSupporter ? 'supporter' : 'standard',
            translate(isSupporter ? 'auth.supporter.statusActive' : 'auth.supporter.statusInactive')
        );
        if (popoverAvatarImg) {
            const prevPopoverAvatar = popoverAvatarImg.getAttribute('data-active-avatar');
            if (prevPopoverAvatar && prevPopoverAvatar !== avatar) {
                stopAvatarAnimation(popoverAvatarImg, avatar, '100');
            } else if (!/** @type {any} */ (popoverAvatarImg)._avatarAnimTimer && !/** @type {any} */ (popoverAvatarImg)._avatarAnimPending) {
                popoverAvatarImg.setAttribute('src', getAvatarSrc(avatar, { animated: false, size: '100' }));
            }
            popoverAvatarImg.setAttribute('data-active-avatar', avatar);
        }
        const popoverAvatarLink = document.getElementById('account-popover-avatar-link');
        if (isBonus) {
            headerBtn?.classList?.add('is-bonus');
            popoverAvatarLink?.classList?.add('is-bonus');
        } else {
            headerBtn?.classList?.remove('is-bonus');
            popoverAvatarLink?.classList?.remove('is-bonus');
        }

        popoverGuestSection?.classList.add('is-hidden');
        popoverAuthSection?.classList.remove('is-hidden');

        headerBtn?.classList.add('is-authenticated');
        if (headerAvatarImg) {
            const prevHeaderAvatar = headerAvatarImg.getAttribute('data-active-avatar');
            if (prevHeaderAvatar && prevHeaderAvatar !== avatar) {
                stopAvatarAnimation(headerAvatarImg, avatar, '100');
            } else if (!/** @type {any} */ (headerAvatarImg)._avatarAnimTimer && !/** @type {any} */ (headerAvatarImg)._avatarAnimPending) {
                headerAvatarImg.setAttribute('src', getAvatarSrc(avatar, { animated: false, size: '100' }));
            }
            headerAvatarImg.setAttribute('data-active-avatar', avatar);
            headerAvatarImg.classList.remove('is-hidden');
        }
        headerIconWrapper?.classList.add('is-hidden');
    } else {
        if (popoverUsername) {
            popoverUsername.textContent = '';
        }
        if (popoverAvatarImg) {
            stopAvatarAnimation(popoverAvatarImg, 'archer', '100');
            popoverAvatarImg.removeAttribute('data-active-avatar');
        }
        if (headerAvatarImg) {
            stopAvatarAnimation(headerAvatarImg, 'archer', '100');
            headerAvatarImg.removeAttribute('data-active-avatar');
        }
        syncSupporterIconState(popoverSupporterIcon, 'hidden');
        popoverAuthSection?.classList.add('is-hidden');
        popoverGuestSection?.classList.remove('is-hidden');

        headerBtn?.classList.remove('is-authenticated');
        headerBtn?.classList.remove('is-bonus');
        document.getElementById('account-popover-avatar-link')?.classList.remove('is-bonus');
        headerAvatarImg?.classList.add('is-hidden');
        headerIconWrapper?.classList.remove('is-hidden');
    }

    applyPopoverConfiguration({ applyInitialExpansion: false });
}
