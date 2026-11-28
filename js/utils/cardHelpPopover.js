/**
 * cardHelpPopover.js
 * Centralized singleton provider for #card-help-popover tooltips across the application.
 */

import { translate } from '../i18n/translator.js';

let helpPopover = null;
let activeTargetElem = null;
let isDismissBound = false;
let lastHoverOpenTimestamp = 0;
let isPinnedByClick = false;
let escapeDismissActive = false;
/** @type {ReturnType<typeof setTimeout> | null} */
let escapeDismissTimer = null;

/**
 * Checks whether the card help popover is currently visible or open in the top layer.
 * @returns {boolean}
 */
export function isCardHelpPopoverOpen() {
    if (helpPopover && helpPopover.isConnected === false) {
        helpPopover = null;
    }
    if (!helpPopover && typeof document !== 'undefined') {
        helpPopover = document.getElementById('card-help-popover');
    }
    if (!helpPopover) return false;
    let isTopLayerOpen = false;
    try {
        isTopLayerOpen = typeof helpPopover.matches === 'function' ? helpPopover.matches(':popover-open') : false;
    } catch (_) {}
    return Boolean(helpPopover.classList?.contains('show') || isTopLayerOpen);
}

/**
 * Consumes a recent Escape dismissal of #card-help-popover so parent <dialog> cancel listeners yield once.
 * @returns {boolean}
 */
export function consumeHelpPopoverEscapeDismissal() {
    if (!escapeDismissActive) return false;
    escapeDismissActive = false;
    if (escapeDismissTimer !== null) {
        clearTimeout(escapeDismissTimer);
        escapeDismissTimer = null;
    }
    return true;
}

function bindOutsideDismissListener() {
    if (isDismissBound || typeof document === 'undefined') return;
    isDismissBound = true;

    const handleOutsideTap = (e) => {
        if (!helpPopover || !helpPopover.classList.contains('show')) return;
        const target = e.target;
        if (helpPopover.contains(target)) return;
        if (activeTargetElem) {
            if (activeTargetElem === target || activeTargetElem.contains(target)) return;
            const closestTarget = target.closest('.hero-journey-node-chip, [data-info], .info-btn, .eq-badge, .hero-journey-upcoming-badge, .priority-item-ores, [data-calc-info], [data-action-info], [data-note-code], .calc-combo-defense-card__info-btn, [data-cluster-target-info], [data-casualty-info-btn], [data-source-info], [data-combo-badge], [data-shared-combo-info]');
            if (closestTarget && (closestTarget === activeTargetElem || activeTargetElem.contains(closestTarget))) return;
        }
        hideCardHelpPopover();
    };

    document.addEventListener('pointerdown', handleOutsideTap, { capture: true, passive: true });
    document.addEventListener('touchstart', handleOutsideTap, { capture: true, passive: true });

    const clearEscapeDismissSoon = () => {
        if (escapeDismissTimer !== null) {
            clearTimeout(escapeDismissTimer);
        }
        escapeDismissTimer = setTimeout(() => {
            escapeDismissTimer = null;
            escapeDismissActive = false;
        }, 0);
    };

    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' && e.key !== 'Esc') return;
        if (!isCardHelpPopoverOpen()) return;
        escapeDismissActive = true;
        if (escapeDismissTimer !== null) {
            clearTimeout(escapeDismissTimer);
        }
        // Clear escape yield guard on next interaction window if no <dialog cancel> or keyup follows
        escapeDismissTimer = setTimeout(() => {
            escapeDismissTimer = null;
            escapeDismissActive = false;
        }, 600);
        hideCardHelpPopover();
        e.preventDefault?.();
        if (typeof e.stopImmediatePropagation === 'function') {
            e.stopImmediatePropagation();
        } else {
            e.stopPropagation?.();
        }
    }, { capture: true });

    document.addEventListener('keyup', (e) => {
        if ((e.key === 'Escape' || e.key === 'Esc') && escapeDismissActive) {
            clearEscapeDismissSoon();
        }
    }, { capture: true });
}

