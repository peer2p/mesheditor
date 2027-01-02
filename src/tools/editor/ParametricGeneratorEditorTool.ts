import { AbstractEditorTool } from './AbstractEditorTool';
import {
  coerceParameterValue,
  findParametricMaterialPreset,
  getDefaultParamValues,
  normalizeParametricBlueprint,
  PARAMETRIC_MATERIAL_PRESETS,
  PARAMETRIC_STARTER_BLUEPRINTS,
  ParametricBlueprint,
  ParametricParameterDef,
  ParametricParamValues,
  ParametricProjectState,
  ParametricRunner,
  ParametricSavedInstance,
  resolveParametricMaterial,
} from '../../parametric';
import { PromptArea } from '../../components/PromptArea';
import { PromptHistoryStore } from '../../services/PromptHistoryStore';

type ParametricTab = 'generate' | 'sliders';

/**
 * AI Parametric Generator ("Prompt-to-Sliders") Editor Tool.
 *
 * Prompts an LLM (or loads an offline starter) to produce a reusable ParametricBlueprint
 * with typed UI parameters and Babylon.js generator code. Every slider drag atomically
 * rebuilds the 3D asset in real time without spending additional LLM tokens.
 */
export class ParametricGeneratorEditorTool extends AbstractEditorTool {
  public readonly name = 'parametric_generator';
  public readonly dialogId = 'dialog-parametric-generator';
  public readonly triggerButtonId = 'btnToggleParametricGenerator';
  public readonly menuId = 'menuTools';
  public readonly menuLabel = 'AI Parametric Generator';
  public readonly category = 'Creation';
  public readonly icon = 'sliders-horizontal';
  public readonly order = 2.7;
  public readonly defaultOpen = true;
  public readonly isExclusive3DTool = false;

  public readonly description =
    'Generate reusable parametric 3D asset generators with live UI sliders, presets, deterministic seeds, and 1-click variant stamping.';

  public readonly helpText = `
<h4><i class="app-icon" data-lucide="sliders-horizontal"></i> Overview</h4>
<p>The <strong>AI Parametric Generator</strong> turns a natural-language prompt into a reusable <strong>Parametric Blueprint</strong> with live UI controls (sliders, toggles, colors, dropdowns) and a fast Babylon.js generator script.</p>

<h4><i class="app-icon" data-lucide="sparkles"></i> Workflow</h4>
<ol>
  <li><strong>Pick a Starter or Prompt AI:</strong> Try an offline starter immediately (Watchtower, Sci-Fi Crate, Pine Tree, Sword), or describe your own procedural generator, paste reference images with <code>Cmd+V</code> / <code>Ctrl+V</code>, and click <strong>Generate Blueprint</strong>.</li>
  <li><strong>Prompt History:</strong> Press <strong>Arrow Up / Arrow Down</strong> in the prompt box to cycle through previous prompts along with their attached reference images.</li>
  <li><strong>Dial In Live Variations:</strong> Adjust sliders in the <strong>Live Sliders</strong> tab to rebuild the 3D asset in real time with zero extra LLM calls.</li>
  <li><strong>Stamp Variants or Bake:</strong> Click <strong>Stamp Variant</strong> to drop an independent copy beside the live generator, then tweak the sliders again to rapidly populate a modular game set. Click <strong>Bake Static</strong> when finished.</li>
  <li><strong>Share &amp; Reuse:</strong> Export/import blueprints as <code>.parametric.json</code> files or tweak the generated Babylon.js script directly.</li>
</ol>
`.trim();

  private appRef: any = null;
  private isBound = false;
  private activeTab: ParametricTab = 'generate';
  private activeBlueprint: ParametricBlueprint | null = null;
  private currentValues: ParametricParamValues = {};
  private promptArea: PromptArea | null = null;
  private rebuildTimerId: ReturnType<typeof setTimeout> | null = null;
  private workingTimerId: ReturnType<typeof setInterval> | null = null;
  private workingStartMs = 0;
  private lastMaterialLibrarySignature = '';
  private readonly runner = new ParametricRunner();

  public get promptHistoryStore(): PromptHistoryStore {
    return this.promptArea?.historyStore ?? PromptHistoryStore.forId('parametric-generator');
  }

  public attachToHost(app: any): void {
    this.appRef = app;
    if (!app?.service) return;
    app.service.parametricGeneratorStateProvider = {
      exportState: () => this.exportProjectState(app),
      restoreState: (state: ParametricProjectState) => this.restoreProjectState(app, state),
      resetState: () => this.resetState(app),
    };
  }

  public exportProjectState(app: any = this.appRef): ParametricProjectState | undefined {
    const scene = app?.service?.scene;
    const instances: ParametricSavedInstance[] = [];

    if (scene?.transformNodes) {
      for (const tn of scene.transformNodes) {
        if (!tn || tn.isDisposed?.()) continue;
        const meta = tn.metadata;
        if (meta?.isParametricRoot && meta?.parametricBlueprint) {
          instances.push({
            rootNodeName: tn.name,
            blueprint: normalizeParametricBlueprint(meta.parametricBlueprint),
            values: { ...(meta.parametricValues || {}) },
          });
        }
      }
    }

    if (!this.activeBlueprint && instances.length === 0) {
      return undefined;
    }

    const activeRoot = this.activeBlueprint
      ? this.runner.findActiveRootNode(app, this.activeBlueprint.id)
      : null;
    const promptInput = this.getEl<HTMLTextAreaElement>(app, 'parametricPromptInput');
    const promptText = promptInput?.value?.trim() || undefined;

    return {
      version: 1,
      activeBlueprint: this.activeBlueprint ? normalizeParametricBlueprint(this.activeBlueprint) : null,
      currentValues: { ...this.currentValues },
      activeRootNodeName: activeRoot?.name || null,
      ...(promptText ? { promptText } : {}),
      ...(instances.length > 0 ? { instances } : {}),
    };
  }

