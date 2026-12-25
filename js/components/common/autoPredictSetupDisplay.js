/**
 * Auto Predict Setup Modal — Pure Presentation & Live Summary Display Helpers.
 * Tier 4: Pure DOM Rendering (Zero event listeners, zero state mutations).
 */

import { FREE_WEEKLY_GLOWY, ORE_TYPES, STORAGE_LIMITS } from '../../core/constants.js';
import { eventPassData } from '../../data/incomeSources/eventPass.js';
import { getStarBonusForTownHall } from '../../data/incomeSources/starBonus.js';
import { eventTraderData, gemTraderData, getTraderMaxPacksMap, raidMedalTraderData } from '../../data/incomeSources/traders.js';
import { WAR_ORE_MAX_LIMITS, getWarOreValue } from '../../data/incomeSources/warOres.js';
import { AUTO_PREDICT_LIMITS } from '../../domain/equipment/storedOresPredictionDomain.js';
import { CLAN_WAR_DEFAULTS, calculateClanWarIncome } from '../../domain/income/clanWarIncome.js';
import { CWL_DEFAULTS, calculateCwlIncome } from '../../domain/income/cwlIncome.js';
import { calculateEventPassIncome } from '../../domain/income/eventPassIncome.js';
import { calculateEventTraderIncome } from '../../domain/income/eventTraderIncome.js';
import { calculateGemTraderIncome } from '../../domain/income/gemTraderIncome.js';
import { RAID_MEDAL_DEFAULTS, calculateRaidMedalTraderIncome } from '../../domain/income/raidMedalTraderIncome.js';
import { getTownHallIconUrl } from '../../domain/townHall/townHallSchedule.js';
import { setTranslatedText, translate } from '../../i18n/translator.js';
import { formatNumber } from '../../utils/numberFormatter.js';
import { escapeHTML } from '../../utils/stringUtils.js';

const STORED_ORE_INPUT_STEPS = Object.freeze({ shiny: 100, glowy: 10, starry: 1 });
const WAR_ORE_INPUT_STEPS = Object.freeze({ shiny: 10, glowy: 1, starry: 1 });
const PERCENT_RATE_MAX = 100;
const PERCENT_RATE_STEP = 10;

/**
 * Resolves saved Event Trader pack selections from main eventTrader or legacy nested eventPass.trader state.
 * @param {Record<string, any> | null | undefined} income
 * @returns {Record<string, number>}
 */
function resolveSavedEventTraderPacks(income) {
    const hasMainEventPacks = ORE_TYPES.some(ore => (Number(income?.eventTrader?.packs?.[ore]) || 0) > 0);
    return hasMainEventPacks ? income.eventTrader.packs : (income?.eventPass?.trader?.packs || {});
}

/**
 * Applies min/max/step/maxLength attributes dynamically from canonical domain constants.
 */
export function syncSetupInputConstraints() {
    /** @param {string} id @param {{ min?: number, max?: number, step?: number }} bounds */
    const applyBounds = (id, { min = 0, max, step }) => {
        const el = /** @type {HTMLInputElement | null} */ (document.getElementById(id));
        if (!el) return;
        el.min = String(min);
        if (max !== undefined) {
            el.max = String(max);
            el.maxLength = String(max).length;
        }
        if (step !== undefined) el.step = String(step);
    };

    for (const ore of ORE_TYPES) {
        applyBounds(`ap-setup-stored-${ore}`, { max: STORAGE_LIMITS[ore], step: STORED_ORE_INPUT_STEPS[ore] });
        applyBounds(`ap-setup-cw-${ore}`, { max: WAR_ORE_MAX_LIMITS[ore], step: WAR_ORE_INPUT_STEPS[ore] });
        applyBounds(`ap-setup-cwl-${ore}`, { max: WAR_ORE_MAX_LIMITS[ore], step: WAR_ORE_INPUT_STEPS[ore] });
    }

    applyBounds('ap-setup-cw-wars', { min: CLAN_WAR_DEFAULTS.MIN_WARS, max: CLAN_WAR_DEFAULTS.MAX_WARS });
    applyBounds('ap-setup-cw-winrate', { max: PERCENT_RATE_MAX, step: PERCENT_RATE_STEP });
    applyBounds('ap-setup-cw-drawrate', { max: PERCENT_RATE_MAX, step: PERCENT_RATE_STEP });
    applyBounds('ap-setup-cw-lossrate', { max: PERCENT_RATE_MAX });

    applyBounds('ap-setup-cwl-hits', { min: CWL_DEFAULTS.MIN_HITS, max: CWL_DEFAULTS.MAX_HITS });
    applyBounds('ap-setup-cwl-winrate', { max: PERCENT_RATE_MAX, step: PERCENT_RATE_STEP });
    applyBounds('ap-setup-cwl-drawrate', { max: PERCENT_RATE_MAX, step: PERCENT_RATE_STEP });
    applyBounds('ap-setup-cwl-lossrate', { max: PERCENT_RATE_MAX });

    applyBounds('ap-setup-raid-earned', {
        min: RAID_MEDAL_DEFAULTS.MIN_EARNED,
        max: RAID_MEDAL_DEFAULTS.MAX_EARNED,
        step: RAID_MEDAL_DEFAULTS.STEP
    });
}

