/**
 * Saved Accounts Manager & Profile State Controller for Landing Portal.
 * Handles saved village selection, deletion, UI sync, and background profile refresh.
 * Tier 4: User Inputs & Storage Sync.
 */

import { safeJsonParse } from '../../utils/jsonUtils.js';
import { MAX_TOWN_HALL } from '../../core/constants.js';
import { getSavedProfiles, removePlayerTag, setActivePlayerTag } from '../../core/playerStorage.js';
import { getStaleTagsForRefresh } from '../../core/playerRefreshThrottler.js';
import { normalizePlayerTag } from '../../core/storageKeys.js';
import { syncPlayerTagToUrl } from '../../core/playerUrlRouter.js';
import { calculateEquipmentProgress, calculateMaxedEquipmentCount } from '../../domain/equipment/equipmentProgressDomain.js';
import { translate } from '../../i18n/translator.js';
import { showConfirm } from '../../ui/noticeModal.js';
import { loadAndProcessPlayerData } from '../../services/serverResponseHandler.js';
import { showApiErrorToast, showToast } from '../../ui/toast.js';
import { startTopProgressBar, finishTopProgressBar } from '../../utils/topProgressBar.js';
import {
    extractEquipmentAndHeroes,
    calculateHeroJourneyProgress,
    renderActiveProfile
} from './landingActiveProfile.js';
import {
    renderLiveDashboards
} from './landingDashboards.js';
import { renderAccountsGrid } from './landingAccounts.js';
import { initAccountsHeaderLayoutObserver } from './landingAccountsHeaderObserver.js';

/**
 * Loads full partitioned player data from localStorage.
 * @param {string} cleanTag
 * @returns {any | null}
 */
export function loadPlayerData(cleanTag) {
    try {
        const canonicalKey = `clashCalc_player_${cleanTag}`;
        const legacyKey = `oreCalc_player_${cleanTag}`;
        const raw = localStorage.getItem(canonicalKey) || localStorage.getItem(legacyKey);
        if (!raw) return null;
        return safeJsonParse(raw, null);
    } catch {
        return null;
    }
}

const ACCOUNT_REFRESH_DELAY_MS = 2000;

/**
 * Orders player tags for background sync, placing the active tag first.
 *
 * @param {string[]} tags - Saved profile tags.
 * @param {string | null} [activeTag=null] - Currently active player tag.
 * @returns {string[]} Ordered list of normalized player tags.
 */
function orderTagsForRefresh(tags, activeTag = null) {
    if (!Array.isArray(tags)) return [];
    const validTags = tags.map(normalizePlayerTag).filter(t => t && t !== 'DEFAULT0');
    const cleanActive = normalizePlayerTag(activeTag);
    if (cleanActive && cleanActive !== 'DEFAULT0' && validTags.includes(cleanActive)) {
        return [cleanActive, ...validTags.filter(t => t !== cleanActive)];
    }
    return validTags;
}

/**
 * Iterates through saved profiles sequentially and refreshes their data in the background.
 *
 * @param {string[]} tags - Normalized player tags to refresh.
 * @param {((tag: string) => void) | { onTagStart?: (tag: string) => void, onProfileUpdated?: (tag: string) => void, throttleMs?: number, shouldContinue?: () => boolean, background?: boolean }} [onProfileUpdatedOrOptions] - Callback or options object.
 * @returns {Promise<{ total: number, successCount: number, failedCount: number, maintenanceFallbackCount: number, lastErrorType: string | null, lastErrorMessage: string | null }>}
 */
