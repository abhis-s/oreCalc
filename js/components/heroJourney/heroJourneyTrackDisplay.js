import { translate } from '../../i18n/translator.js';
import { heroJourneyNodes } from '../../data/heroJourneyData.js';
import { getMaxCumulativeHeroLevel, getMaxCumulativeLevelForTH, getMaxTownHallLevel, getNodeTownHallLevel, getTownHallStartLevel } from '../../domain/income/heroJourneyLevels.js';
import { resolveHeroJourneyTrack } from '../../domain/income/heroJourneyResolution.js';
import { createNodeChipElement } from '../home/heroJourneyNodeBuilder.js';
import {
    createTHStartDivider,
    createTHBoundaryDivider,
    createTHLimitBlockCard,
    renderSyncedHeroLevelsHint,
    updateSyncedHeroHintLayout
} from '../home/heroJourneyDividersDisplay.js';
import {
    getActiveFilterKey,
    getStoredFilterScrollPosition,
    saveCurrentFilterScrollPosition,
    setIsAutoScrolling,
    autoScrollToCompletedNode,
    updateCustomScrollbar,
    updateFilterRowLayout
} from '../home/heroJourneyScrollManager.js';
import {
    updateHeroJourneyRovingTabindex
} from '../home/heroJourneyKeyboardNav.js';
import { hjState, buildStateFromPlayerData } from './heroJourneyState.js';

/**
 * Filters the list of milestone nodes based on active filters.
 * @returns {Array<Object>} Filtered nodes.
 */
export function getFilteredNodes() {
    return heroJourneyNodes.filter(node => {
        if (hjState.unclaimedOnly && hjState.playerData) {
            const isClaimed = hjState.cumulativeLevel >= node.level;
            if (isClaimed) return false;
        }

        if (hjState.typeFilter && hjState.typeFilter !== 'all') {
            if (hjState.typeFilter === 'ores' && !(node.type === 'quest' || node.type === 'ore')) return false;
            if (hjState.typeFilter === 'equipment' && node.type !== 'equipment') return false;
            if (hjState.typeFilter === 'skins' && node.type !== 'skin') return false;
            if (hjState.typeFilter === 'items' && !(node.type === 'magicItem' || node.type === 'resource')) return false;
        }

        return true;
    });
}

/**
 * Renders the Visual Mountain Track view using canonical node builder and divider renderer.
 * @param {{ targetScrollLeft?: number, scrollToTrackEnd?: boolean, skipAutoScroll?: boolean }} [options={}] - Scroll restoration options.
 */
