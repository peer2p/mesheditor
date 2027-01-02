import { PromptHistoryEntry, PromptHistoryStore } from '../services/PromptHistoryStore';
import { renderEditorIcons } from '../utils/editorIcons';

export type PromptAreaSubmitMode = 'enter' | 'mod-enter' | 'none';
export type PromptAreaToastType = 'info' | 'success' | 'warning' | 'error';

export interface PromptAreaSubmitPayload {
  prompt: string;
  images: string[];
  source: 'keyboard' | 'button' | 'api';
}

export interface PromptAreaOptions {
  /** Unique per-instance identifier for isolated prompt history (e.g. 'ai-agent', 'shader-studio'). */
  historyId?: string;
  /** Optional custom PromptHistoryStore instance (defaults to PromptHistoryStore.forId(historyId)). */
  historyStore?: PromptHistoryStore;
  /** Optional ID on the root `.pa-root` container. */
  id?: string;
  /** Exact ID applied to the inner `<textarea>` element (preserves label[for] & external queries). */
  textareaId?: string;
  /** Optional ID applied to the image attachment strip container. */
  attachmentsId?: string;
  /** Optional ID applied to the built-in voice button. */
  voiceBtnId?: string;
  /** Optional ID applied to the built-in attach-image button. */
  attachBtnId?: string;
  /** Placeholder text for the prompt textarea. */
  placeholder?: string;
  /** Accessible label for the textarea when no external <label for="..."> exists. */
  ariaLabel?: string;
  /** Initial textarea value. */
  value?: string;
  /** Initial attached image data URLs. */
  images?: string[];
  /** Default visible row count (default: 3, compact: 2). */
  rows?: number;
  /** Compact visual density for embedded cards and secondary fields. */
  compact?: boolean;
  /** Disable all editing and controls. */
  disabled?: boolean;
  /** Make textarea read-only. */
  readOnly?: boolean;
  /** Enable clipboard paste, drag & drop, and file-picker image attachments (default: true). */
  allowImages?: boolean;
  /** Enable Web Speech API voice dictation (default: true). */
  allowVoice?: boolean;
  /** Enable per-instance prompt history paging via ArrowUp/ArrowDown and pager controls (default: true). */
  allowHistory?: boolean;
  /** Keyboard submit behavior: 'enter' (Enter / Cmd+Enter), 'mod-enter' (Cmd/Ctrl+Enter), or 'none'. */
  submitMode?: PromptAreaSubmitMode;
  /** Automatically persist submitted prompt + images to history (default: true). */
  autoRecordHistory?: boolean;
  /** Clear textarea and images after submit callback runs (default: false). */
  clearOnSubmit?: boolean;
  /** Maximum number of attached images allowed (default: 12). */
  maxImages?: number;
  /** Additional CSS class(es) added to `.pa-root`. */
  className?: string;
  /** Optional custom async file -> data URL processor (e.g. for downscaling). */
  processImageFile?: (file: File) => Promise<string | null>;
  /** Fired when user submits via Enter / Cmd+Enter or `submit()`. */
  onSubmit?: (payload: PromptAreaSubmitPayload) => void | Promise<void>;
  /** Fired whenever textarea text changes (typing, voice dictation, history paging). */
  onChange?: (value: string) => void;
  /** Fired whenever attached images change. */
  onImagesChange?: (images: string[]) => void;
  /** Toast notification callback (wired to app.showToast). */
  onToast?: (message: string, type?: PromptAreaToastType) => void;
  /** Custom image preview lightbox handler (falls back to #aiImagePreviewModal or built-in dialog). */
  onPreviewImage?: (dataUrl: string, label: string) => void;
}

interface PromptDraft {
  prompt: string;
  images: string[];
}

interface ExternalPasteBinding {
  target: EventTarget;
  handler: EventListener;
}

let nextPromptAreaUid = 1;

function extractClipboardImageFiles(e: ClipboardEvent): File[] {
  const files: File[] = [];
  const items = e.clipboardData?.items;
  if (items && items.length > 0) {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item && item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
  }
  if (files.length === 0 && e.clipboardData?.files && e.clipboardData.files.length > 0) {
    for (let i = 0; i < e.clipboardData.files.length; i++) {
      const file = e.clipboardData.files[i];
      if (file && file.type && file.type.startsWith('image/')) {
        files.push(file);
      }
    }
  }
  return files;
}

function isCaretOnFirstLine(textarea: HTMLTextAreaElement): boolean {
  if (textarea.selectionStart !== textarea.selectionEnd) return false;
  const pos = textarea.selectionStart ?? 0;
  if (pos === 0) return true;
  const before = textarea.value.slice(0, pos);
  return !before.includes('\n');
}

function isCaretOnLastLine(textarea: HTMLTextAreaElement): boolean {
  if (textarea.selectionStart !== textarea.selectionEnd) return false;
  const pos = textarea.selectionEnd ?? textarea.value.length;
  const after = textarea.value.slice(pos);
  return !after.includes('\n');
}

/**
 * Reusable, unified AI Prompt Area component.
 *
 * Abstracts across every AI tool in Mesh Editor:
 * - Image attachments via clipboard paste (Cmd/Ctrl+V), Drag & Drop, and file picker,
 *   with thumbnail strip, preview lightbox, remove & clear controls.
 * - Voice dictation via Web Speech API with live pulsing indicator & single-mic coordination.
 * - Per-instance IndexedDB prompt history paging (text + images) via ArrowUp/ArrowDown
 *   and tactile Prev/Next toolbar controls with automatic unsent draft preservation.
 * - IME-safe Enter / Cmd+Enter submission and modern auto-sizing textarea layout.
 */
export class PromptArea {
  private static activeVoiceInstance: PromptArea | null = null;
  private static fallbackPreviewDialog: HTMLDialogElement | null = null;

  public readonly element: HTMLDivElement;
  public readonly textarea: HTMLTextAreaElement;
  public readonly attachmentsBar: HTMLDivElement;
  public readonly toolbar: HTMLDivElement;
  public readonly toolbarLeft: HTMLDivElement;
  public readonly toolbarRight: HTMLDivElement;
  public readonly historyId: string;
  public readonly historyStore: PromptHistoryStore;

