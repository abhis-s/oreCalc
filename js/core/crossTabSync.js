import { state } from './state.js';
import { enforceMaxEquipmentEnabled } from './stateCleanup.js';
import { handleStateUpdate, switchActivePlayer } from './stateManager.js';
import { safeJsonParse } from '../utils/jsonUtils.js';
import { applyThemeSettings } from './themeManager.js';
import { loadTranslations, setTranslatedText } from '../i18n/translator.js';
import { syncLanguageUrl } from './languageRouter.js';
import { getStorageItem, normalizePlayerTag } from './storageKeys.js';
import { loadPlayerData } from './playerStorage.js';
import { syncPlayerTagToUrl } from './playerUrlRouter.js';
import { setDefaultDateLocale } from '../utils/dateUtils.js';

import { CANONICAL_PLAYER_PREFIX, LEGACY_PLAYER_PREFIX, STORAGE_KEY_MAP } from './constants.js';

const APP_SETTINGS_CANONICAL = STORAGE_KEY_MAP.appSettings.canonical;
const APP_SETTINGS_LEGACY = STORAGE_KEY_MAP.appSettings.legacy;
const PLAYER_TAGS_CANONICAL = STORAGE_KEY_MAP.playerTags.canonical;
const PLAYER_TAGS_LEGACY = STORAGE_KEY_MAP.playerTags.legacy;

let isCrossTabSyncInitialized = false;
let hasPendingActivePlayerSync = false;
/** @type {(() => void) | null} */
let visibilityHandler = null;
/** @type {((event: StorageEvent) => void) | null} */
let storageHandler = null;

/**
 * Resets initialization lock and detaches cross-tab listeners for testing.
 */
export function resetCrossTabSyncForTesting() {
    if (visibilityHandler && typeof document?.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', visibilityHandler);
        visibilityHandler = null;
    }
    if (storageHandler && typeof window?.removeEventListener === 'function') {
        window.removeEventListener('storage', storageHandler);
        storageHandler = null;
    }
    hasPendingActivePlayerSync = false;
    isCrossTabSyncInitialized = false;
}

/**
 * Initializes cross-tab/window storage synchronization for the Main App.
 */
