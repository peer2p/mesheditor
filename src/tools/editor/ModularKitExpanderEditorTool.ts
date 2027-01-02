import { AbstractEditorTool } from './AbstractEditorTool';
import { PromptArea } from '../../components/PromptArea';
import { clampConcurrency, sanitizeFileSlug } from '../../assetPack/AssetPackTypes';
import {
  analyzeHeroAsset,
  buildDefaultHeroSockets,
  computeDefaultModuleGeometrySpec,
  createDefaultModularKitSettings,
  createModularKitId,
  getArchetypePreset,
  getModuleCatalogEntry,
  HeroAssetDNA,
  MODULAR_KIT_ARCHETYPES,
  MODULAR_MODULE_CATALOG,
  ModularKitArchetype,
  ModularKitManifest,
  ModularKitModuleType,
  ModularKitPersistedState,
  ModularKitPlan,
  ModularKitRunner,
  ModularKitRunState,
  ModularKitSettings,
  ModularKitSlot,
  ModularMaterialMode,
  resolveSelectedHeroRootWithInfo,
  sanitizeKitNodeName,
  snapDimensionToStep,
} from '../../modularKit';

type ModularKitTab = 'hero' | 'modules' | 'export';

/**
 * AI Modular Kit Expander Editor Tool.
 *
 * Starts from an existing Hero Asset in the 3D scene, extracts its grid pitch,
 * end-cap cross-section profile, and shared materials, and expands it into a
 * snap-compatible modular kit (corners, T-junctions, doorways, damaged variants, etc.)
 * with standardized Socket_* TransformNodes, 3D socket overlays, 1-click Live Snap Test,
 * and Combined GLB / Individual-GLB ZIP + kit-manifest.json export.
 */
export class ModularKitExpanderEditorTool extends AbstractEditorTool {
  public readonly name = 'modular_kit_expander';
  public readonly dialogId = 'dialog-modular-kit-expander';
  public readonly triggerButtonId = 'btnToggleModularKitExpanderTool';
  public readonly menuId = 'menuTools';
  public readonly menuLabel = 'AI Modular Kit';
  public readonly category = 'Creation';
  public readonly icon = 'grid-2x2';
  public readonly order = 2.6;
  public readonly isExclusive3DTool = false;

  public readonly description =
    'Expand a single Hero Asset in the scene into a snap-compatible modular 3D kit with locked grid pitch, standardized connector sockets, shared/style-matched materials, 3D socket overlays, and 1-click Live Snap Test.';

  public readonly helpText = `
<h4><i class="app-icon" data-lucide="grid-2x2"></i> Overview</h4>
<p>The <strong>AI Modular Kit</strong> tool starts from an existing <strong>Hero Asset</strong> in your scene (such as a straight dungeon wall, wooden bridge segment, or sci-fi corridor) and generates snap-compatible architectural modules sharing the exact same grid pitch, cross-section alignment, connector sockets, and materials.</p>

<h4><i class="app-icon" data-lucide="layers"></i> 3-Step Workflow</h4>
<ol>
  <li><strong>Hero &amp; Grid (Tab 1):</strong> Select your Hero mesh or group in the viewport and click <strong>Pick Selected</strong>. Review the extracted bounds, end-cap profile, and material swatches, lock the grid pitch, choose a <strong>Material Strategy</strong> (Shared Hero Strict, Shared + Accents, or Match Style), pick the module types you need, and click <strong>Plan Modular Kit</strong>.</li>
  <li><strong>Modules &amp; Batch Generation (Tab 2):</strong> Review or tweak each module's construction brief and sockets, then click <strong>Generate Kit</strong>. Modules are generated via Script-First PBR in parallel and committed atomically with standardized <code>Socket_*</code> <code>TransformNode</code> children.</li>
  <li><strong>Snap Test &amp; Export (Tab 3):</strong> Toggle <strong>Live Snap Test</strong> to automatically connect your Hero and generated modules socket-to-socket in the viewport and inspect seams with <strong>3D Socket Overlays</strong>. Export either a combined <code>.glb</code> or a <code>.zip</code> of individual origin-centered <code>.glb</code> files plus <code>kit-manifest.json</code>.</li>
</ol>

<h4><i class="app-icon" data-lucide="magnet"></i> Tips</h4>
<ul>
  <li><strong>Shared Materials:</strong> In <em>Shared Hero</em> modes, generated modules bind directly to your Hero Asset's live Babylon.js material instances — editing the Hero's material updates the entire kit simultaneously.</li>
  <li><strong>Auto-Fit &amp; Re-Roll:</strong> If a module shows a seam warning badge, click <strong>Auto-Fit</strong> to clamp it cleanly to the grid or <strong>Re-Roll</strong> with a short fix note.</li>
</ul>
`.trim();

  private appRef: any = null;
  private isBound = false;
  private notesPromptArea: PromptArea | null = null;
  private activeTab: ModularKitTab = 'hero';
  private settings: ModularKitSettings = createDefaultModularKitSettings();
  private heroDNA: HeroAssetDNA | null = null;
  private plan: ModularKitPlan = {
    kitName: 'Modular Kit',
    styleNotes: '',
    materialMode: 'shared_with_accents',
    slots: [],
  };
  private expandedRerollSlotIds = new Set<string>();
  private activeRerollSlotIds = new Set<string>();
  private logEntries: Array<{ time: string; message: string; level: 'info' | 'success' | 'warning' | 'error' }> = [];
  private batchStartMs = 0;
  private elapsedTimerId: ReturnType<typeof setInterval> | null = null;

  private runner = new ModularKitRunner({
    onStateChange: (state) => {
      if (this.appRef) {
        this.syncRunStateUI(this.appRef, state);
      }
    },
    onSlotUpdate: () => {
      if (this.appRef) {
        this.renderSlotList(this.appRef);
        this.renderSeamSummary(this.appRef);
        this.syncRunStateUI(this.appRef, this.runner.getState());
      }
    },
    onManifestUpdated: (manifest) => {
      if (this.appRef) {
        this.renderManifestUI(this.appRef, manifest);
        this.syncLiveSceneMetadata(this.appRef);
      }
    },
    onLog: (message, level = 'info') => {
      this.appendLog(message, level);
    },
  });

  /**
   * Registers scene metadata persistence hooks on `app.service.modularKitStateProvider`
   * so the entire Modular Kit state + Agent manifest is saved & restored inside `.babylon` / `.glb` scene metadata.
   */
  public attachToHost(app: any): void {
    this.appRef = app;
    if (!app?.service) return;
    app.service.modularKitStateProvider = {
      exportState: () => this.exportProjectState(app),
      restoreState: (state: ModularKitPersistedState) => this.restoreProjectState(app, state),
      resetState: () => this.resetState(app),
    };
  }

