/**
 * App Management Page Orchestrator.
 * Tier 4: Main Application Entrypoint for /app-management/
 */

import { renderNavigationDrawerContent } from './components/common/navigationDrawerDisplay.js';
import { showAddPlayerModal } from './components/player/playerModalInputs.js';
import { navigateTo } from './core/appShellNavigator.js';
import { buildLocalizedRouteHref, getLanguageFromPath } from './core/languageRouter.js';
import { getSavedProfiles, setActivePlayerTag } from './core/playerStorage.js';
import {
    bootstrapShellLanguageAndStorage,
    finalizeRouteMount,
    initSharedShellChrome,
    mountWhenReady
} from './core/shellBootstrapper.js';
import { RouteLifecycleScope } from './core/routeLifecycleScope.js';
import {
    getAppStorageUsage,
    getStartupRoutePreference,
    getEnvironmentDiagnostics
} from './services/appManagementService.js';
import {
    renderStartupOptions,
    renderStorageUsage,
    renderDiagnostics
} from './components/appManagement/appManagementDisplay.js';
import { initAppManagementInputs } from './components/appManagement/appManagementInputs.js';
import './utils/imageManager.js';
import './utils/svgManager.js';
import './console.js';

let isMounted = false;
/** @type {RouteLifecycleScope | null} */
let managementLifecycleScope = null;
/** @type {Promise<void> | null} */
let activeMountPromise = null;

/**
 * Initializes and populates the navigation drawer.
 */
function renderDrawer() {
    if (!isMounted) return;
    const savedProfiles = getSavedProfiles();
    const activeProfile = savedProfiles[0];
    renderNavigationDrawerContent({
        drawerEl: document.getElementById('navigation-drawer'),
        activeTool: 'app-management',
        playerTag: activeProfile?.cleanTag || '',
        profileData: activeProfile ? {
            name: activeProfile.name,
            tag: activeProfile.tag,
            townHallLevel: activeProfile.townHallLevel,
            trophies: activeProfile.trophies,
            cachedData: activeProfile.cachedData
        } : null,
        onAccountSwitch: (targetTag) => {
            setActivePlayerTag(targetTag);
            void navigateTo(buildLocalizedRouteHref('/', { lang: getLanguageFromPath() || 'en' }), { replaceHistory: true });
        },
        onGuestLoad: () => showAddPlayerModal()
    });
}

/**
 * Main application initialization sequence.
 *
 * @param {RouteLifecycleScope} scope
 */
async function initAppManagementApp(scope) {
    window.isAppStartingUp = true;
    await bootstrapShellLanguageAndStorage({ hydrateState: true });
    if (!isMounted) return;

    initSharedShellChrome({
        headerOptions: {
            headerElement: '.app-header',
            hasTabs: false,
            hasPlayerDropdown: false,
            hasPill: true,
            bindDrawer: true
        },
        accountOptions: {
            hasAccountSync: true,
            hasClickableAvatar: true
        },
        includePlayerModal: true
    });

    renderDrawer();
    scope.listen(document, 'languageChanged', renderDrawer);
    scope.listen(document, 'app:playerDropdownSync', renderDrawer);

    const startupSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById('app-startup-select'));
    if (startupSelect) {
        renderStartupOptions(startupSelect, getStartupRoutePreference());
    }

    const storageUsageText = document.getElementById('app-storage-usage-text');
    if (storageUsageText) {
        getAppStorageUsage().then(size => {
            if (!isMounted || !scope.active) return;
            renderStorageUsage(storageUsageText, size);
        }).catch(() => {});
    }

    const diagContainer = document.getElementById('app-diagnostics-container');
    if (diagContainer) {
        renderDiagnostics(diagContainer, getEnvironmentDiagnostics());
    }

    initAppManagementInputs(scope);
}

/**
 * Mounts the App Management application.
 * @param {Object} [options={}]
 * @param {boolean} [options.force=false]
 * @returns {Promise<void>}
 */
export async function mount(options = {}) {
    if (activeMountPromise) return activeMountPromise;
    if (isMounted && !options.force) return;

    activeMountPromise = (async () => {
        isMounted = true;
        managementLifecycleScope?.dispose();
        const scope = new RouteLifecycleScope();
        managementLifecycleScope = scope;
        await initAppManagementApp(scope);
        if (!isMounted) return;
        finalizeRouteMount('app-management', { mount, destroy });
    })();

    try {
        await activeMountPromise;
    } finally {
        activeMountPromise = null;
    }
}

/**
 * Destroys and cleans up active App Management page controllers.
 */
export function destroy() {
    activeMountPromise = null;
    if (!isMounted) return;
    isMounted = false;
    managementLifecycleScope?.dispose();
    managementLifecycleScope = null;
}

mountWhenReady(mount);
