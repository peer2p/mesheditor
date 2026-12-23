import {
  Color3,
  Mesh,
  NullEngine,
  PBRMaterial,
  VertexBuffer,
} from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MeshEditorService } from '../../src/MeshEditorService';
import { normalizeProtocolResponse } from '../../src/ai/LLMProviderAdapter';
import { synthesizePbrTextureBuffers } from '../../src/tools/textureUtils';

describe('Script-First Pipeline Helpers (Stage 1 & Stage 2)', () => {
  let canvas: HTMLCanvasElement;
  let engine: NullEngine;
  let service: MeshEditorService;

  beforeEach(() => {
    localStorage.clear();
    canvas = document.createElement('canvas');
    canvas.id = 'renderCanvas';
    canvas.width = 640;
    canvas.height = 480;
    document.body.appendChild(canvas);
    engine = new NullEngine();
    service = new MeshEditorService(canvas, {}, engine);
  });

  afterEach(() => {
    service.dispose();
    canvas.remove();
  });

  it('fixes createSDFMesh, rigMesh, retopologizeMesh, placeDecal, solidifyMesh, and architecture meshName resolution', async () => {
    const res = JSON.parse(
      await service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
        description: 'Verify Stage 1 helper contract fixes',
        code: `
          const clayMat = createPBRMaterial('clay_mat', { preset: 'clay', color: '#d9a57c' });

          // 1. createSDFMesh with parts, symmetryX, smoothK fallback, spaces in name & duplicate name
          const creature = await createSDFMesh('Hero Creature', [
            { shape: 'ellipsoid', center: [0, 0.9, 0], size: [0.5, 0.7, 0.4] },
            { shape: 'round_cone', start: [0.22, 1.1, 0], end: [0.55, 0.85, 0], radius: 0.11, endRadius: 0.07 },
            { shape: 'round_cone', start: [0.14, 0.55, 0], end: [0.16, 0.05, 0], radius: 0.12, endRadius: 0.08 },
          ], { symmetryX: true, resolution: 26, smoothK: 0.06, material: clayMat });

          // Duplicate name collision check
          const creature2 = await createSDFMesh('Hero Creature', [
            { shape: 'sphere', center: [0, 0.4, 0], radius: 0.3 },
          ], { resolution: 20, position: [2, 0, 0] });

          // 2. rigMesh calls modeler_rig_and_weight_paint with preset mapping
          const rigRes = await rigMesh(creature, { rigType: 'humanoid' });
          const spineTarget = createLoft('spine_worm', [
            { y: 0, rx: 0.15 }, { y: 0.5, rx: 0.18 }, { y: 1.0, rx: 0.12 }
          ], { sides: 10, position: [-2, 0, 0] });
          const spineRigRes = await rigMesh(spineTarget, { rigType: 'spine' });

          // 3. retopologizeMesh respects targetTriangles (mapped to targetFaces)
          const highSphere = MeshBuilder.CreateSphere('high_sphere', { diameter: 1, segments: 24 }, scene);
          registerMesh(highSphere);
          const trisBeforeRetopo = getPolyCount(highSphere);
          const retopoRes = await retopologizeMesh(highSphere, { mode: 'decimate', targetTriangles: 450 });
          const trisAfterRetopo = getPolyCount(highSphere);

          // 4. placeDecal targets the passed mesh (not just active selection) and maps preset -> decalType
          const wallBox = createBeveledBox('decal_target', { width: 2, height: 2, depth: 0.3, position: [0, 1, -3] });
          const otherBox = createBeveledBox('other_box', { width: 0.5, height: 0.5, depth: 0.5, position: [4, 0.25, 0] });
          service.selectMesh(otherBox);
          const decalRes = await placeDecal(wallBox, { preset: 'star_emblem', face: 'front', size: 0.5 });
          const decalMesh = decalRes?.meshName ? getMesh(decalRes.meshName) || scene.getMeshByName(decalRes.meshName) : null;
          const decalBounds = decalMesh ? getBounds(decalMesh) : null;

          // 5. Architecture helpers with spaces and duplicate names must return real meshes (not null)
          const arch1 = await createArch('Main Arch', { span: 2.0, pierHeight: 1.6, position: { x: 0, y: 0, z: 3 } });
          const arch2 = await createArch('Main Arch', { span: 1.5, pierHeight: 1.2, position: { x: 3, y: 0, z: 3 } });
          const col1 = await createColumn('Temple Column', { height: 2.4, radius: 0.2, position: { x: -3, y: 0, z: 3 } });
          const stairs1 = await createStairs('Grand Stairs', { steps: 6, width: 1.2, position: { x: 5, y: 0, z: 0 } });
          const roof1 = await createRoof('Gable Roof', { width: 3, depth: 2.5, height: 1.0, position: { x: 0, y: 2.5, z: -6 } });
          const mold1 = await createMolding('Room Trim', {
            path: [{ x: -1, y: 0, z: -1 }, { x: 1, y: 0, z: -1 }, { x: 1, y: 0, z: 1 }],
            profile: 'cornice',
          });

          // 6. solidifyMesh with flip=true must solidify the entire mesh (not selectedOnly)
          const bowl = MeshBuilder.CreateSphere('open_bowl', { diameter: 0.8, slice: 0.5, segments: 10 }, scene);
          registerMesh(bowl);
          const bowlTrisBefore = getPolyCount(bowl);
          solidifyMesh(bowl, 0.04, true);
          const bowlTrisAfter = getPolyCount(bowl);

          // 7. createWallWithOpenings handles vertically stacked 2-story openings & arch/round openings
          const facadeWall = createWallWithOpenings('two_story_wall', {
            width: 5,
            height: 5,
            thickness: 0.25,
            openings: [
              { x: -1.2, y: 0.9, width: 1.0, height: 1.2, type: 'rect' },
              { x: -1.2, y: 3.1, width: 1.0, height: 1.1, type: 'arch' },
              { x: 1.2, y: 3.1, width: 0.9, height: 0.9, type: 'round' },
            ],
            plinthHeight: 0.3,
            corniceHeight: 0.2,
          });

          return {
            creatureName: creature?.name || null,
            creatureTris: creature ? getPolyCount(creature) : 0,
            creature2Name: creature2?.name || null,
            rigPreset: rigRes?.preset,
            hasCreatureSkeleton: !!creature?.skeleton,
            spinePreset: spineRigRes?.preset,
            hasSpineSkeleton: !!spineTarget?.skeleton,
            trisBeforeRetopo,
            trisAfterRetopo,
            retopoStatus: retopoRes?.status,
            decalStatus: decalRes?.status,
            decalMeshName: decalRes?.meshName || null,
            decalCenterZ: decalBounds?.center?.z ?? 999,
            arch1: arch1?.name || null,
            arch2: arch2?.name || null,
            col1: col1?.name || null,
            stairs1: stairs1?.name || null,
            roof1: roof1?.name || null,
            mold1: mold1?.name || null,
            bowlTrisBefore,
            bowlTrisAfter,
            facadeWallTris: getPolyCount(facadeWall),
          };
        `,
      })
    );

    expect(res.status).toBe('ok');
    expect(res.result.creatureName).toBe('Hero_Creature');
    expect(res.result.creatureTris).toBeGreaterThan(50);
    expect(res.result.creature2Name).toContain('Hero_Creature');
    expect(res.result.creature2Name).not.toBe(res.result.creatureName);

    expect(res.result.rigPreset).toBe('humanoid');
    expect(res.result.hasCreatureSkeleton).toBe(true);
    expect(res.result.spinePreset).toBe('spine_chain');
    expect(res.result.hasSpineSkeleton).toBe(true);

    expect(res.result.retopoStatus).toBe('ok');
    expect(res.result.trisAfterRetopo).toBeLessThan(res.result.trisBeforeRetopo);

    expect(res.result.decalStatus).toBe('ok');
    expect(res.result.decalMeshName).toBeTruthy();
    // decal_target sits at z = -3 (other_box selected at x = 4, z = 0)
    expect(res.result.decalCenterZ).toBeLessThan(-2.0);

    expect(res.result.arch1).toBe('Main_Arch');
    expect(res.result.arch2).toContain('Main_Arch');
    expect(res.result.arch2).not.toBe(res.result.arch1);
    expect(res.result.col1).toBe('Temple_Column');
    expect(res.result.stairs1).toBe('Grand_Stairs');
    expect(res.result.roof1).toBe('Gable_Roof');
    expect(res.result.mold1).toBe('Room_Trim');

    expect(res.result.bowlTrisAfter).toBeGreaterThan(res.result.bowlTrisBefore * 1.8);
    expect(res.result.facadeWallTris).toBeGreaterThan(40);
  });

  it('preserves mirrorMesh pivot, raycasts scatterOnMesh onto sloped terrain, and supports bevelMesh & booleanOp bevel options', async () => {
    const res = JSON.parse(
      await service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
        description: 'Verify mirrorMesh pivot, scatterOnMesh raycast, bevelMesh, and booleanOp bevel',
        code: `
          const mat = createPBRMaterial('steel_mat', { preset: 'brushed_steel' });

          // 1. mirrorMesh preserves mirrored pivot and supports merge option
          const leftWing = createBeveledBox('wing_left', {
            width: 0.6, height: 0.1, depth: 0.4, radius: 0.02, material: mat, position: [-1.2, 0.5, 0.3],
          });
          leftWing.rotation.z = 0.25;
          const rightWing = mirrorMesh(leftWing, 'x', 'wing_right');
          const rightBounds = getBounds(rightWing);

          const halfHull = createBeveledBox('hull_half', {
            width: 0.5, height: 0.4, depth: 1.0, radius: 0.02, material: mat, position: [-0.25, 0.2, 0],
          });
          const mergedHull = mirrorMesh(halfHull, 'x', { name: 'full_hull', merge: true });
          const hullBounds = getBounds(mergedHull);

          // 2. scatterOnMesh raycasts onto a sloped terrain (maxY = 2.0, minY = 0.0)
          const slope = createTerrainPatch('sloped_hill', {
            width: 4, depth: 4, subdivisions: 12,
            heightFn: (x) => (x + 2) * 0.5, // linear ramp from y=0 at x=-2 to y=2 at x=+2
            material: mat,
          });
          const pebbleProto = createBeveledBox('pebble_proto', { width: 0.1, height: 0.1, depth: 0.1, radius: 0.01 });
          const pebbles = scatterOnMesh(pebbleProto, slope, 8, {
            seed: 42, minScale: 1, maxScale: 1, minDistance: 0.3, alignToNormal: true, keepOriginal: false,
          });
          const slopeErrors = pebbles.map((p) => {
            const expectedSurfaceY = (p.position.x + 2) * 0.5;
            const b = getBounds(p);
            return Math.abs(b.min.y - expectedSurfaceY);
          });
          const maxSlopeError = Math.max(...slopeErrors);
          const avgPebbleY = pebbles.reduce((acc, p) => acc + p.position.y, 0) / pebbles.length;

          // 3. Standalone bevelMesh + booleanOp with bevelWidth
          const sharpBox = MeshBuilder.CreateBox('sharp_block', { width: 1, height: 1, depth: 1 }, scene);
          sharpBox.material = mat;
          sharpBox.position.set(0, 0.5, -4);
          registerMesh(sharpBox);
          const trisBeforeBevel = getPolyCount(sharpBox);
          bevelMesh(sharpBox, { width: 0.05, segments: 2 });
          const trisAfterBevel = getPolyCount(sharpBox);

          const baseBlock = MeshBuilder.CreateBox('csg_base', { width: 1.2, height: 1.2, depth: 1.2 }, scene);
          baseBlock.position.set(3, 0.6, -4);
          baseBlock.material = mat;
          const cutter = MeshBuilder.CreateCylinder('csg_cutter', { height: 2, diameter: 0.5, tessellation: 12 }, scene);
          cutter.position.set(3, 0.6, -4);
          const carved = await booleanOp(baseBlock, cutter, 'subtract', 'carved_block', { bevelWidth: 0.02, bevelSegments: 1 });

          return {
            rightPivotX: rightWing.position.x,
            rightPivotY: rightWing.position.y,
            rightPivotZ: rightWing.position.z,
            rightBoundsCenterX: rightBounds.center.x,
            hullWidth: hullBounds.size.x,
            pebbleCount: pebbles.length,
            maxSlopeError,
            avgPebbleY,
            trisBeforeBevel,
            trisAfterBevel,
            carvedName: carved?.name || null,
            carvedTris: carved ? getPolyCount(carved) : 0,
          };
        `,
      })
    );

    expect(res.status).toBe('ok');
    expect(res.result.rightPivotX).toBeCloseTo(1.2, 3);
    expect(res.result.rightPivotY).toBeCloseTo(0.5, 3);
    expect(res.result.rightPivotZ).toBeCloseTo(0.3, 3);
    expect(res.result.rightBoundsCenterX).toBeCloseTo(1.2, 2);
    expect(res.result.hullWidth).toBeCloseTo(1.0, 2);

    // Every scattered pebble must hug the ramp surface rather than floating at y = 2.0
    expect(res.result.pebbleCount).toBe(8);
    expect(res.result.maxSlopeError).toBeLessThan(0.18);
    expect(res.result.avgPebbleY).toBeLessThan(1.7);

    expect(res.result.trisAfterBevel).toBeGreaterThan(res.result.trisBeforeBevel);
    expect(res.result.carvedName).toBe('carved_block');
    expect(res.result.carvedTris).toBeGreaterThan(12);
  });

  it('upgrades extrudeShape2D (XY/YZ planes + true 45-deg bevel), createTube (stations + tip convergence), createLoft (smooth/squareness/tilt), createSweptProfile (parallel transport & mitered), createLathe (arc), placeRelative, paintVertexRegions & applyStandProud', async () => {
    const res = JSON.parse(
      await service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
        description: 'Verify Stage 2 geometry and organic modeling upgrades',
        code: `
          const sharedMat = createPBRMaterial('shared_green', { color: '#2d7a47', roughness: 0.5 });

          // 1. extrudeShape2D in XY plane (centered along Z) with genuine 45-degree chamfer bevel
          const blade = extrudeShape2D('sword_blade', [
            [-0.1, 0], [0.1, 0], [0.08, 1.0], [0, 1.25], [-0.08, 1.0]
          ], 0.08, { plane: 'xy', bevel: 0.015, material: sharedMat });
          const bladeBounds = getBounds(blade);
          const bladeNormals = blade.getVerticesData(VertexBuffer.NormalKind);
          let hasTiltedBevelNormal = false;
          for (let i = 0; i < bladeNormals.length; i += 3) {
            const nz = Math.abs(bladeNormals[i + 2]);
            if (nz > 0.3 && nz < 0.9) {
              hasTiltedBevelNormal = true;
              break;
            }
          }

          // YZ plane extrusion check
          const sideFin = extrudeShape2D('side_fin', [[0, 0], [0.6, 0], [0.4, 0.5], [0, 0.4]], 0.1, {
            plane: 'yz', position: [2, 0, 0], material: sharedMat,
          });
          const finBounds = getBounds(sideFin);

          // 2. createTube using tapered elliptical stations with single-vertex pointed tip (rx=0, rz=0)
          const horn = createTube('dragon_horn', [
            { x: 0, y: 0, z: 0, rx: 0.14, rz: 0.10, twist: 0 },
            { x: 0.15, y: 0.35, z: -0.1, rx: 0.09, rz: 0.07, twist: 0.4 },
            { x: 0.32, y: 0.72, z: -0.25, rx: 0, rz: 0, twist: 0.8 },
          ], { smooth: true, tessellation: 12, material: sharedMat });

          // 3. createLoft with smooth Catmull-Rom interpolation, squareness=4 (rounded rect), and tilt
          const coarseLoft = createLoft('coarse_torso', [
            { y: 0, rx: 0.25, rz: 0.18 },
            { y: 0.4, rx: 0.35, rz: 0.22 },
            { y: 0.8, rx: 0.28, rz: 0.2 },
          ], { sides: 12, smooth: false });
          const smoothLoft = createLoft('armor_torso', [
            { y: 0, rx: 0.25, rz: 0.18, tiltX: 0.1 },
            { y: 0.4, rx: 0.35, rz: 0.22 },
            { y: 0.8, rx: 0.28, rz: 0.2, tiltX: -0.1 },
          ], { sides: 12, smooth: true, squareness: 4, material: sharedMat });

          // 4. createSweptProfile: twist-free 3D curve + mitered 90-deg closed frame
          const cable = createSweptProfile(
            'curved_cable',
            [[-0.04, -0.02], [0.04, -0.02], [0.04, 0.02], [-0.04, 0.02]],
            [[0, 0, 0], [0, 0.5, 0.3], [0.4, 0.8, 0.6], [0.8, 0.6, 0.2]],
            { smooth: true, scaleStart: 1, scaleEnd: 0.6, material: sharedMat }
          );
          const frame = createSweptProfile(
            'mitered_frame',
            [[0, 0], [0.08, 0], [0.08, 0.1], [0, 0.1]],
            [[-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5]],
            { mitered: true, closed: true, material: sharedMat }
          );

          // 5. createLathe with arc: 0.5 (180-deg wheel arch / half-shell) and smooth: true
          const halfDome = createLathe('half_dome', [[0.01, 0], [0.5, 0], [0.45, 0.3], [0.01, 0.5]], {
            arc: 0.5, smooth: true, tessellation: 16, material: sharedMat,
          });
          const halfBounds = getBounds(halfDome);

          // 6. placeRelative aligns across any side + gap/overlap
          const pedestal = createBeveledBox('pedestal', { width: 2, height: 1, depth: 2, position: [0, 0.5, 4] });
          const sideBox = createBeveledBox('side_box', { width: 0.6, height: 0.4, depth: 0.6 });
          placeRelative(sideBox, pedestal, { side: 'right', gap: -0.02, alignY: 'min', alignZ: 'center' });
          const pedBounds = getBounds(pedestal);
          const sideBounds = getBounds(sideBox);

          // 7. paintVertexRegions + paintVertexGradient(resetAlbedo: true) must NOT mutate sharedMat
          const paintedBall = MeshBuilder.CreateSphere('painted_ball', { diameter: 0.8, segments: 12 }, scene);
          paintedBall.material = sharedMat;
          registerMesh(paintedBall);
          paintVertexRegions(paintedBall, [
            { shape: 'sphere', center: [0.15, 0.1, 0.3], radius: 0.14, color: '#ff5533', mirrorX: true },
          ], '#f2c9a0');

          const gradBox = createBeveledBox('grad_box', { width: 0.5, height: 0.5, depth: 0.5, material: sharedMat });
          paintVertexGradient(gradBox, { fromColor: '#335577', toColor: '#99ccff', resetAlbedo: true });

          // 8. applyStandProud pushes inner vertices outside reference ellipsoid
          const helmet = MeshBuilder.CreateSphere('helmet_shell', { diameter: 0.48, segments: 10 }, scene);
          registerMesh(helmet);
          applyStandProud(helmet, { center: [0, 0, 0], radii: [0.25, 0.25, 0.25], clearance: 0.03 });
          const helmetBounds = getBounds(helmet);

          return {
            bladeCenterZ: bladeBounds.center.z,
            bladeDepthZ: bladeBounds.size.z,
            bladeHeightY: bladeBounds.size.y,
            hasTiltedBevelNormal,
            finWidthX: finBounds.size.x,
            finCenterX: finBounds.center.x,
            hornTris: getPolyCount(horn),
            coarseLoftTris: getPolyCount(coarseLoft),
            smoothLoftTris: getPolyCount(smoothLoft),
            cableTris: getPolyCount(cable),
            frameTris: getPolyCount(frame),
            halfDomeSizeX: halfBounds.size.x,
            halfDomeSizeZ: halfBounds.size.z,
            sideBoxMinX: sideBounds.min.x,
            pedestalMaxX: pedBounds.max.x,
            sideBoxMinY: sideBounds.min.y,
            pedestalMinY: pedBounds.min.y,
            sideBoxCenterZ: sideBounds.center.z,
            pedestalCenterZ: pedBounds.center.z,
            paintedHasColors: !!paintedBall.getVerticesData(VertexBuffer.ColorKind),
            paintedAlbedoWhite: paintedBall.material.albedoColor.equalsWithEpsilon(Color3.White(), 0.01),
            gradAlbedoWhite: gradBox.material.albedoColor.equalsWithEpsilon(Color3.White(), 0.01),
            sharedMatStillGreen: !sharedMat.albedoColor.equalsWithEpsilon(Color3.White(), 0.05),
            helmetRadiusX: helmetBounds.size.x * 0.5,
          };
        `,
      })
    );

    expect(res.status).toBe('ok');
    // XY extrusion centered along Z with 45-degree chamfer bevel
    expect(res.result.bladeCenterZ).toBeCloseTo(0, 3);
    expect(res.result.bladeDepthZ).toBeCloseTo(0.08, 3);
    expect(res.result.bladeHeightY).toBeCloseTo(1.25, 2);
    expect(res.result.hasTiltedBevelNormal).toBe(true);

    // YZ extrusion centered along X at position [2, 0, 0]
    expect(res.result.finWidthX).toBeCloseTo(0.1, 3);
    expect(res.result.finCenterX).toBeCloseTo(2.0, 2);

    // Tapered sweep horn
    expect(res.result.hornTris).toBeGreaterThan(60);

    // Smooth loft produces significantly more rings than coarse loft
    expect(res.result.smoothLoftTris).toBeGreaterThan(res.result.coarseLoftTris * 2);

    // Swept profiles (both smooth parallel-transport and mitered)
    expect(res.result.cableTris).toBeGreaterThan(20);
    expect(res.result.frameTris).toBeGreaterThan(16);

    // Half-dome lathe (arc=0.5) has ~half depth on one axis compared to diameter
    expect(res.result.halfDomeSizeX).toBeGreaterThan(0.8);
    expect(res.result.halfDomeSizeZ).toBeLessThan(0.65);

    // placeRelative: right side with -0.02 overlap, aligned bottom and center Z
    expect(res.result.sideBoxMinX).toBeCloseTo(res.result.pedestalMaxX - 0.02, 2);
    expect(res.result.sideBoxMinY).toBeCloseTo(res.result.pedestalMinY, 2);
    expect(res.result.sideBoxCenterZ).toBeCloseTo(res.result.pedestalCenterZ, 2);

    // Vertex paint & gradient clone shared material safely
    expect(res.result.paintedHasColors).toBe(true);
    expect(res.result.paintedAlbedoWhite).toBe(true);
    expect(res.result.gradAlbedoWhite).toBe(true);
    expect(res.result.sharedMatStillGreen).toBe(true);

    // applyStandProud pushes 0.24 radius sphere out to at least 0.25 + 0.03 = 0.28
    expect(res.result.helmetRadiusX).toBeGreaterThanOrEqual(0.275);
  });

  it('reports sceneBounds and sanity warnings in ExecuteBabylonCodeTool and validates Stage 3 skill recipes', async () => {
    // 1. Verify synced script-first skill contains Babylon gotchas, explicit signatures, and recipes
    const scriptFirstSkill = service.aiAgent.getSkills().find((s) => s.id === 'script-first');
    expect(scriptFirstSkill).toBeTruthy();
    expect(scriptFirstSkill!.instructions).toContain('Babylon.js Pitfalls');
    expect(scriptFirstSkill!.instructions).toContain('placeRelative');
    expect(scriptFirstSkill!.instructions).toContain('Recipe A');
    expect(scriptFirstSkill!.instructions).toContain('Recipe B');

    // 2. Verify clean grounded execution returns sceneBounds and zero warnings
    const cleanRes = JSON.parse(
      await service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
        description: 'Run Recipe A hard-surface assembly',
        code: `
          const steel = createPBRMaterial('Steel_PBR', { preset: 'brushed_steel', pattern: 'metal', scale: 2 });
          const trim = createPBRMaterial('Trim_PBR', { preset: 'painted_metal', color: '#c44536', clearcoat: 0.5 });
          const body = createBeveledBox('Chassis', { width: 1.4, height: 0.5, depth: 0.8, radius: 0.05, material: steel });
          const ventCut = createBeveledBox('VentCut', { width: 0.4, height: 0.2, depth: 1.0, position: [0, 0.05, 0] });
          const chassis = await booleanOp(body, ventCut, 'subtract', 'Chassis_Carved', { bevelWidth: 0.015, bevelSegments: 1 });
          const finL = extrudeShape2D('Fin_L', [[0, 0], [0.45, 0], [0.3, 0.35], [0, 0.25]], 0.06, { plane: 'xy', bevel: 0.01, material: trim });
          placeRelative(finL, chassis, { side: 'top', gap: -0.02, alignX: 'min', alignZ: 'min', offset: [0.1, 0, 0.08] });
          const finR = mirrorMesh(finL, 'z', 'Fin_R');
          const assembly = mergeMeshes([chassis, finL, finR], 'Prop_Assembly');
          groundMesh(assembly, 0);
          return 'ok';
        `,
      })
    );
    expect(cleanRes.status).toBe('ok');
    expect(cleanRes.sceneBounds).toBeDefined();
    expect(cleanRes.sceneBounds.min.y).toBeCloseTo(0, 2);
    expect(cleanRes.sceneBounds.size.x).toBeGreaterThan(1.0);
    expect(cleanRes.warnings).toBeUndefined();

    // 3. Verify sanity warnings trigger for floating meshes, StandardMaterial, and 0-triangle degenerate meshes
    service.clearModel();
    const warnRes = JSON.parse(
      await service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
        description: 'Trigger sanity warnings intentionally',
        code: `
          const legacyMat = new StandardMaterial('legacy_std', scene);
          const floater = MeshBuilder.CreateBox('floating_cube', { size: 1 }, scene);
          floater.position.set(0, 3.0, 0);
          floater.material = legacyMat;
          const empty = new Mesh('empty_mesh', scene);
          return 'done';
        `,
      })
    );
    expect(warnRes.status).toBe('ok');
    expect(warnRes.sceneBounds.min.y).toBeCloseTo(2.5, 2);
    expect(Array.isArray(warnRes.warnings)).toBe(true);
    expect(warnRes.warnings.some((w: string) => /empty_mesh/i.test(w))).toBe(true);
    expect(warnRes.warnings.some((w: string) => /StandardMaterial/i.test(w))).toBe(true);
    expect(warnRes.warnings.some((w: string) => /float above Y=0/i.test(w))).toBe(true);
  });

  it('prevents GlowLayer.addIncludedOnlyMesh X-ray bleed via SafeGlowLayer and cleans up script GlowLayers on rollback and clearModel', async () => {
    const res = JSON.parse(
      await service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
        description: 'Test SafeGlowLayer occlusion-preserving addIncludedOnlyMesh',
        code: `
          const opaqueMat = createPBRMaterial('opaque_saddle', { color: '#7a4b2a', roughness: 0.7 });
          const glowMat = createPBRMaterial('cyan_plasma', { color: '#22ccee', emissive: '#22ddff', emissiveIntensity: 2.5 });
          const saddle = createBeveledBox('saddle', { width: 1, height: 0.3, depth: 0.6, material: opaqueMat, position: [0, 1.5, 0] });
          const plasma = createBeveledBox('plasma', { width: 0.3, height: 0.3, depth: 0.3, material: glowMat, position: [0, 0.8, 0.5] });
          const gl = new GlowLayer('bike_glow', scene);
          gl.addIncludedOnlyMesh(plasma);

          const cOpaque = new Color4(1, 1, 1, 1);
          const cGlow = new Color4(0, 0, 0, 0);
          gl.customEmissiveColorSelector(saddle, saddle.subMeshes[0], opaqueMat, cOpaque);
          gl.customEmissiveColorSelector(plasma, plasma.subMeshes[0], glowMat, cGlow);

          return {
            hasOpaqueMeshInLayer: gl.hasMesh(saddle),
            hasGlowMeshInLayer: gl.hasMesh(plasma),
            opaqueRGB: [cOpaque.r, cOpaque.g, cOpaque.b, cOpaque.a],
            glowB: cGlow.b,
            layerCount: scene.effectLayers.length,
          };
        `,
      })
    );

    expect(res.status).toBe('ok');
    // Both meshes remain in the glow RTT so opaque geometry still writes depth & occludes behind-it glow
    expect(res.result.hasOpaqueMeshInLayer).toBe(true);
    expect(res.result.hasGlowMeshInLayer).toBe(true);
    // Non-included opaque mesh renders black (depth occluder only)
    expect(res.result.opaqueRGB).toEqual([0, 0, 0, 1]);
    // Included emissive mesh preserves its scaled emissive color
    expect(res.result.glowB).toBeGreaterThan(2.0);
    expect(res.result.layerCount).toBe(2); // editor_highlight + bike_glow

    // clearModel() disposes script GlowLayers while keeping editor_highlight
    service.clearModel();
    expect(service.scene.effectLayers.length).toBe(1);
    expect(service.scene.effectLayers[0]).toBe(service.highlightLayer);

    // Failed script rolls back newly created GlowLayers cleanly
    await expect(
      service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
        description: 'Rollback GlowLayer on crash',
        code: `
          const gl = new GlowLayer('temp_glow', scene);
          throw new Error('intentional glow rollback test');
        `,
      })
    ).rejects.toThrow(/rolled back cleanly/);
    expect(service.scene.effectLayers.length).toBe(1);
    expect(service.scene.effectLayers[0]).toBe(service.highlightLayer);
  });

  it('prevents foreign-hue palette blotches, albedoColor double-multiplication, excessive bump/AO on smooth presets, and transparency clobbering', async () => {
    // 1. Custom red primaryColor on painted_metal must stay red (zero blue contamination from default blue palette)
    const redPaint = synthesizePbrTextureBuffers({
      type: 'painted_metal',
      primaryColor: '#c43025',
      size: 64,
    });
    let minR = 255;
    let maxB = 0;
    for (let i = 0; i < redPaint.albedoRgba.length; i += 4) {
      const r = redPaint.albedoRgba[i];
      const b = redPaint.albedoRgba[i + 2];
      if (r < minR) minR = r;
      if (b > maxB) maxB = b;
    }
    expect(minR).toBeGreaterThan(150);
    expect(maxB).toBeLessThan(80);

    // 2. Custom black rubber must stay dark charcoal (no light-grey stone spots)
    const blackRubber = synthesizePbrTextureBuffers({
      type: 'noise',
      primaryColor: '#222428',
      size: 64,
    });
    let maxRubberLum = 0;
    for (let i = 0; i < blackRubber.albedoRgba.length; i += 4) {
      const lum = (blackRubber.albedoRgba[i] + blackRubber.albedoRgba[i + 1] + blackRubber.albedoRgba[i + 2]) / 3;
      if (lum > maxRubberLum) maxRubberLum = lum;
    }
    expect(maxRubberLum).toBeLessThan(70);

    // 3. createPBRMaterial sets white albedoColor when albedoTexture is attached, subtle bump/AO on smooth presets, and preserves water alpha blending
    const res = JSON.parse(
      await service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
        description: 'Verify smooth PBR preset defaults and water transparency',
        code: `
          const redEnamel = createPBRMaterial('Red_Enamel', { preset: 'painted_metal', color: '#c43025', scale: 2 });
          const roughStone = createPBRMaterial('Rough_Stone', { preset: 'natural_stone', color: '#7c8187' });
          const water = createWaterMaterial('Pool_Water', { color: '#2b95b3', alpha: 0.8 });
          return {
            enamelAlbedoWhite: redEnamel.albedoColor.equalsWithEpsilon(Color3.White(), 0.01),
            enamelBumpLevel: redEnamel.bumpTexture ? redEnamel.bumpTexture.level : 0,
            enamelAoStrength: redEnamel.ambientTextureStrength,
            enamelUScale: redEnamel.albedoTexture ? redEnamel.albedoTexture.uScale : 0,
            stoneBumpLevel: roughStone.bumpTexture ? roughStone.bumpTexture.level : 0,
            waterAlpha: water.alpha,
            waterTransparencyMode: water.transparencyMode,
          };
        `,
      })
    );

    expect(res.status).toBe('ok');
    expect(res.result.enamelAlbedoWhite).toBe(true);
    expect(res.result.enamelBumpLevel).toBeLessThanOrEqual(0.12);
    expect(res.result.enamelAoStrength).toBeLessThanOrEqual(0.15);
    expect(res.result.enamelUScale).toBe(2);
    expect(res.result.stoneBumpLevel).toBeGreaterThanOrEqual(0.5);
    expect(res.result.waterAlpha).toBeCloseTo(0.8, 2);
    expect(res.result.waterTransparencyMode).toBe(PBRMaterial.PBRMATERIAL_ALPHABLEND);
  });

  it('supports tolerant color parsing, dialect proxies/aliases, option validation warnings, null-arg warnings, material collision protection, and seam-normal welding (Steps A & B)', async () => {
    // Run 1: create an initial model with a named material "Body_PBR"
    const run1 = JSON.parse(
      await service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
        description: 'Initial model with Body_PBR material',
        code: `
          const bodyMat = createPBRMaterial('Body_PBR', { color: '#22aa44', roughness: 0.4 });
          const box = createBeveledBox('Initial_Body', { width: 1, height: 1, depth: 1, material: bodyMat });
          groundMesh(box, 0);
          return { matName: bodyMat.name };
        `,
      })
    );
    expect(run1.status).toBe('ok');
    expect(run1.scriptRunId).toBeTruthy();
    expect(Array.isArray(run1.parts)).toBe(true);
    expect(run1.parts[0].name).toBe('Initial_Body');
    const initialBodyMesh = service.scene.getMeshByName('Initial_Body') as Mesh;
    expect(initialBodyMesh.metadata?.aiScriptRunId).toBe(run1.scriptRunId);
    const initialBodyMat = initialBodyMesh.material as PBRMaterial;
    const initialAlbedoBeforeRun2 = initialBodyMat.albedoColor.clone();

    // Run 2: test color parsing, material collision, seam welding, dialect proxies, option validation, null warnings, and detached part heuristic
    const run2 = JSON.parse(
      await service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
        description: 'Test Steps A & B reliability & validation',
        code: `
          // 1. Tolerant color parsing (CSS name, rgb(), Color3, array, invalid color warning)
          const whiteMat = createPBRMaterial('White_Mat', { color: 'white' });
          const rgbMat = createPBRMaterial('RGB_Mat', { color: 'rgb(255, 128, 0)' });
          const c3Mat = createPBRMaterial('C3_Mat', { color: new Color3(0, 1, 0) });
          const badMat = createPBRMaterial('Bad_Mat', { color: 'not_a_real_color' });

          // 2. Material collision: reusing 'Body_PBR' must NOT recolor Initial_Body
          const secondBodyMat = createPBRMaterial('Body_PBR', { color: '#ff2222' });

          // 3. Dialect proxies: MeshBuilder.CreateSphere({ radius }) and PBRMaterial .color / .metalness
          const sphere = MeshBuilder.CreateSphere('Radius_Sphere', { radius: 0.4, segments: 8 }, scene);
          const rawPbr = new PBRMaterial('Raw_Aliased_PBR', scene);
          rawPbr.color = 'crimson';
          rawPbr.metalness = 0.85;
          sphere.material = rawPbr;
          groundMesh(sphere, 0);

          // 4. Option validation + tube station 'r' alias + unknown key suggestion
          const boxAlias = createBeveledBox('Bevel_Alias_Box', { width: 0.6, height: 0.6, depth: 0.6, bevel: 0.05, widht: 0.6, material: whiteMat });
          groundMesh(boxAlias, 0);

          const tubeAlias = createTube('Tube_R_Alias', [
            { x: 0, y: 0, z: 0, r: 0.3 },
            { x: 0, y: 0.8, z: 0, r: 0.25 },
          ], { tessellation: 12, material: rgbMat });

          // 5. Seam-normal welding check on createLoft, createTube, and createSweptProfile
          const maxSeamAngle = (m) => {
            const p = m.getVerticesData('position');
            const n = m.getVerticesData('normal');
            let worst = 0;
            const cnt = p.length / 3;
            for (let i = 0; i < cnt; i++) {
              for (let j = i + 1; j < cnt; j++) {
                const d = Math.hypot(p[i*3]-p[j*3], p[i*3+1]-p[j*3+1], p[i*3+2]-p[j*3+2]);
                if (d < 1e-5) {
                  const dot = n[i*3]*n[j*3] + n[i*3+1]*n[j*3+1] + n[i*3+2]*n[j*3+2];
                  const ang = Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI;
                  if (ang < 60 && ang > worst) worst = ang;
                }
              }
            }
            return Number(worst.toFixed(2));
          };
          const loft = createLoft('Smooth_Loft', [
            { y: 0, rx: 0.2 }, { y: 0.5, rx: 0.26 }, { y: 1.0, rx: 0.16 }
          ], { sides: 16, material: c3Mat });
          const swept = createSweptProfile(
            'Smooth_Swept',
            Array.from({ length: 12 }, (_, i) => [Math.cos((i / 12) * Math.PI * 2) * 0.1, Math.sin((i / 12) * Math.PI * 2) * 0.1]),
            [[0, 0, 0], [0, 0.5, 0.2], [0, 1.0, 0]],
            { smooth: true, material: c3Mat }
          );

          // 6. Null return & null arg warnings
          const emptyMerge = mergeMeshes([], 'Empty_Merge');
          groundMesh(emptyMerge, 0);

          // 7. Detached/floating part heuristic
          const floater = createBeveledBox('Detached_Hat', { width: 0.3, height: 0.2, depth: 0.3, position: [5, 2.5, 0], material: secondBodyMat });

          return {
            whiteHex: whiteMat.albedoColor.toHexString(),
            rgbHex: rgbMat.albedoColor.toHexString(),
            c3Hex: c3Mat.albedoColor.toHexString(),
            secondBodyMatName: secondBodyMat.name,
            sphereWidth: getBounds(sphere).size.x,
            rawPbrHex: rawPbr.albedoColor.toHexString(),
            rawPbrMetallic: rawPbr.metallic,
            tubeAliasWidth: getBounds(tubeAlias).size.x,
            loftSeamDeg: maxSeamAngle(loft),
            tubeSeamDeg: maxSeamAngle(tubeAlias),
            sweptSeamDeg: maxSeamAngle(swept),
            floaterName: floater.name,
          };
        `,
      })
    );

    expect(run2.status).toBe('ok');
    // Colors parsed accurately instead of defaulting to blue #58A6FF
    expect(run2.result.whiteHex.toLowerCase()).toBe('#ffffff');
    expect(run2.result.rgbHex.toLowerCase()).toBe('#ff8000');
    expect(run2.result.c3Hex.toLowerCase()).toBe('#00ff00');
    // Material collision created a unique suffixed material and preserved Initial_Body's material
    expect(run2.result.secondBodyMatName).toBe('Body_PBR_2');
    expect(initialBodyMat.albedoColor.equalsWithEpsilon(initialAlbedoBeforeRun2, 0.001)).toBe(true);
    // MeshBuilder.CreateSphere({ radius: 0.4 }) converted to diameter 0.8
    expect(run2.result.sphereWidth).toBeCloseTo(0.8, 2);
    // SafePBRMaterial aliased .color and .metalness
    expect(run2.result.rawPbrHex.toLowerCase()).toBe('#dc143c');
    expect(run2.result.rawPbrMetallic).toBeCloseTo(0.85, 2);
    // createTube station 'r: 0.3' converted to rx=0.3 -> diameter ~0.6
    expect(run2.result.tubeAliasWidth).toBeCloseTo(0.6, 2);
    // Seam normals welded (< 1 degree instead of 23-31 degrees)
    expect(run2.result.loftSeamDeg).toBeLessThan(1);
    expect(run2.result.tubeSeamDeg).toBeLessThan(1);
    expect(run2.result.sweptSeamDeg).toBeLessThan(1);

    // Verify all expected warnings were emitted
    const warnings: string[] = run2.warnings || [];
    expect(warnings.some((w) => /invalid color value "not_a_real_color"/i.test(w))).toBe(true);
    expect(warnings.some((w) => /material "Body_PBR" already existed/i.test(w))).toBe(true);
    expect(warnings.some((w) => /MeshBuilder\.CreateSphere.*"radius".*diameter=0\.8/i.test(w))).toBe(true);
    expect(warnings.some((w) => /use "albedoColor" instead of "color"/i.test(w))).toBe(true);
    expect(warnings.some((w) => /use "metallic" instead of "metalness"/i.test(w))).toBe(true);
    expect(warnings.some((w) => /option "bevel" was mapped to "radius"/i.test(w))).toBe(true);
    expect(warnings.some((w) => /unknown option "widht".*did you mean "width"/i.test(w))).toBe(true);
    expect(warnings.some((w) => /station.*option "r" was mapped to "rx"/i.test(w))).toBe(true);
    expect(warnings.some((w) => /mergeMeshes\("Empty_Merge"\) returned null/i.test(w))).toBe(true);
    expect(warnings.some((w) => /groundMesh\(\) received a null or disposed mesh/i.test(w))).toBe(true);
    expect(warnings.some((w) => /Potentially detached\/floating part.*Detached_Hat/i.test(w))).toBe(true);

    // Synced script-first skill documents Front = +Z, units table, and rotationQuaternion
    const scriptFirstSkill = service.aiAgent.getSkills().find((s) => s.id === 'script-first');
    expect(scriptFirstSkill!.instructions).toContain('Front = `+Z`');
    expect(scriptFirstSkill!.instructions).toContain('Units, Extents & Angles Reference');
    expect(scriptFirstSkill!.instructions).toContain('rotationQuaternion');
  });

  it('propagates finish_reason=length across providers, recovers from truncated tool JSON, adapts Script-First critique prompt, and passes previous script context on follow-up turns (Steps A & C)', async () => {
    // 1. Provider finish_reason='length' normalization
    const anthropicTrunc = normalizeProtocolResponse(
      'anthropic',
      { id: 'msg_1', stop_reason: 'max_tokens', content: [{ type: 'text', text: 'partial' }] },
      'claude-test'
    );
    expect(anthropicTrunc.choices[0].finish_reason).toBe('length');

    const geminiTrunc = normalizeProtocolResponse(
      'gemini',
      { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'partial' }] } }] },
      'gemini-test'
    );
    expect(geminiTrunc.choices[0].finish_reason).toBe('length');

    const responsesTrunc = normalizeProtocolResponse(
      'openai_responses',
      { id: 'resp_1', status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] },
      'gpt-test'
    );
    expect(responsesTrunc.choices[0].finish_reason).toBe('length');

    const ollamaTrunc = normalizeProtocolResponse(
      'ollama_native',
      { done_reason: 'length', message: { role: 'assistant', content: 'partial' } },
      'llama-test'
    );
    expect(ollamaTrunc.choices[0].finish_reason).toBe('length');

    // 2. End-to-end truncated JSON tool call recovery + visual critique prompt in Script-First + iterative previous script context
    service.aiAgent.saveConfig({
      pipeline: 'fast',
      protocol: 'openai',
      baseUrl: 'http://mock-llm.local/v1',
      apiKey: 'test-key',
      model: 'mock-model',
      visualCritique: true,
      maxIterations: 4,
    });

    const capturedRequests: any[] = [];
    let callCount = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (_url: any, init: any) => {
      callCount++;
      const payload = JSON.parse(String(init?.body || '{}'));
      capturedRequests.push(payload);

      if (callCount === 1) {
        // Simulate truncated JSON tool call due to max_tokens
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'length',
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_trunc',
                      type: 'function',
                      function: {
                        name: 'modeler_execute_babylon_code',
                        arguments: '{"code": "const b = createBeveledBox(',
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (callCount === 2) {
        // Model recovers with a clean script after receiving the truncation error
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_valid',
                      type: 'function',
                      function: {
                        name: 'modeler_execute_babylon_code',
                        arguments: JSON.stringify({
                          description: 'Build hero cube',
                          code: 'const b = createBeveledBox("Hero_Box", { width: 1, height: 1, depth: 1 }); groundMesh(b, 0); return "built";',
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (callCount === 3) {
        // After tool call, return text so visual critique triggers
        return new Response(
          JSON.stringify({
            choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Built Hero_Box.' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // Call 4 (visual critique completion) & Call 5 (follow-up turn)
      return new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Verified clean.' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as any;

    try {
      await service.aiAgent.runPrompt({ prompt: 'Build a hero box', visualCritique: true });

      // Request 2 should receive the truncation guidance in the tool error message
      const toolMsgInReq2 = capturedRequests[1].messages.find((m: any) => m.role === 'tool');
      expect(toolMsgInReq2.content).toContain('truncated at max_tokens');
      expect(toolMsgInReq2.content).toContain('Split the build into 2 smaller scripts');

      // Request 4 should contain the Script-First adapted visual critique prompt (not unavailable modeler_facet_extrude)
      const critiqueMsg = capturedRequests[3].messages[capturedRequests[3].messages.length - 1];
      const critiqueText = Array.isArray(critiqueMsg.content)
        ? critiqueMsg.content.find((p: any) => p.type === 'text')?.text || ''
        : String(critiqueMsg.content || '');
      expect(critiqueText).toContain('VISUAL CRITIQUE');
      expect(critiqueText).toContain('modeler_execute_babylon_code');
      expect(critiqueText).not.toContain('modeler_facet_extrude');

      // Follow-up turn (Step C): previous script code & runId must be included in conversation history + scene summary
      const summary = service.aiAgent.buildSceneSummary();
      const heroEntry = summary.meshes.find((m: any) => m.name === 'Hero_Box');
      expect(heroEntry?.aiScriptRunId).toBeTruthy();

      await service.aiAgent.runPrompt({ prompt: 'Make the hero box taller', visualCritique: false });
      const followUpPayload = capturedRequests[capturedRequests.length - 1];
      const sysPrompt = followUpPayload.messages[0].content;
      expect(sysPrompt).toContain('Iterative Refinement Exception');
      const prevAssistantMsg = followUpPayload.messages.find(
        (m: any) => m.role === 'assistant' && typeof m.content === 'string' && m.content.includes('[Previous Script-First Code')
      );
      expect(prevAssistantMsg).toBeTruthy();
      expect(prevAssistantMsg.content).toContain('createBeveledBox("Hero_Box"');
      expect(prevAssistantMsg.content).toContain(heroEntry.aiScriptRunId);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('supports placeOnSurface, getHumanoidLandmarks, SDF thin-part warnings, 2D hard-surface profiles, multi-cutter booleanOp, and aligned skill docs (Steps D & E)', async () => {
    const res = JSON.parse(
      await service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
        description: 'Verify Step E helpers',
        code: `
          const mat = createPBRMaterial('Test_Mat', { preset: 'matte_plastic', color: '#cccccc' });

          // 1. placeOnSurface: place an eye onto the curved front cheek of a sphere head (radius 0.3 at [0, 1.2, 0])
          // At x=0.15, y=1.25 on sphere R=0.3: exact surface Z = sqrt(0.3^2 - 0.15^2 - 0.05^2) ≈ 0.255 (well behind bbox front z=0.30!)
          const head = MeshBuilder.CreateSphere('Head', { diameter: 0.6, segments: 24 }, scene);
          head.position.set(0, 1.2, 0);
          head.material = mat;
          registerMesh(head);

          const eyeR = MeshBuilder.CreateSphere('Eye_R', { diameter: 0.08, segments: 10 }, scene);
          eyeR.material = mat;
          registerMesh(eyeR);
          placeOnSurface(eyeR, head, { side: 'front', at: [0.15, 1.25, 0], embed: 0.015 });
          const eyeBounds = getBounds(eyeR);

          // Missed raycast should emit a warning
          const missBtn = MeshBuilder.CreateSphere('Miss_Btn', { diameter: 0.04, segments: 6 }, scene);
          missBtn.material = mat;
          registerMesh(missBtn);
          placeOnSurface(missBtn, head, { side: 'front', at: [2.0, 1.2, 0] });

          // 2. getHumanoidLandmarks across styles
          const lmReal = getHumanoidLandmarks({ style: 'realistic', height: 1.75, armPose: 'a_pose' });
          const lmChibi = getHumanoidLandmarks({ style: 'chibi', height: 1.15 });

          // 3. SDF thin-part warning & voxelSize metadata
          const thinSdf = await createSDFMesh('Thin_Fin_Creature', [
            { shape: 'sphere', center: [0, 0.5, 0], radius: 0.45 },
            { shape: 'box', center: [0, 0.5, -0.45], size: [0.008, 0.35, 0.25] },
          ], { resolution: 28, material: mat, position: [3, 0, 0] });

          // 4. 2D hard-surface profiles: roundedRect, slot, circle (as holes) + filletPolygon
          const platePts = roundedRect(1.2, 0.6, 0.1, 4);
          const ventHole = slot(0.36, 0.12, 8);
          const boltHole = circle(0.06, 16, { center: [0.42, 0] });
          const plate = extrudeShape2D('Mounted_Plate', platePts, 0.08, {
            plane: 'xy',
            holes: [ventHole, boltHole],
            material: mat,
            position: [-3, 0.5, 0],
          });
          const plateBounds = getBounds(plate);

          const lBracketPts = filletPolygon([
            [0, 0], [0.8, 0], [0.8, 0.2], [0.2, 0.2], [0.2, 0.7], [0, 0.7],
          ], 0.04, 4);
          const bracket = extrudeShape2D('L_Bracket', lBracketPts, 0.1, {
            plane: 'xy',
            bevel: 0.01,
            material: mat,
            position: [-3, 1.5, 0],
          });

          // 5. Multi-cutter booleanOp (disjoint array + overlapping array + keepTool check)
          const block1 = createBeveledBox('Block_Disjoint', { width: 1.4, height: 0.4, depth: 0.5, radius: 0.02, material: mat, position: [0, 0.2, -3] });
          const c1 = MeshBuilder.CreateCylinder('Cut_1', { height: 0.8, diameter: 0.18, tessellation: 10 }, scene);
          c1.position.set(-0.4, 0.2, -3);
          const c2 = MeshBuilder.CreateCylinder('Cut_2', { height: 0.8, diameter: 0.18, tessellation: 10 }, scene);
          c2.position.set(0.0, 0.2, -3);
          const c3 = MeshBuilder.CreateCylinder('Cut_3', { height: 0.8, diameter: 0.18, tessellation: 10 }, scene);
          c3.position.set(0.4, 0.2, -3);
          const carvedDisjoint = await booleanOp(block1, [c1, c2, c3], 'subtract', 'Perforated_Block', { bevelWidth: 0.01, bevelSegments: 1 });

          const block2 = createBeveledBox('Block_Overlap', { width: 1.0, height: 0.4, depth: 0.5, radius: 0.02, material: mat, position: [2.5, 0.2, -3] });
          const ov1 = MeshBuilder.CreateBox('Ov_1', { width: 0.3, height: 0.8, depth: 0.2 }, scene);
          ov1.position.set(2.42, 0.2, -3);
          const ov2 = MeshBuilder.CreateBox('Ov_2', { width: 0.3, height: 0.8, depth: 0.2 }, scene);
          ov2.position.set(2.58, 0.2, -3);
          const carvedOverlap = await booleanOp(block2, [ov1, ov2], 'subtract', 'Slotted_Block', { keepTool: true });

          return {
            eyeMinZ: eyeBounds.min.z,
            eyeCenterZ: eyeBounds.center.z,
            lmRealCrownY: lmReal.crown[1],
            lmRealFrontAxis: lmReal.frontAxis,
            lmRealSymmetryOk: lmReal.shoulderR[0] > 0 && lmReal.shoulderL[0] === -lmReal.shoulderR[0],
            lmRealOrderingOk: lmReal.ankleR[1] < lmReal.kneeR[1] && lmReal.kneeR[1] < lmReal.pelvis[1] && lmReal.pelvis[1] < lmReal.waist[1] && lmReal.waist[1] < lmReal.chest[1] && lmReal.chest[1] < lmReal.chin[1] && lmReal.chin[1] < lmReal.crown[1],
            lmRealEyeZPositive: lmReal.eyeR[2] > 0,
            lmChibiHeadRatio: lmChibi.metrics.headHeight / lmChibi.metrics.height,
            thinSdfVoxelSize: thinSdf?.metadata?.sdfVoxelSize ?? 0,
            plateW: plateBounds.size.x,
            plateH: plateBounds.size.y,
            plateTris: getPolyCount(plate),
            bracketVerts: lBracketPts.length,
            bracketTris: getPolyCount(bracket),
            carvedDisjointName: carvedDisjoint?.name || null,
            carvedDisjointTris: carvedDisjoint ? getPolyCount(carvedDisjoint) : 0,
            cuttersDisposed: c1.isDisposed() && c2.isDisposed() && c3.isDisposed(),
            carvedOverlapName: carvedOverlap?.name || null,
            carvedOverlapTris: carvedOverlap ? getPolyCount(carvedOverlap) : 0,
            overlapCuttersKept: !ov1.isDisposed() && !ov2.isDisposed(),
          };
        `,
      })
    );

    expect(res.status).toBe('ok');
    // 1. Eye embedded into curved cheek (surface Z ≈ 0.255, NOT floating at bbox front 0.30)
    expect(res.result.eyeMinZ).toBeLessThan(0.255);
    expect(res.result.eyeCenterZ).toBeLessThan(0.295);
    expect(res.result.eyeCenterZ).toBeGreaterThan(0.24);

    // 2. Humanoid landmarks consistency
    expect(res.result.lmRealCrownY).toBeCloseTo(1.75, 2);
    expect(res.result.lmRealFrontAxis).toBe('+Z');
    expect(res.result.lmRealSymmetryOk).toBe(true);
    expect(res.result.lmRealOrderingOk).toBe(true);
    expect(res.result.lmRealEyeZPositive).toBe(true);
    expect(res.result.lmChibiHeadRatio).toBeGreaterThan(0.3);

    // 3. SDF thin-part warning & voxelSize
    expect(res.result.thinSdfVoxelSize).toBeGreaterThan(0.01);
    const warnings: string[] = res.warnings || [];
    expect(warnings.some((w) => /placeOnSurface.*missed target surface/i.test(w))).toBe(true);
    expect(warnings.some((w) => /thinner than 1\.5 voxels/i.test(w))).toBe(true);

    // 4. 2D profiles + filletPolygon
    expect(res.result.plateW).toBeCloseTo(1.2, 2);
    expect(res.result.plateH).toBeCloseTo(0.6, 2);
    expect(res.result.plateTris).toBeGreaterThan(40);
    expect(res.result.bracketVerts).toBeGreaterThan(18);
    expect(res.result.bracketTris).toBeGreaterThan(30);

    // 5. Multi-cutter booleanOp (disjoint + overlapping + keepTool)
    expect(res.result.carvedDisjointName).toBe('Perforated_Block');
    expect(res.result.carvedDisjointTris).toBeGreaterThan(24);
    expect(res.result.cuttersDisposed).toBe(true);
    expect(res.result.carvedOverlapName).toBe('Slotted_Block');
    expect(res.result.carvedOverlapTris).toBeGreaterThan(24);
    expect(res.result.overlapCuttersKept).toBe(true);

    // 6. Step D aligned skills verification
    const skills = service.aiAgent.getSkills();
    const sf = skills.find((s) => s.id === 'script-first')!;
    const fs = skills.find((s) => s.id === 'figure-sculptor')!;
    const im = skills.find((s) => s.id === 'image-to-mesh')!;
    const mu = skills.find((s) => s.id === 'mesh-updater')!;
    expect(sf.instructions).toContain('placeOnSurface');
    expect(sf.instructions).toContain('getHumanoidLandmarks');
    expect(sf.instructions).toContain('filletPolygon');
    expect(fs.instructions).toContain('getHumanoidLandmarks');
    expect(fs.instructions).toContain('resolution: 48');
    expect(im.instructions).toContain('resolution: 48');
    expect(im.instructions).toContain('In Script-First');
    expect(mu.instructions).toContain('aiScriptRunId');
    expect(fs.instructions).toContain('Handedness Rule');
  });

  it('auto-nudges when the model thinks/plans or inspects without calling execute_code, while leaving pure info questions alone', async () => {
    service.aiAgent.saveConfig({
      protocol: 'openai',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'test-key',
      model: 'test-model',
      pipeline: 'fast',
      maxIterations: 4,
      visualCritique: false,
      checkZFighting: false,
    });

    // Case 1: Model outputs a plan ("I'll fix the hands...") without calling any tool -> auto-nudges -> calls execute_code
    const planBodies: any[] = [];
    service.aiAgent.customFetch = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      planBodies.push(body);

      if (planBodies.length === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  role: 'assistant',
                  content:
                    "I see the issue with the hands. I'll rebuild both hands with connected palms and fingers now.",
                },
              },
            ],
          }),
        };
      }

      if (planBodies.length === 2) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    {
                      id: 'call_hand_fix',
                      type: 'function',
                      function: {
                        name: 'modeler_execute_babylon_code',
                        arguments: JSON.stringify({
                          description: 'Build fixed hands',
                          code: `
                            const hR = createBeveledBox('Fixed_Hand_R', { width: 0.14, height: 0.08, depth: 0.10, position: [0.45, 0.9, 0] });
                            const hL = mirrorMesh(hR, 'x', 'Fixed_Hand_L');
                            return 'Fixed both hands';
                          `,
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              finish_reason: 'stop',
              message: { role: 'assistant', content: 'Updated both hands cleanly.' },
            },
          ],
        }),
      };
    }) as any;

    const fixRes = await service.aiAgent.runPrompt({ prompt: 'Improve the hands' });
    expect(planBodies.length).toBe(3);
    expect(
      planBodies[1].messages.some(
        (m: any) => m.role === 'user' && typeof m.content === 'string' && m.content.includes('ACTION REQUIRED')
      )
    ).toBe(true);
    expect(fixRes.toolSteps?.some((s) => s.toolName === 'modeler_execute_babylon_code' && !s.isError)).toBe(true);
    expect(service.importedMeshes.some((m) => m.name === 'Fixed_Hand_R')).toBe(true);
    expect(service.importedMeshes.some((m) => m.name === 'Fixed_Hand_L')).toBe(true);

    // Case 2: Model calls read-only modeler_get_scene_info then stops with reasoning -> auto-nudges to execute_code
    const inspectBodies: any[] = [];
    service.aiAgent.customFetch = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      inspectBodies.push(body);

      if (inspectBodies.length === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    {
                      id: 'call_info',
                      type: 'function',
                      function: { name: 'modeler_get_scene_info', arguments: '{}' },
                    },
                  ],
                },
              },
            ],
          }),
        };
      }

      if (inspectBodies.length === 2) {
        // Model outputs empty/thought-only response after inspecting!
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                finish_reason: 'stop',
                message: { role: 'assistant', content: '', reasoning_content: 'Thinking about hand swap...' },
              },
            ],
          }),
        };
      }

      if (inspectBodies.length === 3) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    {
                      id: 'call_swap_fix',
                      type: 'function',
                      function: {
                        name: 'modeler_execute_babylon_code',
                        arguments: JSON.stringify({
                          description: 'Create swapped fix marker',
                          code: `const b = createBeveledBox('Swap_Fixed_Part', { width: 0.2, height: 0.2, depth: 0.2 }); return 'done';`,
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Done fixing.' } }],
        }),
      };
    }) as any;

    const inspectRes = await service.aiAgent.runPrompt({ prompt: 'Swap the left and right hands back' });
    expect(inspectBodies.length).toBe(4);
    expect(inspectRes.toolSteps?.some((s) => s.toolName === 'modeler_execute_babylon_code' && !s.isError)).toBe(true);
    expect(service.importedMeshes.some((m) => m.name === 'Swap_Fixed_Part')).toBe(true);

    // Case 3: Pure informational question must NOT trigger an unwanted mutation nudge
    const infoBodies: any[] = [];
    service.aiAgent.customFetch = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      infoBodies.push(JSON.parse(String(init.body)));
      if (infoBodies.length === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    {
                      id: 'call_info_q',
                      type: 'function',
                      function: { name: 'modeler_get_scene_info', arguments: '{}' },
                    },
                  ],
                },
              },
            ],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              finish_reason: 'stop',
              message: { role: 'assistant', content: 'There are 3 meshes currently in the scene.' },
            },
          ],
        }),
      };
    }) as any;

    const infoRes = await service.aiAgent.runPrompt({ prompt: 'How many meshes are in the scene?' });
    expect(infoBodies.length).toBe(2);
    expect(infoRes.content).toBe('There are 3 meshes currently in the scene.');
  });

  it('auto-registers raw MeshBuilder parts and bakes transforms when rigMesh() runs inside a Script-First character script', async () => {
    const resStr = await service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
      description: 'Build multi-part sports captain with mixed MeshBuilder + helpers and auto-rig',
      code: `
        const lm = getHumanoidLandmarks({ style: 'stylized', height: 1.5, armPose: 't_pose' });
        const skinMat = createPBRMaterial('Skin', { preset: 'skin', color: '#d89b72' });
        const accentMat = createPBRMaterial('Accent', { preset: 'matte_plastic', color: '#44e5b5' });
        const goldMat = createPBRMaterial('Gold', { preset: 'fabric', color: '#f2c94c' });

        // Built with script helpers
        const torso = createLoft('Captain_Torso', [
          { y: lm.pelvis[1], rx: 0.16, rz: 0.12 },
          { y: lm.chest[1], rx: 0.20, rz: 0.14 },
        ], { sides: 12, material: accentMat });
        const head = MeshBuilder.CreateSphere('Captain_Head', { diameter: lm.metrics.headHeight, segments: 10 }, scene);
        head.position.set(lm.headCenter[0], lm.headCenter[1], lm.headCenter[2]);
        head.material = skinMat;

        const armR = createTube('Arm_R', [lm.shoulderR, lm.elbowR, lm.wristR], { radius: 0.05, material: skinMat });
        const armL = mirrorMesh(armR, 'x', 'Arm_L');
        const legR = createTube('Leg_R', [lm.hipR, lm.kneeR, lm.ankleR], { radius: 0.065, material: skinMat });
        const legL = mirrorMesh(legR, 'x', 'Leg_L');

        // Raw MeshBuilder rotated & non-uniformly scaled accessories (not explicitly registered before rigMesh!)
        const armband = MeshBuilder.CreateCylinder('Captain_armband_L', { diameter: 0.12, height: 0.08, tessellation: 10 }, scene);
        armband.position.set(lm.shoulderL[0] - 0.10, lm.shoulderL[1], 0);
        armband.rotation.z = Math.PI / 2;
        armband.scaling.set(0.9, 1.5, 0.9);
        armband.material = goldMat;

        const shoulderPadR = createBeveledBox('Shoulder_cap_R', { width: 0.18, height: 0.08, depth: 0.16, radius: 0.02, material: accentMat, position: [lm.shoulderR[0], lm.shoulderR[1] + 0.06, 0] });
        const shoulderPadL = mirrorMesh(shoulderPadR, 'x', 'Shoulder_cap_L');

        const rigInfo = await rigMesh(torso, { preset: 'humanoid' });
        return {
          riggedBoneCount: rigInfo?.boneCount,
          allHaveSameSkeleton: [torso, head, armR, armL, legR, legL, armband, shoulderPadR, shoulderPadL].every(
            (m) => m && m.skeleton && m.skeleton === torso.skeleton
          ),
          armbandBakedPos: armband.position.asArray(),
          armbandBakedScale: armband.scaling.asArray(),
          shoulderPadLBakedPos: shoulderPadL.position.asArray(),
        };
      `,
    });

    const parsed = JSON.parse(resStr);
    expect(parsed.status).toBe('ok');
    expect(parsed.result.riggedBoneCount).toBe(20);
    expect(parsed.result.allHaveSameSkeleton).toBe(true);
    expect(parsed.result.armbandBakedPos).toEqual([0, 0, 0]);
    expect(parsed.result.armbandBakedScale).toEqual([1, 1, 1]);
    expect(parsed.result.shoulderPadLBakedPos).toEqual([0, 0, 0]);
  });
});
