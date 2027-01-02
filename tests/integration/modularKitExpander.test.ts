import { describe, expect, it, vi } from 'vitest';
import {
  Color3,
  MeshBuilder,
  NullEngine,
  PBRMaterial,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import {
  alignSocketsToGeometry,
  analyzeHeroAsset,
  applyKitGridLayout,
  applyLiveSnapAssembly,
  attachSocketNodes,
  computeDefaultModuleGeometrySpec,
  createDefaultModularKitSettings,
  ModularKitRunner,
  parseModularKitPlanResponse,
  readSocketNodes,
  resolveSelectedHeroRootWithInfo,
  SocketOverlayManager,
  validateModuleSeams,
  wrapScriptWithHeroMaterialHelper,
} from '../../src/modularKit';
import { createBuiltinEditorTools, ModularKitExpanderEditorTool } from '../../src/tools/editor';
import { createDefaultToolRegistry } from '../../src/tools/ToolRegistry';
import { GenerateModularKitTool } from '../../src/tools/builtin/GenerateModularKitTool';
import fs from 'fs';
import path from 'path';

function createTestScene() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { engine, scene };
}

function createHeroWall(scene: Scene): { root: TransformNode; stoneMat: PBRMaterial; trimMat: PBRMaterial } {
  const root = new TransformNode('Dungeon_Wall_Straight', scene);

  const stoneMat = new PBRMaterial('DungeonStoneMat', scene);
  stoneMat.albedoColor = Color3.FromHexString('#6b7280');
  stoneMat.metallic = 0.05;
  stoneMat.roughness = 0.82;

  const trimMat = new PBRMaterial('IronTrimMat', scene);
  trimMat.albedoColor = Color3.FromHexString('#374151');
  trimMat.metallic = 0.85;
  trimMat.roughness = 0.38;

  // Base plinth (0..0.5m, depth 0.72m)
  const plinth = MeshBuilder.CreateBox('Wall_Plinth', { width: 4.0, height: 0.5, depth: 0.72 }, scene);
  plinth.position.set(0, 0.25, 0);
  plinth.material = stoneMat;
  plinth.parent = root;

  // Main body (0.5..2.7m, depth 0.6m)
  const body = MeshBuilder.CreateBox('Wall_Body', { width: 4.0, height: 2.2, depth: 0.6 }, scene);
  body.position.set(0, 1.6, 0);
  body.material = stoneMat;
  body.parent = root;

  // Top crown trim (2.7..3.0m, depth 0.68m)
  const crown = MeshBuilder.CreateBox('Wall_Crown', { width: 4.0, height: 0.3, depth: 0.68 }, scene);
  crown.position.set(0, 2.85, 0);
  crown.material = trimMat;
  crown.parent = root;

  return { root, stoneMat, trimMat };
}