  public exportProjectState(app: any = this.appRef): ModularKitPersistedState | undefined {
    if (!this.heroDNA && this.plan.slots.length === 0) {
      return undefined;
    }

    const manifest =
      this.heroDNA && app
        ? this.runner.rebuildManifest(app, this.heroDNA, this.plan, this.settings, undefined, false)
        : this.runner.getLastManifest();

    const serializableHero = this.heroDNA
      ? (({ referenceSheetDataUrl: _omit, ...rest }) => rest)(this.heroDNA)
      : null;

    return {
      version: 1,
      savedAt: new Date().toISOString(),
      heroDNA: serializableHero,
      settings: {
        ...this.settings,
        selectedModuleTypes: [...this.settings.selectedModuleTypes],
      },
      plan: {
        kitName: this.plan.kitName,
        styleNotes: this.plan.styleNotes,
        materialMode: this.plan.materialMode,
        slots: this.plan.slots.map((s) => ({
          ...s,
          gridFootprint: [...s.gridFootprint] as [number, number],
          targetSize: [...s.targetSize] as [number, number, number],
          sockets: s.sockets.map((sock) => ({
            ...sock,
            position: [...sock.position] as [number, number, number],
          })),
          seamWarnings: s.seamWarnings ? [...s.seamWarnings] : undefined,
        })),
      },
      manifest,
    };
  }

  public restoreProjectState(app: any, state: ModularKitPersistedState | null | undefined): void {
    this.appRef = app;
    if (!state || typeof state !== 'object') return;

    this.settings = {
      ...createDefaultModularKitSettings(),
      ...(state.settings || {}),
      selectedModuleTypes: Array.isArray(state.settings?.selectedModuleTypes)
        ? [...state.settings.selectedModuleTypes]
        : createDefaultModularKitSettings().selectedModuleTypes,
    };

    this.heroDNA = state.heroDNA ? { ...state.heroDNA } : null;
    this.plan = state.plan
      ? {
          kitName: state.plan.kitName || 'Modular Kit',
          styleNotes: state.plan.styleNotes || '',
          materialMode: state.plan.materialMode || this.settings.materialMode,
          slots: Array.isArray(state.plan.slots)
            ? state.plan.slots.map((s) => ({
                ...s,
                // Reset transient in-flight statuses from interrupted saves
                status: s.status === 'generating' || s.status === 'committing' || s.status === 'queued' ? 'planned' : s.status,
              }))
            : [],
        }
      : {
          kitName: 'Modular Kit',
          styleNotes: '',
          materialMode: this.settings.materialMode,
          slots: [],
        };

    // Re-link live Babylon node & material uniqueIds after scene reload
    const scene = app?.service?.scene;
    if (scene && this.heroDNA) {
      const heroRoot = this.runner.findHeroRootNode(app, this.heroDNA);
      if (heroRoot) {
        this.heroDNA.rootNodeUniqueId = heroRoot.uniqueId;
      }
      for (const mEntry of this.heroDNA.materials) {
        const liveMat = scene.materials.find((m: any) => m && m.name === mEntry.name);
        if (liveMat) {
          mEntry.uniqueId = liveMat.uniqueId;
        }
      }
      for (const slot of this.plan.slots) {
        const root = this.runner.findSlotRootNode(app, slot);
        if (root) {
          slot.rootNodeUniqueId = root.uniqueId;
          if (slot.status !== 'done') slot.status = 'done';
        }
      }
    }

    this.runner.setLastManifest(state.manifest || null);
    if (this.heroDNA) {
      this.runner.rebuildManifest(app, this.heroDNA, this.plan, this.settings);
    }

    if (this.isBound) {
      this.syncSettingsToInputs(app);
      this.syncPlanContractToInputs(app);
      this.renderModuleTypePills(app);
      this.renderHeroSummary(app);
      this.renderSlotList(app);
      this.renderSeamSummary(app);
      this.renderManifestUI(app, this.runner.getLastManifest());
      if (this.isActive(app) && this.heroDNA && this.settings.showSocketOverlays) {
        this.runner.refreshOverlaysOnly(app, this.heroDNA, this.plan, true);
      }
    }
  }

  public resetState(app: any = this.appRef): void {
    this.runner.cancelPlanning();
    this.runner.cancel();
    this.runner.refreshOverlaysOnly(app, null, this.plan, false);
    this.runner.setLastManifest(null);
    this.heroDNA = null;
    this.settings = createDefaultModularKitSettings();
    this.plan = {
      kitName: 'Modular Kit',
      styleNotes: '',
      materialMode: this.settings.materialMode,
      slots: [],
    };
    this.expandedRerollSlotIds.clear();
    this.activeRerollSlotIds.clear();
    this.logEntries = [];

    if (app && this.isBound) {
      this.syncSettingsToInputs(app);
      this.syncPlanContractToInputs(app);
      this.renderModuleTypePills(app);
      this.renderHeroSummary(app);
      this.renderSlotList(app);
      this.renderSeamSummary(app);
      this.renderManifestUI(app, null);
    }
  }

  private syncLiveSceneMetadata(app: any): void {
    const scene = app?.service?.scene;
    if (!scene) return;
    const state = this.exportProjectState(app);
    if (!state) return;
    const currentMeta = scene.metadata && typeof scene.metadata === 'object' ? scene.metadata : {};
    const currentMeshEditor =
      currentMeta.meshEditor && typeof currentMeta.meshEditor === 'object' ? currentMeta.meshEditor : {};
    const currentTools =
      currentMeshEditor.tools && typeof currentMeshEditor.tools === 'object' ? currentMeshEditor.tools : {};
    scene.metadata = {
      ...currentMeta,
      meshEditor: {
        ...currentMeshEditor,
        tools: {
          ...currentTools,
          modularKit: state,
        },
      },
    };
  }

  public onOpen(app: any): void {
    this.appRef = app;
    this.ensureBound(app);
    this.refreshProviderBar(app);
    this.syncSettingsToInputs(app);
    this.renderModuleTypePills(app);
    this.renderHeroSummary(app);
    this.renderSlotList(app);
    this.renderSeamSummary(app);
    this.renderManifestUI(app, this.runner.getLastManifest());
    this.syncRunStateUI(app, this.runner.getState());
    if (this.heroDNA && this.settings.showSocketOverlays) {
      this.runner.refreshOverlaysOnly(app, this.heroDNA, this.plan, true);
    }
    app.refreshIcons?.(this.getEl(app, this.dialogId) || undefined);
  }

  public onClose(app: any): void {
    this.runner.refreshOverlaysOnly(app, this.heroDNA, this.plan, false);
  }

