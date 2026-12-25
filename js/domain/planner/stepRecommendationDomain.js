/**
 * Step Recommendation, Equipment Status & Priority Index Calculation Engine.
 * Tier 2: Pure Domain Math (0 DOM references, 0 state mutations).
 */

import { isComingSoonEquipment } from '../../core/constants.js';
import { getEquipmentMaxLevel } from '../../data/equipmentCommonData.js';
import { heroData } from '../../data/heroData.js';
import {
    canAddComingSoonEquipment,
    getHeroEquipmentList,
    hasAnyCustomComingSoonEquipment
} from '../equipment/comingSoonEquipmentDomain.js';
import { areAllReleasedEquipmentMaxed } from '../equipment/equipmentProgressDomain.js';
import { isTrackedEquipmentMaxed } from '../equipment/storageGoalDomain.js';

/**
 * Resolves and clamps the custom max level for a rarity to [1, trueMaxLevel].
 *
 * @param {string | null | undefined} rarity - Equipment rarity ('common', 'epic', or 'legendary').
 * @param {import('../../core/types.js').PlannerState | Record<string, any> | null | undefined} [plannerState=null] - Planner state.
 * @returns {number} Clamped custom max level (defaults to true max level).
 */
export function resolveCustomMaxLevel(rarity, plannerState = null) {
    const trueMax = getEquipmentMaxLevel(rarity || 'common');
    const normalizedRarity = (rarity || 'common').toLowerCase();
    const rawCustom = plannerState?.customMaxLevel?.[normalizedRarity] ?? plannerState?.customMaxLevel?.[rarity || ''];
    const parsed = Number(rawCustom);
    if (!Number.isFinite(parsed) || parsed < 1) {
        return trueMax;
    }
    return Math.min(trueMax, Math.floor(parsed));
}

/**
 * Evaluates tracked and released maxed flags against an arbitrary hero registry (used when testing custom registries).
 *
 * @param {Record<string, any> | null | undefined} heroesState
 * @param {import('../../core/types.js').PlannerState | Record<string, any> | null | undefined} plannerState
 * @param {Record<string, any>} heroRegistry
 * @returns {{ isTrackedMaxed: boolean, allReleasedTrueMaxed: boolean }}
 */
function evaluateRegistryMaxFlags(heroesState, plannerState, heroRegistry) {
    if (!heroesState || typeof heroesState !== 'object') {
        return { isTrackedMaxed: false, allReleasedTrueMaxed: false };
    }
    const registryList = Object.values(heroRegistry || {});
    let releasedCount = 0;
    let releasedMaxedCount = 0;

    for (const heroKey in heroRegistry) {
        const heroDef = heroRegistry[heroKey];
        const heroState = heroesState[heroDef.name] || heroesState[heroKey];
        const eqMap = heroState?.equipment;
        for (const equip of heroDef.equipment || []) {
            if (equip.isUnreleased) continue;
            releasedCount++;
            const equipState = eqMap?.[equip.key] || eqMap?.[equip.name];
            const currentLevel = Number(equipState?.level) || 1;
            if (currentLevel >= getEquipmentMaxLevel(equip.type)) {
                releasedMaxedCount++;
            }
        }
    }

    let checkedCount = 0;
    let levelsRemaining = 0;
    for (const heroName in heroesState) {
        const hero = heroesState[heroName];
        if (!hero || hero.enabled === false) continue;
        const heroObj = registryList.find(h => h.name === heroName || h.key === heroName);
        if (!heroObj?.equipment) continue;
        for (const equipName in hero.equipment) {
            const equip = hero.equipment[equipName];
            if (!equip) continue;
            const eqObj = heroObj.equipment.find(e => e.name === equipName || e.key === equipName);
            if (!eqObj) continue;
            const maxLevel = resolveCustomMaxLevel(eqObj.type, plannerState);
            const currentLevel = equip.level || 1;
            const isAtTrueMax = currentLevel >= getEquipmentMaxLevel(eqObj.type);
            if (equip.checked === false && !isAtTrueMax) continue;
            checkedCount++;
            if (currentLevel < maxLevel) {
                levelsRemaining += (maxLevel - currentLevel);
            }
        }
    }

    return {
        isTrackedMaxed: checkedCount > 0 && levelsRemaining === 0,
        allReleasedTrueMaxed: releasedCount > 0 && releasedMaxedCount === releasedCount
    };
}

