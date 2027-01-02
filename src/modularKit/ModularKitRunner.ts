import { Color3, Material, Mesh, PBRMaterial, Scene, Texture, TransformNode, Vector3, VertexBuffer } from '@babylonjs/core';
import { AIPolygonBudgetPolicy, getPolygonBudgetPolicy } from '../ai/polygonBudgetPolicy';
import { clampConcurrency } from '../assetPack/AssetPackTypes';
import {
  executeBabylonScriptAndCollect,
  exportNodeRootsAsCombinedGlb,
  exportNodeRootsAsIndividualGlbZip,
  round3,
  runParallelWorkerQueue,
  SerialCommitQueue,
} from '../assetPack/batchPipeline';
import {
  buildModularKitManifest,
  ModularKitManifest,
} from './ModularKitManifest';
import {
  buildModularKitPlannerSystemPrompt,
  buildModularKitPlannerUserPrompt,
  buildModularKitWorkerSystemPrompt,
  buildModularKitWorkerUserPrompt,
  extractBabylonScriptFromReply,
  parseModularKitPlanResponse,
  wrapScriptWithHeroMaterialHelper,
} from './ModularKitPrompts';
import {
  createModularKitId,
  HeroAssetDNA,
  ModularKitPlan,
  ModularKitSettings,
  ModularKitSlot,
} from './ModularKitTypes';
import {
  alignSocketsToGeometry,
  applyKitGridLayout,
  applyLiveSnapAssembly,
  attachSocketNodes,
  autoFitModuleToGrid,
  measureNodeLocalBounds,
  measureNodeWorldBounds,
  readSocketNodes,
  SnapAssemblyEntry,
  SocketOverlayManager,
  validateModuleSeams,
} from './ModularSocketUtils';

export interface ModularKitRunState {
  isPlanning: boolean;
  isRunning: boolean;
  isPaused: boolean;
  isCancelled: boolean;
  activeWorkers: number;
  completedCount: number;
  failedCount: number;
  totalTargetCount: number;
}

export interface ModularKitRunnerCallbacks {
  onStateChange?: (state: ModularKitRunState) => void;
  onSlotUpdate?: (slot: ModularKitSlot) => void;
  onManifestUpdated?: (manifest: ModularKitManifest) => void;
  onLog?: (message: string, level?: 'info' | 'success' | 'warning' | 'error') => void;
}

/**
 * Orchestrates Phase 1 Planning, Phase 2 Hybrid-Parallel Script-First Batch Generation,
 * Socket Node Attachment, 3D Socket Overlays, 1-Click Live Snap Assembly, and GLB/ZIP Export
 * for the AI Modular Kit Expander.
 *
 * Delegates parallel worker queue, serial atomic commit queue, Babylon script execution,
 * and GLB/ZIP serialization to `src/assetPack/batchPipeline.ts` (Single Source of Truth).
 */
export class ModularKitRunner {
  private isPlanning = false;
  private isRunning = false;
  private isPaused = false;
  private isCancelled = false;
  private activeWorkers = 0;
  private completedCount = 0;
  private failedCount = 0;
  private totalTargetCount = 0;

  private plannerAbortController: AbortController | null = null;
  private activeSlotAbortControllers = new Map<string, AbortController>();
  private resumeResolvers: Array<() => void> = [];
  private commitQueue = new SerialCommitQueue();
  private overlayManager = new SocketOverlayManager();
  private lastSnappedSocketKeys = new Set<string>();
  private lastManifest: ModularKitManifest | null = null;

  constructor(private readonly callbacks: ModularKitRunnerCallbacks = {}) {}

  public getLastManifest(): ModularKitManifest | null {
    return this.lastManifest;
  }

  public setLastManifest(manifest: ModularKitManifest | null): void {
    this.lastManifest = manifest;
  }

  /**
   * Rebuilds the canonical Agent-ready `ModularKitManifest` from live scene state and notifies listeners.
   */
  public rebuildManifest(
    app: any,
    heroDNA: HeroAssetDNA | null,
    plan: ModularKitPlan,
    settings: ModularKitSettings,
    fileOverrides?: Map<string, string>,
    notify: boolean = true
  ): ModularKitManifest | null {
    if (!heroDNA) return null;
    const manifest = buildModularKitManifest({
      heroDNA,
      plan,
      settings,
      heroRoot: this.findHeroRootNode(app, heroDNA),
      findSlotRoot: (slot) => this.findSlotRootNode(app, slot),
      fileOverrides,
    });
    this.lastManifest = manifest;
    if (notify) {
      this.callbacks.onManifestUpdated?.(manifest);
    }
    return manifest;
  }

  public getState(): ModularKitRunState {
    return {
      isPlanning: this.isPlanning,
      isRunning: this.isRunning,
      isPaused: this.isPaused,
      isCancelled: this.isCancelled,
      activeWorkers: this.activeWorkers,
      completedCount: this.completedCount,
      failedCount: this.failedCount,
      totalTargetCount: this.totalTargetCount,
    };
  }

  private emitState(): void {
    this.callbacks.onStateChange?.(this.getState());
  }

  private log(message: string, level: 'info' | 'success' | 'warning' | 'error' = 'info'): void {
    this.callbacks.onLog?.(message, level);
  }

  private getModulePolygonBudget(app: any): { maxPolygons: number; policy: AIPolygonBudgetPolicy } {
    const aiAgent = app?.service?.aiAgent;
    const cfg = (typeof aiAgent?.getConfig === 'function' ? aiAgent.getConfig() : aiAgent?.config) || {};
    const rawMax = typeof cfg.maxPolygons === 'number' && Number.isFinite(cfg.maxPolygons) ? cfg.maxPolygons : 20000;
    const maxPolygons = Math.max(500, Math.round(rawMax));
    const policy = getPolygonBudgetPolicy(cfg.polygonBudgetMode);
    return { maxPolygons, policy };
  }

