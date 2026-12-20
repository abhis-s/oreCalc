/**
 * Modal Controller for Adding Custom "Coming Soon" Equipment.
 * Tier 4: UI Controller (Modal event listeners and state transactions).
 */

import { EQUIPMENT_MAX_LEVELS, getEquipmentMaxLevel } from '../../data/equipmentCommonData.js';
import { heroData } from '../../data/heroData.js';
import { state } from '../../core/state.js';
import { handleStateUpdate } from '../../core/stateManager.js';
import {
    canAddComingSoonEquipment,
    createComingSoonEquipmentItem,
    getUpcomingReleaseMonths,
    COMING_SOON_KEY
} from '../../domain/equipment/comingSoonEquipmentDomain.js';
import { translate } from '../../i18n/translator.js';
import { formatDate } from '../../utils/dateUtils.js';
import { closeModalAnimated, openModal } from '../../utils/modalHistoryManager.js';

let selectedHeroKey = 'barbarianKing';
let selectedRarity = 'epic';
let selectedReleaseMonth = '';
/** @type {((data?: { heroKey: string, rarity: string, releaseMonth: string }) => void) | null} */
let activeOnAdded = null;
/** @type {(() => void) | null} */
let activeOnCancel = null;
const boundAddComingSoonModals = new WeakSet();
let isConfirmed = false;

/**
 * Populates the release month dropdown with the next 6 upcoming release months.
 *
 * @param {HTMLElement} modal
 */
function renderReleaseMonthOptions(modal) {
    const select = /** @type {HTMLSelectElement | null} */ (modal.querySelector('#coming-soon-release-month-select'));
    if (!select) return;

    const currentLang = state.uiSettings?.language || 'en';
    const months = getUpcomingReleaseMonths(new Date(), 6);
    select.replaceChildren();

    months.forEach((ym) => {
        const [year, month] = ym.split('-').map(Number);
        const date = new Date(Date.UTC(year, month - 1, 1));
        const option = document.createElement('option');
        option.value = ym;
        option.textContent = formatDate(date, { month: 'short', year: '2-digit' }, currentLang);
        select.appendChild(option);
    });

    selectedReleaseMonth = months[0] || '';
    select.value = selectedReleaseMonth;
}

/**
 * Renders the hero selection buttons dynamically based on heroData and heroOrder.
 *
 * @param {HTMLElement} modal
 * @param {string} selectedKey
 */
function renderHeroOptions(modal, selectedKey) {
    const container = modal.querySelector('#coming-soon-hero-options');
    if (!container) return;

    container.replaceChildren();
    let heroKeys = Object.keys(heroData);
    if (state.uiSettings?.heroOrder) {
        const savedOrder = state.uiSettings.heroOrder;
        heroKeys.sort((a, b) => {
            const nameA = heroData[a]?.name || a;
            const nameB = heroData[b]?.name || b;
            const idxA = savedOrder.indexOf(nameA);
            const idxB = savedOrder.indexOf(nameB);
            if (idxA === -1 && idxB === -1) return 0;
            if (idxA === -1) return 1;
            if (idxB === -1) return -1;
            return idxA - idxB;
        });
    }

    for (const heroKey of heroKeys) {
        const hero = heroData[heroKey];
        if (!hero) continue;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('role', 'radio');
        const isSelected = heroKey === selectedKey;
        btn.setAttribute('aria-checked', String(isSelected));
        btn.className = `btn-hero-choice${isSelected ? ' is-selected' : ''}`;
        btn.setAttribute('data-hero-key', heroKey);

        const rawEmblem = hero.emblem || '';
        const emblemSrc = rawEmblem.startsWith('/') ? rawEmblem : `/${rawEmblem}`;
        const heroDisplayName = translate(`entities.heroes.${heroKey}`) || hero.name;

        btn.innerHTML = `
            <clashcalc-assets-image src="${emblemSrc}" alt="" class="hero-choice-emblem" size="thumbnail"></clashcalc-assets-image>
            <span class="hero-choice-name">${heroDisplayName}</span>
        `;

        btn.addEventListener('click', () => {
            selectedHeroKey = heroKey;
            container.querySelectorAll('.btn-hero-choice').forEach(b => {
                const isMatch = b === btn;
                b.classList.toggle('is-selected', isMatch);
                b.setAttribute('aria-checked', String(isMatch));
            });
        });

        container.appendChild(btn);
    }
}

/**
 * Initializes DOM listeners for the Add Coming Soon equipment modal.
 */
