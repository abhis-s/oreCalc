let _cache = null;
let _promise = null;

/**
 * Fetches and parses a defence targets JSON file, throwing on HTTP failures.
 *
 * @param {string} url
 * @returns {Promise<Object>}
 */
function fetchTargetJson(url) {
    return fetch(url).then((r) => {
        if (!r || r.ok === false) {
            throw new Error(`Failed to fetch defense target data from ${url} (status ${r?.status ?? 'unknown'})`);
        }
        return r.json();
    });
}

/**
 * Fires three parallel fetches for defence target JSON data.
 * Idempotent — safe to call multiple times. Call once at app boot.
 * Clears cached failure promise on rejection so subsequent retries can recover.
 *
 * @returns {Promise<void>}
 */
export function preloadDefensesData() {
    if (_promise) return _promise;
    _promise = Promise.all([
        fetchTargetJson('/js/data/targets/buildings.json'),
        fetchTargetJson('/js/data/targets/heroes.json'),
        fetchTargetJson('/js/data/targets/guardians.json')
    ]).then(([buildings, heroes, guardians]) => {
        _cache = Object.freeze({ ...buildings, ...heroes, ...guardians });
    }).catch((err) => {
        _promise = null;
        throw err;
    });
    return _promise;
}

/**
 * Returns the resolved defence targets map.
 * Always call after awaiting preloadDefensesData().
 *
 * @returns {Readonly<Object>}
 */
export function getDefensesData() {
    return _cache || {};
}