  /**
   * Phase 1: Plans the modular kit modules & construction briefs based on extracted Hero Asset DNA.
   */
  public async planModularKit(
    app: any,
    heroDNA: HeroAssetDNA,
    settings: ModularKitSettings
  ): Promise<ModularKitPlan> {
    const aiAgent = app?.service?.aiAgent;
    if (!aiAgent || !aiAgent.isAIConfigured?.()) {
      throw new Error('No AI provider is configured. Please configure an AI endpoint in Settings.');
    }

    if (settings.selectedModuleTypes.length === 0) {
      throw new Error('Please select at least one modular piece type to generate.');
    }

    this.plannerAbortController?.abort();
    const controller = new AbortController();
    this.plannerAbortController = controller;
    this.isPlanning = true;
    this.emitState();

    try {
      const { maxPolygons, policy } = this.getModulePolygonBudget(app);
      const systemPrompt = buildModularKitPlannerSystemPrompt();
      const userPrompt = buildModularKitPlannerUserPrompt({
        heroDNA,
        materialMode: settings.materialMode,
        selectedModuleTypes: settings.selectedModuleTypes,
        extraInstructions: settings.extraInstructions,
        maxPolygons,
        polygonBudgetMode: policy.mode,
      });

      this.log(
        `Planning ${settings.selectedModuleTypes.length} modular piece(s) from "${heroDNA.displayName}" (${heroDNA.gridPitch.x}x${heroDNA.gridPitch.y}x${heroDNA.gridPitch.z}m)...`,
        'info'
      );

      let rawReply: string;
      if (heroDNA.referenceSheetDataUrl && typeof aiAgent.sendVisionChat === 'function') {
        rawReply = await aiAgent.sendVisionChat(
          systemPrompt,
          userPrompt,
          [heroDNA.referenceSheetDataUrl],
          controller.signal,
          'modular_kit'
        );
      } else {
        rawReply = await aiAgent.sendPlainChat(
          [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          controller.signal,
          'modular_kit'
        );
      }

      const plan = parseModularKitPlanResponse(
        rawReply,
        heroDNA,
        settings.materialMode,
        settings.selectedModuleTypes
      );
      this.log(`Planned "${plan.kitName}" with ${plan.slots.length} snap-compatible module(s).`, 'success');
      return plan;
    } finally {
      if (this.plannerAbortController === controller) {
        this.plannerAbortController = null;
      }
      this.isPlanning = false;
      this.emitState();
    }
  }

  public cancelPlanning(): void {
    this.plannerAbortController?.abort();
    this.plannerAbortController = null;
    this.isPlanning = false;
    this.emitState();
  }

  /**
   * Phase 2: Generates all enabled pending modular pieces in parallel with serial atomic commits.
   */
  public async runBatch(
    app: any,
    heroDNA: HeroAssetDNA,
    plan: ModularKitPlan,
    settings: ModularKitSettings,
    options: { includeCompleted?: boolean } = {}
  ): Promise<void> {
    if (this.isRunning) return;

    const aiAgent = app?.service?.aiAgent;
    if (!aiAgent || !aiAgent.isAIConfigured?.()) {
      throw new Error('No AI provider is configured. Please configure an AI endpoint in Settings.');
    }

    const targets = plan.slots.filter((slot) => {
      if (!slot.enabled) return false;
      if (options.includeCompleted) return true;
      return slot.status !== 'done' || !this.findSlotRootNode(app, slot);
    });

    if (targets.length === 0) {
      this.log('No enabled pending modules to generate.', 'warning');
      return;
    }

    // Ensure Hero Asset has standardized Socket_* TransformNodes attached
    this.attachHeroSockets(app, heroDNA);

    this.isRunning = true;
    this.isPaused = false;
    this.isCancelled = false;
    this.activeWorkers = 0;
    this.completedCount = 0;
    this.failedCount = 0;
    this.totalTargetCount = targets.length;
    this.activeSlotAbortControllers.clear();
    this.emitState();

    for (const slot of targets) {
      slot.status = 'queued';
      slot.error = undefined;
      this.callbacks.onSlotUpdate?.(slot);
    }

    const concurrency = clampConcurrency(settings.concurrency);
    this.log(`Generating ${targets.length} modular piece(s) (max parallel: ${concurrency})...`, 'info');

    try {
      await runParallelWorkerQueue({
        items: targets,
        concurrency,
        isCancelled: () => this.isCancelled,
        isPaused: () => this.isPaused,
        waitWhilePaused: () => this.waitWhilePaused(),
        onWorkerStart: () => {
          this.activeWorkers += 1;
          this.emitState();
        },
        onWorkerEnd: () => {
          this.activeWorkers = Math.max(0, this.activeWorkers - 1);
          this.emitState();
        },
        processItem: async (slot) => {
          await this.processSingleSlot(app, heroDNA, plan, slot, settings);
          if (slot.status === 'done') {
            this.completedCount += 1;
          } else if (slot.status === 'error') {
            this.failedCount += 1;
          }
        },
        onRemainingWhenCancelled: (remaining) => {
          for (const slot of remaining) {
            if (slot.status === 'queued' || slot.status === 'paused') {
              slot.status = 'cancelled';
              this.callbacks.onSlotUpdate?.(slot);
            }
          }
        },
      });
    } finally {
      this.isRunning = false;
      this.isPaused = false;
      this.activeWorkers = 0;
      this.activeSlotAbortControllers.clear();
      this.releasePauseWaiters();
      this.emitState();

      if (this.completedCount > 0) {
        this.applyLayoutAndOverlays(app, heroDNA, plan, settings);
        this.focusKit(app, heroDNA, plan);
        this.log(
          `Kit batch finished: ${this.completedCount} module(s) built${this.failedCount > 0 ? `, ${this.failedCount} failed` : ''}${this.isCancelled ? ' (cancelled)' : ''}.`,
          this.failedCount > 0 ? 'warning' : 'success'
        );
      }
    }
  }

  public pause(): void {
    if (!this.isRunning || this.isPaused) return;
    this.isPaused = true;
    this.log('Batch paused. In-flight modules will finish and commit safely.', 'warning');
    this.emitState();
  }

  public resume(): void {
    if (!this.isRunning || !this.isPaused) return;
    this.isPaused = false;
    this.log('Batch resumed.', 'info');
    this.releasePauseWaiters();
    this.emitState();
  }

  public cancel(): void {
    if (!this.isRunning) return;
    this.isCancelled = true;
    this.isPaused = false;
    for (const controller of this.activeSlotAbortControllers.values()) {
      controller.abort();
    }
    this.activeSlotAbortControllers.clear();
    this.releasePauseWaiters();
    this.log('Batch cancelled. Already built modules remain in the scene.', 'warning');
    this.emitState();
  }

  private waitWhilePaused(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.isPaused || this.isCancelled) {
        resolve();
        return;
      }
      this.resumeResolvers.push(resolve);
    });
  }

  private releasePauseWaiters(): void {
    const resolvers = this.resumeResolvers.splice(0, this.resumeResolvers.length);
    for (const r of resolvers) r();
  }

  /**
   * Re-rolls a single modular piece with an optional refinement hint.
   */
  public async regenerateSingleSlot(
    app: any,
    heroDNA: HeroAssetDNA,
    plan: ModularKitPlan,
    slot: ModularKitSlot,
    settings: ModularKitSettings,
    refinementHint?: string
  ): Promise<void> {
    const aiAgent = app?.service?.aiAgent;
    if (!aiAgent || !aiAgent.isAIConfigured?.()) {
      throw new Error('No AI provider is configured. Please configure an AI endpoint in Settings.');
    }

    slot.refinementHint = refinementHint?.trim() || undefined;
    slot.error = undefined;

    await this.processSingleSlot(app, heroDNA, plan, slot, settings, refinementHint);
    if (slot.status === 'done') {
      this.applyLayoutAndOverlays(app, heroDNA, plan, settings);
      this.focusSlot(app, slot);
    }
  }

  private async processSingleSlot(
    app: any,
    heroDNA: HeroAssetDNA,
    plan: ModularKitPlan,
    slot: ModularKitSlot,
    settings: ModularKitSettings,
    refinementHint?: string
  ): Promise<void> {
    const aiAgent = app.service.aiAgent;
    const controller = new AbortController();
    this.activeSlotAbortControllers.set(slot.id, controller);

    try {
      slot.status = 'generating';
      slot.error = undefined;
      this.callbacks.onSlotUpdate?.(slot);

      const { maxPolygons, policy } = this.getModulePolygonBudget(app);
      const systemPrompt = buildModularKitWorkerSystemPrompt(
        heroDNA,
        settings.materialMode,
        maxPolygons,
        policy.mode
      );
      const userPrompt = buildModularKitWorkerUserPrompt(plan, heroDNA, slot, refinementHint);

      let rawReply: string;
      if (heroDNA.referenceSheetDataUrl && typeof aiAgent.sendVisionChat === 'function') {
        rawReply = await aiAgent.sendVisionChat(
          systemPrompt,
          userPrompt,
          [heroDNA.referenceSheetDataUrl],
          controller.signal,
          'modular_kit'
        );
      } else {
        rawReply = await aiAgent.sendPlainChat(
          [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          controller.signal,
          'modular_kit'
        );
      }

      if (controller.signal.aborted) {
        slot.status = 'cancelled';
        this.callbacks.onSlotUpdate?.(slot);
        return;
      }

      const rawScript = extractBabylonScriptFromReply(rawReply);
      if (!rawScript) {
        throw new Error('AI response did not contain a valid JavaScript code block.');
      }

      const wrappedScript = wrapScriptWithHeroMaterialHelper(rawScript, heroDNA);
      slot.lastScript = rawScript;
      slot.status = 'committing';
      this.callbacks.onSlotUpdate?.(slot);

      await this.commitQueue.enqueue(async () => {
        await this.commitModuleToScene(app, heroDNA, plan, slot, wrappedScript, settings);
      });

      slot.status = 'done';
      this.callbacks.onSlotUpdate?.(slot);
      this.log(
        `Built "${slot.name}" (${(slot.triangles || 0).toLocaleString()} tris${slot.seamWarnings && slot.seamWarnings.length > 0 ? `, ${slot.seamWarnings.length} seam warning(s)` : ', seams OK'}).`,
        slot.seamWarnings && slot.seamWarnings.length > 0 ? 'warning' : 'success'
      );
    } catch (err: any) {
      if (controller.signal.aborted || err?.name === 'AbortError') {
        slot.status = 'cancelled';
        slot.error = undefined;
      } else {
        slot.status = 'error';
        slot.error = err?.message || String(err);
        this.log(`Failed "${slot.name}": ${slot.error}`, 'error');
      }
      this.callbacks.onSlotUpdate?.(slot);
    } finally {
      this.activeSlotAbortControllers.delete(slot.id);
    }
  }

  private async commitModuleToScene(
    app: any,
    heroDNA: HeroAssetDNA,
    plan: ModularKitPlan,
    slot: ModularKitSlot,
    wrappedScript: string,
    settings: ModularKitSettings
  ): Promise<void> {
    const service = app.service;
    const scene: Scene = service.scene;
    const { maxPolygons } = this.getModulePolygonBudget(app);

    // Dispose any previous version of this module slot
    this.disposeSlotRootNode(app, slot, false);

    const { newMeshes, newTransformNodes } = await executeBabylonScriptAndCollect(app, {
      description: `Modular Kit [${plan.kitName}]: ${slot.name}`,
      code: wrappedScript,
      maxPolygonsOverride: maxPolygons,
    });

    // Wrap top-level created nodes under a canonical Kit root TransformNode
    const rootNode = new TransformNode(slot.nodeName, scene);
    rootNode.metadata = {
      isModularKitRoot: true,
      modularKitSlotId: slot.id,
      moduleType: slot.moduleType,
    };

    const newSet = new Set<any>([...newMeshes, ...newTransformNodes]);
    for (const tn of newTransformNodes) {
      if (!tn.parent || !newSet.has(tn.parent)) {
        tn.setParent(rootNode);
      }
    }
    for (const m of newMeshes) {
      if (!m.parent || !newSet.has(m.parent)) {
        m.setParent(rootNode);
      }
    }

    // Normalize local pivot: ground bottom to Y = 0.
    // IMPORTANT: Only center X/Z for symmetric modules — NEVER shift asymmetric pieces
    // (90° corners, T-junctions, end caps) away from their (0, 0) grid intersection origin!
    const isAsymmetricModule =
      slot.moduleType === 'corner_outer_90' ||
      slot.moduleType === 'corner_inner_90' ||
      slot.moduleType === 't_junction' ||
      slot.moduleType === 'end_cap';

    const localBounds = measureNodeLocalBounds(rootNode, service);
    if (localBounds) {
      const centerX = isAsymmetricModule ? 0 : (localBounds.minX + localBounds.maxX) / 2;
      const minY = localBounds.minY;
      const centerZ = isAsymmetricModule ? 0 : (localBounds.minZ + localBounds.maxZ) / 2;
      for (const child of rootNode.getChildren(undefined, true)) {
        if (child instanceof Mesh || child instanceof TransformNode) {
          child.position.x -= centerX;
          child.position.y -= minY;
          child.position.z -= centerZ;
          child.computeWorldMatrix(true);
        }
      }
    }

    // Enforce live Hero shared materials (preventing stray flat-white materials) and match UV / vertex-color tint
    this.enforceAndHarmonizeSharedMaterials(scene, newMeshes, heroDNA, settings.materialMode);

    // Optional Auto-Fit to exact grid dimensions
    if (settings.autoFitToGrid) {
      autoFitModuleToGrid(rootNode, slot, service);
    }

    // Detect & snap every socket flush onto the actual built mesh end-faces (zero floating sockets!)
    slot.sockets = alignSocketsToGeometry(rootNode, slot.sockets, heroDNA, service);

    // Attach standardized Socket_* TransformNodes
    attachSocketNodes(scene, rootNode, slot.sockets);

    // Measure stats & validate seams
    let totalTriangles = 0;
    for (const m of newMeshes) {
      if (typeof service.getMeshTriangleCount === 'function') {
        totalTriangles += service.getMeshTriangleCount(m);
      } else {
        const idx = m.getTotalIndices();
        totalTriangles += idx > 0 ? Math.floor(idx / 3) : Math.floor(m.getTotalVertices() / 3);
      }
    }

    const validation = validateModuleSeams(rootNode, slot, heroDNA, service);
    slot.rootNodeUniqueId = rootNode.uniqueId;
    slot.triangles = totalTriangles;
    slot.meshCount = newMeshes.length;
    slot.boundsSize = validation.actualSize;
    slot.seamWarnings = validation.warnings;

    // Apply layout & refresh socket overlays + manifest + outliner
    this.applyLayoutAndOverlays(app, heroDNA, plan, settings);
    this.rebuildManifest(app, heroDNA, plan, settings);
    app.service?.setDocumentDirty?.(true);
    app.refreshOutliner?.();
  }

  /**
   * Finds the Hero Asset root node in the current scene (by uniqueId, with fallback to rootNodeName after reload).
   */
  public findHeroRootNode(app: any, heroDNA: HeroAssetDNA | null): TransformNode | Mesh | null {
    if (!heroDNA) return null;
    const scene: Scene | undefined = app?.service?.scene;
    if (!scene) return null;

    const tnById = scene.transformNodes.find((n) => !n.isDisposed() && n.uniqueId === heroDNA.rootNodeUniqueId);
    if (tnById) return tnById;
    const meshById = scene.meshes.find((m) => !m.isDisposed() && m.uniqueId === heroDNA.rootNodeUniqueId);
    if (meshById instanceof Mesh) return meshById;

    // Fallback by exact node name (important after reloading a saved scene where Babylon reassigns uniqueIds)
    if (heroDNA.rootNodeName) {
      const tnByName = scene.transformNodes.find((n) => !n.isDisposed() && n.name === heroDNA.rootNodeName);
      if (tnByName) {
        heroDNA.rootNodeUniqueId = tnByName.uniqueId;
        return tnByName;
      }
      const meshByName = scene.meshes.find((m) => !m.isDisposed() && m.name === heroDNA.rootNodeName);
      if (meshByName instanceof Mesh) {
        heroDNA.rootNodeUniqueId = meshByName.uniqueId;
        return meshByName;
      }
    }
    return null;
  }

  /**
   * Finds the committed root TransformNode for a modular kit slot (by uniqueId, metadata, or nodeName).
   */
  public findSlotRootNode(app: any, slot: ModularKitSlot): TransformNode | null {
    const scene: Scene | undefined = app?.service?.scene;
    if (!scene) return null;
    if (slot.rootNodeUniqueId !== undefined) {
      const byId = scene.transformNodes.find((tn) => !tn.isDisposed() && tn.uniqueId === slot.rootNodeUniqueId);
      if (byId) return byId;
    }
    const byMeta = scene.transformNodes.find(
      (tn) => !tn.isDisposed() && (tn as any).metadata?.isModularKitRoot && (tn as any).metadata?.modularKitSlotId === slot.id
    );
    if (byMeta) {
      slot.rootNodeUniqueId = byMeta.uniqueId;
      return byMeta;
    }
    if (slot.nodeName) {
      const byName = scene.transformNodes.find((tn) => !tn.isDisposed() && tn.name === slot.nodeName);
      if (byName) {
        slot.rootNodeUniqueId = byName.uniqueId;
        return byName;
      }
    }
    return null;
  }

  /**
   * Enforces Hero shared material binding (preventing stray untextured white materials in shared modes)
   * and harmonizes world-space UV density & vertex-color tints so generated modules match the Hero Wall seamlessly.
   */
  private enforceAndHarmonizeSharedMaterials(
    scene: Scene,
    meshes: Mesh[],
    heroDNA: HeroAssetDNA,
    materialMode: ModularKitSettings['materialMode']
  ): void {
    if (!heroDNA.materials.length) return;

    // Resolve live Babylon Material instances from the scene for every HeroMaterialEntry
    const liveHeroMaterials: Array<{ entry: HeroAssetDNA['materials'][number]; mat: Material }> = [];
    const liveHeroMatSet = new Set<Material>();
    for (const entry of heroDNA.materials) {
      const found =
        scene.materials.find((m) => m && m.uniqueId === entry.uniqueId) ||
        scene.materials.find((m) => m && m.name === entry.name) ||
        null;
      if (found) {
        entry.uniqueId = found.uniqueId;
        liveHeroMaterials.push({ entry, mat: found });
        liveHeroMatSet.add(found);
      }
    }

    if (liveHeroMaterials.length === 0) return;

    const primaryHero = liveHeroMaterials[0];
    const pickBestHeroMaterial = (meshName: string, currentMatName: string): { entry: HeroAssetDNA['materials'][number]; mat: Material } => {
      const hint = `${meshName} ${currentMatName}`.toLowerCase();
      for (const candidate of liveHeroMaterials) {
        const refText = `${candidate.entry.name} ${candidate.entry.meshNames.join(' ')}`.toLowerCase();
        if (
          (hint.includes('mortar') && refText.includes('mortar')) ||
          (hint.includes('cornice') && refText.includes('cornice')) ||
          (hint.includes('trim') && (refText.includes('trim') || refText.includes('belt') || refText.includes('cornice'))) ||
          (hint.includes('iron') && refText.includes('iron')) ||
          (hint.includes('foundation') && refText.includes('foundation')) ||
          (hint.includes('plinth') && (refText.includes('foundation') || refText.includes('plinth')))
        ) {
          return candidate;
        }
      }
      return primaryHero;
    };

    const isAccentMaterialName = (matName: string, meshName: string): boolean => {
      // Split CamelCase & underscores so names like "OakDoorWoodMat" or "TorchFlame" match cleanly
      const text = `${matName} ${meshName}`
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[_-]+/g, ' ')
        .toLowerCase();
      return /\b(door|wood|wooden|oak|plank|timber|grate|portcullis|torch|flame|glow|emissive|lantern|crystal|glass|banner|cloth|moss|vine|gold|brass|bronze|rubble|debris|chain|hinge)\b/.test(
        text
      );
    };

    const isNearWhiteUntextured = (mat: Material | null): boolean => {
      if (!mat) return true;
      if (mat instanceof PBRMaterial) {
        const hasTex = Boolean(mat.albedoTexture);
        const c = mat.albedoColor;
        if (!hasTex && (!c || (c.r > 0.85 && c.g > 0.85 && c.b > 0.85))) return true;
      }
      return false;
    };

    const strayMaterialsToDispose = new Set<Material>();

    for (const mesh of meshes) {
      if (!mesh || mesh.isDisposed()) continue;

      let assignedHero: { entry: HeroAssetDNA['materials'][number]; mat: Material } | null = null;

      if (mesh.material && liveHeroMatSet.has(mesh.material)) {
        assignedHero = liveHeroMaterials.find((item) => item.mat === mesh.material) || null;
      } else if (materialMode === 'shared_strict') {
        const stray = mesh.material;
        assignedHero = pickBestHeroMaterial(mesh.name || '', stray?.name || '');
        mesh.material = assignedHero.mat;
        if (stray && !liveHeroMatSet.has(stray)) strayMaterialsToDispose.add(stray);
      } else if (materialMode === 'shared_with_accents') {
        const stray = mesh.material;
        const keepAsAccent = stray && isAccentMaterialName(stray.name || '', mesh.name || '') && !isNearWhiteUntextured(stray);
        if (!keepAsAccent) {
          assignedHero = pickBestHeroMaterial(mesh.name || '', stray?.name || '');
          mesh.material = assignedHero.mat;
          if (stray && !liveHeroMatSet.has(stray)) strayMaterialsToDispose.add(stray);
        }
      }

      if (!assignedHero) continue;

      const heroEntry = assignedHero.entry;
      const heroMat = assignedHero.mat;

      if (heroEntry.hasTextures && heroEntry.uvScalePerMeter && heroEntry.uvScalePerMeter > 0) {
        let canTile = true;
        if (heroMat instanceof PBRMaterial && heroMat.albedoTexture instanceof Texture) {
          const tex = heroMat.albedoTexture;
          if (tex.wrapU === Texture.CLAMP_ADDRESSMODE && tex.wrapV === Texture.CLAMP_ADDRESSMODE) {
            canTile = false;
          } else {
            tex.wrapU = Texture.WRAP_ADDRESSMODE;
            tex.wrapV = Texture.WRAP_ADDRESSMODE;
          }
        }
        if (canTile) {
          applyWorldSpaceTriplanarUV(mesh, heroEntry.uvScalePerMeter);
        }
      }

      if (heroEntry.hasVertexColors && heroEntry.averageVertexColorHex) {
        const hasColoredBuffer = hasNonWhiteVertexColors(mesh);
        if (!hasColoredBuffer) {
          const vertCount = mesh.getTotalVertices();
          if (vertCount > 0) {
            const col = Color3.FromHexString(heroEntry.averageVertexColorHex);
            const colors = new Float32Array(vertCount * 4);
            for (let i = 0; i < vertCount; i += 1) {
              colors[i * 4] = col.r;
              colors[i * 4 + 1] = col.g;
              colors[i * 4 + 2] = col.b;
              colors[i * 4 + 3] = 1.0;
            }
            mesh.setVerticesData(VertexBuffer.ColorKind, colors, false);
            mesh.useVertexColors = true;
          }
        }
      }
    }

    for (const stray of strayMaterialsToDispose) {
      const stillUsed = scene.meshes.some((m) => !m.isDisposed() && m.material === stray);
      if (!stillUsed) {
        try {
          stray.dispose(false, false);
        } catch {
          // Ignore disposal errors
        }
      }
    }
  }

  /**
   * Attaches standardized Socket_* TransformNodes directly onto the Hero Asset (aligned flush to Hero geometry).
   */
  public attachHeroSockets(app: any, heroDNA: HeroAssetDNA): boolean {
    const scene: Scene | undefined = app?.service?.scene;
    const heroRoot = this.findHeroRootNode(app, heroDNA);
    if (!scene || !heroRoot) return false;
    heroDNA.heroSockets = alignSocketsToGeometry(heroRoot, heroDNA.heroSockets, heroDNA, app.service);
    attachSocketNodes(scene, heroRoot, heroDNA.heroSockets);
    return true;
  }

  /**
   * Adopts any existing `Kit_*` / socket-bearing root TransformNodes already present in a reloaded scene
   * into `plan.slots` so Live Snap Test and Detect & Sync Sockets work immediately on saved scenes.
   */
  public adoptExistingSceneKitModules(app: any, heroDNA: HeroAssetDNA | null, plan: ModularKitPlan): number {
    const scene: Scene | undefined = app?.service?.scene;
    if (!scene || !heroDNA) return 0;

    const heroRoot = this.findHeroRootNode(app, heroDNA);
    const knownIds = new Set<number>();
    if (heroRoot) knownIds.add(heroRoot.uniqueId);
    for (const s of plan.slots) {
      const r = this.findSlotRootNode(app, s);
      if (r) knownIds.add(r.uniqueId);
    }

    let adopted = 0;
    for (const tn of scene.transformNodes) {
      if (tn.isDisposed() || tn.parent || knownIds.has(tn.uniqueId)) continue;
      if (app.service?.isEditorHelper?.(tn)) continue;
      const isKitMeta = Boolean((tn as any).metadata?.isModularKitRoot);
      const isKitName = /^Kit_\d+_/i.test(tn.name || '');
      const existingSockets = readSocketNodes(tn);
      if (!isKitMeta && !isKitName && existingSockets.length === 0) continue;
      if (tn.getChildMeshes(false).length === 0) continue;

      const local = measureNodeLocalBounds(tn, app.service);
      const targetSize: [number, number, number] = local
        ? [
            Math.max(0.1, round3(local.maxX - local.minX)),
            Math.max(0.1, round3(local.maxY - local.minY)),
            Math.max(0.1, round3(local.maxZ - local.minZ)),
          ]
        : [heroDNA.gridPitch.x, heroDNA.gridPitch.y, heroDNA.gridPitch.z];

      const inferredSockets =
        existingSockets.length > 0
          ? existingSockets
          : heroDNA.heroSockets.map((s) => ({ ...s, position: [...s.position] as [number, number, number] }));

      const alignedSockets = alignSocketsToGeometry(tn, inferredSockets, heroDNA, app.service);
      attachSocketNodes(scene, tn, alignedSockets);

      const cleanName = (tn.name || 'Kit Module').replace(/^Kit_\d+_/i, '').replace(/[_-]+/g, ' ').trim() || 'Kit Module';
      const inferredType =
        (tn as any).metadata?.moduleType ||
        (alignedSockets.length === 3
          ? 't_junction'
          : alignedSockets.length === 4
          ? 'cross_junction'
          : alignedSockets.length === 1
          ? 'end_cap'
          : /corner/i.test(tn.name)
          ? 'corner_outer_90'
          : /arch|door/i.test(tn.name)
          ? 'doorway_arch'
          : /breach|ruin|damag/i.test(tn.name)
          ? 'damaged_variant'
          : 'custom');

      plan.slots.push({
        id: createModularKitId('mod'),
        index: plan.slots.length,
        name: cleanName,
        nodeName: tn.name,
        moduleType: inferredType,
        gridFootprint: [1, 1],
        targetSize,
        sockets: alignedSockets,
        prompt: `Existing scene module "${cleanName}".`,
        enabled: true,
        status: 'done',
        boundsSize: targetSize,
        rootNodeUniqueId: tn.uniqueId,
      });
      knownIds.add(tn.uniqueId);
      adopted += 1;
    }

    return adopted;
  }

  /**
   * Re-detects and snaps all Socket_* TransformNodes on the Hero Asset and every generated module
   * directly onto their actual mesh end-faces, then re-validates seams and updates layout/overlays.
   */
  public redetectAndSyncAllSockets(
    app: any,
    heroDNA: HeroAssetDNA | null,
    plan: ModularKitPlan,
    settings: ModularKitSettings
  ): number {
    const scene: Scene | undefined = app?.service?.scene;
    if (!scene || !heroDNA) return 0;

    this.adoptExistingSceneKitModules(app, heroDNA, plan);

    let syncedCount = 0;
    if (this.attachHeroSockets(app, heroDNA)) {
      syncedCount += 1;
    }

    for (const slot of plan.slots) {
      const rootNode = this.findSlotRootNode(app, slot);
      if (!rootNode) continue;
      slot.sockets = alignSocketsToGeometry(rootNode, slot.sockets, heroDNA, app.service);
      attachSocketNodes(scene, rootNode, slot.sockets);
      const validation = validateModuleSeams(rootNode, slot, heroDNA, app.service);
      slot.boundsSize = validation.actualSize;
      slot.seamWarnings = validation.warnings;
      this.callbacks.onSlotUpdate?.(slot);
      syncedCount += 1;
    }

    this.applyLayoutAndOverlays(app, heroDNA, plan, settings);
    this.rebuildManifest(app, heroDNA, plan, settings);
    app.refreshOutliner?.();
    return syncedCount;
  }

  /**
   * Applies the active layout mode ('grid' gallery or 'snap_test' live assembly) and refreshes 3D socket overlays.
   */
  public applyLayoutAndOverlays(
    app: any,
    heroDNA: HeroAssetDNA | null,
    plan: ModularKitPlan,
    settings: ModularKitSettings
  ): { placedCount: number; snappedPairs: number } {
    const scene: Scene | undefined = app?.service?.scene;
    if (!scene || !heroDNA) {
      this.overlayManager.dispose();
      return { placedCount: 0, snappedPairs: 0 };
    }

    // Adopt any existing scene Kit_* modules (e.g. after reloading a saved scene)
    this.adoptExistingSceneKitModules(app, heroDNA, plan);

    const entries: SnapAssemblyEntry[] = [];
    const overlayInputs: Array<{
      id: string;
      rootNode: TransformNode | Mesh;
      sockets: ModularKitSlot['sockets'];
      hasWarnings?: boolean;
    }> = [];

    const heroRoot = this.findHeroRootNode(app, heroDNA);
    if (heroRoot) {
      entries.push({
        id: 'hero',
        label: heroDNA.displayName,
        rootNode: heroRoot,
        sockets: heroDNA.heroSockets,
        gridFootprint: [1, 1],
        isHero: true,
      });
      overlayInputs.push({
        id: 'hero',
        rootNode: heroRoot,
        sockets: heroDNA.heroSockets,
      });
    }

    for (const slot of plan.slots) {
      const rootNode = this.findSlotRootNode(app, slot);
      if (!rootNode) continue;
      entries.push({
        id: slot.id,
        label: slot.name,
        rootNode,
        sockets: slot.sockets,
        gridFootprint: slot.gridFootprint,
      });
      overlayInputs.push({
        id: slot.id,
        rootNode,
        sockets: slot.sockets,
        hasWarnings: Boolean(slot.seamWarnings && slot.seamWarnings.length > 0),
      });
    }

    this.lastSnappedSocketKeys.clear();
    let placedCount = entries.length;
    let snappedPairs = 0;

    if (settings.layoutMode === 'snap_test') {
      // Ensure sockets are flush on actual mesh end-faces before welding Socket-to-Socket
      if (heroRoot) {
        heroDNA.heroSockets = alignSocketsToGeometry(heroRoot, heroDNA.heroSockets, heroDNA, app.service);
        attachSocketNodes(scene, heroRoot, heroDNA.heroSockets);
        const heroEntry = entries.find((e) => e.isHero);
        if (heroEntry) heroEntry.sockets = heroDNA.heroSockets;
        const heroOverlay = overlayInputs.find((o) => o.id === 'hero');
        if (heroOverlay) heroOverlay.sockets = heroDNA.heroSockets;
      }
      for (const slot of plan.slots) {
        const rootNode = this.findSlotRootNode(app, slot);
        if (!rootNode) continue;
        slot.sockets = alignSocketsToGeometry(rootNode, slot.sockets, heroDNA, app.service);
        attachSocketNodes(scene, rootNode, slot.sockets);
        const validation = validateModuleSeams(rootNode, slot, heroDNA, app.service);
        slot.boundsSize = validation.actualSize;
        slot.seamWarnings = validation.warnings;
        const e = entries.find((item) => item.id === slot.id);
        if (e) e.sockets = slot.sockets;
        const o = overlayInputs.find((item) => item.id === slot.id);
        if (o) {
          o.sockets = slot.sockets;
          o.hasWarnings = validation.warnings.length > 0;
        }
      }

      const result = applyLiveSnapAssembly(entries, heroDNA.gridPitch, [0, 0], app.service);
      this.lastSnappedSocketKeys = result.snappedSocketKeys;
      placedCount = result.placedIds.length;
      snappedPairs = Math.floor(result.snappedSocketKeys.size / 2);
    } else {
      applyKitGridLayout(entries, heroDNA.gridPitch, settings.galleryPadding, [0, 0]);
    }

    // Record placed positions back onto slots
    for (const slot of plan.slots) {
      const rootNode = this.findSlotRootNode(app, slot);
      if (!rootNode) continue;
      slot.placedPosition = [round3(rootNode.position.x), round3(rootNode.position.y), round3(rootNode.position.z)];
      slot.placedRotationY = round3(rootNode.rotation.y);
    }

    this.overlayManager.refresh(scene, overlayInputs, settings.showSocketOverlays, this.lastSnappedSocketKeys);
    this.rebuildManifest(app, heroDNA, plan, settings);
    return { placedCount, snappedPairs };
  }

  public refreshOverlaysOnly(
    app: any,
    heroDNA: HeroAssetDNA | null,
    plan: ModularKitPlan,
    visible: boolean
  ): void {
    const scene: Scene | undefined = app?.service?.scene;
    if (!scene || !heroDNA || !visible) {
      this.overlayManager.dispose();
      return;
    }

    const overlayInputs: Array<{
      id: string;
      rootNode: TransformNode | Mesh;
      sockets: ModularKitSlot['sockets'];
      hasWarnings?: boolean;
    }> = [];

    const heroRoot = this.findHeroRootNode(app, heroDNA);
    if (heroRoot) {
      overlayInputs.push({ id: 'hero', rootNode: heroRoot, sockets: heroDNA.heroSockets });
    }
    for (const slot of plan.slots) {
      const rootNode = this.findSlotRootNode(app, slot);
      if (!rootNode) continue;
      overlayInputs.push({
        id: slot.id,
        rootNode,
        sockets: slot.sockets,
        hasWarnings: Boolean(slot.seamWarnings && slot.seamWarnings.length > 0),
      });
    }

    this.overlayManager.refresh(scene, overlayInputs, visible, this.lastSnappedSocketKeys);
  }

  public autoFitSlot(app: any, heroDNA: HeroAssetDNA, plan: ModularKitPlan, slot: ModularKitSlot, settings: ModularKitSettings): void {
    const rootNode = this.findSlotRootNode(app, slot);
    if (!rootNode) return;
    autoFitModuleToGrid(rootNode, slot, app.service);
    slot.sockets = alignSocketsToGeometry(rootNode, slot.sockets, heroDNA, app.service);
    attachSocketNodes(app.service.scene, rootNode, slot.sockets);
    const validation = validateModuleSeams(rootNode, slot, heroDNA, app.service);
    slot.boundsSize = validation.actualSize;
    slot.seamWarnings = validation.warnings;
    this.applyLayoutAndOverlays(app, heroDNA, plan, settings);
    this.callbacks.onSlotUpdate?.(slot);
  }

  public disposeSlotRootNode(app: any, slot: ModularKitSlot, refreshOutliner: boolean = true): void {
    const rootNode = this.findSlotRootNode(app, slot);
    if (!rootNode) return;
    const service = app?.service;
    const childMeshes = rootNode.getChildMeshes(false);
    if (Array.isArray(service?.importedMeshes)) {
      for (const m of childMeshes) {
        const idx = service.importedMeshes.indexOf(m);
        if (idx >= 0) service.importedMeshes.splice(idx, 1);
      }
    }
    rootNode.dispose(false, false);
    slot.rootNodeUniqueId = undefined;
    if (refreshOutliner) {
      app.refreshOutliner?.();
    }
  }

  public focusSlot(app: any, slot: ModularKitSlot): void {
    const rootNode = this.findSlotRootNode(app, slot);
    if (rootNode) {
      app?.service?.focusOnTarget?.(rootNode);
    }
  }

  public focusKit(app: any, heroDNA: HeroAssetDNA | null, plan: ModularKitPlan): void {
    const roots: Array<TransformNode | Mesh> = [];
    const heroRoot = this.findHeroRootNode(app, heroDNA);
    if (heroRoot) roots.push(heroRoot);
    for (const s of plan.slots) {
      const r = this.findSlotRootNode(app, s);
      if (r) roots.push(r);
    }
    if (roots.length === 1) {
      app?.service?.focusOnTarget?.(roots[0]);
      return;
    }
    if (roots.length > 1) {
      app?.service?.focusOnAll?.();
    }
  }

  /**
   * Exports Hero + all generated kit modules as a single combined GLB file
   * (with shared materials & embedded Socket_* TransformNodes, excluding 3D overlays).
   */
  public async exportCombinedKitGlb(
    app: any,
    heroDNA: HeroAssetDNA | null,
    plan: ModularKitPlan,
    filenameOverride?: string
  ): Promise<number> {
    const roots: Array<TransformNode | Mesh> = [];
    const heroRoot = this.findHeroRootNode(app, heroDNA);
    if (heroRoot) roots.push(heroRoot);
    for (const slot of plan.slots) {
      const rootNode = this.findSlotRootNode(app, slot);
      if (rootNode) roots.push(rootNode);
    }
    return exportNodeRootsAsCombinedGlb(app, roots, filenameOverride || plan.kitName, 'modular_kit');
  }

  /**
   * Exports Hero + each generated module as individual origin-centered `.glb` files
   * plus the canonical Agent-ready `kit-manifest.json`.
   */
  public async exportIndividualKitZip(
    app: any,
    heroDNA: HeroAssetDNA | null,
    plan: ModularKitPlan,
    settings: ModularKitSettings,
    filenameOverride?: string
  ): Promise<number> {
    const fileOverrides = new Map<string, string>();
    const items: Array<{
      label: string;
      slug: string;
      rootNode: TransformNode | Mesh;
      resetRotationOnExport: boolean;
      buildManifestEntry: (ctx: { file: string; savedPosition: Vector3; savedRotation: Vector3 }) => Record<string, any>;
    }> = [];

    const heroRoot = this.findHeroRootNode(app, heroDNA);
    if (heroRoot && heroDNA) {
      items.push({
        label: heroDNA.displayName,
        slug: `00_hero_${heroDNA.displayName}`,
        rootNode: heroRoot,
        resetRotationOnExport: true,
        buildManifestEntry: ({ file }) => {
          fileOverrides.set('hero', file);
          return { id: 'hero', file };
        },
      });
    }

    for (const slot of plan.slots) {
      const rootNode = this.findSlotRootNode(app, slot);
      if (!rootNode) continue;
      items.push({
        label: slot.name,
        slug: slot.nodeName || slot.name,
        rootNode,
        resetRotationOnExport: true,
        buildManifestEntry: ({ file }) => {
          fileOverrides.set(slot.id, file);
          return { id: slot.id, file };
        },
      });
    }

    return exportNodeRootsAsIndividualGlbZip(app, items, {
      baseNameInput: filenameOverride || plan.kitName,
      fallbackSlug: 'modular_kit',
      zipSuffix: '_kit.zip',
      manifestFilename: 'kit-manifest.json',
      buildManifest: () => {
        const canonical = this.rebuildManifest(app, heroDNA, plan, settings, fileOverrides);
        if (canonical) return canonical as unknown as Record<string, any>;
        return {
          schemaVersion: '1.0',
          generator: 'Mesh Editor AI Modular Kit Expander',
          generatedAt: new Date().toISOString(),
          kitName: plan.kitName,
          modules: [],
        };
      },
    });
  }

  /**
   * Downloads the current canonical Agent-ready `kit-manifest.json` directly as a standalone file.
   */
  public downloadManifestJson(
    app: any,
    heroDNA: HeroAssetDNA | null,
    plan: ModularKitPlan,
    settings: ModularKitSettings,
    filenameOverride?: string
  ): ModularKitManifest {
    const manifest = this.rebuildManifest(app, heroDNA, plan, settings);
    if (!manifest) {
      throw new Error('Pick a Hero Asset and generate or plan modules first.');
    }
    const json = JSON.stringify(manifest, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const base = (filenameOverride || plan.kitName || 'modular_kit')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'modular_kit';
    if (typeof app.triggerDownloadBlob === 'function') {
      app.triggerDownloadBlob(blob, `${base}_kit-manifest.json`);
    }
    return manifest;
  }

  public dispose(): void {
    this.cancelPlanning();
    this.cancel();
    this.overlayManager.dispose();
  }
}