export function renderTrackView(options = {}) {
    const {
        targetScrollLeft,
        scrollToTrackEnd = false,
        skipAutoScroll = false
    } = options;

    const trackEl = document.getElementById('home-hj-nodes-track');
    const trackWrapper = document.getElementById('home-hj-track-wrapper') || document.querySelector('.hero-journey-track-wrapper');
    if (!trackEl) return;

    const preRenderScrollLeft = (trackWrapper && trackEl.children?.length > 0) ? trackWrapper.scrollLeft : 0;

    const filtered = getFilteredNodes();
    if (filtered.length === 0) {
        trackEl.replaceChildren();
        const emptyCard = document.createElement('div');
        emptyCard.className = 'hero-journey-empty-filter-card';
        emptyCard.innerHTML = `
            <clashcalc-assets-svg name="sliders" class="empty-filter-icon"></clashcalc-assets-svg>
            <div class="empty-filter-title">${translate('views.heroJourney.filters.emptyFilterTitle')}</div>
            <div class="empty-filter-desc">${translate('views.heroJourney.filters.emptyFilterDesc')}</div>
            <button type="button" class="th-limit-reveal-btn hero-journey-empty-filter-btn" id="hj-reset-filters-btn">${translate('views.heroJourney.filters.clearFilter')}</button>
        `;
        trackEl.appendChild(emptyCard);
        const state = buildStateFromPlayerData(hjState.playerData, hjState);
        updateCustomScrollbar(false, state);
        return;
    }

    trackEl.replaceChildren();

    const state = buildStateFromPlayerData(hjState.playerData, hjState);
    const overallTrueMaxLevel = getMaxCumulativeHeroLevel();
    const isUserSynced = Boolean(hjState.playerData);
    const isTrueMaxPlayer = isUserSynced && hjState.cumulativeLevel >= overallTrueMaxLevel && overallTrueMaxLevel > 0;
    const playerMaxLevel = getMaxCumulativeLevelForTH(hjState.thLevel) || Infinity;
    const trackResolution = resolveHeroJourneyTrack(state);

    /** @type {'accelerated' | 'normal'} */
    const mode = hjState.isAccelerated ? 'accelerated' : 'normal';
    const revealBeyondTH = Boolean(hjState.revealBeyondTH);

    const ctx = {
        state: /** @type {import('../../core/types.js').AppState} */ (state),
        cumulativeLevel: hjState.cumulativeLevel,
        playerMaxLevel,
        isUserSynced,
        isTrueMaxPlayer,
        isGuest: !isUserSynced,
        mode,
        trackResolution
    };

    const visibleNodes = revealBeyondTH
        ? filtered
        : filtered.filter(node => node.level <= playerMaxLevel);

    visibleNodes.forEach((node, index) => {
        const nodeTH = getNodeTownHallLevel(node.level);
        if (index === 0) {
            const startLvl = getTownHallStartLevel(nodeTH);
            trackEl.appendChild(createTHStartDivider(nodeTH, startLvl, nodeTH === hjState.thLevel));
        } else {
            const prevNodeTH = getNodeTownHallLevel(visibleNodes[index - 1].level);
            if (nodeTH > prevNodeTH) {
                const startLvl = getTownHallStartLevel(nodeTH);
                trackEl.appendChild(createTHBoundaryDivider(nodeTH, startLvl, nodeTH === hjState.thLevel));
            }
        }

        const chip = createNodeChipElement(node, ctx);
        trackEl.appendChild(chip);
    });

    updateHeroJourneyRovingTabindex(trackEl, hjState.cumulativeLevel);

    const maxTH = getMaxTownHallLevel();
    const isTrueMax = isTrueMaxPlayer || (!isUserSynced && hjState.thLevel >= maxTH);
    const hasNodesBeyond = filtered.some(node => node.level > playerMaxLevel);

    if (isTrueMax || hasNodesBeyond) {
        const nextTH = Math.min(maxTH, hjState.thLevel + 1);
        const nextTHStartLvl = playerMaxLevel + 1;

        const blockCard = createTHLimitBlockCard({
            isTrueMax,
            isGuest: !isUserSynced,
            thLevel: hjState.thLevel,
            revealBeyondTH,
            nextTH,
            nextTHStartLvl,
            isDedicatedPage: true
        });
        trackEl.appendChild(blockCard);
    }

    const activeFilterKey = getActiveFilterKey(state);

    if (trackWrapper) {
        setIsAutoScrolling(true);
        const restoreScroll = () => {
            const maxScroll = Math.max(0, trackWrapper.scrollWidth - trackWrapper.clientWidth);
            let finalPos;

            if (scrollToTrackEnd) {
                finalPos = maxScroll;
            } else if (targetScrollLeft !== undefined) {
                finalPos = Math.min(targetScrollLeft, maxScroll);
            } else {
                const storedPos = getStoredFilterScrollPosition(activeFilterKey);
                if (storedPos !== undefined && storedPos !== null) {
                    finalPos = Math.min(storedPos, maxScroll);
                } else if (skipAutoScroll && preRenderScrollLeft > 0) {
                    finalPos = Math.min(preRenderScrollLeft, maxScroll);
                }
            }

            if (finalPos !== undefined) {
                saveCurrentFilterScrollPosition(activeFilterKey, finalPos);
                if (typeof trackWrapper.scrollTo === 'function') {
                    trackWrapper.scrollTo({ left: finalPos, behavior: 'instant' });
                } else {
                    trackWrapper.scrollLeft = finalPos;
                }
                updateCustomScrollbar(false, state);
                setTimeout(() => {
                    setIsAutoScrolling(false);
                }, 100);
            } else {
                const isUnclaimedFilter = Boolean(hjState?.unclaimedOnly);
                if (isUnclaimedFilter) {
                    saveCurrentFilterScrollPosition(activeFilterKey, 0);
                    if (typeof trackWrapper.scrollTo === 'function') {
                        trackWrapper.scrollTo({ left: 0, behavior: 'instant' });
                    } else {
                        trackWrapper.scrollLeft = 0;
                    }
                    updateCustomScrollbar(false, state);
                    setTimeout(() => {
                        setIsAutoScrolling(false);
                    }, 100);
                } else if (!skipAutoScroll) {
                    autoScrollToCompletedNode(hjState.cumulativeLevel);
                } else {
                    setIsAutoScrolling(false);
                }
            }
        };

        requestAnimationFrame(() => {
            restoreScroll();
            updateFilterRowLayout();
            updateSyncedHeroHintLayout();
        });
    } else {
        updateCustomScrollbar(false, state);
        updateFilterRowLayout();
        updateSyncedHeroHintLayout();
    }
}

