/**
 * Auto Predict Setup & Configuration Modal Controller.
 * Tier 4: Modal Inputs & State Transaction Coordinator.
 */

import { ORE_TYPES, STORAGE_LIMITS } from '../../core/constants.js';
import { state } from '../../core/state.js';
import { handleStateUpdate } from '../../core/stateManager.js';
import { eventTraderData, gemTraderData, getTraderMaxPacksMap, raidMedalTraderData } from '../../data/incomeSources/traders.js';
import { WAR_ORE_MAX_LIMITS, getWarOreValue } from '../../data/incomeSources/warOres.js';
import { CLAN_WAR_DEFAULTS } from '../../domain/income/clanWarIncome.js';
import { CWL_DEFAULTS } from '../../domain/income/cwlIncome.js';
import { RAID_MEDAL_DEFAULTS } from '../../domain/income/raidMedalTraderIncome.js';
import {
    AUTO_PREDICT_LIMITS,
    createInitialAutoPredictState,
    evaluateAutoPredictEligibility,
    validateAutoPredictConfig
} from '../../domain/equipment/storedOresPredictionDomain.js';
import { translate } from '../../i18n/translator.js';
import { showConfirm } from '../../ui/noticeModal.js';
import { autoPlaceIncomeChipsForRange } from '../../utils/autoPlaceChips.js';
import { getMaxDate, getMinDate } from '../../utils/dateUtils.js';
import { registerInputPopover } from '../../utils/inputPopoverProvider.js';
import { addValidation } from '../../utils/inputValidator.js';
import { closeModalAnimated, openModal } from '../../utils/modalHistoryManager.js';
import {
    ensureClanWarStatsSynced,
    getClanWarPopoverStats,
    getClanWarRecommendedLabel
} from '../income/clanWarInputs.js';
import {
    ensureCwlStatsSynced,
    getCwlPopoverStats,
    getCwlRecommendedLabel
} from '../income/cwlInputs.js';
import {
    captureSetupFormSnapshot,
    clearSetupFieldHighlights,
    markInvalidSetupFields,
    populateAutoPredictSetupForm,
    renderAllAutoPredictTraderTables,
    setSetupError,
    syncSetupInputConstraints,
    syncStoredOresReadinessDisplay,
    updateAutoPredictSetupSummaries
} from './autoPredictSetupDisplay.js';
import { buildStorageInputPopoverOptions, syncStoredOreInputBounds } from './storageControlsHelper.js';

const boundSetupModals = new WeakSet();

/** @type {{ onConfirm?: (() => void) | null, onCancel?: (() => void) | null, initialSnapshot?: string, settled: boolean }} */
let activeSession = { onConfirm: null, onCancel: null, initialSnapshot: '', settled: true };

const isSetupFormDirty = (modal) => (
    !activeSession.settled && captureSetupFormSnapshot(modal) !== activeSession.initialSnapshot
);

const getInput = (id) => /** @type {HTMLInputElement | null} */ (document.getElementById(id));
const getSelect = (id) => /** @type {HTMLSelectElement | null} */ (document.getElementById(id));

/**
 * Parses an integer input or select value clamped within [min, max].
 * @param {HTMLInputElement | HTMLSelectElement | null} el
 * @param {number} min
 * @param {number} max
 * @param {number} [fallback=0]
 * @returns {number}
 */
function readClampedInt(el, min, max, fallback = 0) {
    if (!el || el.value.trim() === '') return fallback;
    const num = Math.trunc(Number(el.value));
    if (!Number.isFinite(num)) return fallback;
    return Math.min(Math.max(num, min), max);
}

/**
 * Checks whether at least one Blacksmith stored ore input is a valid positive integer (no negatives).
 * @returns {boolean}
 */
function hasNonZeroBlacksmithOres() {
    let total = 0;
    for (const ore of ORE_TYPES) {
        const el = getInput(`ap-setup-stored-${ore}`);
        const raw = el ? el.value.trim() : '';
        const val = raw === '' ? 0 : Number(raw);
        if (!Number.isFinite(val) || val < 0) return false;
        total += Math.trunc(val);
    }
    return total > 0;
}