  private readonly uid: number;
  private readonly surfaceEl: HTMLDivElement;
  private readonly dropOverlayEl: HTMLDivElement;
  private readonly voiceBannerEl: HTMLDivElement;
  private readonly fileInput: HTMLInputElement;
  private readonly attachBtn: HTMLButtonElement | null = null;
  private readonly voiceBtn: HTMLButtonElement | null = null;
  private readonly historyPagerEl: HTMLDivElement | null = null;
  private readonly historyPrevBtn: HTMLButtonElement | null = null;
  private readonly historyNextBtn: HTMLButtonElement | null = null;
  private readonly historyBadgeEl: HTMLSpanElement | null = null;

  private allowImages: boolean;
  private allowVoice: boolean;
  private allowHistory: boolean;
  private submitMode: PromptAreaSubmitMode;
  private autoRecordHistory: boolean;
  private clearOnSubmit: boolean;
  private maxImages: number;
  private disabled: boolean;
  private readOnly: boolean;

  private processImageFile?: (file: File) => Promise<string | null>;
  private onSubmitCb?: (payload: PromptAreaSubmitPayload) => void | Promise<void>;
  private onChangeCb?: (value: string) => void;
  private onImagesChangeCb?: (images: string[]) => void;
  private onToastCb?: (message: string, type?: PromptAreaToastType) => void;
  private onPreviewImageCb?: (dataUrl: string, label: string) => void;

  private images: string[] = [];
  private historyCursor: number = -1;
  private historyDraft: PromptDraft | null = null;
  private dragDepth: number = 0;

  private speechRecognition: any = null;
  private isRecordingVoice: boolean = false;
  private speechInitialPrompt: string = '';

  private readonly externalPasteBindings: ExternalPasteBinding[] = [];
  private isDestroyed: boolean = false;