/**
 * Formats an ore triple as compact inline ore-icon pills HTML for setup summary strips.
 * @param {{ shiny?: number, glowy?: number, starry?: number }} ores
 * @returns {string}
 */
function buildSummaryOrePillsHtml(ores) {
    return ORE_TYPES.map((ore) => {
        const val = Math.round(Number(ores?.[ore]) || 0);
        const alt = escapeHTML(translate(`entities.ores.${ore}`));
        return `
            <span class="auto-predict-summary-pill">
                <clashcalc-assets-image src="/assets/${ore}_ore.png" alt="${alt}" class="ore-image"></clashcalc-assets-image>
                <span>${formatNumber(val)}</span>
            </span>
        `;
    }).join('');
}

/**
 * Renders data-driven Trader offer rows (Cost · Per Pack · Packs selector · Live Ore Total).
 *
 * @param {HTMLElement | null} container - Target table container element.
 * @param {ReadonlyArray<Record<string, any>>} offers - Offer dataset from traders.js.
 * @param {string} idPrefix - Input/output element ID prefix (e.g. 'ap-setup-raid').
 * @param {string} currencyImg - Resource asset basename without extension (e.g. 'raidMedal').
 * @param {string} currencyAltKey - Translation key for currency icon alt text.
 */
function renderAutoPredictTraderRows(container, offers, idPrefix, currencyImg, currencyAltKey, sourceTitleKey, savedPacks = {}) {
    if (!container) return;
    container.replaceChildren();

    const header = document.createElement('div');
    header.className = 'auto-predict-trader-header';
    header.innerHTML = `
        <span>${escapeHTML(translate('views.equipment.cost'))}</span>
        <span>${escapeHTML(translate('views.income.ores.autoPredictPerPackColumn'))}</span>
        <span>${escapeHTML(translate('views.income.ores.autoPredictPacksColumn'))}</span>
        <span>${escapeHTML(translate('views.income.ores.short'))}</span>
    `;
    container.appendChild(header);

    const currencyAlt = escapeHTML(translate(currencyAltKey));
    const sourceTitle = translate(sourceTitleKey);

    for (const offer of offers) {
        const oreType = offer.shiny ? 'shiny' : offer.glowy ? 'glowy' : 'starry';
        const orePerPack = offer[oreType] || 0;
        const oreName = translate(`entities.ores.${oreType}`);
        const safeOreName = escapeHTML(oreName);

        const row = document.createElement('div');
        row.className = 'auto-predict-trader-row';
        row.dataset.oreType = oreType;

        const costCell = document.createElement('div');
        costCell.className = 'auto-predict-trader-row__cost';
        costCell.innerHTML = `
            <clashcalc-assets-image src="/assets/resources/${currencyImg}.png" alt="${currencyAlt}" class="ore-image" size="thumbnail"></clashcalc-assets-image>
            <span>${formatNumber(offer.cost)}</span>
        `;
        row.appendChild(costCell);

        const perPackCell = document.createElement('div');
        perPackCell.className = 'auto-predict-trader-row__pack';
        perPackCell.innerHTML = `
            <span>${formatNumber(orePerPack)}</span>
            <clashcalc-assets-image src="/assets/${oreType}_ore.png" alt="${safeOreName}" class="ore-image" size="thumbnail"></clashcalc-assets-image>
        `;
        row.appendChild(perPackCell);

        const select = document.createElement('select');
        select.id = `${idPrefix}-${oreType}`;
        select.className = 'dropdown-style auto-predict-pack-select';
        select.dataset.oreType = oreType;
        select.setAttribute('aria-label', translate('views.income.ores.autoPredictTraderPackAriaLabel', {
            source: sourceTitle,
            name: `${formatNumber(orePerPack)} ${oreName}`
        }));
        const step = Math.max(1, Number(offer.packStep) || 1);
        const maxPacks = Math.max(0, Number(offer.maxPacks) || 0);
        const optionValues = new Set([0]);
        for (let v = step; v <= maxPacks; v += step) {
            optionValues.add(v);
        }
        if (maxPacks > 0) optionValues.add(maxPacks);
        const savedVal = Math.trunc(Number(savedPacks?.[oreType]) || 0);
        if (savedVal > 0 && savedVal <= maxPacks) {
            optionValues.add(savedVal);
        }
        for (const optVal of [...optionValues].sort((a, b) => a - b)) {
            const opt = document.createElement('option');
            opt.value = String(optVal);
            opt.textContent = String(optVal);
            select.appendChild(opt);
        }
        row.appendChild(select);

        const totalCell = document.createElement('div');
        totalCell.className = 'auto-predict-trader-row__total';
        totalCell.innerHTML = `
            <span id="${idPrefix}-${oreType}-total">0</span>
            <clashcalc-assets-image src="/assets/${oreType}_ore.png" alt="${safeOreName}" class="ore-image" size="thumbnail"></clashcalc-assets-image>
        `;
        row.appendChild(totalCell);

        container.appendChild(row);
    }
}

