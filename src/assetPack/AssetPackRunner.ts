import { Mesh, Node, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { AIPolygonBudgetPolicy, getPolygonBudgetPolicy } from '../ai/polygonBudgetPolicy';
import {
  executeBabylonScriptAndCollect,
  exportNodeRootsAsCombinedGlb,
  exportNodeRootsAsIndividualGlbZip,
  round3,
  runParallelWorkerQueue,
  SerialCommitQueue,
} from './batchPipeline';
import {
  Bounds2D,
  computeNonOverlappingPackOrigin,
  computeRowShelfLayout,
  ShelfPackItemInput,
  ShelfPackResult,
} from './AssetPackLayout';
import {
  buildAssetBudgetOptimizationPrompt,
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
  private commitQueue = new SerialCommitQueue();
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

  private getAssetPolygonBudget(app: any): { maxPolygons: number; policy: AIPolygonBudgetPolicy } {
    const aiAgent = app?.service?.aiAgent;
    const cfg = (typeof aiAgent?.getConfig === 'function' ? aiAgent.getConfig() : aiAgent?.config) || {};
    const rawMax = typeof cfg.maxPolygons === 'number' && Number.isFinite(cfg.maxPolygons) ? cfg.maxPolygons : 25000;
    const maxPolygons = Math.max(500, Math.round(rawMax));
    const policy = getPolygonBudgetPolicy(cfg.polygonBudgetMode);
    return { maxPolygons, policy };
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
      const { maxPolygons, policy } = this.getAssetPolygonBudget(app);
      const systemPrompt = buildAssetPackPlannerSystemPrompt();
      const userPrompt = buildAssetPackPlannerUserPrompt({
        themePrompt: params.themePrompt,
        requestedItems: params.requestedItems,
        assetCount: params.assetCount,
        hasGlobalImages: params.globalImages.length > 0,
        globalImageCount: params.globalImages.length,
        maxPolygons,
        polygonBudgetMode: policy.mode,
      });

      this.log(`Planning ${params.assetCount} asset(s) & Style Bible (per-asset budget: ${maxPolygons.toLocaleString()} tris, ${policy.shortLabel})...`, 'info');

      let rawReply: string;
      if (params.globalImages.length > 0 && typeof aiAgent.sendVisionChat === 'function') {
        rawReply = await aiAgent.sendVisionChat(
          systemPrompt,
          userPrompt,
          params.globalImages.map((img) => img.dataUrl),
          controller.signal,
          'asset_pack'
        );
      } else {
        rawReply = await aiAgent.sendPlainChat(
          [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          controller.signal,
          'asset_pack'
        );
      }

      const plan = parseAssetPackPlanResponse(rawReply, params.assetCount, 'AI Asset Pack', maxPolygons);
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
          await this.processSingleSlot(app, plan, slot, settings, globalImages);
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

      const { maxPolygons, policy } = this.getAssetPolygonBudget(app);
      const canRetryBudget = Number.isFinite(policy.guardToleranceMultiplier);

      // Atomic serial scene commit so concurrent LLM responses never collide on Babylon.js scene state
      let firstCommitResult: {
        totalTriangles: number;
        needsBudgetOptimization: boolean;
        toleranceLimit: number;
        topOffenders: Array<{ name: string; triangles: number; sharePercent: number }>;
      } | null = null;

      await this.enqueueSceneCommit(async () => {
        if (controller.signal.aborted) {
          slot.status = 'cancelled';
          this.callbacks.onSlotUpdate?.(slot);
          return;
        }
        firstCommitResult = await this.commitScriptToScene(app, plan, slot, scriptCode, settings, {
          allowBudgetRetry: canRetryBudget,
          isBudgetRetry: false,
        });
      });

      // Automatic Per-Asset Polygon Budget Optimization Pass (Balanced > +20%, Strict > +5%)
      if (
        firstCommitResult &&
        (firstCommitResult as any).needsBudgetOptimization &&
        !controller.signal.aborted &&
        !this.isCancelled
      ) {
        const res = firstCommitResult as {
          totalTriangles: number;
          toleranceLimit: number;
          topOffenders: Array<{ name: string; triangles: number; sharePercent: number }>;
        };
        const ratio = Number((res.totalTriangles / Math.max(1, maxPolygons)).toFixed(2));
        this.log(
          `Asset "${slot.name}" exceeded per-asset polygon budget (${res.totalTriangles.toLocaleString()} > ${maxPolygons.toLocaleString()} tris, ${ratio}x) — requesting AI optimization...`,
          'warning'
        );

        slot.status = 'generating';
        this.callbacks.onSlotUpdate?.(slot);

        let optimizedScript: string | null = null;
        try {
          optimizedScript = await this.generateBudgetOptimizationScript(
            app,
            plan.packName,
            plan.styleBible,
            slot,
            scriptCode,
            res.totalTriangles,
            maxPolygons,
            res.toleranceLimit,
            policy.mode,
            res.topOffenders,
            controller.signal
          );
        } catch (optErr: any) {
          if (controller.signal.aborted || optErr?.name === 'AbortError' || this.isCancelled) {
            slot.status = 'cancelled';
            this.callbacks.onSlotUpdate?.(slot);
            return;
          }
          this.log(
            `Budget optimization LLM pass failed for "${slot.name}" (${optErr?.message || optErr}); keeping initial asset${policy.autoDecimateFallback ? ' and applying strict auto-decimate' : ''}.`,
            'warning'
          );
        }

        if (controller.signal.aborted || this.isCancelled) {
          slot.status = 'cancelled';
          this.callbacks.onSlotUpdate?.(slot);
          return;
        }

        slot.status = 'committing';
        this.callbacks.onSlotUpdate?.(slot);

        await this.enqueueSceneCommit(async () => {
          if (controller.signal.aborted) {
            slot.status = 'cancelled';
            this.callbacks.onSlotUpdate?.(slot);
            return;
          }
          if (optimizedScript) {
            try {
              slot.lastScript = optimizedScript;
              await this.commitScriptToScene(app, plan, slot, optimizedScript, settings, {
                allowBudgetRetry: false,
                isBudgetRetry: true,
              });
              return;
            } catch (commitErr: any) {
              this.log(
                `Optimized script for "${slot.name}" failed (${commitErr?.message || commitErr}); retaining initial asset.`,
                'warning'
              );
            }
          }
          // Fallback: if optimization didn't replace the asset, apply Strict Auto-Decimate on the existing slot node if configured
          await this.applyStrictAutoDecimateToSlot(app, plan, slot, settings);
        });
      }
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
    const { maxPolygons, policy } = this.getAssetPolygonBudget(app);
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
      maxPolygons,
      polygonBudgetMode: policy.mode,
    });

    let rawReply: string;
    if (combinedImages.length > 0 && typeof aiAgent.sendVisionChat === 'function') {
      rawReply = await aiAgent.sendVisionChat(systemPrompt, userPrompt, combinedImages, signal, 'asset_pack');
    } else {
      rawReply = await aiAgent.sendPlainChat(
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        signal,
        'asset_pack'
      );
    }

    return extractBabylonScriptFromReply(rawReply);
  }

  private async generateBudgetOptimizationScript(
    app: any,
    packName: string,
    styleBible: AssetPackStyleBible,
    slot: AssetPackSlot,
    previousScript: string,
    actualTriangles: number,
    maxPolygons: number,
    toleranceLimit: number,
    polygonBudgetMode: AIPolygonBudgetPolicy['mode'],
    topOffenders: Array<{ name: string; triangles: number; sharePercent: number }>,
    signal: AbortSignal
  ): Promise<string> {
    const aiAgent = app?.service?.aiAgent;
    const systemPrompt = buildAssetWorkerSystemPrompt();
    const userPrompt = buildAssetBudgetOptimizationPrompt({
      packName,
      styleBible,
      slot,
      previousScript,
      actualTriangles,
      maxPolygons,
      toleranceLimit,
      polygonBudgetMode,
      topOffenders,
    });

    const rawReply = await aiAgent.sendPlainChat(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      signal,
      'asset_pack'
    );

    return extractBabylonScriptFromReply(rawReply);
  }

  private enqueueSceneCommit(task: () => Promise<void>): Promise<void> {
    return this.commitQueue.enqueue(task);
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
    settings: AssetPackSettings,
    options: { allowBudgetRetry?: boolean; isBudgetRetry?: boolean } = {}
  ): Promise<{
    totalTriangles: number;
    needsBudgetOptimization: boolean;
    toleranceLimit: number;
    topOffenders: Array<{ name: string; triangles: number; sharePercent: number }>;
  }> {
    const service = app.service;
    const scene: Scene = service.scene;
    const aiAgent = service.aiAgent;
    const { maxPolygons, policy } = this.getAssetPolygonBudget(app);

    // During a budget-retry commit, preserve the existing root node until the replacement succeeds
    const previousRootNode = options.isBudgetRetry ? this.findSlotRootNode(app, slot) : null;
    if (!options.isBudgetRetry) {
      this.disposeSlotRootNode(app, slot, false);
    } else if (previousRootNode) {
      previousRootNode.setEnabled(false);
    }

    let newMeshes: Mesh[];
    let newTransformNodes: TransformNode[];
    try {
      const collected = await executeBabylonScriptAndCollect(app, {
        description: `Asset Pack [${plan.packName}]: ${slot.name}`,
        code: scriptCode,
        maxPolygonsOverride: maxPolygons,
      });
      newMeshes = collected.newMeshes;
      newTransformNodes = collected.newTransformNodes;
    } catch (execErr) {
      if (previousRootNode && !previousRootNode.isDisposed()) {
        previousRootNode.setEnabled(true);
      }
      throw execErr;
    }

    // Replacement succeeded — now safely dispose the previous root node if this was a budget retry
    if (previousRootNode && !previousRootNode.isDisposed()) {
      previousRootNode.setEnabled(true);
      this.disposeSlotRootNode(app, slot, false);
    }

    // Check per-asset polygon count and optionally apply Strict Auto-Decimate on final commit
    const countMeshTriangles = (m: Mesh): number => {
      if (typeof service.getMeshTriangleCount === 'function') {
        return service.getMeshTriangleCount(m);
      }
      const idx = m.getTotalIndices();
      return idx > 0 ? Math.floor(idx / 3) : Math.floor(m.getTotalVertices() / 3);
    };
    const measureAssetPolys = (meshes: Mesh[]) => {
      const stats = meshes
        .filter((m) => !m.isDisposed())
        .map((m) => ({
          mesh: m,
          name: m.name,
          triangles: countMeshTriangles(m),
        }))
        .sort((a, b) => b.triangles - a.triangles);
      const total = stats.reduce((sum, item) => sum + item.triangles, 0);
      return { stats, total };
    };

    let polyInfo = measureAssetPolys(newMeshes);
    const toleranceLimit = Number.isFinite(policy.guardToleranceMultiplier)
      ? Math.round(maxPolygons * policy.guardToleranceMultiplier)
      : Infinity;
    const willRetryBudget =
      !!options.allowBudgetRetry &&
      Number.isFinite(toleranceLimit) &&
      polyInfo.total > toleranceLimit;

    if (!willRetryBudget && policy.autoDecimateFallback && polyInfo.total > toleranceLimit) {
      const decimated = await this.decimateAssetMeshesToBudget(
        app,
        slot.name,
        newMeshes,
        maxPolygons,
        policy
      );
      if (decimated) {
        polyInfo = measureAssetPolys(newMeshes);
      }
    }

    // Compute combined world bounding box of all new meshes before reparenting
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    const totalTriangles = polyInfo.total;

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

    service.suggestSceneNameIfDefault?.([
      { text: plan.packName, stripLeadingPromptVerbs: false },
      { text: plan.styleBible?.styleName, stripLeadingPromptVerbs: false },
      { text: slot.name, stripLeadingPromptVerbs: false },
    ]);

    service.updateStats?.();
    app.updateOutliner?.();
    app.updateSceneGUI?.();
    service.events?.onSceneModified?.();
    this.callbacks.onSlotUpdate?.(slot);
    this.log(
      `Committed "${slot.name}" (${totalTriangles.toLocaleString()} tris, ${width}×${height}×${depth}m).`,
      'success'
    );

    const topOffenders = polyInfo.stats.slice(0, 5).map((item) => ({
      name: item.name,
      triangles: item.triangles,
      sharePercent: totalTriangles > 0 ? Number(((item.triangles / totalTriangles) * 100).toFixed(1)) : 0,
    }));

    return {
      totalTriangles,
      needsBudgetOptimization: willRetryBudget,
      toleranceLimit,
      topOffenders,
    };
  }

  private async decimateAssetMeshesToBudget(
    app: any,
    assetName: string,
    meshes: Mesh[],
    maxPolygons: number,
    policy: AIPolygonBudgetPolicy
  ): Promise<boolean> {
    const sculptController = app?.service?.sculptController;
    if (!sculptController || typeof sculptController.retopologizeMesh !== 'function') {
      return false;
    }

    const getTris = (m: Mesh): number => {
      if (typeof app?.service?.getMeshTriangleCount === 'function') {
        return app.service.getMeshTriangleCount(m);
      }
      const idx = m.getTotalIndices();
      return idx > 0 ? Math.floor(idx / 3) : Math.floor(m.getTotalVertices() / 3);
    };

    const stats = meshes
      .filter((m) => m && !m.isDisposed())
      .map((m) => ({ mesh: m, name: m.name, triangles: getTris(m) }))
      .sort((a, b) => b.triangles - a.triangles);

    const beforeTotal = stats.reduce((sum, item) => sum + item.triangles, 0);
    const strictLimit = Math.round(maxPolygons * policy.guardToleranceMultiplier);
    if (beforeTotal <= strictLimit) return false;

    const targetTotal = Math.max(200, Math.round(maxPolygons * policy.autoDecimateTargetFraction));
    const eligible = stats.filter((item) => item.triangles > 250);
    const eligibleTotal = eligible.reduce((sum, item) => sum + item.triangles, 0);
    const excess = beforeTotal - targetTotal;
    if (eligible.length === 0 || eligibleTotal <= 0 || excess <= 0) return false;

    let anyReduced = false;
    for (const item of eligible) {
      const proportionalDrop = Math.round(excess * (item.triangles / eligibleTotal));
      if (proportionalDrop < 30) continue;
      const minTarget = Math.max(120, Math.ceil(item.triangles * 0.08));
      const meshTarget = Math.max(minTarget, item.triangles - proportionalDrop);
      if (meshTarget >= item.triangles) continue;
      try {
        await sculptController.retopologizeMesh(item.mesh, meshTarget);
        const afterMeshTris = getTris(item.mesh);
        if (afterMeshTris < item.triangles) {
          anyReduced = true;
        }
      } catch (err) {
        console.warn(`[AssetPackRunner] Strict auto-decimate skipped "${item.name}":`, err);
      }
    }

    if (anyReduced) {
      const afterTotal = meshes
        .filter((m) => m && !m.isDisposed())
        .reduce((sum, m) => sum + getTris(m), 0);
      this.log(
        `Strict polygon budget: auto-decimated "${assetName}" from ${beforeTotal.toLocaleString()} to ${afterTotal.toLocaleString()} tris (limit: ${maxPolygons.toLocaleString()}).`,
        'info'
      );
    }

    return anyReduced;
  }

  private async applyStrictAutoDecimateToSlot(
    app: any,
    plan: AssetPackPlan,
    slot: AssetPackSlot,
    settings: AssetPackSettings
  ): Promise<void> {
    const { maxPolygons, policy } = this.getAssetPolygonBudget(app);
    const rootNode = this.findSlotRootNode(app, slot);
    if (!rootNode || rootNode.isDisposed()) return;

    const childMeshes = rootNode
      .getChildMeshes(false)
      .filter((m): m is Mesh => m instanceof Mesh && !m.isDisposed());

    if (policy.autoDecimateFallback && childMeshes.length > 0) {
      const reduced = await this.decimateAssetMeshesToBudget(
        app,
        slot.name,
        childMeshes,
        maxPolygons,
        policy
      );
      if (reduced) {
        slot.triangles = childMeshes.reduce((sum, m) => {
          if (typeof app?.service?.getMeshTriangleCount === 'function') {
            return sum + app.service.getMeshTriangleCount(m);
          }
          const idx = m.getTotalIndices();
          return sum + (idx > 0 ? Math.floor(idx / 3) : Math.floor(m.getTotalVertices() / 3));
        }, 0);
        this.reflowLayout(app, plan.slots, settings);
      }
    }

    slot.status = 'done';
    slot.error = undefined;
    app?.service?.updateStats?.();
    app.updateOutliner?.();
    app.updateSceneGUI?.();
    app?.service?.events?.onSceneModified?.();
    this.callbacks.onSlotUpdate?.(slot);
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
      service.updateStats?.();
      app.updateOutliner?.();
      app.updateSceneGUI?.();
      service.events?.onSceneModified?.();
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
    app?.service?.updateStats?.();
    app.updateOutliner?.();
    app.updateSceneGUI?.();
    app?.service?.events?.onSceneModified?.();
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
    const roots: TransformNode[] = [];
    for (const slot of plan.slots) {
      const rootNode = this.findSlotRootNode(app, slot);
      if (rootNode) roots.push(rootNode);
    }
    return exportNodeRootsAsCombinedGlb(app, roots, filenameOverride || plan.packName, 'asset_pack');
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
    const items = plan.slots
      .map((slot) => {
        const rootNode = this.findSlotRootNode(app, slot);
        if (!rootNode) return null;
        return {
          label: slot.name,
          slug: slot.nodeName || slot.name,
          rootNode,
          buildManifestEntry: ({ file, savedPosition }: { file: string; savedPosition: Vector3 }) => ({
            id: slot.id,
            name: slot.name,
            nodeName: slot.nodeName,
            file,
            category: slot.category,
            boundsMeters: slot.boundsSize || slot.targetSize,
            gridPositionMeters: [round3(savedPosition.x), round3(savedPosition.y), round3(savedPosition.z)],
            triangles: slot.triangles || 0,
            meshCount: slot.meshCount || 0,
            prompt: slot.prompt,
          }),
        };
      })
      .filter((it): it is NonNullable<typeof it> => it !== null);

    return exportNodeRootsAsIndividualGlbZip(app, items, {
      baseNameInput: filenameOverride || plan.packName,
      fallbackSlug: 'asset_pack',
      zipSuffix: '_assets.zip',
      manifestFilename: 'manifest.json',
      buildManifest: (assets) => ({
        generator: 'Mesh Editor AI Asset Pack',
        generatedAt: new Date().toISOString(),
        packName: plan.packName,
        styleBible: plan.styleBible,
        assetCount: assets.length,
        assets,
      }),
    });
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
