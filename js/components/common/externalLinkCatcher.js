import { translate } from '../../i18n/translator.js';
import { showConfirm } from '../../ui/noticeModal.js';
import { escapeHTML } from '../../utils/stringUtils.js';

const FIRST_PARTY_STATUS_ORIGIN = 'https://status.clashcalc.com';

const boundLinkCatcherRoots = new WeakSet();
const handledLinkEvents = new WeakSet();
let isPromptOpen = false;

/**
 * Initializes external link interception for a document or root container.
 * Prompts user confirmation before navigating away from the application.
 *
 * @param {Document|HTMLElement} [root=document] - Root element to attach delegated listener to.
 * @returns {() => void} Cleanup unbind function.
 */
export function initExternalLinkCatcher(root = document) {
    if (!root || typeof root.addEventListener !== 'function') {
        return () => {};
    }
    if (boundLinkCatcherRoots.has(root)) {
        return () => {};
    }
    boundLinkCatcherRoots.add(root);

    const handleClick = async (e) => {
        if (!e || handledLinkEvents.has(e)) return;

        const link = /** @type {HTMLElement | null} */ (e.target)?.closest?.('a');
        if (!link) return;

        const href = link.getAttribute('href');
        if (!href) return;

        const trimmedHref = href.trim();
        // Skip internal in-page anchors and void scripts
        if (trimmedHref.startsWith('#') || /^javascript:/i.test(trimmedHref)) return;

        const isMailto = /^mailto:/i.test(trimmedHref);
        let isHttpExternal = false;
        let resolvedHref = trimmedHref;

        if (!isMailto && (/^https?:\/\//i.test(trimmedHref) || trimmedHref.startsWith('//'))) {
            try {
                const baseOrigin = (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null')
                    ? window.location.origin
                    : 'https://clashcalc.com';
                const parsedUrl = new URL(trimmedHref, baseOrigin);
                const rawHost = (typeof window !== 'undefined' && (window.location?.hostname || window.location?.host)) || '';
                const currentHostname = String(rawHost).split(':')[0].toLowerCase();
                const targetHostname = parsedUrl.hostname.toLowerCase();
                const isFirstPartySubdomain = parsedUrl.origin.toLowerCase() === FIRST_PARTY_STATUS_ORIGIN;
                isHttpExternal = (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') &&
                    !isFirstPartySubdomain &&
                    (!currentHostname || targetHostname !== currentHostname);
                resolvedHref = parsedUrl.href;
            } catch (_) {
                return;
            }
        }

        if (!isMailto && !isHttpExternal) return;

        handledLinkEvents.add(e);
        e.preventDefault();

        if (isPromptOpen) return;
        isPromptOpen = true;

        try {
            if (isMailto) {
                const confirmed = await showConfirm(translate('confirms.mailtoLink'));
                if (confirmed) {
                    window.location.href = trimmedHref;
                }
                return;
            }

            const confirmed = await showConfirm(
                `${translate('confirms.externalLink')}<br><code class="external-link-display">${escapeHTML(resolvedHref)}</code><br><br>${translate('confirms.externalLinkConfirm')}`
            );
            if (confirmed) {
                window.open(resolvedHref, '_blank', 'noopener,noreferrer');
            }
        } finally {
            isPromptOpen = false;
        }
    };

    root.addEventListener('click', handleClick);
    return () => {
        boundLinkCatcherRoots.delete(root);
        root.removeEventListener('click', handleClick);
    };
}