/**
 * Renders all three Trader tables (Raid Medal, Event Trader, Gem Trader) inside the Setup Modal.
 * @param {Record<string, any>} [income={}] - Active income state for preserving custom non-step pack selections.
 */
export function renderAllAutoPredictTraderTables(income = {}) {
    renderAutoPredictTraderRows(
        document.getElementById('ap-setup-raid-rows'),
        raidMedalTraderData,
        'ap-setup-raid',
        'raidMedal',
        'views.income.ores.raidMedal',
        'views.income.raidMedalTrader.title',
        income?.raidMedals?.packs || {}
    );
    renderAutoPredictTraderRows(
        document.getElementById('ap-setup-event-rows'),
        eventTraderData,
        'ap-setup-event',
        'eventMedal',
        'views.income.eventTrader.title',
        'views.income.eventTrader.title',
        resolveSavedEventTraderPacks(income)
    );
    renderAutoPredictTraderRows(
        document.getElementById('ap-setup-gem-rows'),
        gemTraderData,
        'ap-setup-gem',
        'gem',
        'views.income.ores.gem',
        'views.income.gemTrader.title',
        income?.gems?.packs || {}
    );

    const gemFreeEl = document.getElementById('ap-setup-gem-free-glowy');
    if (gemFreeEl) {
        gemFreeEl.textContent = translate('views.income.ores.autoPredictFreeGlowyIncluded', {
            glowy: formatNumber(FREE_WEEKLY_GLOWY)
        });
    }

    const equipMetaEl = document.getElementById('ap-setup-event-equip-meta');
    if (equipMetaEl) {
        equipMetaEl.textContent = translate('views.income.ores.autoPredictIncludeEquipMeta', {
            cost: formatNumber(eventPassData.free.equipmentCost)
        });
    }

    const passSummaryEl = document.getElementById('ap-setup-event-pass-summary');
    if (passSummaryEl) {
        const extraMedals = Math.max(0, (eventPassData.event.eventMedals || 0) - (eventPassData.free.eventMedals || 0));
        passSummaryEl.textContent = translate('views.income.ores.autoPredictEventPassMedalsDelta', {
            medals: formatNumber(extraMedals)
        });
    }
}

/**
 * Renders a standard "Total | <ore pills>" summary strip for a setup section.
 * @param {HTMLElement | null} el
 * @param {string} labelKey
 * @param {{ shiny?: number, glowy?: number, starry?: number }} ores
 */
