import { translate } from '../../i18n/translator.js';

import { state } from '../../core/state.js';
import { handleStateUpdate } from '../../core/stateManager.js';

import { applyCardLayout } from '../../ui/cardLayoutManager.js';
import { getAppSettings, persistAppSettings } from '../common/appSettingsManager.js';

/** @type {WeakSet<Element>} */
const boundAppearanceControls = new WeakSet();

/**
 * Initializes appearance-related settings: theme and card layout.
 * Language dropdown binding is owned centrally by appSettingsManager.js.
 */
export function initializeSettingsAppearance() {
    const themeToggle = /** @type {HTMLInputElement|null} */ (document.getElementById('settings-theme-switch'));

    if (themeToggle) {
        const themeLabel = document.querySelector('label[for="settings-theme-switch"]');
        const updateThemeLabel = () => {
            if (themeLabel) {
                const labelKey = themeToggle.checked ? 'views.settings.options.themeDark' : 'views.settings.options.themeLight';
                themeLabel.textContent = translate(labelKey);
                themeLabel.setAttribute('data-i18n', labelKey);
            }
        };
        themeToggle.checked = state.uiSettings.theme === 'light';
        updateThemeLabel();

        if (!boundAppearanceControls.has(themeToggle)) {
            boundAppearanceControls.add(themeToggle);
            themeToggle.addEventListener('change', (e) => {
                const target = /** @type {HTMLInputElement} */ (e.target);
                const newTheme = target.checked ? 'light' : 'dark';

                const rect = target.closest('.switch')?.getBoundingClientRect() || { left: 0, top: 0, width: 0, height: 0 };
                const origin = {
                    x: rect.left + rect.width / 2,
                    y: rect.top + rect.height / 2
                };

                handleStateUpdate(() => {
                    state.uiSettings.theme = newTheme;
                }, true, { preferencesOnly: true });
                document.dispatchEvent(new CustomEvent('app:theme-change', { detail: { theme: newTheme, origin } }));
                updateThemeLabel();
            });
        }
    }

    const cozyQuiltToggle = /** @type {HTMLInputElement|null} */ (document.getElementById('app-card-layout-switch') || document.getElementById('settings-cozy-quilt-switch'));

    if (cozyQuiltToggle) {
        const currentLayout = getAppSettings().cardLayout;
        cozyQuiltToggle.checked = currentLayout === 'compact0' || currentLayout === 'compact1' || currentLayout === 'quilt';

        if (!boundAppearanceControls.has(cozyQuiltToggle)) {
            boundAppearanceControls.add(cozyQuiltToggle);
            cozyQuiltToggle.addEventListener('change', (e) => {
                const layout = /** @type {HTMLInputElement} */ (e.target).checked ? 'compact0' : 'cozy';
                persistAppSettings({ cardLayout: layout });
                applyCardLayout(layout);
            });
        }
    }
}
