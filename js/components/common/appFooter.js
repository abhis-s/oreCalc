/**
 * @fileoverview Centralized application footer controller.
 * Manages runtime version display, perpetual dynamic copyright years,
 * in-app legal modal interception, localized href updates, and reversible active link state.
 */

import { openLicensesModal, openPrivacyModal, openTermsOfUseModal } from '../appSettings/settingsLegalModals.js';
import { openRunningCostsModal } from '../appSettings/settingsRunningCostsModal.js';
import { openSupportModal } from '../appSettings/settingsSupportModals.js';
import { syncStatusPageLinks } from './appSettingsManager.js';
import { translate } from '../../i18n/translator.js';
import { escapeHTML } from '../../utils/stringUtils.js';
import { getRunningAppVersion } from '../../utils/versionUtils.js';
import {
    getLanguageFromPath,
    normalizeRoutePath,
    buildLocalizedRouteHref
} from '../../core/languageRouter.js';
import { getPlayerTagFromUrl } from '../../core/playerUrlRouter.js';
import { getSavedProfiles } from '../../core/playerStorage.js';
import { closeDrawerInternal } from './navigationDrawer.js';
import { syncReleaseUnreadIndicators } from '../changelog/changelogModal.js';

const DEFAULT_FOOTER_SELECTOR = '.app-footer__list, .app-footer__links, .navigation-drawer__footer-links, .footer__links';

/**
 * Checks whether an href points to an external origin, anchor fragment, or non-HTTP scheme.
 *
 * @param {string} href
 * @returns {boolean}
 */
function isExternalOrHashHref(href) {
    return !href || /^(?:https?:\/\/|mailto:|tel:|javascript:|#)/i.test(href.trim());
}

/**
 * Resolves active player tag for link propagation across tools.
 *
 * @returns {string}
 */
function resolveActivePlayerTag() {
    const urlTag = getPlayerTagFromUrl();
    if (urlTag) return urlTag;
    const saved = getSavedProfiles();
    const activeTag = saved[0]?.cleanTag;
    return (activeTag && activeTag !== 'DEFAULT0') ? activeTag : '';
}

/**
 * Handles legal and support link clicks by opening corresponding in-app dialog modals.
 * Suppresses native navigation when clicking an already-active footer route link.
 * Falls back gracefully to standard navigation when modifier keys are used or modals are absent.
 * @param {MouseEvent} event
 * @returns {void}
 */
function handleLegalLinkClick(event) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
        return;
    }

    const target = /** @type {HTMLElement | null} */ (event.target);
    if (!target) return;

    const changelogTrigger = /** @type {HTMLElement | null} */ (target.closest('[data-modal-target="changelog-modal"], [data-action="open-changelog-modal"]'));
    if (changelogTrigger && document.getElementById('changelog-modal')) {
        event.preventDefault();
        closeDrawerInternal(document.querySelector('.navigation-drawer'));
        import('../../services/changelogService.js').then(async ({ getChangelogHtml }) => {
            const { showChangelogModal } = await import('../changelog/changelogModal.js');
            const html = await getChangelogHtml();
            showChangelogModal(html);
        }).catch(err => {
            console.error('Failed to open in-app changelog modal from footer:', err);
        });
        return;
    }

    const costsTrigger = /** @type {HTMLElement | null} */ (target.closest('[data-modal-target="running-costs-modal"], [data-action="open-costs-modal"]'));
    if (costsTrigger && document.getElementById('running-costs-modal')) {
        event.preventDefault();
        closeDrawerInternal(document.querySelector('.navigation-drawer'));
        openRunningCostsModal();
        return;
    }

    const supportTrigger = /** @type {HTMLElement | null} */ (target.closest('[data-modal-target="support-modal"], [data-action="open-support-modal"]'));
    if (supportTrigger && document.getElementById('support-modal')) {
        event.preventDefault();
        closeDrawerInternal(document.querySelector('.navigation-drawer'));
        const mode = supportTrigger.dataset.supportMode;
        openSupportModal(mode === 'bug' || mode === 'contact' ? mode : 'feedback');
        return;
    }

    const privacyLink = /** @type {HTMLAnchorElement | null} */ (target.closest('a[href*="privacy"]'));
    if (privacyLink && document.getElementById('privacy-modal')) {
        event.preventDefault();
        closeDrawerInternal(document.querySelector('.navigation-drawer'));
        openPrivacyModal();
        return;
    }

    const termsLink = /** @type {HTMLAnchorElement | null} */ (target.closest('a[href*="terms"]'));
    if (termsLink && document.getElementById('terms-modal')) {
        event.preventDefault();
        closeDrawerInternal(document.querySelector('.navigation-drawer'));
        openTermsOfUseModal();
        return;
    }

    const licensesLink = /** @type {HTMLAnchorElement | null} */ (target.closest('a[href*="licenses"]'));
    if (licensesLink && document.getElementById('licenses-modal')) {
        event.preventDefault();
        closeDrawerInternal(document.querySelector('.navigation-drawer'));
        openLicensesModal();
        return;
    }

    const activeFooterLink = /** @type {HTMLAnchorElement | null} */ (target.closest('a[aria-current="page"]'));
    if (activeFooterLink) {
        event.preventDefault();
    }
}