const getActiveTH = () => Number(state.playerProfile?.townHallLevel) || AUTO_PREDICT_LIMITS.MIN_TOWN_HALL;

const syncStoredOresReadiness = () => syncStoredOresReadinessDisplay(hasNonZeroBlacksmithOres());

/**
 * Collects current draft income settings from the setup modal DOM for live preview and persistence.
 */
function collectDraftValues() {
    const raidMax = getTraderMaxPacksMap(raidMedalTraderData);
    const eventMax = getTraderMaxPacksMap(eventTraderData);
    const gemMax = getTraderMaxPacksMap(gemTraderData);

    const cwWin = readClampedInt(getInput('ap-setup-cw-winrate'), 0, 100, 0);
    const cwDraw = Math.min(readClampedInt(getInput('ap-setup-cw-drawrate'), 0, 100, 0), Math.max(0, 100 - cwWin));
    const cwlWin = readClampedInt(getInput('ap-setup-cwl-winrate'), 0, 100, 0);
    const cwlDraw = Math.min(readClampedInt(getInput('ap-setup-cwl-drawrate'), 0, 100, 0), Math.max(0, 100 - cwlWin));

    return {
        cwWars: readClampedInt(getInput('ap-setup-cw-wars'), CLAN_WAR_DEFAULTS.MIN_WARS, CLAN_WAR_DEFAULTS.MAX_WARS, 0),
        cwWin,
        cwDraw,
        cwOres: {
            shiny: readClampedInt(getInput('ap-setup-cw-shiny'), 0, WAR_ORE_MAX_LIMITS.shiny, 0),
            glowy: readClampedInt(getInput('ap-setup-cw-glowy'), 0, WAR_ORE_MAX_LIMITS.glowy, 0),
            starry: readClampedInt(getInput('ap-setup-cw-starry'), 0, WAR_ORE_MAX_LIMITS.starry, 0)
        },
        cwlHits: readClampedInt(getInput('ap-setup-cwl-hits'), CWL_DEFAULTS.MIN_HITS, CWL_DEFAULTS.MAX_HITS, 0),
        cwlWin,
        cwlDraw,
        cwlOres: {
            shiny: readClampedInt(getInput('ap-setup-cwl-shiny'), 0, WAR_ORE_MAX_LIMITS.shiny, 0),
            glowy: readClampedInt(getInput('ap-setup-cwl-glowy'), 0, WAR_ORE_MAX_LIMITS.glowy, 0),
            starry: readClampedInt(getInput('ap-setup-cwl-starry'), 0, WAR_ORE_MAX_LIMITS.starry, 0)
        },
        raidEarned: readClampedInt(
            getInput('ap-setup-raid-earned'),
            RAID_MEDAL_DEFAULTS.MIN_EARNED,
            RAID_MEDAL_DEFAULTS.MAX_EARNED,
            0
        ),
        raidPacks: {
            shiny: readClampedInt(getSelect('ap-setup-raid-shiny'), 0, raidMax.shiny, 0),
            glowy: readClampedInt(getSelect('ap-setup-raid-glowy'), 0, raidMax.glowy, 0),
            starry: readClampedInt(getSelect('ap-setup-raid-starry'), 0, raidMax.starry, 0)
        },
        eventPass: Boolean(getInput('ap-setup-event-pass-switch')?.checked),
        includeEquipment: Boolean(getInput('ap-setup-event-include-equip-switch')?.checked),
        eventPacks: {
            shiny: readClampedInt(getSelect('ap-setup-event-shiny'), 0, eventMax.shiny, 0),
            glowy: readClampedInt(getSelect('ap-setup-event-glowy'), 0, eventMax.glowy, 0),
            starry: readClampedInt(getSelect('ap-setup-event-starry'), 0, eventMax.starry, 0)
        },
        gemPacks: {
            shiny: readClampedInt(getSelect('ap-setup-gem-shiny'), 0, gemMax.shiny, 0),
            glowy: readClampedInt(getSelect('ap-setup-gem-glowy'), 0, gemMax.glowy, 0),
            starry: readClampedInt(getSelect('ap-setup-gem-starry'), 0, gemMax.starry, 0)
        },
        prospectorAssisted: Boolean(getInput('ap-setup-prospector-assisted-switch')?.checked)
    };
}