/**
 * Updates top progress bar and cumulative level badge.
 */
export function updateProgressBar() {
    const maxTH = getMaxTownHallLevel();
    const thLevel = hjState.thLevel || maxTH;
    const thMaxLevel = getMaxCumulativeLevelForTH(thLevel);
    const overallMax = getMaxCumulativeHeroLevel();

    const cumulativeBadge = document.getElementById('home-hj-cumulative-badge');
    const progressFill = document.getElementById('home-hj-progress-fill');
    const progressPercent = document.getElementById('home-hj-progress-percent');
    const progressText = document.getElementById('home-hj-progress-text');

    if (!progressFill || !progressPercent || !progressText) return;

    const hasPlayer = Boolean(hjState.playerData);
    const progressTracks = document.querySelectorAll('.hero-journey-progress-track');
    const card = document.getElementById('hero-journey-track-card') || document.getElementById('orecalc-home-hero-journey-card') || document.querySelector('.hero-journey-card');
    if (!hasPlayer) {
        progressText.textContent = translate('views.heroJourney.page.heroJourneyTitle');
        progressPercent.textContent = translate('views.heroJourney.nodes.preview');
        progressFill.style.width = '0%';
        progressFill.classList.remove('is-true-max');
        if (card) {
            card.classList.add('no-synced-heroes');
            card.classList.remove('is-true-max');
        }
        progressTracks.forEach(track => {
            /** @type {HTMLElement} */ (track).hidden = true;
        });
        if (cumulativeBadge) {
            cumulativeBadge.hidden = true;
        }
        renderSyncedHeroLevelsHint(null);
        return;
    }

    const activeState = buildStateFromPlayerData(hjState.playerData, hjState);
    renderSyncedHeroLevelsHint(activeState);

    const isTrueMaxPlayer = hjState.cumulativeLevel >= overallMax && overallMax > 0;
    progressFill.classList.toggle('is-true-max', isTrueMaxPlayer);
    if (card) {
        card.classList.remove('no-synced-heroes');
        card.classList.toggle('is-true-max', isTrueMaxPlayer);
    }
    progressTracks.forEach(track => {
        /** @type {HTMLElement} */ (track).hidden = isTrueMaxPlayer;
    });
    if (cumulativeBadge) {
        cumulativeBadge.hidden = false;
        cumulativeBadge.textContent = overallMax > 0 ? `${hjState.cumulativeLevel}/${overallMax}` : `${hjState.cumulativeLevel}`;
        cumulativeBadge.classList.toggle('badge-true-max', isTrueMaxPlayer);
    }

    if (isTrueMaxPlayer) {
        progressText.textContent = translate('views.heroJourney.track.thMaxed', { th: thLevel, current: hjState.cumulativeLevel, target: overallMax });
        progressPercent.textContent = '100%';
        progressFill.style.width = '100%';
    } else if (thMaxLevel > 0) {
        const pct = Math.min(100, Math.max(0, Math.round((hjState.cumulativeLevel / thMaxLevel) * 100)));
        const isTHMaxed = hjState.cumulativeLevel >= thMaxLevel;

        progressText.textContent = isTHMaxed
            ? translate('views.heroJourney.track.thMaxed', { th: thLevel, current: hjState.cumulativeLevel, target: thMaxLevel })
            : translate('views.heroJourney.track.thMaxProgress', { th: thLevel, current: hjState.cumulativeLevel, target: thMaxLevel });
        progressPercent.textContent = `${pct}%`;
        progressFill.style.width = `${pct}%`;
    } else {
        progressText.textContent = translate('views.heroJourney.track.levelProgress', { current: hjState.cumulativeLevel });
        progressPercent.textContent = '100%';
        progressFill.style.width = '100%';
    }
}

