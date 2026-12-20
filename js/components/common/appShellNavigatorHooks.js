/**
 * ClashCalc Navigator UI Lifecycle Hooks.
 * Tier 4: Common Presentation Subsystem.
 * Bridges persistent app shell navigation with interactive UI subsystems.
 */

import { registerNavigatorUiHooks } from '../../core/appShellNavigator.js';
import { getSavedProfiles } from '../../core/playerStorage.js';
import { closeDrawerInternal } from './navigationDrawer.js';
import { renderNavigationDrawerContent } from './navigationDrawerDisplay.js';
import { syncActiveFooterLinks } from './appFooter.js';
import { showRouteTransitionLoader } from './routeTransitionLoader.js';
import { resetPlayerDropdownState } from '../player/playerDropdownInputs.js';
import { resetPlayerModalState } from '../player/playerModalInputs.js';

/**
 * Initializes and wires UI presentation hooks into the persistent app shell navigator.
 */
export function setupNavigatorUiHooks() {
    registerNavigatorUiHooks({
        onResetPlayerDropdown: () => {
            resetPlayerDropdownState();
        },
        onResetPlayerModal: () => {
            resetPlayerModalState();
        },
        onShowLoader: (mainEl) => {
            showRouteTransitionLoader(mainEl);
        },
        onUpdateDrawer: ({ activeTool }) => {
            const activeProfile = getSavedProfiles()[0] || null;
            renderNavigationDrawerContent({
                activeTool,
                playerTag: activeProfile?.cleanTag || '',
                profileData: activeProfile ? {
                    name: activeProfile.name,
                    tag: activeProfile.tag,
                    townHallLevel: activeProfile.townHallLevel,
                    trophies: activeProfile.trophies,
                    cachedData: activeProfile.cachedData
                } : null
            });
        },
        onCloseDrawer: (drawerEl) => {
            closeDrawerInternal(drawerEl);
        },
        onAfterRouteSwap: () => {
            syncActiveFooterLinks();
        }
    });
}
