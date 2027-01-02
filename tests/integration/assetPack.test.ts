import { describe, expect, it, vi } from 'vitest';
import { Mesh, MeshBuilder, NullEngine, Scene, TransformNode } from '@babylonjs/core';
import {
  buildAssetPackPlannerSystemPrompt,
  buildAssetPackPlannerUserPrompt,
  buildAssetWorkerSystemPrompt,
  buildAssetWorkerUserPrompt,
  computeNonOverlappingPackOrigin,
  computeRowShelfLayout,
  createDefaultSettings,
  createDefaultStyleBible,
  extractBabylonScriptFromReply,
  hasAnyPlacementOverlap,
  parseAssetPackPlanResponse,
  AssetPackRunner,
  AssetPackPlan,
} from '../../src/assetPack';
import { AssetPackEditorTool, createBuiltinEditorTools } from '../../src/tools/editor';
import { createDefaultToolRegistry } from '../../src/tools/ToolRegistry';
import { GenerateAssetPackTool } from '../../src/tools/builtin/GenerateAssetPackTool';

describe('AI Asset Pack Generator Tool', () => {
  it('registers AssetPackEditorTool under Creation with compiled English EJS template', () => {
    const tools = createBuiltinEditorTools();
    const packTool = tools.find((t) => t.name === 'asset_pack');
    expect(packTool).toBeInstanceOf(AssetPackEditorTool);
    expect(packTool?.category).toBe('Creation');
    expect(packTool?.dialogId).toBe('dialog-asset-pack');
    expect(packTool?.menuLabel).toBe('AI Asset Pack');

    const html = (packTool as AssetPackEditorTool).getViewTemplate();
    expect(html).toContain('id="dialog-asset-pack"');
    expect(html).toContain('id="btnAssetPackPlan"');
    expect(html).toContain('id="btnAssetPackGenerate"');
    expect(html).toContain('id="btnAssetPackPause"');
    expect(html).toContain('id="btnAssetPackCancel"');
    expect(html).toContain('id="btnAssetPackExportGlb"');
    expect(html).toContain('id="btnAssetPackExportZip"');
    expect(html).toContain('id="assetPackConcurrencyInput"');
    expect(html).toContain('id="assetPackLiveBanner"');
    expect(html).toContain('<prompt-area');
    expect(html).toContain('history-id="asset-pack-theme"');
    expect(html).toContain('data-lucide="file-archive"');
    expect(html).not.toContain('data-lucide="image-plus"');
    expect(html).not.toContain('data-lucide="archive"');
    expect(html).not.toMatch(/Benutzer|Speichern|Fehler|Fertig|Werkzeug/i);
  });

  it('computes non-overlapping Row/Shelf-Packing layouts for mixed asset sizes', () => {
    const items = [
      { id: 'lantern', width: 0.4, depth: 0.4 },
      { id: 'crate', width: 1.1, depth: 1.0 },
      { id: 'stall', width: 3.6, depth: 2.2 },
      { id: 'barrel', width: 0.8, depth: 0.8 },
      { id: 'arch', width: 2.8, depth: 1.2 },
      { id: 'chest', width: 1.4, depth: 0.9 },
      { id: 'brazier', width: 0.9, depth: 0.9 },
    ];

    const padding = 0.8;
    const layout = computeRowShelfLayout(items, { padding, maxRowWidth: 6.0 });

    expect(layout.placements).toHaveLength(items.length);
    expect(layout.rowCount).toBeGreaterThanOrEqual(2);
    expect(hasAnyPlacementOverlap(layout.placements, padding - 1e-3)).toBe(false);
    for (const p of layout.placements) {
      expect(p.y).toBe(0);
    }

    // Offset beside existing scene bounds
    const anchor = computeNonOverlappingPackOrigin({ minX: -2, maxX: 4, minZ: -3, maxZ: 3 }, 1.0);
    expect(anchor.originX).toBeGreaterThan(4);
    expect(anchor.centerPack).toBe(false);
  });

  it('parses Phase 1 Planner JSON into a Style Bible and distinct root-named slots', () => {
    const sys = buildAssetPackPlannerSystemPrompt();
    const usr = buildAssetPackPlannerUserPrompt({
      themePrompt: 'Stylized medieval dungeon props',
      requestedItems: 'barrel, torch',
      assetCount: 3,
      hasGlobalImages: true,
      globalImageCount: 2,
    });
    expect(sys).toContain('styleBible');
    expect(usr).toContain('EXACTLY 3');
    expect(usr).toContain('2 image(s)');

    const rawReply = `Here is your pack plan:
\`\`\`json
{
  "packName": "Dungeon Props",
  "styleBible": {
    "styleName": "Stylized Dark Fantasy PBR",
    "summary": "Chunky beveled wood and forged iron.",
    "palette": ["#6b4423", "#3a404a", "#d9822b"],
    "materialsGuidance": "Rough oak and hammered dark steel.",
    "scaleGuidance": "1m = 1 unit, grounded at Y = 0.",
    "detailBudget": "800-1800 tris per asset"
  },
  "assets": [
    { "name": "Wooden Barrel", "category": "Container", "targetSize": [0.7, 1.0, 0.7], "prompt": "Iron-bound oak barrel." },
    { "name": "Wooden Barrel", "category": "Container", "targetSize": [0.8, 1.1, 0.8], "prompt": "Wide oak cask." },
    { "name": "Wall Torch", "category": "Lighting", "targetSize": [0.3, 0.9, 0.4], "prompt": "Forged iron sconce.", },
  ]
}
\`\`\``;

    const plan = parseAssetPackPlanResponse(rawReply, 3);
    expect(plan.packName).toBe('Dungeon Props');
    expect(plan.styleBible.palette).toEqual(['#6b4423', '#3a404a', '#d9822b']);
    expect(plan.slots).toHaveLength(3);
    expect(plan.slots[0].nodeName).toBe('Pack_01_WoodenBarrel');
    expect(plan.slots[1].nodeName).toBe('Pack_02_WoodenBarrel');
    expect(plan.slots[2].nodeName).toBe('Pack_03_WallTorch');
    expect(new Set(plan.slots.map((s) => s.nodeName)).size).toBe(3);
  });

  it('builds Script-First worker prompts and extracts/sanitizes Babylon.js scripts', () => {
    const styleBible = createDefaultStyleBible();
    const sys = buildAssetWorkerSystemPrompt();
    expect(sys).toContain('createPBRMaterial');
    expect(sys).toContain('ONE SINGLE SHOT');

    const user = buildAssetWorkerUserPrompt({
      packName: 'Dungeon Props',
      styleBible,
      slot: {
        id: 'slot_1',
        index: 0,
        name: 'Iron Crate',
        nodeName: 'Pack_01_IronCrate',
        category: 'Prop',
        targetSize: [1.0, 1.0, 1.0],
        prompt: 'Heavy reinforced cargo crate.',
        enabled: true,
        images: [{ id: 'img1', name: 'crate.png', dataUrl: 'data:image/png;base64,AA==' }],
        status: 'planned',
      },
      refinementHint: 'Make corner iron brackets thicker',
      globalImageCount: 1,
      slotImageCount: 1,
    });
    expect(user).toContain('const P = "Pack_01_IronCrate_";');
    expect(user).toContain('Make corner iron brackets thicker');
    expect(user).toContain('1 global style reference image(s)');
    expect(user).toContain('1 asset-specific reference image(s)');

    const script = extractBabylonScriptFromReply(`\`\`\`javascript
service.clearModel();
const box = createBeveledBox("Pack_01_IronCrate_Body", { width: 1, height: 1, depth: 1 });
return "Built crate";
\`\`\``);
    expect(script).toContain('createBeveledBox');
    expect(script).not.toContain('service.clearModel()');
  });

  it('runs hybrid-parallel LLM calls with bounded concurrency and atomic serial root TransformNode commits', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);

    const importedMeshes: Mesh[] = [];
    const groups: TransformNode[] = [];
    let activeLlmCalls = 0;
    let peakLlmCalls = 0;
    let activeCommits = 0;
    let peakCommits = 0;

    const mockApp: any = {
      service: {
        scene,
        importedMeshes,
        groups,
        selectedNodes: [],
        selectedMesh: null,
        isEditorHelper: () => false,
        isGizmoMesh: () => false,
        clearModel: vi.fn(),
        selectNodes: vi.fn(),
        focusOnTarget: vi.fn(),
        focusOnAll: vi.fn(),
        aiAgent: {
          isAIConfigured: () => true,
          getConfig: () => ({ model: 'test-model' }),
          sendPlainChat: vi.fn(async (messages: any[]) => {
            activeLlmCalls += 1;
            peakLlmCalls = Math.max(peakLlmCalls, activeLlmCalls);
            await new Promise((r) => setTimeout(r, 20));
            activeLlmCalls -= 1;

            const userText = String(messages[1]?.content || '');
            const prefixMatch = userText.match(/const P = "([^"]+)"/);
            const prefix = prefixMatch ? prefixMatch[1] : 'Asset_';
            const sizeMatch = userText.match(/Width\(X\) ≈ ([0-9.]+)m, Height\(Y\) ≈ ([0-9.]+)m, Depth\(Z\) ≈ ([0-9.]+)m/);
            const w = sizeMatch ? Number(sizeMatch[1]) : 1.0;
            const h = sizeMatch ? Number(sizeMatch[2]) : 1.0;
            const d = sizeMatch ? Number(sizeMatch[3]) : 1.0;
            return `\`\`\`javascript\n// MOCK_BUILD:${prefix}|${w}|${h}|${d}\n\`\`\``;
          }),
          sendVisionChat: vi.fn(async (_sys: string, userText: string) => {
            activeLlmCalls += 1;
            peakLlmCalls = Math.max(peakLlmCalls, activeLlmCalls);
            await new Promise((r) => setTimeout(r, 20));
            activeLlmCalls -= 1;
            const prefixMatch = userText.match(/const P = "([^"]+)"/);
            const prefix = prefixMatch ? prefixMatch[1] : 'Asset_';
            return `\`\`\`javascript\n// MOCK_BUILD:${prefix}|1.5|1.2|1.5\n\`\`\``;
          }),
          executeToolCall: vi.fn(async (_toolName: string, args: any) => {
            activeCommits += 1;
            peakCommits = Math.max(peakCommits, activeCommits);
            await new Promise((r) => setTimeout(r, 10));

            const code = String(args.code || '');
            const m = code.match(/MOCK_BUILD:([^|]+)\|([0-9.]+)\|([0-9.]+)\|([0-9.]+)/);
            const prefix = m ? m[1] : 'Mesh_';
            const w = m ? Number(m[2]) : 1;
            const h = m ? Number(m[3]) : 1;
            const d = m ? Number(m[4]) : 1;

            // Deliberately spawn offset from origin (x=5, y=3, z=-4) to verify local pivot normalization!
            const mesh = MeshBuilder.CreateBox(`${prefix}Box`, { width: w, height: h, depth: d }, scene);
            mesh.position.set(5, 3, -4);
            importedMeshes.push(mesh);

            activeCommits -= 1;
            return JSON.stringify({ status: 'ok', createdMeshes: [mesh.name] });
          }),
        },
      },
      updateOutliner: vi.fn(),
      updateSceneGUI: vi.fn(),
    };

    const plan: AssetPackPlan = {
      packName: 'Test Dungeon Pack',
      styleBible: createDefaultStyleBible(),
      slots: [
        {
          id: 's1',
          index: 0,
          name: 'Crate',
          nodeName: 'Pack_01_Crate',
          category: 'Prop',
          targetSize: [1.0, 1.0, 1.0],
          prompt: 'Wooden crate',
          enabled: true,
          images: [],
          status: 'planned',
        },
        {
          id: 's2',
          index: 1,
          name: 'Barrel',
          nodeName: 'Pack_02_Barrel',
          category: 'Prop',
          targetSize: [0.8, 1.2, 0.8],
          prompt: 'Oak barrel',
          enabled: true,
          images: [{ id: 'slot_ref_1', name: 'barrel.png', dataUrl: 'data:image/png;base64,AA==' }],
          status: 'planned',
        },
        {
          id: 's3',
          index: 2,
          name: 'Table',
          nodeName: 'Pack_03_Table',
          category: 'Furniture',
          targetSize: [2.2, 0.9, 1.2],
          prompt: 'Long wooden table',
          enabled: true,
          images: [],
          status: 'planned',
        },
        {
          id: 's4',
          index: 3,
          name: 'Brazier',
          nodeName: 'Pack_04_Brazier',
          category: 'Lighting',
          targetSize: [0.9, 1.4, 0.9],
          prompt: 'Iron fire brazier',
          enabled: true,
          images: [],
          status: 'planned',
        },
      ],
    };

    const settings = {
      ...createDefaultSettings(),
      concurrency: 2,
      padding: 0.8,
    };

    const runner = new AssetPackRunner();
    await runner.runBatch(mockApp, plan, settings, []);

    // Verify bounded hybrid parallelism (LLM parallel up to 2, commits strictly serial = 1)
    expect(peakLlmCalls).toBe(2);
    expect(peakCommits).toBe(1);
    // Slot 2 had a per-slot image -> used sendVisionChat; the other 3 used sendPlainChat
    expect(mockApp.service.aiAgent.sendVisionChat).toHaveBeenCalledTimes(1);
    expect(mockApp.service.aiAgent.sendPlainChat).toHaveBeenCalledTimes(3);

    // Every asset has its own root-level TransformNode on scene root (parent === null)
    const rootNodes = plan.slots.map((s) => runner.findSlotRootNode(mockApp, s));
    expect(rootNodes.every((n) => n !== null && n.parent === null)).toBe(true);
    expect(groups.length).toBe(4);

    // Verify zero overlap in world space and grounded at Y = 0
    const worldPlacements = rootNodes.map((root, i) => {
      const child = root!.getChildMeshes(false)[0];
      child.computeWorldMatrix(true);
      child.refreshBoundingInfo(true, true);
      const bb = child.getBoundingInfo().boundingBox;
      expect(bb.minimumWorld.y).toBeCloseTo(0, 2);
      return {
        id: plan.slots[i].id,
        x: root!.position.x,
        y: root!.position.y,
        z: root!.position.z,
        width: bb.maximumWorld.x - bb.minimumWorld.x,
        depth: bb.maximumWorld.z - bb.minimumWorld.z,
        row: 0,
        col: 0,
        minX: bb.minimumWorld.x,
        maxX: bb.maximumWorld.x,
        minZ: bb.minimumWorld.z,
        maxZ: bb.maximumWorld.z,
      };
    });
    expect(hasAnyPlacementOverlap(worldPlacements, 0.75)).toBe(false);

    // Test single-asset Re-Roll replaces only that root TransformNode cleanly
    const oldCrateNodeId = plan.slots[0].rootNodeUniqueId;
    await runner.regenerateSingleSlot(mockApp, plan, plan.slots[0], settings, [], 'Make it wider');
    expect(plan.slots[0].rootNodeUniqueId).not.toBe(oldCrateNodeId);
    expect(groups.length).toBe(4);
    expect(plan.slots[0].status).toBe('done');

    // Test deleting one slot removes only its root TransformNode & child meshes
    const deleted = runner.disposeSlotRootNode(mockApp, plan.slots[1], true);
    expect(deleted).toBe(true);
    expect(groups.length).toBe(3);

    // Clean up NullEngine
    scene.dispose();
    engine.dispose();
  });

  it('supports Pause/Resume and Cancel while preserving already-committed assets in the scene', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const importedMeshes: Mesh[] = [];
    const groups: TransformNode[] = [];

    let callIndex = 0;
    const runner = new AssetPackRunner();

    const mockApp: any = {
      service: {
        scene,
        importedMeshes,
        groups,
        selectedNodes: [],
        selectedMesh: null,
        isEditorHelper: () => false,
        isGizmoMesh: () => false,
        clearModel: vi.fn(),
        selectNodes: vi.fn(),
        focusOnTarget: vi.fn(),
        focusOnAll: vi.fn(),
        aiAgent: {
          isAIConfigured: () => true,
          getConfig: () => ({ model: 'test-model' }),
          sendPlainChat: vi.fn(async (_messages: any[], signal?: AbortSignal) => {
            callIndex += 1;
            const current = callIndex;
            if (current === 1) {
              // First asset completes quickly, then triggers cancel before slot 2 finishes
              await new Promise((r) => setTimeout(r, 10));
              return '```javascript\n// BUILD_ONE\n```';
            }
            // Second asset waits until aborted
            return await new Promise<string>((resolve, reject) => {
              const t = setTimeout(() => resolve('```javascript\n// BUILD_TWO\n```'), 500);
              signal?.addEventListener('abort', () => {
                clearTimeout(t);
                const abortErr = new Error('Aborted');
                abortErr.name = 'AbortError';
                reject(abortErr);
              });
            });
          }),
          executeToolCall: vi.fn(async () => {
            const mesh = MeshBuilder.CreateBox(`Committed_${groups.length}`, { size: 1 }, scene);
            importedMeshes.push(mesh);
            // Cancel right after first asset commits so remaining slots are cancelled cleanly
            setTimeout(() => runner.cancel(), 5);
            return JSON.stringify({ status: 'ok' });
          }),
        },
      },
      updateOutliner: vi.fn(),
      updateSceneGUI: vi.fn(),
    };

    const plan: AssetPackPlan = {
      packName: 'Cancel Test Pack',
      styleBible: createDefaultStyleBible(),
      slots: [
        {
          id: 'c1',
          index: 0,
          name: 'First Prop',
          nodeName: 'Pack_01_FirstProp',
          category: 'Prop',
          targetSize: [1, 1, 1],
          prompt: 'First prop',
          enabled: true,
          images: [],
          status: 'planned',
        },
        {
          id: 'c2',
          index: 1,
          name: 'Second Prop',
          nodeName: 'Pack_02_SecondProp',
          category: 'Prop',
          targetSize: [1, 1, 1],
          prompt: 'Second prop',
          enabled: true,
          images: [],
          status: 'planned',
        },
        {
          id: 'c3',
          index: 2,
          name: 'Third Prop',
          nodeName: 'Pack_03_ThirdProp',
          category: 'Prop',
          targetSize: [1, 1, 1],
          prompt: 'Third prop',
          enabled: true,
          images: [],
          status: 'planned',
        },
      ],
    };

    const settings = { ...createDefaultSettings(), concurrency: 1 };
    await runner.runBatch(mockApp, plan, settings, []);

    expect(plan.slots[0].status).toBe('done');
    expect(groups.length).toBe(1);
    expect(runner.findSlotRootNode(mockApp, plan.slots[0])).not.toBeNull();
    expect(plan.slots[1].status).toBe('cancelled');
    expect(plan.slots[2].status).toBe('cancelled');

    scene.dispose();
    engine.dispose();
  });
});

