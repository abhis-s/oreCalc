import { hjState } from './heroJourneyState.js';
import { renderPlayerDropdown } from '../player/playerDropdownDisplay.js';

/**
 * Renders the player dropdown button label and list items in Hero's Journey.
 * @param {string} [activeCleanTag=''] - Active normalized player tag.
 */
export function renderHeroJourneyPlayerDropdown(activeCleanTag = '') {
    renderPlayerDropdown(activeCleanTag || hjState.activeTag, {
        idPrefix: 'hj-dropdown-item',
        fallbackName: hjState.playerData?.name || hjState.playerData?.playerProfile?.name
    });
}
