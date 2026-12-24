import { translate } from '../../i18n/translator.js';
import { getHeroLevelsBreakdown, getMaxTownHallLevel } from '../../domain/income/heroJourneyLevels.js';
import { getTownHallIconUrl } from '../../domain/townHall/townHallSchedule.js';
import { escapeHTML } from '../../utils/stringUtils.js';

/**
 * Generates balanced descending column counts for N pills (avoids single-item trailing rows when possible).
 * @param {number} count
 * @returns {number[]}
 */
function getBalancedColumnCandidates(count) {
    const candidates = [];
    for (let cols = count; cols >= 1; cols--) {
        const remainder = count % cols;
        if (remainder === 0 || (cols > 1 && remainder >= cols - 1)) {
            candidates.push(cols);
        }
    }
    return candidates.length > 0 ? candidates : [1];
}

/**
 * Measures actual content widths and adapts the synced hero hint between single-row inline,
 * header + balanced grid, and wrapped-header layouts without hardcoded pixel breakpoints.
 */
export function updateSyncedHeroHintLayout() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const hintEl = document.getElementById('home-hj-synced-heroes-hint');
    if (!hintEl || hintEl.hidden) return;

    const labelEl = /** @type {HTMLElement | null} */ (hintEl.querySelector('.hero-journey-synced-hint__label'));
    const pillsEl = /** @type {HTMLElement | null} */ (hintEl.querySelector('.hero-journey-synced-hint__pills'));
    const summaryEl = /** @type {HTMLElement | null} */ (hintEl.querySelector('.hero-journey-synced-hint__summary'));
    const pills = /** @type {HTMLElement[]} */ (Array.from(pillsEl?.querySelectorAll('.hero-journey-synced-hint__pill') || []));

    if (!labelEl || !pillsEl || !summaryEl || pills.length === 0) return;

    // Read Phase: batch all geometry and computed-style reads before any DOM writes
    const hintStyle = window.getComputedStyle(hintEl);
    const pillsStyle = window.getComputedStyle(pillsEl);
    const pillStyle = window.getComputedStyle(pills[0]);

    const hintPadX = (parseFloat(hintStyle.paddingLeft) || 0) + (parseFloat(hintStyle.paddingRight) || 0);
    const availableWidth = hintEl.clientWidth - hintPadX;
    if (availableWidth <= 0) return;

    const hintColGap = parseFloat(hintStyle.columnGap) || 0;
    const pillColGap = parseFloat(pillsStyle.columnGap) || 0;
    const pillPadX = (parseFloat(pillStyle.paddingLeft) || 0) + (parseFloat(pillStyle.paddingRight) || 0);
    const pillBorderX = (parseFloat(pillStyle.borderLeftWidth) || 0) + (parseFloat(pillStyle.borderRightWidth) || 0);
    const pillInnerGap = parseFloat(pillStyle.columnGap) || 0;

    const labelWidth = Math.ceil(labelEl.scrollWidth);
    const summaryWidth = Math.ceil(summaryEl.scrollWidth);

    let pillsTotalWidth = 0;
    let maxPillWidth = 0;
    for (let i = 0; i < pills.length; i++) {
        const pill = pills[i];
        const emblemEl = /** @type {HTMLElement | null} */ (pill.querySelector('.hero-journey-synced-hint__emblem'));
        const textEl = /** @type {HTMLElement | null} */ (pill.querySelector('.hero-journey-synced-hint__pill-text'));
        const intrinsicWidth = (emblemEl && textEl)
            ? Math.ceil(emblemEl.getBoundingClientRect().width + textEl.getBoundingClientRect().width + pillInnerGap + pillPadX + pillBorderX)
            : Math.ceil(pill.scrollWidth);
        pillsTotalWidth += intrinsicWidth + (i > 0 ? pillColGap : 0);
        if (intrinsicWidth > maxPillWidth) {
            maxPillWidth = intrinsicWidth;
        }
    }

    // Computation Phase
    const headerFits = (labelWidth + summaryWidth + hintColGap) <= availableWidth;
    const allInlineFits = headerFits && (labelWidth + pillsTotalWidth + summaryWidth + (2 * hintColGap)) <= availableWidth;

    let targetCols = pills.length;
    if (!allInlineFits) {
        targetCols = 1;
        for (const cols of getBalancedColumnCandidates(pills.length)) {
            const neededWidth = (cols * maxPillWidth) + ((cols - 1) * pillColGap);
            if (neededWidth <= availableWidth) {
                targetCols = cols;
                break;
            }
        }
    }

    // Write Phase
    hintEl.classList.toggle('is-stacked', !allInlineFits);
    hintEl.classList.toggle('is-header-wrapped', !allInlineFits && !headerFits);
    if (!allInlineFits) {
        pillsEl.style.setProperty('--hj-hint-cols', String(targetCols));
    } else {
        pillsEl.style.removeProperty('--hj-hint-cols');
    }
}

/**
 * Creates the initial Town Hall start divider at the beginning of the track.
 * @param {number} startTH
 * @param {number} startLvl
 * @param {boolean} isCurrentTH
 * @returns {HTMLDivElement}
 */
