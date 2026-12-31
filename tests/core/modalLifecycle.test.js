import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
    closeAllModals,
    closeModalAnimated,
    initializeModalHistoryManager,
    isInterruptionRestricted,
    onModalClose,
    openModal
} from '../../js/utils/modalHistoryManager.js';
import { initializeGlobalInterceptors, triggerPendingModals } from '../../js/core/appEventInterceptors.js';

function createDialogNode(id = '', initialClasses = ['modal']) {
    const events = new EventTarget();
    const classes = new Set(initialClasses);
    const attrs = new Map();
    const node = {
        tagName: 'DIALOG',
        id,
        open: false,
        hidden: false,
        isConnected: true,
        innerHTML: '',
        dataset: {},
        classList: {
            add: (...tokens) => tokens.forEach(t => classes.add(t)),
            remove: (...tokens) => tokens.forEach(t => classes.delete(t)),
            contains: (token) => classes.has(token),
            toggle: (token, force) => {
                if (force === undefined) {
                    if (classes.has(token)) {
                        classes.delete(token);
                        return false;
                    }
                    classes.add(token);
                    return true;
                }
                if (force) classes.add(token);
                else classes.delete(token);
                return Boolean(force);
            }
        },
        addEventListener: events.addEventListener.bind(events),
        removeEventListener: events.removeEventListener.bind(events),
        dispatchEvent: events.dispatchEvent.bind(events),
        setAttribute: (name, value) => attrs.set(name, String(value)),
        getAttribute: (name) => attrs.get(name) ?? null,
        hasAttribute: (name) => attrs.has(name),
        removeAttribute: (name) => attrs.delete(name),
        querySelector: () => null,
        querySelectorAll: () => [],
        closest: () => null,
        contains: (other) => other === node,
        focus: () => {},
        showModal() {
            this.open = true;
        },
        close() {
            if (!this.open) return;
            this.open = false;
            this.dispatchEvent(new Event('close'));
        }
    };
    return node;
}

