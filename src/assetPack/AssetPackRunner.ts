import { Mesh, Node, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { GLTF2Export } from '@babylonjs/serializers';
import { createZipArchive, ZipEntryInput } from '../utils/zipBuilder';
import {
  Bounds2D,
  computeNonOverlappingPackOrigin,
  computeRowShelfLayout,
  ShelfPackItemInput,
  ShelfPackResult,
} from './AssetPackLayout';
import {
  buildAssetPackPlannerSystemPrompt,
  buildAssetPackPlannerUserPrompt,
  buildAssetWorkerSystemPrompt,
  buildAssetWorkerUserPrompt,
  extractBabylonScriptFromReply,
  parseAssetPackPlanResponse,
} from './AssetPackPrompts';
import {
  AssetPackImageRef,
  AssetPackPlan,
  AssetPackSettings,
  AssetPackSlot,
  AssetPackStyleBible,
  clampConcurrency,
  sanitizeFileSlug,
} from './AssetPackTypes';

export interface AssetPackRunState {
  isPlanning: boolean;
  isRunning: boolean;
  isPaused: boolean;
  isCancelled: boolean;
  activeWorkers: number;
  completedCount: number;
  failedCount: number;
  totalTargetCount: number;
}

export interface AssetPackRunnerCallbacks {
  onStateChange?: (state: AssetPackRunState) => void;
  onSlotUpdate?: (slot: AssetPackSlot) => void;
  onLayoutUpdated?: (layout: ShelfPackResult) => void;
  onLog?: (message: string, level?: 'info' | 'success' | 'warning' | 'error') => void;
}

interface PackAnchor {
  originX: number;
  originZ: number;
  centerPack: boolean;
}

/**
 * Hybrid Parallel Batch Orchestrator & Atomic Serial Scene-Commit Runner for AI Asset Packs.
 *
 * - Phase 1: Single multimodal/text Planner LLM call generates a shared Style Bible + N slot specs.
 * - Phase 2: One-shot Script-First LLM calls run in parallel up to user-configured `concurrency`.
 * - Scene Commit: Every generated Babylon.js script executes serially inside an atomic commit queue,
 *   wraps newly created meshes under a root-level TransformNode, normalizes the local pivot to
 *   bottom-center (0, 0, 0), and reflows all pack assets via non-overlapping Row/Shelf-Packing.
 */
export class AssetPackRunner {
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
  private commitChain: Promise<void> = Promise.resolve();
  private packAnchor: PackAnchor | null = null;

  constructor(private readonly callbacks: AssetPackRunnerCallbacks = {}) {}

  public getState(): AssetPackRunState {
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

  /**
   * Phase 1: Plan the Asset Pack (Style Bible + N asset slots) using the active AI provider.
   */
  public async planAssetPack(
    app: any,
    params: {
      themePrompt: string;
      requestedItems: string;
      assetCount: number;
      globalImages: AssetPackImageRef[];
    }
  ): Promise<AssetPackPlan> {
    const aiAgent = app?.service?.aiAgent;
    if (!aiAgent || !aiAgent.isAIConfigured?.()) {
      throw new Error('No AI provider is configured. Please configure an AI endpoint in Settings.');
    }

    if (!params.themePrompt.trim() && !params.requestedItems.trim() && params.globalImages.length === 0) {
      throw new Error('Please describe a theme, list desired assets, or attach at least one reference image.');
    }

    this.plannerAbortController?.abort();
    const controller = new AbortController();
    this.plannerAbortController = controller;
    this.isPlanning = true;
    this.emitState();

    try {
      const systemPrompt = buildAssetPackPlannerSystemPrompt();
      const userPrompt = buildAssetPackPlannerUserPrompt({
        themePrompt: params.themePrompt,
        requestedItems: params.requestedItems,
        assetCount: params.assetCount,
        hasGlobalImages: params.globalImages.length > 0,
        globalImageCount: params.globalImages.length,
      });

      this.log(`Planning ${params.assetCount} asset(s) & Style Bible...`, 'info');

      let rawReply: string;
      if (params.globalImages.length > 0 && typeof aiAgent.sendVisionChat === 'function') {
        rawReply = await aiAgent.sendVisionChat(
          systemPrompt,
          userPrompt,
          params.globalImages.map((img) => img.dataUrl),
          controller.signal
        );
      } else {
        rawReply = await aiAgent.sendPlainChat(
          [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          controller.signal
        );
      }

      const plan = parseAssetPackPlanResponse(rawReply, params.assetCount);
      this.log(`Planned "${plan.packName}" with ${plan.slots.length} asset(s).`, 'success');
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
   * Phase 2: Run the Hybrid-Parallel batch for all enabled pending/error/cancelled slots.
   */
  public async runBatch(
    app: any,
    plan: AssetPackPlan,
    settings: AssetPackSettings,
    globalImages: AssetPackImageRef[],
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
      this.log('No enabled pending assets to generate.', 'warning');
      return;
    }

    this.isRunning = true;
    this.isPaused = false;
    this.isCancelled = false;
    this.activeWorkers = 0;
    this.completedCount = 0;
    this.failedCount = 0;
    this.totalTargetCount = targets.length;
    this.activeSlotAbortControllers.clear();
    this.emitState();

    // Optionally clear scene first, or compute non-overlapping anchor beside existing non-pack geometry
    if (settings.clearSceneFirst) {
      app.service.clearModel();
      this.packAnchor = { originX: 0, originZ: 0, centerPack: true };
      for (const s of plan.slots) {
        s.rootNodeUniqueId = undefined;
        if (s.status === 'done') {
          s.status = 'planned';
        }
      }
    } else if (!this.packAnchor) {
      const existingBounds = this.computeNonPackSceneBounds(app);
      this.packAnchor = computeNonOverlappingPackOrigin(existingBounds, settings.padding);
    }

    for (const slot of targets) {
      slot.status = 'queued';
      slot.error = undefined;
      this.callbacks.onSlotUpdate?.(slot);
    }

    const concurrency = clampConcurrency(settings.concurrency);
    this.log(
      `Starting Script-First batch for ${targets.length} asset(s) (max parallel: ${concurrency})...`,
      'info'
    );

    const queue = [...targets];
    const workerCount = Math.min(concurrency, queue.length);

    const runWorker = async (): Promise<void> => {
      while (true) {
        if (this.isCancelled) return;
        if (this.isPaused) {
          await this.waitWhilePaused();
          if (this.isCancelled) return;
        }

        const slot = queue.shift();
        if (!slot) return;

        this.activeWorkers += 1;
        this.emitState();

        try {
          await this.processSingleSlot(app, plan, slot, settings, globalImages);
          if (slot.status === 'done') {
            this.completedCount += 1;
          } else if (slot.status === 'error') {
            this.failedCount += 1;
          }
        } finally {
          this.activeWorkers = Math.max(0, this.activeWorkers - 1);
          this.emitState();
        }
      }
    };

    try {
      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    } finally {
      // Mark any remaining queued/paused slots as cancelled if cancelled
      if (this.isCancelled) {
        for (const slot of queue) {
          if (slot.status === 'queued' || slot.status === 'paused') {
            slot.status = 'cancelled';
            this.callbacks.onSlotUpdate?.(slot);
          }
        }
      }

      this.isRunning = false;
      this.isPaused = false;
      this.activeWorkers = 0;
      this.activeSlotAbortControllers.clear();
      this.releasePauseWaiters();
      this.emitState();

      // Frame the completed pack gently if at least one asset succeeded
      if (this.completedCount > 0) {
        this.focusEntirePack(app, plan.slots);
        this.log(
          `Batch finished: ${this.completedCount} generated${this.failedCount > 0 ? `, ${this.failedCount} failed` : ''}${this.isCancelled ? ' (cancelled)' : ''}.`,
          this.failedCount > 0 ? 'warning' : 'success'
        );
      }
    }
  }

  public pause(): void {
    if (!this.isRunning || this.isPaused) return;
    this.isPaused = true;
    this.log('Batch paused. In-flight generations will finish and commit safely.', 'warning');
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
    this.log('Batch cancelled. Already generated assets remain intact in the scene.', 'warning');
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
   * Re-Rolls / Regenerates a single asset slot (one-shot Script-First) with optional refinement hint.
   */
  public async regenerateSingleSlot(
    app: any,
    plan: AssetPackPlan,
    slot: AssetPackSlot,
    settings: AssetPackSettings,
    globalImages: AssetPackImageRef[],
    refinementHint?: string
  ): Promise<void> {
    const aiAgent = app?.service?.aiAgent;
    if (!aiAgent || !aiAgent.isAIConfigured?.()) {
      throw new Error('No AI provider is configured. Please configure an AI endpoint in Settings.');
    }

    if (!this.packAnchor) {
      const existingBounds = this.computeNonPackSceneBounds(app);
      this.packAnchor = computeNonOverlappingPackOrigin(existingBounds, settings.padding);
    }

    slot.refinementHint = refinementHint?.trim() || undefined;
    slot.error = undefined;

    await this.processSingleSlot(app, plan, slot, settings, globalImages, refinementHint);
    if (slot.status === 'done') {
      this.focusSlot(app, slot);
    }
  }

  /**
   * Core pipeline for a single slot: parallel LLM call -> serial atomic scene commit -> shelf reflow.
   */
  private async processSingleSlot(
    app: any,
    plan: AssetPackPlan,
    slot: AssetPackSlot,
    settings: AssetPackSettings,
    globalImages: AssetPackImageRef[],
    refinementHint?: string
  ): Promise<void> {
    const controller = new AbortController();
    this.activeSlotAbortControllers.set(slot.id, controller);

    slot.status = 'generating';
    slot.error = undefined;
    this.callbacks.onSlotUpdate?.(slot);

    try {
      const scriptCode = await this.generateSlotScript(
        app,
        plan.packName,
        plan.styleBible,
        slot,
        settings,
        globalImages,
        refinementHint,
        controller.signal
      );

      if (controller.signal.aborted || this.isCancelled) {
        slot.status = 'cancelled';
        this.callbacks.onSlotUpdate?.(slot);
        return;
      }

      slot.lastScript = scriptCode;
      slot.status = 'committing';
      this.callbacks.onSlotUpdate?.(slot);

      // Atomic serial scene commit so concurrent LLM responses never collide on Babylon.js scene state
      await this.enqueueSceneCommit(async () => {
        if (controller.signal.aborted) {
          slot.status = 'cancelled';
          this.callbacks.onSlotUpdate?.(slot);
          return;
        }
        await this.commitScriptToScene(app, plan, slot, scriptCode, settings);
      });
    } catch (err: any) {
      if (controller.signal.aborted || err?.name === 'AbortError' || this.isCancelled) {
        slot.status = 'cancelled';
        slot.error = undefined;
      } else {
        slot.status = 'error';
        slot.error = String(err?.message || err || 'Generation failed.');
        this.log(`Asset "${slot.name}" failed: ${slot.error}`, 'error');
      }
      this.callbacks.onSlotUpdate?.(slot);
    } finally {
      this.activeSlotAbortControllers.delete(slot.id);
    }
  }

  private async generateSlotScript(
    app: any,
    packName: string,
    styleBible: AssetPackStyleBible,
    slot: AssetPackSlot,
    settings: AssetPackSettings,
    globalImages: AssetPackImageRef[],
    refinementHint: string | undefined,
    signal: AbortSignal
  ): Promise<string> {
    const aiAgent = app?.service?.aiAgent;
    const activeGlobalImages = settings.includeGlobalImagesInWorkers ? globalImages : [];
    const combinedImages = [
      ...activeGlobalImages.map((img) => img.dataUrl),
      ...slot.images.map((img) => img.dataUrl),
    ].filter(Boolean);

    const systemPrompt = buildAssetWorkerSystemPrompt();
    const userPrompt = buildAssetWorkerUserPrompt({
      packName,
      styleBible,
      slot,
      refinementHint,
      globalImageCount: activeGlobalImages.length,
      slotImageCount: slot.images.length,
    });

    let rawReply: string;
    if (combinedImages.length > 0 && typeof aiAgent.sendVisionChat === 'function') {
      rawReply = await aiAgent.sendVisionChat(systemPrompt, userPrompt, combinedImages, signal);
    } else {
      rawReply = await aiAgent.sendPlainChat(
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        signal
      );
    }

    return extractBabylonScriptFromReply(rawReply);
  }

  private enqueueSceneCommit(task: () => Promise<void>): Promise<void> {
    const next = this.commitChain.then(task, task);
    this.commitChain = next.catch(() => {
      // Keep queue alive for subsequent commits even if one asset fails
    });
    return next;
  }

  /**
   * Executes one Babylon.js script atomically on the scene, wraps its meshes into a root-level
   * TransformNode with bottom-center local pivot (0, 0, 0), and reflows the Row/Shelf-Packing layout.
   */
  private async commitScriptToScene(
    app: any,
    plan: AssetPackPlan,
    slot: AssetPackSlot,
    scriptCode: string,
    settings: AssetPackSettings
  ): Promise<void> {
    const service = app.service;
    const scene: Scene = service.scene;
    const aiAgent = service.aiAgent;

    // Remove previous generation for this slot (e.g. during Re-Roll)
    this.disposeSlotRootNode(app, slot, false);

    const meshesBefore = new Set<any>(scene.meshes);
    const transformNodesBefore = new Set<any>(scene.transformNodes);

    const toolResultRaw = await aiAgent.executeToolCall('modeler_execute_babylon_code', {
      description: `Asset Pack [${plan.packName}]: ${slot.name}`,
      code: scriptCode,
    });

    // Check if tool returned an explicit error JSON payload
    if (typeof toolResultRaw === 'string') {
      try {
        const parsed = JSON.parse(toolResultRaw);
        if (parsed && parsed.error) {
          throw new Error(String(parsed.error));
        }
      } catch (e: any) {
        if (e instanceof Error && !e.message.toLowerCase().includes('json')) {
          throw e;
        }
      }
    }

    // Collect newly created visible user meshes and transform nodes
    const newMeshes: Mesh[] = [];
    for (const m of scene.meshes) {
      if (
        !meshesBefore.has(m) &&
        m instanceof Mesh &&
        !m.isDisposed() &&
        m.isEnabled() &&
        !service.isEditorHelper(m) &&
        !service.isGizmoMesh(m) &&
        m.getTotalVertices() > 0
      ) {
        newMeshes.push(m);
      }
    }

    const newTransformNodes: TransformNode[] = [];
    for (const tn of scene.transformNodes) {
      if (
        !transformNodesBefore.has(tn) &&
        !tn.isDisposed() &&
        !service.isEditorHelper(tn)
      ) {
        newTransformNodes.push(tn);
      }
    }

    if (newMeshes.length === 0) {
      // Clean up any stray empty transform nodes
      for (const tn of newTransformNodes) {
        if (!tn.isDisposed()) tn.dispose(false, false);
      }
      throw new Error('Generated script executed without creating any visible 3D meshes.');
    }

    // Ensure every new mesh is registered in service.importedMeshes
    for (const m of newMeshes) {
      if (!service.importedMeshes.includes(m)) {
        service.importedMeshes.push(m);
      }
    }

    // Compute combined world bounding box of all new meshes before reparenting
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    let totalTriangles = 0;

    for (const m of newMeshes) {
      m.computeWorldMatrix(true);
      m.refreshBoundingInfo(true, true);
      const bb = m.getBoundingInfo().boundingBox;
      if (bb.minimumWorld.x < minX) minX = bb.minimumWorld.x;
      if (bb.minimumWorld.y < minY) minY = bb.minimumWorld.y;
      if (bb.minimumWorld.z < minZ) minZ = bb.minimumWorld.z;
      if (bb.maximumWorld.x > maxX) maxX = bb.maximumWorld.x;
      if (bb.maximumWorld.y > maxY) maxY = bb.maximumWorld.y;
      if (bb.maximumWorld.z > maxZ) maxZ = bb.maximumWorld.z;
      totalTriangles += Math.floor(m.getTotalIndices() / 3);
    }

    const centerX = Number.isFinite(minX) ? (minX + maxX) * 0.5 : 0;
    const groundY = Number.isFinite(minY) ? minY : 0;
    const centerZ = Number.isFinite(minZ) ? (minZ + maxZ) * 0.5 : 0;
    const width = Number.isFinite(minX) ? Math.max(0.1, round3(maxX - minX)) : slot.targetSize[0];
    const height = Number.isFinite(minY) ? Math.max(0.1, round3(maxY - minY)) : slot.targetSize[1];
    const depth = Number.isFinite(minZ) ? Math.max(0.1, round3(maxZ - minZ)) : slot.targetSize[2];

    // Create dedicated root-level TransformNode (parent = null)
    const rootNode = new TransformNode(slot.nodeName, scene);
    rootNode.parent = null;
    rootNode.metadata = {
      isAssetPackRoot: true,
      assetPackSlotId: slot.id,
      assetPackName: plan.packName,
      assetDisplayName: slot.name,
    };

    // Place rootNode temporarily at asset bottom-center so setParent() normalizes children into local space cleanly
    rootNode.position.set(centerX, groundY, centerZ);
    rootNode.computeWorldMatrix(true);

    const newNodeSet = new Set<Node>([...newMeshes, ...newTransformNodes]);
    const topLevelNewNodes: Array<Mesh | TransformNode> = [];
    for (const node of [...newTransformNodes, ...newMeshes]) {
      if (node.isDisposed()) continue;
      if (!node.parent || !newNodeSet.has(node.parent)) {
        topLevelNewNodes.push(node);
      }
    }

    for (const child of topLevelNewNodes) {
      child.setParent(rootNode);
    }

    // Reset rootNode to origin — children now sit centered on X/Z = 0, grounded at Y = 0
    rootNode.position.set(0, 0, 0);
    rootNode.computeWorldMatrix(true);

    if (!service.groups.includes(rootNode)) {
      service.groups.push(rootNode);
    }

    slot.rootNodeUniqueId = rootNode.uniqueId;
    slot.boundsSize = [width, height, depth];
    slot.triangles = totalTriangles;
    slot.meshCount = newMeshes.length;
    slot.status = 'done';
    slot.error = undefined;

    // Reflow Row/Shelf-Packing across all committed pack assets
    this.reflowLayout(app, plan.slots, settings);

    app.updateOutliner?.();
    app.updateSceneGUI?.();
    this.callbacks.onSlotUpdate?.(slot);
    this.log(`Committed "${slot.name}" (${totalTriangles.toLocaleString()} tris, ${width}×${height}×${depth}m).`, 'success');
  }

  /**
   * Recomputes non-overlapping Row/Shelf-Packing positions for all live pack root TransformNodes.
   */
  public reflowLayout(app: any, slots: AssetPackSlot[], settings: AssetPackSettings): ShelfPackResult {
    const items: ShelfPackItemInput[] = [];
    const nodeBySlotId = new Map<string, TransformNode>();

    for (const slot of slots) {
      const rootNode = this.findSlotRootNode(app, slot);
      if (!rootNode) continue;

      const dims = this.measureRootNodeLocalFootprint(rootNode, slot.boundsSize || slot.targetSize);
      slot.boundsSize = dims;
      items.push({
        id: slot.id,
        width: dims[0],
        height: dims[1],
        depth: dims[2],
      });
      nodeBySlotId.set(slot.id, rootNode);
    }

    const anchor = this.packAnchor || { originX: 0, originZ: 0, centerPack: true };
    const result = computeRowShelfLayout(items, {
      padding: settings.padding,
      maxRowWidth: settings.maxRowWidth > 0 ? settings.maxRowWidth : undefined,
      originX: anchor.originX,
      originZ: anchor.originZ,
      centerPack: anchor.centerPack,
      sortByDepth: true,
    });

    for (const slot of slots) {
      const placement = result.byId.get(slot.id);
      const rootNode = nodeBySlotId.get(slot.id);
      if (placement && rootNode && !rootNode.isDisposed()) {
        rootNode.position.set(placement.x, placement.y, placement.z);
        rootNode.computeWorldMatrix(true);
        slot.placedPosition = [placement.x, placement.y, placement.z];
      }
    }

    this.callbacks.onLayoutUpdated?.(result);
    return result;
  }

  /**
   * Locates the live root TransformNode in the scene for a given AssetPackSlot.
   */
  public findSlotRootNode(app: any, slot: AssetPackSlot): TransformNode | null {
    const scene: Scene | undefined = app?.service?.scene;
    if (!scene) return null;

    if (typeof slot.rootNodeUniqueId === 'number') {
      const byUnique = scene.transformNodes.find(
        (tn) => !tn.isDisposed() && tn.uniqueId === slot.rootNodeUniqueId
      );
      if (byUnique) return byUnique;
    }

    const byMeta = scene.transformNodes.find(
      (tn) => !tn.isDisposed() && tn.metadata?.isAssetPackRoot && tn.metadata?.assetPackSlotId === slot.id
    );
    if (byMeta) {
      slot.rootNodeUniqueId = byMeta.uniqueId;
      return byMeta;
    }

    return null;
  }

  /**
   * Cleanly disposes a single slot's root TransformNode and all descendant meshes from the scene.
   */
  public disposeSlotRootNode(app: any, slot: AssetPackSlot, updateUI: boolean = true): boolean {
    const service = app?.service;
    if (!service) return false;

    const rootNode = this.findSlotRootNode(app, slot);
    if (!rootNode) {
      slot.rootNodeUniqueId = undefined;
      return false;
    }

    const childMeshes = rootNode.getChildMeshes(false);
    const childTransforms = rootNode.getChildTransformNodes(false);
    const removedSet = new Set<any>([rootNode, ...childMeshes, ...childTransforms]);

    // Clean selection & arrays in-place before disposal to preserve array references
    const removeFromArrayInPlace = (arr: any[] | undefined) => {
      if (!Array.isArray(arr)) return;
      for (let i = arr.length - 1; i >= 0; i--) {
        if (removedSet.has(arr[i])) {
          arr.splice(i, 1);
        }
      }
    };
    removeFromArrayInPlace(service.selectedNodes);
    if (service.selectedMesh && removedSet.has(service.selectedMesh)) {
      service.selectedMesh = null;
    }
    removeFromArrayInPlace(service.importedMeshes);
    removeFromArrayInPlace(service.groups);

    for (const m of childMeshes) {
      if (!m.isDisposed()) m.dispose(false, true);
    }
    for (const tn of childTransforms) {
      if (!tn.isDisposed()) tn.dispose(false, false);
    }
    if (!rootNode.isDisposed()) {
      rootNode.dispose(false, false);
    }

    slot.rootNodeUniqueId = undefined;
    slot.placedPosition = undefined;
    slot.triangles = undefined;
    slot.meshCount = undefined;

    if (updateUI) {
      app.updateOutliner?.();
      app.updateSceneGUI?.();
    }
    return true;
  }

  /**
   * Removes every committed root TransformNode of the current pack from the scene.
   */
  public clearPackFromScene(app: any, slots: AssetPackSlot[]): number {
    let removed = 0;
    for (const slot of slots) {
      if (this.disposeSlotRootNode(app, slot, false)) {
        removed += 1;
        if (slot.status === 'done') {
          slot.status = 'planned';
        }
        this.callbacks.onSlotUpdate?.(slot);
      }
    }
    this.packAnchor = null;
    app.updateOutliner?.();
    app.updateSceneGUI?.();
    return removed;
  }

  /**
   * Selects a slot's root TransformNode and focuses the viewport camera on it.
   */
  public focusSlot(app: any, slot: AssetPackSlot): boolean {
    const rootNode = this.findSlotRootNode(app, slot);
    if (!rootNode || !app?.service) return false;
    app.service.selectNodes?.([rootNode]);
    app.service.focusOnTarget?.(rootNode);
    return true;
  }

  /**
   * Frames the viewport camera on all committed pack assets.
   */
  public focusEntirePack(app: any, slots: AssetPackSlot[]): void {
    const roots = slots
      .map((s) => this.findSlotRootNode(app, s))
      .filter((n): n is TransformNode => Boolean(n && !n.isDisposed()));

    if (roots.length === 0) return;
    if (roots.length === 1) {
      app.service.focusOnTarget?.(roots[0]);
      return;
    }
    app.service.focusOnAll?.();
  }

  /**
   * Exports all committed pack assets together as a single GLB file with root-level TransformNodes
   * positioned on the non-overlapping shelf-packed grid.
   */
  public async exportCombinedPackGlb(app: any, plan: AssetPackPlan, filenameOverride?: string): Promise<number> {
    const service = app?.service;
    const scene: Scene | undefined = service?.scene;
    if (!scene) throw new Error('No active 3D scene available.');

    const allowedNodes = new Set<Node>();
    let assetCount = 0;

    for (const slot of plan.slots) {
      const rootNode = this.findSlotRootNode(app, slot);
      if (!rootNode) continue;
      assetCount += 1;
      allowedNodes.add(rootNode);
      for (const tn of rootNode.getChildTransformNodes(false)) allowedNodes.add(tn);
      for (const m of rootNode.getChildMeshes(false)) allowedNodes.add(m);
    }

    if (assetCount === 0) {
      throw new Error('No generated assets in the scene to export yet.');
    }

    const baseName = sanitizeFileSlug(filenameOverride || plan.packName, 'asset_pack');
    const glb = await GLTF2Export.GLBAsync(scene, baseName, {
      shouldExportNode: (node) => allowedNodes.has(node),
    });

    const blob = extractGlbBlob(glb);
    if (!blob) {
      throw new Error('GLB export did not produce a binary file.');
    }

    if (typeof app.triggerDownloadBlob === 'function') {
      app.triggerDownloadBlob(blob, `${baseName}.glb`);
    } else {
      glb.downloadFiles();
    }
    return assetCount;
  }

  /**
   * Exports each committed pack asset as its own standalone GLB centered at (0, 0, 0) + manifest.json,
   * packaged into a downloadable .zip archive.
   */
  public async exportIndividualAssetsZip(
    app: any,
    plan: AssetPackPlan,
    filenameOverride?: string
  ): Promise<number> {
    const service = app?.service;
    const scene: Scene | undefined = service?.scene;
    if (!scene) throw new Error('No active 3D scene available.');

    const committedSlots: Array<{ slot: AssetPackSlot; rootNode: TransformNode }> = [];
    for (const slot of plan.slots) {
      const rootNode = this.findSlotRootNode(app, slot);
      if (rootNode) {
        committedSlots.push({ slot, rootNode });
      }
    }

    if (committedSlots.length === 0) {
      throw new Error('No generated assets in the scene to export yet.');
    }

    const entries: ZipEntryInput[] = [];
    const manifestAssets: Array<Record<string, any>> = [];
    const usedSlugs = new Set<string>();

    for (const { slot, rootNode } of committedSlots) {
      let assetSlug = sanitizeFileSlug(slot.nodeName || slot.name, `asset_${slot.index + 1}`);
      if (usedSlugs.has(assetSlug)) {
        let suffix = 2;
        while (usedSlugs.has(`${assetSlug}_${suffix}`)) suffix += 1;
        assetSlug = `${assetSlug}_${suffix}`;
      }
      usedSlugs.add(assetSlug);

      const slotNodes = new Set<Node>([
        rootNode,
        ...rootNode.getChildTransformNodes(false),
        ...rootNode.getChildMeshes(false),
      ]);

      // Temporarily move rootNode to origin so each standalone GLB is centered at (0, 0, 0) grounded at Y = 0
      const savedPos = rootNode.position.clone();
      try {
        rootNode.position.set(0, 0, 0);
        rootNode.computeWorldMatrix(true);
        for (const m of rootNode.getChildMeshes(false)) {
          m.computeWorldMatrix(true);
        }

        const glb = await GLTF2Export.GLBAsync(scene, assetSlug, {
          shouldExportNode: (node) => slotNodes.has(node),
        });
        const blob = extractGlbBlob(glb);
        if (!blob) {
          throw new Error(`Failed to serialize GLB for "${slot.name}".`);
        }

        const bytes = new Uint8Array(await blob.arrayBuffer());
        entries.push({ name: `${assetSlug}.glb`, data: bytes });

        manifestAssets.push({
          id: slot.id,
          name: slot.name,
          nodeName: slot.nodeName,
          file: `${assetSlug}.glb`,
          category: slot.category,
          boundsMeters: slot.boundsSize || slot.targetSize,
          gridPositionMeters: [round3(savedPos.x), round3(savedPos.y), round3(savedPos.z)],
          triangles: slot.triangles || 0,
          meshCount: slot.meshCount || 0,
          prompt: slot.prompt,
        });
      } finally {
        rootNode.position.copyFrom(savedPos);
        rootNode.computeWorldMatrix(true);
      }
    }

    const manifestJson = JSON.stringify(
      {
        generator: 'Mesh Editor AI Asset Pack',
        generatedAt: new Date().toISOString(),
        packName: plan.packName,
        styleBible: plan.styleBible,
        assetCount: manifestAssets.length,
        assets: manifestAssets,
      },
      null,
      2
    );
    entries.push({
      name: 'manifest.json',
      data: new TextEncoder().encode(manifestJson),
    });

    const zipBytes = createZipArchive(entries);
    const zipBlob = new Blob([zipBytes as unknown as BlobPart], { type: 'application/zip' });
    const baseName = sanitizeFileSlug(filenameOverride || plan.packName, 'asset_pack');

    if (typeof app.triggerDownloadBlob === 'function') {
      app.triggerDownloadBlob(zipBlob, `${baseName}_assets.zip`);
    }
    return committedSlots.length;
  }

  private measureRootNodeLocalFootprint(
    rootNode: TransformNode,
    fallback: [number, number, number]
  ): [number, number, number] {
    const meshes = rootNode.getChildMeshes(false).filter((m) => !m.isDisposed() && m.isEnabled());
    if (meshes.length === 0) return fallback;

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (const m of meshes) {
      m.computeWorldMatrix(true);
      m.refreshBoundingInfo(true, true);
      const bb = m.getBoundingInfo().boundingBox;
      if (bb.minimumWorld.x < minX) minX = bb.minimumWorld.x;
      if (bb.minimumWorld.y < minY) minY = bb.minimumWorld.y;
      if (bb.minimumWorld.z < minZ) minZ = bb.minimumWorld.z;
      if (bb.maximumWorld.x > maxX) maxX = bb.maximumWorld.x;
      if (bb.maximumWorld.y > maxY) maxY = bb.maximumWorld.y;
      if (bb.maximumWorld.z > maxZ) maxZ = bb.maximumWorld.z;
    }

    if (!Number.isFinite(minX)) return fallback;
    return [
      Math.max(0.1, round3(maxX - minX)),
      Math.max(0.1, round3(maxY - minY)),
      Math.max(0.1, round3(maxZ - minZ)),
    ];
  }

  private computeNonPackSceneBounds(app: any): Bounds2D | null {
    const service = app?.service;
    if (!service || !Array.isArray(service.importedMeshes)) return null;

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const m of service.importedMeshes) {
      if (!m || m.isDisposed?.() || !m.isEnabled?.() || service.isEditorHelper?.(m)) continue;
      if (isUnderAssetPackRoot(m)) continue;
      m.computeWorldMatrix(true);
      m.refreshBoundingInfo(true, true);
      const bb = m.getBoundingInfo().boundingBox;
      if (bb.minimumWorld.x < minX) minX = bb.minimumWorld.x;
      if (bb.maximumWorld.x > maxX) maxX = bb.maximumWorld.x;
      if (bb.minimumWorld.z < minZ) minZ = bb.minimumWorld.z;
      if (bb.maximumWorld.z > maxZ) maxZ = bb.maximumWorld.z;
    }

    if (!Number.isFinite(minX)) return null;
    return { minX, maxX, minZ, maxZ };
  }
}

function isUnderAssetPackRoot(node: Node): boolean {
  let curr: Node | null = node;
  while (curr) {
    if ((curr as any).metadata?.isAssetPackRoot) return true;
    curr = curr.parent;
  }
  return false;
}

function extractGlbBlob(glb: any): Blob | null {
  const fileMap = glb?._glTFData?.files || glb?.files;
  if (!fileMap) return null;
  for (const key of Object.keys(fileMap)) {
    if (key.endsWith('.glb')) {
      const val = fileMap[key];
      if (val instanceof Blob) return val;
      if (val instanceof Uint8Array || val instanceof ArrayBuffer) {
        return new Blob([val as BlobPart], { type: 'model/gltf-binary' });
      }
    }
  }
  return null;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
