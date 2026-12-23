import {
  Color3,
  Mesh,
  NullEngine,
  PBRMaterial,
  VertexBuffer,
} from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MeshEditorService } from '../../src/MeshEditorService';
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
});