/**
 * Classifies overall equipment progression for the Priority List Card & Modal,
 * cleanly separating true max, unreleased/custom planning, custom max caps, and excluded items.
 *
 * @param {Record<string, any> | null | undefined} heroesState - Heroes state map.
 * @param {import('../../core/types.js').PlannerState | Record<string, any> | null | undefined} [plannerState=null] - Planner state.
 * @param {Record<string, any>} [heroRegistry=heroData] - Hero definition registry.
 * @returns {{
 *   status: 'trueMaxed' | 'releasedMaxedUnreleasedAvailable' | 'customMaxReached' | 'trackedMaxedWithExcluded' | 'unmaxed',
 *   isTrackedMaxed: boolean,
 *   allReleasedTrueMaxed: boolean,
 *   totalPlannableCount: number,
 *   plannableReleasedCount: number,
 *   plannableUnreleasedCount: number,
 *   plannableCustomSoonCount: number,
 *   customMaxReachedCount: number,
 *   excludedUnmaxedCount: number,
 *   remainingTrackedUpgradesCount: number,
 *   canAddCustomComingSoon: boolean
 * }} Resolved priority list equipment status summary.
 */
export function resolvePriorityListEquipmentStatus(heroesState, plannerState = null, heroRegistry = heroData) {
    const isDefaultRegistry = heroRegistry === heroData;
    const { isTrackedMaxed, allReleasedTrueMaxed } = isDefaultRegistry
        ? {
            isTrackedMaxed: isTrackedEquipmentMaxed(heroesState, plannerState),
            allReleasedTrueMaxed: areAllReleasedEquipmentMaxed(heroesState)
        }
        : evaluateRegistryMaxFlags(heroesState, plannerState, heroRegistry);

    let plannableReleasedCount = 0;
    let plannableUnreleasedCount = 0;
    let plannableCustomSoonCount = 0;
    let customMaxReachedCount = 0;
    let excludedUnmaxedCount = 0;
    let remainingTrackedUpgradesCount = 0;

    for (const heroKey in heroRegistry) {
        const hero = heroRegistry[heroKey];
        if (!hero) continue;
        const heroState = heroesState?.[heroKey] || heroesState?.[hero.name];
        const isHeroEnabled = heroState?.enabled !== false;
        const equipmentList = getHeroEquipmentList(hero, heroState);

        for (const equip of equipmentList) {
            const equipState = heroState?.equipment?.[equip.key] || heroState?.equipment?.[equip.name];
            const currentLevel = Number(equipState?.level) || 1;
            const trueMax = getEquipmentMaxLevel(equip.type);
            const customMax = resolveCustomMaxLevel(equip.type, plannerState);
            const isAtTrueMax = currentLevel >= trueMax;
            const isChecked = isAtTrueMax ? true : (equipState?.checked !== false);

            if (currentLevel < trueMax) {
                if (equip.isCustom) {
                    plannableCustomSoonCount++;
                } else if (equip.isUnreleased) {
                    plannableUnreleasedCount++;
                } else {
                    plannableReleasedCount++;
                    if (!isHeroEnabled || !isChecked) {
                        excludedUnmaxedCount++;
                    }
                }
            }

            if (!equip.isCustom && isHeroEnabled && isChecked) {
                if (currentLevel < customMax) {
                    remainingTrackedUpgradesCount++;
                } else if (currentLevel < trueMax) {
                    customMaxReachedCount++;
                }
            }
        }
    }

    const totalPlannableCount = plannableReleasedCount + plannableUnreleasedCount + plannableCustomSoonCount;
    const hasOfficialComingSoon = Object.values(heroRegistry || {}).some(h =>
        h.equipment?.some(e => isComingSoonEquipment(e.key || e.name))
    );
    const canAddCustomComingSoon = isDefaultRegistry
        ? canAddComingSoonEquipment(heroesState)
        : (!hasOfficialComingSoon && Boolean(heroesState && typeof heroesState === 'object') && !hasAnyCustomComingSoonEquipment(heroesState));

    /** @type {'trueMaxed' | 'releasedMaxedUnreleasedAvailable' | 'customMaxReached' | 'trackedMaxedWithExcluded' | 'unmaxed'} */
    let status;
    if (totalPlannableCount === 0) {
        status = 'trueMaxed';
    } else if (!isTrackedMaxed) {
        status = 'unmaxed';
    } else if (allReleasedTrueMaxed) {
        status = (plannableUnreleasedCount > 0 || plannableCustomSoonCount > 0)
            ? 'releasedMaxedUnreleasedAvailable'
            : 'trueMaxed';
    } else if (customMaxReachedCount > 0) {
        status = 'customMaxReached';
    } else {
        status = 'trackedMaxedWithExcluded';
    }

    return {
        status,
        isTrackedMaxed,
        allReleasedTrueMaxed,
        totalPlannableCount,
        plannableReleasedCount,
        plannableUnreleasedCount,
        plannableCustomSoonCount,
        customMaxReachedCount,
        excludedUnmaxedCount,
        remainingTrackedUpgradesCount,
        canAddCustomComingSoon
    };
}

