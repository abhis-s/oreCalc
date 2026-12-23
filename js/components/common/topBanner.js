import { translate } from '../../i18n/translator.js';
import { buildStatusPageUrl } from './appSettingsManager.js';

const TOP_BANNER_ID = 'app-top-banner';
const TOP_BANNER_EXIT_MS = 300;
const TOP_BANNER_VARIANT_CLASSES = {
    warning: 'top-banner--warning',
    error: 'top-banner--error'
};

/**
 * @typedef {Object} TopBannerActionLink
 * @property {string} labelKey - Translation key for the action link label.
 * @property {string} [url=''] - Direct URL when `isStatusLink` is false.
 * @property {boolean} [isStatusLink=false] - Whether to resolve the theme-aware ClashCalc status URL.
 */

/**
 * @typedef {Object} TopBannerEntry
 * @property {string} id
 * @property {'default' | 'warning' | 'error'} variant
 * @property {string} icon
 * @property {string} messageKey
 * @property {string} message
 * @property {TopBannerActionLink | null} actionLink
 * @property {boolean} dismissible
 * @property {number} priority
 * @property {(() => void) | null} onDismiss
 * @property {number} updatedAt
 */

/** @type {Map<string, TopBannerEntry>} */
const activeBanners = new Map();
const boundHosts = new WeakSet();
const boundDocuments = new WeakSet();
const boundWindows = new WeakSet();

let displayedBannerId = null;
let exitTimerId = null;

function clearExitTimer() {
    if (exitTimerId) {
        clearTimeout(exitTimerId);
        exitTimerId = null;
    }
}

function setBannerHeightCssVar(value) {
    if (typeof document === 'undefined' || !document.documentElement?.style) return;
    document.documentElement.style.setProperty('--top-banner-height', value);
}

function updateBannerHeight(bannerEl) {
    if (!bannerEl || bannerEl.hidden || bannerEl.classList.contains('top-banner--exiting')) {
        setBannerHeightCssVar('0px');
        return;
    }
    const height = bannerEl.offsetHeight || 0;
    setBannerHeightCssVar(`${height}px`);
}

function applyBannerVariant(bannerEl, variant = 'default') {
    Object.values(TOP_BANNER_VARIANT_CLASSES).forEach((cls) => {
        bannerEl.classList.remove(cls);
    });
    const modifierClass = Object.hasOwn(TOP_BANNER_VARIANT_CLASSES, variant)
        ? TOP_BANNER_VARIANT_CLASSES[variant]
        : '';
    if (modifierClass) {
        bannerEl.classList.add(modifierClass);
    }
}

function resolveHighestPriorityBanner() {
    /** @type {TopBannerEntry | null} */
    let winner = null;
    for (const entry of activeBanners.values()) {
        if (!winner ||
            entry.priority > winner.priority ||
            (entry.priority === winner.priority && entry.updatedAt > winner.updatedAt)) {
            winner = entry;
        }
    }
    return winner;
}

function createTopBannerElement() {
    const banner = document.createElement('aside');
    banner.id = TOP_BANNER_ID;
    banner.className = 'top-banner';
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');
    banner.hidden = true;

    const inner = document.createElement('div');
    inner.className = 'top-banner__inner';

    const badge = document.createElement('span');
    badge.className = 'top-banner__badge';

    const icon = document.createElement('clashcalc-assets-svg');
    icon.setAttribute('name', 'info');
    icon.setAttribute('width', '16');
    icon.setAttribute('height', '16');
    icon.setAttribute('class', 'top-banner__icon');
    icon.setAttribute('aria-hidden', 'true');
    badge.appendChild(icon);

    const textEl = document.createElement('p');
    textEl.className = 'top-banner__text';

    const actionLinkEl = document.createElement('a');
    actionLinkEl.className = 'top-banner__action';
    actionLinkEl.target = '_blank';
    actionLinkEl.rel = 'noopener noreferrer';
    actionLinkEl.hidden = true;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'top-banner__close';
    closeBtn.setAttribute('data-i18n-aria-label', 'actions.close');
    closeBtn.setAttribute('aria-label', translate('actions.close'));

    const closeIcon = document.createElement('clashcalc-assets-svg');
    closeIcon.setAttribute('name', 'close');
    closeIcon.setAttribute('width', '12');
    closeIcon.setAttribute('height', '12');
    closeIcon.setAttribute('class', 'top-banner__close-icon');
    closeIcon.setAttribute('aria-hidden', 'true');
    closeBtn.appendChild(closeIcon);

    inner.appendChild(badge);
    inner.appendChild(textEl);
    inner.appendChild(actionLinkEl);
    inner.appendChild(closeBtn);
    banner.appendChild(inner);
    return banner;
}

