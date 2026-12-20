import { state } from './state.js';

import { easeInOutCubic, interpolateColor } from '../utils/colorUtils.js';

export const availableAccents = ['blue', 'gold', 'purple', 'green', 'red'];

export const THEME_PALETTE = {
    blue: {
        dark: {
            primary: '#8ab4f8', hover: '#aecbfa', soft: 'rgba(138, 180, 248, 0.1)',
            bgApp: '#0f131a', bgPrimary: '#1a1f2b', bgSecondary: '#252c3d', bgTertiary: '#2e374d'
        },
        light: {
            primary: '#1a73e8', hover: '#1967d2', soft: 'rgba(26, 115, 232, 0.12)',
            bgApp: '#f4f8ff', bgPrimary: '#ffffff', bgSecondary: '#e9f2ff', bgTertiary: '#d9e8ff'
        }
    },
    gold: {
        dark: {
            primary: '#fde293', hover: '#feefc3', soft: 'rgba(253, 226, 147, 0.1)',
            bgApp: '#1a180f', bgPrimary: '#262215', bgSecondary: '#362f1d', bgTertiary: '#423b1f'
        },
        light: {
            primary: '#f9ab00', hover: '#f29900', soft: 'rgba(249, 171, 0, 0.12)',
            bgApp: '#fffbf0', bgPrimary: '#ffffff', bgSecondary: '#fff4e1', bgTertiary: '#ffecd1'
        }
    },
    purple: {
        dark: {
            primary: '#ce93d8', hover: '#e1bee7', soft: 'rgba(206, 147, 216, 0.1)',
            bgApp: '#16111a', bgPrimary: '#211a26', bgSecondary: '#2d2236', bgTertiary: '#3b2a47'
        },
        light: {
            primary: '#9c27b0', hover: '#8e24aa', soft: 'rgba(156, 39, 176, 0.12)',
            bgApp: '#fbf5ff', bgPrimary: '#ffffff', bgSecondary: '#f3e8ff', bgTertiary: '#ebd9ff'
        }
    },
    green: {
        dark: {
            primary: '#a8dab5', hover: '#ceead6', soft: 'rgba(168, 218, 181, 0.1)',
            bgApp: '#0f1a14', bgPrimary: '#16261d', bgSecondary: '#1d3627', bgTertiary: '#264230'
        },
        light: {
            primary: '#34a853', hover: '#1e8e3e', soft: 'rgba(52, 168, 83, 0.12)',
            bgApp: '#f0fff4', bgPrimary: '#ffffff', bgSecondary: '#e2fbe9', bgTertiary: '#cff9de'
        }
    },
    red: {
        dark: {
            primary: '#f8b4ae', hover: '#fad2cf', soft: 'rgba(248, 180, 174, 0.1)',
            bgApp: '#1a0f0f', bgPrimary: '#261515', bgSecondary: '#361d1d', bgTertiary: '#421f1f'
        },
        light: {
            primary: '#ee675c', hover: '#ea4335', soft: 'rgba(238, 103, 92, 0.12)',
            bgApp: '#fff5f5', bgPrimary: '#ffffff', bgSecondary: '#ffe3e3', bgTertiary: '#ffd1d1'
        }
    }
};

const THEME_TRANSITION_CLASS = 'is-theme-transitioning';
const DEFAULT_TRANSITION_DURATION_MS = 2000;
const TRANSITION_CLEANUP_BUFFER_MS = 50;

/**
 * Coordinates theme classes, root accent custom properties, and synchronized CSS @property transitions.
 */
class ThemeController {
    /** @type {((stateObj: any) => void)|null} */
    #themeRenderCallback = null;

    /** @type {string|null} */
    #sessionRandomAccent = (typeof window !== 'undefined' && window.sessionRandomAccent) || null;

    /** @type {string|null} */
    #lastAppliedTheme = null;

    /** @type {string|null} */
    #lastAppliedAccentColor = null;

    /** @type {ReturnType<typeof setTimeout>|null} */
    #transitionTimerId = null;

    /**
     * Registers application render callback invoked after animated theme transitions complete.
     * @param {(stateObj: any) => void} cb
     */
    setRenderCallback(cb) {
        this.#themeRenderCallback = cb;
    }