/** @type {number | null} */
let claimPillRafId = null;

/**
 * Measures active segmented claim switch buttons and applies pill geometry in separated Read/Write phases.
 */
function applyClaimSwitchPillPositions() {
    claimPillRafId = null;
    const claimSwitches = document.querySelectorAll('.hj-segmented-control');
    /** @type {Array<{ pill: HTMLElement, width: number, offset: number }>} */
    const writes = [];

    claimSwitches.forEach(claimSwitch => {
        if (/** @type {HTMLElement} */ (claimSwitch).hidden) return;
        const claimPill = /** @type {HTMLElement | null} */ (claimSwitch.querySelector('.hj-segmented-control__pill'));
        const activeBtn = /** @type {HTMLElement | null} */ (claimSwitch.querySelector('.hj-segmented-control__btn.is-active'));
        if (!claimPill || !activeBtn) return;

        const width = activeBtn.offsetWidth;
        if (width > 0) {
            writes.push({ pill: claimPill, width, offset: activeBtn.offsetLeft });
        }
    });

    for (let i = 0; i < writes.length; i++) {
        const { pill, width, offset } = writes[i];
        pill.style.width = `${width}px`;
        pill.style.transform = `translateX(${offset - 3}px)`;
    }
}

/**
 * Syncs the sliding active pill inside all claim segmented switches.
 */
export function syncClaimSwitchPill() {
    const claimSwitches = document.querySelectorAll('.hj-segmented-control');
    if (claimSwitches.length === 0) return;

    const hasPlayer = Boolean(hjState.playerData);
    const overallTrueMaxLevel = getMaxCumulativeHeroLevel();
    const isTrueMaxPlayer = hasPlayer && hjState.cumulativeLevel >= overallTrueMaxLevel && overallTrueMaxLevel > 0;

    const shouldHide = !hasPlayer || isTrueMaxPlayer;
    const effectiveUnclaimed = shouldHide ? false : hjState.unclaimedOnly;

    let hasVisibleSwitch = false;
    claimSwitches.forEach(claimSwitch => {
        claimSwitch.hidden = shouldHide;
        if (shouldHide) return;

        hasVisibleSwitch = true;
        const btns = claimSwitch.querySelectorAll('.hj-segmented-control__btn');
        btns.forEach(btn => {
            const isUnclaimed = btn.getAttribute('data-unclaimed-only') === 'true';
            const isMatch = isUnclaimed === effectiveUnclaimed;
            btn.classList.toggle('is-active', isMatch);
            btn.classList.remove('active');
        });
    });

    if (!hasVisibleSwitch) return;

    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        if (claimPillRafId !== null) return;
        claimPillRafId = window.requestAnimationFrame(applyClaimSwitchPillPositions);
    } else {
        applyClaimSwitchPillPositions();
    }
}
