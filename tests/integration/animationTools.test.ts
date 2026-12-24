import fs from 'fs';
import { describe, it, expect } from 'vitest';
import {
  NullEngine,
  Scene,
  FreeCamera,
  SceneLoader,
  Mesh,
  MeshBuilder,
  Skeleton,
  Bone,
  TransformNode,
  Matrix,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { WeightPaintController } from '../../src/rigging/WeightPaintController';
import { evaluateEasing, getEasingSvgPath, EASING_LIST } from '../../src/animation/EasingFunctions';
import {
  evaluateTrackAtTime,
  KeyframeAnimationService,
} from '../../src/animation/KeyframeAnimationService';
import {
  CharacterAnimationService,
  DEFAULT_CHARACTER_MOTION_PARAMS,
  detectSkeletonRigKind,
  PROCEDURAL_CHARACTER_CLIPS,
} from '../../src/animation/CharacterAnimationLibrary';
import {
  applyMotionPackToSkeleton,
  buildHeuristicBoneMapping,
  bvhToMotionPack,
  exportAnimationGroupToMotionPack,
  parseBVH,
  resolveCanonicalBoneKey,
} from '../../src/animation/AnimationRetargeter';
import {
  parseAICharacterMotionResponse,
  parseAIKeyframeResponse,
} from '../../src/animation/AIAnimationService';
import {
  inferClipCategoryAndIcon,
  MotionSetLibrary,
} from '../../src/animation/MotionSetLibrary';
import { MeshEditorApp } from '../../src/MeshEditorApp';

function createMockService() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const service: any = {
    engine,
    scene,
    selectedMesh: null,
    selectedNodes: [],
    animationGroups: [],
    activeAnimationGroup: null,
    events: {},
    getSceneMeshes: () => scene.meshes,
    loadAnimationsFromScene: () => {
      service.animationGroups = scene.animationGroups.slice();
    },
    selectAnimationGroup: (name: string) => {
      const ag = scene.animationGroups.find((g) => g.name === name) || null;
      service.activeAnimationGroup = ag;
      return ag;
    },
  };
  return { engine, scene, service };
}

function createHumanoidSkeleton(scene: Scene): Skeleton {
  const skel = new Skeleton('TestHumanoid', 'test_skel', scene);
  const boneNames = [
    ['Root', -1],
    ['Hips', 0],
    ['Spine', 1],
    ['Chest', 2],
    ['Neck', 3],
    ['Head', 4],
    ['UpperArm_L', 3],
    ['ForeArm_L', 6],
    ['UpperArm_R', 3],
    ['ForeArm_R', 8],
    ['UpLeg_L', 1],
    ['Leg_L', 10],
    ['Foot_L', 11],
    ['UpLeg_R', 1],
    ['Leg_R', 13],
    ['Foot_R', 14],
  ] as const;

  const bones: Bone[] = [];
  const nodes: TransformNode[] = [];
  for (const [name, parentIdx] of boneNames) {
    const parentBone = parentIdx >= 0 ? bones[parentIdx] : null;
    const bone = new Bone(name, skel, parentBone, Matrix.Identity(), Matrix.Identity());
    const tNode = new TransformNode(name, scene);
    if (parentIdx >= 0) tNode.parent = nodes[parentIdx];
    tNode.position.set(0, parentIdx === 1 ? 1.0 : 0.2, 0);
    bone.linkTransformNode(tNode);
    bones.push(bone);
    nodes.push(tNode);
  }
  return skel;
}

