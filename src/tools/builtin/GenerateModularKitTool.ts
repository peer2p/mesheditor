import { Mesh, TransformNode } from '@babylonjs/core';
import { AbstractTool } from '../AbstractTool';
import { ToolExecutionContext } from '../ToolExecutionContext';
import { getPolygonBudgetPolicy } from '../../ai/polygonBudgetPolicy';
import { round3 } from '../../assetPack/batchPipeline';
import {
  alignSocketsToGeometry,
  analyzeHeroAsset,
  applyKitGridLayout,
  applyLiveSnapAssembly,
  attachSocketNodes,
  buildDefaultHeroSockets,
  buildModularKitManifest,
  buildModularKitPlannerSystemPrompt,
  buildModularKitPlannerUserPrompt,
  buildModularKitWorkerSystemPrompt,
  buildModularKitWorkerUserPrompt,
  computeDefaultModuleGeometrySpec,
  createDefaultModularKitSettings,
  createModularKitId,
  describeModuleSemantics,
  getArchetypePreset,
  getModuleCatalogEntry,
  HeroAssetDNA,
  MODULAR_KIT_ARCHETYPES,
  MODULAR_MODULE_CATALOG,
  ModularKitArchetype,
  ModularKitManifest,
  ModularKitModuleType,
  ModularKitPlan,
  ModularKitRunner,
  ModularKitSettings,
  ModularKitSlot,
  ModularLayoutMode,
  ModularMaterialMode,
  parseModularKitPlanResponse,
  resolveSelectedHeroRootWithInfo,
  sanitizeKitNodeName,
  snapDimensionToStep,
  validateModuleSeams,
  wrapScriptWithHeroMaterialHelper,
} from '../../modularKit';

interface CallerModuleInput {
  name?: string;
  moduleType?: ModularKitModuleType;
  prompt?: string;
  description?: string;
}

const COMPACT_MODULAR_EXECUTION_RULES = [
  'Execute each module sequentially with `mesheditor_execute_babylon_code` (or `modeler_execute_babylon_code`).',
  'NEVER call `service.clearModel()`, NEVER call `scene.dispose()`, and NEVER modify or delete the Hero Asset or previously built kit modules.',
  'Prefix EVERY mesh name with `slot.prefix` (e.g. `const P = "Kit_01_OuterCorner_";`) to avoid name collisions.',
  'Include the provided `sharedMaterialHelperPreamble` (or call `scene.getMaterialByName(...)`) to bind directly to the live Hero Asset PBR material instances in `shared_strict` / `shared_with_accents` modes.',
  'Wrap all top-level meshes of each module under a dedicated root `TransformNode` named `slot.nodeName` with `root.metadata = { isModularKitRoot: true, modularKitSlotId: slot.id, moduleType: slot.moduleType }`.',
  'Keep Y = 0 as ground level and keep the grid intersection center at local (0, 0, 0) — NEVER shift corners or T-junctions away from (0, 0, 0).',
  'After creating all modules, call `mesheditor_generate_modular_kit` with `{ action: "finalize", layoutMode: "snap_test" }` to auto-align Socket_* TransformNodes flush onto real mesh end-faces, harmonize shared materials/UVs, test Socket-to-Socket assembly, and persist the Agent-ready `kit-manifest.json` in scene metadata.',
];

function findHeroByNameOrSelection(
  context: ToolExecutionContext,
  heroNodeName?: string
): { root: TransformNode | Mesh; autoPicked: boolean } | null {
  const scene = context.scene;
  const service = context.service;
  if (!scene) return null;

  if (heroNodeName && heroNodeName.trim()) {
    const q = heroNodeName.trim().toLowerCase();
    const tnExact = scene.transformNodes.find(
      (n) => !n.isDisposed() && !service?.isEditorHelper?.(n) && n.name.toLowerCase() === q
    );
    if (tnExact) return { root: tnExact, autoPicked: false };

    const meshExact = scene.meshes.find(
      (m) => m instanceof Mesh && !m.isDisposed() && !service?.isEditorHelper?.(m) && m.name.toLowerCase() === q
    ) as Mesh | undefined;
    if (meshExact) return { root: meshExact, autoPicked: false };

    const tnPartial = scene.transformNodes.find(
      (n) => !n.isDisposed() && !service?.isEditorHelper?.(n) && n.name.toLowerCase().includes(q)
    );
    if (tnPartial) return { root: tnPartial, autoPicked: false };
  }

  return resolveSelectedHeroRootWithInfo({ service }, { fallbackToSingleSceneAsset: true });
}