  constructor(options: PromptAreaOptions = {}) {
    this.uid = nextPromptAreaUid++;
    this.allowImages = options.allowImages !== false;
    this.allowVoice = options.allowVoice !== false;
    this.allowHistory = options.allowHistory !== false;
    this.submitMode = options.submitMode ?? 'mod-enter';
    this.autoRecordHistory = options.autoRecordHistory !== false;
    this.clearOnSubmit = Boolean(options.clearOnSubmit);
    this.maxImages = Math.max(1, options.maxImages ?? 12);
    this.disabled = Boolean(options.disabled);
    this.readOnly = Boolean(options.readOnly);

    this.processImageFile = options.processImageFile;
    this.onSubmitCb = options.onSubmit;
    this.onChangeCb = options.onChange;
    this.onImagesChangeCb = options.onImagesChange;
    this.onToastCb = options.onToast;
    this.onPreviewImageCb = options.onPreviewImage;

    const resolvedHistoryId =
      (options.historyId || options.textareaId || options.id || `prompt-${this.uid}`).trim();
    this.historyId = resolvedHistoryId;
    this.historyStore = options.historyStore ?? PromptHistoryStore.forId(resolvedHistoryId);

    // Root container
    this.element = document.createElement('div');
    this.element.className = 'pa-root';
    if (options.compact) this.element.classList.add('pa-compact');
    if (options.className) {
      for (const cls of options.className.split(/\s+/).filter(Boolean)) {
        this.element.classList.add(cls);
      }
    }
    if (options.id) {
      this.element.id = options.id;
    }
    this.element.dataset.historyId = this.historyId;
    (this.element as any)._promptArea = this;

    // Unified elevated surface card
    this.surfaceEl = document.createElement('div');
    this.surfaceEl.className = 'pa-surface';
    this.element.appendChild(this.surfaceEl);

    // Drag & drop glass overlay
    this.dropOverlayEl = document.createElement('div');
    this.dropOverlayEl.className = 'pa-drop-overlay';
    this.dropOverlayEl.setAttribute('aria-hidden', 'true');
    this.dropOverlayEl.innerHTML = `
      <span class="pa-drop-badge">
        <i class="app-icon" data-lucide="image"></i>
        <span>Drop reference images to attach</span>
      </span>
    `;
    this.surfaceEl.appendChild(this.dropOverlayEl);

    // Attachments strip (inside top of composer card)
    this.attachmentsBar = document.createElement('div');
    this.attachmentsBar.className = 'pa-attachments';
    if (options.attachmentsId) {
      this.attachmentsBar.id = options.attachmentsId;
    }
    this.attachmentsBar.style.display = 'none';
    this.attachmentsBar.setAttribute('role', 'list');
    this.attachmentsBar.setAttribute('aria-label', 'Attached reference images');
    this.surfaceEl.appendChild(this.attachmentsBar);

    // Textarea wrap
    const editorWrap = document.createElement('div');
    editorWrap.className = 'pa-editor-wrap';
    this.surfaceEl.appendChild(editorWrap);

    this.textarea = document.createElement('textarea');
    this.textarea.className = 'pa-textarea';
    this.textarea.id = options.textareaId || `paTextarea_${this.uid}`;
    this.textarea.rows = options.rows ?? (options.compact ? 2 : 3);
    this.textarea.placeholder =
      options.placeholder || 'Describe what you want the AI to create or edit...';
    if (options.ariaLabel) {
      this.textarea.setAttribute('aria-label', options.ariaLabel);
    }
    if (typeof options.value === 'string' && options.value.length > 0) {
      this.textarea.value = options.value;
    }
    this.textarea.disabled = this.disabled;
    this.textarea.readOnly = this.readOnly;
    editorWrap.appendChild(this.textarea);

    // Inline voice listening indicator pill
    this.voiceBannerEl = document.createElement('div');
    this.voiceBannerEl.className = 'pa-voice-banner';
    this.voiceBannerEl.setAttribute('role', 'status');
    this.voiceBannerEl.setAttribute('aria-live', 'polite');
    this.voiceBannerEl.style.display = 'none';
    this.voiceBannerEl.innerHTML = `
      <span class="pa-voice-dot" aria-hidden="true"></span>
      <span class="pa-voice-status-text">Listening… speak into your microphone</span>
      <button type="button" class="pa-voice-stop-pill" aria-label="Stop voice recording">Stop</button>
    `;
    this.voiceBannerEl
      .querySelector('.pa-voice-stop-pill')
      ?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.stopVoiceRecording();
      });
    this.surfaceEl.appendChild(this.voiceBannerEl);

    // Hidden file input for attaching images
    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = 'image/*';
    this.fileInput.multiple = true;
    this.fileInput.className = 'pa-file-input';
    this.fileInput.tabIndex = -1;
    this.fileInput.setAttribute('aria-hidden', 'true');
    this.surfaceEl.appendChild(this.fileInput);

    // Integrated bottom toolbar rail
    this.toolbar = document.createElement('div');
    this.toolbar.className = 'pa-toolbar';
    this.surfaceEl.appendChild(this.toolbar);

    this.toolbarLeft = document.createElement('div');
    this.toolbarLeft.className = 'pa-toolbar-left';
    this.toolbar.appendChild(this.toolbarLeft);

    this.toolbarRight = document.createElement('div');
    this.toolbarRight.className = 'pa-toolbar-right';
    this.toolbar.appendChild(this.toolbarRight);

    // Built-in Image Attach button
    if (this.allowImages) {
      const btnAttach = document.createElement('button');
      btnAttach.type = 'button';
      btnAttach.className = 'pa-btn pa-btn-attach';
      if (options.attachBtnId) btnAttach.id = options.attachBtnId;
      btnAttach.title = 'Attach Image: Select files, Drag & Drop, or Paste (Cmd/Ctrl+V)';
      btnAttach.setAttribute('aria-label', 'Attach reference image');
      btnAttach.innerHTML = `<i class="app-icon" data-lucide="image"></i>`;
      btnAttach.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.disabled || this.readOnly) return;
        this.fileInput.click();
      });
      this.toolbarLeft.appendChild(btnAttach);
      this.attachBtn = btnAttach;
    }

    // Built-in Voice Record button
    if (this.allowVoice) {
      const btnVoice = document.createElement('button');
      btnVoice.type = 'button';
      btnVoice.className = 'pa-btn pa-btn-voice';
      if (options.voiceBtnId) btnVoice.id = options.voiceBtnId;
      btnVoice.title = 'Voice Input: Record prompt using Speech-to-Text';
      btnVoice.setAttribute('aria-label', 'Record voice prompt');
      btnVoice.setAttribute('aria-pressed', 'false');
      btnVoice.innerHTML = `<i class="app-icon" data-lucide="mic"></i>`;
      btnVoice.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.disabled || this.readOnly) return;
        this.toggleVoiceRecording();
      });
      this.toolbarLeft.appendChild(btnVoice);
      this.voiceBtn = btnVoice;
    }

    // Built-in Prompt History Pager
    if (this.allowHistory) {
      const pager = document.createElement('div');
      pager.className = 'pa-history-pager';
      pager.setAttribute('role', 'group');
      pager.setAttribute('aria-label', 'Prompt history navigation');

      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'pa-history-btn pa-history-prev';
      prevBtn.title = 'Previous prompt in history (ArrowUp)';
      prevBtn.setAttribute('aria-label', 'Previous prompt in history');
      prevBtn.innerHTML = `<i class="app-icon" data-lucide="chevron-up"></i>`;
      prevBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.disabled || this.readOnly) return;
        this.pageHistoryPrevious();
      });

      const badge = document.createElement('span');
      badge.className = 'pa-history-badge';
      badge.title = 'Prompt history entries for this tool (ArrowUp / ArrowDown to browse)';
      badge.textContent = '0';

      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'pa-history-btn pa-history-next';
      nextBtn.title = 'Next prompt or current draft (ArrowDown)';
      nextBtn.setAttribute('aria-label', 'Next prompt in history');
      nextBtn.innerHTML = `<i class="app-icon" data-lucide="chevron-down"></i>`;
      nextBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.disabled || this.readOnly) return;
        this.pageHistoryNext();
      });

      pager.appendChild(prevBtn);
      pager.appendChild(badge);
      pager.appendChild(nextBtn);
      this.toolbarRight.appendChild(pager);

      this.historyPagerEl = pager;
      this.historyPrevBtn = prevBtn;
      this.historyNextBtn = nextBtn;
      this.historyBadgeEl = badge;
    }

    if (Array.isArray(options.images) && options.images.length > 0) {
      this.images = options.images.filter(Boolean).slice(0, this.maxImages);
      this.renderAttachments();
    }

    this.bindInternalEvents();
    this.syncDisabledState();
    this.syncHistoryUI();
    renderEditorIcons(this.element);

    // Hydrate IndexedDB history asynchronously and refresh pager badge once loaded
    if (this.allowHistory) {
      void this.historyStore.init().then(() => {
        if (!this.isDestroyed) {
          this.syncHistoryUI();
        }
      });
    }
  }

  /**
   * Resolves (or lazily upgrades) a `<prompt-area>` element into its `PromptArea` controller
   * and applies optional runtime configuration callbacks (`onSubmit`, `onToast`, etc.).
   */
  public static fromElement(
    el: HTMLElement | null | undefined,
    config?: Partial<PromptAreaOptions>
  ): PromptArea | null {
    if (!el) return null;
    if (el instanceof PromptAreaElement) {
      const ctrl = el.ensureController();
      if (config) ctrl.configure(config);
      return ctrl;
    }
    const existing = (el as any)._promptArea as PromptArea | undefined;
    if (existing) {
      if (config) existing.configure(config);
      return existing;
    }
    // Fallback for environments where customElements.upgrade did not run yet
    const opts = PromptArea.readOptionsFromAttributes(el);
    const slots = PromptArea.extractSlots(el);
    const ctrl = new PromptArea({ ...opts, ...config });
    el.innerHTML = '';
    el.appendChild(ctrl.element);
    ctrl.applyExtractedSlots(slots);
    (el as any)._promptArea = ctrl;
    return ctrl;
  }

  /** Stops any active voice recognition session across all PromptArea instances. */
  public static stopAllVoiceRecognition(): void {
    if (PromptArea.activeVoiceInstance) {
      PromptArea.activeVoiceInstance.stopVoiceRecording();
    }
  }

  public static readOptionsFromAttributes(el: HTMLElement): PromptAreaOptions {
    const rowsAttr = el.getAttribute('rows');
    const parsedRows = rowsAttr ? parseInt(rowsAttr, 10) : NaN;
    const maxImagesAttr = el.getAttribute('max-images');
    const parsedMax = maxImagesAttr ? parseInt(maxImagesAttr, 10) : NaN;
    const submitAttr = el.getAttribute('submit-mode');
    const submitMode: PromptAreaSubmitMode =
      submitAttr === 'enter' || submitAttr === 'mod-enter' || submitAttr === 'none'
        ? submitAttr
        : 'mod-enter';

    return {
      historyId: el.getAttribute('history-id') || undefined,
      textareaId: el.getAttribute('textarea-id') || undefined,
      attachmentsId: el.getAttribute('attachments-id') || undefined,
      voiceBtnId: el.getAttribute('voice-btn-id') || undefined,
      attachBtnId: el.getAttribute('attach-btn-id') || undefined,
      placeholder: el.getAttribute('placeholder') || undefined,
      ariaLabel: el.getAttribute('aria-label') || undefined,
      value: el.getAttribute('value') ?? undefined,
      rows: Number.isFinite(parsedRows) && parsedRows > 0 ? parsedRows : undefined,
      compact: el.hasAttribute('compact'),
      disabled: el.hasAttribute('disabled'),
      readOnly: el.hasAttribute('readonly'),
      allowImages: el.getAttribute('allow-images') !== 'false',
      allowVoice: el.getAttribute('allow-voice') !== 'false',
      allowHistory: el.getAttribute('allow-history') !== 'false',
      submitMode,
      clearOnSubmit: el.hasAttribute('clear-on-submit'),
      maxImages: Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : undefined,
      className: el.getAttribute('prompt-class') || undefined,
    };
  }

  public static extractSlots(host: HTMLElement): {
    actionsLeft: HTMLElement[];
    actionsRight: HTMLElement[];
    anchors: HTMLElement[];
    initialText: string;
  } {
    const actionsLeft: HTMLElement[] = [];
    const actionsRight: HTMLElement[] = [];
    const anchors: HTMLElement[] = [];
    let initialText = '';

    for (const child of Array.from(host.childNodes)) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const childEl = child as HTMLElement;
        const slotName = childEl.getAttribute('data-prompt-slot');
        if (slotName === 'actions-left') {
          actionsLeft.push(childEl);
        } else if (slotName === 'actions-right') {
          actionsRight.push(childEl);
        } else if (slotName === 'anchor') {
          anchors.push(childEl);
        }
      } else if (child.nodeType === Node.TEXT_NODE) {
        const txt = child.textContent || '';
        if (txt.trim()) {
          initialText += txt;
        }
      }
    }

    return { actionsLeft, actionsRight, anchors, initialText: initialText.trim() };
  }

  public applyExtractedSlots(slots: {
    actionsLeft: HTMLElement[];
    actionsRight: HTMLElement[];
    anchors: HTMLElement[];
    initialText: string;
  }): void {
    if (slots.initialText && !this.textarea.value) {
      this.textarea.value = slots.initialText;
    }

    for (const anchor of slots.anchors) {
      anchor.removeAttribute('data-prompt-slot');
      this.toolbar.insertBefore(anchor, this.toolbarLeft);
    }

    for (const leftGroup of slots.actionsLeft) {
      leftGroup.removeAttribute('data-prompt-slot');
      leftGroup.classList.add('pa-slot-actions-left');
      this.toolbarLeft.appendChild(leftGroup);
    }

    for (const rightGroup of slots.actionsRight) {
      rightGroup.removeAttribute('data-prompt-slot');
      rightGroup.classList.add('pa-slot-actions-right');
      this.toolbarRight.appendChild(rightGroup);
    }

    renderEditorIcons(this.element);
  }

  /** Updates callbacks or behavior flags on an already-mounted PromptArea. */
  public configure(config: Partial<PromptAreaOptions>): void {
    if (config.submitMode !== undefined) this.submitMode = config.submitMode;
    if (config.autoRecordHistory !== undefined) this.autoRecordHistory = config.autoRecordHistory;
    if (config.clearOnSubmit !== undefined) this.clearOnSubmit = config.clearOnSubmit;
    if (config.maxImages !== undefined) this.maxImages = Math.max(1, config.maxImages);
    if (config.processImageFile !== undefined) this.processImageFile = config.processImageFile;
    if (config.onSubmit !== undefined) this.onSubmitCb = config.onSubmit;
    if (config.onChange !== undefined) this.onChangeCb = config.onChange;
    if (config.onImagesChange !== undefined) this.onImagesChangeCb = config.onImagesChange;
    if (config.onToast !== undefined) this.onToastCb = config.onToast;
    if (config.onPreviewImage !== undefined) this.onPreviewImageCb = config.onPreviewImage;
    if (config.placeholder !== undefined) this.textarea.placeholder = config.placeholder;
    if (config.disabled !== undefined) this.setDisabled(config.disabled);
    if (config.readOnly !== undefined) this.setReadOnly(config.readOnly);
  }

  /**
   * Delegates clipboard image paste events from an outer container (e.g. a dialog tab)
   * into this PromptArea. Cleaned up automatically on `destroy()`.
   */
  public attachPasteTarget(
    target: EventTarget,
    shouldHandle?: (e: ClipboardEvent) => boolean
  ): () => void {
    const handler: EventListener = (rawEvent: Event) => {
      const e = rawEvent as ClipboardEvent;
      if (this.isDestroyed || !this.allowImages || this.disabled || this.readOnly) return;
      // Avoid double-handling events that already bubbled from inside our own element
      if (e.target instanceof Node && this.element.contains(e.target)) return;
      if (shouldHandle && !shouldHandle(e)) return;
      void this.handlePasteEvent(e);
    };
    target.addEventListener('paste', handler);
    const binding = { target, handler };
    this.externalPasteBindings.push(binding);
    return () => {
      target.removeEventListener('paste', handler);
      const idx = this.externalPasteBindings.indexOf(binding);
      if (idx >= 0) this.externalPasteBindings.splice(idx, 1);
    };
  }

  // =========================================================================
  // VALUE & FOCUS API
  // =========================================================================

  public getValue(): string {
    return this.textarea.value;
  }

  public setValue(value: string, options: { emitChange?: boolean; resetHistory?: boolean } = {}): void {
    this.textarea.value = value ?? '';
    if (options.resetHistory !== false) {
      this.resetHistoryCursor();
    }
    if (options.emitChange) {
      this.onChangeCb?.(this.textarea.value);
    }
  }

  public clear(options: { clearImages?: boolean } = {}): void {
    this.textarea.value = '';
    this.resetHistoryCursor();
    if (options.clearImages) {
      this.clearImages();
    }
    this.onChangeCb?.('');
  }

  public focus(moveCaretToEnd: boolean = false): void {
    this.textarea.focus();
    if (moveCaretToEnd) {
      const len = this.textarea.value.length;
      try {
        this.textarea.setSelectionRange(len, len);
      } catch {
        // ignore
      }
    }
  }

  public setDisabled(disabled: boolean): void {
    this.disabled = Boolean(disabled);
    this.syncDisabledState();
  }

  public setReadOnly(readOnly: boolean): void {
    this.readOnly = Boolean(readOnly);
    this.syncDisabledState();
  }

  // =========================================================================
  // IMAGE ATTACHMENTS API
  // =========================================================================

  public getImages(): string[] {
    return [...this.images];
  }

  /** Returns the live backing image array for legacy callers that push/splice before calling renderAttachments(). */
  public getImagesRef(): string[] {
    return this.images;
  }

  public setImages(urls: string[], emit: boolean = true): void {
    const clean = Array.isArray(urls) ? urls.filter(Boolean).slice(0, this.maxImages) : [];
    this.images = [...clean];
    this.renderAttachments();
    if (emit) {
      this.onImagesChangeCb?.(this.getImages());
    }
  }

  public addImages(urls: string[], emit: boolean = true): number {
    if (!this.allowImages || !Array.isArray(urls) || urls.length === 0) return 0;
    const before = this.images.length;
    for (const url of urls) {
      if (!url) continue;
      if (this.images.length >= this.maxImages) break;
      this.images.push(url);
    }
    const added = this.images.length - before;
    if (added > 0) {
      this.renderAttachments();
      if (emit) {
        this.onImagesChangeCb?.(this.getImages());
      }
    }
    return added;
  }

  public clearImages(emit: boolean = true): void {
    if (this.images.length === 0) return;
    this.images = [];
    this.renderAttachments();
    if (emit) {
      this.onImagesChangeCb?.([]);
    }
  }

  public async addImageFiles(files: File[], notifyToast: boolean = false): Promise<number> {
    if (!this.allowImages || !files || files.length === 0) return 0;
    const imageFiles = files.filter((f) => f && f.type && f.type.startsWith('image/'));
    if (imageFiles.length === 0) return 0;

    let addedCount = 0;

    const appendDataUrl = (dataUrl: string | null) => {
      if (!dataUrl || this.isDestroyed) return;
      if (this.images.length >= this.maxImages) return;
      this.images.push(dataUrl);
      addedCount += 1;
      this.renderAttachments();
      this.onImagesChangeCb?.(this.getImages());
    };

    if (this.processImageFile) {
      for (const file of imageFiles) {
        if (this.images.length >= this.maxImages) {
          this.onToastCb?.(`Maximum of ${this.maxImages} reference images reached.`, 'warning');
          break;
        }
        const dataUrl = await this.processImageFile(file);
        appendDataUrl(dataUrl);
      }
    } else {
      const pending: Promise<void>[] = [];
      for (const file of imageFiles) {
        if (this.images.length + pending.length >= this.maxImages) {
          this.onToastCb?.(`Maximum of ${this.maxImages} reference images reached.`, 'warning');
          break;
        }
        pending.push(
          new Promise<void>((resolve) => {
            try {
              const reader = new FileReader();
              reader.onload = () => {
                appendDataUrl(typeof reader.result === 'string' ? reader.result : null);
                resolve();
              };
              reader.onerror = () => resolve();
              reader.readAsDataURL(file);
            } catch {
              resolve();
            }
          })
        );
      }
      await Promise.all(pending);
    }

    if (notifyToast && addedCount > 0) {
      this.onToastCb?.(
        `Attached ${addedCount} reference image${addedCount === 1 ? '' : 's'}.`,
        'info'
      );
    }

    return addedCount;
  }

  public renderAttachments(): void {
    if (!this.attachmentsBar) return;

    if (this.images.length === 0) {
      this.attachmentsBar.style.display = 'none';
      this.attachmentsBar.innerHTML = '';
      this.surfaceEl.classList.remove('has-attachments');
      return;
    }

    this.surfaceEl.classList.add('has-attachments');
    this.attachmentsBar.style.display = 'flex';
    this.attachmentsBar.innerHTML = '';

    this.images.forEach((dataUrl, idx) => {
      const label = `Reference ${idx + 1}`;
      const thumb = document.createElement('div');
      thumb.className = 'pa-thumb ai-attachment-thumb';
      thumb.setAttribute('role', 'listitem');

      const previewBtn = document.createElement('button');
      previewBtn.type = 'button';
      previewBtn.className = 'pa-thumb-preview ai-attachment-preview-btn';
      previewBtn.title = `Preview ${label}`;
      previewBtn.setAttribute('aria-label', `Preview ${label}`);

      const img = document.createElement('img');
      img.src = dataUrl;
      img.alt = label;
      previewBtn.appendChild(img);
      previewBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openImagePreview(dataUrl, label);
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'pa-thumb-remove ai-attachment-remove';
      removeBtn.title = `Remove ${label}`;
      removeBtn.setAttribute('aria-label', `Remove ${label}`);
      removeBtn.innerHTML = '&times;';
      removeBtn.disabled = this.disabled || this.readOnly;
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.disabled || this.readOnly) return;
        this.images.splice(idx, 1);
        this.renderAttachments();
        this.onImagesChangeCb?.(this.getImages());
      });

      thumb.appendChild(previewBtn);
      thumb.appendChild(removeBtn);
      this.attachmentsBar.appendChild(thumb);
    });

    if (this.images.length >= 2 && !this.disabled && !this.readOnly) {
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'pa-attachments-clear';
      clearBtn.title = 'Remove all attached images';
      clearBtn.setAttribute('aria-label', 'Clear all attached images');
      clearBtn.innerHTML = `<i class="app-icon" data-lucide="x"></i><span>Clear</span>`;
      clearBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.clearImages(true);
      });
      this.attachmentsBar.appendChild(clearBtn);
      renderEditorIcons(clearBtn);
    }
  }

  // =========================================================================
  // PROMPT HISTORY PAGING API
  // =========================================================================

  public async recordHistory(promptOverride?: string, imagesOverride?: string[]): Promise<void> {
    if (!this.allowHistory) return;
    const text = (promptOverride !== undefined ? promptOverride : this.textarea.value).trim();
    const imgs = imagesOverride !== undefined ? imagesOverride : this.images;
    if (!text && imgs.length === 0) return;

    await this.historyStore.addEntry(text, imgs);
    this.resetHistoryCursor();
    this.syncHistoryUI();
  }

  public resetHistoryCursor(): void {
    this.historyCursor = -1;
    this.historyDraft = null;
    this.syncHistoryUI();
  }

  public pageHistoryPrevious(): boolean {
    if (!this.allowHistory) return false;
    const entries = this.historyStore.getEntries();
    if (entries.length === 0) {
      this.syncHistoryUI();
      return false;
    }

    if (this.historyCursor === -1) {
      this.historyDraft = {
        prompt: this.textarea.value,
        images: [...this.images],
      };
      this.historyCursor = entries.length - 1;
    } else if (this.historyCursor > 0) {
      this.historyCursor -= 1;
    } else {
      this.syncHistoryUI();
      return false;
    }

    this.applyHistoryEntry(entries[this.historyCursor]);
    this.syncHistoryUI();
    return true;
  }

  public pageHistoryNext(): boolean {
    if (!this.allowHistory || this.historyCursor === -1) return false;
    const entries = this.historyStore.getEntries();

    if (this.historyCursor < entries.length - 1) {
      this.historyCursor += 1;
      this.applyHistoryEntry(entries[this.historyCursor]);
      this.syncHistoryUI();
      return true;
    }

    // Return to unsent draft
    const draft = this.historyDraft || { prompt: '', images: [] };
    this.historyCursor = -1;
    this.historyDraft = null;
    this.textarea.value = draft.prompt;
    if (this.allowImages) {
      this.images = [...draft.images];
      this.renderAttachments();
      this.onImagesChangeCb?.(this.getImages());
    }
    this.onChangeCb?.(this.textarea.value);
    this.syncHistoryUI();
    return true;
  }

  private applyHistoryEntry(entry: PromptHistoryEntry): void {
    this.textarea.value = entry.prompt;
    if (this.allowImages) {
      this.images = [...(entry.images || [])];
      this.renderAttachments();
      this.onImagesChangeCb?.(this.getImages());
    }
    this.onChangeCb?.(this.textarea.value);
  }

  public syncHistoryUI(): void {
    if (!this.historyPagerEl || !this.historyPrevBtn || !this.historyNextBtn || !this.historyBadgeEl) {
      return;
    }
    const total = this.historyStore.getEntries().length;
    const isBrowsing = this.historyCursor !== -1;

    this.historyPagerEl.classList.toggle('is-browsing', isBrowsing);
    this.historyPagerEl.classList.toggle('is-empty', total === 0);

    if (isBrowsing && total > 0) {
      this.historyBadgeEl.textContent = `${this.historyCursor + 1}/${total}`;
      this.historyPrevBtn.disabled = this.disabled || this.readOnly || this.historyCursor <= 0;
      this.historyNextBtn.disabled = this.disabled || this.readOnly;
    } else {
      this.historyBadgeEl.textContent = total > 0 ? String(total) : '0';
      this.historyPrevBtn.disabled = this.disabled || this.readOnly || total === 0;
      this.historyNextBtn.disabled = true;
    }
  }

  // =========================================================================
  // VOICE RECORDING (SPEECH-TO-TEXT) API
  // =========================================================================

  public get isRecording(): boolean {
    return this.isRecordingVoice;
  }

  public toggleVoiceRecording(): void {
    if (this.isRecordingVoice) {
      this.stopVoiceRecording();
    } else {
      this.startVoiceRecording();
    }
  }

  public startVoiceRecording(): void {
    if (!this.allowVoice || this.disabled || this.readOnly) return;

    const SpeechRecognitionClass =
      typeof window !== 'undefined'
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;

    if (!SpeechRecognitionClass) {
      this.onToastCb?.('Speech recognition is not supported in this browser.', 'warning');
      return;
    }

    // Ensure only one PromptArea records at any time
    if (PromptArea.activeVoiceInstance && PromptArea.activeVoiceInstance !== this) {
      PromptArea.activeVoiceInstance.stopVoiceRecording();
    }

    try {
      const recognition = new SpeechRecognitionClass();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang =
        typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-US';

      this.speechInitialPrompt = this.textarea.value || '';

      recognition.onstart = () => {
        if (this.isDestroyed) {
          try {
            recognition.stop();
          } catch {
            // ignore
          }
          return;
        }
        this.isRecordingVoice = true;
        PromptArea.activeVoiceInstance = this;
        this.syncVoiceUI(true);
        this.onToastCb?.('Listening... Speak into your microphone.', 'info');
      };

      recognition.onresult = (event: any) => {
        if (this.isDestroyed) return;
        let interimTranscript = '';
        let finalTranscript = '';

        if (event && event.results) {
          for (let i = 0; i < event.results.length; ++i) {
            const res = event.results[i];
            if (res && res[0]) {
              if (res.isFinal) {
                finalTranscript += res[0].transcript;
              } else {
                interimTranscript += res[0].transcript;
              }
            }
          }
        }

        const spoken = `${finalTranscript} ${interimTranscript}`.trim();
        const base = this.speechInitialPrompt.trim();
        this.textarea.value = base ? (spoken ? `${base} ${spoken}` : base) : spoken;
        this.textarea.scrollTop = this.textarea.scrollHeight;
        this.resetHistoryCursor();
        this.onChangeCb?.(this.textarea.value);
        this.textarea.dispatchEvent(new Event('input', { bubbles: true }));
      };

      recognition.onerror = (event: any) => {
        const errType = event?.error;
        console.warn('[PromptArea Voice] Error:', errType);
        if (errType === 'not-allowed') {
          this.onToastCb?.('Microphone access was denied.', 'error');
        } else if (errType !== 'no-speech' && errType !== 'aborted') {
          this.onToastCb?.(`Speech recognition error: ${errType || 'unknown'}`, 'warning');
        }
        this.stopVoiceRecording();
      };

      recognition.onend = () => {
        this.cleanupVoiceState();
      };

      this.speechRecognition = recognition;
      recognition.start();
    } catch (err: any) {
      console.error('[PromptArea Voice] Failed to start:', err);
      this.onToastCb?.('Failed to start speech recognition.', 'error');
      this.cleanupVoiceState();
    }
  }

  public stopVoiceRecording(): void {
    if (this.speechRecognition) {
      try {
        this.speechRecognition.stop();
      } catch {
        // ignore
      }
    }
    this.cleanupVoiceState();
  }

  private cleanupVoiceState(): void {
    this.isRecordingVoice = false;
    this.speechRecognition = null;
    if (PromptArea.activeVoiceInstance === this) {
      PromptArea.activeVoiceInstance = null;
    }
    this.syncVoiceUI(false);
  }

  private syncVoiceUI(recording: boolean): void {
    this.surfaceEl.classList.toggle('is-recording', recording);
    this.voiceBannerEl.style.display = recording ? 'flex' : 'none';
    if (this.voiceBtn) {
      this.voiceBtn.classList.toggle('is-recording', recording);
      this.voiceBtn.classList.toggle('btn-recording', recording);
      this.voiceBtn.setAttribute('aria-pressed', recording ? 'true' : 'false');
      this.voiceBtn.title = recording
        ? 'Listening... Speak into your microphone (click to stop)'
        : 'Voice Input: Record prompt using Speech-to-Text';
    }
  }

  // =========================================================================
  // SUBMIT & EVENTS
  // =========================================================================

  public submit(source: 'keyboard' | 'button' | 'api' = 'api'): void {
    if (this.disabled) return;
    if (this.isRecordingVoice) {
      this.stopVoiceRecording();
    }
    const prompt = this.textarea.value.trim();
    const images = this.getImages();

    if (this.autoRecordHistory && (prompt || images.length > 0)) {
      void this.recordHistory(prompt, images);
    }

    this.onSubmitCb?.({ prompt, images, source });

    this.element.dispatchEvent(
      new CustomEvent('prompt-submit', {
        bubbles: true,
        composed: true,
        detail: { prompt, images, source },
      })
    );

    if (this.clearOnSubmit) {
      this.clear({ clearImages: true });
    }
  }

  private bindInternalEvents(): void {
    // Hidden file input selection
    this.fileInput.addEventListener('change', () => {
      const files = this.fileInput.files ? Array.from(this.fileInput.files) : [];
      this.fileInput.value = '';
      if (files.length > 0) {
        void this.addImageFiles(files, false);
      }
    });

    // Clipboard image paste inside PromptArea
    this.element.addEventListener('paste', (e: ClipboardEvent) => {
      if (!this.allowImages || this.disabled || this.readOnly) return;
      void this.handlePasteEvent(e);
    });

    // Drag & drop images onto PromptArea
    this.surfaceEl.addEventListener('dragenter', (e: DragEvent) => {
      if (!this.allowImages || this.disabled || this.readOnly) return;
      if (!this.hasDraggedFiles(e)) return;
      e.preventDefault();
      this.dragDepth += 1;
      this.surfaceEl.classList.add('is-dragover');
    });

    this.surfaceEl.addEventListener('dragover', (e: DragEvent) => {
      if (!this.allowImages || this.disabled || this.readOnly) return;
      if (!this.hasDraggedFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      this.surfaceEl.classList.add('is-dragover');
    });

    this.surfaceEl.addEventListener('dragleave', () => {
      if (this.dragDepth > 0) this.dragDepth -= 1;
      if (this.dragDepth === 0) {
        this.surfaceEl.classList.remove('is-dragover');
      }
    });

    this.surfaceEl.addEventListener('drop', (e: DragEvent) => {
      this.dragDepth = 0;
      this.surfaceEl.classList.remove('is-dragover');
      if (!this.allowImages || this.disabled || this.readOnly) return;
      const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
      const imgs = files.filter((f) => f.type && f.type.startsWith('image/'));
      if (imgs.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        void this.addImageFiles(imgs, true);
      }
    });

    // Manual text edits reset history browsing cursor
    this.textarea.addEventListener('input', () => {
      if (this.historyCursor !== -1) {
        this.historyCursor = -1;
        this.historyDraft = null;
        this.syncHistoryUI();
      }
      this.onChangeCb?.(this.textarea.value);
    });

    // Keyboard shortcuts: IME-safe submit + ArrowUp/ArrowDown history paging
    this.textarea.addEventListener('keydown', (e: KeyboardEvent) => {
      if (this.disabled) return;

      // IME-safe Enter handling (Modern Web Guidance: check isComposing + Safari keyCode 229)
      if (e.key === 'Enter' && this.submitMode !== 'none') {
        const isModEnter = e.metaKey || e.ctrlKey;
        const shouldSubmit =
          this.submitMode === 'enter'
            ? !e.shiftKey || isModEnter
            : isModEnter;

        if (shouldSubmit) {
          e.preventDefault();
          if (e.isComposing || e.keyCode === 229) {
            return;
          }
          this.submit('keyboard');
          return;
        }
      }

      if (!this.allowHistory || this.readOnly) return;

      if (e.key === 'ArrowUp' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
        const entries = this.historyStore.getEntries();
        const canStartPaging =
          this.historyCursor === -1 &&
          (this.textarea.value === '' || isCaretOnFirstLine(this.textarea));
        if (entries.length > 0 && (this.historyCursor !== -1 || canStartPaging)) {
          e.preventDefault();
          this.pageHistoryPrevious();
        }
        return;
      }

      if (
        e.key === 'ArrowDown' &&
        !e.shiftKey &&
        !e.altKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        this.historyCursor !== -1
      ) {
        if (isCaretOnLastLine(this.textarea) || this.textarea.value === '') {
          e.preventDefault();
          this.pageHistoryNext();
        }
      }
    });
  }

  private async handlePasteEvent(e: ClipboardEvent): Promise<void> {
    const imageFiles = extractClipboardImageFiles(e);
    if (imageFiles.length === 0) return;
    e.preventDefault();
    await this.addImageFiles(imageFiles, true);
  }

  private hasDraggedFiles(e: DragEvent): boolean {
    const types = e.dataTransfer?.types;
    if (!types) return false;
    return Array.from(types).includes('Files');
  }

  private syncDisabledState(): void {
    const locked = this.disabled || this.readOnly;
    this.element.classList.toggle('is-disabled', this.disabled);
    this.textarea.disabled = this.disabled;
    this.textarea.readOnly = this.readOnly;
    if (this.attachBtn) this.attachBtn.disabled = locked;
    if (this.voiceBtn) this.voiceBtn.disabled = locked;
    if (locked && this.isRecordingVoice) {
      this.stopVoiceRecording();
    }
    this.syncHistoryUI();
    this.renderAttachments();
  }

  private openImagePreview(dataUrl: string, label: string): void {
    if (this.onPreviewImageCb) {
      this.onPreviewImageCb(dataUrl, label);
      return;
    }

    // Try reusing the app's native #aiImagePreviewModal if present in DOM
    const rootNode = this.element.getRootNode() as Document | ShadowRoot;
    const appModal =
      (rootNode && 'getElementById' in rootNode
        ? (rootNode as Document).getElementById('aiImagePreviewModal')
        : null) || (typeof document !== 'undefined' ? document.getElementById('aiImagePreviewModal') : null);

    if (appModal && appModal.tagName === 'DIALOG') {
      const img = appModal.querySelector<HTMLImageElement>('#aiImagePreviewImg');
      const titleEl = appModal.querySelector<HTMLElement>('#aiImagePreviewTitleText');
      if (img) {
        img.src = dataUrl;
        img.alt = label;
      }
      if (titleEl) {
        titleEl.textContent = label;
      }
      const dlg = appModal as HTMLDialogElement;
      if (typeof dlg.showModal === 'function') {
        try {
          if (!dlg.open) dlg.showModal();
        } catch {
          dlg.setAttribute('open', '');
        }
      } else {
        dlg.setAttribute('open', '');
      }
      return;
    }

    // Lightweight native <dialog closedby="any"> fallback for standalone usage
    if (typeof document === 'undefined' || !document.body) return;
    if (!PromptArea.fallbackPreviewDialog || !PromptArea.fallbackPreviewDialog.isConnected) {
      const dlg = document.createElement('dialog');
      dlg.className = 'pa-preview-dialog';
      dlg.setAttribute('closedby', 'any');
      dlg.innerHTML = `
        <div class="pa-preview-dialog-header">
          <span class="pa-preview-dialog-title">Reference Image</span>
          <button type="button" class="pa-preview-dialog-close" aria-label="Close preview">&times;</button>
        </div>
        <div class="pa-preview-dialog-body">
          <img class="pa-preview-dialog-img" alt="Reference image preview" />
        </div>
      `;
      dlg.querySelector('.pa-preview-dialog-close')?.addEventListener('click', () => {
        if (typeof dlg.close === 'function' && dlg.open) dlg.close();
        else dlg.removeAttribute('open');
      });
      dlg.addEventListener('click', (e) => {
        if (e.target === dlg) {
          if (typeof dlg.close === 'function' && dlg.open) dlg.close();
          else dlg.removeAttribute('open');
        }
      });
      document.body.appendChild(dlg);
      PromptArea.fallbackPreviewDialog = dlg;
    }

    const dlg = PromptArea.fallbackPreviewDialog;
    const titleEl = dlg.querySelector<HTMLElement>('.pa-preview-dialog-title');
    const imgEl = dlg.querySelector<HTMLImageElement>('.pa-preview-dialog-img');
    if (titleEl) titleEl.textContent = label;
    if (imgEl) {
      imgEl.src = dataUrl;
      imgEl.alt = label;
    }
    if (typeof dlg.showModal === 'function') {
      try {
        if (!dlg.open) dlg.showModal();
      } catch {
        dlg.setAttribute('open', '');
      }
    } else {
      dlg.setAttribute('open', '');
    }
  }

  public destroy(): void {
    this.isDestroyed = true;
    this.stopVoiceRecording();
    for (const { target, handler } of this.externalPasteBindings) {
      target.removeEventListener('paste', handler);
    }
    this.externalPasteBindings.length = 0;
  }
}