  public restoreProjectState(app: any, state: ParametricProjectState | any): void {
    this.appRef = app;
    if (!state || typeof state !== 'object') return;

    const scene = app?.service?.scene;
    // Re-attach blueprint metadata to any restored scene TransformNodes by name if needed
    if (Array.isArray(state.instances) && scene?.transformNodes) {
      for (const inst of state.instances) {
        if (!inst?.rootNodeName || !inst?.blueprint) continue;
        const tn = scene.transformNodes.find(
          (n: any) => n && !n.isDisposed?.() && n.name === inst.rootNodeName
        );
        if (tn) {
          const normBp = normalizeParametricBlueprint(inst.blueprint);
          tn.metadata = {
            ...(tn.metadata || {}),
            isParametricRoot: true,
            parametricBlueprintId: normBp.id,
            parametricBlueprintName: normBp.name,
            parametricBlueprint: normBp,
            parametricValues: { ...(inst.values || getDefaultParamValues(normBp)) },
          };
        }
      }
    }

    const bpSource =
      state.activeBlueprint ||
      (Array.isArray(state.instances) && state.instances[0]?.blueprint) ||
      null;

    if (!bpSource) return;

    const normalized = normalizeParametricBlueprint(bpSource);
    const defaults = getDefaultParamValues(normalized);
    const savedValues = state.currentValues || state.instances?.[0]?.values || {};
    const restoredValues: ParametricParamValues = { ...defaults };
    for (const def of normalized.parameters) {
      if (savedValues[def.key] !== undefined) {
        restoredValues[def.key] = coerceParameterValue(def, savedValues[def.key]);
      }
    }

    this.activeBlueprint = normalized;
    this.currentValues = restoredValues;
    this.runner.setActiveRootUniqueId(null);

    const matchedRoot = this.runner.findActiveRootNode(
      app,
      normalized.id,
      state.activeRootNodeName || state.instances?.[0]?.rootNodeName || null
    );
    if (matchedRoot) {
      this.runner.setActiveRootUniqueId(matchedRoot.uniqueId);
      matchedRoot.metadata = {
        ...(matchedRoot.metadata || {}),
        isParametricRoot: true,
        parametricBlueprintId: normalized.id,
        parametricBlueprintName: normalized.name,
        parametricBlueprint: normalized,
        parametricValues: { ...restoredValues },
      };
    }

    this.ensureBound(app);
    const promptInput = this.getEl<HTMLTextAreaElement>(app, 'parametricPromptInput');
    if (promptInput && typeof state.promptText === 'string') {
      promptInput.value = state.promptText;
    }

    this.setActiveTab(app, 'sliders');
    this.syncBlueprintUI(app);
    this.updateStatsFromRootNode(app, matchedRoot);
    app.showToast?.(`Restored parametric generator "${normalized.name}" from project state.`, 'info');
  }

  public resetState(app: any = this.appRef): void {
    if (this.rebuildTimerId !== null) {
      clearTimeout(this.rebuildTimerId);
      this.rebuildTimerId = null;
    }
    this.runner.abortGeneration();
    this.runner.setActiveRootUniqueId(null);
    this.activeBlueprint = null;
    this.currentValues = {};
    if (app) {
      this.syncGeneratingUI(app, false);
      this.syncBlueprintUI(app);
    }
  }

  public onOpen(app: any): void {
    this.appRef = app;
    this.ensureBound(app);
    this.refreshProviderBar(app);
    this.populateStarters(app);
    this.syncFromSelectionIfParametric(app);
    this.syncBlueprintUI(app);
    app.refreshIcons?.(this.getEl(app, this.dialogId) || undefined);
  }

  public onMaximize(app: any): void {
    this.onOpen(app);
  }

  public onUpdateUI(app: any): void {
    this.appRef = app;
    this.refreshProviderBar(app);
    const switchedSelection = this.syncFromSelectionIfParametric(app);
    // Keep Scene Material Library dropdown options fresh when materials are added/renamed/deleted,
    // without tearing down active slider DOM controls during live drags.
    if (
      !switchedSelection &&
      this.activeBlueprint &&
      this.activeTab === 'sliders' &&
      this.activeBlueprint.parameters.some((p) => p.type === 'material')
    ) {
      const sig = this.computeMaterialLibrarySignature(app);
      if (sig !== this.lastMaterialLibrarySignature) {
        const container = this.getEl(app, 'parametricControlsContainer');
        const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
        const isInteractingWithSlider =
          activeEl instanceof HTMLInputElement &&
          activeEl.type === 'range' &&
          container?.contains(activeEl);
        if (!isInteractingWithSlider) {
          this.renderParameterControls(app);
        }
      }
    }
  }