export function createTHStartDivider(startTH, startLvl, isCurrentTH) {
    const startDivider = document.createElement('div');
    startDivider.className = `th-max-divider th-start-initial-divider ${isCurrentTH ? 'current-th-divider' : ''}`;
    startDivider.dataset.th = String(startTH);
    startDivider.dataset.startLvl = String(startLvl);

    const line = document.createElement('div');
    line.className = 'th-max-line';
    startDivider.appendChild(line);

    const pill = document.createElement('div');
    pill.className = 'th-max-pill';
    pill.innerHTML = `
        <clashcalc-assets-image src="${getTownHallIconUrl(startTH)}" alt="TH${startTH}" class="th-max-img"></clashcalc-assets-image>
        <div class="th-max-pill-content">
            <span class="th-max-tag" data-i18n="views.heroJourney.nodes.thStartTag" data-i18n-args='{"th":${startTH}}'>${translate('views.heroJourney.nodes.thStartTag', { th: startTH })}</span>
            <span class="th-max-lvl" data-i18n="views.heroJourney.nodes.thStartLvl" data-i18n-args='{"lvl":${startLvl}}'>${translate('views.heroJourney.nodes.thStartLvl', { lvl: startLvl })}</span>
        </div>
    `;
    startDivider.appendChild(pill);
    return startDivider;
}

/**
 * Creates a Town Hall milestone divider between nodes.
 * @param {number} highestNextTH
 * @param {number} startLvlVal
 * @param {boolean} isCurrentTHDivider
 * @returns {HTMLDivElement}
 */
export function createTHBoundaryDivider(highestNextTH, startLvlVal, isCurrentTHDivider) {
    const divider = document.createElement('div');
    divider.className = `th-max-divider ${isCurrentTHDivider ? 'current-th-divider' : ''}`;
    divider.dataset.th = String(highestNextTH);
    divider.dataset.startLvl = String(startLvlVal);

    const line = document.createElement('div');
    line.className = 'th-max-line';
    divider.appendChild(line);

    const pill = document.createElement('div');
    pill.className = 'th-max-pill';

    pill.innerHTML = `
        <clashcalc-assets-image src="${getTownHallIconUrl(highestNextTH)}" alt="TH${highestNextTH}" class="th-max-img"></clashcalc-assets-image>
        <div class="th-max-pill-content">
            <span class="th-max-tag" data-i18n="views.heroJourney.nodes.thStartTag" data-i18n-args='{"th":${highestNextTH}}'>${translate('views.heroJourney.nodes.thStartTag', { th: highestNextTH })}</span>
            <span class="th-max-lvl" data-i18n="views.heroJourney.nodes.thStartLvl" data-i18n-args='{"lvl":${startLvlVal}}'>${translate('views.heroJourney.nodes.thStartLvl', { lvl: startLvlVal })}</span>
        </div>
    `;
    divider.appendChild(pill);
    return divider;
}

/**
 * Creates an end-of-track block card (True Max or Town Hall limit preview).
 * @param {Object} opts
 * @param {boolean} opts.isTrueMax
 * @param {boolean} opts.isGuest
 * @param {number} opts.thLevel
 * @param {boolean} opts.revealBeyondTH
 * @param {number} opts.nextTH
 * @param {number} opts.nextTHStartLvl
 * @param {boolean} [opts.isDedicatedPage=false]
 * @returns {HTMLDivElement}
 */
