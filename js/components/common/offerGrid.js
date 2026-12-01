import { repackCards } from '../../ui/cardLayoutManager.js';

/**
 * @param {{ container: HTMLElement|Element|any, offers?: any[] | ReadonlyArray<any>, onStateChange?: Function, getDynamicOffers?: Function, renderRow?: Function }} options
 */
export function initializeOfferGrid({ container, offers, onStateChange, getDynamicOffers, renderRow }) {
    if (!container) return;

    container.addEventListener('change', (event) => {
        const target = event.target;

        let offerId = target.dataset.offerId;
        if (!offerId && target.id) {
            const fullId = target.id;
            const lastUnderscoreIndex = fullId.lastIndexOf('_');
            if (lastUnderscoreIndex !== -1) {
                offerId = fullId.substring(0, lastUnderscoreIndex);
                if (offerId.startsWith('cb_')) {
                    offerId = offerId.substring(3);
                }
            }
        }

        if (!offerId) return;

        const currentOffers = getDynamicOffers ? getDynamicOffers() : (offers || []);
        const offer = currentOffers.find(o => o.id === offerId);

        if (!offer) return;

        const oreType = offer.shiny ? 'shiny' : offer.glowy ? 'glowy' : 'starry';

        if (target.type === 'checkbox') {
            const offerKebab = String(offerId).replace(/_/g, '-');
            let offerCheckboxes = Array.from(container.querySelectorAll(`input[type="checkbox"][data-offer-id="${CSS.escape(offerId)}"]`));
            if (offerCheckboxes.length === 0) {
                offerCheckboxes = Array.from(container.querySelectorAll(`input[type="checkbox"][id^="${offerKebab}-"], input[type="checkbox"][id^="cb-${offerKebab}-"], input[type="checkbox"][id^="${offerId}_"], input[type="checkbox"][id^="cb_${offerId}_"]`));
            }

            offerCheckboxes.sort((a, b) => {
                const aInst = parseInt(a.dataset.instance || a.id.split(/[-_]/).pop(), 10);
                const bInst = parseInt(b.dataset.instance || b.id.split(/[-_]/).pop(), 10);
                return aInst - bInst;
            });

            const clickedIndex = offerCheckboxes.indexOf(target);
            if (clickedIndex === -1) return;

            let newCheckedCount = 0;

            if (target.checked) {
                for (let i = 0; i <= clickedIndex; i++) {
                    offerCheckboxes[i].checked = true;
                }
                newCheckedCount = clickedIndex + 1;
            } else {
                for (let i = clickedIndex; i < offerCheckboxes.length; i++) {
                    offerCheckboxes[i].checked = false;
                }
                newCheckedCount = clickedIndex;
            }
            onStateChange(offerId, oreType, newCheckedCount);
        } else if (target.tagName === 'SELECT') {
            const count = parseInt(target.value, 10) || 0;
            onStateChange(offerId, oreType, count);
        }
    });

    container.addEventListener('validated-input', (event) => {
        const target = event.target;
        let offerId = target.dataset.offerId;
        if (!offerId && target.id) {
            const fullId = target.id;
            const lastUnderscoreIndex = fullId.lastIndexOf('_');
            if (lastUnderscoreIndex !== -1) {
                offerId = fullId.substring(0, lastUnderscoreIndex);
                if (offerId.startsWith('cb_')) {
                    offerId = offerId.substring(3);
                }
            }
        }

        if (!offerId) return;

        const currentOffers = getDynamicOffers ? getDynamicOffers() : (offers || []);
        const offer = currentOffers.find(o => o.id === offerId);
        if (!offer) return;

        const oreType = offer.shiny ? 'shiny' : offer.glowy ? 'glowy' : 'starry';
        const count = event.detail.value;
        onStateChange(offerId, oreType, count);
    });
}

const pendingEmptyClearTimers = new WeakMap();

/**
 * @param {{ container: HTMLElement|Element|any, offers: any[] | ReadonlyArray<any>, stateSelector?: Function, renderRow?: Function, onRowAppended?: Function }} options
 */
export function renderOfferGrid({ container, offers, stateSelector, renderRow, onRowAppended }) {
    if (!container) return;

    const existingTimer = pendingEmptyClearTimers.get(container);
    if (existingTimer) {
        clearTimeout(existingTimer);
        pendingEmptyClearTimers.delete(container);
    }

    if (offers.length === 0) {
        if (container.children.length > 0) {
            container.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
            container.style.opacity = '0';
            container.style.transform = 'translateY(-10px)';

            const timerId = setTimeout(() => {
                pendingEmptyClearTimers.delete(container);
                container.replaceChildren();
                container.style.opacity = '';
                container.style.transform = '';
                container.style.transition = '';
                repackCards();
            }, 200);
            pendingEmptyClearTimers.set(container, timerId);
        } else {
            container.replaceChildren();
        }
        return;
    }

    container.style.transition = 'none';
    container.style.opacity = '0';
    container.style.transform = 'translateY(-10px)';

    // Force a reflow
    container.offsetHeight;

    container.replaceChildren();

    offers.forEach(offer => {
        const offerState = stateSelector(offer);
        const rowElement = renderRow(offer, offerState);
        if (rowElement) {
            container.appendChild(rowElement);
            if (onRowAppended) {
                onRowAppended(rowElement, offer);
            }
        }
    });

    requestAnimationFrame(() => {
        container.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
        container.style.opacity = '1';
        container.style.transform = 'translateY(0)';
    });
}