function getOrCreateHelpPopover() {
    if (helpPopover && helpPopover.isConnected === false) {
        helpPopover = null;
    }
    if (!helpPopover) {
        helpPopover = document.getElementById('card-help-popover');
    }
    if (!helpPopover) {
        helpPopover = document.createElement('div');
        helpPopover.id = 'card-help-popover';
        helpPopover.className = 'card-help-popover';
        if (typeof helpPopover.setAttribute === 'function') {
            helpPopover.setAttribute('popover', 'manual');
            helpPopover.setAttribute('role', 'tooltip');
        }
        document.body.appendChild(helpPopover);
    } else if (typeof helpPopover.setAttribute === 'function') {
        if (helpPopover.getAttribute?.('popover') !== 'manual') {
            helpPopover.setAttribute('popover', 'manual');
        }
        if (!helpPopover.hasAttribute || !helpPopover.hasAttribute('role')) {
            helpPopover.setAttribute('role', 'tooltip');
        }
    }
    bindOutsideDismissListener();
    if (helpPopover && !helpPopover.dataset?.hasToggleListener && typeof helpPopover.addEventListener === 'function') {
        if (helpPopover.dataset) {
            helpPopover.dataset.hasToggleListener = 'true';
        }
        helpPopover.addEventListener('toggle', (event) => {
            if (event.newState === 'closed') {
                if (activeTargetElem && typeof activeTargetElem.removeAttribute === 'function') {
                    activeTargetElem.removeAttribute('aria-describedby');
                }
                if (helpPopover.classList && typeof helpPopover.classList.remove === 'function') {
                    helpPopover.classList.remove('show');
                }
                activeTargetElem = null;
                isPinnedByClick = false;
                lastHoverOpenTimestamp = 0;
            }
        });
    }
    if (helpPopover && !helpPopover.dataset?.hasLeaveListener && typeof helpPopover.addEventListener === 'function') {
        if (helpPopover.dataset) {
            helpPopover.dataset.hasLeaveListener = 'true';
        }
        helpPopover.addEventListener('pointerleave', (event) => {
            const related = /** @type {Node | null} */ (event.relatedTarget);
            if (activeTargetElem && related && activeTargetElem.contains(related)) return;
            if (!isPinnedByClick) {
                hideCardHelpPopover();
            }
        });
    }
    return helpPopover;
}

/**
 * Checks whether the current card help popover is pinned via explicit click.
 * @returns {boolean}
 */
export function isCardHelpPopoverPinned() {
    return isPinnedByClick;
}

/**
 * Hides and dismisses the active card help tooltip popover element.
 */
export function hideCardHelpPopover() {
    isPinnedByClick = false;
    lastHoverOpenTimestamp = 0;
    if (activeTargetElem) {
        activeTargetElem.removeAttribute('aria-describedby');
    }
    if (!helpPopover && typeof document !== 'undefined') {
        helpPopover = document.getElementById('card-help-popover');
    }
    if (helpPopover) {
        helpPopover.classList.remove('show');
        if (typeof helpPopover.hidePopover === 'function') {
            try {
                let isOpen = false;
                try {
                    isOpen = typeof helpPopover.matches === 'function' ? helpPopover.matches(':popover-open') : false;
                } catch (_) {}
                if (isOpen) {
                    helpPopover.hidePopover();
                }
            } catch (_) {}
        }
    }
    activeTargetElem = null;
}

/**
 * Strips executable markup, inline event handlers, and unsafe URL schemes from popover HTML
 * while preserving benign layout elements and custom asset tags.
 * @param {string | null | undefined} html
 * @returns {string}
 */
function sanitizePopoverHtml(html) {
    if (!html || typeof html !== 'string') return '';
    let s = html.replace(/<(script|style|iframe|object|embed)\b[^<]*(?:(?!<\/\1>)<[^<]*)*<\/\1>/gi, '');
    s = s.replace(/<(script|style|iframe|object|embed)\b[^>]*>/gi, '');
    s = s.replace(/\s+on[a-z]+\s*=\s*(?:'[^']*'|"[^"]*"|[^\s>]+)/gi, '');
    s = s.replace(/\b(href|src)\s*=\s*(?:'([^']*)'|"([^"]*)"|([^\s>]+))/gi, (match, attr, q1, q2, uq) => {
        const val = (q1 ?? q2 ?? uq ?? '').trim();
        if (/^(javascript|vbscript|data):/i.test(val)) {
            return `${attr}="#"`;
        }
        return match;
    });
    return s;
}

/**
 * Displays contextual help popover tooltip positioned relative to a target button element.
 * @param {HTMLElement} targetElem - Anchor trigger element.
 * @param {string|Record<string, any>} content - Localized help tooltip text content or structured parts.
 * @param {object} [options={}] - Configuration options.
 * @param {boolean} [options.isToggle=false] - True if clicking target again toggles visibility off.
 */