function hasNonWhiteVertexColors(mesh: Mesh): boolean {
  const colors = mesh.getVerticesData(VertexBuffer.ColorKind);
  if (!colors || colors.length < 3) return false;
  const totalVerts = mesh.getTotalVertices();
  const stride = totalVerts > 0 && Math.abs(colors.length / totalVerts - 3) < 0.01 ? 3 : 4;
  const vertCount = Math.floor(colors.length / stride);
  const step = vertCount > 400 ? Math.ceil(vertCount / 400) : 1;
  for (let i = 0; i < vertCount; i += step) {
    if (colors[i * stride] < 0.97 || colors[i * stride + 1] < 0.97 || colors[i * stride + 2] < 0.97) {
      return true;
    }
  }
  return false;
}

function applyWorldSpaceTriplanarUV(mesh: Mesh, scale: number): void {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  const normals = mesh.getVerticesData(VertexBuffer.NormalKind);
  if (!positions || positions.length < 3) return;

  mesh.computeWorldMatrix(true);
  const wm = mesh.getWorldMatrix().m;
  const vertCount = Math.floor(positions.length / 3);
  const uvs = new Float32Array(vertCount * 2);
  const s = Number.isFinite(scale) && scale > 0 ? scale : 0.5;

  for (let i = 0; i < vertCount; i += 1) {
    const lx = positions[i * 3];
    const ly = positions[i * 3 + 1];
    const lz = positions[i * 3 + 2];

    const wx = lx * wm[0] + ly * wm[4] + lz * wm[8] + wm[12];
    const wy = lx * wm[1] + ly * wm[5] + lz * wm[9] + wm[13];
    const wz = lx * wm[2] + ly * wm[6] + lz * wm[10] + wm[14];

    const nx = normals ? Math.abs(normals[i * 3]) : 0;
    const ny = normals ? Math.abs(normals[i * 3 + 1]) : 1;
    const nz = normals ? Math.abs(normals[i * 3 + 2]) : 0;

    if (ny >= nx && ny >= nz) {
      uvs[i * 2] = wx * s;
      uvs[i * 2 + 1] = wz * s;
    } else if (nx >= nz) {
      uvs[i * 2] = wz * s;
      uvs[i * 2 + 1] = wy * s;
    } else {
      uvs[i * 2] = wx * s;
      uvs[i * 2 + 1] = wy * s;
    }
  }

  mesh.setVerticesData(VertexBuffer.UVKind, uvs, false);
}