function refreshSetupSummaries() {
    updateAutoPredictSetupSummaries(collectDraftValues(), {
        townHallLevel: getActiveTH(),
        raidMedalsEarned: Number(state.income?.raidMedals?.earned) || 0,
        bonusTrackMedals: Number(state.income?.eventPass?.bonusTrackMedals) || 0,
        purchasedMedals: Number(state.income?.eventPass?.purchasedMedals) || 0
    });
}

function fillRecommendedWarYields(prefix, thLevel) {
    for (const ore of ORE_TYPES) {
        const el = getInput(`ap-setup-${prefix}-${ore}`);
        if (!el) continue;
        const rec = getWarOreValue(ore, thLevel);
        el.value = String(rec);
        el.dataset.lastValidValue = String(rec);
        el.classList.remove('input-error');
        el.removeAttribute('aria-invalid');
    }
    setSetupError('');
    refreshSetupSummaries();
}

function syncPairedWarRates(prefix, changedField) {
    const winEl = getInput(`ap-setup-${prefix}-winrate`);
    const drawEl = getInput(`ap-setup-${prefix}-drawrate`);
    if (!winEl || !drawEl) return;

    const winVal = readClampedInt(winEl, 0, 100, 0);
    const drawVal = readClampedInt(drawEl, 0, 100, 0);
    if (winVal + drawVal > 100) {
        if (changedField === 'winrate') drawEl.value = String(Math.max(0, 100 - winVal));
        else winEl.value = String(Math.max(0, 100 - drawVal));
    }
    refreshSetupSummaries();
}

function bindWarAndCwlPopovers() {
    const getTH = getActiveTH;
    const rateConfigs = [
        {
            id: 'ap-setup-cw-wars',
            min: CLAN_WAR_DEFAULTS.MIN_WARS,
            max: CLAN_WAR_DEFAULTS.MAX_WARS,
            recommended: () => CLAN_WAR_DEFAULTS.WARS_PER_MONTH,
            recommendedLabel: () => translate('validation.recommended'),
            hideRecommendedIfHigher: true,
            titleKey: 'views.income.clanWar.warsPerMonth'
        },
        {
            id: 'ap-setup-cw-winrate',
            min: 0,
            max: 100,
            showRange: true,
            recommended: () => getClanWarPopoverStats().winRate,
            recommendedLabel: getClanWarRecommendedLabel,
            titleKey: 'views.income.winRatePct'
        },
        {
            id: 'ap-setup-cw-drawrate',
            min: 0,
            max: 100,
            showRange: true,
            recommended: () => getClanWarPopoverStats().drawRate,
            recommendedLabel: getClanWarRecommendedLabel,
            titleKey: 'views.income.drawRatePct'
        },
        {
            id: 'ap-setup-cwl-hits',
            min: CWL_DEFAULTS.MIN_HITS,
            max: CWL_DEFAULTS.MAX_HITS,
            recommended: () => getCwlPopoverStats().hitsCount,
            recommendedLabel: getCwlRecommendedLabel,
            titleKey: 'views.income.cwl.hitsPerSeason'
        },
        {
            id: 'ap-setup-cwl-winrate',
            min: 0,
            max: 100,
            showRange: true,
            recommended: () => getCwlPopoverStats().winRate,
            recommendedLabel: getCwlRecommendedLabel,
            titleKey: 'views.income.winRatePct'
        },
        {
            id: 'ap-setup-cwl-drawrate',
            min: 0,
            max: 100,
            showRange: true,
            recommended: () => getCwlPopoverStats().drawRate,
            recommendedLabel: getCwlRecommendedLabel,
            titleKey: 'views.income.drawRatePct'
        }
    ];
    for (const cfg of rateConfigs) {
        const el = getInput(cfg.id);
        if (!el) continue;
        addValidation(el, { inputName: translate(cfg.titleKey) });
        registerInputPopover(el, {
            title: () => translate(cfg.titleKey),
            min: cfg.min,
            max: cfg.max,
            showRange: Boolean(cfg.showRange),
            showRecommended: true,
            recommended: cfg.recommended,
            recommendedLabel: cfg.recommendedLabel,
            hideRecommendedIfHigher: Boolean(cfg.hideRecommendedIfHigher),
            clickToFill: { min: true, max: true, recommended: true }
        });
    }

    for (const prefix of ['cw', 'cwl']) {
        for (const ore of ORE_TYPES) {
            const el = getInput(`ap-setup-${prefix}-${ore}`);
            if (!el) continue;
            addValidation(el, { inputName: translate(`entities.ores.${ore}`) });
            registerInputPopover(el, {
                title: () => translate(`entities.ores.${ore}`),
                min: 0,
                max: WAR_ORE_MAX_LIMITS[ore],
                showRecommended: () => getWarOreValue(ore, getTH()) > 0,
                recommended: () => getWarOreValue(ore, getTH()),
                recommendedLabel: () => translate('views.equipment.thShort', { level: getTH() }),
                clickToFill: { max: true, recommended: true }
            });
        }
    }
}