/**
 * Calculates candidate recommended level milestones for a given step based on lower bound and rarity.
 *
 * @param {number} stepIndex - 1-based step index (1, 2, or 3).
 * @param {number} lowerBound - Strict minimum level the step must exceed.
 * @param {number} currentLevel - The hero equipment's base level in state.
 * @param {number} maxLevel - Maximum equipment level (18 for common, 27 for epic, 33 for legendary, or custom max).
 * @param {string} [type='common'] - Equipment rarity type ('common', 'epic', or 'legendary').
 * @returns {number} The recommended level, or 0 if options are exhausted.
 */
export function calculateStepRecommendation(stepIndex, lowerBound, currentLevel, maxLevel, type = 'common') {
    if (lowerBound >= maxLevel || maxLevel < 1) {
        return 0;
    }

    const milestones = [];
    for (let lvl = 9; lvl <= maxLevel; lvl += 3) {
        milestones.push(lvl);
    }
    if (!milestones.includes(maxLevel)) {
        milestones.push(maxLevel);
    }
    const available = milestones.filter(m => m > lowerBound);

    if (available.length === 0) {
        return 0;
    }

    if (stepIndex === 3) {
        return maxLevel;
    }

    const r = type ? type.toLowerCase() : 'common';
    if ((r === 'epic' || r === 'legendary') && stepIndex === 2 && lowerBound <= 9 && maxLevel >= 18) {
        return 18;
    }

    return available[0];
}

/**
 * Calculates default initial upgrade levels for steps 1, 2, and 3.
 *
 * @param {number} currentLevel - Current equipment level.
 * @param {number} minLevel - Minimum allowed upgrade level.
 * @param {number} maxLevel - Maximum equipment level.
 * @param {string} type - Equipment rarity type ('common', 'epic', or 'legendary').
 * @returns {{ defaultLevel1: number, defaultLevel2: number, defaultLevel3: number }} Initial milestone levels.
 */
export function getDefaultLevels(currentLevel, minLevel, maxLevel, type) {
    const defaultLevel1 = calculateStepRecommendation(1, currentLevel, currentLevel, maxLevel, type);
    const bound1 = defaultLevel1 > 0 ? defaultLevel1 : currentLevel;

    const defaultLevel2 = calculateStepRecommendation(2, bound1, currentLevel, maxLevel, type);
    const bound2 = defaultLevel2 > 0 ? defaultLevel2 : bound1;

    const defaultLevel3 = calculateStepRecommendation(3, bound2, currentLevel, maxLevel, type);

    return { defaultLevel1, defaultLevel2, defaultLevel3 };
}

/**
 * Calculates the min and max allowed level bounds for a given step.
 *
 * @param {number} stepIndex - 1-based step index (1, 2, or 3).
 * @param {number} prevVal - Value of the preceding step (or 0 if none/invalid).
 * @param {number} currentLevel - Current equipment level.
 * @param {number} maxLevel - Maximum equipment level.
 * @param {number} [customMaxLevel=maxLevel] - Optional custom max level cap.
 * @returns {{ minVal: number, maxVal: number, isPrecedingMaxed: boolean }} Calculated bounds.
 */
export function calculateStepBounds(stepIndex, prevVal, currentLevel, maxLevel, customMaxLevel = maxLevel) {
    const targetCap = currentLevel < customMaxLevel ? Math.min(maxLevel, customMaxLevel) : maxLevel;
    const defaultMinLevel = targetCap < 9 ? (currentLevel + 1) : Math.max(9, currentLevel + 1);
    let minVal = defaultMinLevel;
    let isPrecedingMaxed = false;

    if (stepIndex > 1) {
        if (!isNaN(prevVal) && prevVal > 0) {
            if (prevVal + 1 <= maxLevel) {
                minVal = prevVal + 1;
            } else {
                minVal = defaultMinLevel;
                isPrecedingMaxed = true;
            }
        }
    }

    return { minVal, maxVal: maxLevel, isPrecedingMaxed };
}

