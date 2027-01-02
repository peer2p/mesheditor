import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core';
import {
  PromptArea,
  PromptAreaElement,
  registerPromptAreaElement,
} from '../../src/components/PromptArea';
import { PromptHistoryStore } from '../../src/services/PromptHistoryStore';
import { MeshEditorApp } from '../../src/MeshEditorApp';

const SAMPLE_PNG_A =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SAMPLE_PNG_B =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function installMockFileReader(resultUrl: string) {
  const original = globalThis.FileReader;
  class MockFileReader {
    public result: string | ArrayBuffer | null = null;
    public onload: ((this: FileReader, ev: ProgressEvent<FileReader>) => any) | null = null;
    public onerror: ((this: FileReader, ev: ProgressEvent<FileReader>) => any) | null = null;
    public readAsDataURL(_blob: Blob): void {
      this.result = resultUrl;
      this.onload?.call(this as any, {} as ProgressEvent<FileReader>);
    }
  }
  (globalThis as any).FileReader = MockFileReader;
  return () => {
    (globalThis as any).FileReader = original;
  };
}

describe('PromptArea Component & Studio-Wide Migration', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    PromptHistoryStore.clearInstanceCache();
    registerPromptAreaElement();
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    PromptArea.stopAllVoiceRecognition();
    PromptHistoryStore.clearInstanceCache();
    host.remove();
  });

  it('supports clipboard image paste, file selection, drag & drop, preview, and removal', async () => {
    const onImagesChange = vi.fn();
    const onPreviewImage = vi.fn();
    const onToast = vi.fn();

    const pa = new PromptArea({
      historyId: 'test-images',
      textareaId: 'testPromptImages',
      onImagesChange,
      onPreviewImage,
      onToast,
    });
    host.appendChild(pa.element);

    // 1. Clipboard paste
    let restoreReader = installMockFileReader(SAMPLE_PNG_A);
    try {
      const pastedFile = new File(['png-a'], 'clip.png', { type: 'image/png' });
      const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(pasteEvent, 'clipboardData', {
        value: {
          items: [{ type: 'image/png', getAsFile: () => pastedFile }],
        },
      });
      pa.textarea.dispatchEvent(pasteEvent);
      await vi.waitFor(() => {
        expect(pa.getImages()).toEqual([SAMPLE_PNG_A]);
      });
    } finally {
      restoreReader();
    }

    // 2. Drag & drop second image
    restoreReader = installMockFileReader(SAMPLE_PNG_B);
    try {
      const droppedFile = new File(['png-b'], 'drop.png', { type: 'image/png' });
      const dropEvent = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(dropEvent, 'dataTransfer', {
        value: {
          types: ['Files'],
          files: [droppedFile],
        },
      });
      pa.element.querySelector('.pa-surface')!.dispatchEvent(dropEvent);
      await vi.waitFor(() => {
        expect(pa.getImages()).toEqual([SAMPLE_PNG_A, SAMPLE_PNG_B]);
      });
    } finally {
      restoreReader();
    }

    // 3. Preview button invokes onPreviewImage
    const previewBtns = pa.attachmentsBar.querySelectorAll<HTMLButtonElement>('.pa-thumb-preview');
    expect(previewBtns.length).toBe(2);
    previewBtns[0].click();
    expect(onPreviewImage).toHaveBeenCalledWith(SAMPLE_PNG_A, 'Reference 1');

    // 4. Clear all button appears for >= 2 images and clears everything
    const clearBtn = pa.attachmentsBar.querySelector<HTMLButtonElement>('.pa-attachments-clear');
    expect(clearBtn).toBeTruthy();
    clearBtn!.click();
    expect(pa.getImages()).toEqual([]);
    expect(pa.attachmentsBar.style.display).toBe('none');

    pa.destroy();
  });

  it('maintains strictly isolated prompt history per historyId and pages text + images via keyboard & buttons', async () => {
    const paA = new PromptArea({ historyId: 'tool-alpha', textareaId: 'taAlpha' });
    const paB = new PromptArea({ historyId: 'tool-beta', textareaId: 'taBeta' });
    host.appendChild(paA.element);
    host.appendChild(paB.element);

    await paA.recordHistory('Alpha prompt 1', [SAMPLE_PNG_A]);
    await paA.recordHistory('Alpha prompt 2', [SAMPLE_PNG_B]);
    await paB.recordHistory('Beta prompt 1', []);

    // Verify histories are isolated
    expect(paA.historyStore.getEntries().map((e) => e.prompt)).toEqual([
      'Alpha prompt 1',
      'Alpha prompt 2',
    ]);
    expect(paB.historyStore.getEntries().map((e) => e.prompt)).toEqual(['Beta prompt 1']);

    // Type an unsent draft in A, then page up using toolbar Prev button
    paA.setValue('Unsent draft text');
    const prevBtnA = paA.element.querySelector<HTMLButtonElement>('.pa-history-prev')!;
    const nextBtnA = paA.element.querySelector<HTMLButtonElement>('.pa-history-next')!;
    const badgeA = paA.element.querySelector<HTMLElement>('.pa-history-badge')!;

    expect(badgeA.textContent).toBe('2');
    prevBtnA.click();
    expect(paA.getValue()).toBe('Alpha prompt 2');
    expect(paA.getImages()).toEqual([SAMPLE_PNG_B]);
    expect(badgeA.textContent).toBe('2/2');

    prevBtnA.click();
    expect(paA.getValue()).toBe('Alpha prompt 1');
    expect(paA.getImages()).toEqual([SAMPLE_PNG_A]);
    expect(badgeA.textContent).toBe('1/2');
    expect(prevBtnA.disabled).toBe(true);

    // Page forward back to draft
    nextBtnA.click();
    expect(paA.getValue()).toBe('Alpha prompt 2');
    nextBtnA.click();
    expect(paA.getValue()).toBe('Unsent draft text');
    expect(paA.getImages()).toEqual([]);
    expect(nextBtnA.disabled).toBe(true);

    // Verify B pages independently via ArrowUp/ArrowDown
    paB.setValue('');
    paB.textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    expect(paB.getValue()).toBe('Beta prompt 1');
    paB.textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(paB.getValue()).toBe('');

    paA.destroy();
    paB.destroy();
  });

  it('supports voice recording dictation and coordinates a single active microphone across instances', () => {
    const instances: any[] = [];
    class FakeSpeechRecognition {
      public continuous = false;
      public interimResults = false;
      public lang = 'en-US';
      public onstart: (() => void) | null = null;
      public onresult: ((ev: any) => void) | null = null;
      public onerror: ((ev: any) => void) | null = null;
      public onend: (() => void) | null = null;
      public stopped = false;

      constructor() {
        instances.push(this);
      }

      public start(): void {
        this.onstart?.();
      }

      public stop(): void {
        if (!this.stopped) {
          this.stopped = true;
          this.onend?.();
        }
      }
    }

    const origSR = (window as any).SpeechRecognition;
    (window as any).SpeechRecognition = FakeSpeechRecognition;

    try {
      const pa1 = new PromptArea({ historyId: 'voice-1', value: 'Build a' });
      const pa2 = new PromptArea({ historyId: 'voice-2' });
      host.appendChild(pa1.element);
      host.appendChild(pa2.element);

      const voiceBtn1 = pa1.element.querySelector<HTMLButtonElement>('.pa-btn-voice')!;
      const voiceBtn2 = pa2.element.querySelector<HTMLButtonElement>('.pa-btn-voice')!;

      voiceBtn1.click();
      expect(pa1.isRecording).toBe(true);
      expect(voiceBtn1.getAttribute('aria-pressed')).toBe('true');

      // Simulate speech recognition result appending to initial prompt
      instances[0].onresult?.({
        results: [
          Object.assign([{ transcript: 'medieval tower' }], { isFinal: true }),
          Object.assign([{ transcript: 'with flag' }], { isFinal: false }),
        ],
      });
      expect(pa1.getValue()).toBe('Build a medieval tower with flag');

      // Starting voice on pa2 must automatically stop pa1
      voiceBtn2.click();
      expect(pa1.isRecording).toBe(false);
      expect(pa2.isRecording).toBe(true);
      expect(instances[0].stopped).toBe(true);

      // Global stop halts pa2
      PromptArea.stopAllVoiceRecognition();
      expect(pa2.isRecording).toBe(false);

      pa1.destroy();
      pa2.destroy();
    } finally {
      (window as any).SpeechRecognition = origSR;
    }
  });

  it('uses IME-safe Enter handling and upgrades declarative <prompt-area> with slotted actions', () => {
    const onSubmit = vi.fn();
    host.innerHTML = `
      <prompt-area
        id="declPromptArea"
        history-id="decl-tool"
        textarea-id="declTextarea"
        submit-mode="enter"
        placeholder="Say hello..."
      >
        <div data-prompt-slot="actions-left">
          <button type="button" id="customLeftBtn">Left</button>
        </div>
        <div data-prompt-slot="actions-right">
          <button type="button" id="customRightBtn">Send</button>
        </div>
      </prompt-area>
    `;

    const el = host.querySelector('#declPromptArea') as PromptAreaElement;
    const ctrl = PromptArea.fromElement(el, { onSubmit })!;
    expect(ctrl).toBeTruthy();
    expect(host.querySelector('#declTextarea')).toBe(ctrl.textarea);
    expect(host.querySelector('#customLeftBtn')).toBeTruthy();
    expect(host.querySelector('#customRightBtn')).toBeTruthy();

    ctrl.setValue('こんにちは');

    // IME composing Enter MUST NOT submit
    const imeEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
      isComposing: true,
    });
    ctrl.textarea.dispatchEvent(imeEvent);
    expect(onSubmit).not.toHaveBeenCalled();

    // Safari WebKit bug 165004 fallback: keyCode 229 MUST NOT submit
    const safariImeEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(safariImeEvent, 'keyCode', { value: 229 });
    ctrl.textarea.dispatchEvent(safariImeEvent);
    expect(onSubmit).not.toHaveBeenCalled();

    // Shift+Enter MUST NOT submit
    ctrl.textarea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true })
    );
    expect(onSubmit).not.toHaveBeenCalled();

    // Normal Enter submits cleanly
    ctrl.textarea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({
      prompt: 'こんにちは',
      images: [],
      source: 'keyboard',
    });
  });

  it('upgrades all studio AI prompt areas in MeshEditorApp with unique history IDs', () => {
    const container = document.createElement('div');
    container.id = 'prompt-area-app-test';
    document.body.appendChild(container);
    const app = new MeshEditorApp({ container, engine: new NullEngine() });

    try {
      const expectedPromptAreas: Array<[string, string]> = [
        ['aiAgentPromptArea', 'ai-agent'],
        ['parametricPromptArea', 'parametric-generator'],
        ['assetPackThemePromptArea', 'asset-pack-theme'],
        ['assetPackItemsPromptArea', 'asset-pack-items'],
        ['aiMaterialPromptArea', 'material-ai'],
        ['shaderStudioPromptArea', 'shader-studio'],
        ['mkitExtraNotesPromptArea', 'modular-kit-notes'],
        ['aiTexturePromptArea', 'ai-texture'],
        ['kfAIPromptArea', 'keyframe-animator'],
        ['charAnimAIPromptArea', 'character-animation'],
      ];

      const seenHistoryIds = new Set<string>();
      for (const [elId, expectedHistoryId] of expectedPromptAreas) {
        const el = container.querySelector<HTMLElement>(`#${elId}`);
        expect(el, `Expected #${elId} in MeshEditorApp DOM`).toBeTruthy();
        const ctrl = PromptArea.fromElement(el);
        expect(ctrl, `Expected PromptArea controller for #${elId}`).toBeTruthy();
        expect(ctrl!.historyId).toBe(expectedHistoryId);
        expect(seenHistoryIds.has(expectedHistoryId)).toBe(false);
        seenHistoryIds.add(expectedHistoryId);
      }
    } finally {
      app.dispose();
      container.remove();
    }
  });
});