/**
 * Stateful singleton controller managing footer hydration, reversible active states,
 * localized link generation, and responsive wrap-separator observers.
 */
class AppFooterController {
    /** @type {WeakMap<Element, string>} */
    #canonicalBasePaths = new WeakMap();

    /** @type {WeakSet<Element>} */
    #boundLinkLists = new WeakSet();

    /** @type {WeakMap<Element, () => void>} */
    #separatorCleanups = new WeakMap();

    /** @type {WeakMap<Element, string>} */
    #renderedCopyrightSigs = new WeakMap();

    /** @type {WeakSet<Document>} */
    #boundDocuments = new WeakSet();

    /**
     * Reconciles active indicators and localized href attributes across footer and header brand links.
     *
     * @param {string} [containerSelector=DEFAULT_FOOTER_SELECTOR]
     */
    syncLinks(containerSelector = DEFAULT_FOOTER_SELECTOR) {
        if (typeof document === 'undefined') return;

        const currentNormalizedPath = normalizeRoutePath(typeof window !== 'undefined' ? window.location?.pathname || '/' : '/');
        const currentLang = getLanguageFromPath() || 'en';
        const playerTag = resolveActivePlayerTag();

        if (typeof document.querySelectorAll === 'function') {
            const brandLinks = document.querySelectorAll('.brand-title-link, .landing-brand');
            const localizedHubHref = buildLocalizedRouteHref('/', { lang: currentLang });
            brandLinks.forEach(brandLink => {
                brandLink.setAttribute?.('href', localizedHubHref);
            });
        }

        const containers = document.querySelectorAll?.(containerSelector) || [];
        containers.forEach(container => {
            let links = Array.from(container.querySelectorAll?.('a') || []);
            if (links.length === 0 && typeof container.querySelectorAll === 'function') {
                links = Array.from(container.querySelectorAll('a[href]') || []);
            }

            links.forEach(link => {
                let canonicalPath = this.#canonicalBasePaths.get(link)
                    || link.getAttribute?.('data-footer-href')
                    || null;

                if (!canonicalPath) {
                    const initialHref = link.getAttribute?.('href') || '';
                    if (isExternalOrHashHref(initialHref)) return;
                    canonicalPath = normalizeRoutePath(initialHref);
                    this.#canonicalBasePaths.set(link, canonicalPath);
                    link.setAttribute?.('data-footer-href', canonicalPath);
                }

                if (isExternalOrHashHref(canonicalPath)) return;

                const localizedHref = buildLocalizedRouteHref(canonicalPath, {
                    lang: currentLang,
                    playerTag
                });
                link.setAttribute?.('href', localizedHref);

                if (currentNormalizedPath === canonicalPath) {
                    link.classList?.add?.('is-active');
                    link.setAttribute?.('aria-current', 'page');
                } else {
                    link.classList?.remove?.('is-active');
                    link.removeAttribute?.('aria-current');
                }
            });
        });

        syncReleaseUnreadIndicators();
    }

    /**
     * Binds document-level reactive synchronization listeners once per Document instance.
     */
    #bindDocumentSyncListeners() {
        if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
        if (this.#boundDocuments.has(document)) return;
        this.#boundDocuments.add(document);

        const refreshLinks = () => {
            this.syncLinks();
            syncStatusPageLinks();
        };
        const refreshLocaleLayout = () => {
            refreshLinks();
            const wrapSeparatedLists = Array.from(document.querySelectorAll('.app-footer__col--legal .app-footer__list, .footer__links'))
                .map(el => /** @type {HTMLElement} */ (el));
            if (wrapSeparatedLists.length > 0) {
                scheduleWrappedSeparatorsBatch(wrapSeparatedLists);
            }
        };
        const refreshStatusLinks = (event) => {
            const detailTheme = /** @type {CustomEvent} */ (event).detail?.theme;
            syncStatusPageLinks(
                typeof document !== 'undefined' ? document : null,
                detailTheme === 'light' || detailTheme === 'dark' ? detailTheme : undefined
            );
        };
        document.addEventListener('languageChanged', refreshLocaleLayout);
        document.addEventListener('app:translate', refreshLinks);
        document.addEventListener('app:theme-change', refreshStatusLinks);
        document.addEventListener('app:playerDropdownSync', refreshLinks);
    }