function renderOreTotalSummaryStrip(el, labelKey, ores) {
    if (!el) return;
    el.innerHTML = `
        <span class="auto-predict-summary-strip__label">${escapeHTML(translate(labelKey))}</span>
        <div class="auto-predict-summary-strip__pills">${buildSummaryOrePillsHtml(ores)}</div>
    `;
}

/**
 * Updates live calculated totals, Losses %, Event Medal budget, and Set-to-TH-Max button visibility.
 *
 * @param {Record<string, any>} draft - Current draft values read from setup modal controls.
 * @param {{ townHallLevel?: number, raidMedalsEarned?: number, bonusTrackMedals?: number, purchasedMedals?: number }} [context={}]
 */
export function updateAutoPredictSetupSummaries(draft, context = {}) {
    const th = Number(context.townHallLevel) || AUTO_PREDICT_LIMITS.MIN_TOWN_HALL;

    // 1. Clan War Losses %, Set-to-TH-Max button visibility, & monthly ore summary
    const cwLossEl = /** @type {HTMLInputElement | null} */ (document.getElementById('ap-setup-cw-lossrate'));
    if (cwLossEl) {
        cwLossEl.value = String(Math.max(0, 100 - (draft.cwWin || 0) - (draft.cwDraw || 0)));
    }
    const cwFillBtn = document.getElementById('ap-setup-cw-fill-btn');
    if (cwFillBtn) {
        cwFillBtn.hidden = ORE_TYPES.every((ore) => (Number(draft.cwOres?.[ore]) || 0) === getWarOreValue(ore, th));
    }
    const cwSummaryEl = document.getElementById('ap-setup-cw-summary');
    if (cwSummaryEl) {
        if ((draft.cwWars || 0) <= 0) {
            cwSummaryEl.innerHTML = `<span class="auto-predict-summary-strip__label">${escapeHTML(translate('views.income.ores.autoPredictSkipped'))}</span>`;
        } else {
            const cwResult = calculateClanWarIncome({
                warsPerMonth: draft.cwWars,
                winRate: draft.cwWin,
                drawRate: draft.cwDraw,
                oresPerAttack: draft.cwOres
            });
            renderOreTotalSummaryStrip(cwSummaryEl, 'views.income.ores.autoPredictEstMonthly', cwResult.monthly);
        }
    }

    // 2. CWL Losses %, Set-to-TH-Max button visibility, & per-season ore summary
    const cwlLossEl = /** @type {HTMLInputElement | null} */ (document.getElementById('ap-setup-cwl-lossrate'));
    if (cwlLossEl) {
        cwlLossEl.value = String(Math.max(0, 100 - (draft.cwlWin || 0) - (draft.cwlDraw || 0)));
    }
    const cwlFillBtn = document.getElementById('ap-setup-cwl-fill-btn');
    if (cwlFillBtn) {
        cwlFillBtn.hidden = ORE_TYPES.every((ore) => (Number(draft.cwlOres?.[ore]) || 0) === getWarOreValue(ore, th));
    }
    const cwlSummaryEl = document.getElementById('ap-setup-cwl-summary');
    if (cwlSummaryEl) {
        if ((draft.cwlHits || 0) <= 0) {
            cwlSummaryEl.innerHTML = `<span class="auto-predict-summary-strip__label">${escapeHTML(translate('views.income.ores.autoPredictSkipped'))}</span>`;
        } else {
            const cwlResult = calculateCwlIncome({
                hitsPerSeason: draft.cwlHits,
                winRate: draft.cwlWin,
                drawRate: draft.cwlDraw,
                oresPerAttack: draft.cwlOres
            });
            renderOreTotalSummaryStrip(cwlSummaryEl, 'views.income.ores.autoPredictEstPerSeason', cwlResult.monthly);
        }
    }

    // 3. Raid Medal Trader row totals + weekly ore total
    for (const offer of raidMedalTraderData) {
        const ore = offer.shiny ? 'shiny' : offer.glowy ? 'glowy' : 'starry';
        const packs = draft.raidPacks?.[ore] || 0;
        const totalEl = document.getElementById(`ap-setup-raid-${ore}-total`);
        if (totalEl) totalEl.textContent = formatNumber(packs * (offer[ore] || 0));
    }
    const earned = Math.max(0, Number(draft.raidEarned ?? context.raidMedalsEarned) || 0);
    const raidResult = calculateRaidMedalTraderIncome({ earned, packs: draft.raidPacks || {} });
    const raidEarnedLabelEl = document.getElementById('ap-setup-raid-earned-label');
    if (raidEarnedLabelEl) {
        raidEarnedLabelEl.classList.toggle('is-over-budget', (raidResult.cost || 0) > earned);
    }
    renderOreTotalSummaryStrip(document.getElementById('ap-setup-raid-summary'), 'views.income.totalLabel', raidResult.weekly);

    // 4. Event Trader row totals, medal budget header, & combined Event Pass + Trader ore total
    const isPaidPass = Boolean(draft.eventPass);
    for (const offer of eventTraderData) {
        const ore = offer.shiny ? 'shiny' : offer.glowy ? 'glowy' : 'starry';
        const packs = draft.eventPacks?.[ore] || 0;
        const totalEl = document.getElementById(`ap-setup-event-${ore}-total`);
        if (totalEl) totalEl.textContent = formatNumber(packs * (offer[ore] || 0));
    }

    const passIncome = calculateEventPassIncome({
        eventPass: isPaidPass,
        includeEquipment: Boolean(draft.includeEquipment),
        bonusTrackMedals: Number(context.bonusTrackMedals) || 0,
        purchasedMedals: Number(context.purchasedMedals) || 0
    });
    const available = passIncome.availableMedals || 0;
    const traderResult = calculateEventTraderIncome({ packs: draft.eventPacks || {} }, available);
    const remaining = traderResult.remaining ?? available;

    const eventBudgetEl = document.getElementById('ap-setup-event-medals-budget');
    if (eventBudgetEl) {
        eventBudgetEl.classList.toggle('negative-medals', remaining < 0);
        eventBudgetEl.innerHTML = `
            <clashcalc-assets-image src="/assets/resources/eventMedal.png" alt="${escapeHTML(translate('views.income.eventTrader.title'))}" class="ore-image" size="thumbnail"></clashcalc-assets-image>
            <span>${escapeHTML(translate('views.income.ores.autoPredictEventMedalsBudget', {
                remaining: formatNumber(remaining),
                available: formatNumber(available)
            }))}</span>
        `;
    }

    const eventCombinedOres = ORE_TYPES.reduce((acc, ore) => {
        acc[ore] = (passIncome.perEvent?.[ore] || 0) + (traderResult.perEvent?.[ore] || 0);
        return acc;
    }, {});
    renderOreTotalSummaryStrip(document.getElementById('ap-setup-event-summary'), 'views.income.totalLabel', eventCombinedOres);

    // 5. Gem Trader row totals (packs * per-pack) + weekly ore total (includes free weekly glowy)
    for (const offer of gemTraderData) {
        const ore = offer.shiny ? 'shiny' : offer.glowy ? 'glowy' : 'starry';
        const packs = draft.gemPacks?.[ore] || 0;
        const totalEl = document.getElementById(`ap-setup-gem-${ore}-total`);
        if (totalEl) {
            totalEl.textContent = formatNumber(packs * (offer[ore] || 0));
        }
    }
    const gemResult = calculateGemTraderIncome({ packs: draft.gemPacks || {} });
    renderOreTotalSummaryStrip(document.getElementById('ap-setup-gem-summary'), 'views.income.totalLabel', gemResult.weekly);
}