/**
 * Pure calculation engine for updating equipment upgrade plan priority indices.
 * Handles duplicate level suppression, anchor-based fractional priority insertion,
 * and maintains relative sequencing between existing and newly introduced steps.
 *
 * @param {Record<string, { targetLevel: number, enabled: boolean, priorityIndex: number }>} [oldUpgradePlan={}] - Existing plan.
 * @param {Array<{ stepKey: string, level: number, enabled: boolean }>} [rawUiSteps=[]] - Raw step inputs.
 * @param {number} [maxPriority=0] - Current highest priority index across all equipment.
 * @returns {Record<string, { targetLevel: number, enabled: boolean, priorityIndex: number }> | null} New plan, or null if empty.
 */
export function calculateUpgradePlanPriorities(oldUpgradePlan = {}, rawUiSteps = [], maxPriority = 0) {
    const oldSteps = [];
    for (const stepKey in oldUpgradePlan) {
        const step = oldUpgradePlan[stepKey];
        if (step.enabled && step.priorityIndex > 0) {
            oldSteps.push({
                stepKey,
                level: step.targetLevel,
                priorityIndex: step.priorityIndex
            });
        }
    }
    oldSteps.sort((a, b) => a.level - b.level);

    // Map UI steps and enforce level uniqueness
    const uniqueLevels = new Set();
    const processedSteps = [];

    for (const step of rawUiSteps) {
        const isEnabled = Boolean(step.enabled && !isNaN(step.level) && step.level > 0);
        const oldPlanEntry = oldUpgradePlan[step.stepKey];
        const stepRecord = {
            stepKey: step.stepKey,
            level: isEnabled ? step.level : 0,
            enabled: isEnabled,
            priorityIndex: oldPlanEntry ? oldPlanEntry.priorityIndex : 0
        };

        if (stepRecord.enabled) {
            if (uniqueLevels.has(stepRecord.level)) {
                stepRecord.enabled = false;
            } else {
                uniqueLevels.add(stepRecord.level);
            }
        }
        processedSteps.push(stepRecord);
    }

    const enabledSteps = processedSteps.filter(s => s.enabled);
    enabledSteps.sort((a, b) => a.level - b.level);

    const N_new = enabledSteps.length;
    const N_old = oldSteps.length;

    if (N_new === 0) {
        return null;
    }

    if (N_old === 0) {
        enabledSteps.forEach((step, index) => {
            step.priorityIndex = maxPriority + 1 + index;
        });
    } else if (N_new <= N_old) {
        enabledSteps.forEach((step, index) => {
            const matchingOld = oldSteps.find(o => o.level === step.level);
            step.priorityIndex = matchingOld ? matchingOld.priorityIndex : oldSteps[index].priorityIndex;
        });
    } else {
        const newHighest = enabledSteps[N_new - 1];
        const oldHighest = oldSteps[N_old - 1];

        if (newHighest.level > oldHighest.level) {
            newHighest.priorityIndex = maxPriority + 1;
        } else {
            newHighest.priorityIndex = oldHighest.priorityIndex;
        }

        if (N_old === 1) {
            const anchor = oldHighest.priorityIndex;
            for (let i = 0; i < N_new - 1; i++) {
                enabledSteps[i].priorityIndex = Math.max(0.001, anchor - 0.002 + (i * 0.001));
            }
        } else if (N_old === 2) {
            const S_low = enabledSteps[0];
            const S_mid = enabledSteps[1];
            const O_low = oldSteps[0];

            if (S_mid.level > O_low.level) {
                S_mid.priorityIndex = O_low.priorityIndex + 0.001;
                if (S_low.level === O_low.level) {
                    S_low.priorityIndex = O_low.priorityIndex;
                } else {
                    S_low.priorityIndex = Math.max(0.001, O_low.priorityIndex - 0.001);
                }
            } else {
                S_low.priorityIndex = O_low.priorityIndex;
                S_mid.priorityIndex = O_low.priorityIndex + 0.001;
            }
        } else {
            enabledSteps.forEach((step, index) => {
                if (index < N_old) {
                    const matchingOld = oldSteps.find(o => o.level === step.level);
                    step.priorityIndex = matchingOld ? matchingOld.priorityIndex : oldSteps[index].priorityIndex;
                } else if (!step.priorityIndex || step.priorityIndex >= maxPriority + 1) {
                    step.priorityIndex = maxPriority + 1 + (index - N_old);
                }
            });
        }
    }

    /** @type {Record<string, { targetLevel: number, enabled: boolean, priorityIndex: number }>} */
    const newPlan = {};
    enabledSteps.forEach((step, index) => {
        const stepKey = (index + 1).toString();
        newPlan[stepKey] = {
            targetLevel: step.level,
            enabled: true,
            priorityIndex: step.priorityIndex
        };
    });

    return newPlan;
}