/**
 * Validates setup form inputs; reports first blocking validation error into the banner & returns boolean.
 * @param {number} th
 * @returns {boolean}
 */
function validateAndShowSetupErrors(th) {
    const rawConfig = {
        storedOres: {
            shiny: getInput('ap-setup-stored-shiny')?.value ?? '',
            glowy: getInput('ap-setup-stored-glowy')?.value ?? '',
            starry: getInput('ap-setup-stored-starry')?.value ?? ''
        },
        clanWar: {
            warsPerMonth: getInput('ap-setup-cw-wars')?.value ?? '',
            winRate: getInput('ap-setup-cw-winrate')?.value ?? '',
            drawRate: getInput('ap-setup-cw-drawrate')?.value ?? '',
            oresPerAttack: {
                shiny: getInput('ap-setup-cw-shiny')?.value ?? '',
                glowy: getInput('ap-setup-cw-glowy')?.value ?? '',
                starry: getInput('ap-setup-cw-starry')?.value ?? ''
            }
        },
        cwl: {
            hitsPerSeason: getInput('ap-setup-cwl-hits')?.value ?? '',
            winRate: getInput('ap-setup-cwl-winrate')?.value ?? '',
            drawRate: getInput('ap-setup-cwl-drawrate')?.value ?? '',
            oresPerAttack: {
                shiny: getInput('ap-setup-cwl-shiny')?.value ?? '',
                glowy: getInput('ap-setup-cwl-glowy')?.value ?? '',
                starry: getInput('ap-setup-cwl-starry')?.value ?? ''
            }
        }
    };

    const validation = validateAutoPredictConfig(rawConfig, th, false);
    if (validation.valid) return true;

    if (validation.errors.includes('storedOresExceeded')) {
        markInvalidSetupFields(validation.invalidStoredOres.map((ore) => `ap-setup-stored-${ore}`));
        setSetupError(translate('views.income.ores.autoPredictStoredOresExceeded'));
        getInput(`ap-setup-stored-${validation.invalidStoredOres[0] || 'shiny'}`)?.focus();
    } else if (validation.errors.includes('storedOresRequired')) {
        markInvalidSetupFields(ORE_TYPES.map((ore) => `ap-setup-stored-${ore}`));
        setSetupError(translate('views.income.ores.autoPredictZeroOresHint'));
        syncStoredOresReadiness();
        getInput('ap-setup-stored-shiny')?.focus();
    } else if (validation.errors.includes('clanWarYieldsRequired')) {
        markInvalidSetupFields(validation.missingWarOres.map((ore) => `ap-setup-cw-${ore}`));
        setSetupError(translate('views.income.ores.autoPredictWarYieldsRequired'));
        getInput(`ap-setup-cw-${validation.missingWarOres[0]}`)?.focus();
    } else if (validation.errors.includes('invalidClanWarCount')) {
        markInvalidSetupFields(['ap-setup-cw-wars']);
        setSetupError(translate('views.income.ores.autoPredictConfigInvalid'));
        getInput('ap-setup-cw-wars')?.focus();
    } else if (validation.errors.includes('invalidClanWarRates')) {
        markInvalidSetupFields(['ap-setup-cw-winrate', 'ap-setup-cw-drawrate']);
        setSetupError(translate('views.income.ores.autoPredictRatesInvalid'));
        getInput('ap-setup-cw-winrate')?.focus();
    } else if (validation.errors.includes('invalidCwlHits')) {
        markInvalidSetupFields(['ap-setup-cwl-hits']);
        setSetupError(translate('views.income.ores.autoPredictConfigInvalid'));
        getInput('ap-setup-cwl-hits')?.focus();
    } else if (validation.errors.includes('invalidCwlRates')) {
        markInvalidSetupFields(['ap-setup-cwl-winrate', 'ap-setup-cwl-drawrate']);
        setSetupError(translate('views.income.ores.autoPredictRatesInvalid'));
        getInput('ap-setup-cwl-winrate')?.focus();
    } else if (validation.errors.includes('cwlYieldsInvalid')) {
        markInvalidSetupFields(ORE_TYPES.map((ore) => `ap-setup-cwl-${ore}`));
        setSetupError(translate('views.income.ores.autoPredictCwlYieldsInvalid'));
        getInput('ap-setup-cwl-shiny')?.focus();
    } else {
        setSetupError(translate('views.income.ores.autoPredictConfigInvalid'));
    }
    return false;
}