describe('Modal Lifecycle & Dismissal Contracts', () => {
    test('onModalClose invokes subscribers once per dismissal across animated close, closeAllModals, and guided setup', async () => {
        const prevDocument = globalThis.document;
        const prevWindow = globalThis.window;

        try {
            const modal = createDialogNode('test-dialog');
            const guidedModal = createDialogNode('guided-setup-modal');
            const body = createDialogNode('body', []);

            globalThis.document = /** @type {any} */ ({
                body,
                activeElement: null,
                getElementById: () => null,
                querySelector: () => null,
                querySelectorAll: () => []
            });
            globalThis.window = /** @type {any} */ ({
                matchMedia: () => ({ matches: true }),
                history: { state: {}, pushState: () => {}, replaceState: () => {}, back: () => {} },
                location: { pathname: '/', search: '', hash: '' }
            });

            let firstCount = 0;
            let secondCount = 0;
            const unsubscribeFirst = onModalClose(modal, () => { firstCount += 1; });
            onModalClose(modal, () => { secondCount += 1; });

            // Animated close synchronously invokes native modal.close() ('close') then 'modalClosed'
            modal.open = true;
            modal.classList.add('show');
            closeModalAnimated(modal);
            assert.equal(firstCount, 1);
            assert.equal(secondCount, 1);

            await new Promise((resolve) => queueMicrotask(resolve));

            // Bulk teardown via closeAllModals() emits both 'close' and 'modalClosed'
            modal.open = true;
            modal.classList.add('show');
            globalThis.document.querySelectorAll = (sel) => (sel.includes('dialog') ? [modal] : []);
            closeAllModals();
            assert.equal(firstCount, 2);
            assert.equal(secondCount, 2);

            await new Promise((resolve) => queueMicrotask(resolve));

            // Unsubscribing stops further invocations while sibling listeners remain active
            unsubscribeFirst();
            modal.open = true;
            modal.dispatchEvent(new CustomEvent('modalClosed', { bubbles: true }));
            assert.equal(firstCount, 2);
            assert.equal(secondCount, 3);

            // Guided setup early-return branch dispatches modalClosed symmetrically
            let guidedCount = 0;
            onModalClose(guidedModal, () => { guidedCount += 1; });
            guidedModal.open = true;
            guidedModal.classList.add('show');
            closeModalAnimated(guidedModal);
            assert.equal(guidedCount, 1);
        } finally {
            globalThis.document = prevDocument;
            globalThis.window = prevWindow;
        }
    });

    test('reduced-motion Escape dismisses only the topmost stacked modal and yields to visible load-failure-screen', () => {
        const prevDocument = globalThis.document;
        const prevWindow = globalThis.window;

        try {
            const docEvents = new EventTarget();
            const firstModal = createDialogNode('first-modal');
            const secondModal = createDialogNode('second-modal');
            const loadFailureScreen = createDialogNode('load-failure-screen', []);
            loadFailureScreen.hidden = true;

            const dialogs = [firstModal, secondModal];
            globalThis.document = /** @type {any} */ ({
                addEventListener: docEvents.addEventListener.bind(docEvents),
                removeEventListener: docEvents.removeEventListener.bind(docEvents),
                dispatchEvent: docEvents.dispatchEvent.bind(docEvents),
                body: createDialogNode('body', []),
                activeElement: null,
                getElementById: (id) => {
                    if (id === 'first-modal') return firstModal;
                    if (id === 'second-modal') return secondModal;
                    if (id === 'load-failure-screen') return loadFailureScreen;
                    return null;
                },
                querySelector: () => null,
                querySelectorAll: (sel) => {
                    if (sel.includes('.modal.show') || sel.includes('dialog')) {
                        return dialogs.filter(d => d.open || d.classList.contains('show'));
                    }
                    return [];
                }
            });
            globalThis.window = /** @type {any} */ ({
                matchMedia: () => ({ matches: true }),
                history: { state: {}, pushState: () => {}, replaceState: () => {}, back: () => {} },
                location: { pathname: '/', search: '', hash: '' },
                addEventListener: () => {},
                removeEventListener: () => {}
            });

            initializeModalHistoryManager();
            initializeGlobalInterceptors();

            openModal(firstModal);
            openModal(secondModal);
            assert.equal(firstModal.open, true);
            assert.equal(secondModal.open, true);

            loadFailureScreen.hidden = false;
            docEvents.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
            assert.equal(firstModal.open, true);
            assert.equal(secondModal.open, true);

            loadFailureScreen.hidden = true;
            docEvents.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
            assert.equal(secondModal.open, false);
            assert.equal(firstModal.open, true);

            docEvents.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
            assert.equal(firstModal.open, false);
        } finally {
            globalThis.document = prevDocument;
            globalThis.window = prevWindow;
        }
    });

    test('isInterruptionRestricted gates startup interruptions cleanly and triggerPendingModals drains once unrestricted', () => {
        const prevDocument = globalThis.document;
        const prevWindow = globalThis.window;

        try {
            const guidedModal = createDialogNode('guided-setup-modal');
            const commitsModal = createDialogNode('commits-modal');
            const commitsBody = createDialogNode('commits-modal-body', []);

            globalThis.document = /** @type {any} */ ({
                body: createDialogNode('body', []),
                activeElement: null,
                addEventListener: () => {},
                getElementById: (id) => ({
                    'guided-setup-modal': guidedModal,
                    'commits-modal': commitsModal,
                    'commits-modal-body': commitsBody
                }[id] || null),
                querySelector: () => null,
                querySelectorAll: () => []
            });
            globalThis.window = /** @type {any} */ ({
                isAppStartingUp: true,
                isTourPending: false,
                isTourRunning: false,
                pendingChangelogContent: null,
                pendingCommits: [{ hash: 'abc1234', subject: 'fix(modals): verify pending modal drain' }],
                matchMedia: () => ({ matches: true }),
                history: { state: {}, pushState: () => {}, replaceState: () => {}, back: () => {} },
                location: { pathname: '/', search: '', hash: '' }
            });

            assert.equal(isInterruptionRestricted(), true);
            assert.equal(isInterruptionRestricted({ checkStartup: false, checkTourFlags: false }), false);

            triggerPendingModals();
            assert.ok(Array.isArray(globalThis.window.pendingCommits));

            globalThis.window.isAppStartingUp = false;
            guidedModal.open = true;
            assert.equal(isInterruptionRestricted(), true);
            triggerPendingModals();
            assert.ok(Array.isArray(globalThis.window.pendingCommits));

            guidedModal.open = false;
            assert.equal(isInterruptionRestricted(), false);
            triggerPendingModals();
            assert.equal(globalThis.window.pendingCommits, null);
            assert.equal(commitsModal.open, true);
        } finally {
            globalThis.document = prevDocument;
            globalThis.window = prevWindow;
        }
    });
});