export function initMainAppCrossTabSync() {
    if (typeof window === 'undefined' || isCrossTabSyncInitialized) return;
    isCrossTabSyncInitialized = true;

    // Deferred sync on visibility restoration
    if (typeof document?.addEventListener === 'function') {
        visibilityHandler = () => {
            if (!document.hidden) {
                const storedTagsStr = getStorageItem(PLAYER_TAGS_CANONICAL, PLAYER_TAGS_LEGACY);
                const storedTags = safeJsonParse(storedTagsStr, null);
                if (Array.isArray(storedTags) && storedTags.length > 0) {
                    const cleanStoredActive = normalizePlayerTag(storedTags[0]);
                    const currentActive = normalizePlayerTag(state.savedPlayerTags?.[0] || 'DEFAULT0');

                    if (cleanStoredActive !== currentActive) {
                        const cleanedTags = storedTags.map(normalizePlayerTag).filter(Boolean);
                        if (cleanStoredActive === 'DEFAULT0') {
                            switchActivePlayer('DEFAULT0', { skipSave: true });
                            handleStateUpdate(() => {
                                state.savedPlayerTags = ['DEFAULT0'];
                            }, false, { skipSave: true });
                            if (typeof document !== 'undefined' && document?.documentElement?.classList) {
                                document.documentElement.classList.remove('has-player');
                            }
                            syncPlayerTagToUrl(null);
                        } else {
                            const diskData = loadPlayerData(cleanStoredActive);
                            if (diskData && diskData.heroes) {
                                if (!state.allPlayersData) state.allPlayersData = {};
                                state.allPlayersData[cleanStoredActive] = diskData;
                                switchActivePlayer(cleanStoredActive, { skipSave: true });
                                handleStateUpdate(() => {
                                    state.savedPlayerTags = cleanedTags;
                                }, false, { skipSave: true });
                                if (typeof document !== 'undefined' && document?.documentElement?.classList) {
                                    document.documentElement.classList.add('has-player');
                                }
                                syncPlayerTagToUrl(cleanStoredActive);
                            }
                        }
                        hasPendingActivePlayerSync = false;
                        document.dispatchEvent(new CustomEvent('app:playerDropdownSync'));
                        return;
                    }
                }

                if (hasPendingActivePlayerSync) {
                    hasPendingActivePlayerSync = false;
                    const activeTag = state.savedPlayerTags?.[0];
                    if (activeTag && state.allPlayersData?.[activeTag]) {
                        const playerData = state.allPlayersData[activeTag];
                        handleStateUpdate(() => {
                            if (playerData.heroes) {
                                enforceMaxEquipmentEnabled(playerData.heroes);
                                state.heroes = playerData.heroes;
                            }
                            if (playerData.storedOres) state.storedOres = playerData.storedOres;
                            if (playerData.income) state.income = playerData.income;
                            if (playerData.planner) state.planner = playerData.planner;
                            if (playerData.playerProfile) state.playerProfile = playerData.playerProfile;
                            if (playerData.heroJourney) state.heroJourney = playerData.heroJourney;
                            if (playerData.onboardingTimestamp !== undefined) state.onboardingTimestamp = playerData.onboardingTimestamp;
                            if (playerData.sliceTimestamps) state.sliceTimestamps = playerData.sliceTimestamps;
                        }, false, { skipSave: true });
                    }
                }

                document.dispatchEvent(new CustomEvent('app:playerDropdownSync'));
            }
        };
        document.addEventListener('visibilitychange', visibilityHandler);
    }

    storageHandler = async (event) => {
        if (event.key === null) {
            // Storage was cleared across tabs (e.g. localStorage.clear())
            state.allPlayersData = {};
            switchActivePlayer('DEFAULT0', { skipSave: true });
            handleStateUpdate(() => {
                state.savedPlayerTags = ['DEFAULT0'];
            }, false, { skipSave: true });
            if (typeof document !== 'undefined' && document?.documentElement?.classList) {
                document.documentElement.classList.remove('has-player');
            }
            syncPlayerTagToUrl(null);
            if (typeof document?.dispatchEvent === 'function') {
                document.dispatchEvent(new CustomEvent('app:playerDropdownSync'));
            }
            return;
        }

        if (!event.newValue) {
            // Key was removed across tabs (e.g. localStorage.removeItem(key))
            if (event.key === PLAYER_TAGS_CANONICAL || event.key === PLAYER_TAGS_LEGACY) {
                switchActivePlayer('DEFAULT0', { skipSave: true });
                handleStateUpdate(() => {
                    state.savedPlayerTags = ['DEFAULT0'];
                }, false, { skipSave: true });
                if (typeof document !== 'undefined' && document?.documentElement?.classList) {
                    document.documentElement.classList.remove('has-player');
                }
                syncPlayerTagToUrl(null);
                if (typeof document?.dispatchEvent === 'function') {
                    document.dispatchEvent(new CustomEvent('app:playerDropdownSync'));
                }
                return;
            }
            if (event.key.startsWith(CANONICAL_PLAYER_PREFIX) || event.key.startsWith(LEGACY_PLAYER_PREFIX)) {
                const prefix = event.key.startsWith(CANONICAL_PLAYER_PREFIX) ? CANONICAL_PLAYER_PREFIX : LEGACY_PLAYER_PREFIX;
                const rawTag = event.key.slice(prefix.length);
                const tag = String(rawTag).replace(/^#+/, '').trim().toUpperCase();
                if (tag && state.allPlayersData) {
                    delete state.allPlayersData[tag];
                }
                const activeTag = state.savedPlayerTags ? String(state.savedPlayerTags[0] || '').replace(/^#+/, '').trim().toUpperCase() : '';
                if (activeTag === tag) {
                    const remainingTags = (state.savedPlayerTags || []).filter(t => normalizePlayerTag(t) !== tag && normalizePlayerTag(t) !== 'DEFAULT0');
                    const nextActive = remainingTags[0] || 'DEFAULT0';
                    if (nextActive === 'DEFAULT0') {
                        switchActivePlayer('DEFAULT0', { skipSave: true });
                        handleStateUpdate(() => {
                            state.savedPlayerTags = ['DEFAULT0'];
                        }, false, { skipSave: true });
                        if (typeof document !== 'undefined' && document?.documentElement?.classList) {
                            document.documentElement.classList.remove('has-player');
                        }
                        syncPlayerTagToUrl(null);
                    } else {
                        const diskData = loadPlayerData(nextActive);
                        if (diskData && diskData.heroes) {
                            if (!state.allPlayersData) state.allPlayersData = {};
                            state.allPlayersData[nextActive] = diskData;
                        }
                        switchActivePlayer(nextActive, { skipSave: true });
                        handleStateUpdate(() => {
                            state.savedPlayerTags = remainingTags;
                        }, false, { skipSave: true });
                        syncPlayerTagToUrl(nextActive);
                    }
                    if (typeof document?.dispatchEvent === 'function') {
                        document.dispatchEvent(new CustomEvent('app:playerDropdownSync'));
                    }
                }
                return;
            }
            return;
        }

        // Partitioned per-player storage sync
        let matchedPrefix = null;
        if (event.key.startsWith(CANONICAL_PLAYER_PREFIX)) {
            matchedPrefix = CANONICAL_PLAYER_PREFIX;
        } else if (event.key.startsWith(LEGACY_PLAYER_PREFIX)) {
            matchedPrefix = LEGACY_PLAYER_PREFIX;
        }

        if (matchedPrefix) {
            const rawTag = event.key.slice(matchedPrefix.length);
            const tag = String(rawTag).replace(/^#+/, '').trim().toUpperCase();
            const playerData = safeJsonParse(event.newValue, null);
            if (!tag || !playerData || typeof playerData !== 'object') return;

            if (!state.allPlayersData) state.allPlayersData = {};
            state.allPlayersData[tag] = playerData;

            // Only trigger active re-calculation & render if this tab is currently viewing this exact player
            const activeTag = state.savedPlayerTags ? String(state.savedPlayerTags[0] || '').replace(/^#+/, '').trim().toUpperCase() : '';
            if (activeTag === tag) {
                if (typeof document !== 'undefined' && document.hidden) {
                    hasPendingActivePlayerSync = true;
                } else {
                    handleStateUpdate(() => {
                        if (playerData.heroes) {
                            enforceMaxEquipmentEnabled(playerData.heroes);
                            state.heroes = playerData.heroes;
                        }
                        if (playerData.storedOres) state.storedOres = playerData.storedOres;
                        if (playerData.income) state.income = playerData.income;
                        if (playerData.planner) state.planner = playerData.planner;
                        if (playerData.playerProfile) state.playerProfile = playerData.playerProfile;
                        if (playerData.heroJourney) state.heroJourney = playerData.heroJourney;
                        if (playerData.onboardingTimestamp !== undefined) state.onboardingTimestamp = playerData.onboardingTimestamp;
                        if (playerData.sliceTimestamps) state.sliceTimestamps = playerData.sliceTimestamps;
                    }, false, { skipSave: true });

                    if (typeof document?.dispatchEvent === 'function') {
                        document.dispatchEvent(new CustomEvent('app:playerDropdownSync'));
                    }
                }
            }
            return;
        }

        if (event.key === APP_SETTINGS_CANONICAL || event.key === APP_SETTINGS_LEGACY) {
            const newSettings = safeJsonParse(event.newValue, null);
            if (!newSettings || typeof newSettings !== 'object') return;

            let appearanceChanged = false;
            let themeToApply = state.uiSettings?.theme || 'dark';
            let accentToApply = state.uiSettings?.accentColor || 'blue';

            if (newSettings.theme && newSettings.theme !== state.uiSettings?.theme) {
                themeToApply = newSettings.theme;
                appearanceChanged = true;
            }

            if (newSettings.accentColor && newSettings.accentColor !== state.uiSettings?.accentColor) {
                accentToApply = newSettings.accentColor;
                appearanceChanged = true;
            }

            if (appearanceChanged) {
                handleStateUpdate(() => {
                    if (!state.uiSettings) state.uiSettings = {};
                    state.uiSettings.theme = themeToApply;
                    state.uiSettings.accentColor = accentToApply;
                }, true, { skipSave: true });

                applyThemeSettings(themeToApply, accentToApply, { isSwatchClick: false });

                const isLight = (themeToApply === 'light');
                const labelKey = isLight ? 'views.settings.options.themeDark' : 'views.settings.options.themeLight';

                const themeToggle = /** @type {HTMLInputElement|null} */ (document.getElementById('settings-theme-switch'));
                if (themeToggle) {
                    themeToggle.checked = isLight;
                    const themeLabel = document.querySelector('label[for="settings-theme-switch"]');
                    if (themeLabel) {
                        setTranslatedText(themeLabel, labelKey);
                    }
                }

                const appThemeToggle = /** @type {HTMLInputElement|null} */ (document.getElementById('app-theme-switch'));
                if (appThemeToggle) {
                    appThemeToggle.checked = isLight;
                    const appThemeLabel = document.getElementById('app-theme-label');
                    if (appThemeLabel) {
                        setTranslatedText(appThemeLabel, labelKey);
                    }
                }

                const allSwatches = document.querySelectorAll('.accent-swatch');
                allSwatches.forEach(s => {
                    s.classList.toggle('is-active', /** @type {HTMLElement} */ (s).dataset.color === accentToApply);
                });
            }

            if (newSettings.language && newSettings.language !== state.uiSettings?.language) {
                const newLang = newSettings.language;
                await loadTranslations(newLang);
                setDefaultDateLocale(newLang);
                handleStateUpdate(() => {
                    if (!state.uiSettings) state.uiSettings = {};
                    state.uiSettings.language = newLang;
                    syncLanguageUrl(newLang, false);
                }, false, { skipSave: true });
                const langSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('app-language-select') || document.getElementById('settings-language-select'));
                if (langSelect) {
                    langSelect.value = newLang;
                }
                document.dispatchEvent(new CustomEvent('app:translate'));
                document.dispatchEvent(new Event('languageChanged'));
            }

            if (typeof newSettings.revealBeyondTH === 'boolean') {
                handleStateUpdate(() => {
                    if (!state.heroJourney) state.heroJourney = {};
                    state.heroJourney.revealBeyondTH = newSettings.revealBeyondTH;
                }, false, { skipSave: true });
            }
            return;
        }

        if (event.key === PLAYER_TAGS_CANONICAL || event.key === PLAYER_TAGS_LEGACY) {
            const newTags = safeJsonParse(event.newValue, null);
            if (Array.isArray(newTags)) {
                const cleanedTags = newTags.map(normalizePlayerTag).filter(Boolean);
                const newActiveTag = cleanedTags[0] || 'DEFAULT0';
                const currentActiveTag = normalizePlayerTag(state.savedPlayerTags?.[0] || 'DEFAULT0');

                if (newActiveTag !== currentActiveTag) {
                    if (newActiveTag === 'DEFAULT0') {
                        switchActivePlayer('DEFAULT0', { skipSave: true });
                        handleStateUpdate(() => {
                            state.savedPlayerTags = ['DEFAULT0'];
                        }, false, { skipSave: true });
                        if (typeof document !== 'undefined' && document?.documentElement?.classList) {
                            document.documentElement.classList.remove('has-player');
                        }
                        syncPlayerTagToUrl(null);
                    } else {
                        const diskData = loadPlayerData(newActiveTag);
                        if (diskData && diskData.heroes) {
                            if (!state.allPlayersData) state.allPlayersData = {};
                            state.allPlayersData[newActiveTag] = diskData;
                            switchActivePlayer(newActiveTag, { skipSave: true });
                            handleStateUpdate(() => {
                                state.savedPlayerTags = cleanedTags;
                            }, false, { skipSave: true });
                            if (typeof document !== 'undefined' && document?.documentElement?.classList) {
                                document.documentElement.classList.add('has-player');
                            }
                            syncPlayerTagToUrl(newActiveTag);
                        } else {
                            handleStateUpdate(() => {
                                state.savedPlayerTags = cleanedTags;
                            }, false, { skipSave: true });
                        }
                    }
                } else {
                    handleStateUpdate(() => {
                        state.savedPlayerTags = cleanedTags;
                    }, false, { skipSave: true });
                }

                if (typeof document?.dispatchEvent === 'function') {
                    document.dispatchEvent(new CustomEvent('app:playerDropdownSync'));
                }
            }
            return;
        }
    };
    window.addEventListener('storage', storageHandler);
}