  public isActive(app: any): boolean {
    const dlg = this.getEl(app, this.dialogId);
    return !!(dlg && dlg.style.display !== 'none');
  }

  /** Exposed for tests and programmatic SDK access */
  public getActiveBlueprint(): ParametricBlueprint | null {
    return this.activeBlueprint;
  }

  public getCurrentValues(): ParametricParamValues {
    return { ...this.currentValues };
  }

  public getReferenceImages(): string[] {
    return this.promptArea ? this.promptArea.getImages() : [];
  }

  public getRunner(): ParametricRunner {
    return this.runner;
  }

  /**
   * Programmatically loads a blueprint and triggers an immediate build in the scene.
   * By default (`replaceActive: true`), atomically replaces any unbaked live parametric root
   * so repeatedly loading starters or generating blueprints never stacks models inside each other.
   */
  public async loadBlueprint(
    app: any,
    blueprint: ParametricBlueprint,
    options: {
      buildNow?: boolean;
      switchToSliders?: boolean;
      replaceActive?: boolean;
      preserveTransform?: boolean;
    } = {}
  ): Promise<void> {
    this.appRef = app;
    this.ensureBound(app);

    const prevBlueprint = this.activeBlueprint;
    const previousRoot =
      options.replaceActive !== false
        ? this.runner.findActiveRootNode(app, prevBlueprint?.id)
        : null;

    const normalized = normalizeParametricBlueprint(blueprint);
    this.activeBlueprint = normalized;
    this.currentValues = getDefaultParamValues(normalized);

    if (options.buildNow === false || !previousRoot) {
      this.runner.setActiveRootUniqueId(null);
    }

    if (options.switchToSliders !== false) {
      this.setActiveTab(app, 'sliders');
    }
    this.syncBlueprintUI(app);

    if (options.buildNow !== false) {
      await this.triggerRebuild(app, {
        focusCamera: true,
        replaceRootNode: previousRoot,
        preserveTransform: Boolean(options.preserveTransform),
      });
    }
  }