/**
 * Persists validated Auto Predict settings and income configuration atomically in one transaction.
 */
function commitSetupState() {
    const draft = collectDraftValues();
    const shinyVal = readClampedInt(getInput('ap-setup-stored-shiny'), 0, STORAGE_LIMITS.shiny, 0);
    const glowyVal = readClampedInt(getInput('ap-setup-stored-glowy'), 0, STORAGE_LIMITS.glowy, 0);
    const starryVal = readClampedInt(getInput('ap-setup-stored-starry'), 0, STORAGE_LIMITS.starry, 0);
    const now = Date.now();

    handleStateUpdate(() => {
        if (!state.storedOres) state.storedOres = {};
        state.storedOres.shiny = shinyVal;
        state.storedOres.glowy = glowyVal;
        state.storedOres.starry = starryVal;
        state.storedOres.allowOverflow = false;
        state.storedOres.autoPredict = true;
        state.storedOres.autoPredictState = createInitialAutoPredictState(state.playerProfile, now);
        if (!state.storedOres.lastUpdated || state.storedOres.lastUpdated <= now) {
            state.storedOres.lastUpdated = now;
        }

        if (!state.income) state.income = {};

        if (!state.income.clanWar) state.income.clanWar = {};
        state.income.clanWar.enabled = draft.cwWars > 0;
        state.income.clanWar.warsPerMonth = draft.cwWars;
        state.income.clanWar.winRate = draft.cwWin;
        state.income.clanWar.drawRate = draft.cwDraw;
        state.income.clanWar.oresPerAttack = { ...draft.cwOres };

        if (!state.income.cwl) state.income.cwl = {};
        state.income.cwl.enabled = draft.cwlHits > 0;
        state.income.cwl.hitsPerSeason = draft.cwlHits;
        state.income.cwl.attacksPerEvent = draft.cwlHits;
        state.income.cwl.winRate = draft.cwlWin;
        state.income.cwl.drawRate = draft.cwlDraw;
        state.income.cwl.oresPerAttack = { ...draft.cwlOres };

        if (!state.income.raidMedals) state.income.raidMedals = { earned: RAID_MEDAL_DEFAULTS.DEFAULT_EARNED, packs: {} };
        state.income.raidMedals.earned = draft.raidEarned;
        state.income.raidMedals.enabled = (draft.raidPacks.shiny + draft.raidPacks.glowy + draft.raidPacks.starry) > 0;
        state.income.raidMedals.packs = { ...draft.raidPacks };

        if (!state.income.eventPass) state.income.eventPass = {};
        state.income.eventPass.enabled = draft.eventPass;
        state.income.eventPass.eventPass = draft.eventPass;
        state.income.eventPass.includeEquipment = draft.includeEquipment;
        const hasEventPacks = (draft.eventPacks.shiny + draft.eventPacks.glowy + draft.eventPacks.starry) > 0;
        if (!state.income.eventPass.trader) state.income.eventPass.trader = { packs: {} };
        state.income.eventPass.trader.enabled = hasEventPacks;
        state.income.eventPass.trader.packs = { ...draft.eventPacks };
        if (!state.income.eventTrader) state.income.eventTrader = { packs: {} };
        state.income.eventTrader.enabled = hasEventPacks;
        state.income.eventTrader.packs = { ...draft.eventPacks };

        if (!state.income.gems) state.income.gems = { packs: {} };
        state.income.gems.enabled = (draft.gemPacks.shiny + draft.gemPacks.glowy + draft.gemPacks.starry) > 0;
        state.income.gems.packs = { ...draft.gemPacks };

        if (!state.income.prospector) state.income.prospector = { fromOre: 'shiny', toOre: 'glowy' };
        if (draft.prospectorAssisted) {
            state.income.prospector.goldPass = true;
            state.income.prospector.assistedConversion = true;
        } else {
            const hadManualConfig = Boolean(state.income.prospector.goldPass && state.income.prospector.assistedConversion === false);
            if (!hadManualConfig) {
                state.income.prospector.goldPass = false;
            }
        }
    });
}

