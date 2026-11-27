import { resolveEquipmentType, findHeroEquipment } from '../domain/equipment/comingSoonEquipmentDomain.js';
import { getEquipmentUpgradeCost, usesStarryOre } from '../data/equipmentCommonData.js';
import { heroData } from '../data/heroData.js';
import { translate } from '../i18n/translator.js';

import { state } from '../core/state.js';
import { calculateDailyCalendarIncome } from '../domain/income/calendarDayIncome.js';
import { toCamelCase } from './stringUtils.js';

/**
 * Calculates total ore income received on a specific date from calendar chips and daily baselines.
 * @param {Date} date - Target Date object.
 * @returns {{ shiny: number, glowy: number, starry: number }} Daily ore income object.
 */
function getDailyIncomeFromCalendar(date) {
    return calculateDailyCalendarIncome(date, state);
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

        const hero = state.heroes[item.heroName];
        const actualCurrentLevel = (hero?.equipment?.[item.key] || hero?.equipment?.[item.name])?.level || 1;
        const effectiveStartLevel = simulatedLevels[equipmentKey] || actualCurrentLevel;

        if (effectiveStartLevel >= item.targetLevel) {
            continue;
        }

        const heroDataEntry = heroData[item.heroName] || Object.values(heroData).find(h => h.name === item.heroName || h.key === item.heroName);
        const equipmentType = resolveEquipmentType(heroDataEntry, item.name, hero);

        let totalRequiredShiny = 0;
        let totalRequiredGlowy = 0;
        let totalRequiredStarry = 0;
        const equipObj = findHeroEquipment(heroDataEntry, item.name, hero?.equipment?.[item.key] || hero?.equipment?.[item.name]);
        const costSchedule = equipObj?.costSchedule || 'classic';
        const isStarryRarity = usesStarryOre(equipmentType);

        for (let level = effectiveStartLevel + 1; level <= item.targetLevel; level++) {
            const cost = getEquipmentUpgradeCost(level, equipmentType, costSchedule);
            if (!cost) continue;
            totalRequiredShiny += cost.shiny || 0;
            totalRequiredGlowy += cost.glowy || 0;
            if (isStarryRarity) {
                totalRequiredStarry += cost.starry || 0;
            }
        }

        let requiredShiny = totalRequiredShiny;
        let requiredGlowy = totalRequiredGlowy;
        let requiredStarry = totalRequiredStarry;

        let completionDate = null;
        let simulatedOres = { ...currentOres };
        let simulationDate = new Date(currentDate);
        let isStarryBottleneck = false;
        let bottleneckOre = 'shiny';
        let previousSimulatedOres = { ...simulatedOres };

        while (simulationDate <= stopDate) {
            const dailyIncome = getDailyIncomeFromCalendar(simulationDate);

            const prevShinyReady = previousSimulatedOres.shiny >= requiredShiny;
            const prevGlowyReady = previousSimulatedOres.glowy >= requiredGlowy;
            const prevStarryReady = previousSimulatedOres.starry >= requiredStarry;

            simulatedOres.shiny += dailyIncome.shiny;
            simulatedOres.glowy += dailyIncome.glowy;
            simulatedOres.starry += dailyIncome.starry;

            if (isStarryRarity) {
                const shinyReady = simulatedOres.shiny >= requiredShiny;
                const glowyReady = simulatedOres.glowy >= requiredGlowy;
                const starryReady = simulatedOres.starry >= requiredStarry;
                if (shinyReady && glowyReady && !starryReady) {
                    isStarryBottleneck = true;
                }
            }

            if (simulatedOres.shiny >= requiredShiny && simulatedOres.glowy >= requiredGlowy && simulatedOres.starry >= requiredStarry) {
                if (!prevStarryReady && isStarryRarity) bottleneckOre = 'starry';
                else if (!prevGlowyReady) bottleneckOre = 'glowy';
                else if (!prevShinyReady) bottleneckOre = 'shiny';

                completionDate = new Date(simulationDate);
                break;
            }

            previousSimulatedOres.shiny = simulatedOres.shiny;
            previousSimulatedOres.glowy = simulatedOres.glowy;
            previousSimulatedOres.starry = simulatedOres.starry;
            simulationDate.setUTCDate(simulationDate.getUTCDate() + 1);
        }

        if (completionDate) {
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
                bottleneckOre: bottleneckOre
            });

            currentDate = new Date(completionDate);

            // Suggest interleaving common upgrades when starry ore is the primary bottleneck
            if (isStarryBottleneck) {
                let surplusShiny = currentOres.shiny;
                let surplusGlowy = currentOres.glowy;
                const interleavedItems = [];

                for (let j = i + 1; j < priorityList.length; j++) {
                    const futureItem = priorityList[j];
                    const futureHeroDataEntry = heroData[futureItem.heroName] || Object.values(heroData).find(h => h.name === futureItem.heroName || h.key === futureItem.heroName);
                    const futureEquipmentType = resolveEquipmentType(futureHeroDataEntry, futureItem.name, state.heroes[futureItem.heroName]);

                    if (futureEquipmentType === 'common') {
                        let futureShinyCost = 0;
                        let futureGlowyCost = 0;
                        const futureHeroEq = state.heroes[futureItem.heroName]?.equipment;
                        const futureEquipState = futureHeroEq?.[futureItem.key] || futureHeroEq?.[futureItem.name];
                        const futureEffectiveStartLevel = simulatedLevels[`${futureItem.heroName}-${futureItem.name}`] || futureEquipState?.level || 1;

                        if (futureEffectiveStartLevel >= futureItem.targetLevel) continue;

                        const futureEquipObj = findHeroEquipment(futureHeroDataEntry, futureItem.name, state.heroes[futureItem.heroName]);
                        const futureCostSchedule = futureEquipObj?.costSchedule || 'classic';

                        for (let level = futureEffectiveStartLevel + 1; level <= futureItem.targetLevel; level++) {
                            const cost = getEquipmentUpgradeCost(level, futureEquipmentType, futureCostSchedule);
                            futureShinyCost += cost.shiny || 0;
                            futureGlowyCost += cost.glowy || 0;
                        }

                        if (futureShinyCost <= surplusShiny && futureGlowyCost <= surplusGlowy) {
                            interleavedItems.push(futureItem);
                            surplusShiny -= futureShinyCost;
                            surplusGlowy -= futureGlowyCost;
                        }
                    }
                }

                if (interleavedItems.length > 0) {
                    const itemNames = interleavedItems.map(item => translate('views.planner.nameStep', {
                        equipmentName: `<b>${translate('entities.equipment.' + toCamelCase(item.name))}</b>`,
                        step: item.step
                    })).join(', ');
                    if (!suggestions.some(s => s.type === 'efficiency_interleave')) {
                        suggestions.push({
                            type: 'efficiency_interleave',
                            message: translate('views.planner.suggestionInterleave', {
                                itemNames: itemNames,
                                itemName: `<b>${translate('entities.equipment.' + toCamelCase(item.name))}</b>`
                            }),
                            itemsToMove: interleavedItems.map(item => ({ heroName: item.heroName, name: item.name, step: item.step })),
                            moveBefore: { heroName: item.heroName, name: item.name, step: item.step }
                        });
                    }
                }
            }

            // Suggest prioritizing Starry-consuming equipment when common upgrade has no starry demand
            if (equipmentType === 'common') {
                for (let j = i + 1; j < priorityList.length; j++) {
                    const futureItem = priorityList[j];
                    const futureHeroDataEntry = heroData[futureItem.heroName] || Object.values(heroData).find(h => h.name === futureItem.heroName || h.key === futureItem.heroName);
                    const futureEquipmentType = resolveEquipmentType(futureHeroDataEntry, futureItem.name, state.heroes[futureItem.heroName]);

                    if (usesStarryOre(futureEquipmentType)) {
                        let futureStarryCost = 0;
                        const futureSimulatedLevels = { ...simulatedLevels };
                        const futureHeroEq = state.heroes[futureItem.heroName]?.equipment;
                        const futureEquipState = futureHeroEq?.[futureItem.key] || futureHeroEq?.[futureItem.name];
                        const futureEffectiveStartLevel = futureSimulatedLevels[`${futureItem.heroName}-${futureItem.name}`] || futureEquipState?.level || 1;

                        if (futureEffectiveStartLevel >= futureItem.targetLevel) continue;

                        const futureEquipObj = findHeroEquipment(futureHeroDataEntry, futureItem.name, state.heroes[futureItem.heroName]);
                        const futureCostSchedule = futureEquipObj?.costSchedule || 'classic';

                        for (let level = futureEffectiveStartLevel + 1; level <= futureItem.targetLevel; level++) {
                            const cost = getEquipmentUpgradeCost(level, futureEquipmentType, futureCostSchedule);
                            futureStarryCost += cost.starry || 0;
                        }

                        if (currentOres.starry >= futureStarryCost) {
                            if (!suggestions.some(s => s.type === 'move_starry_up')) {
                                const futureItemNameFormatted = translate('views.planner.nameStep', {
                                    equipmentName: `<b>${translate('entities.equipment.' + toCamelCase(futureItem.name))}</b>`,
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
                completionDate: null
            });
            cannotCompletePriorItem = true;
        }
    }
    return { predictions, suggestions };
}