describe('AI Modular Kit Expander Tool', () => {
  it('registers ModularKitExpanderEditorTool under Creation with compiled English EJS template', () => {
    const tools = createBuiltinEditorTools();
    const kitTool = tools.find((t) => t.name === 'modular_kit_expander');
    expect(kitTool).toBeInstanceOf(ModularKitExpanderEditorTool);
    expect(kitTool?.category).toBe('Creation');
    expect(kitTool?.dialogId).toBe('dialog-modular-kit-expander');
    expect(kitTool?.menuLabel).toBe('AI Modular Kit');

    const html = (kitTool as ModularKitExpanderEditorTool).getViewTemplate();
    expect(html).toContain('id="dialog-modular-kit-expander"');
    expect(html).toContain('id="btnMkitPickHero"');
    expect(html).toContain('id="mkitMaterialModeSelect"');
    expect(html).toContain('id="btnMkitPlan"');
    expect(html).toContain('id="btnMkitGenerate"');
    expect(html).toContain('id="btnMkitLayoutSnap"');
    expect(html).toContain('id="mkitShowOverlaysCheck"');
    expect(html).toContain('id="mkitHeaderSpinner"');
    expect(html).toContain('id="mkitPlanIconSpin"');
    expect(html).toContain('id="mkitGenerateIconSpin"');
    expect(html).toContain('id="btnMkitDownloadManifest"');
    expect(html).toContain('id="btnMkitCopyManifest"');
    expect(html).toContain('id="btnMkitExportCombinedGlb"');
    expect(html).toContain('id="btnMkitExportZip"');
    expect(html).not.toMatch(/Benutzer|Speichern|Fehler|Fertig|Werkzeug|Wandstück/i);
  });

  it('extracts Hero Asset DNA: bounds, grid pitch, cross-section bands, sockets, and material inventory', async () => {
    const { engine, scene } = createTestScene();
    try {
      const { root } = createHeroWall(scene);
      const mockApp = {
        service: {
          scene,
          isEditorHelper: () => false,
          isGizmoMesh: () => false,
        },
      };

      const dna = await analyzeHeroAsset(mockApp, root, {
        archetype: 'wall_dungeon',
        snapStep: 0.25,
        captureReferenceSheet: false,
      });

      expect(dna.primaryAxis).toBe('X');
      expect(dna.boundsSize[0]).toBeCloseTo(4.0, 2);
      expect(dna.boundsSize[1]).toBeCloseTo(3.0, 2);
      expect(dna.boundsSize[2]).toBeCloseTo(0.72, 2);
      expect(dna.gridPitch.x).toBe(4.0);
      expect(dna.gridPitch.y).toBe(3.0);
      expect(dna.gridPitch.z).toBe(0.75);
      expect(dna.materials).toHaveLength(2);
      expect(dna.materials[0].name).toBe('DungeonStoneMat');
      expect(dna.materials[0].triangleCount).toBeGreaterThan(dna.materials[1].triangleCount);
      expect(dna.materials[0].triangleSharePercent).toBeGreaterThan(50);
      expect(dna.materials[1].name).toBe('IronTrimMat');
      expect(dna.heroSockets).toHaveLength(2);
      expect(dna.heroSockets.map((s) => s.direction)).toEqual(['-X', '+X']);
      expect(dna.crossSections).toHaveLength(2);
      expect(dna.crossSections[0].bands.length).toBeGreaterThanOrEqual(2);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it('attaches Socket_* TransformNodes, validates seams, and snaps modules Socket-to-Socket in Live Snap Test', async () => {
    const { engine, scene } = createTestScene();
    try {
      const { root: heroRoot, stoneMat } = createHeroWall(scene);
      const mockApp = {
        service: { scene, isEditorHelper: () => false, isGizmoMesh: () => false },
      };
      const dna = await analyzeHeroAsset(mockApp, heroRoot, {
        archetype: 'wall_dungeon',
        snapStep: 0,
        captureReferenceSheet: false,
      });

      // Attach sockets to Hero
      attachSocketNodes(scene, heroRoot, dna.heroSockets);
      const heroSocketsBack = readSocketNodes(heroRoot);
      expect(heroSocketsBack).toHaveLength(2);

      // Build a flush Doorway module (4.0 x 3.0 x 0.72) and a 90° Outer Corner (4.0 x 3.0 x 4.0)
      const doorSpec = computeDefaultModuleGeometrySpec(dna, 'doorway_arch');
      const doorRoot = new TransformNode('Kit_01_Doorway', scene);
      const doorMesh = MeshBuilder.CreateBox(
        'DoorMesh',
        { width: doorSpec.targetSize[0], height: doorSpec.targetSize[1], depth: doorSpec.targetSize[2] },
        scene
      );
      doorMesh.position.y = doorSpec.targetSize[1] / 2;
      doorMesh.material = stoneMat;
      doorMesh.parent = doorRoot;
      attachSocketNodes(scene, doorRoot, doorSpec.sockets);

      const cornerSpec = computeDefaultModuleGeometrySpec(dna, 'corner_outer_90');
      const cornerRoot = new TransformNode('Kit_02_Corner', scene);
      const cornerMesh = MeshBuilder.CreateBox(
        'CornerMesh',
        { width: cornerSpec.targetSize[0], height: cornerSpec.targetSize[1], depth: cornerSpec.targetSize[2] },
        scene
      );
      cornerMesh.position.y = cornerSpec.targetSize[1] / 2;
      cornerMesh.material = stoneMat;
      cornerMesh.parent = cornerRoot;
      attachSocketNodes(scene, cornerRoot, cornerSpec.sockets);

      const validation = validateModuleSeams(
        doorRoot,
        {
          id: 'door',
          index: 0,
          name: 'Doorway',
          nodeName: 'Kit_01_Doorway',
          moduleType: 'doorway_arch',
          gridFootprint: doorSpec.gridFootprint,
          targetSize: doorSpec.targetSize,
          sockets: doorSpec.sockets,
          prompt: '',
          enabled: true,
          status: 'done',
        },
        dna
      );
      expect(validation.ok).toBe(true);
      expect(validation.warnings).toHaveLength(0);

      // Live Snap Assembly
      const entries = [
        { id: 'hero', label: 'Hero', rootNode: heroRoot, sockets: dna.heroSockets, gridFootprint: [1, 1] as [number, number], isHero: true },
        { id: 'door', label: 'Doorway', rootNode: doorRoot, sockets: doorSpec.sockets, gridFootprint: doorSpec.gridFootprint },
        { id: 'corner', label: 'Corner', rootNode: cornerRoot, sockets: cornerSpec.sockets, gridFootprint: cornerSpec.gridFootprint },
      ];
      const snapRes = applyLiveSnapAssembly(entries, dna.gridPitch, [0, 0]);
      expect(snapRes.placedIds).toEqual(['hero', 'door', 'corner']);
      expect(snapRes.unplacedIds).toHaveLength(0);
      expect(snapRes.snappedSocketKeys.size).toBe(4); // 2 snapped pairs

      // Verify Hero and Doorway meet flush at exact X = ±4.0m distance (no gap, no overlap)
      const distHeroDoor = Vector3.Distance(heroRoot.position, doorRoot.position);
      expect(distHeroDoor).toBeCloseTo(4.0, 2);

      // Verify SocketOverlayManager creates editor-helper meshes and disposes cleanly
      const overlays = new SocketOverlayManager();
      overlays.refresh(
        scene,
        entries.map((e) => ({ id: e.id, rootNode: e.rootNode, sockets: e.sockets })),
        true,
        snapRes.snappedSocketKeys
      );
      const helperMeshes = scene.meshes.filter((m) => (m as any).metadata?.isModularSocketOverlay);
      expect(helperMeshes.length).toBeGreaterThan(0);
      expect(helperMeshes.every((m) => (m as any).metadata?.isEditorHelper === true)).toBe(true);

      overlays.dispose();
      const afterDispose = scene.meshes.filter((m) => !m.isDisposed() && (m as any).metadata?.isModularSocketOverlay);
      expect(afterDispose).toHaveLength(0);

      // Switch back to Kit Grid layout
      applyKitGridLayout(entries, dna.gridPitch, 1.0, [0, 0]);
      expect(heroRoot.position.x).toBe(0);
      expect(doorRoot.position.x).toBeCloseTo(5.0, 2);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it('runs Phase 1 planning and Phase 2 batch generation sharing live Hero Material instances', async () => {
    const { engine, scene } = createTestScene();
    try {
      const { root: heroRoot, stoneMat } = createHeroWall(scene);
      const importedMeshes: any[] = [...heroRoot.getChildMeshes(false)];

      const mockAiAgent = {
        isAIConfigured: () => true,
        getConfig: () => ({ maxPolygons: 15000, polygonBudgetMode: 'balanced' }),
        sendPlainChat: vi.fn(async (messages: Array<{ role: string; content: string }>) => {
          const sys = messages[0]?.content || '';
          if (sys.includes('Senior Technical 3D Environment Artist')) {
            return JSON.stringify({
              kitName: 'Dungeon Stone Wall Kit',
              styleNotes: 'Matching stone plinth and iron crown trim.',
              modules: [
                {
                  name: 'Doorway Archway',
                  moduleType: 'doorway_arch',
                  prompt: 'Straight wall with central arched doorway using DungeonStoneMat.',
                },
              ],
            });
          }
          // Worker response returning a Script-First Babylon.js block using getHeroMaterial(0)
          return [
            '```javascript',
            'const mat = getHeroMaterial(0);',
            'const m = BABYLON.MeshBuilder.CreateBox("ArchWall", { width: 4.0, height: 3.0, depth: 0.72 }, scene);',
            'm.position.set(0, 1.5, 0);',
            'm.material = mat;',
            'registerMesh(m);',
            '```',
          ].join('\n');
        }),
        executeToolCall: vi.fn(async (_toolName: string, args: { code: string }) => {
          const fn = new Function('BABYLON', 'scene', 'registerMesh', args.code);
          fn(
            { MeshBuilder },
            scene,
            (mesh: any) => {
              if (!importedMeshes.includes(mesh)) importedMeshes.push(mesh);
            }
          );
          return JSON.stringify({ ok: true });
        }),
      };

      const mockApp = {
        service: {
          scene,
          importedMeshes,
          aiAgent: mockAiAgent,
          isEditorHelper: (n: any) => Boolean(n?.metadata?.isEditorHelper),
          isGizmoMesh: () => false,
          focusOnTarget: vi.fn(),
          focusOnAll: vi.fn(),
        },
        refreshOutliner: vi.fn(),
      };

      const dna = await analyzeHeroAsset(mockApp, heroRoot, {
        archetype: 'wall_dungeon',
        snapStep: 0,
        captureReferenceSheet: false,
      });

      const settings = createDefaultModularKitSettings();
      settings.materialMode = 'shared_strict';
      settings.selectedModuleTypes = ['doorway_arch'];

      const runner = new ModularKitRunner();
      const plan = await runner.planModularKit(mockApp, dna, settings);
      expect(plan.kitName).toBe('Dungeon Stone Wall Kit');
      expect(plan.slots).toHaveLength(1);
      expect(plan.slots[0].sockets).toHaveLength(2);

      // Verify wrapScriptWithHeroMaterialHelper embeds the Hero material resolver
      const wrapped = wrapScriptWithHeroMaterialHelper('const x = getHeroMaterial("DungeonStoneMat");', dna);
      expect(wrapped).toContain('DungeonStoneMat');
      expect(wrapped).toContain('getHeroMaterial');

      await runner.runBatch(mockApp, dna, plan, settings);

      expect(plan.slots[0].status).toBe('done');
      const moduleRoot = runner.findSlotRootNode(mockApp, plan.slots[0]);
      expect(moduleRoot).not.toBeNull();

      // Verify exact shared Hero PBRMaterial instance (zero material duplication)
      const builtMeshes = moduleRoot!.getChildMeshes(false);
      expect(builtMeshes).toHaveLength(1);
      expect(builtMeshes[0].material).toBe(stoneMat);

      // Verify Socket_* TransformNodes were attached automatically
      const moduleSockets = readSocketNodes(moduleRoot!);
      expect(moduleSockets).toHaveLength(2);

      runner.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it('parses fenced JSON planner replies and normalizes missing fields gracefully', async () => {
    const { engine, scene } = createTestScene();
    try {
      const { root } = createHeroWall(scene);
      const dna = await analyzeHeroAsset(
        { service: { scene, isEditorHelper: () => false, isGizmoMesh: () => false } },
        root,
        { archetype: 'wall_dungeon', captureReferenceSheet: false }
      );

      const plan = parseModularKitPlanResponse(
        '```json\n{"kitName":"Crypt Walls","modules":[{"name":"Ruined Wall","moduleType":"damaged_variant","prompt":"Broken masonry."}]}\n```',
        dna,
        'style_match',
        ['damaged_variant', 'end_cap']
      );

      expect(plan.kitName).toBe('Crypt Walls');
      expect(plan.slots).toHaveLength(2);
      expect(plan.slots[0].moduleType).toBe('damaged_variant');
      expect(plan.slots[1].moduleType).toBe('end_cap');
      expect(plan.slots[1].sockets).toHaveLength(1);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it('resolves TransformNode selections via service.selectedNodes and auto-picks single scene asset when unselected', () => {
    const { engine, scene } = createTestScene();
    try {
      const { root } = createHeroWall(scene);
      const childMeshes = root.getChildMeshes(false);

      // Case 1: Group TransformNode selected in Scene Objects (selectedNodes = [root], selectedMesh = null)
      const groupSelectedApp = {
        service: {
          scene,
          selectedNodes: [root],
          selectedMesh: null,
          importedMeshes: childMeshes,
          isEditorHelper: () => false,
          isGizmoMesh: () => false,
        },
      };
      const resGroup = resolveSelectedHeroRootWithInfo(groupSelectedApp, { fallbackToSingleSceneAsset: true });
      expect(resGroup?.root).toBe(root);
      expect(resGroup?.autoPicked).toBe(false);

      // Case 2: Nothing selected, single asset in scene -> auto-pick Hero root
      const unselectedApp = {
        service: {
          scene,
          selectedNodes: [],
          selectedMesh: null,
          importedMeshes: childMeshes,
          isEditorHelper: () => false,
          isGizmoMesh: () => false,
        },
      };
      const resAuto = resolveSelectedHeroRootWithInfo(unselectedApp, { fallbackToSingleSceneAsset: true });
      expect(resAuto?.root).toBe(root);
      expect(resAuto?.autoPicked).toBe(true);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it('ranks dominant masonry material at index 0 ahead of tiny mortar core mesh', async () => {
    const { engine, scene } = createTestScene();
    try {
      const root = new TransformNode('DungeonWall_MortarFirst', scene);
      const mortarMat = new PBRMaterial('DarkMortarMat', scene);
      mortarMat.albedoColor = Color3.FromHexString('#1f2430');
      const stoneMat = new PBRMaterial('StylizedBlueStoneMat', scene);
      stoneMat.albedoColor = Color3.FromHexString('#7c8ea6');

      // Tiny 12-tri mortar core appears FIRST in hierarchy
      const mortar = MeshBuilder.CreateBox('01_MortarCore', { width: 3.9, height: 2.9, depth: 0.4 }, scene);
      mortar.position.y = 1.45;
      mortar.material = mortarMat;
      mortar.parent = root;

      // High-poly masonry blocks appear AFTER mortar
      for (let i = 0; i < 6; i += 1) {
        const block = MeshBuilder.CreateBox(`02_Masonry_${i}`, { width: 1.2, height: 0.9, depth: 0.6 }, scene);
        block.position.set(-1.2 + (i % 3) * 1.2, 0.5 + Math.floor(i / 3) * 1.0, 0);
        block.material = stoneMat;
        block.parent = root;
      }

      const dna = await analyzeHeroAsset(
        { service: { scene, isEditorHelper: () => false, isGizmoMesh: () => false } },
        root,
        { archetype: 'wall_dungeon', captureReferenceSheet: false }
      );

      expect(dna.materials[0].name).toBe('StylizedBlueStoneMat');
      expect(dna.materials[1].name).toBe('DarkMortarMat');
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it('detects flush end-face sockets on an asymmetric L-corner and welds it cleanly to Hero with zero gap', async () => {
    const { engine, scene } = createTestScene();
    try {
      const { root: heroRoot, stoneMat } = createHeroWall(scene);
      const mockService = { scene, isEditorHelper: () => false, isGizmoMesh: () => false };
      const dna = await analyzeHeroAsset({ service: mockService }, heroRoot, {
        archetype: 'wall_dungeon',
        snapStep: 0,
        captureReferenceSheet: false,
      });

      // Build an L-shaped 90° Corner with arms centered at Z=0 (X: -2.0..+0.36) and X=0 (Z: -0.36..+2.0)
      const cornerRoot = new TransformNode('Kit_01_OuterCorner', scene);
      const westArm = MeshBuilder.CreateBox('WestArm', { width: 2.36, height: 3.0, depth: 0.72 }, scene);
      westArm.position.set(-0.82, 1.5, 0);
      westArm.material = stoneMat;
      westArm.parent = cornerRoot;
      const northArm = MeshBuilder.CreateBox('NorthArm', { width: 0.72, height: 3.0, depth: 2.36 }, scene);
      northArm.position.set(0, 1.5, 0.82);
      northArm.material = stoneMat;
      northArm.parent = cornerRoot;

      const cornerSpec = computeDefaultModuleGeometrySpec(dna, 'corner_outer_90');
      const alignedCornerSockets = alignSocketsToGeometry(cornerRoot, cornerSpec.sockets, dna, mockService);
      attachSocketNodes(scene, cornerRoot, alignedCornerSockets);

      // Verify sockets sit flush on the actual end faces: West at (-2.0, 0, 0), North at (0, 0, +2.0)
      const westSock = alignedCornerSockets.find((s) => s.direction === '-X')!;
      const northSock = alignedCornerSockets.find((s) => s.direction === '+Z')!;
      expect(westSock.position[0]).toBeCloseTo(-2.0, 2);
      expect(westSock.position[2]).toBeCloseTo(0.0, 2);
      expect(northSock.position[0]).toBeCloseTo(0.0, 2);
      expect(northSock.position[2]).toBeCloseTo(2.0, 2);

      // Snap Hero + L-Corner via Live Snap Test
      const entries = [
        { id: 'hero', label: 'Hero', rootNode: heroRoot, sockets: dna.heroSockets, gridFootprint: [1, 1] as [number, number], isHero: true },
        { id: 'corner', label: 'Corner', rootNode: cornerRoot, sockets: alignedCornerSockets, gridFootprint: [1, 1] as [number, number] },
      ];
      const res = applyLiveSnapAssembly(entries, dna.gridPitch, [0, 0], mockService);
      expect(res.placedIds).toEqual(['hero', 'corner']);
      expect(res.snappedSocketKeys.size).toBe(2);

      // Verify the paired world socket positions coincide to < 1cm (flush weld!)
      heroRoot.computeWorldMatrix(true);
      cornerRoot.computeWorldMatrix(true);
      const heroEastWorld = Vector3.TransformCoordinates(new Vector3(2.0, 0, 0), heroRoot.getWorldMatrix());
      const cornerWestNode = cornerRoot.getChildTransformNodes(false).find((n) => n.name === 'Socket_West')!;
      cornerWestNode.computeWorldMatrix(true);
      const cornerWestWorld = cornerWestNode.getAbsolutePosition();
      const cornerNorthNode = cornerRoot.getChildTransformNodes(false).find((n) => n.name === 'Socket_North')!;
      cornerNorthNode.computeWorldMatrix(true);
      const cornerNorthWorld = cornerNorthNode.getAbsolutePosition();

      const minSeamGap = Math.min(
        Vector3.Distance(heroEastWorld, cornerWestWorld),
        Vector3.Distance(heroEastWorld, cornerNorthWorld),
        Vector3.Distance(Vector3.TransformCoordinates(new Vector3(-2.0, 0, 0), heroRoot.getWorldMatrix()), cornerWestWorld),
        Vector3.Distance(Vector3.TransformCoordinates(new Vector3(-2.0, 0, 0), heroRoot.getWorldMatrix()), cornerNorthWorld)
      );
      expect(minSeamGap).toBeLessThan(0.02);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it('rebinds stray flat-white materials to live Hero material and generates an Agent-ready manifest + scene metadata round-trip', async () => {
    const { engine, scene } = createTestScene();
    try {
      const { root: heroRoot, stoneMat } = createHeroWall(scene);
      const importedMeshes: any[] = [...heroRoot.getChildMeshes(false)];

      const mockAiAgent = {
        isAIConfigured: () => true,
        getConfig: () => ({ maxPolygons: 15000, polygonBudgetMode: 'balanced' }),
        sendPlainChat: vi.fn(async () => {
          // Simulate an LLM ignoring getHeroMaterial and creating a stray flat-white stone material + a real wooden door accent
          return [
            '```javascript',
            'const badWhite = new BABYLON.PBRMaterial("GeneratedWallWhite", scene);',
            'badWhite.albedoColor = new BABYLON.Color3(0.95, 0.95, 0.95);',
            'const wall = BABYLON.MeshBuilder.CreateBox("ArchBody", { width: 4.0, height: 3.0, depth: 0.72 }, scene);',
            'wall.position.set(0, 1.5, 0);',
            'wall.material = badWhite;',
            'registerMesh(wall);',
            'const doorMat = new BABYLON.PBRMaterial("OakDoorWoodMat", scene);',
            'doorMat.albedoColor = new BABYLON.Color3(0.45, 0.28, 0.14);',
            'const door = BABYLON.MeshBuilder.CreateBox("WoodenDoor", { width: 1.2, height: 2.2, depth: 0.15 }, scene);',
            'door.position.set(0, 1.1, 0);',
            'door.material = doorMat;',
            'registerMesh(door);',
            '```',
          ].join('\n');
        }),
        executeToolCall: vi.fn(async (_toolName: string, args: { code: string }) => {
          const fn = new Function('BABYLON', 'scene', 'registerMesh', args.code);
          fn(
            { MeshBuilder, PBRMaterial, Color3 },
            scene,
            (mesh: any) => {
              if (!importedMeshes.includes(mesh)) importedMeshes.push(mesh);
            }
          );
          return JSON.stringify({ ok: true });
        }),
      };

      const mockApp = {
        service: {
          scene,
          importedMeshes,
          aiAgent: mockAiAgent,
          isEditorHelper: (n: any) => Boolean(n?.metadata?.isEditorHelper),
          isGizmoMesh: () => false,
          focusOnTarget: vi.fn(),
          focusOnAll: vi.fn(),
          setDocumentDirty: vi.fn(),
        },
        refreshOutliner: vi.fn(),
      };

      const dna = await analyzeHeroAsset(mockApp, heroRoot, {
        archetype: 'wall_dungeon',
        snapStep: 0,
        captureReferenceSheet: false,
      });

      const settings = createDefaultModularKitSettings();
      settings.materialMode = 'shared_with_accents';
      settings.selectedModuleTypes = ['doorway_arch'];

      const tool = new ModularKitExpanderEditorTool();
      tool.attachToHost(mockApp);
      const runner = tool.getRunner();

      const plan = parseModularKitPlanResponse(
        JSON.stringify({
          kitName: 'Guardian Dungeon Kit',
          styleNotes: 'Stylized stone walls.',
          modules: [{ name: 'Guardian Archway', moduleType: 'doorway_arch', prompt: 'Arched doorway.' }],
        }),
        dna,
        'shared_with_accents',
        ['doorway_arch']
      );

      await runner.runBatch(mockApp, dna, plan, settings);

      // 1. Verify stray flat-white stone was automatically rebound to the live Hero stoneMat, while oak door accent stayed!
      const moduleRoot = runner.findSlotRootNode(mockApp, plan.slots[0])!;
      const archBody = moduleRoot.getChildMeshes(false).find((m) => m.name === 'ArchBody')!;
      const woodenDoor = moduleRoot.getChildMeshes(false).find((m) => m.name === 'WoodenDoor')!;
      expect(archBody.material).toBe(stoneMat);
      expect(woodenDoor.material?.name).toBe('OakDoorWoodMat');

      // 2. Verify canonical Agent-ready manifest was built automatically on generation
      const manifest = runner.getLastManifest()!;
      expect(manifest).not.toBeNull();
      expect(manifest.schemaVersion).toBe('1.0');
      expect(manifest.moduleCount).toBe(2); // Hero + Guardian Archway
      const archEntry = manifest.modules.find((m) => !m.isHero)!;
      expect(archEntry.semantics.role).toBe('walkable_doorway_archway');
      expect(archEntry.sockets).toHaveLength(2);
      expect(archEntry.sockets[0].outwardNormal).toHaveLength(3);
      expect(manifest.assemblyRules.agentUsageGuide.length).toBeGreaterThan(0);

      // 3. Verify scene metadata persistence round-trip (re-links nodes by name even if uniqueIds change on reload)
      tool.restoreProjectState(mockApp, {
        version: 1,
        savedAt: new Date().toISOString(),
        heroDNA: { ...dna, rootNodeUniqueId: 999999 }, // simulate reassigned uniqueId after reload
        settings,
        plan: {
          ...plan,
          slots: plan.slots.map((s) => ({ ...s, rootNodeUniqueId: 888888 })),
        },
        manifest,
      });

      const exported = (mockApp.service as any).modularKitStateProvider.exportState();
      expect(exported.heroDNA.rootNodeUniqueId).toBe(heroRoot.uniqueId);
      expect(exported.plan.slots[0].rootNodeUniqueId).toBe(moduleRoot.uniqueId);
      expect(exported.manifest.kitName).toBe('Guardian Dungeon Kit');

      runner.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});

describe('MCP GenerateModularKitTool (modeler_generate_modular_kit)', () => {
  it('registers modeler_generate_modular_kit in ToolRegistry and exposes mesheditor_generate_modular_kit in MCP server', () => {
    const registry = createDefaultToolRegistry();
    const tool = registry.get('modeler_generate_modular_kit');
    expect(tool).toBeInstanceOf(GenerateModularKitTool);

    const mcpServerSource = fs.readFileSync(
      path.resolve(__dirname, '../../scripts/mesheditor-mcp-server.js'),
      'utf8'
    );
    expect(mcpServerSource).toContain("name: 'mesheditor_generate_modular_kit'");
    expect(mcpServerSource).toContain("toolName: 'modeler_generate_modular_kit'");
  });

  it('executes full MCP plan -> build -> finalize (snap_test) -> manifest round-trip without internal AI', async () => {
    const { engine, scene } = createTestScene();
    try {
      const { root: heroRoot, stoneMat } = createHeroWall(scene);
      const importedMeshes: any[] = [...heroRoot.getChildMeshes(false)];
      const mockService: any = {
        scene,
        importedMeshes,
        selectedNodes: [heroRoot],
        selectedMesh: null,
        isEditorHelper: (n: any) => Boolean(n?.metadata?.isEditorHelper),
        isGizmoMesh: () => false,
        setDocumentDirty: vi.fn(),
      };
      const context: any = {
        scene,
        service: mockService,
        aiAgent: { isAIConfigured: () => false, config: { maxPolygons: 18000 } },
      };

      const tool = new GenerateModularKitTool();

      // 1. Plan action
      const planRaw = await tool.execute(
        {
          action: 'plan',
          kitName: 'MCP Dungeon Wall Kit',
          archetype: 'wall_dungeon',
          materialMode: 'shared_strict',
          moduleTypes: ['doorway_arch', 'corner_outer_90'],
        },
        context
      );
      const planRes = JSON.parse(planRaw);
      expect(planRes.status).toBe('ready');
      expect(planRes.kitName).toBe('MCP Dungeon Wall Kit');
      expect(planRes.modules).toHaveLength(2);
      expect(planRes.heroDNA.materials[0].name).toBe('DungeonStoneMat');
      expect(planRes.sharedMaterialHelperPreamble).toContain('getHeroMaterial');
      expect(planRes.modules[0].semantics.role).toBe('walkable_doorway_archway');
      expect(planRes.modules[1].semantics.role).toBe('outer_corner_90');
      expect((scene.metadata as any)?.meshEditor?.tools?.modularKit?.manifest?.kitName).toBe('MCP Dungeon Wall Kit');

      // 2. Simulate external MCP caller executing Babylon code for the two modules
      const doorSpec = planRes.modules[0];
      const doorRoot = new TransformNode(doorSpec.nodeName, scene);
      doorRoot.metadata = { isModularKitRoot: true, modularKitSlotId: doorSpec.id, moduleType: 'doorway_arch' };
      const doorMesh = MeshBuilder.CreateBox('MCP_Arch', { width: 4.0, height: 3.0, depth: 0.72 }, scene);
      doorMesh.position.set(0, 1.5, 0);
      doorMesh.material = stoneMat;
      doorMesh.parent = doorRoot;

      const cornerSpec = planRes.modules[1];
      const cornerRoot = new TransformNode(cornerSpec.nodeName, scene);
      cornerRoot.metadata = { isModularKitRoot: true, modularKitSlotId: cornerSpec.id, moduleType: 'corner_outer_90' };
      const wArm = MeshBuilder.CreateBox('MCP_WestArm', { width: 2.36, height: 3.0, depth: 0.72 }, scene);
      wArm.position.set(-0.82, 1.5, 0);
      wArm.material = stoneMat;
      wArm.parent = cornerRoot;
      const nArm = MeshBuilder.CreateBox('MCP_NorthArm', { width: 0.72, height: 3.0, depth: 2.36 }, scene);
      nArm.position.set(0, 1.5, 0.82);
      nArm.material = stoneMat;
      nArm.parent = cornerRoot;

      // 3. Finalize action (align sockets flush, run Live Snap Test, update manifest)
      const finalizeRaw = await tool.execute(
        {
          action: 'finalize',
          layoutMode: 'snap_test',
          showSocketOverlays: false,
        },
        context
      );
      const finalizeRes = JSON.parse(finalizeRaw);
      expect(finalizeRes.status).toBe('finalized');
      expect(finalizeRes.placedCount).toBe(3); // Hero + Doorway + Corner
      expect(finalizeRes.snappedSocketPairs).toBe(2);
      expect(finalizeRes.manifest.moduleCount).toBe(3);

      // 4. Manifest action returns persisted Agent-ready manifest
      const manifestRaw = await tool.execute({ action: 'manifest' }, context);
      const manifestRes = JSON.parse(manifestRaw);
      expect(manifestRes.status).toBe('ok');
      expect(manifestRes.source).toBe('scene_metadata');
      expect(manifestRes.manifest.schemaVersion).toBe('1.0');
      expect(manifestRes.manifest.modules).toHaveLength(3);
      expect(manifestRes.manifest.assemblyRules.socketConnectionFormula).toContain('worldNormal');
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});
