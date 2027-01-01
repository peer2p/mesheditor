import { Mesh } from '@babylonjs/core';
import { AbstractTool } from '../AbstractTool';
import { ToolExecutionContext } from '../ToolExecutionContext';
import { getPolygonBudgetPolicy } from '../../ai/polygonBudgetPolicy';
import {
  ASSET_PACK_THEME_PRESETS,
  AssetPackPlan,
  AssetPackSlot,
  AssetPackStyleBible,
  Bounds2D,
  buildAssetPackPlannerSystemPrompt,
  buildAssetPackPlannerUserPrompt,
  buildAssetWorkerSystemPrompt,
  buildAssetWorkerUserPrompt,
  clampAssetCount,
  clampPadding,
  computeNonOverlappingPackOrigin,
  computeRowShelfLayout,
  createAssetPackId,
  createDefaultStyleBible,
  parseAssetPackPlanResponse,
  sanitizeAssetNodeName,
} from '../../assetPack';

interface CallerAssetInput {
  name?: string;
  category?: string;
  targetSize?: number[];
  prompt?: string;
  description?: string;
}

const COMPACT_BATCH_EXECUTION_RULES = [
  'Execute each asset sequentially with `mesheditor_execute_babylon_code` (or `modeler_execute_babylon_code`).',
  'NEVER call `service.clearModel()`, NEVER call `scene.dispose()`, and NEVER modify or delete existing scene meshes or previously built assets in the pack.',
  'Prefix EVERY mesh name and material name with the slot `prefix` (e.g. `const P = "Pack_01_WoodenBarrel_";`) to avoid collisions.',
  'Use 100% PBR materials (`createPBRMaterial`, `createFacadeMaterial`, `createWaterMaterial`, or `createPBRFromCanvas`). Never use `StandardMaterial`.',
  'Wrap all top-level meshes of each asset under a dedicated root `TransformNode` named `slot.nodeName`, centered locally around X = 0, Z = 0, grounded at Y = 0, facing +Z, then set `root.position.set(placement.x, 0, placement.z)`.',
  'Follow the shared `styleBible` palette, material roughness/metallic ranges, silhouette language, and per-asset polygon budget strictly across all slots so the pack looks cohesive.',
];

function clampDimension(val: unknown, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0.02) return fallback;
  return Math.round(Math.min(50, Math.max(0.05, n)) * 100) / 100;
}

function mergeStyleBible(
  base: AssetPackStyleBible,
  override?: Record<string, any>,
  themeHint?: string,
  maxPolygons?: number
): AssetPackStyleBible {
  const raw = override && typeof override === 'object' ? override : {};
  const rawPalette = Array.isArray(raw.palette)
    ? raw.palette
        .map((c: unknown) => String(c || '').trim())
        .filter((c: string) => /^#[0-9a-fA-F]{3,8}$/.test(c))
    : [];

  const defaultDetailBudget =
    typeof maxPolygons === 'number' && Number.isFinite(maxPolygons)
      ? `Up to ${Math.max(500, Math.round(maxPolygons)).toLocaleString()} triangles per asset (target ~${Math.round(Math.max(500, maxPolygons) * 0.85).toLocaleString()} tris) with clean primary/secondary/tertiary detail hierarchy and zero Z-fighting.`
      : base.detailBudget;

  const fallbackSummary =
    themeHint && themeHint.trim()
      ? `${themeHint.trim()} Cohesive stylized 3D game assets with clean silhouettes, readable bevels, and coordinated PBR materials.`
      : base.summary;

  return {
    styleName: String(raw.styleName || raw.style_name || base.styleName).trim() || base.styleName,
    summary: String(raw.summary || fallbackSummary).trim() || base.summary,
    palette: rawPalette.length > 0 ? rawPalette.slice(0, 8) : base.palette,
    materialsGuidance:
      String(raw.materialsGuidance || raw.materials_guidance || base.materialsGuidance).trim() ||
      base.materialsGuidance,
    scaleGuidance:
      String(raw.scaleGuidance || raw.scale_guidance || base.scaleGuidance).trim() ||
      base.scaleGuidance,
    detailBudget:
      String(raw.detailBudget || raw.detail_budget || defaultDetailBudget).trim() ||
      defaultDetailBudget,
  };
}

function parseRequestedItemList(requestedItems: string): string[] {
  return String(requestedItems || '')
    .split(/[\n,;]+/)
    .map((item) => item.replace(/^[-*\d.)\s]+/, '').trim())
    .filter(Boolean);
}

