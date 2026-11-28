/**
 * Event Pass Schedule Domain Model.
 * Tier 2: Pure Domain Math & Schedule Resolution (Zero DOM dependencies, zero side effects).
 */

/**
 * Resolves effective Event Pass available months by filtering out any month
 * where a Craft Pass is registered.
 *
 * @param {Record<string, number[]>} [baseMonths={}] - Base schedule months map (1-indexed months).
 * @param {Record<string, number[]>} [craftPassMonths={}] - Craft Pass schedule months map (1-indexed months).
 * @returns {Readonly<Record<string, readonly number[]>>} Resolved schedule with Craft Pass months skipped.
 */
export function resolveEventPassAvailableMonths(baseMonths = {}, craftPassMonths = {}) {
    const safeBase = (baseMonths && typeof baseMonths === 'object') ? baseMonths : {};
    const safeCraft = (craftPassMonths && typeof craftPassMonths === 'object') ? craftPassMonths : {};
    /** @type {Record<string, readonly number[]>} */
    const resolved = {};
    for (const year in safeBase) {
        if (!Object.hasOwn(safeBase, year)) continue;
        const craftMonthsInYear = new Set(Array.isArray(safeCraft[year]) ? safeCraft[year] : []);
        const baseYearMonths = Array.isArray(safeBase[year]) ? safeBase[year] : [];
        resolved[year] = Object.freeze(baseYearMonths.filter(month => !craftMonthsInYear.has(month)));
    }
    return Object.freeze(resolved);
}