export function createTHLimitBlockCard({ isTrueMax, isGuest, thLevel, revealBeyondTH, nextTH, nextTHStartLvl, isDedicatedPage = false }) {
    const blockCard = document.createElement('div');
    const maxTH = getMaxTownHallLevel();

    if (isTrueMax || (isGuest && thLevel >= maxTH)) {
        blockCard.className = 'th-limit-block-card true-max-card';
        const actionBtnHtml = isDedicatedPage
            ? `<button class="th-limit-reveal-btn btn-active" id="hj-show-table-btn" data-i18n="views.heroJourney.page.viewTable">${translate('views.heroJourney.page.viewTable')}</button>`
            : `<button class="th-limit-reveal-btn btn-active" id="home-hj-hide-btn" data-i18n="views.heroJourney.track.hideTrack">${translate('views.heroJourney.track.hideTrack')}</button>`;

        blockCard.innerHTML = `
            <clashcalc-assets-image src="${getTownHallIconUrl(maxTH)}" alt="TH${maxTH}" class="th-limit-img"></clashcalc-assets-image>
            <div class="th-limit-text"><span data-i18n="views.heroJourney.nodes.trueMaxTitle">${translate('views.heroJourney.nodes.trueMaxTitle')}</span><br><span data-i18n="views.heroJourney.nodes.trueMaxDesc">${translate('views.heroJourney.nodes.trueMaxDesc')}</span></div>
            ${actionBtnHtml}
        `;
    } else {
        blockCard.className = 'th-limit-block-card';

        const previewBtnI18n = !revealBeyondTH ? 'views.heroJourney.nodes.preview' : 'views.heroJourney.nodes.closePreview';
        const previewBtnText = translate(previewBtnI18n);
        const previewBtnClass = !revealBeyondTH ? 'th-limit-reveal-btn' : 'th-limit-reveal-btn btn-active';
        const previewBtnHtml = `<button class="${previewBtnClass}" id="home-hj-reveal-btn" data-i18n="${previewBtnI18n}">${previewBtnText}</button>`;

        const displayNextTH = Math.min(maxTH, nextTH);
        const limitTextI18n = !revealBeyondTH ? 'views.heroJourney.track.thLimitLockedText' : 'views.heroJourney.track.thLimitUnlockedText';
        const limitTextArgs = !revealBeyondTH ? JSON.stringify({ th: displayNextTH, lvl: nextTHStartLvl }) : JSON.stringify({ th: displayNextTH });
        const limitText = translate(limitTextI18n, !revealBeyondTH ? { th: displayNextTH, lvl: nextTHStartLvl } : { th: displayNextTH });

        if (isGuest && !isDedicatedPage) {
            const hideBtnHtml = `<button class="th-limit-reveal-btn btn-active" id="home-hj-hide-btn" data-i18n="views.heroJourney.track.hideTrack">${translate('views.heroJourney.track.hideTrack')}</button>`;
            blockCard.innerHTML = `
                <clashcalc-assets-image src="${getTownHallIconUrl(displayNextTH)}" alt="TH${displayNextTH}" class="th-limit-img"></clashcalc-assets-image>
                <div class="th-limit-text" data-i18n="${limitTextI18n}" data-i18n-args='${limitTextArgs}'>${limitText}</div>
                <div class="th-limit-buttons-group">
                    ${previewBtnHtml}
                    ${hideBtnHtml}
                </div>
            `;
        } else {
            blockCard.innerHTML = `
                <clashcalc-assets-image src="${getTownHallIconUrl(displayNextTH)}" alt="TH${displayNextTH}" class="th-limit-img"></clashcalc-assets-image>
                <div class="th-limit-text" data-i18n="${limitTextI18n}" data-i18n-args='${limitTextArgs}'>${limitText}</div>
                ${previewBtnHtml}
            `;
        }
    }

    return blockCard;
}

/**
 * Renders the non-interactive synced hero levels hint strip at the bottom of the Hero Journey card.
 *
 * @param {import('../../core/types.js').AppState | any} state - Application state.
 * @param {{ isCollapsed?: boolean }} [options={}] - Display state flags.
 */
export function renderSyncedHeroLevelsHint(state, { isCollapsed = false } = {}) {
    const hintEl = typeof document !== 'undefined'
        ? document.getElementById('home-hj-synced-heroes-hint')
        : null;
    if (!hintEl) return;

    const breakdown = getHeroLevelsBreakdown(state);
    if (isCollapsed || !breakdown.isSynced || breakdown.heroes.length === 0) {
        hintEl.hidden = true;
        hintEl.replaceChildren();
        return;
    }

    const pillsHtml = breakdown.heroes.map(hero => {
        const isMaxed = hero.isMaxed;
        const fullHeroName = translate(`entities.heroes.${hero.key}`) || hero.name;
        const shortHeroName = hero.shortName || fullHeroName;
        const safeFullName = escapeHTML(fullHeroName);
        const safeShortName = escapeHTML(shortHeroName);
        const safeEmblem = escapeHTML(hero.emblem);

        return `
            <span class="hero-journey-synced-hint__pill${isMaxed ? ' is-maxed' : ''}" title="${safeFullName}: ${hero.clampedLevel}/${hero.maxForTH}">
                <clashcalc-assets-image src="${safeEmblem}" alt="${safeFullName}" size="thumbnail" class="hero-journey-synced-hint__emblem" width="16" height="16"></clashcalc-assets-image>
                <span class="hero-journey-synced-hint__pill-text">${safeShortName} ${hero.clampedLevel}<span class="hero-journey-synced-hint__cap">/${hero.maxForTH}</span></span>
            </span>
        `.trim();
    }).join('');

    const labelText = `${escapeHTML(translate('views.landing.heroLevelsShort'))}:`;
    const summaryText = breakdown.remainingToTHMax === 0
        ? escapeHTML(translate('views.landing.thMaxed', { th: breakdown.thLevel }))
        : escapeHTML(translate('views.heroJourney.widget.levelsToThMax', { count: breakdown.remainingToTHMax, th: breakdown.thLevel }));

    hintEl.classList.remove('is-stacked', 'is-header-wrapped');
    hintEl.innerHTML = `
        <span class="hero-journey-synced-hint__label">
            <clashcalc-assets-svg name="info" class="hero-journey-synced-hint__icon" height="14" width="14"></clashcalc-assets-svg>
            <span>${labelText}</span>
        </span>
        <div class="hero-journey-synced-hint__pills">${pillsHtml}</div>
        <span class="hero-journey-synced-hint__summary">${summaryText}</span>
    `.trim();
    hintEl.hidden = false;
    updateSyncedHeroHintLayout();
    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => updateSyncedHeroHintLayout());
    }
}
