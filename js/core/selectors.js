/**
 * selectors.js
 * Pure, zero-copy state selectors for reading state slices.
 */

/**
 * Selects the active player tag from state.
 *
 * @param {import('./types.js').AppState} state - Application state.
 * @returns {string} Active player tag.
 */
export const selectActivePlayerTag = (state) => state?.savedPlayerTags?.[0] || 'DEFAULT0';

/**
 * Selects the active player's partition data from allPlayersData.
 *
 * @param {import('./types.js').AppState} state - Application state.
 * @returns {import('./types.js').PlayerData | null} Player partition or null.
 */
const selectActivePlayer = (state) => {
    const tag = selectActivePlayerTag(state);
    return state?.allPlayersData?.[tag] || null;
};

/**
 * Selects the active player's Supercell profile.
 *
 * @param {import('./types.js').AppState} state - Application state.
 * @returns {import('./types.js').PlayerProfile | null} Player profile or null.
 */
export const selectPlayerProfile = (state) => state?.playerProfile || selectActivePlayer(state)?.playerProfile || null;

/**
 * Selects the derived calculated output state.
 *
 * @param {import('./types.js').AppState | any} state - Application state.
 * @returns {import('./types.js').DerivedState | Record<string, any>} Derived state.
 */
const selectDerived = (state) => state?.derived || {};

/**
 * Selects whether all currently tracked equipment upgrades are maxed out.
 *
 * @param {import('./types.js').AppState | any} state - Application state.
 * @returns {boolean} True if tracked equipment is maxed.
 */
export const selectIsEquipmentMaxed = (state) => Boolean(selectDerived(state)?.isEquipmentMaxed);

/**
 * Selects current storage capacity utilization and overflow metrics.
 *
 * @param {import('./types.js').AppState | any} state - Application state.
 * @returns {import('./types.js').StorageCapacityMetrics | null} Storage metrics or null.
 */
export const selectStorageMetrics = (state) => selectDerived(state)?.storageMetrics || null;