function collectExistingNodeNames(context: ToolExecutionContext): Set<string> {
  const names = new Set<string>();
  const scene = context.scene;
  if (!scene) return names;
  for (const tn of scene.transformNodes || []) {
    if (tn && !tn.isDisposed() && tn.name) names.add(tn.name);
  }
  for (const m of scene.meshes || []) {
    if (m && !m.isDisposed() && m.name) names.add(m.name);
  }
  return names;
}

function buildSequentialModuleInstructions(
  kitName: string,
  slot: ModularKitSlot,
  placement: { x: number; y: number; z: number }
): string {
  const safeKitName = JSON.stringify(kitName);
  const safeDisplayName = JSON.stringify(slot.name);
  const safeNodeName = JSON.stringify(slot.nodeName);
  const safeSlotId = JSON.stringify(slot.id);
  const safeType = JSON.stringify(slot.moduleType);
  return [
    '',
    '=== SEQUENTIAL MCP MODULAR KIT GROUPING & PLACEMENT (MANDATORY) ===',
    `1. Create a root TransformNode named ${safeNodeName}:`,
    `   const root = new BABYLON.TransformNode(${safeNodeName}, scene);`,
    `   root.metadata = { isModularKitRoot: true, modularKitName: ${safeKitName}, moduleDisplayName: ${safeDisplayName}, modularKitSlotId: ${safeSlotId}, moduleType: ${safeType} };`,
    '2. Build all geometry grounded at Y = 0 around the local grid intersection (0, 0, 0) so every declared socket plane meets the structural cross-section flush, and parent every top-level mesh to `root` (`mesh.parent = root`).',
    `3. Place the finished root node at its non-overlapping gallery coordinate: root.position.set(${placement.x}, ${placement.y}, ${placement.z});`,
    '4. NEVER call `service.clearModel()` and NEVER dispose or modify the Hero Asset or previously created kit modules.',
    '5. Execute this script via `mesheditor_execute_babylon_code` (or `modeler_execute_babylon_code`).',
  ].join('\n');
}

function persistKitStateToSceneMetadata(
  context: ToolExecutionContext,
  heroDNA: HeroAssetDNA,
  plan: ModularKitPlan,
  settings: ModularKitSettings,
  manifest: ModularKitManifest
): void {
  const scene = context.scene;
  if (!scene) return;
  const serializableHero = (({ referenceSheetDataUrl: _omit, ...rest }) => rest)(heroDNA);
  const state = {
    version: 1 as const,
    savedAt: new Date().toISOString(),
    heroDNA: serializableHero,
    settings,
    plan,
    manifest,
  };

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

  // Sync live tool UI if ModularKitExpanderEditorTool is attached to the host service
  if (context.service?.modularKitStateProvider?.restoreState) {
    void context.service.modularKitStateProvider.restoreState(state);
  }
}

export class GenerateModularKitTool extends AbstractTool {
  public readonly name = 'modeler_generate_modular_kit';
  public readonly description =
    'Expands an existing Hero Asset in the live 3D scene into a grid-locked, snap-compatible modular kit (corners, T-junctions, doorways, windows, damaged variants, stairs, end caps) with shared Hero PBR materials, standardized Socket_* TransformNodes, 1-click Live Snap Test welding, and an Agent-ready kit-manifest.json persisted in scene metadata. Supports actions: "plan" (default — analyzes Hero DNA and returns ready-to-execute per-module Script-First prompts), "finalize" (aligns sockets flush onto built geometry, enforces shared materials, runs Live Snap Test or Kit Grid, and updates scene metadata manifest), and "manifest" (returns the live kit-manifest.json for level assembly).';

