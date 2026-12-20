import { translate } from '../../i18n/translator.js';
import { escapeHTML, sanitizeHTML } from '../../utils/stringUtils.js';
import { validatePlayerTagInput } from '../../utils/playerTagValidator.js';
import { getAddPlayerHelpContent, hideCardHelpPopover, isCardHelpPopoverPinned, showCardHelpPopover } from '../../utils/cardHelpPopover.js';
import { canDismissModalOnEscape, closeModalAnimated, openModal } from '../../utils/modalHistoryManager.js';
import { openPrivacyModal, openTermsOfUseModal } from '../appSettings/settingsLegalModals.js';
import { enhanceClipboardInput, triggerAutoPaste } from '../common/clipboardInputController.js';

const boundModals = new WeakSet();
const boundStandaloneKeydownScopes = new WeakSet();
let hasAttachedGlobalKeydown = false;
/** @type {((tag: string) => Promise<any>) | null} */
let activeOnLoadPlayer = null;
/** @type {HTMLElement | null} */
let activeStandaloneModal = null;
/** @type {(() => void) | null} */
let activeStandaloneCloseFn = null;

function handleStandaloneAddPlayerKeydown(e) {
    if (e.key !== 'Escape' || typeof document === 'undefined') return;
    const activeModal = document.getElementById('add-player-modal');
    if (!activeModal || activeModal !== activeStandaloneModal) return;
    if (!canDismissModalOnEscape(activeModal)) return;
    activeStandaloneCloseFn?.();
}

/**
 * Initializes the Add Player modal for standalone applications.
 *
 * @param {Object} options
 * @param {(tag: string) => Promise<any>} options.onLoadPlayer - Callback to load a player tag.
 * @param {any} [options.scope=null] - Optional route lifecycle scope for listener cleanup.
 * @returns {{ openAddPlayerModal: () => void, closeAddPlayerModal: () => void }} Modal controller methods.
 */
