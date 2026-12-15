/**
 * Ambient type declarations for OreCalc global environment and DOM extensions.
 */

declare global {
    interface Window {
        __ENV__?: {
            APP_VERSION?: string;
            API_BASE_URL?: string;
            PUBLIC_API_BASE_URL?: string;
            PUBLIC_TURNSTILE_SITE_KEY?: string;
            SVG_SPRITE_URL?: string;
            [key: string]: any;
        };
        __APP_BOOT_STAGE__?: string;
        __APP_INITIALIZED__?: boolean;
        __APP_LOADED_STATUS__?: boolean;
        __APP_LOADED__?: any;
        __DOM_CONTENT_LOADED_REGISTERED__?: boolean;
        __EMERGENCY_CLEAR_CACHE__?: () => void;
        __EMERGENCY_RESET__?: () => void;
        __FORCE_SYNC_RENDER__?: boolean;
        __REPORT_INIT_FAILURE__?: (error: any, context?: string) => void;
        __SET_BOOT_STAGE__?: (stage: string) => void;
        __WATCHDOG_DISMISS_SLOW__?: () => void;
        __WB__?: any;
        isAppStartingUp?: boolean;
        isTourPending?: boolean;
        isTourRunning?: boolean;
        sessionRandomAccent?: string | null;
        pendingChangelogContent?: any;
        pendingCommits?: any;
        resetApplication?: () => void;
        handleChunkError?: (error: any) => any;
        startTour?: (setId?: string) => Promise<string>;
        resetTour?: () => string;
        QRCodeStyling?: any;
        [key: string]: any;
    }

    const QRCodeStyling: any;
    var __APP_BUNDLE_VERSION__: string | undefined;
    var __APP_BUNDLE_TIME__: string | undefined;
    var __APP_BUNDLE_COMMITS__: Array<{ hash: string; subject: string }> | undefined;
    var __APP_CHANGELOG_DATA__: Array<{ version: string; date: string; changes: Array<{ type: string; text: string }> }> | undefined;
    var __SVG_SPRITE_URL__: string | undefined;
    const __ENV__: {
        APP_VERSION?: string;
        API_BASE_URL?: string;
        PUBLIC_API_BASE_URL?: string;
        PUBLIC_TURNSTILE_SITE_KEY?: string;
        SVG_SPRITE_URL?: string;
        [key: string]: any;
    } | undefined;

    namespace Intl {
        interface Locale {
            weekInfo?: {
                firstDay?: number;
                minDays?: number;
                weekend?: number[];
            };
            getWeekInfo?: () => {
                firstDay?: number;
                minDays?: number;
                weekend?: number[];
            };
        }
    }

    interface DOMStringMap {
        [key: string]: any;
    }

    interface Node {
        [key: string]: any;
    }

    interface HTMLElement {
        __animationFrameId?: number | null;
        _currentNumericValue?: number;
        [key: string]: any;
    }

    interface Element {
        __animationFrameId?: number | null;
        _currentNumericValue?: number;
        [key: string]: any;
    }

    interface Navigator {
        sendBeacon(url: string | URL, data?: BodyInit | null): boolean;
        [key: string]: any;
    }

    interface EventTarget {
        [key: string]: any;
    }

    interface Event {
        [key: string]: any;
    }

    interface MouseEvent {
        [key: string]: any;
    }

    interface HTMLInputElement {
        [key: string]: any;
    }

    interface HTMLSelectElement {
        [key: string]: any;
    }

    interface HTMLIFrameElement {
        [key: string]: any;
    }
}

export {};
