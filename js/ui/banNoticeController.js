import { translate } from '../i18n/translator.js';
import { buildLocalizedRouteHref, isLegalRoute } from '../core/languageRouter.js';
import {
    clearStoredBanStatus,
    getActiveUserId,
    readStoredBanStatus,
    saveStoredBanStatus
} from '../core/storageKeys.js';
import { getApiBaseUrl } from '../services/apiService.js';

const OVERLAY_ID = 'suspended-access-screen';

let hasBoundListener = false;
let hasShownOverlay = false;
let hasStartedRevalidation = false;

/**
 * Populates the support CTA and address hint from `#contact-mail-btn` in the HTML shell
 * so the address stays obfuscated by Cloudflare Email Obfuscation with zero literal email in JS.
 * Observes `href` until Cloudflare's email decoder rewrites `/cdn-cgi/l/email-protection` to `mailto:`.
 *
 * @param {HTMLAnchorElement} supportLink
 * @param {HTMLSpanElement} emailHint
 */
function syncSupportContactFromShell(supportLink, emailHint) {
    const sourceLink = document.getElementById('contact-mail-btn');

    const applyFromSource = () => {
        const href = (sourceLink?.getAttribute('href') || '').trim();
        if (/^mailto:/i.test(href)) {
            const email = href.slice(7).split('?')[0].trim();
            supportLink.setAttribute('href', href);
            supportLink.hidden = false;
            emailHint.textContent = email;
            emailHint.hidden = !email;
            return true;
        }
        if (href) {
            supportLink.setAttribute('href', href);
            supportLink.hidden = false;
        } else {
            supportLink.hidden = true;
        }
        emailHint.hidden = true;
        return false;
    };

    if (!applyFromSource() && sourceLink && typeof MutationObserver === 'function') {
        const observer = new MutationObserver(() => {
            if (applyFromSource()) {
                observer.disconnect();
            }
        });
        observer.observe(sourceLink, { attributes: true, attributeFilter: ['href'] });
    }
}

/**
 * Marks background content inert/hidden while the full-screen suspension overlay is active.
 *
 * @param {HTMLElement} overlay
 */
function isolateBackgroundFromOverlay(overlay) {
    if (!document.body) return;
    for (const child of Array.from(document.body.children)) {
        if (child === overlay) continue;
        child.setAttribute('aria-hidden', 'true');
        if ('inert' in child) {
            /** @type {HTMLElement} */ (child).inert = true;
        }
    }
}

/**
 * Creates or updates the reason callout box inside the active suspension overlay card.
 *
 * @param {string} banReason
 */
function updateReasonCallout(banReason) {
    const card = document.querySelector(`#${OVERLAY_ID} .suspended-access__card`);
    if (!card) return;
    const cleanReason = typeof banReason === 'string' ? banReason.trim() : '';
    let reasonBox = card.querySelector('.suspended-access__reason');

    if (!cleanReason) {
        reasonBox?.remove();
        return;
    }

    if (!reasonBox) {
        reasonBox = document.createElement('div');
        reasonBox.className = 'suspended-access__reason';

        const reasonLabel = document.createElement('span');
        reasonLabel.className = 'suspended-access__reason-label';
        reasonLabel.textContent = translate('auth.accessSuspendedReasonLabel');

        const reasonText = document.createElement('p');
        reasonText.className = 'suspended-access__reason-text';
        reasonText.textContent = cleanReason;

        reasonBox.append(reasonLabel, reasonText);
        const actions = card.querySelector('.suspended-access__links');
        card.insertBefore(reasonBox, actions);
        return;
    }

    const reasonText = reasonBox.querySelector('.suspended-access__reason-text');
    if (reasonText) {
        reasonText.textContent = cleanReason;
    }
}

/**
 * Creates and mounts the unified full-screen blocking overlay for both account and UUID bans.
 * Separate from the boot watchdog so critical load-path markup stays untouched.
 *
 * @param {string} banReason
 */
