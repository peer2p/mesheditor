import { AbstractEditorTool } from './AbstractEditorTool';
import {
  ASSET_PACK_THEME_PRESETS,
  AssetPackImageRef,
  AssetPackPlan,
  AssetPackRunner,
  AssetPackRunState,
  AssetPackSettings,
  AssetPackSlot,
  clampAssetCount,
  clampConcurrency,
  clampPadding,
  createAssetPackId,
  createDefaultSettings,
  createDefaultStyleBible,
  sanitizeAssetNodeName,
  sanitizeFileSlug,
  ShelfPackResult,
} from '../../assetPack';

type AssetPackTab = 'brief' | 'assets' | 'export';

/**
 * AI Asset Pack Generator Editor Tool.
 *
 * 2-Phase Script-First One-Shot batch asset generator:
 * - Phase 1 (Planner): Generates a shared Style Bible and N distinct asset prompts from text & reference images.
 * - Phase 2 (Hybrid Parallel Batch): Executes one-shot Script-First LLM calls in parallel (user-bounded concurrency)
 *   and commits each Babylon.js script serially and atomically under its own root-level TransformNode.
 * - Non-overlapping Row/Shelf-Packing on an invisible ground grid (Y = 0), per-asset Re-Roll/Focus/Delete,
 *   Pause/Resume/Cancel controls, and 1-click GLB + Individual-GLB ZIP export bridge.
 */
export class AssetPackEditorTool extends AbstractEditorTool {
  public readonly name = 'asset_pack';
  public readonly dialogId = 'dialog-asset-pack';
  public readonly triggerButtonId = 'btnToggleAssetPackTool';
  public readonly menuId = 'menuTools';
  public readonly menuLabel = 'AI Asset Pack';
  public readonly category = 'Creation';
  public readonly icon = 'boxes';
  public readonly order = 2.5;
  public readonly defaultOpen = false;
  public readonly isExclusive3DTool = false;

  public readonly description =
    'Generate cohesive 3D game asset packs in one-shot Script-First batches with a shared Style Bible, global & per-slot reference images, non-overlapping Row/Shelf-Packing, and GLB/ZIP export.';

  public readonly helpText = `
<h4><i class="app-icon" data-lucide="boxes"></i> Overview</h4>
<p>The <strong>AI Asset Pack</strong> tool generates batches of cohesive 3D game assets sharing a unified visual style. Each asset is built via fast one-shot <strong>Script-First PBR</strong> generation, wrapped under its own root-level <code>TransformNode</code>, normalized to a bottom-center pivot (<code>Y = 0</code>), and placed on an invisible non-overlapping shelf-packed grid.</p>

<h4><i class="app-icon" data-lucide="layers"></i> 2-Phase Workflow</h4>
<ol>
  <li><strong>Brief &amp; Plan (Phase 1):</strong> Describe your game/level theme, optionally list required items, set the desired asset count, and attach global inspiration images. Click <strong>Plan Asset Pack</strong> to generate a shared <strong>Style Bible</strong> and editable asset slots.</li>
  <li><strong>Review, Attach Slot References &amp; Generate (Phase 2):</strong> Review or tweak the Style Bible, edit any slot's name/prompt/dimensions, or attach per-slot reference images. Configure <strong>Max Parallel Calls</strong> and click <strong>Generate Pack</strong>. LLM calls run in parallel while scene commits run serially and atomically so assets never collide.</li>
  <li><strong>Refine &amp; Export:</strong> Re-roll individual assets with an optional tweak hint, focus the camera on any asset, reflow shelf-packing spacing, or export either a combined <code>.glb</code> pack or a <code>.zip</code> of individual origin-centered <code>.glb</code> files. For deep follow-up geometry edits on a single asset, select it and switch to the <strong>AI Mesh Agent</strong>.</li>
</ol>

<h4><i class="app-icon" data-lucide="sliders"></i> Key Controls</h4>
<ul>
  <li><strong>Max Parallel Calls (1–8):</strong> Limits concurrent LLM requests (use <code>1–2</code> for local models or strict rate limits, <code>3–4</code> for fast cloud endpoints).</li>
  <li><strong>Pause / Resume / Cancel:</strong> Pause dispatches cleanly while letting active requests finish; Cancel aborts pending calls while keeping all already-generated assets intact in the scene.</li>
  <li><strong>Single-Asset Re-Roll:</strong> Click the circular arrow on any slot card to regenerate just that asset (with an optional refinement note) and reflow the pack automatically.</li>
</ul>
`.trim();

  private appRef: any = null;
  private isBound = false;
  private activeTab: AssetPackTab = 'brief';
  private settings: AssetPackSettings = createDefaultSettings();
  private globalImages: AssetPackImageRef[] = [];
  private plan: AssetPackPlan = {
    packName: 'AI Asset Pack',
    styleBible: createDefaultStyleBible(),
    slots: [],
  };
  private lastLayout: ShelfPackResult | null = null;
  private pendingSlotImageTargetId: string | null = null;
  private expandedRerollSlotIds = new Set<string>();
  private logEntries: Array<{ time: string; message: string; level: 'info' | 'success' | 'warning' | 'error' }> = [];
  private batchStartMs = 0;
  private elapsedTimerId: ReturnType<typeof setInterval> | null = null;

  private runner = new AssetPackRunner({
    onStateChange: (state) => {
      if (this.appRef) {
        this.syncRunStateUI(this.appRef, state);
      }
    },
    onSlotUpdate: () => {
      if (this.appRef) {
        this.renderSlotList(this.appRef);
        this.syncRunStateUI(this.appRef, this.runner.getState());
      }
    },
    onLayoutUpdated: (layout) => {
      this.lastLayout = layout;
      if (this.appRef) {
        this.renderLayoutSummary(this.appRef);
      }
    },
    onLog: (message, level = 'info') => {
      this.appendLog(message, level);
    },
  });

  public onOpen(app: any): void {
    this.appRef = app;
    this.ensureBound(app);
    this.refreshProviderBar(app);
    this.syncSettingsToInputs(app);
    this.renderGlobalImages(app);
    this.syncStyleBibleToInputs(app);
    this.renderSlotList(app);
    this.renderLayoutSummary(app);
    this.syncRunStateUI(app, this.runner.getState());
    app.refreshIcons?.(this.getEl(app, this.dialogId) || undefined);
  }

  public onMaximize(app: any): void {
    this.appRef = app;
    this.ensureBound(app);
    this.refreshProviderBar(app);
    this.renderSlotList(app);
  }

  public onUpdateUI(app: any): void {
    this.appRef = app;
    this.refreshProviderBar(app);
  }