function ensureTopBannerHost() {
    if (typeof document === 'undefined') return null;

    let bannerEl = /** @type {HTMLElement | null} */ (document.getElementById(TOP_BANNER_ID));
    if (!bannerEl) {
        bannerEl = createTopBannerElement();
    }

    if (!bannerEl.isConnected && document.body) {
        document.body.insertBefore(bannerEl, document.body.firstChild);
    }

    const closeBtn = /** @type {HTMLButtonElement | null} */ (bannerEl.querySelector('.top-banner__close'));
    if (!boundHosts.has(bannerEl)) {
        boundHosts.add(bannerEl);

        closeBtn?.addEventListener('click', () => {
            if (!displayedBannerId) return;
            const entry = activeBanners.get(displayedBannerId);
            activeBanners.delete(displayedBannerId);
            entry?.onDismiss?.();
            syncDisplayedBanner({ animateHide: activeBanners.size === 0 });
        });

        if (typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver(() => updateBannerHeight(bannerEl));
            observer.observe(bannerEl);
        }
    }

    if (!boundDocuments.has(document)) {
        boundDocuments.add(document);
        const handleLanguageChange = () => syncDisplayedBanner();
        document.addEventListener('app:translate', handleLanguageChange);
        document.addEventListener('languageChanged', handleLanguageChange);
    }

    if (typeof window !== 'undefined' && !boundWindows.has(window)) {
        boundWindows.add(window);
        window.addEventListener('resize', () => {
            const hostEl = document.getElementById(TOP_BANNER_ID);
            if (hostEl) updateBannerHeight(hostEl);
        }, { passive: true });
    }

    return bannerEl;
}