/**
 * Renders or clears the inline validation error banner inside the setup modal.
 * @param {string} message
 */
export function setSetupError(message) {
    const errorEl = document.getElementById('auto-predict-setup-error');
    if (!errorEl) return;
    if (!message) {
        errorEl.hidden = true;
        errorEl.replaceChildren();
        return;
    }
    errorEl.hidden = false;
    errorEl.innerHTML = `
        <div class="app-message-box-content">
            <div class="app-message-box-item">
                <clashcalc-assets-svg name="warning" class="banner-icon"></clashcalc-assets-svg>
                <span class="banner-text">${escapeHTML(message)}</span>
            </div>
        </div>
    `;
}

/**
 * Clears input-error highlight classes from Stored Ores, Clan War, and CWL inputs.
 */
export function clearSetupFieldHighlights() {
    const ids = [
        ...['stored', 'cw', 'cwl'].flatMap(prefix => ORE_TYPES.map(ore => `ap-setup-${prefix}-${ore}`)),
        'ap-setup-cw-wars', 'ap-setup-cw-winrate', 'ap-setup-cw-drawrate',
        'ap-setup-cwl-hits', 'ap-setup-cwl-winrate', 'ap-setup-cwl-drawrate',
        'ap-setup-raid-earned'
    ];
    for (const id of ids) {
        const el = document.getElementById(id);
        el?.classList.remove('input-error');
        el?.removeAttribute('aria-invalid');
    }
}