/**
 * Disables Auto Predict cleanly for the active player while preserving current stored ore values.
 */
export function disableAutoPredict() {
    handleStateUpdate(() => {
        if (!state.storedOres) state.storedOres = { shiny: 0, glowy: 0, starry: 0 };
        state.storedOres.autoPredict = false;
        delete state.storedOres.autoPredictState;
    });
    document.dispatchEvent(new CustomEvent('priorityListUpdated'));
}

function initializeAutoPredictSetupModal() {
    const modal = document.getElementById('auto-predict-setup-modal');
    if (!modal || boundSetupModals.has(modal)) return;
    boundSetupModals.add(modal);

    syncSetupInputConstraints();

    for (const ore of ORE_TYPES) {
        const typedInput = getInput(`ap-setup-stored-${ore}`);
        if (!typedInput) continue;
        addValidation(typedInput, { inputName: translate(`entities.ores.${ore}`) });
        registerInputPopover(typedInput, buildStorageInputPopoverOptions(ore, () => false));
        typedInput.addEventListener('input', syncStoredOresReadiness);
        typedInput.addEventListener('change', syncStoredOresReadiness);
    }

    bindWarAndCwlPopovers();

    document.getElementById('ap-setup-cw-fill-btn')?.addEventListener('click', () => {
        fillRecommendedWarYields('cw', getActiveTH());
    });
    document.getElementById('ap-setup-cwl-fill-btn')?.addEventListener('click', () => {
        fillRecommendedWarYields('cwl', getActiveTH());
    });

    getInput('ap-setup-cw-winrate')?.addEventListener('change', () => syncPairedWarRates('cw', 'winrate'));
    getInput('ap-setup-cw-drawrate')?.addEventListener('change', () => syncPairedWarRates('cw', 'drawrate'));
    getInput('ap-setup-cwl-winrate')?.addEventListener('change', () => syncPairedWarRates('cwl', 'winrate'));
    getInput('ap-setup-cwl-drawrate')?.addEventListener('change', () => syncPairedWarRates('cwl', 'drawrate'));

    const raidEarnedInput = getInput('ap-setup-raid-earned');
    if (raidEarnedInput) {
        addValidation(raidEarnedInput, { inputName: translate('views.income.ores.raidMedal') });
        registerInputPopover(raidEarnedInput, {
            title: () => translate('views.income.ores.raidMedal'),
            min: RAID_MEDAL_DEFAULTS.MIN_EARNED,
            max: RAID_MEDAL_DEFAULTS.MAX_EARNED,
            showRecommended: false,
            clickToFill: { max: true }
        });
    }

    const bodyEl = modal.querySelector('.auto-predict-setup-body');
    bodyEl?.addEventListener('input', refreshSetupSummaries);
    bodyEl?.addEventListener('change', refreshSetupSummaries);

    const handleDismiss = () => closeModalAnimated(modal);
    document.getElementById('cancel-auto-predict-setup-btn')?.addEventListener('click', handleDismiss);

    const settleCancel = () => {
        if (!activeSession.settled) {
            const cancelCb = activeSession.onCancel;
            activeSession = { onConfirm: null, onCancel: null, initialSnapshot: '', settled: true };
            cancelCb?.();
        }
    };
    modal.addEventListener('modalClosed', settleCancel);
    modal.addEventListener('close', settleCancel);

    document.getElementById('save-auto-predict-setup-btn')?.addEventListener('click', () => {
        const eligibility = evaluateAutoPredictEligibility(state);
        if (!eligibility.eligible) {
            closeModalAnimated(modal, undefined, { force: true });
            return;
        }
        clearSetupFieldHighlights();
        setSetupError('');
        if (!validateAndShowSetupErrors(eligibility.townHallLevel)) return;

        commitSetupState();
        try {
            const { month: minMonth, year: minYear } = getMinDate();
            const { month: maxMonth, year: maxYear } = getMaxDate();
            autoPlaceIncomeChipsForRange(minMonth, minYear, maxMonth, maxYear, true);
        } catch {}

        const confirmCb = activeSession.onConfirm;
        activeSession = { onConfirm: null, onCancel: null, initialSnapshot: '', settled: true };
        closeModalAnimated(modal, () => confirmCb?.(), { force: true });
        document.dispatchEvent(new CustomEvent('priorityListUpdated'));
    });
}

