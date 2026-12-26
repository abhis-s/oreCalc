/**
 * Calculates adaptive placement and coordinates for the input popover relative to its input element.
 * @param {HTMLElement} popover
 * @param {HTMLElement} inputElement
 * @param {Object} options
 */
export function positionPopover(popover, inputElement, options = {}) {
    if (!popover.classList.contains('show')) return;

    const popoverRect = popover.getBoundingClientRect();
    const inputRect = inputElement.getBoundingClientRect();

    const vv = window.visualViewport;
    const viewportHeight = vv ? vv.height : (window.innerHeight || 800);
    const viewportWidth = vv ? vv.width : (window.innerWidth || 1200);
    const visTop = vv ? (vv.offsetTop || 0) : 0;
    const visLeft = vv ? (vv.offsetLeft || 0) : 0;
    const visBottom = visTop + viewportHeight;
    const visRight = visLeft + viewportWidth;

    const HEADER_OFFSET = 80;
    const spaceAbove = inputRect.top - (visTop + HEADER_OFFSET);
    const spaceBelow = visBottom - inputRect.bottom;
    const spaceRight = visRight - inputRect.right;
    const spaceLeft = inputRect.left - visLeft;

    const popoverHeight = popoverRect.height;
    const popoverWidth = popoverRect.width;

    const placement = options.placement || 'auto';
    let finalPlacement = 'above';

    if (placement === 'force-below') {
        finalPlacement = 'below';
    } else if (placement === 'force-above') {
        finalPlacement = 'above';
    } else if (placement === 'force-right') {
        finalPlacement = 'right';
    } else if (placement === 'force-left') {
        finalPlacement = 'left';
    } else {
        if (spaceAbove >= popoverHeight + 8) {
            finalPlacement = 'above';
        } else if (spaceBelow >= popoverHeight + 8) {
            finalPlacement = 'below';
        } else if (spaceRight >= popoverWidth + 12) {
            finalPlacement = 'right';
        } else if (spaceLeft >= popoverWidth + 12) {
            finalPlacement = 'left';
        } else {
            const spaces = [
                { dir: 'above', size: spaceAbove },
                { dir: 'below', size: spaceBelow },
                { dir: 'right', size: spaceRight },
                { dir: 'left', size: spaceLeft }
            ];
            spaces.sort((a, b) => b.size - a.size);
            finalPlacement = spaces[0].dir;
        }
    }

    popover.style.position = 'fixed';
    popover.style.bottom = 'auto';
    popover.style.right = 'auto';

    let top = 0;
    let left = 0;

    popover.classList.remove('position-below', 'position-above', 'position-right', 'position-left');
    popover.classList.add(`position-${finalPlacement}`);

    // inputRect is already in layout-viewport coordinates (the containing block of position: fixed).
    // Do not add visualViewport offsets to inputRect; use visTop/visLeft/visBottom/visRight only for clamping.
    if (finalPlacement === 'above') {
        top = inputRect.top - popoverHeight - 6;
        if (options.align === 'right') {
            left = inputRect.right - popoverWidth;
        } else if (options.align === 'left') {
            left = inputRect.left;
        } else {
            left = inputRect.left + (inputRect.width / 2) - (popoverWidth / 2);
        }
    } else if (finalPlacement === 'below') {
        top = inputRect.bottom + 6;
        if (options.align === 'right') {
            left = inputRect.right - popoverWidth;
        } else if (options.align === 'left') {
            left = inputRect.left;
        } else {
            left = inputRect.left + (inputRect.width / 2) - (popoverWidth / 2);
        }
    } else if (finalPlacement === 'right') {
        top = inputRect.top + (inputRect.height / 2) - (popoverHeight / 2);
        left = inputRect.right + 8;
    } else if (finalPlacement === 'left') {
        top = inputRect.top + (inputRect.height / 2) - (popoverHeight / 2);
        left = inputRect.left - popoverWidth - 8;
    }

    left = Math.max(visLeft + 8, Math.min(left, visRight - popoverWidth - 8));

    if (finalPlacement === 'below') {
        const minTopBelow = inputRect.bottom + 4;
        top = Math.max(minTopBelow, Math.min(top, visBottom - popoverHeight - 8));
        if (top < minTopBelow) {
            top = minTopBelow;
        }
    } else if (finalPlacement === 'above') {
        const maxTopAbove = inputRect.top - popoverHeight - 4;
        top = Math.max(visTop + 8, Math.min(top, maxTopAbove));
        if (top > maxTopAbove) {
            top = maxTopAbove;
        }
    } else {
        top = Math.max(visTop + 8, Math.min(top, visBottom - popoverHeight - 8));
        if (finalPlacement === 'left' && left + popoverWidth > inputRect.left) {
            left = Math.max(visLeft + 8, inputRect.left - popoverWidth - 4);
        } else if (finalPlacement === 'right' && left < inputRect.right) {
            left = Math.min(visRight - popoverWidth - 8, inputRect.right + 4);
        }
    }

    popover.style.top = `${top}px`;
    popover.style.left = `${left}px`;
}

/**
 * Safely invokes native popover display if supported.
 * @param {HTMLElement} popover
 */
export function showNativePopover(popover) {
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
}

/**
 * Safely invokes native popover hide if supported.
 * @param {HTMLElement} popover
 */
export function hideNativePopover(popover) {
    if (typeof popover.hidePopover === 'function') {
        try {
            let isOpen = false;
            try {
                isOpen = typeof popover.matches === 'function' ? popover.matches(':popover-open') : false;
            } catch (_) {}
            if (isOpen) {
                popover.hidePopover();
            }
        } catch (_) {}
    }
}

/**
 * Dismisses any visible floating input popovers globally or scoped within a container.
 * @param {Element | Document} [scope=document]
 */
export function hideOpenInputPopovers(scope = document) {
    if (!scope || typeof scope.querySelectorAll !== 'function') return;
    scope.querySelectorAll('.input-feature-popover.show').forEach((pop) => {
        const el = /** @type {HTMLElement} */ (pop);
        el.classList.remove('show');
        el.style.opacity = '0';
        el.style.pointerEvents = 'none';
        el.style.zIndex = '';
        hideNativePopover(el);
    });
}