    /**
     * Resolves an accent color identifier, picking a non-repeating random accent when requested.
     * @param {string} accentColor
     * @param {{ isSwatchClick?: boolean }|string|null} origin
     * @returns {string}
     */
    #resolveAccentColor(accentColor, origin) {
        if (accentColor !== 'random') {
            return accentColor;
        }
        const isSwatchClick = Boolean(origin && typeof origin === 'object' && origin.isSwatchClick);
        if (!this.#sessionRandomAccent || isSwatchClick) {
            const remainingAccents = this.#lastAppliedAccentColor
                ? availableAccents.filter(color => color !== this.#lastAppliedAccentColor)
                : availableAccents;
            this.#sessionRandomAccent = remainingAccents[Math.floor(Math.random() * remainingAccents.length)];
        }
        return this.#sessionRandomAccent;
    }

    /**
     * Writes accent and surface tokens to document.documentElement only so descendants inherit live transitions.
     * @param {Record<string, string>} colors
     */
    #applyRootAccentTokens(colors) {
        if (typeof document === 'undefined') return;
        const root = document.documentElement;
        if (root?.style?.setProperty) {
            root.style.setProperty('--accent-primary', colors.primary);
            root.style.setProperty('--accent-primary-hover', colors.hover);
            root.style.setProperty('--accent-primary-active', colors.primary);
            root.style.setProperty('--accent-primary-soft', colors.soft);
            root.style.setProperty('--accent-hover', colors.hover);
            root.style.setProperty('--bg-app', colors.bgApp);
            root.style.setProperty('--bg-surface-primary', colors.bgPrimary);
            root.style.setProperty('--bg-surface-secondary', colors.bgSecondary);
            root.style.setProperty('--bg-surface-tertiary', colors.bgTertiary);
        }