function initModalListeners() {
    if (typeof document === 'undefined') return;
    const modal = document.getElementById('add-coming-soon-modal');
    if (!modal || boundAddComingSoonModals.has(modal)) return;
    boundAddComingSoonModals.add(modal);

    const closeBtn = document.getElementById('close-add-coming-soon-modal-btn');
    const cancelBtn = document.getElementById('cancel-add-coming-soon-modal-btn');
    const confirmBtn = document.getElementById('confirm-add-coming-soon-btn');

    const handleCancel = () => {
        if (!isConfirmed && typeof activeOnCancel === 'function') {
            const cancelCb = activeOnCancel;
            activeOnCancel = null;
            cancelCb();
        }
        closeModalAnimated('add-coming-soon-modal');
    };

    closeBtn?.addEventListener('click', handleCancel);
    cancelBtn?.addEventListener('click', handleCancel);
    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            handleCancel();
        }
    });
    modal.addEventListener('close', () => {
        if (!isConfirmed && typeof activeOnCancel === 'function') {
            const cancelCb = activeOnCancel;
            activeOnCancel = null;
            cancelCb();
        }
    });

    modal.querySelectorAll('.btn-rarity-choice').forEach(btn => {
        btn.addEventListener('click', () => {
            const rarity = btn.getAttribute('data-rarity');
            if (rarity && Object.hasOwn(EQUIPMENT_MAX_LEVELS, rarity)) {
                selectedRarity = rarity;
                modal.querySelectorAll('.btn-rarity-choice').forEach(b => {
                    const isMatch = b === btn;
                    b.classList.toggle('is-selected', isMatch);
                    b.setAttribute('aria-checked', String(isMatch));
                });
            }
        });
    });

    const releaseMonthSelect = /** @type {HTMLSelectElement | null} */ (modal.querySelector('#coming-soon-release-month-select'));
    releaseMonthSelect?.addEventListener('change', () => {
        selectedReleaseMonth = releaseMonthSelect.value;
    });

    confirmBtn?.addEventListener('click', () => {
        if (!canAddComingSoonEquipment(state.heroes)) {
            closeModalAnimated('add-coming-soon-modal');
            return;
        }

        const addedHeroKey = selectedHeroKey;
        const addedRarity = selectedRarity;
        const addedReleaseMonth = selectedReleaseMonth || releaseMonthSelect?.value || '';
        isConfirmed = true;
        activeOnCancel = null;

        handleStateUpdate(() => {
            if (!state.heroes[addedHeroKey]) {
                state.heroes[addedHeroKey] = { equipment: {} };
            }
            if (!state.heroes[addedHeroKey].equipment) {
                state.heroes[addedHeroKey].equipment = {};
            }
            const isCraftPassBought = Boolean(state.income?.craftPass?.craftPass);
            state.heroes[addedHeroKey].equipment[COMING_SOON_KEY] = createComingSoonEquipmentItem(
                /** @type {import('../../core/types.js').EquipmentRarity} */ (addedRarity),
                isCraftPassBought,
                addedReleaseMonth
            );
            if (!state.planner.storageGoal) {
                state.planner.storageGoal = { preset: 'nextEpic' };
            } else {
                state.planner.storageGoal.preset = 'nextEpic';
            }
        });
        closeModalAnimated('add-coming-soon-modal', () => {
            if (typeof activeOnAdded === 'function') {
                activeOnAdded({ heroKey: addedHeroKey, rarity: addedRarity, releaseMonth: addedReleaseMonth });
            }
        });
    });
}

/**
 * Opens the Add Coming Soon Equipment modal with hero, rarity, and release month selection.
 *
 * @param {((data?: { heroKey: string, rarity: string, releaseMonth: string }) => void)} [onAdded] - Callback invoked when equipment is successfully added.
 * @param {string} [initialHeroKey='barbarianKing'] - Optional initially selected hero.
 * @param {(() => void)} [onCancel] - Optional callback invoked when modal is cancelled or closed without adding.
 */
export function openAddComingSoonModal(onAdded, initialHeroKey = 'barbarianKing', onCancel = null) {
    initModalListeners();
    activeOnAdded = onAdded || null;
    activeOnCancel = onCancel || null;
    isConfirmed = false;
    selectedHeroKey = initialHeroKey || 'barbarianKing';
    selectedRarity = 'epic';

    const modal = document.getElementById('add-coming-soon-modal');
    if (modal) {
        renderHeroOptions(modal, selectedHeroKey);
        renderReleaseMonthOptions(modal);
        modal.querySelectorAll('[data-rarity-cap]').forEach(capEl => {
            const rarity = capEl.getAttribute('data-rarity-cap');
            if (rarity && Object.hasOwn(EQUIPMENT_MAX_LEVELS, rarity)) {
                capEl.textContent = translate('views.equipment.rarityMaxLevel', { level: getEquipmentMaxLevel(rarity) });
            }
        });
        modal.querySelectorAll('.btn-rarity-choice').forEach(btn => {
            const isMatch = btn.getAttribute('data-rarity') === selectedRarity;
            btn.classList.toggle('is-selected', isMatch);
            btn.setAttribute('aria-checked', String(isMatch));
        });
    }

    openModal('add-coming-soon-modal');
}