const BaseHTMLElement =
  typeof HTMLElement !== 'undefined' ? HTMLElement : (class {} as typeof HTMLElement);

/**
 * Custom Element `<prompt-area>` wrapping `PromptArea` in Light DOM.
 * Supports declarative HTML usage in EJS templates with Light DOM action slots:
 *   `<div data-prompt-slot="actions-left">...</div>`
 *   `<div data-prompt-slot="actions-right">...</div>`
 *   `<div data-prompt-slot="anchor">...</div>`
 */
export class PromptAreaElement extends BaseHTMLElement {
  public static readonly formAssociated = true;
  public static readonly observedAttributes = [
    'value',
    'placeholder',
    'disabled',
    'readonly',
    'submit-mode',
  ];

  private internals: ElementInternals | null = null;
  private control: PromptArea | null = null;

  constructor() {
    super();
    if (typeof (this as any).attachInternals === 'function') {
      try {
        this.internals = (this as any).attachInternals();
      } catch {
        this.internals = null;
      }
    }
  }

  public connectedCallback(): void {
    this.ensureController();
  }

  public disconnectedCallback(): void {
    this.control?.stopVoiceRecording();
  }

  public ensureController(): PromptArea {
    if (this.control) return this.control;
    const opts = PromptArea.readOptionsFromAttributes(this);
    const slots = PromptArea.extractSlots(this);
    this.control = new PromptArea({
      ...opts,
      onChange: (val) => {
        this.syncFormValue(val);
      },
    });
    this.innerHTML = '';
    this.appendChild(this.control.element);
    this.control.applyExtractedSlots(slots);
    this.syncFormValue(this.control.getValue());
    return this.control;
  }