export function initStandaloneAddPlayerModal({ onLoadPlayer, scope = null }) {
    activeOnLoadPlayer = onLoadPlayer;
    const modal = /** @type {HTMLDialogElement | null} */ (document.getElementById('add-player-modal'));
    const tagInput = /** @type {HTMLInputElement | null} */ (document.getElementById('player-tag-input-modal'));
    const loadBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('load-player-modal-btn'));
    const cancelBtn = document.getElementById('cancel-add-player-modal-btn') || document.getElementById('cancel-add-player-button');
    const closeBtn = document.getElementById('close-add-player-modal-btn');
    const infoBtn = document.getElementById('add-player-modal-info-btn');
    const errorEl = document.getElementById('player-tag-error-message');
    const guidedBtn = /** @type {HTMLElement | null} */ (document.getElementById('add-player-guided-setup-btn'));

    if (guidedBtn) {
        guidedBtn.hidden = true;
    }

    const openAddPlayerModal = () => {
        const currentModal = /** @type {HTMLDialogElement | null} */ (document.getElementById('add-player-modal')) || modal;
        const currentInput = /** @type {HTMLInputElement | null} */ (document.getElementById('player-tag-input-modal')) || tagInput;
        const currentLoadBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('load-player-modal-btn')) || loadBtn;
        const currentErrorEl = document.getElementById('player-tag-error-message') || errorEl;
        if (!currentModal) return;
        if (currentInput) {
            currentInput.value = '';
            currentInput.classList.remove('input-error', 'shake');
            currentInput.removeAttribute('aria-invalid');
        }
        if (currentErrorEl) {
            currentErrorEl.textContent = '';
            currentErrorEl.classList.remove('show');
        }
        if (currentLoadBtn) {
            currentLoadBtn.disabled = true;
            currentLoadBtn.textContent = translate('actions.load') || 'Load';
        }
        openModal(currentModal);
        if (currentInput) {
            enhanceClipboardInput(currentInput);
            void triggerAutoPaste(currentInput);
        }
        currentInput?.focus();
    };

    const closeAddPlayerModal = () => {
        const currentModal = /** @type {HTMLDialogElement | null} */ (document.getElementById('add-player-modal')) || modal;
        const currentInput = /** @type {HTMLInputElement | null} */ (document.getElementById('player-tag-input-modal')) || tagInput;
        const currentErrorEl = document.getElementById('player-tag-error-message') || errorEl;
        if (!currentModal) return;
        if (currentErrorEl) {
            currentErrorEl.textContent = '';
            currentErrorEl.classList.remove('show');
        }
        if (currentInput) {
            currentInput.classList.remove('input-error', 'shake');
            currentInput.removeAttribute('aria-invalid');
        }
        closeModalAnimated(currentModal);
    };

    if (modal && tagInput && loadBtn && !boundModals.has(modal)) {
        boundModals.add(modal);

        tagInput.addEventListener('input', (e) => {
            const inputTarget = /** @type {HTMLInputElement} */ (e.target);
            inputTarget.value = inputTarget.value.toUpperCase();
            validatePlayerTagInput(tagInput, errorEl, { allowEmpty: true });
            loadBtn.disabled = inputTarget.value.trim().length === 0;
        });

        const handleSubmit = async () => {
            const { cleanedTag, isValid } = validatePlayerTagInput(tagInput, errorEl);
            if (isValid && cleanedTag) {
                const originalText = loadBtn.textContent;
                try {
                    loadBtn.disabled = true;
                    loadBtn.textContent = translate('status.loading') || 'Loading...';
                    const handler = activeOnLoadPlayer || onLoadPlayer;
                    const result = await handler(cleanedTag);
                    if (result?.success !== false) {
                        closeAddPlayerModal();
                    } else {
                        const rawMsg = result?.errorType || result?.message || 'apiErrors.notFound';
                        const isTranslationKey = typeof rawMsg === 'string' && (rawMsg.startsWith('apiErrors.') || rawMsg.startsWith('errors.'));
                        const htmlMsg = isTranslationKey
                            ? translate('errors.fetchPlayerFailed', { error: escapeHTML(translate(rawMsg)) })
                            : rawMsg;
                        if (errorEl) {
                            errorEl.innerHTML = sanitizeHTML(htmlMsg);
                            errorEl.classList.add('show');
                        }
                        tagInput.classList.add('input-error');
                        tagInput.classList.remove('shake');
                        void tagInput.offsetWidth;
                        tagInput.classList.add('shake');
                    }
                } catch (err) {
                    const rawErr = err?.message || 'apiErrors.notFound';
                    const isTranslationKey = typeof rawErr === 'string' && (rawErr.startsWith('apiErrors.') || rawErr.startsWith('errors.'));
                    const translatedInner = isTranslationKey ? translate(rawErr) : rawErr;
                    const errorMsg = translate('errors.fetchPlayerFailed', { error: escapeHTML(translatedInner) }) || translate('apiErrors.notFound');
                    if (errorEl) {
                        errorEl.innerHTML = sanitizeHTML(errorMsg);
                        errorEl.classList.add('show');
                    }
                    tagInput.classList.add('input-error');
                    tagInput.classList.remove('shake');
                    void tagInput.offsetWidth;
                    tagInput.classList.add('shake');
                } finally {
                    loadBtn.disabled = false;
                    loadBtn.textContent = originalText;
                }
            } else if (!cleanedTag) {
                if (errorEl) {
                    errorEl.textContent = translate('errors.playerTagRequired') || 'Please enter a player tag';
                }
                if (errorEl) errorEl.classList.add('show');
                tagInput.classList.add('input-error');
            }
        };

        loadBtn.addEventListener('click', handleSubmit);

        tagInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                if (e.isComposing || e.keyCode === 229) return;
                e.preventDefault();
                if (!loadBtn.disabled) {
                    handleSubmit();
                }
            }
        });

        cancelBtn?.addEventListener('click', closeAddPlayerModal);
        closeBtn?.addEventListener('click', closeAddPlayerModal);

        infoBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            showCardHelpPopover(infoBtn, getAddPlayerHelpContent(), { isToggle: true });
        });
        infoBtn?.addEventListener('pointerenter', (e) => {
            if (e.pointerType === 'touch') return;
            showCardHelpPopover(infoBtn, getAddPlayerHelpContent(), { isToggle: false });
        });
        infoBtn?.addEventListener('pointerleave', (e) => {
            if (e.pointerType === 'touch') return;
            const related = /** @type {Node | null} */ (e.relatedTarget);
            if (related && document.getElementById('card-help-popover')?.contains(related)) return;
            if (!isCardHelpPopoverPinned()) {
                hideCardHelpPopover();
            }
        });

        modal.addEventListener('click', (e) => {
            const target = /** @type {HTMLElement} */ (e.target);
            if (target.closest('#add-player-terms-link')) {
                e.preventDefault();
                openTermsOfUseModal();
                return;
            }
            if (target.closest('#add-player-privacy-link')) {
                e.preventDefault();
                openPrivacyModal();
                return;
            }
            if (e.target === modal) {
                closeAddPlayerModal();
            }
        });
    }

    if (modal) {
        activeStandaloneModal = modal;
        activeStandaloneCloseFn = closeAddPlayerModal;

        if (scope && typeof scope.listen === 'function') {
            if (!boundStandaloneKeydownScopes.has(scope)) {
                boundStandaloneKeydownScopes.add(scope);
                scope.listen(document, 'keydown', handleStandaloneAddPlayerKeydown);
                scope.track?.(() => {
                    if (activeStandaloneModal === modal) {
                        activeStandaloneModal = null;
                        activeStandaloneCloseFn = null;
                    }
                });
            }
        } else if (!hasAttachedGlobalKeydown && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            hasAttachedGlobalKeydown = true;
            document.addEventListener('keydown', handleStandaloneAddPlayerKeydown);
        }
    }

    return {
        openAddPlayerModal,
        closeAddPlayerModal
    };
}