/**
 * Marks a list of setup input element IDs with invalid styling and accessibility state.
 * @param {string[]} elementIds
 */
export function markInvalidSetupFields(elementIds) {
    for (const id of elementIds) {
        const el = document.getElementById(id);
        el?.classList.add('input-error');
        el?.setAttribute('aria-invalid', 'true');
    }
}

/**
 * Updates stored-ores requirement hint, clears error rings when valid, and syncs save button disabled state.
 * @param {boolean} hasOres
 */
export function syncStoredOresReadinessDisplay(hasOres) {
    const hintEl = document.getElementById('ap-setup-zero-ores-hint');
    if (hintEl) hintEl.hidden = hasOres;

    const saveBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('save-auto-predict-setup-btn'));
    if (saveBtn) saveBtn.disabled = !hasOres;

    if (hasOres) {
        for (const ore of ORE_TYPES) {
            const el = document.getElementById(`ap-setup-stored-${ore}`);
            el?.classList.remove('input-error');
            el?.removeAttribute('aria-invalid');
        }
    }
}

/**
 * Ensures a `<select>` contains `value` as a sorted numeric option if absent, then assigns it.
 * @param {HTMLSelectElement} selectEl
 * @param {number} value
 */
function assignSelectNumericOption(selectEl, value) {
    const targetStr = String(value);
    const hasOption = Array.from(selectEl.options).some(opt => opt.value === targetStr);
    if (!hasOption) {
        const opt = document.createElement('option');
        opt.value = targetStr;
        opt.textContent = targetStr;
        const insertBefore = Array.from(selectEl.options).find(o => Number(o.value) > value) || null;
        selectEl.insertBefore(opt, insertBefore);
    }
    selectEl.value = targetStr;
}

/**
 * Populates all fields in the Auto Predict setup modal from active player state & pending overrides.
 * @param {{ th: number, isEditMode: boolean, stored: { shiny: number, glowy: number, starry: number }, income: Record<string, any> }} params
 */