describe('Animation Suite (Phases 1-3)', () => {
  it('evaluates all easing curves and generates SVG paths', () => {
    for (const meta of EASING_LIST) {
      const start = evaluateEasing(meta.id, 0);
      const end = evaluateEasing(meta.id, 1);
      expect(start).toBeCloseTo(0, 3);
      expect(end).toBeCloseTo(1, 3);
      const svg = getEasingSvgPath(meta.id);
      expect(svg.startsWith('M')).toBe(true);
      expect(svg).toContain('L');
    }
    // BackOut should overshoot > 1 in the middle
    expect(evaluateEasing('easeOutBack', 0.65)).toBeGreaterThan(1.0);
  });

  it('creates keyframe presets, evaluates tracks, and bakes Babylon AnimationGroup', () => {
    const { engine, scene, service } = createMockService();
    const box = MeshBuilder.CreateBox('Crate', { size: 1 }, scene);
    service.selectedMesh = box;

    const kfService = new KeyframeAnimationService(service);
    const clip = kfService.applyMotionPreset('bounce', [box], { duration: 1.5, clipName: 'CrateBounce' });

    expect(clip.name).toBe('CrateBounce');
    expect(clip.tracks.length).toBe(1);
    expect(clip.tracks[0].keyframes.length).toBeGreaterThanOrEqual(4);

    const mid = evaluateTrackAtTime(clip.tracks[0], 0.72);
    expect(mid).not.toBeNull();
    expect(mid!.position.y).toBeGreaterThan(0.1);

    const ag = scene.animationGroups.find((g) => g.name === 'CrateBounce');
    expect(ag).toBeDefined();
    expect(ag!.targetedAnimations.length).toBe(3);

    kfService.dispose();
    scene.dispose();
    engine.dispose();
  });

  it('builds procedural character animations with Mixamo-style parameters and AI pose plans', () => {
    const { engine, scene, service } = createMockService();
    const mesh = MeshBuilder.CreateBox('Hero', { size: 1 }, scene);
    const skel = createHumanoidSkeleton(scene);
    mesh.skeleton = skel;
    service.selectedMesh = mesh;

    expect(detectSkeletonRigKind(skel)).toBe('humanoid');
    expect(PROCEDURAL_CHARACTER_CLIPS.length).toBeGreaterThanOrEqual(15);

    const charSvc = new CharacterAnimationService(service);
    charSvc.params = {
      ...DEFAULT_CHARACTER_MOTION_PARAMS,
      speed: 1.25,
      intensity: 1.1,
      armSpace: 15,
      mirror: true,
    };

    const walkGroup = charSvc.applyClipToCharacter('walk', 'HeroWalk', mesh);
    expect(walkGroup.name).toBe('HeroWalk');
    expect(walkGroup.targetedAnimations.length).toBeGreaterThan(8);

    const aiPlan = parseAICharacterMotionResponse(
      JSON.stringify({
        name: 'ZombieWalk',
        duration: 1.4,
        loop: true,
        reasoning: 'Shuffling outstretched arms.',
        keyframes: [
          { t: 0, hipsOffset: { y: -0.05 }, bones: { Spine: [20, 0, 0], UpperArm_L: [-70, 0, 0] } },
          { t: 0.5, hipsOffset: { y: 0.02 }, bones: { Spine: [18, 8, 0], UpperArm_L: [-65, 0, 0] } },
          { t: 1.0, hipsOffset: { y: -0.05 }, bones: { Spine: [20, 0, 0], UpperArm_L: [-70, 0, 0] } },
        ],
      })
    );
    const aiGroup = charSvc.buildAICharacterAnimationGroup(skel, aiPlan, charSvc.params);
    expect(aiGroup.name).toBe('ZombieWalk');
    expect(aiGroup.targetedAnimations.length).toBeGreaterThanOrEqual(2);

    // Export to compact motion pack JSON
    const exported = exportAnimationGroupToMotionPack(walkGroup);
    expect(exported.format).toBe('mesheditor-motion-v1');
    expect(exported.tracks.length).toBeGreaterThan(5);

    charSvc.dispose();
    scene.dispose();
    engine.dispose();
  });

  it('maps Mixamo/Unreal/BVH bone names and parses & retargets BVH clips', async () => {
    expect(resolveCanonicalBoneKey('mixamorig:LeftArm')).toBe('UpperArm_L');
    expect(resolveCanonicalBoneKey('mixamorig:RightUpLeg')).toBe('UpLeg_R');
    expect(resolveCanonicalBoneKey('pelvis')).toBe('Hips');

    const map = buildHeuristicBoneMapping(
      ['mixamorig:Hips', 'mixamorig:Spine1', 'mixamorig:LeftArm', 'mixamorig:RightForeArm'],
      ['Root', 'Hips', 'Spine', 'Chest', 'UpperArm_L', 'ForeArm_R']
    );
    expect(map['mixamorig:Hips']).toBe('Hips');
    expect(map['mixamorig:Spine1']).toBe('Spine');
    expect(map['mixamorig:LeftArm']).toBe('UpperArm_L');
    expect(map['mixamorig:RightForeArm']).toBe('ForeArm_R');

    const sampleBVH = `
HIERARCHY
ROOT Hips
{
  OFFSET 0.0 95.0 0.0
  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation
  JOINT Spine
  {
    OFFSET 0.0 15.0 0.0
    CHANNELS 3 Zrotation Xrotation Yrotation
    JOINT LeftArm
    {
      OFFSET 18.0 25.0 0.0
      CHANNELS 3 Zrotation Xrotation Yrotation
      End Site
      {
        OFFSET 25.0 0.0 0.0
      }
    }
  }
}
MOTION
Frames: 3
Frame Time: 0.033333
0 95 0 0 0 0 0 5 0 0 -10 0
0 98 5 0 4 0 0 10 0 0 -25 0
0 95 10 0 0 0 0 5 0 0 -10 0
`.trim();

    const parsed = parseBVH(sampleBVH);
    expect(parsed.joints.length).toBe(3);
    expect(parsed.frameCount).toBe(3);

    const pack = bvhToMotionPack(parsed, 'TestBVH', true);
    expect(pack.format).toBe('mesheditor-motion-v1');
    expect(pack.tracks.length).toBe(3);

    const { engine, scene, service } = createMockService();
    const skel = createHumanoidSkeleton(scene);
    const res = await applyMotionPackToSkeleton(service, skel, pack);
    expect(res.mappedBoneCount).toBe(3);
    expect(res.animationGroup.name).toBe('TestBVH');

    scene.dispose();
    engine.dispose();
  });

  it('parses AI Keyframe JSON responses cleanly', () => {
    const { engine, scene } = createMockService();
    const lid = MeshBuilder.CreateBox('ChestLid', { size: 1 }, scene);
    lid.position = new Vector3(0, 1, 0);

    const parsed = parseAIKeyframeResponse(
      '```json\n{"name":"OpenLid","duration":1.0,"loopMode":"once","tracks":[{"meshName":"ChestLid","keyframes":[{"time":0,"rotationDeg":{"x":0,"y":0,"z":0},"easing":"easeOutBack"},{"time":1,"rotationDeg":{"x":-95,"y":0,"z":0},"easing":"linear"}]}]}\n```',
      [lid]
    );
    expect(parsed.name).toBe('OpenLid');
    expect(parsed.tracks[0].meshName).toBe('ChestLid');
    expect(parsed.tracks[0].keyframes[1].rotationDeg.x).toBe(-95);

    scene.dispose();
    engine.dispose();
  });

  it('rigs and animates real mario.glb without arm stretching or crossing', async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    new FreeCamera('c', new Vector3(0, 1, -3), scene);
    const data = new Uint8Array(fs.readFileSync('./docs/models/mario.glb'));
    const res = await SceneLoader.ImportMeshAsync('', '', data, scene, undefined, '.glb');
    const cap = res.meshes.find((m) => m.name === 'Cap_Emblem') as Mesh;
    const gloves = res.meshes.find((m) => m.name === 'Gloves_White') as Mesh;
    const shirt = res.meshes.find((m) => m.name === 'Shirt_Red') as Mesh;

    const service: any = {
      engine,
      scene,
      selectedMesh: cap,
      selectedNodes: [cap],
      animationGroups: [],
      activeAnimationGroup: null,
      events: {},
      recordAction: () => {},
      runWithoutRecording: (fn: () => void) => fn(),
      isEditorHelper: () => false,
      isGizmoMesh: () => false,
      loadAnimationsFromScene: () => {
        service.animationGroups = scene.animationGroups.slice();
      },
      selectAnimationGroup: (name: string) => {
        const ag = scene.animationGroups.find((g) => g.name === name) || null;
        service.activeAnimationGroup = ag;
        return ag;
      },
    };
    const wpc = new WeightPaintController(service);
    service.weightPaintController = wpc;
    const skel = wpc.createAutoRig(cap, 'chibi', {
      weightMethod: 'geodesic',
      useContourFit: true,
      autoRigidParts: true,
    });

    const charSvc = new CharacterAnimationService(service);
    charSvc.previewClip('idle', cap);
    scene.render();
    const ag = charSvc.previewClip('idle_heroic', cap)!;
    ag.goToFrame(10);
    scene.render();
    skel.prepare(true);

    for (const targetMesh of [shirt, gloves]) {
      const pos = targetMesh.getVerticesData(VertexBuffer.PositionKind)!;
      const idx = targetMesh.getVerticesData(VertexBuffer.MatricesIndicesKind)!;
      const wts = targetMesh.getVerticesData(VertexBuffer.MatricesWeightsKind)!;
      const mats = skel.getTransformMatrices(targetMesh);
      const wm = targetMesh.getWorldMatrix();

      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
      const tmpM = new Matrix();
      const v = new Vector3();
      const acc = new Vector3();
      const pOut = new Vector3();
      const boneCounts: Record<string, number> = {};
      for (let i = 0; i < pos.length / 3; i++) {
        v.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
        acc.set(0, 0, 0);
        const topBone = skel.bones[Math.round(idx[i * 4])]?.name || '?';
        boneCounts[topBone] = (boneCounts[topBone] || 0) + 1;
        for (let k = 0; k < 4; k++) {
          const w = wts[i * 4 + k];
          if (w <= 0) continue;
          const bi = Math.round(idx[i * 4 + k]);
          Matrix.FromArrayToRef(mats, bi * 16, tmpM);
          Vector3.TransformCoordinatesToRef(v, tmpM, pOut);
          acc.addInPlace(pOut.scale(w));
        }
        Vector3.TransformCoordinatesToRef(acc, wm, pOut);
        if (pOut.x < minX) minX = pOut.x;
        if (pOut.x > maxX) maxX = pOut.x;
        if (pOut.y < minY) minY = pOut.y;
        if (pOut.y > maxY) maxY = pOut.y;
        if (pOut.z < minZ) minZ = pOut.z;
        if (pOut.z > maxZ) maxZ = pOut.z;
      }
      expect(maxX - minX).toBeLessThan(1.5);
      expect(minY).toBeGreaterThan(0.2);
    }

    charSvc.dispose();
    wpc.dispose();
    scene.dispose();
    engine.dispose();
  });

  it('creates an exact 65-bone Mixamo standard rig preset and animates it cleanly', () => {
    const { engine, scene, service } = createMockService();
    service.recordAction = () => {};
    service.runWithoutRecording = (fn: () => void) => fn();
    service.isEditorHelper = () => false;
    service.isGizmoMesh = () => false;

    const body = MeshBuilder.CreateBox('MixamoHero', { width: 1.4, height: 1.8, depth: 0.4 }, scene);
    body.position.y = 0.9;
    service.importedMeshes = [body];
    service.selectedMesh = body;
    service.selectedNodes = [body];

    const wpc = new WeightPaintController(service);
    service.weightPaintController = wpc;

    const skel = wpc.createAutoRig(body, 'mixamo_65', { weightMethod: 'envelope' });
    expect(skel.bones.length).toBe(65);
    expect(skel.bones.some((b) => b.name === 'mixamorig:Hips')).toBe(true);
    expect(skel.bones.some((b) => b.name === 'mixamorig:LeftArm')).toBe(true);
    expect(skel.bones.some((b) => b.name === 'mixamorig:RightHandIndex3')).toBe(true);
    expect(skel.bones.some((b) => b.name === 'mixamorig:LeftToe_End')).toBe(true);

    const charSvc = new CharacterAnimationService(service);
    const ag = charSvc.applyClipToCharacter('walk', 'MixamoWalk', body);
    expect(ag.name).toBe('MixamoWalk');
    expect(ag.targetedAnimations.length).toBeGreaterThanOrEqual(10);

    charSvc.dispose();
    wpc.dispose();
    scene.dispose();
    engine.dispose();
  });

  it('manages built-in, manifest, and custom sets in MotionSetLibrary', async () => {
    expect(inferClipCategoryAndIcon('SwordSlash').category).toBe('Combat');
    expect(inferClipCategoryAndIcon('HappyIdle').category).toBe('Idle');
    expect(inferClipCategoryAndIcon('SprintForward').category).toBe('Locomotion');
    expect(inferClipCategoryAndIcon('VictoryDance').category).toBe('Emotes');

    const lib = new MotionSetLibrary();
    expect(lib.getSets().length).toBe(1);
    expect(lib.getSets()[0].id).toBe('builtin_procedural');

    const mockPack = {
      format: 'mesheditor-motion-v1' as const,
      name: 'HeroRun',
      fps: 30,
      frameCount: 2,
      loop: true,
      worldSpaceDeltas: true,
      tracks: [{ bone: 'Hips', rotations: [0, 0, 0, 1, 0, 0, 0, 1] }],
    };

    const customSet = lib.registerCustomSet('my_pack.glb', [mockPack], 'GLB');
    expect(customSet.sourceKind).toBe('custom');
    expect(customSet.name).toBe('Custom: my_pack');
    expect(customSet.clips.length).toBe(1);
    expect(customSet.clips[0].category).toBe('Locomotion');

    const resolvedCustom = await lib.resolveClipPack(customSet.id, customSet.clips[0].id);
    expect(resolvedCustom).toBe(mockPack);

    // Test manifest loading and lazy clip fetching with mocked global fetch
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      if (url.endsWith('sets.json')) {
        return {
          ok: true,
          json: async () => ({
            version: 1,
            sets: [
              {
                id: 'quaternius_ual',
                name: 'Quaternius Universal (CC0)',
                license: 'CC0',
                clips: [{ id: 'slash', name: 'SwordSlash', file: 'slash.anim.json' }],
              },
            ],
          }),
        } as any;
      }
      if (url.endsWith('slash.anim.json')) {
        return {
          ok: true,
          json: async () => ({ ...mockPack, name: 'SwordSlash' }),
        } as any;
      }
      return { ok: false } as any;
    }) as any;

    try {
      await lib.loadManifest('assets/animations/sets.json');
      const manifestSet = lib.getSetById('quaternius_ual');
      expect(manifestSet).toBeDefined();
      expect(manifestSet!.sourceKind).toBe('manifest');
      expect(lib.getSets()[0].id).toBe('quaternius_ual');

      const lazyPack = await lib.resolveClipPack('quaternius_ual', 'slash');
      expect(lazyPack?.name).toBe('SwordSlash');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('aligns Built-in Procedural animations to -Z-facing skeletons without 180-degree flip', () => {
    const { engine, scene, service } = createMockService();
    new FreeCamera('c', new Vector3(0, 1, -3), scene);
    const skel = new Skeleton('NegZFacingHumanoid', 'negz_skel', scene);

    // Upright humanoid facing -Z: LeftArm at +X, Toe_L at -Z relative to Foot_L
    const spec: Array<[string, number, [number, number, number]]> = [
      ['Hips', -1, [0, 0.9, 0]],
      ['Spine', 0, [0, 0.15, 0]],
      ['Chest', 1, [0, 0.2, 0]],
      ['UpperArm_L', 2, [0.2, 0.1, 0]],
      ['ForeArm_L', 3, [0.25, 0, 0]],
      ['UpperArm_R', 2, [-0.2, 0.1, 0]],
      ['ForeArm_R', 5, [-0.25, 0, 0]],
      ['UpLeg_L', 0, [0.1, -0.05, 0]],
      ['Leg_L', 7, [0, -0.4, 0]],
      ['Foot_L', 8, [0, -0.4, 0]],
      ['Toe_L', 9, [0, -0.05, -0.15]],
    ];

    const bones: Bone[] = [];
    const nodes: TransformNode[] = [];
    for (const [name, parentIdx, pos] of spec) {
      const bone = new Bone(name, skel, parentIdx >= 0 ? bones[parentIdx] : null, Matrix.Identity(), Matrix.Identity());
      const tNode = new TransformNode(name, scene);
      if (parentIdx >= 0) tNode.parent = nodes[parentIdx];
      tNode.position.set(pos[0], pos[1], pos[2]);
      bone.linkTransformNode(tNode);
      bones.push(bone);
      nodes.push(tNode);
    }

    const mesh = MeshBuilder.CreateBox('NegZHero', { size: 1 }, scene);
    mesh.skeleton = skel;
    service.selectedMesh = mesh;

    const charSvc = new CharacterAnimationService(service);
    const sitGroup = charSvc.applyClipToCharacter('sit', 'SitNegZ', mesh);
    sitGroup.goToFrame(0);
    scene.render();

    const upLegL = nodes[7];
    const legL = nodes[8];
    upLegL.computeWorldMatrix(true);
    legL.computeWorldMatrix(true);

    // When sitting and facing -Z, the knee (Leg_L) must move forward in -Z relative to the hip (UpLeg_L)
    const kneeDz = legL.getAbsolutePosition().z - upLegL.getAbsolutePosition().z;
    expect(kneeDz).toBeLessThan(-0.2);

    charSvc.dispose();
    scene.dispose();
    engine.dispose();
  });

  it('supports Arm Space range from -90 to +90 degrees in UI template and CharacterAnimateTool', async () => {
    const { CharacterAnimationEditorTool } = await import('../../src/tools/editor/CharacterAnimationEditorTool');
    const { CharacterAnimateTool } = await import('../../src/tools/builtin/AnimateMeshTool');

    // 1. UI slider min/max check
    const toolViewHtml = new CharacterAnimationEditorTool().getViewTemplate();
    expect(toolViewHtml).toMatch(/id="charAnimArmSpace"[^>]*min="-90"[^>]*max="90"/);

    // 2. AI tool parameter description & clamping check
    const { engine, scene, service } = createMockService();
    const mesh = MeshBuilder.CreateBox('ShrekHero', { size: 1 }, scene);
    mesh.skeleton = createHumanoidSkeleton(scene);
    service.selectedMesh = mesh;
    const charSvc = new CharacterAnimationService(service);
    service.characterAnimationService = charSvc;

    const animTool = new CharacterAnimateTool();
    expect(animTool.parameters.properties.armSpace.description).toContain('-90 to 90');

    const ctx: any = {
      service,
      scene,
      findMeshByNameOrId: () => mesh,
    };

    animTool.execute({ clipIds: ['idle'], armSpace: -85 }, ctx);
    expect(charSvc.params.armSpace).toBe(-85);

    animTool.execute({ clipIds: ['idle'], armSpace: 88 }, ctx);
    expect(charSvc.params.armSpace).toBe(88);

    // Clamps beyond [-90, 90]
    animTool.execute({ clipIds: ['idle'], armSpace: -140 }, ctx);
    expect(charSvc.params.armSpace).toBe(-90);

    animTool.execute({ clipIds: ['idle'], armSpace: 150 }, ctx);
    expect(charSvc.params.armSpace).toBe(90);

    charSvc.dispose();
    scene.dispose();
    engine.dispose();
  });

  it('places Left limbs at -X and Right limbs at +X across all Auto-Rig presets and aligns retargeted/procedural animations without 180-degree flip', async () => {
    const { engine, scene, service } = createMockService();
    new FreeCamera('c', new Vector3(0, 1, 3), scene);
    service.recordAction = () => {};
    service.runWithoutRecording = (fn: () => void) => fn();
    service.isEditorHelper = () => false;
    service.isGizmoMesh = () => false;

    const wpc = new WeightPaintController(service);
    service.weightPaintController = wpc;
    const charSvc = new CharacterAnimationService(service);
    service.characterAnimationService = charSvc;

    // 1. Check all Auto-Rig presets follow Babylon.js left-handed +Z-facing anatomy (Left = -X, Right = +X)
    const presetChecks: Array<{
      preset: 'mixamo_65' | 'humanoid' | 'chibi' | 'quadruped';
      useContourFit?: boolean;
      leftBone: string;
      rightBone: string;
    }> = [
      { preset: 'mixamo_65', useContourFit: false, leftBone: 'mixamorig:LeftArm', rightBone: 'mixamorig:RightArm' },
      { preset: 'humanoid', useContourFit: false, leftBone: 'UpperArm_L', rightBone: 'UpperArm_R' },
      { preset: 'humanoid', useContourFit: true, leftBone: 'UpperArm_L', rightBone: 'UpperArm_R' },
      { preset: 'chibi', useContourFit: false, leftBone: 'UpperArm_L', rightBone: 'UpperArm_R' },
      { preset: 'quadruped', useContourFit: false, leftBone: 'FrontLeg_L', rightBone: 'FrontLeg_R' },
    ];

    for (const cfg of presetChecks) {
      const m = MeshBuilder.CreateBox(`Hero_${cfg.preset}_${cfg.useContourFit ? 'cf' : 'std'}`, { width: 1.4, height: 1.8, depth: 0.4 }, scene);
      m.position.y = 0.9;
      service.importedMeshes = [m];
      service.selectedMesh = m;
      service.selectedNodes = [m];

      const skel = wpc.createAutoRig(m, cfg.preset, {
        weightMethod: 'envelope',
        useContourFit: cfg.useContourFit,
      });
      const leftNode = skel.bones.find((b) => b.name === cfg.leftBone)?.getTransformNode()!;
      const rightNode = skel.bones.find((b) => b.name === cfg.rightBone)?.getTransformNode()!;
      expect(leftNode).toBeDefined();
      expect(rightNode).toBeDefined();
      leftNode.computeWorldMatrix(true);
      rightNode.computeWorldMatrix(true);
      expect(leftNode.getAbsolutePosition().x).toBeLessThan(-0.05);
      expect(rightNode.getAbsolutePosition().x).toBeGreaterThan(0.05);
    }

    // 2. Retarget a standard +Z-facing motion pack (leftArmWorldSignX = -1, like Quaternius/Mixamo)
    // onto BOTH 20-bone humanoid (no Toe bone!) and 65-bone mixamo_65 Auto-Rig and verify forward +Z bend
    const sittingPack = {
      format: 'mesheditor-motion-v1' as const,
      name: 'TestSitForward',
      fps: 30,
      frameCount: 2,
      loop: true,
      worldSpaceDeltas: true,
      leftArmWorldSignX: -1,
      tracks: [
        // -86 deg around X swings thigh (-Y) forward toward +Z in Babylon left-handed space
        { bone: 'DEF-thigh.L', rotations: [-0.6768, 0, 0, 0.7361, -0.6768, 0, 0, 0.7361] },
        { bone: 'DEF-shin.L', rotations: [0.6435, 0, 0, 0.7654, 0.6435, 0, 0, 0.7654] },
        // +80 deg around Y bends -X left forearm forward toward +Z
        { bone: 'DEF-forearm.L', rotations: [0, 0.6412, 0, 0.7673, 0, 0.6412, 0, 0.7673] },
      ],
    };

    for (const preset of ['humanoid', 'mixamo_65'] as const) {
      const m = MeshBuilder.CreateBox(`AnimTest_${preset}`, { width: 1.4, height: 1.8, depth: 0.4 }, scene);
      m.position.y = 0.9;
      service.importedMeshes = [m];
      service.selectedMesh = m;
      service.selectedNodes = [m];

      const skel = wpc.createAutoRig(m, preset, { weightMethod: 'envelope', useContourFit: false });

      const retargeted = await applyMotionPackToSkeleton(service, skel, sittingPack, {
        clipName: `RetargetSit_${preset}`,
        autoPlay: true,
      });
      retargeted.animationGroup.goToFrame(0);
      scene.render();

      const upLegName = preset === 'mixamo_65' ? 'mixamorig:LeftUpLeg' : 'UpLeg_L';
      const legName = preset === 'mixamo_65' ? 'mixamorig:LeftLeg' : 'Leg_L';
      const foreArmName = preset === 'mixamo_65' ? 'mixamorig:LeftForeArm' : 'ForeArm_L';
      const handName = preset === 'mixamo_65' ? 'mixamorig:LeftHand' : 'Hand_L';

      const upLegNode = skel.bones.find((b) => b.name === upLegName)!.getTransformNode()!;
      const legNode = skel.bones.find((b) => b.name === legName)!.getTransformNode()!;
      const foreArmNode = skel.bones.find((b) => b.name === foreArmName)!.getTransformNode()!;
      const handNode = skel.bones.find((b) => b.name === handName)!.getTransformNode()!;
      upLegNode.computeWorldMatrix(true);
      legNode.computeWorldMatrix(true);
      foreArmNode.computeWorldMatrix(true);
      handNode.computeWorldMatrix(true);

      // Knee and hand must swing forward toward +Z (NOT 180 deg backward toward -Z!)
      expect(legNode.getAbsolutePosition().z - upLegNode.getAbsolutePosition().z).toBeGreaterThan(0.15);
      expect(handNode.getAbsolutePosition().z - foreArmNode.getAbsolutePosition().z).toBeGreaterThan(0.05);

      // Also verify built-in procedural 'sit' clip bends knee forward in +Z
      const procSit = charSvc.applyClipToCharacter('sit', `ProcSit_${preset}`, m);
      procSit.goToFrame(0);
      scene.render();
      upLegNode.computeWorldMatrix(true);
      legNode.computeWorldMatrix(true);
      expect(legNode.getAbsolutePosition().z - upLegNode.getAbsolutePosition().z).toBeGreaterThan(0.15);
    }

    // 3. Verify Mixamo X-Mirror weight painting mirrors mixamorig:LeftArm <-> mixamorig:RightArm
    const mirrorMesh = MeshBuilder.CreateSphere('MixamoMirrorHero', { diameterX: 1.4, diameterY: 1.8, diameterZ: 0.5, segments: 12 }, scene);
    mirrorMesh.position.y = 0.9;
    service.importedMeshes = [mirrorMesh];
    service.selectedMesh = mirrorMesh;
    service.selectedNodes = [mirrorMesh];
    const mixSkel = wpc.createAutoRig(mirrorMesh, 'mixamo_65', { weightMethod: 'envelope', useContourFit: false });
    const leftArmIdx = mixSkel.bones.findIndex((b) => b.name === 'mixamorig:LeftArm');
    const rightArmIdx = mixSkel.bones.findIndex((b) => b.name === 'mixamorig:RightArm');
    expect(leftArmIdx).toBeGreaterThanOrEqual(0);
    expect(rightArmIdx).toBeGreaterThanOrEqual(0);
    wpc.symmetryX = true;
    wpc.brushMode = 'replace';
    wpc.targetWeight = 1.0;
    wpc.radius = 0.6;
    wpc.strength = 1.0;
    const leftArmNode = mixSkel.bones[leftArmIdx].getTransformNode()!;
    leftArmNode.computeWorldMatrix(true);
    const leftArmPos = leftArmNode.getAbsolutePosition().clone();
    const modified = wpc.applyWeightBrushStroke(mirrorMesh, leftArmPos, leftArmIdx);
    expect(modified).toBeGreaterThan(0);
    // Confirm right-side (+X) vertices received weight for mixamorig:RightArm via X-mirror
    const mIndices = mirrorMesh.getVerticesData(VertexBuffer.MatricesIndicesKind)!;
    const mWeights = mirrorMesh.getVerticesData(VertexBuffer.MatricesWeightsKind)!;
    const pos = mirrorMesh.getVerticesData(VertexBuffer.PositionKind)!;
    let rightSideHasRightArmWeight = false;
    for (let i = 0; i < pos.length / 3; i++) {
      if (pos[i * 3] > 0.2) {
        for (let k = 0; k < 4; k++) {
          if (Math.round(mIndices[i * 4 + k]) === rightArmIdx && mWeights[i * 4 + k] > 0.25) {
            rightSideHasRightArmWeight = true;
          }
        }
      }
    }
    expect(rightSideHasRightArmWeight).toBe(true);

    charSvc.dispose();
    wpc.dispose();
    scene.dispose();
    engine.dispose();
  });

  it('disposes active character animation preview and restores bind pose when switching to another tool', async () => {
    localStorage.clear();
    document.body.className = '';
    const container = document.createElement('div');
    document.body.appendChild(container);
    const engine = new NullEngine({
      renderWidth: 800,
      renderHeight: 600,
      textureSize: 256,
      deterministicLockstep: false,
      lockstepMaxSteps: 1,
    });
    const app = new MeshEditorApp({ container, engine });

    try {
      const scene = app.service.scene;
      const mesh = MeshBuilder.CreateBox('HeroChar', { size: 1 }, scene);
      const skel = createHumanoidSkeleton(scene);
      mesh.skeleton = skel;
      app.service.selectedMesh = mesh;
      app.service.selectedNodes = [mesh];

      const charSvc = app.service.characterAnimationService;
      const upLegL = skel.bones.find((b) => b.name === 'UpLeg_L')!.getTransformNode()!;
      const hips = skel.bones.find((b) => b.name === 'Hips')!.getTransformNode()!;

      // Helper to verify every bone matches its recorded bind pose
      const expectBindPose = () => {
        for (const bone of skel.bones) {
          const tNode = bone.getTransformNode();
          if (!tNode) continue;
          const rp: number[] = tNode.metadata?.restPosition;
          const rq: number[] = tNode.metadata?.restRotationQuat;
          if (rp) {
            expect(tNode.position.x).toBeCloseTo(rp[0], 4);
            expect(tNode.position.y).toBeCloseTo(rp[1], 4);
            expect(tNode.position.z).toBeCloseTo(rp[2], 4);
          }
          if (rq && tNode.rotationQuaternion) {
            expect(tNode.rotationQuaternion.x).toBeCloseTo(rq[0], 4);
            expect(tNode.rotationQuaternion.y).toBeCloseTo(rq[1], 4);
            expect(tNode.rotationQuaternion.z).toBeCloseTo(rq[2], 4);
            expect(tNode.rotationQuaternion.w).toBeCloseTo(rq[3], 4);
          }
        }
      };

      // 1. Dock layout: open Character Animation, preview procedural clip, then switch to Material tool
      app.setLayoutMode('dock', false);
      app.toggleDialog('dialog-character-animation', true);
      const previewGroup1 = charSvc.previewClip('walk', mesh)!;
      expect(charSvc.hasActivePreview()).toBe(true);
      expect(previewGroup1.isPlaying).toBe(true);
      previewGroup1.goToFrame(10);
      scene.render();
      // Confirm bone moved away from identity rest rotation during walk preview
      const rqRest: number[] = upLegL.metadata.restRotationQuat;
      const movedDelta =
        Math.abs(upLegL.rotationQuaternion!.x - rqRest[0]) +
        Math.abs(upLegL.rotationQuaternion!.y - rqRest[1]) +
        Math.abs(upLegL.rotationQuaternion!.z - rqRest[2]);
      expect(movedDelta).toBeGreaterThan(0.05);

      // Clicking Outliner should NOT cancel the active preview
      const outlinerDialog = container.querySelector('#dialog-outliner') as HTMLElement;
      app.bringDialogToFront(outlinerDialog);
      expect(charSvc.hasActivePreview()).toBe(true);
      expect(previewGroup1.isPlaying).toBe(true);

      // Switching to another tool via Dock disposes preview & restores bind pose
      app.activateDockTool('dialog-material');
      expect(charSvc.hasActivePreview()).toBe(false);
      expect(previewGroup1.isPlaying).toBe(false);
      expect(previewGroup1.targetedAnimations.length).toBe(0);
      expectBindPose();

      // 2. Floating layout: open Character Animation, preview clip, then open/focus another tool
      app.setLayoutMode('floating', false);
      app.toggleDialog('dialog-character-animation', true);
      const previewGroup2 = charSvc.previewClip('sit', mesh)!;
      expect(charSvc.hasActivePreview()).toBe(true);
      previewGroup2.goToFrame(5);
      scene.render();

      // Open another floating tool -> preview must be disposed and bind pose restored
      app.toggleDialog('dialog-mesh', true);
      expect(charSvc.hasActivePreview()).toBe(false);
      expect(previewGroup2.isPlaying).toBe(false);
      expect(previewGroup2.targetedAnimations.length).toBe(0);
      expectBindPose();

      // 3. Floating layout: focusing an already-open other floating tool dialog stops preview
      app.toggleDialog('dialog-character-animation', true);
      const previewGroup3 = charSvc.previewClip('run', mesh)!;
      expect(charSvc.hasActivePreview()).toBe(true);
      previewGroup3.goToFrame(6);
      scene.render();

      const meshDialog = container.querySelector('#dialog-mesh') as HTMLElement;
      app.bringDialogToFront(meshDialog);
      expect(charSvc.hasActivePreview()).toBe(false);
      expect(previewGroup3.isPlaying).toBe(false);
      expect(previewGroup3.targetedAnimations.length).toBe(0);
      expectBindPose();

      // 4. Previewing a MotionPackClip (imported / CC0 set) and switching tools disposes preview & resets bind pose
      app.toggleDialog('dialog-character-animation', true);
      const sampleBVH = `
HIERARCHY
ROOT Hips
{
  OFFSET 0.0 95.0 0.0
  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation
  JOINT Spine
  {
    OFFSET 0.0 15.0 0.0
    CHANNELS 3 Zrotation Xrotation Yrotation
    End Site
    {
      OFFSET 0.0 20.0 0.0
    }
  }
}
MOTION
Frames: 3
Frame Time: 0.033333
0 95 0 0 0 0 10 25 15
0 105 0 5 10 5 20 35 25
0 95 0 0 0 0 10 25 15
`.trim();
      const pack = bvhToMotionPack(parseBVH(sampleBVH), 'PreviewBVH', false);
      const previewPackGroup = await charSvc.previewMotionPack(pack, mesh);
      expect(charSvc.hasActivePreview()).toBe(true);
      previewPackGroup.goToFrame(1);
      scene.render();
      expect(hips.position.y).not.toBeCloseTo(hips.metadata.restPosition[1], 3);

      app.toggleDialog('dialog-rigging', true);
      expect(charSvc.hasActivePreview()).toBe(false);
      expect(previewPackGroup.isPlaying).toBe(false);
      expect(previewPackGroup.targetedAnimations.length).toBe(0);
      expectBindPose();

      // 5. Permanently applied clips are NOT disposed or reset when switching to another tool
      app.toggleDialog('dialog-character-animation', true);
      const appliedGroup = charSvc.applyClipToCharacter('walk', 'PermanentWalk', mesh);
      expect(charSvc.hasActivePreview()).toBe(false);
      expect(appliedGroup.isPlaying).toBe(true);

      app.toggleDialog('dialog-anim', true);
      expect(appliedGroup.isPlaying).toBe(true);
      expect(appliedGroup.targetedAnimations.length).toBeGreaterThan(0);
    } finally {
      app.dispose();
      engine.dispose();
      container.remove();
      document.body.className = '';
      localStorage.clear();
    }
  });
});