  public onMaximize(app: any): void {
    // Delegate to onOpen so Dock-mode activation initializes all pills, summaries, and overlays identically
    this.onOpen(app);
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
  public getHeroDNA(): HeroAssetDNA | null {
    return this.heroDNA;
  }

  public getPlan(): ModularKitPlan {
    return this.plan;
  }

  public getSettings(): ModularKitSettings {
    return { ...this.settings };
  }

  public getRunner(): ModularKitRunner {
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

    // Populate Kit Archetypes
    const archetypeSelect = this.getEl<HTMLSelectElement>(app, 'mkitArchetypeSelect');
    if (archetypeSelect) {
      archetypeSelect.innerHTML = '';
      for (const preset of MODULAR_KIT_ARCHETYPES) {
        const opt = document.createElement('option');
        opt.value = preset.id;
        opt.textContent = preset.label;
        archetypeSelect.appendChild(opt);
      }
      archetypeSelect.value = this.settings.archetype;
      archetypeSelect.addEventListener('change', () => {
        const nextArch = archetypeSelect.value as ModularKitArchetype;
        this.settings.archetype = nextArch;
        const preset = getArchetypePreset(nextArch);
        this.settings.selectedModuleTypes = [...preset.recommendedModules];
        if (this.heroDNA) {
          this.heroDNA.archetype = nextArch;
          this.heroDNA.defaultProfile = preset.defaultProfile;
          this.heroDNA.heroSockets = buildDefaultHeroSockets(
            this.heroDNA.gridPitch,
            this.heroDNA.primaryAxis,
            nextArch,
            preset.defaultProfile
          );
          this.runner.refreshOverlaysOnly(app, this.heroDNA, this.plan, this.settings.showSocketOverlays);
        }
        this.renderModuleTypePills(app);
      });
    }

    // Provider Settings Shortcut
    this.getEl(app, 'btnMkitOpenSettings')?.addEventListener('click', () => {
      app.openSettingsModal?.('ai');
    });

    // Tabs (click + WAI-ARIA keyboard navigation)
    const tabOrder: ModularKitTab[] = ['hero', 'modules', 'export'];
    this.getEl(app, 'mkitTabHero')?.addEventListener('click', () => this.switchTab(app, 'hero'));
    this.getEl(app, 'mkitTabModules')?.addEventListener('click', () => this.switchTab(app, 'modules'));
    this.getEl(app, 'mkitTabExport')?.addEventListener('click', () => this.switchTab(app, 'export'));
    this.getEl(app, 'mkitTabsBar')?.addEventListener('keydown', (e: KeyboardEvent) => {
      const idx = tabOrder.indexOf(this.activeTab);
      let next = -1;
      if (e.key === 'ArrowRight') next = (idx + 1) % tabOrder.length;
      else if (e.key === 'ArrowLeft') next = (idx - 1 + tabOrder.length) % tabOrder.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = tabOrder.length - 1;
      if (next >= 0) {
        e.preventDefault();
        this.switchTab(app, tabOrder[next], true);
      }
    });
    this.getEl(app, 'btnMkitBackToHero')?.addEventListener('click', () => this.switchTab(app, 'hero'));

    // Pick Hero Asset
    this.getEl(app, 'btnMkitPickHero')?.addEventListener('click', () => {
      void this.handlePickHero(app);
    });

    // Material Mode
    const matSelect = this.getEl<HTMLSelectElement>(app, 'mkitMaterialModeSelect');
    matSelect?.addEventListener('change', () => {
      this.settings.materialMode = matSelect.value as ModularMaterialMode;
      this.plan.materialMode = this.settings.materialMode;
    });

    // Grid Pitch & Axis
    const updateGridFromInputs = () => {
      if (!this.heroDNA) return;
      const gx = Number(this.getEl<HTMLInputElement>(app, 'mkitGridX')?.value) || this.heroDNA.gridPitch.x;
      const gy = Number(this.getEl<HTMLInputElement>(app, 'mkitGridY')?.value) || this.heroDNA.gridPitch.y;
      const gz = Number(this.getEl<HTMLInputElement>(app, 'mkitGridZ')?.value) || this.heroDNA.gridPitch.z;
      this.heroDNA.gridPitch.x = Math.max(0.1, Math.round(gx * 1000) / 1000);
      this.heroDNA.gridPitch.y = Math.max(0.1, Math.round(gy * 1000) / 1000);
      this.heroDNA.gridPitch.z = Math.max(0.1, Math.round(gz * 1000) / 1000);
      this.heroDNA.heroSockets = buildDefaultHeroSockets(
        this.heroDNA.gridPitch,
        this.heroDNA.primaryAxis,
        this.heroDNA.archetype,
        this.heroDNA.defaultProfile
      );
      this.runner.refreshOverlaysOnly(app, this.heroDNA, this.plan, this.settings.showSocketOverlays);
    };

    this.getEl(app, 'mkitGridX')?.addEventListener('change', updateGridFromInputs);
    this.getEl(app, 'mkitGridY')?.addEventListener('change', updateGridFromInputs);
    this.getEl(app, 'mkitGridZ')?.addEventListener('change', updateGridFromInputs);

    const snapStepSelect = this.getEl<HTMLSelectElement>(app, 'mkitSnapStepSelect');
    snapStepSelect?.addEventListener('change', () => {
      if (!this.heroDNA) return;
      const step = Number(snapStepSelect.value) || 0;
      this.heroDNA.gridPitch = {
        x: snapDimensionToStep(this.heroDNA.boundsSize[0], step),
        y: snapDimensionToStep(this.heroDNA.boundsSize[1], step),
        z: snapDimensionToStep(this.heroDNA.boundsSize[2], step),
        snapStep: step,
      };
      this.heroDNA.heroSockets = buildDefaultHeroSockets(
        this.heroDNA.gridPitch,
        this.heroDNA.primaryAxis,
        this.heroDNA.archetype,
        this.heroDNA.defaultProfile
      );
      this.syncGridInputs(app);
      this.runner.refreshOverlaysOnly(app, this.heroDNA, this.plan, this.settings.showSocketOverlays);
    });

    const axisSelect = this.getEl<HTMLSelectElement>(app, 'mkitPrimaryAxisSelect');
    axisSelect?.addEventListener('change', () => {
      if (!this.heroDNA) return;
      this.heroDNA.primaryAxis = axisSelect.value === 'Z' ? 'Z' : 'X';
      this.heroDNA.heroSockets = buildDefaultHeroSockets(
        this.heroDNA.gridPitch,
        this.heroDNA.primaryAxis,
        this.heroDNA.archetype,
        this.heroDNA.defaultProfile
      );
      this.runner.refreshOverlaysOnly(app, this.heroDNA, this.plan, this.settings.showSocketOverlays);
    });

    // Extra notes via unified PromptArea
    this.notesPromptArea = PromptArea.fromElement(this.getEl(app, 'mkitExtraNotesPromptArea'), {
      submitMode: 'mod-enter',
      autoRecordHistory: false,
      onChange: (val) => {
        this.settings.extraInstructions = val;
      },
      onSubmit: () => {
        void this.handlePlanKit(app);
      },
      onToast: (msg, type) => app.showToast?.(msg, type),
    });

    // Phase 1 Actions
    this.getEl(app, 'btnMkitPlan')?.addEventListener('click', () => {
      void this.handlePlanKit(app);
    });
    this.getEl(app, 'btnMkitCancelPlan')?.addEventListener('click', () => {
      this.runner.cancelPlanning();
    });
    this.getEl(app, 'btnMkitQuickManual')?.addEventListener('click', () => {
      this.handleQuickManualSlots(app);
    });

    // Tab 2 Contract Inputs
    const kitNameInput = this.getEl<HTMLInputElement>(app, 'mkitKitNameInput');
    kitNameInput?.addEventListener('input', () => {
      this.plan.kitName = kitNameInput.value.trim() || 'Modular Kit';
      const preview = this.getEl(app, 'mkitKitNamePreview');
      if (preview) preview.textContent = this.plan.kitName;
      const exportInput = this.getEl<HTMLInputElement>(app, 'mkitExportFilename');
      if (exportInput) exportInput.value = sanitizeFileSlug(this.plan.kitName, 'modular_kit');
    });

    const styleNotesInput = this.getEl<HTMLTextAreaElement>(app, 'mkitStyleNotesInput');
    styleNotesInput?.addEventListener('input', () => {
      this.plan.styleNotes = styleNotesInput.value;
    });

    // Tab 2 Add Slot & Batch Controls
    this.getEl(app, 'btnMkitAddSlot')?.addEventListener('click', () => {
      this.addManualSlot(app, 'custom');
    });
    this.getEl(app, 'btnMkitGenerate')?.addEventListener('click', () => {
      void this.handleRunBatch(app);
    });
    this.getEl(app, 'btnMkitPause')?.addEventListener('click', () => this.runner.pause());
    this.getEl(app, 'btnMkitResume')?.addEventListener('click', () => this.runner.resume());
    this.getEl(app, 'btnMkitCancel')?.addEventListener('click', () => this.runner.cancel());

    const autoFitCheck = this.getEl<HTMLInputElement>(app, 'mkitAutoFitCheck');
    autoFitCheck?.addEventListener('change', () => {
      this.settings.autoFitToGrid = autoFitCheck.checked;
    });

    const concInput = this.getEl<HTMLInputElement>(app, 'mkitConcurrencyInput');
    concInput?.addEventListener('change', () => {
      this.settings.concurrency = clampConcurrency(Number(concInput.value));
      concInput.value = String(this.settings.concurrency);
    });

    // Tab 3 Layout, Overlays & Export
    this.getEl(app, 'btnMkitLayoutGrid')?.addEventListener('click', () => {
      this.setLayoutMode(app, 'grid');
    });
    this.getEl(app, 'btnMkitLayoutSnap')?.addEventListener('click', () => {
      this.setLayoutMode(app, 'snap_test');
    });

    const overlaysCheck = this.getEl<HTMLInputElement>(app, 'mkitShowOverlaysCheck');
    overlaysCheck?.addEventListener('change', () => {
      this.settings.showSocketOverlays = overlaysCheck.checked;
      this.runner.refreshOverlaysOnly(app, this.heroDNA, this.plan, this.settings.showSocketOverlays);
    });

    this.getEl(app, 'btnMkitAttachHeroSockets')?.addEventListener('click', () => {
      if (!this.heroDNA) {
        app.showToast?.('Pick a Hero Asset first in Tab 1.', 'warning');
        return;
      }
      const synced = this.runner.redetectAndSyncAllSockets(app, this.heroDNA, this.plan, this.settings);
      if (synced > 0) {
        this.renderSlotList(app);
        this.renderSeamSummary(app);
        app.showToast?.(`Detected & aligned Socket_* nodes on ${synced} kit asset(s).`, 'success');
      } else {
        app.showToast?.('Hero Asset node was not found in the scene.', 'error');
      }
    });

    this.getEl(app, 'btnMkitDownloadManifest')?.addEventListener('click', () => {
      this.handleDownloadManifest(app);
    });
    this.getEl(app, 'btnMkitCopyManifest')?.addEventListener('click', () => {
      void this.handleCopyManifest(app);
    });

    this.getEl(app, 'btnMkitExportCombinedGlb')?.addEventListener('click', () => {
      void this.handleExportCombinedGlb(app);
    });
    this.getEl(app, 'btnMkitExportZip')?.addEventListener('click', () => {
      void this.handleExportZip(app);
    });
  }

  private switchTab(app: any, tab: ModularKitTab, focusTab: boolean = false): void {
    this.activeTab = tab;
    const map: Record<ModularKitTab, { btnId: string; paneId: string }> = {
      hero: { btnId: 'mkitTabHero', paneId: 'mkitPaneHero' },
      modules: { btnId: 'mkitTabModules', paneId: 'mkitPaneModules' },
      export: { btnId: 'mkitTabExport', paneId: 'mkitPaneExport' },
    };

    for (const key of Object.keys(map) as ModularKitTab[]) {
      const btn = this.getEl(app, map[key].btnId);
      const pane = this.getEl(app, map[key].paneId);
      const isSelected = key === tab;
      if (btn) {
        btn.classList.toggle('active', isSelected);
        btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        btn.setAttribute('tabindex', isSelected ? '0' : '-1');
        if (isSelected && focusTab) btn.focus();
      }
      if (pane) {
        pane.hidden = !isSelected;
      }
    }

    if (tab === 'export') {
      this.renderSeamSummary(app);
    }
  }

  private refreshProviderBar(app: any): void {
    const aiAgent = app?.service?.aiAgent;
    const dot = this.getEl(app, 'mkitEndpointDot');
    const text = this.getEl(app, 'mkitEndpointText');
    const configured = Boolean(aiAgent?.isAIConfigured?.());
    const cfg = (typeof aiAgent?.getConfig === 'function' ? aiAgent.getConfig() : aiAgent?.config) || {};
    if (dot) {
      dot.classList.toggle('connected', configured);
    }
    if (text) {
      text.textContent = configured
        ? `${cfg.provider || 'AI'} · ${cfg.model || 'Configured'}`
        : 'Configure AI provider in Settings';
    }
  }

  private syncSettingsToInputs(app: any): void {
    const arch = this.getEl<HTMLSelectElement>(app, 'mkitArchetypeSelect');
    if (arch) arch.value = this.settings.archetype;
    const mat = this.getEl<HTMLSelectElement>(app, 'mkitMaterialModeSelect');
    if (mat) mat.value = this.settings.materialMode;
    const autoFit = this.getEl<HTMLInputElement>(app, 'mkitAutoFitCheck');
    if (autoFit) autoFit.checked = this.settings.autoFitToGrid;
    const conc = this.getEl<HTMLInputElement>(app, 'mkitConcurrencyInput');
    if (conc) conc.value = String(this.settings.concurrency);
    const overlays = this.getEl<HTMLInputElement>(app, 'mkitShowOverlaysCheck');
    if (overlays) overlays.checked = this.settings.showSocketOverlays;
    this.syncGridInputs(app);
    this.syncLayoutButtons(app);
  }

  private syncGridInputs(app: any): void {
    if (!this.heroDNA) return;
    const gx = this.getEl<HTMLInputElement>(app, 'mkitGridX');
    const gy = this.getEl<HTMLInputElement>(app, 'mkitGridY');
    const gz = this.getEl<HTMLInputElement>(app, 'mkitGridZ');
    const step = this.getEl<HTMLSelectElement>(app, 'mkitSnapStepSelect');
    const axis = this.getEl<HTMLSelectElement>(app, 'mkitPrimaryAxisSelect');
    if (gx) gx.value = String(this.heroDNA.gridPitch.x);
    if (gy) gy.value = String(this.heroDNA.gridPitch.y);
    if (gz) gz.value = String(this.heroDNA.gridPitch.z);
    if (step) step.value = String(this.heroDNA.gridPitch.snapStep);
    if (axis) axis.value = this.heroDNA.primaryAxis;
  }

  private syncLayoutButtons(app: any): void {
    this.getEl(app, 'btnMkitLayoutGrid')?.classList.toggle('active', this.settings.layoutMode === 'grid');
    this.getEl(app, 'btnMkitLayoutSnap')?.classList.toggle('active', this.settings.layoutMode === 'snap_test');
  }

  private renderModuleTypePills(app: any): void {
    const container = this.getEl(app, 'mkitModuleTypePills');
    if (!container) return;
    container.innerHTML = '';

    for (const entry of MODULAR_MODULE_CATALOG) {
      const selected = this.settings.selectedModuleTypes.includes(entry.type);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mkit-type-pill${selected ? ' active' : ''}`;
      btn.textContent = entry.shortLabel;
      btn.title = `${entry.label}: ${entry.description}`;
      btn.addEventListener('click', () => {
        const idx = this.settings.selectedModuleTypes.indexOf(entry.type);
        if (idx >= 0) {
          this.settings.selectedModuleTypes.splice(idx, 1);
        } else {
          this.settings.selectedModuleTypes.push(entry.type);
        }
        this.renderModuleTypePills(app);
      });
      container.appendChild(btn);
    }

    const countLabel = this.getEl(app, 'mkitSelectedCountLabel');
    if (countLabel) {
      countLabel.textContent = `${this.settings.selectedModuleTypes.length} selected`;
    }
  }

  private async handlePickHero(app: any): Promise<void> {
    const resolved = resolveSelectedHeroRootWithInfo(app, { fallbackToSingleSceneAsset: true });
    if (!resolved) {
      app.showToast?.('Select a 3D mesh or group in the viewport or Scene Objects panel first.', 'warning');
      return;
    }
    const { root, autoPicked } = resolved;

    try {
      const stepVal = Number(this.getEl<HTMLSelectElement>(app, 'mkitSnapStepSelect')?.value) || 0;
      const dna = await analyzeHeroAsset(app, root, {
        archetype: this.settings.archetype,
        snapStep: stepVal,
        captureReferenceSheet: true,
      });
      this.heroDNA = dna;
      this.plan.kitName = `${dna.displayName} Modular Kit`;
      const kitNameEl = this.getEl<HTMLInputElement>(app, 'mkitKitNameInput');
      if (kitNameEl) kitNameEl.value = this.plan.kitName;
      const kitNamePreview = this.getEl(app, 'mkitKitNamePreview');
      if (kitNamePreview) kitNamePreview.textContent = this.plan.kitName;
      const exportName = this.getEl<HTMLInputElement>(app, 'mkitExportFilename');
      if (exportName) exportName.value = sanitizeFileSlug(this.plan.kitName, 'modular_kit');

      this.syncGridInputs(app);
      this.renderHeroSummary(app);
      this.runner.rebuildManifest(app, this.heroDNA, this.plan, this.settings);
      this.runner.refreshOverlaysOnly(app, this.heroDNA, this.plan, this.settings.showSocketOverlays);
      const prefix = autoPicked ? 'Auto-picked only scene asset' : 'Analyzed Hero';
      app.showToast?.(
        `${prefix} "${dna.displayName}" (${dna.gridPitch.x}×${dna.gridPitch.y}×${dna.gridPitch.z}m, ${dna.materials.length} material(s)).`,
        'success'
      );
    } catch (err: any) {
      app.showToast?.(err?.message || 'Failed to analyze selected Hero Asset.', 'error');
    }
  }

  private renderHeroSummary(app: any): void {
    const empty = this.getEl(app, 'mkitHeroEmpty');
    const summary = this.getEl(app, 'mkitHeroSummary');
    if (!empty || !summary) return;

    if (!this.heroDNA) {
      empty.style.display = '';
      summary.style.display = 'none';
      return;
    }

    empty.style.display = 'none';
    summary.style.display = '';

    const nameEl = this.getEl(app, 'mkitHeroName');
    const statsEl = this.getEl(app, 'mkitHeroStats');
    const boundsEl = this.getEl(app, 'mkitHeroBoundsText');
    const thumbEl = this.getEl<HTMLImageElement>(app, 'mkitHeroThumb');
    const swatchesEl = this.getEl(app, 'mkitHeroSwatches');

    if (nameEl) nameEl.textContent = this.heroDNA.displayName;
    if (statsEl) {
      statsEl.textContent = `${this.heroDNA.triangles.toLocaleString()} tris · ${this.heroDNA.meshCount} mesh(es) · ${this.heroDNA.materials.length} mat(s)`;
    }
    if (boundsEl) {
      const [w, h, d] = this.heroDNA.boundsSize;
      boundsEl.textContent = `Measured: ${w} × ${h} × ${d} m · ${this.heroDNA.heroSockets.length} sockets`;
    }
    if (thumbEl) {
      if (this.heroDNA.referenceSheetDataUrl) {
        thumbEl.src = this.heroDNA.referenceSheetDataUrl;
        thumbEl.style.display = '';
      } else {
        thumbEl.style.display = 'none';
      }
    }
    if (swatchesEl) {
      swatchesEl.innerHTML = '';
      for (const m of this.heroDNA.materials.slice(0, 8)) {
        const chip = document.createElement('span');
        chip.className = 'mkit-mat-chip';
        chip.title = `[${m.index}] ${m.name} (roughness ${m.roughness}, metallic ${m.metallic})`;
        const dot = document.createElement('span');
        dot.className = 'mkit-mat-dot';
        dot.style.backgroundColor = m.albedoHex;
        const lbl = document.createElement('span');
        lbl.textContent = m.name.slice(0, 14);
        chip.appendChild(dot);
        chip.appendChild(lbl);
        swatchesEl.appendChild(chip);
      }
    }
  }

  private async handlePlanKit(app: any): Promise<void> {
    this.notesPromptArea?.stopVoiceRecording();
    const notesVal = this.notesPromptArea?.getValue().trim() || '';
    const notesImages = this.notesPromptArea?.getImages() ?? [];
    if (notesVal || notesImages.length > 0) {
      void this.notesPromptArea?.recordHistory(notesVal, notesImages);
    }
    if (!this.heroDNA) {
      await this.handlePickHero(app);
      if (!this.heroDNA) return;
    }

    try {
      const planned = await this.runner.planModularKit(app, this.heroDNA, this.settings);
      this.plan = planned;
      this.syncPlanContractToInputs(app);
      this.renderSlotList(app);
      this.switchTab(app, 'modules');
      app.showToast?.(`Planned "${planned.kitName}" with ${planned.slots.length} module(s).`, 'success');
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        app.showToast?.(err?.message || 'Modular Kit planning failed.', 'error');
      }
    }
  }

  private handleQuickManualSlots(app: any): void {
    if (!this.heroDNA) {
      app.showToast?.('Pick a Hero Asset first so grid dimensions and sockets can be computed.', 'warning');
      return;
    }

    const types = this.settings.selectedModuleTypes.length > 0
      ? this.settings.selectedModuleTypes
      : (['corner_outer_90', 't_junction', 'doorway_arch', 'damaged_variant'] as ModularKitModuleType[]);

    const usedNames = new Set<string>();
    this.plan = {
      kitName: `${this.heroDNA.displayName} Modular Kit`,
      styleNotes: `Grid-locked modular kit derived from ${this.heroDNA.displayName} (${this.heroDNA.gridPitch.x}x${this.heroDNA.gridPitch.y}x${this.heroDNA.gridPitch.z}m).`,
      materialMode: this.settings.materialMode,
      slots: types.map((mType, idx) => {
        const cat = getModuleCatalogEntry(mType);
        const geom = computeDefaultModuleGeometrySpec(this.heroDNA!, mType);
        const nodeName = sanitizeKitNodeName(cat.label, idx, usedNames);
        usedNames.add(nodeName);
        return {
          id: createModularKitId('mod'),
          index: idx,
          name: cat.label,
          nodeName,
          moduleType: mType,
          gridFootprint: geom.gridFootprint,
          targetSize: geom.targetSize,
          sockets: geom.sockets,
          prompt: `Build a snap-compatible ${cat.label} matching "${this.heroDNA!.displayName}" with flush seams at every socket plane (${geom.targetSize.join(' x ')}m).`,
          enabled: true,
          status: 'planned',
        };
      }),
    };

    this.syncPlanContractToInputs(app);
    this.renderSlotList(app);
    this.switchTab(app, 'modules');
  }

  private addManualSlot(app: any, moduleType: ModularKitModuleType): void {
    if (!this.heroDNA) {
      app.showToast?.('Pick a Hero Asset first in Tab 1.', 'warning');
      return;
    }
    const idx = this.plan.slots.length;
    const cat = getModuleCatalogEntry(moduleType);
    const geom = computeDefaultModuleGeometrySpec(this.heroDNA, moduleType);
    const existingNames = new Set(this.plan.slots.map((s) => s.nodeName));
    const nodeName = sanitizeKitNodeName(cat.label, idx, existingNames);

    this.plan.slots.push({
      id: createModularKitId('mod'),
      index: idx,
      name: cat.label,
      nodeName,
      moduleType,
      gridFootprint: geom.gridFootprint,
      targetSize: geom.targetSize,
      sockets: geom.sockets,
      prompt: `Build a modular ${cat.label} matching "${this.heroDNA.displayName}" (${geom.targetSize.join(' x ')}m).`,
      enabled: true,
      status: 'planned',
    });
    this.renderSlotList(app);
  }

  private syncPlanContractToInputs(app: any): void {
    const nameEl = this.getEl<HTMLInputElement>(app, 'mkitKitNameInput');
    const previewEl = this.getEl(app, 'mkitKitNamePreview');
    const notesEl = this.getEl<HTMLTextAreaElement>(app, 'mkitStyleNotesInput');
    const exportEl = this.getEl<HTMLInputElement>(app, 'mkitExportFilename');

    if (nameEl) nameEl.value = this.plan.kitName;
    if (previewEl) previewEl.textContent = this.plan.kitName;
    if (notesEl) notesEl.value = this.plan.styleNotes;
    if (exportEl) exportEl.value = sanitizeFileSlug(this.plan.kitName, 'modular_kit');
  }

  private renderSlotList(app: any): void {
    const listEl = this.getEl(app, 'mkitSlotList');
    const badgeEl = this.getEl(app, 'mkitTabCountBadge');
    if (badgeEl) badgeEl.textContent = String(this.plan.slots.length);
    if (!listEl) return;

    listEl.innerHTML = '';
    if (this.plan.slots.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tool-help-box';
      empty.textContent = 'No modular pieces planned yet. Pick a Hero Asset in Tab 1 and click Plan Modular Kit or Quick.';
      listEl.appendChild(empty);
      return;
    }

    for (const slot of this.plan.slots) {
      const card = document.createElement('div');
      card.className = `mkit-slot-card status-${slot.status}`;

      // Top row: enable checkbox, name input, status pill
      const topRow = document.createElement('div');
      topRow.className = 'tool-row';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = slot.enabled;
      cb.title = 'Include this module in batch generation';
      cb.addEventListener('change', () => {
        slot.enabled = cb.checked;
      });

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'tool-input mkit-slot-name-input';
      nameInput.value = slot.name;
      nameInput.addEventListener('change', () => {
        slot.name = nameInput.value.trim() || slot.name;
      });

      const statusBadge = document.createElement('span');
      statusBadge.className = `mkit-status-badge status-${slot.status}`;
      if (slot.status === 'generating' || slot.status === 'committing') {
        const spinIcon = document.createElement('i');
        spinIcon.className = 'app-icon mkit-spin mkit-badge-spin';
        spinIcon.setAttribute('data-lucide', 'loader-2');
        statusBadge.appendChild(spinIcon);
        const lbl = document.createElement('span');
        lbl.textContent = slot.status;
        statusBadge.appendChild(lbl);
      } else {
        statusBadge.textContent = slot.status;
      }

      topRow.appendChild(cb);
      topRow.appendChild(nameInput);
      topRow.appendChild(statusBadge);
      card.appendChild(topRow);

      // Meta row: target dimensions, sockets, seam status
      const metaRow = document.createElement('div');
      metaRow.className = 'mkit-slot-meta';
      const sockTags = slot.sockets.map((s) => s.direction).join(' ');
      metaRow.textContent = `${slot.targetSize[0]}×${slot.targetSize[1]}×${slot.targetSize[2]}m · Sockets: ${sockTags}${slot.triangles ? ` · ${slot.triangles.toLocaleString()} tris` : ''}`;
      card.appendChild(metaRow);

      if (slot.seamWarnings && slot.seamWarnings.length > 0) {
        const warn = document.createElement('div');
        warn.className = 'mkit-seam-warning';
        warn.textContent = `Seam check: ${slot.seamWarnings[0]}`;
        warn.title = slot.seamWarnings.join('\n');
        card.appendChild(warn);
      }

      if (slot.error) {
        const errEl = document.createElement('div');
        errEl.className = 'mkit-slot-error';
        errEl.textContent = slot.error;
        card.appendChild(errEl);
      }

      // Unified PromptArea for module slot prompt
      const slotPromptArea = new PromptArea({
        historyId: `modular-kit-slot-${slot.id}`,
        value: slot.prompt,
        rows: 2,
        compact: true,
        submitMode: 'none',
        placeholder: 'Describe this modular kit piece...',
        ariaLabel: `Prompt for ${slot.name}`,
        onChange: (val) => {
          slot.prompt = val;
        },
        onToast: (msg, type) => app.showToast?.(msg, type),
      });
      slotPromptArea.textarea.classList.add('mkit-slot-prompt');
      card.appendChild(slotPromptArea.element);

      // Action row
      const actions = document.createElement('div');
      actions.className = 'tool-row mkit-slot-actions';

      const focusBtn = document.createElement('button');
      focusBtn.type = 'button';
      focusBtn.className = 'tool-btn tool-btn-secondary tool-btn-sm';
      focusBtn.textContent = 'Focus';
      focusBtn.disabled = !this.runner.findSlotRootNode(app, slot);
      focusBtn.addEventListener('click', () => this.runner.focusSlot(app, slot));

      const fitBtn = document.createElement('button');
      fitBtn.type = 'button';
      fitBtn.className = 'tool-btn tool-btn-secondary tool-btn-sm';
      fitBtn.textContent = 'Auto-Fit';
      fitBtn.title = 'Fit this module cleanly to its exact target grid bounds';
      fitBtn.disabled = !this.runner.findSlotRootNode(app, slot) || !this.heroDNA;
      fitBtn.addEventListener('click', () => {
        if (this.heroDNA) {
          this.runner.autoFitSlot(app, this.heroDNA, this.plan, slot, this.settings);
        }
      });

      const rerollBtn = document.createElement('button');
      rerollBtn.type = 'button';
      rerollBtn.className = 'tool-btn tool-btn-secondary tool-btn-sm';
      rerollBtn.textContent = 'Re-Roll';
      rerollBtn.addEventListener('click', () => {
        if (this.expandedRerollSlotIds.has(slot.id)) {
          this.expandedRerollSlotIds.delete(slot.id);
        } else {
          this.expandedRerollSlotIds.add(slot.id);
        }
        this.renderSlotList(app);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'tool-btn tool-btn-secondary tool-btn-sm mkit-btn-danger';
      delBtn.textContent = 'Remove';
      delBtn.addEventListener('click', () => {
        this.runner.disposeSlotRootNode(app, slot, true);
        this.plan.slots = this.plan.slots.filter((s) => s.id !== slot.id);
        this.runner.applyLayoutAndOverlays(app, this.heroDNA, this.plan, this.settings);
        this.renderSlotList(app);
        this.renderSeamSummary(app);
      });

      actions.appendChild(focusBtn);
      actions.appendChild(fitBtn);
      actions.appendChild(rerollBtn);
      actions.appendChild(delBtn);
      card.appendChild(actions);

      // Expandable Re-Roll refinement bar
      if (this.expandedRerollSlotIds.has(slot.id)) {
        const rrRow = document.createElement('div');
        rrRow.className = 'tool-row mkit-reroll-row';

        const hintInput = document.createElement('input');
        hintInput.type = 'text';
        hintInput.className = 'tool-input mkit-slot-name-input';
        hintInput.placeholder = 'Optional tweak hint (e.g. widen arch opening)...';
        hintInput.value = slot.refinementHint || '';

        const goBtn = document.createElement('button');
        goBtn.type = 'button';
        goBtn.className = 'tool-btn tool-btn-primary tool-btn-sm';
        goBtn.style.width = 'auto';
        goBtn.textContent = 'Go';
        goBtn.addEventListener('click', async () => {
          if (!this.heroDNA) return;
          this.expandedRerollSlotIds.delete(slot.id);
          this.activeRerollSlotIds.add(slot.id);
          this.syncRunStateUI(app, this.runner.getState());
          try {
            await this.runner.regenerateSingleSlot(
              app,
              this.heroDNA,
              this.plan,
              slot,
              this.settings,
              hintInput.value
            );
          } finally {
            this.activeRerollSlotIds.delete(slot.id);
            this.syncRunStateUI(app, this.runner.getState());
          }
        });

        rrRow.appendChild(hintInput);
        rrRow.appendChild(goBtn);
        card.appendChild(rrRow);
      }

      listEl.appendChild(card);
    }

    app.refreshIcons?.(listEl);
  }

  private async handleRunBatch(app: any): Promise<void> {
    if (!this.heroDNA) {
      app.showToast?.('Pick a Hero Asset first in Tab 1.', 'warning');
      return;
    }
    if (this.plan.slots.length === 0) {
      app.showToast?.('Plan or add at least one module first.', 'warning');
      return;
    }
    try {
      await this.runner.runBatch(app, this.heroDNA, this.plan, this.settings);
      this.renderSeamSummary(app);
    } catch (err: any) {
      app.showToast?.(err?.message || 'Kit batch generation failed.', 'error');
    }
  }

  private setLayoutMode(app: any, mode: 'grid' | 'snap_test'): void {
    this.settings.layoutMode = mode;
    this.syncLayoutButtons(app);
    const res = this.runner.applyLayoutAndOverlays(app, this.heroDNA, this.plan, this.settings);
    this.runner.focusKit(app, this.heroDNA, this.plan);
    this.renderSeamSummary(app, res.snappedPairs);
  }

  private renderSeamSummary(app: any, snappedPairs?: number): void {
    const el = this.getEl(app, 'mkitSeamSummary');
    if (!el) return;

    const built = this.plan.slots.filter((s) => this.runner.findSlotRootNode(app, s));
    if (built.length === 0) {
      el.textContent = 'No modules generated yet. Generate modules in Tab 2 to inspect socket-to-socket alignment.';
      return;
    }

    const withWarnings = built.filter((s) => s.seamWarnings && s.seamWarnings.length > 0).length;
    const clean = built.length - withWarnings;
    const modeText =
      this.settings.layoutMode === 'snap_test'
        ? `Live Snap Test active${typeof snappedPairs === 'number' ? ` (${snappedPairs} snapped socket pair${snappedPairs === 1 ? '' : 's'})` : ''}.`
        : 'Kit Grid (Gallery) layout active.';

    el.textContent = `${modeText} ${built.length} module(s) built: ${clean} flush, ${withWarnings} with seam warning(s).`;
  }

  private handleDownloadManifest(app: any): void {
    try {
      const filename = this.getEl<HTMLInputElement>(app, 'mkitExportFilename')?.value || this.plan.kitName;
      const manifest = this.runner.downloadManifestJson(app, this.heroDNA, this.plan, this.settings, filename);
      app.showToast?.(`Downloaded kit-manifest.json (${manifest.moduleCount} part(s)).`, 'success');
    } catch (err: any) {
      app.showToast?.(err?.message || 'Failed to download kit manifest.', 'error');
    }
  }

  private async handleCopyManifest(app: any): Promise<void> {
    try {
      const manifest = this.runner.rebuildManifest(app, this.heroDNA, this.plan, this.settings);
      if (!manifest) {
        app.showToast?.('Pick a Hero Asset first to build the kit manifest.', 'warning');
        return;
      }
      const json = JSON.stringify(manifest, null, 2);
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json);
        app.showToast?.(`Copied Agent kit-manifest.json (${manifest.moduleCount} part(s)) to clipboard.`, 'success');
      } else {
        app.showToast?.('Clipboard unavailable — use Manifest (.json) download instead.', 'warning');
      }
    } catch (err: any) {
      app.showToast?.(err?.message || 'Failed to copy kit manifest.', 'error');
    }
  }

  private renderManifestUI(app: any, manifest: ModularKitManifest | null): void {
    const badge = this.getEl(app, 'mkitManifestStatusBadge');
    const meta = this.getEl(app, 'mkitManifestMeta');
    const pre = this.getEl(app, 'mkitManifestPreviewPre');
    if (!manifest) {
      if (badge) {
        badge.textContent = 'Not built';
        badge.className = 'mkit-status-badge';
      }
      if (meta) {
        meta.textContent = 'Auto-generated on every build and saved in scene metadata for AI agents & level assembly.';
      }
      if (pre) pre.textContent = 'No manifest generated yet.';
      return;
    }

    if (badge) {
      badge.textContent = `${manifest.moduleCount} parts`;
      badge.className = 'mkit-status-badge status-done';
    }
    if (meta) {
      const g = manifest.grid.pitchMeters;
      meta.textContent = `Grid ${g.x}×${g.y}×${g.z}m · ${manifest.sharedMaterials.length} shared mat(s) · Saved in scene metadata.`;
    }
    if (pre) {
      pre.textContent = JSON.stringify(manifest, null, 2);
    }
  }

  private async handleExportCombinedGlb(app: any): Promise<void> {
    try {
      const filename = this.getEl<HTMLInputElement>(app, 'mkitExportFilename')?.value || this.plan.kitName;
      const count = await this.runner.exportCombinedKitGlb(app, this.heroDNA, this.plan, filename);
      app.showToast?.(`Exported combined Modular Kit GLB (${count} asset(s)).`, 'success');
    } catch (err: any) {
      app.showToast?.(err?.message || 'Combined GLB export failed.', 'error');
    }
  }

  private async handleExportZip(app: any): Promise<void> {
    try {
      const filename = this.getEl<HTMLInputElement>(app, 'mkitExportFilename')?.value || this.plan.kitName;
      const count = await this.runner.exportIndividualKitZip(app, this.heroDNA, this.plan, this.settings, filename);
      app.showToast?.(`Exported Modular Kit ZIP (${count} individual GLB(s) + kit-manifest.json).`, 'success');
    } catch (err: any) {
      app.showToast?.(err?.message || 'Modular Kit ZIP export failed.', 'error');
    }
  }

  private syncRunStateUI(app: any, state: ModularKitRunState): void {
    const isRerolling = this.activeRerollSlotIds.size > 0;
    const isAnyAiActive = state.isPlanning || state.isRunning || isRerolling;

    // Header spinner pill (always visible on the panel regardless of active tab)
    const headerSpinner = this.getEl(app, 'mkitHeaderSpinner');
    const headerSpinnerText = this.getEl(app, 'mkitHeaderSpinnerText');
    if (headerSpinner) {
      headerSpinner.style.display = isAnyAiActive ? 'inline-flex' : 'none';
    }
    if (headerSpinnerText && isAnyAiActive) {
      if (state.isPlanning) {
        headerSpinnerText.textContent = 'Planning...';
      } else if (state.isRunning) {
        headerSpinnerText.textContent = state.isPaused
          ? 'Paused'
          : `${state.completedCount}/${state.totalTargetCount}`;
      } else {
        headerSpinnerText.textContent = 'Re-Rolling...';
      }
    }

    // Tab 1 Plan button spinner & live banner
    const planBtn = this.getEl<HTMLButtonElement>(app, 'btnMkitPlan');
    const planLabel = this.getEl(app, 'mkitPlanBtnLabel');
    const planIdleIcon = this.getEl(app, 'mkitPlanIconIdle');
    const planSpinIcon = this.getEl(app, 'mkitPlanIconSpin');
    const planBanner = this.getEl(app, 'mkitPlanLiveBanner');
    const cancelPlanBtn = this.getEl(app, 'btnMkitCancelPlan');
    if (planBtn) planBtn.disabled = isAnyAiActive;
    if (planLabel) planLabel.textContent = state.isPlanning ? 'Planning...' : 'Plan Modular Kit';
    if (planIdleIcon) planIdleIcon.style.display = state.isPlanning ? 'none' : '';
    if (planSpinIcon) planSpinIcon.style.display = state.isPlanning ? '' : 'none';
    if (planBanner) planBanner.style.display = state.isPlanning ? '' : 'none';
    if (cancelPlanBtn) cancelPlanBtn.style.display = state.isPlanning ? '' : 'none';

    // Tab 2 Generate button spinner & batch controls
    const genBtn = this.getEl<HTMLButtonElement>(app, 'btnMkitGenerate');
    const genIdleIcon = this.getEl(app, 'mkitGenerateIconIdle');
    const genSpinIcon = this.getEl(app, 'mkitGenerateIconSpin');
    const genLabel = this.getEl(app, 'mkitGenerateBtnLabel');
    const pauseBtn = this.getEl(app, 'btnMkitPause');
    const resumeBtn = this.getEl(app, 'btnMkitResume');
    const cancelBtn = this.getEl(app, 'btnMkitCancel');

    if (genBtn) {
      genBtn.style.display = state.isRunning ? 'none' : '';
      genBtn.disabled = state.isPlanning || isRerolling;
    }
    if (genIdleIcon) genIdleIcon.style.display = isRerolling ? 'none' : '';
    if (genSpinIcon) genSpinIcon.style.display = isRerolling ? '' : 'none';
    if (genLabel) genLabel.textContent = isRerolling ? 'Re-Rolling...' : 'Generate Kit';
    if (pauseBtn) pauseBtn.style.display = state.isRunning && !state.isPaused ? '' : 'none';
    if (resumeBtn) resumeBtn.style.display = state.isRunning && state.isPaused ? '' : 'none';
    if (cancelBtn) cancelBtn.style.display = state.isRunning ? '' : 'none';

    const track = this.getEl(app, 'mkitProgressTrack');
    const fill = this.getEl(app, 'mkitProgressFill');
    const liveBanner = this.getEl(app, 'mkitLiveBanner');
    const liveHeadline = this.getEl(app, 'mkitLiveHeadline');

    if (track) track.style.display = isAnyAiActive ? '' : 'none';
    if (fill) {
      const indeterminate = state.isPlanning || isRerolling;
      fill.classList.toggle('indeterminate', indeterminate);
      if (indeterminate) {
        fill.style.width = '40%';
      } else {
        const pct =
          state.totalTargetCount > 0
            ? Math.min(100, Math.round(((state.completedCount + state.failedCount) / state.totalTargetCount) * 100))
            : 0;
        fill.style.width = `${Math.max(8, pct)}%`;
      }
    }

    if (liveBanner) liveBanner.style.display = state.isRunning || isRerolling ? '' : 'none';
    if (liveHeadline && (state.isRunning || isRerolling)) {
      if (state.isRunning) {
        liveHeadline.textContent = state.isPaused
          ? `Paused (${state.completedCount}/${state.totalTargetCount})`
          : `Building ${state.completedCount}/${state.totalTargetCount} (${state.activeWorkers} active)...`;
      } else {
        liveHeadline.textContent = 'Re-rolling module with AI...';
      }
    }

    if ((state.isRunning || isRerolling) && !this.elapsedTimerId) {
      this.batchStartMs = Date.now();
      this.elapsedTimerId = setInterval(() => this.updateElapsedTimer(app), 500);
      this.updateElapsedTimer(app);
    } else if (!state.isRunning && !isRerolling && this.elapsedTimerId) {
      clearInterval(this.elapsedTimerId);
      this.elapsedTimerId = null;
    }

    const dlg = this.getEl(app, this.dialogId);
    if (dlg) {
      dlg.classList.toggle('mkit-ai-busy', isAnyAiActive);
    }
  }

  private updateElapsedTimer(app: any): void {
    const el = this.getEl(app, 'mkitLiveTimer');
    if (!el || !this.batchStartMs) return;
    const secs = Math.max(0, Math.floor((Date.now() - this.batchStartMs) / 1000));
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    el.textContent = `${mins}:${String(rem).padStart(2, '0')}`;
  }

  private appendLog(message: string, level: 'info' | 'success' | 'warning' | 'error'): void {
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    this.logEntries.push({ time, message, level });
    if (this.logEntries.length > 30) {
      this.logEntries.shift();
    }

    if (!this.appRef) return;
    const logBox = this.getEl(this.appRef, 'mkitLogBox');
    if (!logBox) return;
    logBox.style.display = '';
    logBox.innerHTML = '';
    for (const entry of this.logEntries.slice(-8)) {
      const row = document.createElement('div');
      row.className = `mkit-log-line level-${entry.level}`;
      row.textContent = `[${entry.time}] ${entry.message}`;
      logBox.appendChild(row);
    }
    logBox.scrollTop = logBox.scrollHeight;
  }
}