function showSuspendedOverlay(banReason = '') {
    if (typeof document === 'undefined' || !document.body) return;
    if (typeof window !== 'undefined' && isLegalRoute(window.location?.pathname)) return;
    if (hasShownOverlay || document.getElementById(OVERLAY_ID)) {
        updateReasonCallout(banReason);
        return;
    }

    hasShownOverlay = true;
    const overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.className = 'suspended-access';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'suspended-access-title');
    overlay.setAttribute('aria-describedby', 'suspended-access-message');

    const card = document.createElement('div');
    card.className = 'suspended-access__card';

    const title = document.createElement('h1');
    title.id = 'suspended-access-title';
    title.className = 'suspended-access__title';
    title.textContent = translate('auth.accessSuspendedTitle');

    const message = document.createElement('p');
    message.id = 'suspended-access-message';
    message.className = 'suspended-access__message';
    message.textContent = translate('apiErrors.accountBanned');

    const actions = document.createElement('div');
    actions.className = 'suspended-access__links';

    const supportLink = document.createElement('a');
    supportLink.className = 'suspended-access__link suspended-access__link--primary';
    supportLink.textContent = translate('auth.accessSuspendedContact');
    // Bypass document-level external link interceptor so mailto opens directly
    // while #notice-modal and the background remain inert.
    supportLink.addEventListener('click', (e) => e.stopPropagation());

    const emailHint = document.createElement('span');
    emailHint.className = 'suspended-access__email';
    emailHint.hidden = true;
    syncSupportContactFromShell(supportLink, emailHint);

    const legalRow = document.createElement('div');
    legalRow.className = 'suspended-access__legal';

    const termsLink = document.createElement('a');
    termsLink.className = 'suspended-access__link';
    termsLink.href = buildLocalizedRouteHref('/terms/', { preserveTag: false });
    termsLink.textContent = translate('nav.tos');

    const separator = document.createElement('span');
    separator.className = 'suspended-access__sep';
    separator.setAttribute('aria-hidden', 'true');
    separator.textContent = '\u00B7';

    const privacyLink = document.createElement('a');
    privacyLink.className = 'suspended-access__link';
    privacyLink.href = buildLocalizedRouteHref('/privacy/', { preserveTag: false });
    privacyLink.textContent = translate('nav.privacy');

    legalRow.append(termsLink, separator, privacyLink);
    actions.append(supportLink, emailHint, legalRow);
    card.append(title, message, actions);
    overlay.appendChild(card);

    document.body.appendChild(overlay);
    updateReasonCallout(banReason);
    isolateBackgroundFromOverlay(overlay);
    if (!supportLink.hidden) {
        supportLink.focus();
    }
}

/**
 * Re-checks the original banned UUID against the server in the background.
 * Fails closed on missing/invalid IDs, non-200 statuses, or network errors.
 * Clears local ban state and reloads only when the server explicitly returns banned: false.
 *
 * @param {{ banned: true, userId: string, banReason: string }} stored
 */
async function revalidateStoredBan(stored) {
    if (hasStartedRevalidation || !stored?.userId || typeof fetch !== 'function') return;
    hasStartedRevalidation = true;

    try {
        const response = await fetch(
            `${getApiBaseUrl()}/api/auth/access-status?userId=${encodeURIComponent(stored.userId)}`,
            { cache: 'no-store' }
        );
        if (!response.ok) return;

        const data = await response.json();
        if (data?.banned === false) {
            clearStoredBanStatus();
            if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
                window.location.reload();
            }
            return;
        }
        if (data?.banned === true) {
            const freshReason = typeof data.banReason === 'string' ? data.banReason.trim() : '';
            saveStoredBanStatus({ userId: stored.userId, banReason: freshReason });
            updateReasonCallout(freshReason);
        }
    } catch {
        // Offline or network error: fail closed and keep cached ban overlay active
    }
}

/**
 * Handles the decoupled `auth:account-banned` custom event across all app entrypoints.
 *
 * @param {Event} event
 */
function handleAccountBannedEvent(event) {
    const detail = /** @type {CustomEvent} */ (event).detail || {};
    const banReason = typeof detail.banReason === 'string' ? detail.banReason.trim() : '';
    const bannedUserId = typeof detail.bannedUserId === 'string' && detail.bannedUserId.trim()
        ? detail.bannedUserId.trim()
        : getActiveUserId();
    saveStoredBanStatus({ userId: bannedUserId, banReason });
    showSuspendedOverlay(banReason);
}

/**
 * Registers the singleton listener for account and UUID suspension notices.
 * Immediately mounts the overlay if a local ban record exists, then re-validates
 * the original banned UUID in the background for automatic unban recovery.
 */
export function initBanNoticeListener() {
    if (typeof document === 'undefined' || hasBoundListener) return;
    hasBoundListener = true;
    document.addEventListener('auth:account-banned', handleAccountBannedEvent);

    if (typeof window !== 'undefined' && isLegalRoute(window.location?.pathname)) return;
    const stored = readStoredBanStatus();
    if (stored) {
        showSuspendedOverlay(stored.banReason);
        void revalidateStoredBan(stored);
    }
}