  public readonly parameters = {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['plan', 'finalize', 'manifest'],
        description:
          'Operation mode: "plan" (default) analyzes the Hero Asset and returns ready-to-execute per-module prompts & grid placements; "finalize" aligns sockets flush onto built Kit_* modules, runs Live Snap Test or Kit Grid, and updates the persisted kit-manifest.json; "manifest" returns the live Agent-ready kit-manifest.json from the scene.',
      },
      heroNodeName: {
        type: 'string',
        description:
          'Optional name of the Hero Asset root TransformNode or Mesh in the scene. Defaults to the currently selected asset (or the sole asset in the scene).',
      },
      kitName: {
        type: 'string',
        description: 'Optional title for the modular kit (e.g. "Dungeon Stone Wall Kit").',
      },
      archetype: {
        type: 'string',
        enum: MODULAR_KIT_ARCHETYPES.map((a) => a.id),
        description:
          'Modular kit archetype ("wall_dungeon", "bridge_walkway", "corridor_tunnel", "fence_railing", "floor_platform", "custom"). Defaults to "wall_dungeon".',
      },
      materialMode: {
        type: 'string',
        enum: ['shared_with_accents', 'shared_strict', 'style_match'],
        description:
          'Material sharing strategy: "shared_with_accents" (default, reuses live Hero materials for primary structure + allows accents), "shared_strict" (Hero materials only), or "style_match" (new PBR materials matching Hero palette).',
      },
      snapStep: {
        type: 'number',
        description: 'Optional grid rounding increment in meters (0 = exact hero bounds, or 0.25 / 0.5 / 1.0).',
      },
      moduleTypes: {
        type: 'array',
        items: {
          type: 'string',
          enum: [...MODULAR_MODULE_CATALOG.map((m) => m.type), 'custom'],
        },
        description:
          'List of modular piece types to generate (e.g. ["corner_outer_90", "t_junction", "doorway_arch", "damaged_variant"]). Defaults to the archetype recommended set.',
      },
      modules: {
        type: 'array',
        description:
          'Optional structured module specifications [{ name, moduleType?, prompt? }] to turn directly into grid-locked prompts without requiring an internal editor LLM.',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            moduleType: { type: 'string' },
            prompt: { type: 'string' },
          },
          required: ['name'],
        },
      },
      extraInstructions: {
        type: 'string',
        description: 'Optional additional design constraints (e.g. "Keep doorway clearance >= 2.2m tall").',
      },
      layoutMode: {
        type: 'string',
        enum: ['snap_test', 'grid'],
        description:
          'Layout mode for "finalize": "snap_test" (default — welds modules flush Socket-to-Socket with collision checks) or "grid" (aligned gallery grid).',
      },
      showSocketOverlays: {
        type: 'boolean',
        description: 'Show or hide 3D viewport Socket_* direction arrows and profile frames during "finalize" (default true).',
      },
      padding: {
        type: 'number',
        description: 'Clear gallery spacing in meters between modules in Kit Grid layout (default 1.0).',
      },
      maxPolygonsPerModule: {
        type: 'integer',
        description: 'Optional per-module triangle ceiling (defaults to editor AI polygon budget or 20000).',
      },
      useEditorPlanner: {
        type: 'boolean',
        description:
          'When `modules` is omitted and Mesh Editor has a configured AI provider, run Phase-1 planning inside the editor (default false for fast deterministic MCP responses).',
      },
      includeFullScriptGuide: {
        type: 'boolean',
        description:
          'If true, includes the complete Script-First Babylon.js worker system prompt in `workerSystemPrompt` (default false for compact responses).',
      },
    },
  };

  public async execute(args: any, context: ToolExecutionContext): Promise<string> {
    const action = String(args?.action || 'plan').trim().toLowerCase() as 'plan' | 'finalize' | 'manifest';
    const service = context.service;
    const scene = context.scene;
    if (!scene || !service) {
      throw new Error('No active 3D scene available.');
    }

    const appShim = { service };
    const existingMetaState = (scene.metadata as any)?.meshEditor?.tools?.modularKit || null;

    // -----------------------------------------------------------------------
    // ACTION: "manifest" — return live Agent-ready kit-manifest.json
    // -----------------------------------------------------------------------
    if (action === 'manifest') {
      if (existingMetaState?.manifest && !args?.heroNodeName) {
        return JSON.stringify(
          {
            status: 'ok',
            source: 'scene_metadata',
            manifest: existingMetaState.manifest,
          },
          null,
          2
        );
      }

      const heroResolved = findHeroByNameOrSelection(context, args?.heroNodeName || existingMetaState?.heroDNA?.rootNodeName);
      if (!heroResolved) {
        return JSON.stringify(
          {
            status: 'empty',
            message: 'No Modular Kit manifest found in scene metadata and no Hero Asset could be resolved.',
          },
          null,
          2
        );
      }

      const archetype = (args?.archetype || existingMetaState?.settings?.archetype || 'wall_dungeon') as ModularKitArchetype;
      const heroDNA = await analyzeHeroAsset(appShim, heroResolved.root, {
        archetype,
        snapStep: typeof args?.snapStep === 'number' ? args.snapStep : existingMetaState?.heroDNA?.gridPitch?.snapStep ?? 0,
        captureReferenceSheet: false,
      });
      const settings: ModularKitSettings = {
        ...createDefaultModularKitSettings(),
        ...(existingMetaState?.settings || {}),
        archetype,
      };
      const plan: ModularKitPlan = existingMetaState?.plan
        ? { ...existingMetaState.plan, slots: [...(existingMetaState.plan.slots || [])] }
        : {
            kitName: args?.kitName || `${heroDNA.displayName} Modular Kit`,
            styleNotes: `Grid-locked modular kit derived from ${heroDNA.displayName}.`,
            materialMode: settings.materialMode,
            slots: [],
          };

      const runner = new ModularKitRunner();
      runner.adoptExistingSceneKitModules(appShim, heroDNA, plan);
      const manifest = runner.rebuildManifest(appShim, heroDNA, plan, settings, undefined, false)!;
      persistKitStateToSceneMetadata(context, heroDNA, plan, settings, manifest);

      return JSON.stringify(
        {
          status: 'ok',
          source: 'live_scene_scan',
          manifest,
        },
        null,
        2
      );
    }

    // Resolve Hero Asset for "plan" and "finalize"
    const heroResolved = findHeroByNameOrSelection(context, args?.heroNodeName || existingMetaState?.heroDNA?.rootNodeName);
    if (!heroResolved) {
      throw new Error(
        'No Hero Asset found. Select an existing 3D mesh/group in the scene or pass `heroNodeName` to expand it into a modular kit.'
      );
    }

    const archetype = (args?.archetype || existingMetaState?.settings?.archetype || 'wall_dungeon') as ModularKitArchetype;
    const preset = getArchetypePreset(archetype);
    const materialMode = (args?.materialMode || existingMetaState?.settings?.materialMode || 'shared_with_accents') as ModularMaterialMode;
    const snapStep =
      typeof args?.snapStep === 'number' && Number.isFinite(args.snapStep)
        ? Math.max(0, args.snapStep)
        : existingMetaState?.heroDNA?.gridPitch?.snapStep ?? 0;

    const heroDNA = await analyzeHeroAsset(appShim, heroResolved.root, {
      archetype,
      snapStep,
      captureReferenceSheet: false,
    });
    // Align & attach Hero sockets immediately so Hero is ready for snapping
    heroDNA.heroSockets = alignSocketsToGeometry(heroResolved.root, heroDNA.heroSockets, heroDNA, service);
    attachSocketNodes(scene, heroResolved.root, heroDNA.heroSockets);

    const padding =
      typeof args?.padding === 'number' && Number.isFinite(args.padding)
        ? Math.max(0.2, Math.min(20, args.padding))
        : 1.0;

    // -----------------------------------------------------------------------
    // ACTION: "finalize" — align sockets, snap/layout, persist manifest
    // -----------------------------------------------------------------------
    if (action === 'finalize') {
      const layoutMode: ModularLayoutMode = args?.layoutMode === 'grid' ? 'grid' : 'snap_test';
      const showSocketOverlays = args?.showSocketOverlays !== false;
      const settings: ModularKitSettings = {
        ...createDefaultModularKitSettings(),
        ...(existingMetaState?.settings || {}),
        archetype,
        materialMode,
        layoutMode,
        showSocketOverlays,
        galleryPadding: padding,
      };
      const plan: ModularKitPlan = existingMetaState?.plan
        ? {
            kitName: args?.kitName || existingMetaState.plan.kitName || `${heroDNA.displayName} Modular Kit`,
            styleNotes: existingMetaState.plan.styleNotes || '',
            materialMode,
            slots: [...(existingMetaState.plan.slots || [])],
          }
        : {
            kitName: args?.kitName || `${heroDNA.displayName} Modular Kit`,
            styleNotes: `Grid-locked modular kit derived from ${heroDNA.displayName}.`,
            materialMode,
            slots: [],
          };

      const runner = new ModularKitRunner();
      runner.adoptExistingSceneKitModules(appShim, heroDNA, plan);

      // Align sockets flush onto every built module and validate seams
      const seamReport: Array<{ nodeName: string; name: string; ok: boolean; warnings: string[]; socketCount: number }> = [];
      for (const slot of plan.slots) {
        const rootNode = runner.findSlotRootNode(appShim, slot);
        if (!rootNode) continue;
        slot.sockets = alignSocketsToGeometry(rootNode, slot.sockets, heroDNA, service);
        attachSocketNodes(scene, rootNode, slot.sockets);
        const validation = validateModuleSeams(rootNode, slot, heroDNA, service);
        slot.boundsSize = validation.actualSize;
        slot.seamWarnings = validation.warnings;
        slot.status = 'done';
        seamReport.push({
          nodeName: slot.nodeName,
          name: slot.name,
          ok: validation.ok,
          warnings: validation.warnings,
          socketCount: slot.sockets.length,
        });
      }

      const layoutResult = runner.applyLayoutAndOverlays(appShim, heroDNA, plan, settings);
      const manifest = runner.rebuildManifest(appShim, heroDNA, plan, settings, undefined, false)!;
      persistKitStateToSceneMetadata(context, heroDNA, plan, settings, manifest);
      service.setDocumentDirty?.(true);

      return JSON.stringify(
        {
          status: 'finalized',
          kitName: plan.kitName,
          layoutMode,
          placedCount: layoutResult.placedCount,
          snappedSocketPairs: layoutResult.snappedPairs,
          seamReport,
          manifest,
        },
        null,
        2
      );
    }

    // -----------------------------------------------------------------------
    // ACTION: "plan" (default) — prepare Hero DNA, sockets, placements & prompts
    // -----------------------------------------------------------------------
    const aiAgent = context.aiAgent;
    const cfg = aiAgent?.config;
    const rawMaxPoly =
      typeof args?.maxPolygonsPerModule === 'number' && Number.isFinite(args.maxPolygonsPerModule)
        ? args.maxPolygonsPerModule
        : typeof cfg?.maxPolygons === 'number' && Number.isFinite(cfg.maxPolygons)
          ? cfg.maxPolygons
          : 20000;
    const maxPolygons = Math.max(500, Math.round(rawMaxPoly));
    const budgetPolicy = getPolygonBudgetPolicy(cfg?.polygonBudgetMode);

    const callerModules: CallerModuleInput[] = Array.isArray(args?.modules) ? args.modules : [];
    const requestedTypes: ModularKitModuleType[] =
      Array.isArray(args?.moduleTypes) && args.moduleTypes.length > 0
        ? (args.moduleTypes as ModularKitModuleType[])
        : callerModules.length > 0
        ? callerModules.map((m) => (m.moduleType || 'custom') as ModularKitModuleType)
        : [...preset.recommendedModules];

    const extraInstructions = String(args?.extraInstructions || '').trim();
    const kitName =
      String(args?.kitName || '').trim() || `${heroDNA.displayName} Modular Kit`;

    const existingNames = collectExistingNodeNames(context);
    let plan: ModularKitPlan;
    let planningSource: 'caller_modules' | 'editor_llm_planner' | 'archetype_synthesis' = 'archetype_synthesis';

    if (callerModules.length > 0) {
      const usedNames = new Set<string>(existingNames);
      const slots: ModularKitSlot[] = callerModules.map((raw, idx) => {
        const mType = (raw.moduleType || 'custom') as ModularKitModuleType;
        const cat = getModuleCatalogEntry(mType);
        const geom = computeDefaultModuleGeometrySpec(heroDNA, mType);
        const name = String(raw.name || cat.label).trim() || cat.label;
        const nodeName = sanitizeKitNodeName(name, idx, usedNames);
        usedNames.add(nodeName);
        const prompt =
          String(raw.prompt || raw.description || '').trim() ||
          `Build a snap-compatible ${name} matching "${heroDNA.displayName}" (${geom.targetSize.join(' x ')}m) with flush seams at every socket plane.`;
        return {
          id: createModularKitId('mod'),
          index: idx,
          name,
          nodeName,
          moduleType: mType,
          gridFootprint: geom.gridFootprint,
          targetSize: geom.targetSize,
          sockets: geom.sockets,
          prompt,
          enabled: true,
          status: 'planned',
        };
      });
      plan = {
        kitName,
        styleNotes: `Grid-locked modular kit derived from ${heroDNA.displayName} (${heroDNA.gridPitch.x}m x ${heroDNA.gridPitch.y}m x ${heroDNA.gridPitch.z}m).`,
        materialMode,
        slots,
      };
      planningSource = 'caller_modules';
    } else if (args?.useEditorPlanner === true && aiAgent?.isAIConfigured?.()) {
      const systemPrompt = buildModularKitPlannerSystemPrompt();
      const userPrompt = buildModularKitPlannerUserPrompt({
        heroDNA,
        materialMode,
        selectedModuleTypes: requestedTypes,
        extraInstructions,
        maxPolygons,
        polygonBudgetMode: budgetPolicy.mode,
      });
      const rawReply = await aiAgent.sendPlainChat(
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        undefined,
        'modular_kit'
      );
      plan = parseModularKitPlanResponse(rawReply, heroDNA, materialMode, requestedTypes);
      if (args?.kitName) plan.kitName = kitName;
      planningSource = 'editor_llm_planner';
    } else {
      const usedNames = new Set<string>(existingNames);
      const slots: ModularKitSlot[] = requestedTypes.map((mType, idx) => {
        const cat = getModuleCatalogEntry(mType);
        const geom = computeDefaultModuleGeometrySpec(heroDNA, mType);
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
          prompt: `Build a snap-compatible ${cat.label} matching "${heroDNA.displayName}" (${geom.targetSize.join(' x ')}m). ${cat.description}${extraInstructions ? ` Extra notes: ${extraInstructions}` : ''}`,
          enabled: true,
          status: 'planned',
        };
      });
      plan = {
        kitName,
        styleNotes: `Grid-locked modular kit derived from ${heroDNA.displayName} (${heroDNA.gridPitch.x}m x ${heroDNA.gridPitch.y}m x ${heroDNA.gridPitch.z}m).`,
        materialMode,
        slots,
      };
      planningSource = 'archetype_synthesis';
    }

    // Compute clean non-overlapping gallery coordinates beside the Hero Asset
    const cellStep = Math.max(heroDNA.gridPitch.x, heroDNA.gridPitch.z) + padding;
    const cols = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(plan.slots.length + 1))));
    const heroOriginX = round3(heroResolved.root.position.x);
    const heroOriginZ = round3(heroResolved.root.position.z);

    const settings: ModularKitSettings = {
      ...createDefaultModularKitSettings(),
      archetype,
      materialMode,
      selectedModuleTypes: requestedTypes,
      extraInstructions,
      galleryPadding: padding,
    };

    const sharedMaterialHelperPreamble = wrapScriptWithHeroMaterialHelper('', heroDNA).trim();

    const modulesOutput = plan.slots.map((slot, idx) => {
      const gridIndex = idx + 1; // index 0 is Hero
      const col = gridIndex % cols;
      const row = Math.floor(gridIndex / cols);
      const placement = {
        x: round3(heroOriginX + col * cellStep),
        y: 0,
        z: round3(heroOriginZ + row * cellStep),
        row,
        col,
      };

      const baseWorkerPrompt = buildModularKitWorkerUserPrompt(plan, heroDNA, slot);
      const prompt =
        baseWorkerPrompt +
        buildSequentialModuleInstructions(plan.kitName, slot, {
          x: placement.x,
          y: placement.y,
          z: placement.z,
        });

      return {
        index: slot.index,
        order: slot.index + 1,
        id: slot.id,
        name: slot.name,
        nodeName: slot.nodeName,
        prefix: `${slot.nodeName}_`,
        moduleType: slot.moduleType,
        semantics: describeModuleSemantics(slot.moduleType, slot.sockets),
        targetSize: slot.targetSize,
        sockets: slot.sockets,
        placement,
        prompt,
      };
    });

    const manifest = buildModularKitManifest({
      heroDNA,
      plan,
      settings,
      heroRoot: heroResolved.root,
      findSlotRoot: () => null,
    });
    persistKitStateToSceneMetadata(context, heroDNA, plan, settings, manifest);

    const responsePayload: Record<string, any> = {
      status: 'ready',
      action: 'plan',
      planningSource,
      kitName: plan.kitName,
      archetype,
      materialMode,
      moduleCount: modulesOutput.length,
      maxPolygonsPerModule: maxPolygons,
      polygonBudgetMode: budgetPolicy.mode,
      heroDNA: {
        rootNodeName: heroDNA.rootNodeName,
        displayName: heroDNA.displayName,
        boundsSize: heroDNA.boundsSize,
        gridPitch: heroDNA.gridPitch,
        primaryAxis: heroDNA.primaryAxis,
        defaultProfile: heroDNA.defaultProfile,
        heroSockets: heroDNA.heroSockets,
        crossSections: heroDNA.crossSections,
        materials: heroDNA.materials,
      },
      sharedMaterialHelperPreamble,
      sharedExecutionRules: COMPACT_MODULAR_EXECUTION_RULES,
      nextSteps: `Execute each of the ${modulesOutput.length} module prompts sequentially (order 1..${modulesOutput.length}) via \`mesheditor_execute_babylon_code\` (prepending \`sharedMaterialHelperPreamble\` so \`getHeroMaterial(...)\` binds to the live Hero materials). After all modules are created, call \`mesheditor_generate_modular_kit\` with \`{ action: "finalize", layoutMode: "snap_test" }\` to align sockets flush to geometry, weld the kit Socket-to-Socket, and update the persisted Agent-ready \`kit-manifest.json\`.`,
      modules: modulesOutput,
      manifest,
    };

    if (args?.includeFullScriptGuide === true) {
      responsePayload.workerSystemPrompt = buildModularKitWorkerSystemPrompt(
        heroDNA,
        materialMode,
        maxPolygons,
        budgetPolicy.mode
      );
    }

    return JSON.stringify(responsePayload, null, 2);
  }
}
