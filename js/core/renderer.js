import { renderHeroCards } from '../components/equipment/heroCardDisplay.js';
import { renderRemainingTime } from '../components/equipment/remainingTimeDisplay.js';
import { renderRequiredOres } from '../components/equipment/requiredOresDisplay.js';
import { renderStorageInputs } from '../components/equipment/storageDisplay.js';
import { renderFab } from '../components/fab/fab.js';
import { renderHeroJourneyDisplay, updateHeroJourneyUpcomingBadges } from '../components/home/heroJourneyDisplay.js';
import { setupHeroJourneyInputs } from '../components/home/heroJourneyInputs.js';
import { renderHomeProfile } from '../components/home/homeProfileDisplay.js';
import { renderHomeResourcesFooter } from '../components/home/homeResourcesDisplay.js';
import { renderHomeIncomeTable } from '../components/home/homeTableDisplay.js';
import { renderClanWarIncomeTabDisplay } from '../components/income/clanWarDisplay.js';
import { renderClanWarInputs } from '../components/income/clanWarInputs.js';
import { renderCraftPassIncomeTabDisplay } from '../components/income/craftPassDisplay.js';
import { renderCraftPassInputs } from '../components/income/craftPassInputs.js';
import { renderCwlIncomeTabDisplay } from '../components/income/cwlDisplay.js';
import { renderCwlInputs } from '../components/income/cwlInputs.js';
import { renderEventPassIncomeTabDisplay } from '../components/income/eventPassDisplay.js';
import { renderEventPassInputs } from '../components/income/eventPassInputs.js';
import { renderEventTraderGrid, renderEventTraderIncomeTabDisplay } from '../components/income/eventTraderDisplay.js';
import { renderGemIncomeTabDisplay, renderGemTraderGrid } from '../components/income/gemTraderDisplay.js';
import { renderIncomeCard } from '../components/income/incomeCardHandler.js';
import { renderProspectorIncomeDisplay } from '../components/income/prospectorDisplay.js';
import { renderProspector } from '../components/income/prospectorInputs.js';
import { renderRaidMedalTraderDisplay, renderRaidMedalTraderGrid } from '../components/income/raidMedalTraderDisplay.js';
import { renderShopOfferGrid, renderShopOfferIncomeTabDisplay, renderShopOfferSelector } from '../components/income/shopOffersDisplay.js';
import { renderStarBonusDisplay } from '../components/income/starBonusDisplay.js';
import { renderStarBonusControls } from '../components/income/starBonusInputs.js';
import { renderSupercellEventsDisplay } from '../components/income/supercellEventsDisplay.js';
import { renderSupercellEventsInputs } from '../components/income/supercellEventsInputs.js';
import { renderNavigation } from '../components/layout/navigationDisplay.js';
import { renderTabs } from '../components/layout/tabDisplay.js';
import { renderPlanner } from '../components/planner/planner.js';
import { renderPriorityListModal } from '../components/planner/priorityListModal.js';
import { renderPlayerDropdown } from '../components/player/playerDropdownDisplay.js';
import { resolveAppRoute } from './appShellNavigator.js';

/**
 * Orchestrates DOM rendering across navigation, active tab displays, modals, and input controls.
 * @param {import('./types.js').AppState} state - Current global application state.
 */
export function renderApp(state) {
    if (typeof window !== 'undefined' && window.location?.pathname) {
        const route = resolveAppRoute(window.location.pathname);
        if (route && route !== 'ore-calculator') return;
    }

    const timeframe = state.uiSettings.summaryTimeframe || 'monthly';
    const incomeSources = state.derived.incomeSources;

    renderTabs(state.activeTab);
    renderNavigation(state.activeTab);
    renderPlayerDropdown();
    renderFab(state.savedPlayerTags[0]);

    renderRequiredOres(state.derived.requiredOres);
    renderRemainingTime(state.derived.remainingTime);
    updateHeroJourneyUpcomingBadges(state);

    if (state.activeTab === 'home-tab') {
        renderHomeIncomeTable(state);
        renderHomeResourcesFooter(state);
        renderIncomeCard(state.derived.totalIncome, state.uiSettings, state.derived.totalMoneyCost);
        renderHomeProfile(state);
        renderHeroJourneyDisplay(state);
        setupHeroJourneyInputs(state);
    } else if (state.activeTab === 'planner-tab') {
        renderPlanner(state.planner);
        renderPriorityListModal(state);
    } else if (state.activeTab === 'equipment-tab') {
        renderHeroCards(state.heroes, state.uiSettings, state.planner);
        renderStorageInputs(state.storedOres);
    } else if (state.activeTab === 'income-tab') {
        renderStarBonusControls(state.income);
        renderClanWarInputs(state.income.clanWar);
        renderCwlInputs(state.income.cwl);
        renderEventPassInputs(state.income.eventPass);
        renderCraftPassInputs(state.income.craftPass);
        renderSupercellEventsInputs(state.income);
        renderRaidMedalTraderGrid(state.income.raidMedals);
        renderGemTraderGrid(state.income.gems);
        renderEventTraderGrid(state.income.eventTrader);
        renderShopOfferSelector(state.income.shopOffers);
        renderShopOfferGrid(state.income.shopOffers);
        renderProspector(state.income.prospector);

        const starBonusIncome = incomeSources.starBonus || {};
        renderStarBonusDisplay(starBonusIncome, 0, state.playerProfile, timeframe);

        const clanWarIncome = incomeSources.clanWar || {};
        renderClanWarIncomeTabDisplay(clanWarIncome, state.income.clanWar);

        const cwlIncome = incomeSources.cwl || {};
        renderCwlIncomeTabDisplay(cwlIncome, state.income.cwl);

        const supercellEventsIncome = incomeSources.supercellEvents || {};
        renderSupercellEventsDisplay(supercellEventsIncome, timeframe);

        const raidMedalIncome = incomeSources.raidMedalTrader || {};
        renderRaidMedalTraderDisplay(raidMedalIncome, timeframe);

        const gemIncome = incomeSources.gemTrader || {};
        renderGemIncomeTabDisplay(gemIncome);

        const eventPassIncome = incomeSources.eventPass || {};
        renderEventPassIncomeTabDisplay(eventPassIncome);

        const craftPassIncome = incomeSources.craftPass || {};
        renderCraftPassIncomeTabDisplay(craftPassIncome, state.playerProfile, state.uiSettings?.language);

        const eventTraderIncome = incomeSources.eventTrader || {};
        renderEventTraderIncomeTabDisplay(eventTraderIncome);

        const shopOfferIncome = incomeSources.shopOffers || {};
        renderShopOfferIncomeTabDisplay(shopOfferIncome, state.uiSettings);

        const prospectorIncome = incomeSources.prospector || {};
        renderProspectorIncomeDisplay(prospectorIncome);
    }
}