function syncDisplayedBanner({ animateHide = false } = {}) {
    if (typeof document === 'undefined') return;
    const bannerEl = ensureTopBannerHost();
    if (!bannerEl) return;

    const winner = resolveHighestPriorityBanner();
    if (!winner) {
        displayedBannerId = null;
        clearExitTimer();

        if (animateHide && !bannerEl.hidden) {
            bannerEl.classList.add('top-banner--exiting');
            updateBannerHeight(bannerEl);
            exitTimerId = setTimeout(() => {
                exitTimerId = null;
                bannerEl.hidden = true;
                bannerEl.classList.remove('top-banner--exiting');
                updateBannerHeight(bannerEl);
            }, TOP_BANNER_EXIT_MS);
            return;
        }

        bannerEl.classList.remove('top-banner--exiting');
        bannerEl.hidden = true;
        updateBannerHeight(bannerEl);
        return;
    }

    displayedBannerId = winner.id;
    clearExitTimer();
    bannerEl.classList.remove('top-banner--exiting');
    applyBannerVariant(bannerEl, winner.variant);

    const iconEl = bannerEl.querySelector('.top-banner__icon');
    if (iconEl) {
        const defaultIcon = winner.variant === 'error' ? 'error' : (winner.variant === 'warning' ? 'warning' : 'info');
        iconEl.setAttribute('name', winner.icon || defaultIcon);
    }

    const textEl = /** @type {HTMLElement | null} */ (bannerEl.querySelector('.top-banner__text'));
    if (textEl) {
        if (winner.messageKey) {
            textEl.setAttribute('data-i18n', winner.messageKey);
            textEl.textContent = translate(winner.messageKey);
        } else {
            textEl.removeAttribute('data-i18n');
            textEl.textContent = winner.message;
        }
    }

    const actionLinkEl = /** @type {HTMLAnchorElement | null} */ (bannerEl.querySelector('.top-banner__action'));
    if (actionLinkEl) {
        if (winner.actionLink?.labelKey) {
            actionLinkEl.setAttribute('data-i18n', winner.actionLink.labelKey);
            actionLinkEl.textContent = translate(winner.actionLink.labelKey);
            if (winner.actionLink.isStatusLink) {
                actionLinkEl.setAttribute('data-status-link', '');
                actionLinkEl.href = buildStatusPageUrl();
            } else {
                actionLinkEl.removeAttribute('data-status-link');
                actionLinkEl.href = winner.actionLink.url || '#';
            }
            actionLinkEl.hidden = false;
        } else {
            actionLinkEl.hidden = true;
            actionLinkEl.removeAttribute('data-status-link');
            actionLinkEl.removeAttribute('data-i18n');
            actionLinkEl.textContent = '';
            actionLinkEl.removeAttribute('href');
        }
    }

    const closeBtn = /** @type {HTMLButtonElement | null} */ (bannerEl.querySelector('.top-banner__close'));
    if (closeBtn) {
        closeBtn.hidden = !winner.dismissible;
        closeBtn.setAttribute('aria-label', translate('actions.close'));
    }

    bannerEl.hidden = false;
    updateBannerHeight(bannerEl);
}

/**
 * Registers or updates a fixed top-of-app banner in the shared host.
 * Multiple active banners are arbitrated by priority (and latest update on ties).
 *
 * @param {Object} options
 * @param {string} options.id - Unique banner identifier.
 * @param {'default' | 'warning' | 'error'} [options.variant='default'] - Visual variant.
 * @param {string} [options.icon=''] - Sprite icon ID override.
 * @param {string} [options.messageKey=''] - Translation key rendered inside the banner.
 * @param {string} [options.message=''] - Direct fallback text when `messageKey` is omitted.
 * @param {TopBannerActionLink | null} [options.actionLink=null] - Optional inline external link rendered before close button.
 * @param {boolean} [options.dismissible=true] - Whether the dismiss button is shown.
 * @param {number} [options.priority=0] - Priority for arbitrating concurrent banners.
 * @param {(() => void) | null} [options.onDismiss=null] - Callback invoked on user dismissal.
 */
export function showTopBanner({
    id,
    variant = 'default',
    icon = '',
    messageKey = '',
    message = '',
    actionLink = null,
    dismissible = true,
    priority = 0,
    onDismiss = null
}) {
    if (!id) return;
    activeBanners.set(id, {
        id,
        variant,
        icon,
        messageKey,
        message,
        actionLink: actionLink?.labelKey ? {
            labelKey: actionLink.labelKey,
            url: actionLink.url || '',
            isStatusLink: Boolean(actionLink.isStatusLink)
        } : null,
        dismissible,
        priority: Number(priority) || 0,
        onDismiss: typeof onDismiss === 'function' ? onDismiss : null,
        updatedAt: Date.now()
    });
    syncDisplayedBanner();
}

/**
 * Removes a banner from the shared top banner host and reveals the next highest-priority banner if any.
 *
 * @param {string} id - Unique banner identifier to remove.
 * @param {{ animate?: boolean }} [options={}]
 */
export function hideTopBanner(id, { animate = false } = {}) {
    if (!id || !activeBanners.has(id)) return;
    activeBanners.delete(id);
    syncDisplayedBanner({ animateHide: animate && activeBanners.size === 0 });
}