async function refreshSavedProfilesSequentially(tags, onProfileUpdatedOrOptions) {
    const summary = {
        total: 0,
        successCount: 0,
        failedCount: 0,
        maintenanceFallbackCount: 0,
        lastErrorType: /** @type {string | null} */ (null),
        lastErrorMessage: /** @type {string | null} */ (null)
    };
    if (!Array.isArray(tags) || tags.length === 0) return summary;

    const options = typeof onProfileUpdatedOrOptions === 'function'
        ? { onProfileUpdated: onProfileUpdatedOrOptions, throttleMs: 0 }
        : (onProfileUpdatedOrOptions || {});

    const { onTagStart, onProfileUpdated, throttleMs = 0, shouldContinue, background = false } = options;
    const validTags = tags.filter(tag => tag && tag !== 'DEFAULT0');
    summary.total = validTags.length;

    for (let i = 0; i < validTags.length; i++) {
        if (typeof shouldContinue === 'function' && !shouldContinue()) {
            break;
        }
        const tag = validTags[i];
        if (typeof onTagStart === 'function') {
            onTagStart(tag);
        }
        try {
            const result = await loadAndProcessPlayerData(tag, { updateOrder: false, background });
            if (typeof shouldContinue === 'function' && !shouldContinue()) {
                break;
            }
            if (result?.success) {
                summary.successCount++;
                if (result.isMaintenanceFallback) {
                    summary.maintenanceFallbackCount++;
                }
                if (typeof onProfileUpdated === 'function') {
                    onProfileUpdated(tag);
                }
            } else {
                summary.failedCount++;
                if (result?.errorType === 'apiErrors.inMaintenance' || !summary.lastErrorType) {
                    summary.lastErrorType = result?.errorType || null;
                }
                if (result?.errorType === 'apiErrors.inMaintenance' || !summary.lastErrorMessage) {
                    summary.lastErrorMessage = result?.message || null;
                }
            }
        } catch (err) {
            summary.failedCount++;
            const errMsg = /** @type {any} */ (err)?.message || null;
            if (errMsg === 'apiErrors.inMaintenance' || !summary.lastErrorMessage) {
                summary.lastErrorMessage = errMsg;
            }
        }

        if (i < validTags.length - 1 && throttleMs > 0) {
            await new Promise(resolve => setTimeout(resolve, throttleMs));
        }
    }

    return summary;
}

/**
 * Initializes saved accounts management, profile cards, and village selection for the landing portal.
 *
 * @param {Object} options
 * @param {(cleanTag: string, summary: any) => void} options.onActiveVillageChanged - Callback when active village changes.
 * @param {() => void} options.onAllVillagesDeleted - Callback when all saved villages are deleted.
 * @param {() => boolean} options.isSearchFormOpen - Function checking if search form is currently open.
 * @param {(open: boolean) => void} options.setToggleAddBtnState - Callback to update toggle add button state.
 * @param {(village: any) => void} options.openLaunchModal - Callback to open launch choice modal.
 * @returns {{ selectVillage: (cleanTag: string, options?: { force?: boolean }) => void, handleDeleteVillage: (cleanTag: string) => void, getActiveTag: () => string | null, getActiveProfile: () => any | null, destroy: () => void }}
 */
