import {
    findHeroEquipment,
    resolveEquipmentType,
    resolvePendingReleaseDate
} from '../domain/equipment/comingSoonEquipmentDomain.js';
import { getEquipmentUpgradeCost, usesStarryOre } from '../data/equipmentCommonData.js';
import { heroData } from '../data/heroData.js';
import { translate } from '../i18n/translator.js';

import { state } from '../core/state.js';
import { calculateDailyCalendarIncome } from '../domain/income/calendarDayIncome.js';
import { formatDate } from './dateUtils.js';
import { getEquipmentDisplayName } from './equipmentMetadata.js';

/**
 * Calculates total ore income received on a specific date from calendar chips and daily baselines.
 * @param {Date} date - Target Date object.
 * @returns {{ shiny: number, glowy: number, starry: number }} Daily ore income object.
 */
function getDailyIncomeFromCalendar(date) {
    return calculateDailyCalendarIncome(date, state);
}

/**
 * Normalizes a Date or timestamp into a UTC midnight Date instance, or null if absent/invalid.
 * @param {Date | null | undefined} date
 * @returns {Date | null}
 */
function toUtcMidnightDate(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/**
 * Resolves equipment metadata, type, cost schedule, and pending release date for a priority list item.
 * @param {any} item
 */
function resolveItemContext(item) {
    const hero = state.heroes[item.heroName];
    const heroEquipState = hero?.equipment?.[item.key] || hero?.equipment?.[item.name];
    const heroDataEntry = heroData[item.heroName] || Object.values(heroData).find(h => h.name === item.heroName || h.key === item.heroName);
    const equipmentType = resolveEquipmentType(heroDataEntry, item.name, hero);
    const equipObj = findHeroEquipment(heroDataEntry, item.name, heroEquipState);
    const costSchedule = equipObj?.costSchedule || 'classic';
    const isStarryRarity = usesStarryOre(equipmentType);
    const releaseDate = toUtcMidnightDate(item.releaseDate) || resolvePendingReleaseDate(equipObj, heroEquipState);

    return {
        hero,
        heroEquipState,
        equipmentType,
        costSchedule,
        isStarryRarity,
        releaseDate
    };
}

/**
 * Sums total upgrade ore costs between startLevel (exclusive) and targetLevel (inclusive).
 * @param {number} startLevel
 * @param {number} targetLevel
 * @param {string} equipmentType
 * @param {string} costSchedule
 * @param {boolean} isStarryRarity
 * @returns {{ shiny: number, glowy: number, starry: number }}
 */
function calculateUpgradeOreCost(startLevel, targetLevel, equipmentType, costSchedule, isStarryRarity) {
    let shiny = 0;
    let glowy = 0;
    let starry = 0;
    for (let level = startLevel + 1; level <= targetLevel; level++) {
        const cost = getEquipmentUpgradeCost(level, equipmentType, costSchedule);
        if (!cost) continue;
        shiny += cost.shiny || 0;
        glowy += cost.glowy || 0;
        if (isStarryRarity) {
            starry += cost.starry || 0;
        }
    }
    return { shiny, glowy, starry };
}

/**
 * Simulates daily ore accruals and estimates completion milestone dates for an ordered equipment upgrade priority list.
 * @param {Array<any>} priorityList - Array of priority upgrade items.
 * @returns {{ predictions: Array<any>, suggestions: Array<any> }} Upgrade predictions and ordering suggestions.
 */
export function calculateCompletionDates(priorityList) {
    const predictions = [];
    const suggestions = [];
    let currentOres = {
        shiny: parseFloat(state.storedOres?.shiny) || 0,
        glowy: parseFloat(state.storedOres?.glowy) || 0,
        starry: parseFloat(state.storedOres?.starry) || 0
    };
    const now = new Date();
    let currentDate = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
    let hasSequenceError = false;
    let cannotCompletePriorItem = false;

    const simulatedLevels = {};
    const stopDate = new Date(Date.UTC(currentDate.getUTCFullYear() + 5, 11, 31, 23, 59, 59));

    const lastProcessedStep = {};

    for (let i = 0; i < priorityList.length; i++) {
        const item = priorityList[i];
        const equipmentKey = `${item.heroName}-${item.name}`;

        if (lastProcessedStep[equipmentKey] && item.step <= lastProcessedStep[equipmentKey]) {
            hasSequenceError = true;
        }
        lastProcessedStep[equipmentKey] = item.step;

        if (hasSequenceError) {
            predictions.push({
                item: item,
                completionDate: null,
                error: true,
                message: translate('errors.fixOrder')
            });
            continue;
        }

        if (cannotCompletePriorItem) {
            predictions.push({
                item: item,
                completionDate: null
            });
            continue;
        }

        const {
            heroEquipState,
            equipmentType,
            costSchedule,
            isStarryRarity,
            releaseDate: itemReleaseDate
        } = resolveItemContext(item);
        const actualCurrentLevel = heroEquipState?.level || 1;
        const effectiveStartLevel = simulatedLevels[equipmentKey] || actualCurrentLevel;

        if (effectiveStartLevel >= item.targetLevel) {
            continue;
        }

        const requiredOres = calculateUpgradeOreCost(
            effectiveStartLevel,
            item.targetLevel,
            equipmentType,
            costSchedule,
            isStarryRarity
        );
        const { shiny: requiredShiny, glowy: requiredGlowy, starry: requiredStarry } = requiredOres;

        let completionDate = null;
        let oresReadyDate = null;
        let simulatedOres = { ...currentOres };
        let simulationDate = new Date(currentDate);
        let isStarryBottleneck = false;
        let bottleneckOre = null;
        let previousSimulatedOres = { ...simulatedOres };

        while (simulationDate <= stopDate) {
            const dailyIncome = getDailyIncomeFromCalendar(simulationDate);

            const prevShinyReady = previousSimulatedOres.shiny >= requiredShiny;
            const prevGlowyReady = previousSimulatedOres.glowy >= requiredGlowy;
            const prevStarryReady = previousSimulatedOres.starry >= requiredStarry;

            simulatedOres.shiny += dailyIncome.shiny;
            simulatedOres.glowy += dailyIncome.glowy;
            simulatedOres.starry += dailyIncome.starry;

            const hasEnoughOres =
                simulatedOres.shiny >= requiredShiny &&
                simulatedOres.glowy >= requiredGlowy &&
                simulatedOres.starry >= requiredStarry;

            if (isStarryRarity) {
                const shinyReady = simulatedOres.shiny >= requiredShiny;
                const glowyReady = simulatedOres.glowy >= requiredGlowy;
                const starryReady = simulatedOres.starry >= requiredStarry;
                if (shinyReady && glowyReady && !starryReady) {
                    isStarryBottleneck = true;
                }
            }

            if (hasEnoughOres && !oresReadyDate) {
                oresReadyDate = new Date(simulationDate);
                if (!prevStarryReady && isStarryRarity) bottleneckOre = 'starry';
                else if (!prevGlowyReady) bottleneckOre = 'glowy';
                else if (!prevShinyReady) bottleneckOre = 'shiny';
            }

            const isReleased = !itemReleaseDate || simulationDate.getTime() >= itemReleaseDate.getTime();
            if (hasEnoughOres && isReleased) {
                completionDate = new Date(simulationDate);
                break;
            }

            previousSimulatedOres.shiny = simulatedOres.shiny;
            previousSimulatedOres.glowy = simulatedOres.glowy;
            previousSimulatedOres.starry = simulatedOres.starry;
            simulationDate.setUTCDate(simulationDate.getUTCDate() + 1);
        }

        if (completionDate) {
            const blockedByReleaseDate = Boolean(
                itemReleaseDate &&
                oresReadyDate &&
                oresReadyDate.getTime() < itemReleaseDate.getTime()
            );
            simulatedLevels[equipmentKey] = item.targetLevel;

            const preUpgradeOres = { ...simulatedOres };
            currentOres.shiny = simulatedOres.shiny - requiredShiny;
            currentOres.glowy = simulatedOres.glowy - requiredGlowy;
            currentOres.starry = simulatedOres.starry - requiredStarry;

            predictions.push({
                item: item,
                completionDate: completionDate,
                oresPreCompletion: preUpgradeOres,
                oresPostCompletion: { ...currentOres },
                requiredOres: { shiny: requiredShiny, glowy: requiredGlowy, starry: requiredStarry },
                bottleneckOre: blockedByReleaseDate ? null : bottleneckOre,
                releaseDate: itemReleaseDate,
                oresReadyDate: oresReadyDate,
                blockedByReleaseDate: blockedByReleaseDate
            });

            currentDate = new Date(completionDate);

            // Suggest finishing subsequent released items while waiting for an unreleased item's release date
            if (blockedByReleaseDate && itemReleaseDate) {
                let surplusShiny = currentOres.shiny;
                let surplusGlowy = currentOres.glowy;
                let surplusStarry = currentOres.starry;
                const interleavedItems = [];
                const blockedFutureEquipKeys = new Set();

                for (let j = i + 1; j < priorityList.length; j++) {
                    const futureItem = priorityList[j];
                    const futureEquipKey = `${futureItem.heroName}-${futureItem.name}`;
                    if (futureEquipKey === equipmentKey || blockedFutureEquipKeys.has(futureEquipKey)) {
                        continue;
                    }
                    const futureCtx = resolveItemContext(futureItem);
                    if (futureCtx.releaseDate && futureCtx.releaseDate.getTime() >= itemReleaseDate.getTime()) {
                        blockedFutureEquipKeys.add(futureEquipKey);
                        continue;
                    }

                    const futureEffectiveStartLevel = simulatedLevels[futureEquipKey] || futureCtx.heroEquipState?.level || 1;
                    if (futureEffectiveStartLevel >= futureItem.targetLevel) continue;

                    const futureCost = calculateUpgradeOreCost(
                        futureEffectiveStartLevel,
                        futureItem.targetLevel,
                        futureCtx.equipmentType,
                        futureCtx.costSchedule,
                        futureCtx.isStarryRarity
                    );

                    if (
                        futureCost.shiny <= surplusShiny &&
                        futureCost.glowy <= surplusGlowy &&
                        futureCost.starry <= surplusStarry
                    ) {
                        interleavedItems.push(futureItem);
                        surplusShiny -= futureCost.shiny;
                        surplusGlowy -= futureCost.glowy;
                        surplusStarry -= futureCost.starry;
                    } else {
                        blockedFutureEquipKeys.add(futureEquipKey);
                    }
                }

                if (interleavedItems.length > 0 && !suggestions.some(s => s.type === 'release_date_interleave')) {
                    const currentLang = state.uiSettings?.language || 'en';
                    const itemNames = interleavedItems.map(it => translate('views.planner.nameStep', {
                        equipmentName: `<b>${getEquipmentDisplayName(it.key || it.name)}</b>`,
                        step: it.step
                    })).join(', ');
                    suggestions.push({
                        type: 'release_date_interleave',
                        message: translate('views.planner.suggestionReleaseInterleave', {
                            itemNames: itemNames,
                            itemName: `<b>${getEquipmentDisplayName(item.key || item.name)}</b>`,
                            date: formatDate(itemReleaseDate, { month: 'short', day: 'numeric', year: 'numeric' }, currentLang)
                        }),
                        itemsToMove: interleavedItems.map(it => ({ heroName: it.heroName, name: it.name, step: it.step })),
                        moveBefore: { heroName: item.heroName, name: item.name, step: item.step }
                    });
                }
            }

            // Suggest interleaving common upgrades when starry ore is the primary bottleneck
            if (isStarryBottleneck && !blockedByReleaseDate) {
                let surplusShiny = currentOres.shiny;
                let surplusGlowy = currentOres.glowy;
                const interleavedItems = [];

                for (let j = i + 1; j < priorityList.length; j++) {
                    const futureItem = priorityList[j];
                    const futureCtx = resolveItemContext(futureItem);
                    if (futureCtx.releaseDate && futureCtx.releaseDate.getTime() > currentDate.getTime()) {
                        continue;
                    }

                    if (futureCtx.equipmentType === 'common') {
                        const futureEffectiveStartLevel = simulatedLevels[`${futureItem.heroName}-${futureItem.name}`] || futureCtx.heroEquipState?.level || 1;

                        if (futureEffectiveStartLevel >= futureItem.targetLevel) continue;

                        const futureCost = calculateUpgradeOreCost(
                            futureEffectiveStartLevel,
                            futureItem.targetLevel,
                            futureCtx.equipmentType,
                            futureCtx.costSchedule,
                            false
                        );

                        if (futureCost.shiny <= surplusShiny && futureCost.glowy <= surplusGlowy) {
                            interleavedItems.push(futureItem);
                            surplusShiny -= futureCost.shiny;
                            surplusGlowy -= futureCost.glowy;
                        }
                    }
                }

                if (interleavedItems.length > 0) {
                    const itemNames = interleavedItems.map(item => translate('views.planner.nameStep', {
                        equipmentName: `<b>${getEquipmentDisplayName(item.key || item.name)}</b>`,
                        step: item.step
                    })).join(', ');
                    if (!suggestions.some(s => s.type === 'efficiency_interleave')) {
                        suggestions.push({
                            type: 'efficiency_interleave',
                            message: translate('views.planner.suggestionInterleave', {
                                itemNames: itemNames,
                                itemName: `<b>${getEquipmentDisplayName(item.key || item.name)}</b>`
                            }),
                            itemsToMove: interleavedItems.map(item => ({ heroName: item.heroName, name: item.name, step: item.step })),
                            moveBefore: { heroName: item.heroName, name: item.name, step: item.step }
                        });
                    }
                }
            }

            // Suggest prioritizing Starry-consuming equipment when common upgrade has no starry demand
            if (equipmentType === 'common' && !blockedByReleaseDate) {
                for (let j = i + 1; j < priorityList.length; j++) {
                    const futureItem = priorityList[j];
                    const futureCtx = resolveItemContext(futureItem);
                    if (futureCtx.releaseDate && futureCtx.releaseDate.getTime() > currentDate.getTime()) {
                        continue;
                    }

                    if (futureCtx.isStarryRarity) {
                        const futureEffectiveStartLevel = simulatedLevels[`${futureItem.heroName}-${futureItem.name}`] || futureCtx.heroEquipState?.level || 1;

                        if (futureEffectiveStartLevel >= futureItem.targetLevel) continue;

                        const futureCost = calculateUpgradeOreCost(
                            futureEffectiveStartLevel,
                            futureItem.targetLevel,
                            futureCtx.equipmentType,
                            futureCtx.costSchedule,
                            true
                        );

                        if (currentOres.starry >= futureCost.starry) {
                            if (!suggestions.some(s => s.type === 'move_starry_up')) {
                                const futureItemNameFormatted = translate('views.planner.nameStep', {
                                    equipmentName: `<b>${getEquipmentDisplayName(futureItem.key || futureItem.name)}</b>`,
                                    step: futureItem.step
                                });
                                suggestions.push({
                                    type: 'move_starry_up',
                                    message: translate('views.planner.suggestionStarryUp', { futureItemName: futureItemNameFormatted }),
                                    itemToMove: { heroName: futureItem.heroName, name: futureItem.name, step: futureItem.step },
                                    moveBefore: { heroName: item.heroName, name: item.name, step: item.step }
                                });
                            }
                            break;
                        }
                    }
                }
            }
        } else {
            predictions.push({
                item: item,
                completionDate: null,
                releaseDate: itemReleaseDate
            });
            cannotCompletePriorItem = true;
        }
    }
    return { predictions, suggestions };
}