    /**
     * Hydrates copyright/version metadata, delegated click handlers, wrap observers, and active links.
     *
     * @param {{ version?: string }} [options={}]
     */
    init(options = {}) {
        const rawVersion = getRunningAppVersion(options.version || '3.3.0');
        const formattedVersion = 'v' + String(rawVersion).replace(/^v/, '');

        const versionDisplays = document.querySelectorAll('#app-version-display, .navigation-drawer__app-version, #support-sw-version-text');
        versionDisplays.forEach(el => {
            if (el.textContent !== formattedVersion) {
                el.textContent = formattedVersion;
            }
        });

        const currentYear = new Date().getFullYear();
        const yearRange = currentYear > 2025 ? `2025-${currentYear}` : '2025';
        const rightsText = translate('app.allRightsReserved');
        const rightsDisplay = rightsText === 'app.allRightsReserved' ? 'All rights reserved.' : rightsText;
        const rightsHtml = `<span data-i18n="app.allRightsReserved">${escapeHTML(rightsDisplay)}</span>`;
        const copyrightSig = `${yearRange}|${rightsDisplay}`;
        const copyrightElements = document.querySelectorAll('.app-copyright p, .navigation-drawer__copyright, .footer__copyright');
        copyrightElements.forEach(el => {
            if (this.#renderedCopyrightSigs.get(el) === copyrightSig) return;
            this.#renderedCopyrightSigs.set(el, copyrightSig);
            if (el.closest?.('.app-footer__copyright')) {
                el.innerHTML = `&copy; ${yearRange} ClashCalc (formerly OreCalc).<br class="app-footer__copyright-break"> ${rightsHtml}`;
            } else if (el.closest?.('.navigation-drawer__copyright') || el.classList?.contains('navigation-drawer__copyright')) {
                el.innerHTML = `&copy; ${yearRange} ClashCalc (formerly OreCalc).<br class="navigation-drawer__copyright-break"> ${rightsHtml}`;
            } else {
                el.innerHTML = `&copy; ${yearRange} ClashCalc (formerly OreCalc). ${rightsHtml}`;
            }
        });

        const footerDelegateSelector = '.app-footer, .app-footer__links, .app-footer__meta-row, .navigation-drawer__footer-links';
        const footerLinkLists = document.querySelectorAll(footerDelegateSelector);
        footerLinkLists.forEach(list => {
            const htmlList = /** @type {HTMLElement} */ (list);
            if (htmlList.parentElement?.closest?.(footerDelegateSelector)) return;
            if (this.#boundLinkLists.has(htmlList) || htmlList.dataset?.footerInitialized) return;
            this.#boundLinkLists.add(htmlList);
            if (htmlList.dataset) {
                htmlList.dataset.footerInitialized = 'true';
            }
            htmlList.addEventListener?.('click', handleLegalLinkClick);
        });

        const wrapSeparatedLists = Array.from(document.querySelectorAll('.app-footer__col--legal .app-footer__list, .footer__links'));
        const observedLists = [];
        wrapSeparatedLists.forEach(list => {
            const htmlList = /** @type {HTMLElement} */ (list);
            if (this.#separatorCleanups.has(htmlList) || htmlList.dataset?.separatorsObserved) return;
            observedLists.push(htmlList);
            if (htmlList.dataset) {
                htmlList.dataset.separatorsObserved = 'true';
            }
            this.#separatorCleanups.set(htmlList, observeWrappedSeparators(htmlList, false));
        });
        if (observedLists.length > 0) {
            scheduleWrappedSeparatorsBatch(observedLists);

            if (typeof document !== 'undefined' && document.fonts && typeof document.fonts.ready?.then === 'function') {
                document.fonts.ready.then(() => {
                    scheduleWrappedSeparatorsBatch(observedLists);
                }).catch(() => {});
            }
        }

        this.#bindDocumentSyncListeners();
        this.syncLinks();
        syncStatusPageLinks();
    }
}

const footerController = new AppFooterController();

/**
 * Reconciles active indicators and localized href attributes across footer and header brand links.
 * @param {string} [containerSelector=DEFAULT_FOOTER_SELECTOR]
 */
export function syncActiveFooterLinks(containerSelector = DEFAULT_FOOTER_SELECTOR) {
    footerController.syncLinks(containerSelector);
}

/**
 * Initializes and hydrates all application footer nodes across the DOM.
 * @param {{ version?: string }} [options={}]
 */
export function initAppFooter(options = {}) {
    footerController.init(options);
}

/**
 * Computes and applies row-start separator classes across one or more flex-wrap containers
 * using strictly separated read and write phases to prevent interleaved layout thrashing.
 * @param {NodeListOf<Element> | Element[]} containers
 */
function updateWrappedSeparatorsBatch(containers) {
    /** @type {Array<{ item: HTMLElement, isStart: boolean }>} */
    const writes = [];

    containers.forEach(container => {
        const htmlContainer = /** @type {HTMLElement} */ (container);
        if (!htmlContainer || !htmlContainer.children || htmlContainer.isConnected === false) return;

        /** @type {Array<{ item: HTMLElement, top: number }>} */
        const visibleEntries = [];
        const childrenCount = htmlContainer.children.length;
        for (let i = 0; i < childrenCount; i++) {
            const item = /** @type {HTMLElement} */ (htmlContainer.children[i]);
            if (item.offsetParent === null && item.offsetWidth === 0 && item.offsetHeight === 0) {
                continue;
            }
            visibleEntries.push({ item, top: item.offsetTop });
        }

        let lastTop = -1;
        for (let i = 0; i < visibleEntries.length; i++) {
            const { item, top } = visibleEntries[i];
            const isStart = lastTop === -1 || Math.abs(top - lastTop) > 2;
            if (isStart) {
                lastTop = top;
            }
            writes.push({ item, isStart });
        }
    });

    for (let i = 0; i < writes.length; i++) {
        writes[i].item.classList.toggle('is-row-start', writes[i].isStart);
    }
}

/** @type {Set<HTMLElement>} */
const pendingSeparatorContainers = new Set();
/** @type {number | null} */
let pendingSeparatorRaf = null;

/**
 * Coalesces wrapped separator recalculations across multiple lists into one batched Read/Write frame.
 * @param {HTMLElement[]} containers
 */
function scheduleWrappedSeparatorsBatch(containers) {
    containers.forEach(c => {
        if (c) pendingSeparatorContainers.add(c);
    });
    if (pendingSeparatorRaf !== null) return;
    if (typeof requestAnimationFrame === 'function') {
        pendingSeparatorRaf = requestAnimationFrame(() => {
            pendingSeparatorRaf = null;
            const batch = Array.from(pendingSeparatorContainers);
            pendingSeparatorContainers.clear();
            updateWrappedSeparatorsBatch(batch);
        });
    } else {
        const batch = Array.from(pendingSeparatorContainers);
        pendingSeparatorContainers.clear();
        updateWrappedSeparatorsBatch(batch);
    }
}

/**
 * Observes container width changes via ResizeObserver and updates wrapped separators.
 * @param {HTMLElement} [container]
 * @param {boolean} [scheduleInitial=true]
 * @returns {() => void} Cleanup disconnect callback
 */
function observeWrappedSeparators(container, scheduleInitial = true) {
    if (!container) return () => {};

    if (typeof window === 'undefined' || typeof ResizeObserver === 'undefined') {
        if (scheduleInitial) updateWrappedSeparatorsBatch([container]);
        return () => {};
    }

    let hasInitialObservation = false;
    let lastWidth = -1;
    const observer = new ResizeObserver((entries) => {
        const entry = entries?.[0];
        const newWidth = Math.round(entry?.contentRect?.width ?? 0);
        if (!hasInitialObservation) {
            hasInitialObservation = true;
            lastWidth = newWidth;
            return;
        }
        if (Math.abs(newWidth - lastWidth) < 1) {
            return;
        }
        lastWidth = newWidth;
        scheduleWrappedSeparatorsBatch([container]);
    });

    observer.observe(container);
    if (scheduleInitial) {
        scheduleWrappedSeparatorsBatch([container]);
    }
    return () => {
        pendingSeparatorContainers.delete(container);
        observer.disconnect();
    };
}