        if (typeof document.querySelector === 'function') {
            let metaThemeColor = /** @type {HTMLMetaElement|null} */ (document.querySelector('meta[name="theme-color"]'));
            if (!metaThemeColor && document.head?.appendChild && typeof document.createElement === 'function') {
                metaThemeColor = document.createElement('meta');
                metaThemeColor.name = 'theme-color';
                document.head.appendChild(metaThemeColor);
            }
            metaThemeColor?.setAttribute('content', colors.bgApp);
        }
    }

    /**
     * Synchronizes theme mode classes and native color-scheme hints on root and body elements.
     * @param {string} theme
     */
    #syncThemeClasses(theme) {
        if (typeof document === 'undefined') return;
        const isLight = theme === 'light';
        const activeClass = isLight ? 'light-mode' : 'dark-mode';
        const inactiveClass = isLight ? 'dark-mode' : 'light-mode';
        const scheme = isLight ? 'light' : 'dark';

        [document.documentElement, document.body].filter(Boolean).forEach(target => {
            target.classList?.add(activeClass);
            target.classList?.remove(inactiveClass);
            target.style?.setProperty('color-scheme', scheme);
        });
    }

    /**
     * Checks whether the user has enabled reduced motion at the OS or browser level.
     * @returns {boolean}
     */
    #prefersReducedMotion() {
        return Boolean(
            typeof window !== 'undefined' &&
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches
        );
    }

    /**
     * Reads the compiled theme transition duration token from :root in milliseconds.
     * @returns {number}
     */
    #resolveTransitionDurationMs() {
        if (typeof document === 'undefined' || !document.documentElement || typeof getComputedStyle !== 'function') {
            return DEFAULT_TRANSITION_DURATION_MS;
        }
        const raw = getComputedStyle(document.documentElement).getPropertyValue('--duration-theme-switch').trim();
        if (!raw) return DEFAULT_TRANSITION_DURATION_MS;
        const numeric = parseFloat(raw);
        if (!Number.isFinite(numeric) || numeric < 0) return DEFAULT_TRANSITION_DURATION_MS;
        if (raw.endsWith('ms')) return numeric;
        if (raw.endsWith('s')) return numeric * 1000;
        return numeric;
    }

    /**
     * Cancels any pending transition cleanup timer.
     */
    #clearTransitionTimer() {
        if (this.#transitionTimerId !== null) {
            clearTimeout(this.#transitionTimerId);
            this.#transitionTimerId = null;
        }
    }

    /**
     * Applies theme and accent colors to the document, triggering synchronized CSS token transitions when interactive.
     * @param {string} theme - 'light' or 'dark'
     * @param {string} accentColor - 'blue', 'gold', 'purple', 'green', 'red', or 'random'
     * @param {{ isSwatchClick?: boolean }|string|null} [origin=null]
     */
    applySettings(theme, accentColor, origin = null) {
        const effectiveAccentColor = this.#resolveAccentColor(accentColor, origin);

        if (origin && theme === this.#lastAppliedTheme && effectiveAccentColor === this.#lastAppliedAccentColor) {
            return;
        }

        const themePalette = THEME_PALETTE[effectiveAccentColor] || THEME_PALETTE.blue;
        const colors = theme === 'light' ? themePalette.light : themePalette.dark;
        const root = typeof document !== 'undefined' ? document.documentElement : null;
        const shouldAnimate = Boolean(origin) && !this.#prefersReducedMotion() && Boolean(root);

        if (shouldAnimate && root) {
            this.#clearTransitionTimer();
            if (!root.classList?.contains?.(THEME_TRANSITION_CLASS)) {
                root.classList?.add(THEME_TRANSITION_CLASS);
                // Flush style so transition properties are active before target classes and tokens change
                void root.offsetWidth;
            }
            this.#syncThemeClasses(theme);
            this.#applyRootAccentTokens(colors);

            const cleanupDelayMs = this.#resolveTransitionDurationMs() + TRANSITION_CLEANUP_BUFFER_MS;
            this.#transitionTimerId = setTimeout(() => {
                this.#transitionTimerId = null;
                root.classList?.remove(THEME_TRANSITION_CLASS);
                if (this.#themeRenderCallback) {
                    this.#themeRenderCallback(state);
                }
            }, cleanupDelayMs);
        } else {
            this.#clearTransitionTimer();
            root?.classList?.remove(THEME_TRANSITION_CLASS);
            this.#syncThemeClasses(theme);
            this.#applyRootAccentTokens(colors);
        }

        this.#lastAppliedTheme = theme;
        this.#lastAppliedAccentColor = effectiveAccentColor;
    }

    /**
     * Applies theme with the currently configured accent color.
     * @param {string} theme
     * @param {{ isSwatchClick?: boolean }|string|null} [origin=null]
     */
    applyTheme(theme, origin = null) {
        this.applySettings(theme, state.uiSettings.accentColor || 'blue', origin || 'manual-toggle');
    }

    /**
     * Animates preloader background color on startup.
     * @param {string} targetBgColor
     * @param {number} [durationMs=1100]
     */
    animatePreloaderBackground(targetBgColor, durationMs = 1100) {
        const preloader = typeof document !== 'undefined' ? document.getElementById('preloader') : null;
        if (!preloader) return;

        const isLight = preloader.getAttribute('data-theme') === 'light' ||
            document.documentElement.classList.contains('light-mode');
        const startBg = isLight ? '#ffffff' : '#121212';
        const startTime = performance.now();

        const frame = (now) => {
            const elapsed = now - startTime;
            const rawProgress = Math.min(1, elapsed / durationMs);
            const easedProgress = easeInOutCubic(rawProgress);
            const currentHex = interpolateColor(startBg, targetBgColor, easedProgress);
            preloader.style.backgroundColor = currentHex;

            if (rawProgress < 1 && preloader.style.display !== 'none') {
                requestAnimationFrame(frame);
            } else {
                preloader.style.backgroundColor = targetBgColor;
            }
        };

        requestAnimationFrame(frame);
    }
}

const themeController = new ThemeController();

/**
 * Registers application render callback for theme transitions.
 * @param {(stateObj: any) => void} cb
 */
export function setThemeRenderCallback(cb) {
    themeController.setRenderCallback(cb);
}

/**
 * Applies theme and accent colors to document and styles.
 * @param {string} theme - 'light' or 'dark'
 * @param {string} accentColor - 'blue', 'gold', 'purple', 'green', 'red', or 'random'
 * @param {{ isSwatchClick?: boolean }|string|null} [origin=null]
 */
export function applyThemeSettings(theme, accentColor, origin = null) {
    themeController.applySettings(theme, accentColor, origin);
}

/**
 * Convenience method for applying theme with default accent.
 * @param {string} theme
 * @param {any} [origin=null]
 */
export function applyTheme(theme, origin = null) {
    themeController.applyTheme(theme, origin);
}

/**
 * Animates preloader background color on startup.
 * @param {string} targetBgColor
 * @param {number} [durationMs=1100]
 */
export function animatePreloaderBackground(targetBgColor, durationMs = 1100) {
    themeController.animatePreloaderBackground(targetBgColor, durationMs);
}