  public isActive(app: any): boolean {
    const dlg = this.getEl(app, this.dialogId);
    return !!(dlg && dlg.style.display !== 'none');
  }

  /** Exposed for testing and programmatic inspection */
  public getPlan(): AssetPackPlan {
    return this.plan;
  }

  public getSettings(): AssetPackSettings {
    return { ...this.settings };
  }

  public getGlobalImages(): AssetPackImageRef[] {
    return [...this.globalImages];
  }

  public getRunner(): AssetPackRunner {
    return this.runner;
  }

  private getEl<T extends HTMLElement = HTMLElement>(app: any, id: string): T | null {
    if (typeof app?.getElement === 'function') {
      const found = app.getElement(id) as T | null;
      if (found) return found;
    }
    if (typeof document !== 'undefined') {
      return document.getElementById(id) as T | null;
    }
    return null;
  }

  private ensureBound(app: any): void {
    if (this.isBound) return;
    const dialog = this.getEl(app, this.dialogId);
    if (!dialog) return;
    this.isBound = true;

    // Populate Theme Presets dropdown
    const presetSelect = this.getEl<HTMLSelectElement>(app, 'assetPackPresetSelect');
    if (presetSelect) {
      presetSelect.innerHTML = '<option value="">Choose a starter theme preset...</option>';
      for (const preset of ASSET_PACK_THEME_PRESETS) {
        const opt = document.createElement('option');
        opt.value = preset.id;
        opt.textContent = preset.label;
        presetSelect.appendChild(opt);
      }
      presetSelect.addEventListener('change', () => {
        const preset = ASSET_PACK_THEME_PRESETS.find((p) => p.id === presetSelect.value);
        if (!preset) return;
        const themeEl = this.getEl<HTMLTextAreaElement>(app, 'assetPackThemeInput');
        const itemsEl = this.getEl<HTMLTextAreaElement>(app, 'assetPackRequestedItemsInput');
        const countEl = this.getEl<HTMLInputElement>(app, 'assetPackCountInput');
        if (themeEl) themeEl.value = preset.themePrompt;
        if (itemsEl) itemsEl.value = preset.requestedItems;
        if (countEl) countEl.value = String(preset.assetCount);
        this.settings.assetCount = preset.assetCount;
        this.plan.packName = preset.label;
        const exportFileEl = this.getEl<HTMLInputElement>(app, 'assetPackExportFilename');
        if (exportFileEl) exportFileEl.value = sanitizeFileSlug(preset.label);
      });
    }

    // Provider Settings Shortcut
    this.getEl(app, 'btnAssetPackOpenSettings')?.addEventListener('click', () => {
      app.openSettingsModal?.('ai');
    });

    // Tabs
    this.getEl(app, 'assetPackTabBrief')?.addEventListener('click', () => this.switchTab(app, 'brief'));
    this.getEl(app, 'assetPackTabAssets')?.addEventListener('click', () => this.switchTab(app, 'assets'));
    this.getEl(app, 'assetPackTabExport')?.addEventListener('click', () => this.switchTab(app, 'export'));
    this.getEl(app, 'btnAssetPackBackToBrief')?.addEventListener('click', () => this.switchTab(app, 'brief'));

    // Settings Inputs (Brief & Quick Concurrency)
    const countInput = this.getEl<HTMLInputElement>(app, 'assetPackCountInput');
    countInput?.addEventListener('change', () => {
      this.settings.assetCount = clampAssetCount(Number(countInput.value));
      countInput.value = String(this.settings.assetCount);
    });

    const syncConcurrency = (val: number) => {
      this.settings.concurrency = clampConcurrency(val);
      const a = this.getEl<HTMLInputElement>(app, 'assetPackConcurrencyInput');
      const b = this.getEl<HTMLInputElement>(app, 'assetPackConcurrencyQuick');
      if (a) a.value = String(this.settings.concurrency);
      if (b) b.value = String(this.settings.concurrency);
    };
    const concInput = this.getEl<HTMLInputElement>(app, 'assetPackConcurrencyInput');
    const concQuick = this.getEl<HTMLInputElement>(app, 'assetPackConcurrencyQuick');
    concInput?.addEventListener('change', () => syncConcurrency(Number(concInput.value)));
    concQuick?.addEventListener('change', () => syncConcurrency(Number(concQuick.value)));

    const sendGlobalCheck = this.getEl<HTMLInputElement>(app, 'assetPackSendGlobalToWorkers');
    sendGlobalCheck?.addEventListener('change', () => {
      this.settings.includeGlobalImagesInWorkers = sendGlobalCheck.checked;
    });

    const clearSceneCheck = this.getEl<HTMLInputElement>(app, 'assetPackClearSceneCheck');
    clearSceneCheck?.addEventListener('change', () => {
      this.settings.clearSceneFirst = clearSceneCheck.checked;
    });

    // Global Image Uploads (button + drag-and-drop + paste inside dialog)
    const globalImgInput = this.getEl<HTMLInputElement>(app, 'assetPackGlobalImgInput');
    this.getEl(app, 'btnAssetPackAddGlobalImg')?.addEventListener('click', () => {
      globalImgInput?.click();
    });
    globalImgInput?.addEventListener('change', async () => {
      if (globalImgInput.files && globalImgInput.files.length > 0) {
        await this.addGlobalImageFiles(app, Array.from(globalImgInput.files));
        globalImgInput.value = '';
      }
    });

    const dropzone = this.getEl(app, 'assetPackGlobalDropzone');
    if (dropzone) {
      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      });
      dropzone.addEventListener('dragleave', () => {
        dropzone.classList.remove('dragover');
      });
      dropzone.addEventListener('drop', async (e: DragEvent) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        const files = Array.from(e.dataTransfer?.files || []).filter((f) => f.type.startsWith('image/'));
        if (files.length > 0) {
          await this.addGlobalImageFiles(app, files);
        }
      });
    }

    // Global Ctrl+V / Cmd+V image paste support while Asset Pack dialog is open
    const handlePasteEvent = async (e: ClipboardEvent) => {
      if (!this.isActive(app)) return;
      const targetEl = e.target as HTMLElement | null;
      // Never hijack paste when user is interacting with the AI Mesh Agent dialog
      if (targetEl?.closest?.('#dialog-ai-agent')) return;

      const items = Array.from(e.clipboardData?.items || []);
      const imageFiles: File[] = [];
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) imageFiles.push(f);
        }
      }
      if (imageFiles.length === 0 && e.clipboardData?.files?.length) {
        for (const f of Array.from(e.clipboardData.files)) {
          if (f.type.startsWith('image/')) imageFiles.push(f);
        }
      }
      if (imageFiles.length === 0) return;

      // If pasted directly inside a specific asset slot card, attach to that slot; otherwise attach to Global Brief images
      const slotCard = targetEl?.closest?.('.asset-pack-slot-card') as HTMLElement | null;
      const slotId = slotCard?.dataset?.slotId;
      e.preventDefault();
      if (slotId) {
        await this.addSlotImageFiles(app, slotId, imageFiles);
        app.showToast?.(`Pasted ${imageFiles.length} reference image(s) into asset slot.`, 'info');
      } else {
        await this.addGlobalImageFiles(app, imageFiles);
        app.showToast?.(`Pasted ${imageFiles.length} global reference image(s) into Asset Pack.`, 'info');
      }
    };

    if (typeof app?.addGlobalListener === 'function' && typeof document !== 'undefined') {
      app.addGlobalListener(document, 'paste', handlePasteEvent as EventListener);
    } else if (typeof document !== 'undefined') {
      document.addEventListener('paste', handlePasteEvent as EventListener);
    }

    // Per-Slot Image Upload Input
    const slotImgInput = this.getEl<HTMLInputElement>(app, 'assetPackSlotImgInput');
    slotImgInput?.addEventListener('change', async () => {
      const targetId = this.pendingSlotImageTargetId;
      this.pendingSlotImageTargetId = null;
      if (targetId && slotImgInput.files && slotImgInput.files.length > 0) {
        await this.addSlotImageFiles(app, targetId, Array.from(slotImgInput.files));
      }
      slotImgInput.value = '';
    });

    // Phase 1: Plan Asset Pack
    this.getEl(app, 'btnAssetPackPlan')?.addEventListener('click', () => {
      void this.handlePlanPack(app);
    });
    this.getEl(app, 'btnAssetPackCancelPlan')?.addEventListener('click', () => {
      this.runner.cancelPlanning();
    });
    this.getEl(app, 'btnAssetPackManualAdd')?.addEventListener('click', () => {
      this.addManualSlot(app);
      this.switchTab(app, 'assets');
    });

    // Style Bible Live Editing
    const bindBibleField = (id: string, onChange: (val: string) => void) => {
      const el = this.getEl<HTMLInputElement | HTMLTextAreaElement>(app, id);
      el?.addEventListener('input', () => {
        onChange(el.value);
        this.updateStyleBibleHeaderPreview(app);
      });
    };
    bindBibleField('assetPackNameInput', (val) => {
      this.plan.packName = val.trim() || 'AI Asset Pack';
      const exportEl = this.getEl<HTMLInputElement>(app, 'assetPackExportFilename');
      if (exportEl) exportEl.value = sanitizeFileSlug(this.plan.packName);
    });
    bindBibleField('assetPackStyleNameInput', (val) => {
      this.plan.styleBible.styleName = val.trim();
    });
    bindBibleField('assetPackStyleSummaryInput', (val) => {
      this.plan.styleBible.summary = val.trim();
    });
    bindBibleField('assetPackPaletteInput', (val) => {
      const parsed = val
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter((s) => /^#[0-9a-fA-F]{3,8}$/.test(s));
      if (parsed.length > 0) {
        this.plan.styleBible.palette = parsed;
      }
    });
    bindBibleField('assetPackMaterialsInput', (val) => {
      this.plan.styleBible.materialsGuidance = val.trim();
    });
    bindBibleField('assetPackScaleInput', (val) => {
      this.plan.styleBible.scaleGuidance = val.trim();
    });
    bindBibleField('assetPackDetailBudgetInput', (val) => {
      this.plan.styleBible.detailBudget = val.trim();
    });

    // Phase 2: Batch Controls
    this.getEl(app, 'btnAssetPackGenerate')?.addEventListener('click', () => {
      void this.handleStartBatch(app);
    });
    this.getEl(app, 'btnAssetPackPause')?.addEventListener('click', () => {
      this.runner.pause();
    });
    this.getEl(app, 'btnAssetPackResume')?.addEventListener('click', () => {
      this.runner.resume();
    });
    this.getEl(app, 'btnAssetPackCancel')?.addEventListener('click', () => {
      this.runner.cancel();
    });
    this.getEl(app, 'btnAssetPackAddSlot')?.addEventListener('click', () => {
      this.addManualSlot(app);
    });

    // Tab 3: Layout & Export Controls
    const paddingInput = this.getEl<HTMLInputElement>(app, 'assetPackPaddingInput');
    paddingInput?.addEventListener('change', () => {
      this.settings.padding = clampPadding(Number(paddingInput.value));
      paddingInput.value = String(this.settings.padding);
      this.runner.reflowLayout(app, this.plan.slots, this.settings);
    });

    const maxRowWidthInput = this.getEl<HTMLInputElement>(app, 'assetPackMaxRowWidthInput');
    maxRowWidthInput?.addEventListener('change', () => {
      const raw = Number(maxRowWidthInput.value);
      this.settings.maxRowWidth = Number.isFinite(raw) && raw > 0 ? Math.min(200, Math.round(raw * 10) / 10) : 0;
      maxRowWidthInput.value = String(this.settings.maxRowWidth);
      this.runner.reflowLayout(app, this.plan.slots, this.settings);
    });

    this.getEl(app, 'btnAssetPackReflow')?.addEventListener('click', () => {
      this.runner.reflowLayout(app, this.plan.slots, this.settings);
      app.showToast?.('Asset pack shelf layout reflowed.', 'info');
    });

    this.getEl(app, 'btnAssetPackFocusAll')?.addEventListener('click', () => {
      this.runner.focusEntirePack(app, this.plan.slots);
    });

    this.getEl(app, 'btnAssetPackClearScenePack')?.addEventListener('click', () => {
      const removed = this.runner.clearPackFromScene(app, this.plan.slots);
      this.renderSlotList(app);
      this.renderLayoutSummary(app);
      app.showToast?.(
        removed > 0 ? `Removed ${removed} asset pack root node(s) from scene.` : 'No pack assets in scene to remove.',
        'info'
      );
    });

    this.getEl(app, 'btnAssetPackExportGlb')?.addEventListener('click', () => {
      void this.handleExportCombinedGlb(app);
    });
    this.getEl(app, 'btnAssetPackExportZip')?.addEventListener('click', () => {
      void this.handleExportIndividualZip(app);
    });
    this.getEl(app, 'btnAssetPackOpenExportModal')?.addEventListener('click', () => {
      app.openExportDialog?.();
    });
  }

  public switchTab(app: any, tab: AssetPackTab): void {
    this.activeTab = tab;
    const tabs: Array<{ key: AssetPackTab; btnId: string; paneId: string }> = [
      { key: 'brief', btnId: 'assetPackTabBrief', paneId: 'assetPackPaneBrief' },
      { key: 'assets', btnId: 'assetPackTabAssets', paneId: 'assetPackPaneAssets' },
      { key: 'export', btnId: 'assetPackTabExport', paneId: 'assetPackPaneExport' },
    ];
    for (const t of tabs) {
      const btn = this.getEl(app, t.btnId);
      const pane = this.getEl(app, t.paneId);
      const isSelected = t.key === tab;
      if (btn) {
        btn.classList.toggle('active', isSelected);
        btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      }
      if (pane) {
        pane.style.display = isSelected ? 'flex' : 'none';
      }
    }
    if (tab === 'export') {
      this.renderLayoutSummary(app);
    }
    app.refreshIcons?.(this.getEl(app, this.dialogId) || undefined);
  }

  private refreshProviderBar(app: any): void {
    const aiAgent = app?.service?.aiAgent;
    const dot = this.getEl(app, 'assetPackEndpointDot');
    const text = this.getEl(app, 'assetPackEndpointText');
    if (!aiAgent || !text) return;

    const configured = Boolean(aiAgent.isAIConfigured?.());
    const cfg = aiAgent.getConfig?.() || {};
    const model = cfg.model || 'No model configured';

    if (dot) {
      dot.classList.toggle('connected', configured);
      dot.classList.toggle('disconnected', !configured);
    }
    text.textContent = configured ? `${model}` : 'AI endpoint not configured (click gear)';
  }

  private syncSettingsToInputs(app: any): void {
    const setVal = (id: string, val: string) => {
      const el = this.getEl<HTMLInputElement>(app, id);
      if (el) el.value = val;
    };
    setVal('assetPackCountInput', String(this.settings.assetCount));
    setVal('assetPackConcurrencyInput', String(this.settings.concurrency));
    setVal('assetPackConcurrencyQuick', String(this.settings.concurrency));
    setVal('assetPackPaddingInput', String(this.settings.padding));
    setVal('assetPackMaxRowWidthInput', String(this.settings.maxRowWidth));

    const sendGlobal = this.getEl<HTMLInputElement>(app, 'assetPackSendGlobalToWorkers');
    if (sendGlobal) sendGlobal.checked = this.settings.includeGlobalImagesInWorkers;
    const clearFirst = this.getEl<HTMLInputElement>(app, 'assetPackClearSceneCheck');
    if (clearFirst) clearFirst.checked = this.settings.clearSceneFirst;
  }

  private async handlePlanPack(app: any): Promise<void> {
    const themeEl = this.getEl<HTMLTextAreaElement>(app, 'assetPackThemeInput');
    const itemsEl = this.getEl<HTMLTextAreaElement>(app, 'assetPackRequestedItemsInput');
    const countEl = this.getEl<HTMLInputElement>(app, 'assetPackCountInput');

    const themePrompt = (themeEl?.value || '').trim();
    const requestedItems = (itemsEl?.value || '').trim();
    const assetCount = clampAssetCount(Number(countEl?.value || this.settings.assetCount));
    this.settings.assetCount = assetCount;

    try {
      const newPlan = await this.runner.planAssetPack(app, {
        themePrompt,
        requestedItems,
        assetCount,
        globalImages: this.globalImages,
      });

      this.plan = newPlan;
      this.expandedRerollSlotIds.clear();
      this.syncStyleBibleToInputs(app);
      this.renderSlotList(app);
      this.syncRunStateUI(app, this.runner.getState());
      this.switchTab(app, 'assets');

      const exportFileEl = this.getEl<HTMLInputElement>(app, 'assetPackExportFilename');
      if (exportFileEl) {
        exportFileEl.value = sanitizeFileSlug(newPlan.packName);
      }

      app.showToast?.(
        `Planned "${newPlan.packName}" with ${newPlan.slots.length} asset slot(s). Review & click Generate Pack.`,
        'success'
      );
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        app.showToast?.('Asset pack planning cancelled.', 'warning');
      } else {
        const msg = String(err?.message || err || 'Planning failed.');
        this.appendLog(`Planning failed: ${msg}`, 'error');
        app.showToast?.(msg, 'error');
      }
    }
  }

  private async handleStartBatch(app: any): Promise<void> {
    if (this.plan.slots.length === 0) {
      app.showToast?.('Add or plan at least one asset slot first.', 'warning');
      return;
    }

    const enabledPending = this.plan.slots.filter(
      (s) => s.enabled && (s.status !== 'done' || !this.runner.findSlotRootNode(app, s))
    ).length;
    if (enabledPending === 0) {
      app.showToast?.('All enabled assets are already generated. Use Re-Roll on any card to regenerate it.', 'info');
      return;
    }

    this.batchStartMs = Date.now();
    this.startElapsedTimer(app);
    app.showToast?.(
      `Generating ${enabledPending} asset(s) (max ${this.settings.concurrency} parallel)...`,
      'info'
    );
    app.setStatus?.(`AI Asset Pack: Generating 0/${enabledPending} asset(s)...`, true);

    try {
      await this.runner.runBatch(app, this.plan, this.settings, this.globalImages);
      this.renderSlotList(app);
      this.renderLayoutSummary(app);
      const finalState = this.runner.getState();
      if (finalState.completedCount > 0) {
        app.showToast?.(
          `Asset Pack finished: ${finalState.completedCount} generated${finalState.failedCount > 0 ? `, ${finalState.failedCount} failed` : ''}.`,
          finalState.failedCount > 0 ? 'warning' : 'success'
        );
      }
    } catch (err: any) {
      const msg = String(err?.message || err || 'Batch generation failed.');
      this.appendLog(msg, 'error');
      app.showToast?.(msg, 'error');
    } finally {
      this.stopElapsedTimer();
      app.setStatus?.('Ready', false);
      this.syncRunStateUI(app, this.runner.getState());
    }
  }

  private startElapsedTimer(app: any): void {
    this.stopElapsedTimer();
    this.elapsedTimerId = setInterval(() => {
      this.updateLiveTimerDisplay(app);
    }, 1000);
  }

  private stopElapsedTimer(): void {
    if (this.elapsedTimerId !== null) {
      clearInterval(this.elapsedTimerId);
      this.elapsedTimerId = null;
    }
  }

  private updateLiveTimerDisplay(app: any): void {
    const timerEl = this.getEl(app, 'assetPackLiveTimer');
    if (!timerEl || !this.batchStartMs) return;
    const elapsedSec = Math.max(0, Math.floor((Date.now() - this.batchStartMs) / 1000));
    const mins = Math.floor(elapsedSec / 60);
    const secs = elapsedSec % 60;
    timerEl.textContent = `${mins}:${String(secs).padStart(2, '0')}`;
  }

  private addManualSlot(app: any): void {
    const idx = this.plan.slots.length;
    const existingNames = new Set(this.plan.slots.map((s) => s.nodeName));
    const displayName = `Custom Asset ${idx + 1}`;
    const slot: AssetPackSlot = {
      id: createAssetPackId('asset'),
      index: idx,
      name: displayName,
      nodeName: sanitizeAssetNodeName(displayName, idx, existingNames),
      category: 'Prop',
      targetSize: [1.0, 1.0, 1.0],
      prompt: 'Build a detailed stylized PBR game prop matching the Style Bible.',
      enabled: true,
      images: [],
      status: 'planned',
    };
    this.plan.slots.push(slot);
    this.syncStyleBibleToInputs(app);
    this.renderSlotList(app);
    this.syncRunStateUI(app, this.runner.getState());
  }

  private syncStyleBibleToInputs(app: any): void {
    const b = this.plan.styleBible;
    const setVal = (id: string, val: string) => {
      const el = this.getEl<HTMLInputElement | HTMLTextAreaElement>(app, id);
      if (el) el.value = val;
    };
    setVal('assetPackNameInput', this.plan.packName);
    setVal('assetPackStyleNameInput', b.styleName);
    setVal('assetPackStyleSummaryInput', b.summary);
    setVal('assetPackPaletteInput', b.palette.join(', '));
    setVal('assetPackMaterialsInput', b.materialsGuidance);
    setVal('assetPackScaleInput', b.scaleGuidance);
    setVal('assetPackDetailBudgetInput', b.detailBudget);

    const exportFileEl = this.getEl<HTMLInputElement>(app, 'assetPackExportFilename');
    if (exportFileEl && !exportFileEl.value.trim()) {
      exportFileEl.value = sanitizeFileSlug(this.plan.packName);
    }

    this.updateStyleBibleHeaderPreview(app);
  }

  private updateStyleBibleHeaderPreview(app: any): void {
    const titleEl = this.getEl(app, 'assetPackBibleTitlePreview');
    if (titleEl) {
      titleEl.textContent = this.plan.styleBible.styleName || this.plan.packName || 'Custom Style';
    }
    const swatchesEl = this.getEl(app, 'assetPackBibleSwatchesPreview');
    if (swatchesEl) {
      swatchesEl.innerHTML = '';
      for (const hex of this.plan.styleBible.palette.slice(0, 6)) {
        const dot = document.createElement('span');
        dot.className = 'asset-pack-swatch';
        dot.style.backgroundColor = hex;
        dot.title = hex;
        swatchesEl.appendChild(dot);
      }
    }
  }

  private syncRunStateUI(app: any, state: AssetPackRunState): void {
    const planBtn = this.getEl<HTMLButtonElement>(app, 'btnAssetPackPlan');
    const planLabel = this.getEl(app, 'assetPackPlanBtnLabel');
    const cancelPlanBtn = this.getEl<HTMLButtonElement>(app, 'btnAssetPackCancelPlan');
    const manualAddBtn = this.getEl<HTMLButtonElement>(app, 'btnAssetPackManualAdd');

    if (planBtn) planBtn.disabled = state.isPlanning || state.isRunning;
    if (planLabel) planLabel.textContent = state.isPlanning ? 'Planning Style Bible...' : 'Plan Asset Pack';
    if (cancelPlanBtn) cancelPlanBtn.style.display = state.isPlanning ? 'inline-flex' : 'none';
    if (manualAddBtn) manualAddBtn.style.display = state.isPlanning ? 'none' : 'inline-flex';

    const genBtn = this.getEl<HTMLButtonElement>(app, 'btnAssetPackGenerate');
    const genLabel = this.getEl(app, 'assetPackGenerateBtnLabel');
    const pauseBtn = this.getEl<HTMLButtonElement>(app, 'btnAssetPackPause');
    const resumeBtn = this.getEl<HTMLButtonElement>(app, 'btnAssetPackResume');
    const cancelBtn = this.getEl<HTMLButtonElement>(app, 'btnAssetPackCancel');

    const enabledSlots = this.plan.slots.filter((s) => s.enabled);
    const pendingCount = enabledSlots.filter((s) => s.status !== 'done').length;

    if (genBtn) {
      genBtn.style.display = state.isRunning ? 'none' : 'inline-flex';
      genBtn.disabled = state.isPlanning || enabledSlots.length === 0;
    }
    if (genLabel) {
      const doneCount = this.plan.slots.filter((s) => s.status === 'done').length;
      if (doneCount > 0 && pendingCount > 0) {
        genLabel.textContent = `Generate Remaining (${pendingCount})`;
      } else {
        genLabel.textContent = `Generate Pack (${enabledSlots.length})`;
      }
    }
    if (pauseBtn) pauseBtn.style.display = state.isRunning && !state.isPaused ? 'inline-flex' : 'none';
    if (resumeBtn) resumeBtn.style.display = state.isRunning && state.isPaused ? 'inline-flex' : 'none';
    if (cancelBtn) cancelBtn.style.display = state.isRunning ? 'inline-flex' : 'none';

    // Top slim progress bar
    const track = this.getEl(app, 'assetPackProgressTrack');
    const fill = this.getEl(app, 'assetPackProgressFill');
    const processed = state.completedCount + state.failedCount;
    const pct =
      state.totalTargetCount > 0
        ? Math.max(8, Math.round((processed / state.totalTargetCount) * 100))
        : 0;

    if (track && fill) {
      if (state.isPlanning) {
        track.style.display = 'block';
        fill.classList.add('indeterminate');
        fill.style.width = '40%';
      } else if (state.isRunning) {
        track.style.display = 'block';
        fill.classList.remove('indeterminate');
        fill.style.width = `${pct}%`;
      } else {
        track.style.display = 'none';
        fill.classList.remove('indeterminate');
        fill.style.width = '0%';
      }
    }

    // Live batch progress banner inside Tab 2
    const liveBanner = this.getEl(app, 'assetPackLiveBanner');
    const liveHeadline = this.getEl(app, 'assetPackLiveHeadline');
    const liveBarFill = this.getEl(app, 'assetPackLiveBarFill');
    const liveDetail = this.getEl(app, 'assetPackLiveDetail');
    if (liveBanner) {
      const activeSlots = this.plan.slots.filter(
        (s) => s.status === 'generating' || s.status === 'committing'
      );
      if (state.isRunning || activeSlots.length > 0) {
        liveBanner.style.display = 'flex';
        liveBanner.classList.toggle('is-paused', state.isPaused);
        if (liveHeadline) {
          if (state.isRunning) {
            liveHeadline.textContent = state.isPaused
              ? `Paused · ${processed}/${state.totalTargetCount} processed`
              : `Generating ${processed}/${state.totalTargetCount} (${pct}%) · ${state.activeWorkers} active`;
          } else {
            liveHeadline.textContent = `Regenerating "${activeSlots[0]?.name || 'Asset'}"...`;
          }
        }
        if (liveBarFill) {
          liveBarFill.style.width = state.isRunning ? `${pct}%` : '50%';
          liveBarFill.classList.toggle('indeterminate', !state.isRunning || processed === 0);
        }
        if (liveDetail) {
          if (activeSlots.length > 0) {
            const names = activeSlots
              .map((s) => `${s.name}${s.status === 'committing' ? ' (committing)' : ''}`)
              .join(', ');
            liveDetail.textContent = `Active: ${names}`;
          } else if (state.isPaused) {
            liveDetail.textContent = 'Paused. Click Resume to continue remaining queued slots.';
          } else {
            liveDetail.textContent = 'Preparing next Script-First worker...';
          }
        }
        this.updateLiveTimerDisplay(app);
        app.refreshIcons?.(liveBanner);
      } else {
        liveBanner.style.display = 'none';
      }
    }

    if (state.isRunning) {
      app.setStatus?.(
        `AI Asset Pack: ${processed}/${state.totalTargetCount} done (${state.activeWorkers} active)...`,
        true
      );
    }

    // Tab count badge
    const badge = this.getEl(app, 'assetPackTabCountBadge');
    if (badge) {
      badge.textContent = String(this.plan.slots.length);
    }

    // Batch status summary line
    const statusLine = this.getEl(app, 'assetPackBatchStatusLine');
    if (statusLine) {
      const total = this.plan.slots.length;
      const done = this.plan.slots.filter((s) => s.status === 'done').length;
      const failed = this.plan.slots.filter((s) => s.status === 'error').length;
      if (state.isRunning) {
        const pausedTag = state.isPaused ? ' · PAUSED' : '';
        statusLine.textContent = `Done: ${done}/${total} · Active workers: ${state.activeWorkers}${failed > 0 ? ` · Failed: ${failed}` : ''}${pausedTag}`;
      } else if (total === 0) {
        statusLine.textContent = 'Plan an asset pack in Tab 1 or add manual slots below.';
      } else {
        statusLine.textContent = `${total} slot(s) planned · ${done} in scene${failed > 0 ? ` · ${failed} failed (click Re-Roll to retry)` : ''}`;
      }
    }
  }

  private renderGlobalImages(app: any): void {
    const strip = this.getEl(app, 'assetPackGlobalImagesStrip');
    if (!strip) return;
    strip.innerHTML = '';
    if (this.globalImages.length === 0) {
      strip.style.display = 'none';
      return;
    }
    strip.style.display = 'flex';
    for (const img of this.globalImages) {
      strip.appendChild(
        this.createImageThumbChip(img, () => {
          this.globalImages = this.globalImages.filter((x) => x.id !== img.id);
          this.renderGlobalImages(app);
        })
      );
    }
  }

  private createImageThumbChip(img: AssetPackImageRef, onRemove: () => void): HTMLElement {
    const chip = document.createElement('div');
    chip.className = 'asset-pack-thumb-chip';
    chip.title = img.name;

    const thumb = document.createElement('img');
    thumb.src = img.dataUrl;
    thumb.alt = img.name;
    chip.appendChild(thumb);

    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'asset-pack-thumb-remove';
    rm.title = `Remove ${img.name}`;
    rm.textContent = '×';
    rm.addEventListener('click', (e) => {
      e.stopPropagation();
      onRemove();
    });
    chip.appendChild(rm);
    return chip;
  }

  private renderSlotList(app: any): void {
    const listEl = this.getEl(app, 'assetPackSlotList');
    if (!listEl) return;

    const prevScrollTop = listEl.scrollTop;
    listEl.innerHTML = '';

    if (this.plan.slots.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tool-help-box';
      empty.style.textAlign = 'center';
      empty.textContent = 'No asset slots yet. Go to "1. Brief" to plan a pack, or click "Add Asset Slot" below.';
      listEl.appendChild(empty);
      return;
    }

    const isBusy = this.runner.getState().isRunning;

    for (let idx = 0; idx < this.plan.slots.length; idx++) {
      const slot = this.plan.slots[idx];
      slot.index = idx;
      const hasLiveNode = Boolean(this.runner.findSlotRootNode(app, slot));

      const card = document.createElement('div');
      card.className = `asset-pack-slot-card status-${slot.status}`;
      card.dataset.slotId = slot.id;

      // Row 1: Checkbox + Editable Name + Status Pill
      const topRow = document.createElement('div');
      topRow.className = 'asset-pack-slot-header';

      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = slot.enabled;
      chk.disabled = isBusy;
      chk.title = 'Include this asset in batch generation';
      chk.addEventListener('change', () => {
        slot.enabled = chk.checked;
        this.syncRunStateUI(app, this.runner.getState());
      });
      topRow.appendChild(chk);

      const indexSpan = document.createElement('span');
      indexSpan.className = 'asset-pack-slot-idx';
      indexSpan.textContent = `#${idx + 1}`;
      topRow.appendChild(indexSpan);

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'tool-input asset-pack-slot-name-input';
      nameInput.value = slot.name;
      nameInput.disabled = isBusy;
      nameInput.addEventListener('change', () => {
        const clean = nameInput.value.trim() || `Asset ${idx + 1}`;
        slot.name = clean;
        const otherNames = new Set(this.plan.slots.filter((s) => s.id !== slot.id).map((s) => s.nodeName));
        slot.nodeName = sanitizeAssetNodeName(clean, idx, otherNames);
        const live = this.runner.findSlotRootNode(app, slot);
        if (live) {
          live.name = slot.nodeName;
          app.updateOutliner?.();
        }
      });
      topRow.appendChild(nameInput);

      const statusBadge = document.createElement('span');
      statusBadge.className = `asset-pack-status-pill status-${slot.status}`;
      if (slot.status === 'generating' || slot.status === 'committing') {
        statusBadge.innerHTML = `<i class="app-icon asset-pack-spin" data-lucide="loader-2"></i><span>${formatSlotStatusLabel(slot.status)}</span>`;
      } else if (slot.status === 'done') {
        statusBadge.innerHTML = `<i class="app-icon" data-lucide="check-circle-2"></i><span>Done</span>`;
      } else if (slot.status === 'error') {
        statusBadge.innerHTML = `<i class="app-icon" data-lucide="alert-circle"></i><span>Error</span>`;
      } else {
        statusBadge.textContent = formatSlotStatusLabel(slot.status);
      }
      topRow.appendChild(statusBadge);

      card.appendChild(topRow);

      // Row 2: Meta + Per-Slot Action Buttons (Focus, Re-Roll, Slot Image, Delete)
      const metaRow = document.createElement('div');
      metaRow.className = 'asset-pack-slot-meta-row';

      const metaText = document.createElement('span');
      metaText.className = 'tool-sublabel';
      const dims = slot.boundsSize || slot.targetSize;
      const dimLabel = `${dims[0].toFixed(1)}×${dims[1].toFixed(1)}×${dims[2].toFixed(1)}m`;
      const triLabel = typeof slot.triangles === 'number' ? ` · ${slot.triangles.toLocaleString()} tris` : '';
      metaText.textContent = `${slot.category} · ${dimLabel}${triLabel}`;
      metaRow.appendChild(metaText);

      const actionBtns = document.createElement('div');
      actionBtns.className = 'asset-pack-slot-actions';

      // Attach Per-Slot Reference Image
      const btnImg = document.createElement('button');
      btnImg.type = 'button';
      btnImg.className = 'tool-action-btn asset-pack-icon-btn';
      btnImg.title = 'Attach reference image(s) specifically for this asset slot';
      btnImg.innerHTML = '<i class="app-icon" data-lucide="image"></i>';
      btnImg.disabled = isBusy;
      btnImg.addEventListener('click', () => {
        this.pendingSlotImageTargetId = slot.id;
        this.getEl<HTMLInputElement>(app, 'assetPackSlotImgInput')?.click();
      });
      actionBtns.appendChild(btnImg);

      // Focus Camera on Root Node
      const btnFocus = document.createElement('button');
      btnFocus.type = 'button';
      btnFocus.className = 'tool-action-btn asset-pack-icon-btn';
      btnFocus.title = 'Select & Focus Camera on this asset';
      btnFocus.innerHTML = '<i class="app-icon" data-lucide="crosshair"></i>';
      btnFocus.disabled = !hasLiveNode;
      btnFocus.addEventListener('click', () => {
        this.runner.focusSlot(app, slot);
      });
      actionBtns.appendChild(btnFocus);

      // Re-Roll / Regenerate Single Asset
      const btnReroll = document.createElement('button');
      btnReroll.type = 'button';
      btnReroll.className = 'tool-action-btn asset-pack-icon-btn';
      btnReroll.title = 'Regenerate (Re-Roll) this single asset with optional tweak hint';
      btnReroll.innerHTML = '<i class="app-icon" data-lucide="rotate-cw"></i>';
      btnReroll.disabled = isBusy || slot.status === 'generating' || slot.status === 'committing';
      btnReroll.addEventListener('click', () => {
        if (this.expandedRerollSlotIds.has(slot.id)) {
          this.expandedRerollSlotIds.delete(slot.id);
        } else {
          this.expandedRerollSlotIds.add(slot.id);
        }
        this.renderSlotList(app);
      });
      actionBtns.appendChild(btnReroll);

      // Delete Slot (from scene + plan)
      const btnDelete = document.createElement('button');
      btnDelete.type = 'button';
      btnDelete.className = 'tool-action-btn asset-pack-icon-btn asset-pack-btn-danger';
      btnDelete.title = 'Remove this asset from the scene and pack list';
      btnDelete.innerHTML = '<i class="app-icon" data-lucide="trash-2"></i>';
      btnDelete.disabled = isBusy;
      btnDelete.addEventListener('click', () => {
        this.runner.disposeSlotRootNode(app, slot, true);
        this.plan.slots = this.plan.slots.filter((s) => s.id !== slot.id);
        this.expandedRerollSlotIds.delete(slot.id);
        this.runner.reflowLayout(app, this.plan.slots, this.settings);
        this.renderSlotList(app);
        this.syncRunStateUI(app, this.runner.getState());
      });
      actionBtns.appendChild(btnDelete);

      metaRow.appendChild(actionBtns);
      card.appendChild(metaRow);

      // Prompt Editor
      const promptArea = document.createElement('textarea');
      promptArea.className = 'tool-input asset-pack-slot-prompt';
      promptArea.rows = 2;
      promptArea.value = slot.prompt;
      promptArea.disabled = isBusy;
      promptArea.placeholder = 'Describe this asset in detail...';
      promptArea.addEventListener('change', () => {
        slot.prompt = promptArea.value.trim();
      });
      card.appendChild(promptArea);

      // Per-Slot Reference Images Strip
      if (slot.images.length > 0) {
        const slotImgStrip = document.createElement('div');
        slotImgStrip.className = 'asset-pack-thumb-strip asset-pack-slot-thumbs';
        for (const img of slot.images) {
          slotImgStrip.appendChild(
            this.createImageThumbChip(img, () => {
              slot.images = slot.images.filter((x) => x.id !== img.id);
              this.renderSlotList(app);
            })
          );
        }
        card.appendChild(slotImgStrip);
      }

      // Inline Re-Roll Refinement Box (when toggled)
      if (this.expandedRerollSlotIds.has(slot.id)) {
        const rerollBox = document.createElement('div');
        rerollBox.className = 'asset-pack-reroll-box';

        const hintInput = document.createElement('input');
        hintInput.type = 'text';
        hintInput.className = 'tool-input';
        hintInput.style.flex = '1';
        hintInput.value = slot.refinementHint || '';
        hintInput.placeholder = 'Optional tweak (e.g. wider base, darker iron, taller)...';

        const goBtn = document.createElement('button');
        goBtn.type = 'button';
        goBtn.className = 'tool-btn tool-btn-primary asset-pack-mini-btn';
        goBtn.textContent = 'Re-Roll';
        goBtn.addEventListener('click', () => {
          this.expandedRerollSlotIds.delete(slot.id);
          void this.handleRegenerateSingleSlot(app, slot, hintInput.value);
        });

        rerollBox.appendChild(hintInput);
        rerollBox.appendChild(goBtn);
        card.appendChild(rerollBox);
      }

      // Error box with 1-click Retry
      if (slot.status === 'error' && slot.error) {
        const errBox = document.createElement('div');
        errBox.className = 'asset-pack-error-box';

        const errText = document.createElement('span');
        errText.textContent = slot.error;
        errBox.appendChild(errText);

        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'tool-btn asset-pack-secondary-btn asset-pack-btn-sm';
        retryBtn.textContent = 'Retry';
        retryBtn.disabled = isBusy;
        retryBtn.addEventListener('click', () => {
          void this.handleRegenerateSingleSlot(app, slot, slot.refinementHint);
        });
        errBox.appendChild(retryBtn);
        card.appendChild(errBox);
      }

      listEl.appendChild(card);
    }

    listEl.scrollTop = prevScrollTop;
    app.refreshIcons?.(listEl);
  }

  private async handleRegenerateSingleSlot(
    app: any,
    slot: AssetPackSlot,
    refinementHint?: string
  ): Promise<void> {
    this.batchStartMs = Date.now();
    this.startElapsedTimer(app);
    app.setStatus?.(`AI Asset Pack: Regenerating "${slot.name}"...`, true);
    try {
      await this.runner.regenerateSingleSlot(
        app,
        this.plan,
        slot,
        this.settings,
        this.globalImages,
        refinementHint
      );
      if (slot.status === 'done') {
        app.showToast?.(`Regenerated "${slot.name}" cleanly.`, 'success');
      }
    } catch (err: any) {
      const msg = String(err?.message || err || 'Regeneration failed.');
      app.showToast?.(msg, 'error');
    } finally {
      this.stopElapsedTimer();
      app.setStatus?.('Ready', false);
      this.syncRunStateUI(app, this.runner.getState());
    }
  }

  private renderLayoutSummary(app: any): void {
    const summaryEl = this.getEl(app, 'assetPackLayoutSummary');
    if (!summaryEl) return;

    const committedCount = this.plan.slots.filter((s) => Boolean(this.runner.findSlotRootNode(app, s))).length;
    if (committedCount === 0) {
      summaryEl.textContent = 'No pack assets committed to the scene yet.';
      return;
    }

    const totalTris = this.plan.slots.reduce((sum, s) => sum + (s.triangles || 0), 0);
    if (this.lastLayout && this.lastLayout.placements.length > 0) {
      summaryEl.textContent =
        `${committedCount} root asset(s) · ${this.lastLayout.rowCount} shelf row(s) · ` +
        `Footprint ${this.lastLayout.totalWidth.toFixed(1)}m × ${this.lastLayout.totalDepth.toFixed(1)}m · ` +
        `${totalTris.toLocaleString()} tris total · Zero overlap`;
    } else {
      summaryEl.textContent = `${committedCount} root asset(s) in scene · ${totalTris.toLocaleString()} tris total`;
    }
  }

  private async handleExportCombinedGlb(app: any): Promise<void> {
    const filenameInput = this.getEl<HTMLInputElement>(app, 'assetPackExportFilename');
    const filename = filenameInput?.value.trim() || this.plan.packName;
    try {
      const count = await this.runner.exportCombinedPackGlb(app, this.plan, filename);
      this.appendLog(`Exported combined pack GLB with ${count} root asset(s).`, 'success');
      app.showToast?.(`Exported combined pack GLB (${count} assets).`, 'success');
    } catch (err: any) {
      const msg = String(err?.message || err || 'Combined GLB export failed.');
      this.appendLog(msg, 'error');
      app.showToast?.(msg, 'error');
    }
  }

  private async handleExportIndividualZip(app: any): Promise<void> {
    const filenameInput = this.getEl<HTMLInputElement>(app, 'assetPackExportFilename');
    const filename = filenameInput?.value.trim() || this.plan.packName;
    try {
      const count = await this.runner.exportIndividualAssetsZip(app, this.plan, filename);
      this.appendLog(`Exported ZIP with ${count} individual origin-centered GLB file(s) + manifest.json.`, 'success');
      app.showToast?.(`Exported ${count} individual .glb asset(s) in ZIP archive.`, 'success');
    } catch (err: any) {
      const msg = String(err?.message || err || 'Individual ZIP export failed.');
      this.appendLog(msg, 'error');
      app.showToast?.(msg, 'error');
    }
  }

  private appendLog(message: string, level: 'info' | 'success' | 'warning' | 'error'): void {
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    this.logEntries.push({ time, message, level });
    if (this.logEntries.length > 60) {
      this.logEntries.shift();
    }
    if (!this.appRef) return;
    const logEl = this.getEl(this.appRef, 'assetPackActivityLog');
    if (!logEl) return;
    logEl.innerHTML = '';
    for (const entry of this.logEntries) {
      const row = document.createElement('div');
      row.className = `asset-pack-log-entry ${entry.level}`;
      row.textContent = `[${entry.time}] ${entry.message}`;
      logEl.appendChild(row);
    }
    logEl.scrollTop = logEl.scrollHeight;
  }

  private async addGlobalImageFiles(app: any, files: File[]): Promise<void> {
    for (const file of files) {
      if (this.globalImages.length >= 6) {
        app.showToast?.('Maximum of 6 global reference images reached.', 'warning');
        break;
      }
      const dataUrl = await readAndResizeImageFile(file);
      if (dataUrl) {
        this.globalImages.push({
          id: createAssetPackId('gimg'),
          name: file.name || 'reference.png',
          dataUrl,
        });
      }
    }
    this.renderGlobalImages(app);
  }

  private async addSlotImageFiles(app: any, slotId: string, files: File[]): Promise<void> {
    const slot = this.plan.slots.find((s) => s.id === slotId);
    if (!slot) return;
    for (const file of files) {
      if (slot.images.length >= 4) {
        app.showToast?.('Maximum of 4 reference images per asset slot.', 'warning');
        break;
      }
      const dataUrl = await readAndResizeImageFile(file);
      if (dataUrl) {
        slot.images.push({
          id: createAssetPackId('simg'),
          name: file.name || 'slot_ref.png',
          dataUrl,
        });
      }
    }
    this.renderSlotList(app);
  }
}

function formatSlotStatusLabel(status: AssetPackSlot['status']): string {
  switch (status) {
    case 'planned':
      return 'Planned';
    case 'queued':
      return 'Queued';
    case 'generating':
      return 'Generating...';
    case 'committing':
      return 'Committing...';
    case 'done':
      return 'Done';
    case 'error':
      return 'Error';
    case 'paused':
      return 'Paused';
    case 'cancelled':
      return 'Cancelled';
    default:
      return String(status);
  }
}

async function readAndResizeImageFile(file: File, maxDim: number = 1024): Promise<string | null> {
  const rawDataUrl = await new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
  if (!rawDataUrl) return null;

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return rawDataUrl;
  }

  return await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h || (w <= maxDim && h <= maxDim)) {
          resolve(rawDataUrl);
          return;
        }
        const scale = maxDim / Math.max(w, h);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}