export function showCardHelpPopover(targetElem, content, { isToggle = false } = {}) {
    const popover = getOrCreateHelpPopover();
    const ensurePopoverShown = () => {
        if (typeof popover.showPopover === 'function') {
            try {
                let isOpen = false;
                try {
                    isOpen = typeof popover.matches === 'function' ? popover.matches(':popover-open') : false;
                } catch (_) {}
                if (!isOpen) {
                    popover.showPopover();
                }
            } catch (_) {}
        }
    };

    if (activeTargetElem === targetElem && popover.classList.contains('show')) {
        if (isToggle) {
            const isFreshHover = !isPinnedByClick && (Date.now() - lastHoverOpenTimestamp < 800);
            if (isFreshHover) {
                isPinnedByClick = true;
                ensurePopoverShown();
                return;
            }
            hideCardHelpPopover();
        }
        return;
    }

    if (!isToggle) {
        lastHoverOpenTimestamp = Date.now();
        isPinnedByClick = false;
    } else {
        isPinnedByClick = true;
    }

    if (activeTargetElem && activeTargetElem !== targetElem) {
        activeTargetElem.removeAttribute('aria-describedby');
    }

    activeTargetElem = targetElem;
    if (targetElem && typeof targetElem.setAttribute === 'function') {
        targetElem.setAttribute('aria-describedby', 'card-help-popover');
    }

    let headerHtml = typeof content === 'object' ? (content?.header || null) : null;
    let bodyHtml = typeof content === 'string' ? content : (content?.body || '');
    let footerHtml = typeof content === 'object' ? (content?.footer || null) : null;

    let innerHTML = '';
    if (headerHtml) {
        innerHTML += `<div class="popover-header">${sanitizePopoverHtml(headerHtml)}</div>`;
    }
    innerHTML += `<div class="popover-body">${sanitizePopoverHtml(bodyHtml)}</div>`;
    if (footerHtml) {
        innerHTML += `<div class="popover-footer">${sanitizePopoverHtml(footerHtml)}</div>`;
    }

    popover.innerHTML = innerHTML;
    popover.classList.add('show');

    ensurePopoverShown();

    const positionPopover = () => {
        if (activeTargetElem !== targetElem) return;
        const popoverRect = popover.getBoundingClientRect();
        const elemRect = targetElem.getBoundingClientRect();

        const vv = typeof window !== 'undefined' ? window.visualViewport : null;
        const viewportHeight = vv ? vv.height : window.innerHeight;
        const viewportWidth = vv ? vv.width : window.innerWidth;
        const vvTop = vv ? (vv.offsetTop || 0) : 0;
        const vvLeft = vv ? (vv.offsetLeft || 0) : 0;

        const popoverHeight = popoverRect.height || 140;
        const popoverWidth = popoverRect.width || 230;

        const spaceAbove = elemRect.top - vvTop;
        const spaceBelow = (vvTop + viewportHeight) - elemRect.bottom;

        let top = 0;
        // Prefer placing ABOVE if space above is sufficient or greater than space below
        if (spaceAbove >= popoverHeight + 10 || spaceAbove >= spaceBelow) {
            top = elemRect.top - popoverHeight - 6;
        } else {
            top = elemRect.bottom + 6;
        }

        const effectiveHeight = Math.min(popoverHeight, Math.max(0, viewportHeight - 24));
        const effectiveWidth = Math.min(popoverWidth, Math.max(0, viewportWidth - 24));

        // Clamp top so popover is always 100% inside visual viewport vertical bounds
        top = Math.max(vvTop + 12, Math.min(top, vvTop + viewportHeight - effectiveHeight - 12));

        let left = elemRect.left + (elemRect.width / 2) - (effectiveWidth / 2);
        left = Math.max(vvLeft + 12, Math.min(left, vvLeft + viewportWidth - effectiveWidth - 12));

        popover.style.top = `${top}px`;
        popover.style.left = `${left}px`;
    };

    positionPopover();
    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(positionPopover);
    } else {
        setTimeout(positionPopover, 0);
    }
}

/**
 * Resolves localized Add Player help HTML, appending the Guided Setup paragraph
 * only when the Guided Setup action is present and visible in the active modal.
 * @returns {string}
 */
export function getAddPlayerHelpContent() {
    const p1 = translate('player.addPlayerHelp');
    if (typeof document === 'undefined') return p1;
    const guidedBtn = document.getElementById('add-player-guided-setup-btn');
    const isVisible = guidedBtn && guidedBtn.style.display !== 'none' && !guidedBtn.hidden && guidedBtn.getAttribute('aria-hidden') !== 'true';
    if (isVisible) {
        return `${p1}${translate('player.addPlayerHelpGuided')}`;
    }
    return p1;
}