describe('MCP GenerateAssetPackTool (modeler_generate_asset_pack)', () => {
  const createMockContext = (scene: Scene, aiAgent?: any): any => ({
    scene,
    service: {
      isEditorHelper: () => false,
      isGizmoMesh: () => false,
    },
    aiAgent,
    materialRegistry: new Map(),
  });

  it('registers modeler_generate_asset_pack in default ToolRegistry', () => {
    const registry = createDefaultToolRegistry();
    expect(registry.has('modeler_generate_asset_pack')).toBe(true);
    expect(registry.get('modeler_generate_asset_pack')).toBeInstanceOf(GenerateAssetPackTool);
  });

  it('returns unified Style Bible, non-overlapping shelf placements, and sequential prompts from caller assets without internal AI', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);

    // Place an existing mesh at origin to verify pack offsets beside existing scene geometry
    const existingBox = MeshBuilder.CreateBox('ExistingTower', { width: 4, height: 2, depth: 4 }, scene);
    existingBox.position.set(0, 1, 0);
    existingBox.computeWorldMatrix(true);

    const tool = new GenerateAssetPackTool();
    const raw = await tool.execute(
      {
        packName: 'Dungeon Props',
        styleBible: {
          styleName: 'Dark Fantasy PBR',
          summary: 'Chunky beveled oak and hammered dark iron.',
          palette: ['#6b4423', '#3a404a', '#d9822b'],
          materialsGuidance: 'Rough oak 0.8, forged steel metallic 0.85 roughness 0.35.',
        },
        assets: [
          { name: 'Wooden Barrel', category: 'Container', targetSize: [0.8, 1.0, 0.8], prompt: 'Staved oak barrel with two iron bands.' },
          { name: 'Wall Torch', category: 'Lighting', targetSize: [0.4, 0.9, 0.5], prompt: 'Forged iron wall sconce with glowing ember head.' },
          { name: 'Treasure Chest', category: 'Container', targetSize: [1.2, 0.9, 0.8], prompt: 'Arched lid chest with brass lockplate.' },
        ],
        padding: 1.0,
        maxPolygonsPerAsset: 8000,
      },
      createMockContext(scene)
    );

    const res = JSON.parse(raw);
    expect(res.status).toBe('ready');
    expect(res.planningSource).toBe('caller_plan');
    expect(res.packName).toBe('Dungeon Props');
    expect(res.assetCount).toBe(3);
    expect(res.styleBible.styleName).toBe('Dark Fantasy PBR');
    expect(res.styleBible.palette).toEqual(['#6b4423', '#3a404a', '#d9822b']);
    expect(res.assets).toHaveLength(3);

    // Every slot gets unique Pack_XX_ prefix, grounded placement, and unified Style Bible inside its prompt
    const placements = res.assets.map((a: any) => ({
      id: a.id,
      x: a.placement.x,
      y: a.placement.y,
      z: a.placement.z,
      width: a.targetSize[0],
      depth: a.targetSize[2],
      row: a.placement.row,
      col: a.placement.col,
      minX: a.placement.x - a.targetSize[0] * 0.5,
      maxX: a.placement.x + a.targetSize[0] * 0.5,
      minZ: a.placement.z - a.targetSize[2] * 0.5,
      maxZ: a.placement.z + a.targetSize[2] * 0.5,
    }));
    expect(hasAnyPlacementOverlap(placements, 0.99)).toBe(false);

    for (const item of res.assets) {
      expect(item.placement.y).toBe(0);
      // Must be placed past existingBox.maxX (= 2.0)
      expect(item.placement.x).toBeGreaterThan(2.0);
      expect(item.prefix).toBe(`${item.nodeName}_`);
      expect(item.prompt).toContain('Dark Fantasy PBR');
      expect(item.prompt).toContain('#6b4423');
      expect(item.prompt).toContain(item.nodeName);
      expect(item.prompt).toContain(`root.position.set(${item.placement.x}, 0, ${item.placement.z})`);
      expect(item.prompt).toContain('mesheditor_execute_babylon_code');
    }

    scene.dispose();
    engine.dispose();
  });

  it('synthesizes prompts from preset or requestedItems when no internal AI is configured', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const tool = new GenerateAssetPackTool();

    const raw = await tool.execute(
      {
        preset: 'cozy_bakery',
        assetCount: 4,
      },
      createMockContext(scene)
    );
    const res = JSON.parse(raw);

    expect(res.status).toBe('ready');
    expect(res.planningSource).toBe('requested_items_synthesis');
    expect(res.packName).toBe('Cozy Bakery & Cafe');
    expect(res.assets).toHaveLength(4);
    expect(res.assets[0].name).toBe('Wooden display counter');
    expect(res.assets[0].prompt).toContain('SHARED STYLE BIBLE');

    scene.dispose();
    engine.dispose();
  });

  it('returns needs_plan with Art-Director prompts when only themePrompt is given and no internal AI is configured', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const tool = new GenerateAssetPackTool();

    const raw = await tool.execute(
      {
        themePrompt: 'Cyberpunk street food market',
        assetCount: 5,
      },
      createMockContext(scene)
    );
    const res = JSON.parse(raw);

    expect(res.status).toBe('needs_plan');
    expect(res.assetCount).toBe(5);
    expect(res.plannerSystemPrompt).toContain('styleBible');
    expect(res.plannerUserPrompt).toContain('Cyberpunk street food market');
    expect(res.plannerUserPrompt).toContain('EXACTLY 5');

    scene.dispose();
    engine.dispose();
  });

  it('uses editor Phase-1 LLM planner when configured and returns sequential prompts without running Phase-2 workers', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const tool = new GenerateAssetPackTool();

    const mockSendPlainChat = vi.fn().mockResolvedValue(
      JSON.stringify({
        packName: 'Desert Outpost',
        styleBible: {
          styleName: 'Sun-Baked Adobe PBR',
          summary: 'Warm sandstone blocks and canvas shade awnings.',
          palette: ['#d4a373', '#9c6644', '#e9edc9', '#3d405b'],
          materialsGuidance: 'Matte sandstone roughness 0.85, woven fabric 0.9.',
          scaleGuidance: '1 unit = 1m, Y = 0 grounded.',
          detailBudget: 'Up to 6,000 tris per asset',
        },
        assets: [
          { name: 'Sandstone Well', category: 'Prop', targetSize: [1.5, 1.8, 1.5], prompt: 'Circular stone well with wooden crossbeam.' },
          { name: 'Spice Stall', category: 'Architecture', targetSize: [2.4, 2.5, 1.4], prompt: 'Timber market stall with striped cloth canopy.' },
        ],
      })
    );

    const mockAiAgent = {
      config: { maxPolygons: 6000, polygonBudgetMode: 'balanced' },
      isAIConfigured: () => true,
      sendPlainChat: mockSendPlainChat,
    };

    const raw = await tool.execute(
      {
        themePrompt: 'Sun-baked desert bazaar',
        assetCount: 2,
        includeFullScriptGuide: true,
      },
      createMockContext(scene, mockAiAgent)
    );

    expect(mockSendPlainChat).toHaveBeenCalledTimes(1);
    const res = JSON.parse(raw);
    expect(res.status).toBe('ready');
    expect(res.planningSource).toBe('editor_llm_planner');
    expect(res.packName).toBe('Desert Outpost');
    expect(res.styleBible.styleName).toBe('Sun-Baked Adobe PBR');
    expect(res.assets).toHaveLength(2);
    expect(res.workerSystemPrompt).toContain('ONE SINGLE SHOT');
    expect(res.assets[0].prompt).toContain('Sun-Baked Adobe PBR');
    expect(res.assets[1].prompt).toContain('Sun-Baked Adobe PBR');

    scene.dispose();
    engine.dispose();
  });
});