/**
 * Opens the Auto Predict Setup & Configuration modal pre-populated from current player state.
 *
 * @param {Object} [options={}]
 * @param {{ shiny?: number, glowy?: number, starry?: number } | null} [options.pendingStoredOres=null]
 * @param {boolean} [options.isEditMode=false]
 * @param {(() => void) | null} [options.onConfirm=null]
 * @param {(() => void) | null} [options.onCancel=null]
 */
export function openAutoPredictSetupModal({
    pendingStoredOres = null,
    isEditMode = false,
    onConfirm = null,
    onCancel = null
} = {}) {
    const eligibility = evaluateAutoPredictEligibility(state);
    if (!eligibility.eligible) {
        onCancel?.();
        return;
    }

    const modal = document.getElementById('auto-predict-setup-modal');
    if (!modal) {
        onCancel?.();
        return;
    }

    if (!boundSetupModals.has(modal)) {
        initializeAutoPredictSetupModal();
    }

    ensureClanWarStatsSynced();
    ensureCwlStatsSynced();

    syncSetupInputConstraints();
    renderAllAutoPredictTraderTables(state.income || {});
    activeSession = { onConfirm, onCancel, settled: false };
    clearSetupFieldHighlights();
    setSetupError('');

    const stored = {
        shiny: pendingStoredOres?.shiny !== undefined ? pendingStoredOres.shiny : (state.storedOres?.shiny || 0),
        glowy: pendingStoredOres?.glowy !== undefined ? pendingStoredOres.glowy : (state.storedOres?.glowy || 0),
        starry: pendingStoredOres?.starry !== undefined ? pendingStoredOres.starry : (state.storedOres?.starry || 0)
    };

    populateAutoPredictSetupForm({
        th: eligibility.townHallLevel,
        isEditMode,
        stored,
        income: state.income || {}
    });

    syncStoredOreInputBounds({
        shiny: getInput('ap-setup-stored-shiny'),
        glowy: getInput('ap-setup-stored-glowy'),
        starry: getInput('ap-setup-stored-starry')
    }, false, true);
    syncStoredOresReadiness();
    refreshSetupSummaries();
    activeSession.initialSnapshot = captureSetupFormSnapshot(modal);
    openModal(modal, {
        beforeClose: () => (
            !isSetupFormDirty(modal)
            || showConfirm(translate('confirms.unsavedChanges'))
        )
    });
}