  /**
   * Programmatically sets a parameter value and rebuilds the active parametric asset.
   */
  public async setParameterValue(
    app: any,
    key: string,
    rawValue: unknown,
    immediate: boolean = true
  ): Promise<void> {
    if (!this.activeBlueprint) return;
    const def = this.activeBlueprint.parameters.find((p) => p.key === key);
    if (!def) return;
    this.currentValues[key] = coerceParameterValue(def, rawValue);
    if (immediate) {
      await this.triggerRebuild(app);
    } else {
      this.scheduleDebouncedRebuild(app);
    }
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

    this.populateStarters(app);

    // Wire unified PromptArea (handles image paste/drop/upload, voice dictation, and per-instance history)
    this.promptArea = PromptArea.fromElement(this.getEl(app, 'parametricPromptArea'), {
      submitMode: 'enter',
      autoRecordHistory: false,
      onSubmit: () => {
        void this.handleAIGenerate(app, false);
      },
      onToast: (msg, type) => app.showToast?.(msg, type),
    });
    this.promptArea?.attachPasteTarget(dialog, () => this.activeTab === 'generate');

    // Tabs
    dialog.querySelectorAll<HTMLButtonElement>('[data-parametric-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.parametricTab as ParametricTab | undefined;
        if (tab) this.setActiveTab(app, tab);
      });
    });

    // Settings shortcut
    this.getEl(app, 'btnParametricOpenSettings')?.addEventListener('click', () => {
      app.openSettingsModal?.('ai');
    });

    // Load Starter
    this.getEl(app, 'btnParametricLoadStarter')?.addEventListener('click', () => {
      const sel = this.getEl<HTMLSelectElement>(app, 'parametricStarterSelect');
      const id = sel?.value;
      if (!id) {
        app.showToast?.('Select a starter generator first.', 'warning');
        return;
      }
      const starter = PARAMETRIC_STARTER_BLUEPRINTS.find((b) => b.id === id);
      if (starter) {
        void this.loadBlueprint(app, starter, { buildNow: true, switchToSliders: true });
      }
    });

    // AI Generate & Refine & Stop
    this.getEl(app, 'btnParametricGenerateAI')?.addEventListener('click', () => {
      void this.handleAIGenerate(app, false);
    });
    this.getEl(app, 'btnParametricRefineAI')?.addEventListener('click', () => {
      void this.handleAIGenerate(app, true);
    });
    this.getEl(app, 'btnParametricStopAI')?.addEventListener('click', () => {
      this.runner.abortGeneration();
      this.syncGeneratingUI(app, false);
      this.setStatusText(app, 'Blueprint generation cancelled.');
    });

    // Import / Export JSON
    const jsonInput = this.getEl<HTMLInputElement>(app, 'parametricJsonFileInput');
    this.getEl(app, 'btnParametricImportJson')?.addEventListener('click', () => jsonInput?.click());
    jsonInput?.addEventListener('change', async () => {
      const file = jsonInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        await this.loadBlueprint(app, parsed, { buildNow: true, switchToSliders: true });
        app.showToast?.(`Imported blueprint "${this.activeBlueprint?.name}".`, 'success');
      } catch (err: any) {
        app.showToast?.(`Failed to import blueprint JSON: ${err?.message || err}`, 'error');
      }
      jsonInput.value = '';
    });

    this.getEl(app, 'btnParametricExportJson')?.addEventListener('click', () => {
      if (!this.activeBlueprint) return;
      const payload = JSON.stringify(this.activeBlueprint, null, 2);
      const blob = new Blob([payload], { type: 'application/json' });
      const slug = this.activeBlueprint.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'blueprint';
      app.triggerDownloadBlob?.(blob, `${slug}.parametric.json`);
      app.showToast?.(`Exported ${slug}.parametric.json`, 'success');
    });

    // Sliders Tab Actions
    this.getEl(app, 'btnParametricRandomize')?.addEventListener('click', () => {
      if (!this.activeBlueprint) return;
      for (const def of this.activeBlueprint.parameters) {
        if (def.type === 'number' || def.type === 'integer') {
          const min = def.min ?? 0;
          const max = def.max ?? 10;
          const raw = min + Math.random() * (max - min);
          this.currentValues[def.key] = coerceParameterValue(def, raw);
        } else if (def.type === 'boolean') {
          this.currentValues[def.key] = Math.random() >= 0.35;
        } else if (def.type === 'select' && def.options && def.options.length > 0) {
          this.currentValues[def.key] = def.options[Math.floor(Math.random() * def.options.length)];
        }
      }
      this.renderParameterControls(app);
      void this.triggerRebuild(app);
    });

    this.getEl(app, 'btnParametricReset')?.addEventListener('click', () => {
      if (!this.activeBlueprint) return;
      this.currentValues = getDefaultParamValues(this.activeBlueprint);
      this.renderParameterControls(app);
      void this.triggerRebuild(app);
    });

    this.getEl(app, 'btnParametricStampVariant')?.addEventListener('click', async () => {
      if (!this.activeBlueprint) return;
      try {
        const res = await this.runner.stampVariant(app, this.activeBlueprint, this.currentValues);
        app.showToast?.(`Stamped independent variant "${res.rootNodeName}" (${res.triangles.toLocaleString()} tris).`, 'success');
      } catch (err: any) {
        app.showToast?.(`Failed to stamp variant: ${err?.message || err}`, 'error');
      }
    });

    this.getEl(app, 'btnParametricBake')?.addEventListener('click', () => {
      if (!this.activeBlueprint) return;
      const baked = this.runner.bakeAndDetach(app, this.activeBlueprint.id);
      if (baked) {
        app.showToast?.('Baked live parametric asset into a static scene group.', 'success');
      } else {
        app.showToast?.('No live parametric asset to bake.', 'info');
      }
    });

    this.getEl(app, 'btnParametricApplyCode')?.addEventListener('click', () => {
      if (!this.activeBlueprint) return;
      const codeEl = this.getEl<HTMLTextAreaElement>(app, 'parametricCodeEditor');
      if (!codeEl) return;
      this.activeBlueprint = { ...this.activeBlueprint, code: codeEl.value };
      void this.triggerRebuild(app);
    });
  }

  private populateStarters(app: any): void {
    const sel = this.getEl<HTMLSelectElement>(app, 'parametricStarterSelect');
    if (!sel || sel.options.length > 1) return;
    for (const bp of PARAMETRIC_STARTER_BLUEPRINTS) {
      const opt = document.createElement('option');
      opt.value = bp.id;
      opt.textContent = `${bp.name} (${bp.category} • ${bp.parameters.length} controls)`;
      sel.appendChild(opt);
    }
  }

  private setActiveTab(app: any, tab: ParametricTab): void {
    this.activeTab = tab;
    const genTab = this.getEl(app, 'parametricTabGenerate');
    const sldTab = this.getEl(app, 'parametricTabSliders');
    const genPane = this.getEl(app, 'parametricPaneGenerate');
    const sldPane = this.getEl(app, 'parametricPaneSliders');

    genTab?.classList.toggle('active', tab === 'generate');
    genTab?.setAttribute('aria-selected', String(tab === 'generate'));
    sldTab?.classList.toggle('active', tab === 'sliders');
    sldTab?.setAttribute('aria-selected', String(tab === 'sliders'));

    if (genPane) genPane.hidden = tab !== 'generate';
    if (sldPane) sldPane.hidden = tab !== 'sliders';
  }

  private refreshProviderBar(app: any): void {
    const dot = this.getEl(app, 'parametricEndpointDot');
    const text = this.getEl(app, 'parametricEndpointText');
    const aiAgent = app?.service?.aiAgent;
    const configured = Boolean(aiAgent?.isAIConfigured?.());
    if (dot) {
      dot.classList.toggle('connected', configured);
    }
    if (text) {
      const cfg = aiAgent?.getConfig?.();
      text.textContent =
        configured && cfg?.model
          ? `AI Ready: ${cfg.model}`
          : 'Offline Starters Ready (Configure AI for custom prompts)';
    }
  }

  private async handleAIGenerate(app: any, refineCurrent: boolean): Promise<void> {
    if (this.runner.isGenerating()) return;

    this.promptArea?.stopVoiceRecording();
    const promptInput = this.getEl<HTMLTextAreaElement>(app, 'parametricPromptInput');
    const prompt = promptInput?.value?.trim() || '';
    const images = this.getReferenceImages();
    if (!prompt && images.length === 0) {
      app.showToast?.('Enter a description or paste a reference image first.', 'warning');
      return;
    }

    // Save prompt + reference images to per-instance history via PromptArea
    if (this.promptArea) {
      await this.promptArea.recordHistory(prompt, images);
    } else {
      await this.promptHistoryStore.addEntry(prompt, images);
    }

    const headline = refineCurrent
      ? `Refining "${this.activeBlueprint?.name}" blueprint...`
      : 'Generating parametric blueprint...';

    this.syncGeneratingUI(app, true, headline);
    this.setStatusText(app, headline);

    try {
      const blueprint = await this.runner.generateBlueprint(app, {
        prompt,
        existingBlueprint: refineCurrent ? this.activeBlueprint : null,
        referenceImages: images,
        onStatus: (detail) => this.setWorkingDetail(app, detail),
      });
      this.setWorkingDetail(app, `Building "${blueprint.name}" (${blueprint.parameters.length} live controls)...`);
      await this.loadBlueprint(app, blueprint, {
        buildNow: true,
        switchToSliders: true,
        replaceActive: true,
        preserveTransform: refineCurrent,
      });
      this.setStatusText(
        app,
        `Generated "${blueprint.name}" with ${blueprint.parameters.length} live parameter(s).`
      );
      app.showToast?.(`Parametric blueprint "${blueprint.name}" ready!`, 'success');
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      const msg = err?.message || String(err);
      this.setStatusText(app, `Error: ${msg}`);
      app.showToast?.(msg, 'error');
    } finally {
      this.syncGeneratingUI(app, false);
    }
  }

  private formatElapsed(ms: number): string {
    const sec = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  private setWorkingDetail(app: any, text: string): void {
    const detail = this.getEl(app, 'parametricWorkingDetail');
    if (detail) detail.textContent = text;
  }

  private syncGeneratingUI(app: any, isBusy: boolean, headline?: string): void {
    const genBtn = this.getEl<HTMLButtonElement>(app, 'btnParametricGenerateAI');
    const genBtnIcon = this.getEl(app, 'parametricGenerateBtnIcon');
    const genBtnLabel = this.getEl(app, 'parametricGenerateBtnLabel');
    const refBtn = this.getEl<HTMLButtonElement>(app, 'btnParametricRefineAI');
    const stopBtn = this.getEl<HTMLButtonElement>(app, 'btnParametricStopAI');
    const progressTrack = this.getEl(app, 'parametricProgressTrack');
    const banner = this.getEl(app, 'parametricWorkingBanner');
    const headlineEl = this.getEl(app, 'parametricWorkingHeadline');
    const timerEl = this.getEl(app, 'parametricWorkingTimer');

    if (genBtn) genBtn.disabled = isBusy;
    if (refBtn) refBtn.disabled = isBusy;
    if (stopBtn) stopBtn.style.display = isBusy ? 'inline-flex' : 'none';
    if (progressTrack) progressTrack.style.display = isBusy ? 'block' : 'none';
    if (banner) banner.style.display = isBusy ? 'flex' : 'none';

    if (genBtnIcon) {
      genBtnIcon.innerHTML = isBusy
        ? '<i class="app-icon parametric-spin" data-lucide="loader-2"></i>'
        : '<i class="app-icon" data-lucide="sparkles"></i>';
      app.refreshIcons?.(genBtnIcon);
    }
    if (genBtnLabel) {
      genBtnLabel.textContent = isBusy ? 'Generating...' : 'Generate Blueprint';
    }

    if (this.workingTimerId !== null) {
      clearInterval(this.workingTimerId);
      this.workingTimerId = null;
    }

    if (isBusy) {
      this.workingStartMs = Date.now();
      if (headlineEl && headline) headlineEl.textContent = headline;
      this.setWorkingDetail(app, 'Waiting for AI model response...');
      if (timerEl) timerEl.textContent = '0:00';
      if (banner) app.refreshIcons?.(banner);
      this.workingTimerId = setInterval(() => {
        if (timerEl) {
          timerEl.textContent = this.formatElapsed(Date.now() - this.workingStartMs);
        }
      }, 500);
    }
  }

  private setStatusText(app: any, msg: string): void {
    const box = this.getEl(app, 'parametricStatusBox');
    if (box) box.textContent = msg;
  }

  private syncBlueprintUI(app: any): void {
    const badge = this.getEl(app, 'parametricParamCountBadge');
    const emptyEl = this.getEl(app, 'parametricEmptyState');
    const contentEl = this.getEl(app, 'parametricActiveContent');
    const exportBtn = this.getEl<HTMLButtonElement>(app, 'btnParametricExportJson');
    const refineBtn = this.getEl<HTMLButtonElement>(app, 'btnParametricRefineAI');

    const bp = this.activeBlueprint;
    if (badge) badge.textContent = String(bp ? bp.parameters.length : 0);
    if (exportBtn) exportBtn.disabled = !bp;
    if (refineBtn) refineBtn.style.display = bp ? 'inline-flex' : 'none';

    if (!bp) {
      if (emptyEl) emptyEl.style.display = 'block';
      if (contentEl) contentEl.style.display = 'none';
      return;
    }

    if (emptyEl) emptyEl.style.display = 'none';
    if (contentEl) contentEl.style.display = 'flex';

    const nameEl = this.getEl(app, 'parametricActiveName');
    const descEl = this.getEl(app, 'parametricActiveDesc');
    const codeEl = this.getEl<HTMLTextAreaElement>(app, 'parametricCodeEditor');
    if (nameEl) nameEl.textContent = bp.name;
    if (descEl) descEl.textContent = bp.description || `${bp.category} generator`;
    if (codeEl) codeEl.value = bp.code;

    this.renderPresets(app);
    this.renderParameterControls(app);
  }

  private renderPresets(app: any): void {
    const row = this.getEl(app, 'parametricPresetsRow');
    if (!row) return;
    row.textContent = '';
    const presets = this.activeBlueprint?.presets;
    if (!presets || presets.length === 0) {
      row.style.display = 'none';
      return;
    }

    row.style.display = 'flex';
    for (const preset of presets) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'parametric-preset-chip';
      btn.textContent = preset.name;
      btn.addEventListener('click', () => {
        if (!this.activeBlueprint) return;
        for (const def of this.activeBlueprint.parameters) {
          if (preset.values[def.key] !== undefined) {
            this.currentValues[def.key] = coerceParameterValue(def, preset.values[def.key]);
          }
        }
        this.renderParameterControls(app);
        void this.triggerRebuild(app);
      });
      row.appendChild(btn);
    }
  }

  private computeMaterialLibrarySignature(app: any): string {
    const mats: any[] = app?.service?.getSceneMaterialsInfo?.() || [];
    return mats.map((m) => `${m?.name || ''}:${m?.colorHex || ''}`).join('|');
  }

  private renderParameterControls(app: any): void {
    const container = this.getEl(app, 'parametricControlsContainer');
    const bp = this.activeBlueprint;
    if (!container || !bp) return;
    container.textContent = '';
    this.lastMaterialLibrarySignature = this.computeMaterialLibrarySignature(app);

    // Group parameters cleanly while preserving order
    const groups = new Map<string, ParametricParameterDef[]>();
    for (const def of bp.parameters) {
      const groupName = def.group || 'Parameters';
      const list = groups.get(groupName) || [];
      list.push(def);
      groups.set(groupName, list);
    }

    for (const [groupName, defs] of groups.entries()) {
      const section = document.createElement('div');
      section.className = 'parametric-group-card';

      const heading = document.createElement('div');
      heading.className = 'parametric-group-heading';
      heading.textContent = groupName;
      section.appendChild(heading);

      for (const def of defs) {
        const controlId = `param_ctrl_${bp.id}_${def.key}`;
        const row = document.createElement('div');
        row.className = 'parametric-control-item';
        const val = this.currentValues[def.key] ?? def.default;

        if (def.type === 'number' || def.type === 'integer') {
          const topRow = document.createElement('div');
          topRow.className = 'tool-row tool-row-between';
          const label = document.createElement('label');
          label.className = 'parametric-control-label';
          label.htmlFor = controlId;
          label.textContent = def.label;

          const valueReadout = document.createElement('span');
          valueReadout.className = 'parametric-value-readout';
          const formatVal = (v: number | string | boolean) =>
            `${v}${def.unit ? ` ${def.unit}` : ''}`;
          valueReadout.textContent = formatVal(val);

          topRow.appendChild(label);
          topRow.appendChild(valueReadout);
          row.appendChild(topRow);

          const slider = document.createElement('input');
          slider.type = 'range';
          slider.id = controlId;
          slider.className = 'parametric-range-slider';
          slider.min = String(def.min ?? 0);
          slider.max = String(def.max ?? 10);
          slider.step = String(def.step ?? (def.type === 'integer' ? 1 : 0.1));
          slider.value = String(val);
          slider.setAttribute('aria-valuetext', formatVal(val));

          const syncSliderCss = () => {
            slider.style.setProperty('--attr-min', slider.min);
            slider.style.setProperty('--attr-max', slider.max);
            slider.style.setProperty('--control-value', slider.value);
          };
          syncSliderCss();

          slider.addEventListener('input', () => {
            const coerced = coerceParameterValue(def, Number(slider.value));
            this.currentValues[def.key] = coerced;
            valueReadout.textContent = formatVal(coerced);
            slider.setAttribute('aria-valuetext', formatVal(coerced));
            syncSliderCss();
            this.scheduleDebouncedRebuild(app);
          });
          row.appendChild(slider);
        } else if (def.type === 'boolean') {
          const checkRow = document.createElement('label');
          checkRow.className = 'parametric-checkbox-row';
          checkRow.htmlFor = controlId;

          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.id = controlId;
          checkbox.checked = Boolean(val);
          checkbox.addEventListener('change', () => {
            this.currentValues[def.key] = checkbox.checked;
            void this.triggerRebuild(app);
          });

          const span = document.createElement('span');
          span.className = 'parametric-control-label';
          span.textContent = def.label;

          checkRow.appendChild(checkbox);
          checkRow.appendChild(span);
          row.appendChild(checkRow);
        } else if (def.type === 'color') {
          const colorRow = document.createElement('div');
          colorRow.className = 'tool-row tool-row-between';
          const label = document.createElement('label');
          label.className = 'parametric-control-label';
          label.htmlFor = controlId;
          label.textContent = def.label;

          const right = document.createElement('div');
          right.className = 'parametric-color-wrap';
          const hexText = document.createElement('span');
          hexText.className = 'parametric-value-readout';
          hexText.textContent = String(val);

          const picker = document.createElement('input');
          picker.type = 'color';
          picker.id = controlId;
          picker.className = 'parametric-color-input';
          picker.value = String(val);
          picker.addEventListener('input', () => {
            this.currentValues[def.key] = picker.value;
            hexText.textContent = picker.value;
            this.scheduleDebouncedRebuild(app);
          });

          right.appendChild(hexText);
          right.appendChild(picker);
          colorRow.appendChild(label);
          colorRow.appendChild(right);
          row.appendChild(colorRow);
        } else if (def.type === 'material') {
          const label = document.createElement('label');
          label.className = 'parametric-control-label';
          label.htmlFor = controlId;
          label.textContent = def.label;
          row.appendChild(label);

          const matRow = document.createElement('div');
          matRow.className = 'parametric-material-row';

          const swatch = document.createElement('div');
          swatch.className = 'parametric-material-swatch';

          const select = document.createElement('select');
          select.id = controlId;
          select.className = 'tool-select parametric-material-select';

          const currentStr = String(val || def.default || 'preset:stone');
          const sceneMaterialsInfo: any[] = app?.service?.getSceneMaterialsInfo?.() || [];

          // 1. Scene Material Library group (materials already present in the scene / .babylon file)
          if (sceneMaterialsInfo.length > 0) {
            const libGroup = document.createElement('optgroup');
            libGroup.label = 'Scene Material Library';
            for (const info of sceneMaterialsInfo) {
              const opt = document.createElement('option');
              opt.value = `lib:${info.name}`;
              opt.textContent = info.name;
              if (currentStr === opt.value || currentStr === info.name) {
                opt.selected = true;
              }
              libGroup.appendChild(opt);
            }
            select.appendChild(libGroup);
          }

          // 2. Built-in Textured PBR Presets group
          const presetGroup = document.createElement('optgroup');
          presetGroup.label = 'Textured PBR Presets';
          for (const preset of PARAMETRIC_MATERIAL_PRESETS) {
            const opt = document.createElement('option');
            opt.value = `preset:${preset.id}`;
            opt.textContent = preset.label;
            if (currentStr === opt.value || currentStr === preset.id) {
              opt.selected = true;
            }
            presetGroup.appendChild(opt);
          }
          select.appendChild(presetGroup);

          // If current value is a custom ref not yet in either list, preserve it as an option
          if (select.value !== currentStr && currentStr) {
            const customOpt = document.createElement('option');
            customOpt.value = currentStr;
            customOpt.textContent = currentStr.replace(/^(lib:|preset:)/, '');
            customOpt.selected = true;
            select.insertBefore(customOpt, select.firstChild);
          }

          const syncSwatch = (refValue: string) => {
            swatch.textContent = '';
            const cleanName = refValue.replace(/^lib:/, '');
            const libMatch = sceneMaterialsInfo.find(
              (m) => m.name === cleanName || m.name?.toLowerCase() === cleanName.toLowerCase()
            );
            if (libMatch) {
              swatch.style.backgroundColor = libMatch.colorHex || '#7c8b99';
              if (libMatch.thumbnailUrl) {
                const img = document.createElement('img');
                img.src = libMatch.thumbnailUrl;
                img.alt = libMatch.name;
                img.onerror = () => img.remove();
                swatch.appendChild(img);
              }
              return;
            }
            const presetMatch = findParametricMaterialPreset(refValue.replace(/^preset:/, ''));
            swatch.style.backgroundColor = presetMatch?.color || '#7c8b99';
          };
          syncSwatch(select.value);

          select.addEventListener('change', () => {
            this.currentValues[def.key] = select.value;
            syncSwatch(select.value);
            void this.triggerRebuild(app);
          });

          // Edit PBR button: opens reusable PBR Material Editor Modal directly on this slot's live material
          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'tool-action-btn';
          editBtn.title = `Edit PBR properties & textures for "${def.label}"`;
          editBtn.setAttribute('aria-label', `Edit ${def.label}`);
          editBtn.innerHTML = '<i class="app-icon" data-lucide="pencil"></i>';
          editBtn.addEventListener('click', () => {
            if (!app?.service) return;
            const liveMat = resolveParametricMaterial(app.service, select.value);
            app.openMaterialEditorModal?.(liveMat, {
              title: `Edit PBR Material — ${def.label}`,
              onApplied: (updatedMat: any) => {
                if (updatedMat?.name) {
                  this.currentValues[def.key] = `lib:${updatedMat.name}`;
                }
                this.renderParameterControls(app);
                void this.triggerRebuild(app);
              },
            });
          });

          // New PBR Material button: creates a fresh textured material in the library and assigns it to this slot
          const newMatBtn = document.createElement('button');
          newMatBtn.type = 'button';
          newMatBtn.className = 'tool-action-btn';
          newMatBtn.title = `Create new PBR material for "${def.label}"`;
          newMatBtn.setAttribute('aria-label', `Create new material for ${def.label}`);
          newMatBtn.innerHTML = '<i class="app-icon" data-lucide="plus"></i>';
          newMatBtn.addEventListener('click', () => {
            const defaultName = `${bp.name.replace(/[^a-zA-Z0-9]+/g, '_')}_${def.key}`;
            app.openMaterialEditorModal?.(null, {
              title: `New PBR Material — ${def.label}`,
              createIfMissing: true,
              defaultName,
              onApplied: (createdMat: any) => {
                if (createdMat?.name) {
                  this.currentValues[def.key] = `lib:${createdMat.name}`;
                  this.renderParameterControls(app);
                  void this.triggerRebuild(app);
                }
              },
            });
          });

          matRow.appendChild(swatch);
          matRow.appendChild(select);
          matRow.appendChild(editBtn);
          matRow.appendChild(newMatBtn);
          row.appendChild(matRow);
        } else if (def.type === 'select') {
          const selRow = document.createElement('div');
          selRow.className = 'tool-row tool-row-between';
          const label = document.createElement('label');
          label.className = 'parametric-control-label';
          label.htmlFor = controlId;
          label.textContent = def.label;

          const select = document.createElement('select');
          select.id = controlId;
          select.className = 'tool-select parametric-inline-select';
          for (const optVal of def.options || []) {
            const opt = document.createElement('option');
            opt.value = optVal;
            opt.textContent = optVal;
            if (optVal === String(val)) opt.selected = true;
            select.appendChild(opt);
          }
          select.addEventListener('change', () => {
            this.currentValues[def.key] = select.value;
            void this.triggerRebuild(app);
          });

          selRow.appendChild(label);
          selRow.appendChild(select);
          row.appendChild(selRow);
        }

        section.appendChild(row);
      }

      container.appendChild(section);
    }

    app.refreshIcons?.(container);
  }

  private syncFromSelectionIfParametric(app: any): boolean {
    const selectedNodes: any[] = app?.service?.selectedNodes || [];
    if (selectedNodes.length === 0) return false;

    // Walk up the parent chain of the primary selected node to see if it belongs to a live parametric root
    let cur: any = selectedNodes[0];
    let parametricRoot: any = null;
    while (cur) {
      if (cur.metadata?.isParametricRoot && cur.metadata?.parametricBlueprint) {
        parametricRoot = cur;
        break;
      }
      cur = cur.parent;
    }
    if (!parametricRoot) return false;
    if (this.runner.getActiveRootUniqueId() === parametricRoot.uniqueId && this.activeBlueprint) {
      return false;
    }

    const bp = normalizeParametricBlueprint(parametricRoot.metadata.parametricBlueprint);
    const defaults = getDefaultParamValues(bp);
    const vals: ParametricParamValues = { ...defaults };
    const saved = parametricRoot.metadata.parametricValues || {};
    for (const def of bp.parameters) {
      if (saved[def.key] !== undefined) {
        vals[def.key] = coerceParameterValue(def, saved[def.key]);
      }
    }

    this.activeBlueprint = bp;
    this.currentValues = vals;
    this.runner.setActiveRootUniqueId(parametricRoot.uniqueId);
    this.syncBlueprintUI(app);
    this.updateStatsFromRootNode(app, parametricRoot, 'Live');
    return true;
  }

  private updateStatsFromRootNode(app: any, rootNode: any, label: string = 'Restored'): void {
    const statsEl = this.getEl(app, 'parametricBuildStats');
    if (!statsEl || !rootNode || rootNode.isDisposed?.()) return;
    const childMeshes = typeof rootNode.getChildMeshes === 'function' ? rootNode.getChildMeshes(false) : [];
    let tris = 0;
    for (const m of childMeshes) {
      const idx = m.getTotalIndices?.() || 0;
      tris += idx > 0 ? Math.floor(idx / 3) : Math.floor((m.getTotalVertices?.() || 0) / 3);
    }
    statsEl.textContent = `${tris.toLocaleString()} tris • ${label}`;
  }

  private scheduleDebouncedRebuild(app: any): void {
    if (this.rebuildTimerId !== null) {
      clearTimeout(this.rebuildTimerId);
    }
    this.rebuildTimerId = setTimeout(() => {
      this.rebuildTimerId = null;
      void this.triggerRebuild(app);
    }, 110);
  }

  private async triggerRebuild(
    app: any,
    options: {
      focusCamera?: boolean;
      replaceRootNode?: any;
      preserveTransform?: boolean;
    } = {}
  ): Promise<void> {
    if (!this.activeBlueprint) return;
    const statsEl = this.getEl(app, 'parametricBuildStats');
    try {
      const res = await this.runner.rebuildLive(app, this.activeBlueprint, this.currentValues, {
        replaceRootNode: options.replaceRootNode || null,
        preserveTransform: Boolean(options.preserveTransform),
      });
      if (statsEl) {
        statsEl.textContent = `${res.triangles.toLocaleString()} tris • ${res.boundsSize[0]}×${res.boundsSize[1]}×${res.boundsSize[2]}m • ${res.durationMs}ms`;
      }
      if (options.focusCamera) {
        const rootNode = this.runner.findActiveRootNode(app, this.activeBlueprint.id);
        if (rootNode) {
          app.service?.focusOnTarget?.(rootNode);
        }
      }
    } catch (err: any) {
      if (statsEl) statsEl.textContent = 'Build Error';
      app.showToast?.(`Parametric rebuild failed: ${err?.message || err}`, 'error');
    }
  }
}