function collectExistingNodeNames(context: ToolExecutionContext): Set<string> {
  const names = new Set<string>();
  const scene = context.scene;
  if (!scene) return names;
  for (const tn of scene.transformNodes || []) {
    if (tn && !tn.isDisposed() && tn.name) {
      names.add(tn.name);
    }
  }
  for (const m of scene.meshes || []) {
    if (m && !m.isDisposed() && m.name) {
      names.add(m.name);
    }
  }
  return names;
}

function computeExistingSceneBounds(context: ToolExecutionContext): Bounds2D | null {
  const scene = context.scene;
  const service = context.service;
  if (!scene) return null;

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let found = false;

  for (const m of scene.meshes || []) {
    if (
      !(m instanceof Mesh) ||
      m.isDisposed() ||
      !m.isEnabled() ||
      service?.isEditorHelper?.(m) ||
      service?.isGizmoMesh?.(m) ||
      m.getTotalVertices() === 0
    ) {
      continue;
    }
    m.computeWorldMatrix(true);
    m.refreshBoundingInfo(true, true);
    const bb = m.getBoundingInfo().boundingBox;
    if (bb.minimumWorld.x < minX) minX = bb.minimumWorld.x;
    if (bb.maximumWorld.x > maxX) maxX = bb.maximumWorld.x;
    if (bb.minimumWorld.z < minZ) minZ = bb.minimumWorld.z;
    if (bb.maximumWorld.z > maxZ) maxZ = bb.maximumWorld.z;
    found = true;
  }

  if (!found || !Number.isFinite(minX) || !Number.isFinite(maxX)) {
    return null;
  }
  return { minX, maxX, minZ, maxZ };
}

function buildSequentialPlacementInstructions(
  packName: string,
  slot: AssetPackSlot,
  placement: { x: number; y: number; z: number }
): string {
  const safePackName = JSON.stringify(packName);
  const safeDisplayName = JSON.stringify(slot.name);
  const safeNodeName = JSON.stringify(slot.nodeName);
  const safeSlotId = JSON.stringify(slot.id);
  return [
    '',
    '=== SEQUENTIAL MCP ROOT GROUPING & PLACEMENT (MANDATORY) ===',
    `1. Create a root TransformNode named ${safeNodeName}:`,
    `   const root = new BABYLON.TransformNode(${safeNodeName}, scene);`,
    `   root.metadata = { isAssetPackRoot: true, assetPackName: ${safePackName}, assetDisplayName: ${safeDisplayName}, assetPackSlotId: ${safeSlotId} };`,
    '2. Build all geometry for this asset centered locally around X = 0, Z = 0, grounded at Y = 0, facing +Z, and parent every top-level mesh of this asset to `root` (`mesh.parent = root`).',
    `3. Place the finished root node at its non-overlapping shelf-packed world coordinate: root.position.set(${placement.x}, ${placement.y}, ${placement.z});`,
    '4. NEVER call `service.clearModel()` and NEVER dispose or modify existing scene meshes or previously created assets.',
    '5. Execute this script via `mesheditor_execute_babylon_code` (or `modeler_execute_babylon_code`).',
  ].join('\n');
}

export class GenerateAssetPackTool extends AbstractTool {
  public readonly name = 'modeler_generate_asset_pack';
  public readonly description =
    'Generates a cohesive 3D Asset Pack plan with a unified Style Bible, collision-free node/material prefixes, non-overlapping Row/Shelf-Packing world coordinates (x, 0, z), and ready-to-execute per-asset Script-First prompts that the caller executes sequentially via mesheditor_execute_babylon_code. Works completely without an internal Mesh Editor API key when `assets`, `requestedItems`, or `preset` is provided, and can also run the editor Phase-1 planner when an AI provider is configured.';