export function populateAutoPredictSetupForm({ th, isEditMode, stored, income }) {
    const setVal = (id, val) => {
        const el = /** @type {HTMLInputElement | HTMLSelectElement | null} */ (document.getElementById(id));
        if (!el) return;
        if (el.tagName === 'SELECT') {
            assignSelectNumericOption(/** @type {HTMLSelectElement} */ (el), Number(val) || 0);
        } else {
            el.value = String(val);
        }
    };
    const setChecked = (id, checked) => {
        const el = /** @type {HTMLInputElement | null} */ (document.getElementById(id));
        if (el) el.checked = Boolean(checked);
    };

    for (const ore of ORE_TYPES) {
        setVal(`ap-setup-stored-${ore}`, Math.min(STORAGE_LIMITS[ore], Math.max(0, Math.trunc(Number(stored[ore]) || 0))));
    }

    const sb = getStarBonusForTownHall(th);
    const sbThIconEl = document.getElementById('ap-setup-star-bonus-th-icon');
    if (sbThIconEl) {
        const iconSrc = getTownHallIconUrl(th, { rootRelative: true });
        if (sbThIconEl.getAttribute('src') !== iconSrc) sbThIconEl.setAttribute('src', iconSrc);
        const thText = translate('views.equipment.thShort', { level: th });
        sbThIconEl.setAttribute('alt', thText);
        sbThIconEl.setAttribute('data-i18n-alt', 'views.equipment.thShort');
        sbThIconEl.setAttribute('data-i18n-alt-args', JSON.stringify({ level: th }));
    }
    for (const ore of ORE_TYPES) {
        const pillEl = document.getElementById(`ap-setup-sb-${ore}`);
        if (pillEl) pillEl.textContent = formatNumber(sb[ore] || 0);
    }

    const cw = income?.clanWar || {};
    const cwOres = cw.oresPerAttack || {};
    setVal('ap-setup-cw-wars', cw.warsPerMonth ?? CLAN_WAR_DEFAULTS.WARS_PER_MONTH);
    setVal('ap-setup-cw-winrate', cw.winRate ?? CLAN_WAR_DEFAULTS.RECOMMENDED_WIN_RATE);
    setVal('ap-setup-cw-drawrate', cw.drawRate ?? CLAN_WAR_DEFAULTS.DRAW_RATE);
    for (const ore of ORE_TYPES) {
        const savedOre = Number(cwOres[ore]) || 0;
        setVal(`ap-setup-cw-${ore}`, savedOre > 0 ? savedOre : getWarOreValue(ore, th));
    }

    const cwl = income?.cwl || {};
    const cwlOres = cwl.oresPerAttack || {};
    setVal('ap-setup-cwl-hits', cwl.hitsPerSeason ?? CWL_DEFAULTS.HITS_PER_SEASON);
    setVal('ap-setup-cwl-winrate', cwl.winRate ?? CWL_DEFAULTS.WIN_RATE);
    setVal('ap-setup-cwl-drawrate', cwl.drawRate ?? CWL_DEFAULTS.DRAW_RATE);
    for (const ore of ORE_TYPES) {
        const savedOre = Number(cwlOres[ore]) || 0;
        setVal(`ap-setup-cwl-${ore}`, savedOre > 0 ? savedOre : getWarOreValue(ore, th));
    }

    setVal('ap-setup-raid-earned', Math.min(
        RAID_MEDAL_DEFAULTS.MAX_EARNED,
        Math.max(RAID_MEDAL_DEFAULTS.MIN_EARNED, Number(income?.raidMedals?.earned ?? RAID_MEDAL_DEFAULTS.DEFAULT_EARNED) || 0)
    ));
    const raidMax = getTraderMaxPacksMap(raidMedalTraderData);
    for (const ore of ORE_TYPES) {
        setVal(`ap-setup-raid-${ore}`, Math.min(raidMax[ore], Math.max(0, Number(income?.raidMedals?.packs?.[ore]) || 0)));
    }

    setChecked('ap-setup-event-pass-switch', income?.eventPass?.eventPass);
    setChecked('ap-setup-event-include-equip-switch', income?.eventPass?.includeEquipment);
    const evPacks = resolveSavedEventTraderPacks(income);
    const evMax = getTraderMaxPacksMap(eventTraderData);
    for (const ore of ORE_TYPES) setVal(`ap-setup-event-${ore}`, Math.min(evMax[ore], Math.max(0, Number(evPacks[ore]) || 0)));

    const gemMax = getTraderMaxPacksMap(gemTraderData);
    for (const ore of ORE_TYPES) setVal(`ap-setup-gem-${ore}`, Math.min(gemMax[ore], Math.max(0, Number(income?.gems?.packs?.[ore]) || 0)));

    const prospector = income?.prospector || {};
    setChecked('ap-setup-prospector-assisted-switch', Boolean(prospector.goldPass && prospector.assistedConversion !== false));

    const detailsEl = /** @type {HTMLDetailsElement | null} */ (document.getElementById('auto-predict-more-sources'));
    if (detailsEl) detailsEl.open = false;

    const saveBtn = document.getElementById('save-auto-predict-setup-btn');
    if (saveBtn) {
        setTranslatedText(saveBtn, isEditMode ? 'actions.save' : 'views.income.ores.autoPredictEnableAction');
    }
}

/**
 * Serializes form input and switch states inside the Setup modal body for unsaved-change comparison.
 * @param {HTMLElement} modal
 * @returns {string}
 */
export function captureSetupFormSnapshot(modal) {
    const controls = modal.querySelectorAll('.auto-predict-setup-body input, .auto-predict-setup-body select');
    return Array.from(controls).map((el) => {
        const input = /** @type {HTMLInputElement | HTMLSelectElement} */ (el);
        return input.type === 'checkbox'
            ? `${input.id}:${/** @type {HTMLInputElement} */ (input).checked}`
            : `${input.id}:${input.value}`;
    }).join('|');
}