  public configure(config: Partial<PromptAreaOptions>): PromptArea {
    const ctrl = this.ensureController();
    const userOnChange = config.onChange;
    ctrl.configure({
      ...config,
      onChange: (val) => {
        this.syncFormValue(val);
        userOnChange?.(val);
      },
    });
    return ctrl;
  }

  public attributeChangedCallback(name: string, _oldVal: string | null, newVal: string | null): void {
    if (!this.control) return;
    switch (name) {
      case 'value':
        this.control.setValue(newVal ?? '');
        this.syncFormValue(this.control.getValue());
        break;
      case 'placeholder':
        if (newVal !== null) this.control.textarea.placeholder = newVal;
        break;
      case 'disabled':
        this.control.setDisabled(newVal !== null);
        break;
      case 'readonly':
        this.control.setReadOnly(newVal !== null);
        break;
      case 'submit-mode':
        if (newVal === 'enter' || newVal === 'mod-enter' || newVal === 'none') {
          this.control.configure({ submitMode: newVal });
        }
        break;
      default:
        break;
    }
  }

  public formResetCallback(): void {
    this.control?.clear({ clearImages: true });
    this.syncFormValue('');
  }

  public formDisabledCallback(disabled: boolean): void {
    this.control?.setDisabled(disabled);
  }

  public get controller(): PromptArea {
    return this.ensureController();
  }

  public get value(): string {
    return this.ensureController().getValue();
  }

  public set value(val: string) {
    const ctrl = this.ensureController();
    ctrl.setValue(val);
    this.syncFormValue(ctrl.getValue());
  }

  public get images(): string[] {
    return this.ensureController().getImages();
  }

  public set images(urls: string[]) {
    this.ensureController().setImages(urls);
  }

  private syncFormValue(value: string): void {
    if (this.internals && typeof this.internals.setFormValue === 'function') {
      this.internals.setFormValue(value);
    }
  }
}

export function registerPromptAreaElement(tagName: string = 'prompt-area'): void {
  if (typeof window === 'undefined' || typeof customElements === 'undefined') return;
  if (!customElements.get(tagName)) {
    customElements.define(tagName, PromptAreaElement);
  }
}

// Auto-register `<prompt-area>` when this module loads in a browser/DOM environment
registerPromptAreaElement();