  public readonly parameters = {
    type: 'object',
    properties: {
      packName: {
        type: 'string',
        description: 'Optional title for the asset pack (e.g. "Medieval Dungeon Props").',
      },
      themePrompt: {
        type: 'string',
        description:
          'Theme, setting, and art-direction brief describing the shared style, materials, and mood of the pack.',
      },
      requestedItems: {
        type: 'string',
        description:
          'Optional comma- or newline-separated list of desired 3D assets (e.g. "wooden barrel, iron torch, treasure chest").',
      },
      preset: {
        type: 'string',
        enum: ASSET_PACK_THEME_PRESETS.map((p) => p.id),
        description:
          'Optional built-in theme preset ("medieval_dungeon", "cozy_bakery", "scifi_corridor", "enchanted_forest").',
      },
      assetCount: {
        type: 'integer',
        description: 'Number of distinct assets to prepare (1 to 30; defaults to assets.length, preset count, or 6).',
      },
      styleBible: {
        type: 'object',
        description:
          'Optional shared Style Bible applied uniformly to every generated asset prompt for cohesive look & feel.',
        properties: {
          styleName: { type: 'string', description: 'Short style label (e.g. "Stylized Medieval Low-Poly PBR").' },
          summary: { type: 'string', description: 'Silhouette language, beveling, proportions, and mood.' },
          palette: {
            type: 'array',
            items: { type: 'string' },
            description: 'Coordinated hex color strings (e.g. ["#7c5132", "#475569", "#c8a96e"]).',
          },
          materialsGuidance: {
            type: 'string',
            description: 'Shared PBR roughness/metallic ranges, presets, and bump guidance.',
          },
          scaleGuidance: {
            type: 'string',
            description: 'Scale & orientation conventions (1 unit = 1m, grounded at Y = 0, facing +Z).',
          },
          detailBudget: {
            type: 'string',
            description: 'Target polygon complexity and primary/secondary/tertiary detail hierarchy per asset.',
          },
        },
      },
      assets: {
        type: 'array',
        description:
          'Optional structured list of assets to turn into unified Style-Bible prompts and shelf-packed placements without requiring an internal Mesh Editor LLM.',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Clean English asset name (e.g. "Iron-Bound Wooden Barrel").' },
            category: { type: 'string', description: 'Short category label (e.g. "Prop", "Furniture", "Lighting").' },
            targetSize: {
              type: 'array',
              items: { type: 'number' },
              description: 'Target dimensions [widthMeters, heightMeters, depthMeters], e.g. [0.7, 1.0, 0.7].',
            },
            prompt: {
              type: 'string',
              description: 'Specific modeling details for this individual asset.',
            },
          },
          required: ['name'],
        },
      },
      padding: {
        type: 'number',
        description: 'Minimum clear gap in meters between adjacent assets in the shelf-packed grid (default 0.8).',
      },
      maxRowWidth: {
        type: 'number',
        description: 'Optional maximum row width in meters (<= 0 auto-computes a balanced near-square layout).',
      },
      maxPolygonsPerAsset: {
        type: 'integer',
        description: 'Optional per-asset triangle ceiling (defaults to editor AI polygon budget or 25000).',
      },
      useEditorPlanner: {
        type: 'boolean',
        description:
          'When `assets` is omitted and Mesh Editor has a configured AI provider, run Phase-1 planning inside the editor (default true). Set false to stay 100% offline/deterministic.',
      },
      includeFullScriptGuide: {
        type: 'boolean',
        description:
          'If true, includes the complete Script-First Babylon.js worker system prompt in `workerSystemPrompt` (default false for compact responses).',
      },
    },
  };

  public async execute(args: any, context: ToolExecutionContext): Promise<string> {
    const presetEntry = args?.preset
      ? ASSET_PACK_THEME_PRESETS.find((p) => p.id === String(args.preset).trim())
      : undefined;

    const themePrompt = String(args?.themePrompt ?? presetEntry?.themePrompt ?? '').trim();
    const requestedItems = String(args?.requestedItems ?? presetEntry?.requestedItems ?? '').trim();
    const callerAssets: CallerAssetInput[] = Array.isArray(args?.assets) ? args.assets : [];

    const aiAgent = context.aiAgent;
    const cfg = aiAgent?.config;
    const rawMaxPoly =
      typeof args?.maxPolygonsPerAsset === 'number' && Number.isFinite(args.maxPolygonsPerAsset)
        ? args.maxPolygonsPerAsset
        : typeof cfg?.maxPolygons === 'number' && Number.isFinite(cfg.maxPolygons)
          ? cfg.maxPolygons
          : 25000;
    const maxPolygons = Math.max(500, Math.round(rawMaxPoly));
    const budgetPolicy = getPolygonBudgetPolicy(cfg?.polygonBudgetMode);

    const parsedRequestedList = parseRequestedItemList(requestedItems);
    const defaultCount =
      callerAssets.length > 0
        ? callerAssets.length
        : presetEntry?.assetCount ?? (parsedRequestedList.length > 0 ? parsedRequestedList.length : 6);
    const assetCount = clampAssetCount(
      typeof args?.assetCount === 'number' && Number.isFinite(args.assetCount)
        ? args.assetCount
        : defaultCount
    );

    const padding = clampPadding(
      typeof args?.padding === 'number' && Number.isFinite(args.padding) ? args.padding : 0.8
    );
    const maxRowWidth =
      typeof args?.maxRowWidth === 'number' && Number.isFinite(args.maxRowWidth) ? args.maxRowWidth : 0;

    const existingNodeNames = collectExistingNodeNames(context);
    const fallbackPackName =
      String(args?.packName || presetEntry?.label || '').trim() ||
      (themePrompt ? themePrompt.split(/[.,;\n]/)[0].trim().slice(0, 48) : 'AI Asset Pack') ||
      'AI Asset Pack';

    let plan: AssetPackPlan | null = null;
    let planningSource: 'caller_plan' | 'editor_llm_planner' | 'requested_items_synthesis' = 'caller_plan';

    if (callerAssets.length > 0) {
      // Case 1: Caller directly supplied structured asset specs (zero internal LLM calls required)
      const styleBible = mergeStyleBible(
        createDefaultStyleBible(),
        args?.styleBible,
        themePrompt,
        maxPolygons
      );
      const usedNames = new Set<string>(existingNodeNames);
      const sliced = callerAssets.slice(0, 30);
      const slots: AssetPackSlot[] = sliced.map((entry, index) => {
        const displayName = String(entry?.name || `Asset ${index + 1}`).trim() || `Asset ${index + 1}`;
        const nodeName = sanitizeAssetNodeName(displayName, index, usedNames);
        usedNames.add(nodeName);
        const rawSize = Array.isArray(entry?.targetSize) ? entry.targetSize : [1, 1, 1];
        const targetSize: [number, number, number] = [
          clampDimension(rawSize[0], 1.0),
          clampDimension(rawSize[1], 1.0),
          clampDimension(rawSize[2], 1.0),
        ];
        const baseSpec = String(entry?.prompt || entry?.description || '').trim();
        const prompt =
          baseSpec ||
          `Build a detailed, standalone 3D ${displayName} matching the shared Style Bible${themePrompt ? ` (${themePrompt})` : ''}.`;
        return {
          id: createAssetPackId('asset'),
          index,
          name: displayName,
          nodeName,
          category: String(entry?.category || 'Prop').trim() || 'Prop',
          targetSize,
          prompt,
          enabled: true,
          images: [],
          status: 'planned',
        };
      });

      plan = {
        packName: fallbackPackName,
        styleBible,
        slots,
      };
      planningSource = 'caller_plan';
    } else {
      const canUseEditorPlanner =
        args?.useEditorPlanner !== false &&
        Boolean(aiAgent?.isAIConfigured?.()) &&
        (Boolean(themePrompt) || Boolean(requestedItems) || (context.attachedImages?.length ?? 0) > 0);

      if (canUseEditorPlanner && aiAgent) {
        // Case 2: Use Mesh Editor's Phase-1 Art-Director Planner to produce cohesive Style Bible + N slots
        const attachedImages = Array.isArray(context.attachedImages) ? context.attachedImages : [];
        const plannerSys = buildAssetPackPlannerSystemPrompt();
        const plannerUsr = buildAssetPackPlannerUserPrompt({
          themePrompt,
          requestedItems,
          assetCount,
          hasGlobalImages: attachedImages.length > 0,
          globalImageCount: attachedImages.length,
          maxPolygons,
          polygonBudgetMode: budgetPolicy.mode,
        });

        context.onStatus?.(`Planning ${assetCount} asset(s) & shared Style Bible...`);
        let rawReply: string;
        if (attachedImages.length > 0 && typeof aiAgent.sendVisionChat === 'function') {
          rawReply = await aiAgent.sendVisionChat(
            plannerSys,
            plannerUsr,
            attachedImages,
            context.signal,
            'asset_pack'
          );
        } else {
          rawReply = await aiAgent.sendPlainChat(
            [
              { role: 'system', content: plannerSys },
              { role: 'user', content: plannerUsr },
            ],
            context.signal,
            'asset_pack'
          );
        }

        const planned = parseAssetPackPlanResponse(rawReply, assetCount, fallbackPackName, maxPolygons);
        // Ensure node names do not collide with any existing scene nodes
        const usedNames = new Set<string>(existingNodeNames);
        for (const slot of planned.slots) {
          slot.nodeName = sanitizeAssetNodeName(slot.name, slot.index, usedNames);
          usedNames.add(slot.nodeName);
        }
        plan = {
          packName: String(args?.packName || planned.packName || fallbackPackName).trim() || fallbackPackName,
          styleBible: args?.styleBible
            ? mergeStyleBible(planned.styleBible, args.styleBible, themePrompt, maxPolygons)
            : planned.styleBible,
          slots: planned.slots,
        };
        planningSource = 'editor_llm_planner';
      } else if (parsedRequestedList.length > 0) {
        // Case 3: No internal LLM configured (or disabled), but caller/preset gave concrete requested items
        const styleBible = mergeStyleBible(
          createDefaultStyleBible(),
          args?.styleBible,
          themePrompt,
          maxPolygons
        );
        const targetCount = Math.min(30, Math.max(1, assetCount));
        const itemNames: string[] = [];
        for (let i = 0; i < targetCount; i++) {
          if (i < parsedRequestedList.length) {
            itemNames.push(parsedRequestedList[i]);
          } else {
            itemNames.push(`Complementary Prop ${i + 1}`);
          }
        }
        const usedNames = new Set<string>(existingNodeNames);
        const slots: AssetPackSlot[] = itemNames.map((rawName, index) => {
          const displayName = rawName.charAt(0).toUpperCase() + rawName.slice(1);
          const nodeName = sanitizeAssetNodeName(displayName, index, usedNames);
          usedNames.add(nodeName);
          return {
            id: createAssetPackId('asset'),
            index,
            name: displayName,
            nodeName,
            category: 'Prop',
            targetSize: [1.0, 1.0, 1.0],
            prompt: `Build a standalone 3D ${displayName} with clear primary silhouette, secondary structural details, and grounded base matching the shared Style Bible${themePrompt ? ` for theme: ${themePrompt}` : ''}.`,
            enabled: true,
            images: [],
            status: 'planned',
          };
        });
        plan = {
          packName: fallbackPackName,
          styleBible,
          slots,
        };
        planningSource = 'requested_items_synthesis';
      } else {
        // Case 4: No internal LLM configured and no explicit asset list/preset -> return Art-Director planner prompt
        const plannerSystemPrompt = buildAssetPackPlannerSystemPrompt();
        const plannerUserPrompt = buildAssetPackPlannerUserPrompt({
          themePrompt: themePrompt || 'Stylized 3D game prop pack',
          requestedItems: '',
          assetCount,
          hasGlobalImages: false,
          globalImageCount: 0,
          maxPolygons,
          polygonBudgetMode: budgetPolicy.mode,
        });

        return JSON.stringify(
          {
            status: 'needs_plan',
            reason:
              'Mesh Editor has no internal AI provider configured (or `useEditorPlanner` is false) and no explicit `assets`, `requestedItems`, or `preset` list was provided.',
            nextStep:
              'Use `plannerSystemPrompt` and `plannerUserPrompt` to design a unified `styleBible` and `assets` array (length = assetCount), then call `mesheditor_generate_asset_pack` (or `modeler_generate_asset_pack`) again passing `{ packName, styleBible, assets }` to receive the shelf-packed coordinates and ready-to-execute per-asset prompts.',
            assetCount,
            maxPolygonsPerAsset: maxPolygons,
            availablePresets: ASSET_PACK_THEME_PRESETS.map((p) => ({
              id: p.id,
              label: p.label,
              assetCount: p.assetCount,
            })),
            plannerSystemPrompt,
            plannerUserPrompt,
          },
          null,
          2
        );
      }
    }

    // Compute guaranteed non-overlapping Row/Shelf-Packing world placements beside existing scene meshes
    const existingBounds = computeExistingSceneBounds(context);
    const anchor = computeNonOverlappingPackOrigin(existingBounds, padding);
    const layout = computeRowShelfLayout(
      plan.slots.map((slot) => ({
        id: slot.id,
        width: slot.targetSize[0],
        depth: slot.targetSize[2],
        height: slot.targetSize[1],
      })),
      {
        padding,
        maxRowWidth,
        originX: anchor.originX,
        originZ: anchor.originZ,
        centerPack: anchor.centerPack,
      }
    );

    const assetsOutput = plan.slots.map((slot) => {
      const placement = layout.byId.get(slot.id) || {
        x: anchor.originX,
        y: 0,
        z: anchor.originZ,
        row: 0,
        col: slot.index,
        width: slot.targetSize[0],
        depth: slot.targetSize[2],
      };

      const baseWorkerPrompt = buildAssetWorkerUserPrompt({
        packName: plan!.packName,
        styleBible: plan!.styleBible,
        slot,
        globalImageCount: 0,
        slotImageCount: 0,
        maxPolygons,
        polygonBudgetMode: budgetPolicy.mode,
      });

      const prompt =
        baseWorkerPrompt +
        buildSequentialPlacementInstructions(plan!.packName, slot, {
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
        category: slot.category,
        targetSize: slot.targetSize,
        placement: {
          x: placement.x,
          y: placement.y,
          z: placement.z,
          row: placement.row,
          col: placement.col,
        },
        prompt,
      };
    });

    const responsePayload: Record<string, any> = {
      status: 'ready',
      planningSource,
      packName: plan.packName,
      assetCount: assetsOutput.length,
      maxPolygonsPerAsset: maxPolygons,
      polygonBudgetMode: budgetPolicy.mode,
      styleBible: plan.styleBible,
      layoutSummary: {
        padding,
        rowCount: layout.rowCount,
        totalWidth: layout.totalWidth,
        totalDepth: layout.totalDepth,
        origin: { x: anchor.originX, z: anchor.originZ, centered: anchor.centerPack },
      },
      sharedExecutionRules: COMPACT_BATCH_EXECUTION_RULES,
      nextSteps: `Execute each of the ${assetsOutput.length} asset prompts sequentially (order 1..${assetsOutput.length}) by writing a standalone Script-First Babylon.js snippet for each asset and calling \`mesheditor_execute_babylon_code\`. After all assets are created, optionally call \`mesheditor_capture_screenshot\` to visually inspect the cohesive pack.`,
      assets: assetsOutput,
    };

    if (args?.includeFullScriptGuide === true) {
      responsePayload.workerSystemPrompt = buildAssetWorkerSystemPrompt();
    }

    return JSON.stringify(responsePayload, null, 2);
  }
}
