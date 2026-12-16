import { licensesData } from '../../data/licensesData.js';
import { setTranslatedText, translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';
import { getAppSettings } from '../common/appSettingsManager.js';

import { closeModalAnimated, openModal } from '../../utils/modalHistoryManager.js';

const SUPPORTED_LEGAL_LANGS = Object.freeze(['de']);

/** @type {WeakSet<Document>} */
const boundPolicyThemeDocs = new WeakSet();

/** @type {Map<string, (nextTheme: 'light' | 'dark') => void>} */
const activePolicyContexts = new Map();

/**
 * Resolves the active page theme ('light' | 'dark').
 *
 * @returns {'light' | 'dark'}
 */
function getActivePolicyTheme() {
    const stateTheme = state.uiSettings?.theme;
    if (stateTheme === 'light' || stateTheme === 'dark') {
        return stateTheme;
    }
    return getAppSettings().theme;
}

/**
 * Updates the theme toggle button icon inside a policy modal header.
 *
 * @param {HTMLElement | null} themeBtn
 * @param {'light' | 'dark'} currentTheme
 */
function updatePolicyThemeBtnIcon(themeBtn, currentTheme) {
    if (!themeBtn) return;
    const svgIcon = themeBtn.querySelector?.('clashcalc-assets-svg, orecalc-assets-svg');
    if (!svgIcon) return;

    if (currentTheme === 'light') {
        svgIcon.setAttribute('name', 'dark-mode');
        svgIcon.setAttribute('class', 'icon-dark');
    } else {
        svgIcon.setAttribute('name', 'light-mode');
        svgIcon.setAttribute('class', 'icon-light');
    }
}

/**
 * Synchronizes the embedded policy iframe theme via direct same-origin DOM update, postMessage, or query reload.
 *
 * @param {any} iframe
 * @param {'light' | 'dark'} theme
 * @param {string} [fallbackUrl]
 */
function syncPolicyIframeTheme(iframe, theme, fallbackUrl) {
    if (!iframe) return;
    const rawOrigin = typeof window !== 'undefined' ? window.location?.origin : '';
    const targetOrigin = (rawOrigin && rawOrigin !== 'null') ? rawOrigin : '*';

    try {
        const doc = iframe.contentDocument;
        if (doc?.documentElement && doc.URL !== 'about:blank') {
            doc.documentElement.setAttribute('data-theme', theme);
            doc.documentElement.style?.setProperty?.('color-scheme', theme);
        }
    } catch (_) {}

    if (iframe.contentWindow && typeof iframe.contentWindow.postMessage === 'function') {
        try {
            iframe.contentWindow.postMessage({ type: 'theme-toggle', theme }, targetOrigin);
            return;
        } catch (_) {}
    }

    if (fallbackUrl) {
        iframe.src = `${fallbackUrl}?theme=${theme}`;
    }
}

/**
 * Ensures a single document-level app:theme-change listener synchronizes any open policy modal.
 */
function ensurePolicyThemeSyncListener() {
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    if (boundPolicyThemeDocs.has(document)) return;
    boundPolicyThemeDocs.add(document);

    document.addEventListener('app:theme-change', (e) => {
        const eventTheme = /** @type {CustomEvent} */ (e).detail?.theme;
        const nextTheme = (eventTheme === 'light' || eventTheme === 'dark')
            ? eventTheme
            : getActivePolicyTheme();

        for (const [modalId, applyContextTheme] of activePolicyContexts.entries()) {
            const modal = document.getElementById(modalId);
            const isOpen = Boolean(modal && (modal.classList?.contains('show') || /** @type {HTMLDialogElement} */ (modal).open));
            if (!isOpen) continue;
            applyContextTheme(nextTheme);
        }
    });
}

/**
 * Opens the Open Source Licenses legal dialog and renders license packages.
 */
export function openLicensesModal() {
    const modal = document.getElementById('licenses-modal');
    if (!modal) return;

    ensurePolicyThemeSyncListener();

    if (!modal.hasAttribute('role')) modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const closeBtn = document.getElementById('close-licenses-footer-btn') || document.getElementById('close-licenses-modal-btn');
    const closeHeaderBtn = document.getElementById('close-licenses-header-btn') || (closeBtn !== document.getElementById('close-licenses-modal-btn') ? document.getElementById('close-licenses-modal-btn') : null);
    const externalBtn = /** @type {HTMLAnchorElement|null} */ (document.getElementById('licenses-open-external-btn'));
    const container = document.getElementById('licenses-container');

    const syncLicensesExternalHref = (theme) => {
        if (externalBtn) {
            externalBtn.href = `/licenses/?theme=${theme}`;
        }
    };
    syncLicensesExternalHref(getActivePolicyTheme());
    activePolicyContexts.set('licenses-modal', syncLicensesExternalHref);

    const closeModal = () => {
        closeModalAnimated(modal);
    };

    if (closeHeaderBtn) {
        closeHeaderBtn.onclick = (e) => {
            e.preventDefault();
            closeModal();
        };
    }

    if (closeBtn) {
        closeBtn.onclick = (e) => {
            e.preventDefault();
            closeModal();
        };
    }

    if (container) {
        container.replaceChildren();
        licensesData.forEach(item => {
            const details = document.createElement('details');
            const summary = document.createElement('summary');

            const titleSpan = document.createElement('span');
            titleSpan.className = 'license-title';
            titleSpan.textContent = item.name;
            summary.appendChild(titleSpan);

            const badgeSpan = document.createElement('span');
            badgeSpan.className = 'license-badge';
            badgeSpan.textContent = item.license;
            summary.appendChild(badgeSpan);

            details.appendChild(summary);

            const detailsBody = document.createElement('div');
            detailsBody.className = 'details-body';

            const metaDiv = document.createElement('div');
            metaDiv.className = 'meta-row';

            const authorSpan = document.createElement('span');
            authorSpan.innerHTML = `<strong>${translate('views.settings.about.author')}:</strong> ${item.copyright}`;
            metaDiv.appendChild(authorSpan);

            const link = document.createElement('a');
            link.href = item.url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.className = 'license-link';

            const linkText = document.createElement('span');
            linkText.textContent = translate('views.settings.about.sourceLink');
            link.appendChild(linkText);

            const svgIcon = document.createElement('clashcalc-assets-svg');
            svgIcon.setAttribute('name', 'open-in-new');
            link.appendChild(svgIcon);

            metaDiv.appendChild(link);
            detailsBody.appendChild(metaDiv);

            const pre = document.createElement('pre');
            pre.className = 'license-text';
            pre.textContent = translate('views.settings.about.loadingLicense');
            detailsBody.appendChild(pre);

            let isLoaded = false;
            details.addEventListener('toggle', () => {
                if (details.open) {
                    const allDetails = container.querySelectorAll('details');
                    allDetails.forEach(d => {
                        if (d !== details && d.open) {
                            d.open = false;
                        }
                    });

                    setTimeout(() => {
                        if (details.open) {
                            const containerTop = container.getBoundingClientRect().top;
                            const detailsTop = details.getBoundingClientRect().top;
                            const scrollOffset = detailsTop - containerTop + container.scrollTop - 5;
                            container.scrollTo({
                                top: scrollOffset,
                                behavior: 'smooth'
                            });
                        }
                    }, 80);

                    if (!isLoaded) {
                        fetch(item.file)
                            .then(response => {
                                if (!response.ok) throw new Error('Network response was not ok');
                                return response.text();
                            })
                            .then(text => {
                                pre.textContent = text;
                                isLoaded = true;
                            })
                            .catch(err => {
                                pre.textContent = `${translate('views.settings.about.errorLoadingLicense')}\n\n${item.licenseUrl ? translate('views.settings.about.viewLicenseHere', { url: item.licenseUrl }) : ''}`;
                                console.error('Error fetching license:', err);
                            });
                    }
                }
            });

            details.appendChild(detailsBody);
            container.appendChild(details);
        });
    }

    openModal(modal);
}

/**
 * Opens an embedded legal policy modal dialog (Privacy Policy or Terms of Use).
 *
 * @param {Object} config
 * @param {string} config.modalId
 * @param {string} config.slug
 * @param {string} config.closeFooterId
 * @param {string} config.closeModalBtnId
 * @param {string} config.closeHeaderId
 * @param {string} config.themeBtnId
 * @param {string[]} config.iframeIds
 * @param {string} config.externalBtnId
 * @param {string} config.translateBtnId
 * @param {string[]} config.acceptBtnIds
 * @param {(() => void)|null} [config.onClose=null]
 */
function openPolicyModal({
    modalId,
    slug,
    closeFooterId,
    closeModalBtnId,
    closeHeaderId,
    themeBtnId,
    iframeIds,
    externalBtnId,
    translateBtnId,
    acceptBtnIds,
    onClose = null
}) {
    const modal = document.getElementById(modalId);
    if (!modal) return;

    ensurePolicyThemeSyncListener();

    if (!modal.hasAttribute('role')) modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const closeModalBtn = document.getElementById(closeModalBtnId);
    const closeBtn = document.getElementById(closeFooterId) || closeModalBtn;
    const closeHeaderBtn = document.getElementById(closeHeaderId) || (closeBtn !== closeModalBtn ? closeModalBtn : null);
    const themeBtn = document.getElementById(themeBtnId);
    /** @type {HTMLElement|any} */
    const iframe = iframeIds.map(id => document.getElementById(id)).find(Boolean) || null;
    const externalBtn = /** @type {HTMLAnchorElement|null} */ (document.getElementById(externalBtnId));
    const translateBtn = document.getElementById(translateBtnId);

    const currentLang = state.uiSettings?.language || 'en';
    const hasTranslation = currentLang !== 'en' && SUPPORTED_LEGAL_LANGS.includes(currentLang);
    let showingEnglish = !hasTranslation;
    let modalTheme = getActivePolicyTheme();
    const getTargetUrl = () => (showingEnglish ? `/${slug}/` : `/${currentLang}/${slug}/`);

    const syncExternalHref = () => {
        if (externalBtn) {
            externalBtn.href = `${getTargetUrl()}?theme=${modalTheme}`;
        }
    };

    const applyModalTheme = (nextTheme) => {
        modalTheme = nextTheme;
        updatePolicyThemeBtnIcon(themeBtn, modalTheme);
        syncExternalHref();
        syncPolicyIframeTheme(iframe, modalTheme, getTargetUrl());
    };

    activePolicyContexts.set(modalId, applyModalTheme);

    if (translateBtn) {
        translateBtn.hidden = !hasTranslation;
        if (hasTranslation) {
            translateBtn.onclick = (e) => {
                e.preventDefault();
                showingEnglish = !showingEnglish;
                const targetUrl = getTargetUrl();
                if (iframe) {
                    iframe.src = `${targetUrl}?theme=${modalTheme}`;
                }
                syncExternalHref();
            };
        }
    }

    const closeModal = () => {
        closeModalAnimated(modal);
        onClose?.();
    };

    if (closeHeaderBtn) {
        closeHeaderBtn.onclick = (e) => {
            e.preventDefault();
            closeModal();
        };
    }

    if (closeBtn) {
        closeBtn.className = 'btn btn--secondary';
        setTranslatedText(closeBtn, 'actions.close');
        closeBtn.onclick = (e) => {
            e.preventDefault();
            closeModal();
        };
    }

    const acceptBtn = acceptBtnIds.map(id => document.getElementById(id)).find(Boolean) || null;
    if (acceptBtn) {
        acceptBtn.hidden = true;
    }

    updatePolicyThemeBtnIcon(themeBtn, modalTheme);
    syncExternalHref();

    if (iframe) {
        const initialUrl = getTargetUrl();
        iframe.onload = () => {
            updatePolicyThemeBtnIcon(themeBtn, modalTheme);
            syncExternalHref();
            syncPolicyIframeTheme(iframe, modalTheme);
        };
        iframe.src = `${initialUrl}?theme=${modalTheme}`;
    }

    if (themeBtn) {
        themeBtn.onclick = (e) => {
            e.preventDefault();
            const nextTheme = modalTheme === 'light' ? 'dark' : 'light';
            applyModalTheme(nextTheme);
        };
    }

    openModal(modal);
}

/**
 * Opens the Privacy Policy modal dialog.
 */
export function openPrivacyModal() {
    openPolicyModal({
        modalId: 'privacy-modal',
        slug: 'privacy',
        closeFooterId: 'close-privacy-footer-btn',
        closeModalBtnId: 'close-privacy-modal-btn',
        closeHeaderId: 'close-privacy-header-btn',
        themeBtnId: 'privacy-theme-toggle-btn',
        iframeIds: ['privacy-policy-iframe'],
        externalBtnId: 'privacy-open-external-btn',
        translateBtnId: 'privacy-translate-btn',
        acceptBtnIds: ['accept-privacy-modal-btn', 'privacy-accept-btn']
    });
}

/**
 * Opens the Terms of Use modal dialog.
 */
export function openTermsOfUseModal() {
    openPolicyModal({
        modalId: 'terms-modal',
        slug: 'terms',
        closeFooterId: 'close-terms-footer-btn',
        closeModalBtnId: 'close-terms-modal-btn',
        closeHeaderId: 'close-terms-header-btn',
        themeBtnId: 'terms-theme-toggle-btn',
        iframeIds: ['terms-policy-iframe', 'terms-iframe'],
        externalBtnId: 'terms-open-external-btn',
        translateBtnId: 'terms-translate-btn',
        acceptBtnIds: ['accept-terms-modal-btn', 'terms-accept-btn'],
        onClose: () => {
            document.dispatchEvent(new CustomEvent('terms:close'));
        }
    });
}