export function initLandingAccountsManager({
    onActiveVillageChanged,
    onAllVillagesDeleted,
    isSearchFormOpen,
    setToggleAddBtnState,
    openLaunchModal
}) {
    let savedProfiles = getSavedProfiles();
    const manageBtn = document.getElementById('landing-manage-accounts-btn');

    let activeTag = savedProfiles.length > 0 ? savedProfiles[0].cleanTag : null;
    let activeProfile = savedProfiles.length > 0 ? savedProfiles[0] : null;
    let isManagingAccounts = false;
    let isDestroyed = false;

    /**
     * Activates a player account, updating showcase, cards highlight, tool links, and live progress.
     * @param {string} cleanTag
     * @param {{ force?: boolean }} [options]
     */
    const selectVillage = (cleanTag, options = {}) => {
        const currentProfiles = getSavedProfiles();
        const summary = currentProfiles.find(p => p.cleanTag === cleanTag);
        if (!summary) return;

        if (cleanTag === activeTag && !options.force && activeProfile) {
            return;
        }

        activeTag = cleanTag;
        setActivePlayerTag(cleanTag);

        if (typeof document !== 'undefined') {
            if (document?.documentElement?.classList) {
                document.documentElement.classList.add('has-player');
            }
            const showcaseSection = document.getElementById('landing-active-profile');
            if (showcaseSection) {
                showcaseSection.hidden = false;
                showcaseSection.style.display = 'block';
            }
        }

        const allCards = document.querySelectorAll('.landing-account-card');
        allCards.forEach(c => {
            const isMatch = (/** @type {HTMLElement} */ (c)).dataset.tag === cleanTag;
            c.classList.toggle('is-active', isMatch);
            c.setAttribute('aria-selected', isMatch ? 'true' : 'false');
        });

        activeProfile = summary;

        const playerData = loadPlayerData(cleanTag);
        const { ownedEquipment, ownedHeroes } = extractEquipmentAndHeroes(playerData, summary.cachedData);
        const oreProgress = calculateEquipmentProgress(ownedEquipment, ownedHeroes);
        const thLevel = Math.max(1, Math.min(MAX_TOWN_HALL, Number(summary.townHallLevel || summary.cachedData?.townHallLevel || playerData?.townHallLevel) || MAX_TOWN_HALL));
        const { maxedCount, totalCount } = calculateMaxedEquipmentCount(ownedEquipment);
        const hjProgress = calculateHeroJourneyProgress(playerData, summary.cachedData, thLevel);

        renderActiveProfile(summary, playerData, maxedCount, totalCount);
        renderLiveDashboards(oreProgress, hjProgress, thLevel);

        if (typeof onActiveVillageChanged === 'function') {
            onActiveVillageChanged(cleanTag, summary);
        }
    };

    /**
     * Deletes a saved profile, handles active tag fallbacks, and re-renders the grid and showcase.
     * @param {string} cleanTagToDelete
     */
    const handleDeleteVillage = async (cleanTagToDelete) => {
        const confirmed = await showConfirm(
            translate('confirms.deleteProfile'),
            'actions.confirm',
            'actions.delete'
        );
        if (!confirmed) return;

        removePlayerTag(cleanTagToDelete);
        const updatedProfiles = getSavedProfiles();

        if (updatedProfiles.length === 0) {
            isManagingAccounts = false;
            if (manageBtn) {
                manageBtn.classList.remove('is-active');
                manageBtn.innerHTML = `
                    <clashcalc-assets-svg name="edit" width="14" height="14"></clashcalc-assets-svg>
                    <span data-i18n="actions.manage">${translate('actions.manage')}</span>
                `;
            }
            const cardsContainer = document.getElementById('landing-accounts-list');
            if (cardsContainer) {
                cardsContainer.replaceChildren();
                cardsContainer.classList.remove('is-managing');
            }
            const showcaseSection = document.getElementById('landing-active-profile');
            if (showcaseSection) {
                showcaseSection.replaceChildren();
                showcaseSection.style.display = 'none';
                showcaseSection.hidden = true;
            }
            if (typeof document !== 'undefined' && document?.documentElement?.classList) {
                document.documentElement.classList.remove('has-player');
            }
            activeTag = null;
            activeProfile = null;
            if (typeof onAllVillagesDeleted === 'function') {
                onAllVillagesDeleted();
            }
            return;
        }

        let nextTag = activeTag;
        if (cleanTagToDelete === activeTag) {
            nextTag = updatedProfiles[0].cleanTag;
        }

        renderAccountsGrid(updatedProfiles, nextTag, selectVillage, handleDeleteVillage);
        if (isManagingAccounts) {
            const cardsContainer = document.getElementById('landing-accounts-list');
            cardsContainer?.classList.add('is-managing');
        }

        if (nextTag) {
            selectVillage(nextTag);
        }
    };

    const refreshBtn = document.getElementById('landing-refresh-accounts-btn');

    /**
     * Executes account profile synchronization with button spinner, top progress bar,
     * card animations, live showcase update, and completion toast.
     *
     * @param {string[]} tagsToRefresh - Ordered player tags to refresh.
     * @param {{ background?: boolean }} [refreshOptions={}]
     * @returns {Promise<void>}
     */
    const executeAccountsRefresh = async (tagsToRefresh, refreshOptions = {}) => {
        const currentTags = tagsToRefresh.filter(t => t && t !== 'DEFAULT0');
        if (currentTags.length === 0) return;

        const btnEl = /** @type {HTMLButtonElement | null} */ (refreshBtn);
        if (btnEl) {
            if (btnEl.classList.contains('is-refreshing') || btnEl.disabled) return;
            btnEl.disabled = true;
            btnEl.setAttribute('aria-busy', 'true');
            btnEl.classList.add('is-refreshing');
        }
        startTopProgressBar();

        const btnTextSpan = btnEl?.querySelector('span');
        let completedCount = 0;

        let summary = { total: currentTags.length, successCount: 0, failedCount: 0, maintenanceFallbackCount: 0, lastErrorType: null, lastErrorMessage: null };
        try {
            summary = await refreshSavedProfilesSequentially(currentTags, {
                throttleMs: ACCOUNT_REFRESH_DELAY_MS,
                background: Boolean(refreshOptions.background),
                shouldContinue: () => !isDestroyed,
                onTagStart: (tag) => {
                    const targetCard = document.querySelector(`.landing-account-card[data-tag="${tag}"]`);
                    if (targetCard) {
                        targetCard.classList.add('is-refreshing');
                    }
                    if (btnTextSpan) {
                        const index = completedCount + 1;
                        btnTextSpan.textContent = currentTags.length > 1
                            ? `${translate('status.loading')} (${index}/${currentTags.length})`
                            : translate('status.loading');
                    }
                },
                onProfileUpdated: (updatedTag) => {
                    completedCount++;
                    const refreshedProfiles = getSavedProfiles();
                    renderAccountsGrid(refreshedProfiles, activeTag, selectVillage, handleDeleteVillage);
                    if (isManagingAccounts) {
                        const cardsContainer = document.getElementById('landing-accounts-list');
                        cardsContainer?.classList.add('is-managing');
                    }
                    if (updatedTag === activeTag) {
                        selectVillage(activeTag, { force: true });
                    }
                    const updatedCard = document.querySelector(`.landing-account-card[data-tag="${updatedTag}"]`);
                    if (updatedCard) {
                        updatedCard.classList.add('is-pulse');
                    }
                }
            });
        } finally {
            finishTopProgressBar();
            if (btnEl) {
                btnEl.classList.remove('is-refreshing');
                btnEl.removeAttribute('aria-busy');
                btnEl.disabled = false;
                if (btnTextSpan) {
                    btnTextSpan.textContent = translate('actions.refresh');
                }
            }
            document.querySelectorAll('.landing-account-card.is-refreshing').forEach(c => c.classList.remove('is-refreshing'));
        }

        if (isDestroyed) return;

        if (summary.total > 0) {
            const isBackground = Boolean(refreshOptions.background);
            const hasMaintenance = summary.maintenanceFallbackCount > 0 || summary.lastErrorType === 'apiErrors.inMaintenance';
            if (hasMaintenance) {
                showApiErrorToast('apiErrors.inMaintenance', { bypassCooldown: !isBackground });
            } else if (!isBackground) {
                if (summary.successCount === summary.total) {
                    showToast(translate('views.landing.villagesRefreshed'), 'success');
                } else if (summary.successCount > 0) {
                    showToast(translate('views.landing.villagesRefreshPartial', { success: summary.successCount, total: summary.total }), 'warning');
                } else {
                    showApiErrorToast(summary.lastErrorType || summary.lastErrorMessage || 'apiErrors.500', { bypassCooldown: true });
                }
            }
        }
    };

    if (refreshBtn) {
        refreshBtn.addEventListener('click', () => {
            const currentTags = orderTagsForRefresh(getSavedProfiles().map(p => p.cleanTag), activeTag);
            void executeAccountsRefresh(currentTags);
        });
    }

    if (manageBtn) {
        let lastManageTimestamp = 0;
        const MANAGE_COOLDOWN_MS = 400;

        manageBtn.addEventListener('click', () => {
            const now = Date.now();
            if (now - lastManageTimestamp < MANAGE_COOLDOWN_MS) {
                return;
            }
            lastManageTimestamp = now;

            isManagingAccounts = !isManagingAccounts;
            manageBtn.classList.toggle('is-active', isManagingAccounts);
            manageBtn.innerHTML = isManagingAccounts
                ? `<clashcalc-assets-svg name="check" width="14" height="14"></clashcalc-assets-svg><span data-i18n="actions.done">${translate('actions.done')}</span>`
                : `<clashcalc-assets-svg name="edit" width="14" height="14"></clashcalc-assets-svg><span data-i18n="actions.manage">${translate('actions.manage')}</span>`;

            manageBtn.setAttribute('aria-label', isManagingAccounts ? translate('actions.done') : translate('views.landing.manageVillages'));
            manageBtn.setAttribute('title', isManagingAccounts ? translate('actions.done') : translate('views.landing.manageVillages'));

            const cardsContainer = document.getElementById('landing-accounts-list');
            cardsContainer?.classList.toggle('is-managing', isManagingAccounts);
        });
    }

    // Initial render of saved accounts
    if (savedProfiles.length > 0) {
        renderAccountsGrid(savedProfiles, activeTag, selectVillage, handleDeleteVillage);
        if (activeTag) {
            selectVillage(activeTag, { force: true });
        }
    } else {
        if (typeof onAllVillagesDeleted === 'function') {
            onAllVillagesDeleted();
        }
    }

    // URL tag routing
    const urlParams = new URLSearchParams(window.location.search);
    const hasUrlTagParam = urlParams.has('tag') || urlParams.has('p') || urlParams.has('player');
    const rawUrlTag = urlParams.get('tag') || urlParams.get('p') || urlParams.get('player');
    const cleanUrlTag = normalizePlayerTag(rawUrlTag);

    if (hasUrlTagParam) {
        if (!cleanUrlTag || cleanUrlTag === 'DEFAULT0') {
            showToast(translate('apiErrors.invalidTag'), 'error');
        } else {
            const existing = savedProfiles.find(p => p.cleanTag === cleanUrlTag);
            if (existing) {
                activeTag = cleanUrlTag;
                selectVillage(cleanUrlTag);
            } else {
                (async () => {
                    try {
                        const result = await loadAndProcessPlayerData(cleanUrlTag, { updateOrder: true });
                        if (isDestroyed) return;
                        if (result?.success) {
                            const canonicalTag = result.cleanTag || cleanUrlTag;
                            savedProfiles = getSavedProfiles();
                            activeTag = canonicalTag;
                            const newProfile = savedProfiles.find(p => p.cleanTag === canonicalTag) || {
                                cleanTag: canonicalTag,
                                name: result.playerData?.name || canonicalTag,
                                townHallLevel: Number(result.playerData?.townHallLevel) || MAX_TOWN_HALL
                            };
                            syncPlayerTagToUrl(canonicalTag);
                            const accountsSection = document.getElementById('landing-saved-accounts');
                            if (accountsSection) accountsSection.style.display = 'flex';
                            renderAccountsGrid(savedProfiles, activeTag, selectVillage, handleDeleteVillage);
                            selectVillage(canonicalTag);
                            if (result.isMaintenanceFallback) {
                                showApiErrorToast('apiErrors.inMaintenance', { bypassCooldown: true });
                            }
                            if (typeof openLaunchModal === 'function') {
                                openLaunchModal(newProfile);
                            }
                        } else {
                            showApiErrorToast(result || 'apiErrors.500', { bypassCooldown: true });
                        }
                    } catch (err) {
                        console.error('URL Tag lookup failed:', err);
                    }
                })();
            }
        }
    }

    // Background sync of stale saved accounts (including active one) with full visual feedback
    if (savedProfiles.length > 0) {
        const backgroundTags = orderTagsForRefresh(savedProfiles.map(p => p.cleanTag), activeTag);
        const staleTags = getStaleTagsForRefresh(backgroundTags);
        if (staleTags.length > 0) {
            void executeAccountsRefresh(staleTags, { background: true });
        }
    }

    const accountsHeaderEl = document.querySelector('.landing-accounts-header');
    const cleanupHeaderObserver = accountsHeaderEl
        ? initAccountsHeaderLayoutObserver(/** @type {HTMLElement} */ (accountsHeaderEl))
        : () => {};

    return {
        selectVillage,
        handleDeleteVillage,
        getActiveTag: () => activeTag,
        getActiveProfile: () => activeProfile,
        destroy: () => {
            isDestroyed = true;
            cleanupHeaderObserver();
        }
    };
}
