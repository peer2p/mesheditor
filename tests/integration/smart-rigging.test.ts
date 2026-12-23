import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  Matrix,
  Mesh,
  MeshBuilder,
  NullEngine,
  PointerEventTypes,
  PointerInfo,
  Quaternion,
  Scene,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import {
  analyzeMeshContour,
  buildContourFittedBipedSpecs,
  computeGeodesicSkinWeights,
  inferHeuristicPartRule,
} from '../../src/rigging/SmartRigSolver';
import { parseAISmartRigResponse } from '../../src/rigging/AISmartRigService';
import { MeshEditorService } from '../../src/MeshEditorService';

function createSyntheticBipedMeshes(scene: Scene): {
  torso: Mesh;
  legL: Mesh;
  legR: Mesh;
  armL: Mesh;
  armR: Mesh;
  head: Mesh;
  cap: Mesh;
  eyes: Mesh;
  buttons: Mesh;
} {
  // Babylon.js left-handed (+Z facing, eyes at +Z): Left limbs are at -X, Right limbs at +X
  const legL = MeshBuilder.CreateCylinder('Leg_L_Mesh', { diameter: 0.22, height: 0.72, tessellation: 12, subdivisions: 6 }, scene);
  legL.position.set(-0.22, 0.36, 0);

  const legR = MeshBuilder.CreateCylinder('Leg_R_Mesh', { diameter: 0.22, height: 0.72, tessellation: 12, subdivisions: 6 }, scene);
  legR.position.set(0.22, 0.36, 0);

  const torso = MeshBuilder.CreateCylinder('Torso_Mesh', { diameter: 0.54, height: 0.62, tessellation: 16, subdivisions: 6 }, scene);
  torso.position.set(0, 1.03, 0);

  const armL = MeshBuilder.CreateBox('Arm_L_Mesh', { width: 0.68, height: 0.16, depth: 0.16 }, scene);
  armL.position.set(-0.62, 1.24, 0);

  const armR = MeshBuilder.CreateBox('Arm_R_Mesh', { width: 0.68, height: 0.16, depth: 0.16 }, scene);
  armR.position.set(0.62, 1.24, 0);

  const head = MeshBuilder.CreateSphere('Head_Skin', { diameter: 0.42, segments: 10 }, scene);
  head.position.set(0, 1.56, 0);

  const cap = MeshBuilder.CreateSphere('Cap_Red', { diameter: 0.46, segments: 8 }, scene);
  cap.position.set(0, 1.72, 0);

  const eyes = MeshBuilder.CreateBox('Eyes_Cartoon', { width: 0.2, height: 0.08, depth: 0.05 }, scene);
  eyes.position.set(0, 1.58, 0.2);

  const buttons = MeshBuilder.CreateBox('Overalls_Buttons', { width: 0.18, height: 0.06, depth: 0.04 }, scene);
  buttons.position.set(0, 1.05, 0.17);

  return { torso, legL, legR, armL, armR, head, cap, eyes, buttons };
}

describe('Smart Rigging: Contour Fitting, Geodesic Weights & AI Smart Rig', () => {
  let engine: NullEngine;
  let scene: Scene;

  beforeEach(() => {
    engine = new NullEngine();
    scene = new Scene(engine);
  });

  afterEach(() => {
    scene.dispose();
    engine.dispose();
  });

  it('analyzes mesh contour to detect hip split, arm height, and neck narrowing', () => {
    const parts = createSyntheticBipedMeshes(scene);
    const allMeshes = Object.values(parts);
    const contour = analyzeMeshContour(allMeshes);

    // Total height is ~1.95 (0 to 1.95). Legs split up to y=0.72 (~0.37 ratio), arms at y=1.24 (~0.64 ratio)
    expect(contour.hipRatio).toBeGreaterThan(0.28);
    expect(contour.hipRatio).toBeLessThan(0.52);
    expect(contour.shoulderRatio).toBeGreaterThan(contour.hipRatio + 0.14);
    expect(contour.neckRatio).toBeGreaterThan(contour.shoulderRatio);

    const specs = buildContourFittedBipedSpecs(contour);
    expect(specs).toHaveLength(20);
    const headSpec = specs.find((s) => s.name === 'Head');
    const hipsSpec = specs.find((s) => s.name === 'Hips');
    expect(headSpec).toBeDefined();
    expect(hipsSpec).toBeDefined();
    expect(headSpec!.headWorldPos.y).toBeGreaterThan(hipsSpec!.headWorldPos.y);
  });

  it('computes geodesic heat weights with side gating and rigid accessory binding', () => {
    const parts = createSyntheticBipedMeshes(scene);
    const allMeshes = Object.values(parts);
    const contour = analyzeMeshContour(allMeshes);
    const specs = buildContourFittedBipedSpecs(contour);

    // 1. Rigid heuristic detection for Cap_Red, Eyes_Cartoon, Overalls_Buttons
    expect(inferHeuristicPartRule(parts.cap, specs)?.rigid).toBe(true);
    expect(inferHeuristicPartRule(parts.cap, specs)?.bone).toBe('Head');
    expect(inferHeuristicPartRule(parts.eyes, specs)?.bone).toBe('Head');
    expect(inferHeuristicPartRule(parts.buttons, specs)?.bone).toBe('Chest');

    // 2. Cap_Red binds 100% rigidly to Head bone
    const headIdx = specs.findIndex((s) => s.name === 'Head');
    const capSkin = computeGeodesicSkinWeights(parts.cap, specs, { autoRigidParts: true });
    expect(capSkin).not.toBeNull();
    for (let i = 0; i < parts.cap.getTotalVertices(); i++) {
      expect(capSkin!.indices[i * 4]).toBe(headIdx);
      expect(capSkin!.weights[i * 4]).toBeCloseTo(1.0, 5);
    }

    // 3. Left leg vertices do not receive weight from Right leg bones
    const rightLegIndices = new Set(
      specs
        .map((s, idx) => ({ name: s.name, idx }))
        .filter((s) => /_R$/.test(s.name))
        .map((s) => s.idx)
    );
    const legLSkin = computeGeodesicSkinWeights(parts.legL, specs, { smoothingIterations: 8 });
    expect(legLSkin).not.toBeNull();
    let maxRightWeightOnLeftLeg = 0;
    for (let i = 0; i < parts.legL.getTotalVertices(); i++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const bIdx = legLSkin!.indices[i * 4 + k];
        const w = legLSkin!.weights[i * 4 + k];
        sum += w;
        if (rightLegIndices.has(bIdx)) {
          maxRightWeightOnLeftLeg = Math.max(maxRightWeightOnLeftLeg, w);
        }
      }
      expect(sum).toBeCloseTo(1.0, 4);
    }
    expect(maxRightWeightOnLeftLeg).toBeLessThan(0.05);
  });

  it('parses and clamps AI Smart Rig JSON responses cleanly (with or without markdown fences)', () => {
    const raw = `Here is the rig plan:
\`\`\`json
{
  "preset": "chibi",
  "reasoning": "Stylized cartoon character with large head and rigid cap.",
  "landmarks": {
    "hipsY": 0.36,
    "shoulderY": 0.59,
    "neckY": 0.66,
    "headTopY": 1.5,
    "legX": 0.18
  },
  "partRules": [
    { "meshName": "Cap_Red", "bone": "Head", "rigid": true },
    { "meshName": "Hair_Brown", "bone": "Head", "rigid": true }
  ],
  "smoothingIterations": 12
}
\`\`\``;

    const plan = parseAISmartRigResponse(raw, 'humanoid');
    expect(plan.preset).toBe('chibi');
    expect(plan.landmarks?.hipsY).toBeCloseTo(0.36, 4);
    expect(plan.landmarks?.headTopY).toBe(1.0); // clamped from 1.5
    expect(plan.partRules).toHaveLength(2);
    expect(plan.partRules[0]).toMatchObject({ meshName: 'Cap_Red', bone: 'Head', rigid: true });
    expect(plan.smoothingIterations).toBe(12);
  });

  it('gates AI Smart Rig on isAIConfigured() and runs end-to-end with a configured mock LLM', async () => {
    const canvas = document.createElement('canvas');
    const svcEngine = new NullEngine();
    const service = new MeshEditorService(canvas, {}, svcEngine);
    try {
      // Cloud endpoint without API key -> not configured
      service.aiAgent.saveConfig({
        protocol: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o',
        apiKey: '',
      });
      expect(service.aiAgent.isAIConfigured()).toBe(false);

      // Local keyless endpoint -> configured
      service.aiAgent.saveConfig({
        protocol: 'ollama_native',
        baseUrl: 'http://localhost:11434/v1',
        model: 'llava',
        apiKey: '',
      });
      expect(service.aiAgent.isAIConfigured()).toBe(true);

      // Cloud endpoint with API key -> configured
      service.aiAgent.saveConfig({
        protocol: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o',
        apiKey: 'sk-test-key-123',
      });
      expect(service.aiAgent.isAIConfigured()).toBe(true);

      const parts = createSyntheticBipedMeshes(service.scene);
      const all = Object.values(parts);
      service.importedMeshes.push(...all);
      service.selectMesh(parts.torso);

      // Mock fetch to return a valid AI Smart Rig JSON plan
      service.aiAgent.customFetch = async () => {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    preset: 'chibi',
                    reasoning: 'Detected chibi proportions with rigid cap.',
                    landmarks: { hipsY: 0.37, shoulderY: 0.63, neckY: 0.72, legX: 0.19 },
                    partRules: [{ meshName: 'Cap_Red', bone: 'Head', rigid: true }],
                    smoothingIterations: 8,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      const { skeleton, plan } = await service.weightPaintController.createAISmartRig(parts.torso);
      expect(plan.preset).toBe('chibi');
      expect(skeleton.bones).toHaveLength(20);
      expect(parts.torso.skeleton).toBe(skeleton);
      expect(parts.cap.isVerticesDataPresent(VertexBuffer.MatricesWeightsKind)).toBe(true);
    } finally {
      service.dispose();
    }
  });

  it('bakes rotated/scaled multi-part accessories into bind space and prevents limb emblems/caps from pinning to Head/Chest', () => {
    const canvas = document.createElement('canvas');
    const svcEngine = new NullEngine();
    const service = new MeshEditorService(canvas, {}, svcEngine);
    try {
      const parts = createSyntheticBipedMeshes(service.scene);

      // Add stylized sports captain accessories with non-zero position, rotation, and non-uniform scaling
      const armband = MeshBuilder.CreateCylinder('Captain_armband_L', { diameter: 0.18, height: 0.12, tessellation: 12 }, service.scene);
      armband.position.set(-0.48, 1.24, 0);
      armband.rotation.set(0, 0, Math.PI / 2);
      armband.scaling.set(0.95, 1.4, 0.95);

      const captainBadge = MeshBuilder.CreateBox('Captain_badge', { size: 0.06 }, service.scene);
      captainBadge.position.set(-0.48, 1.24, 0.09);

      const wristCuff = MeshBuilder.CreateCylinder('Wrist_cuff_L', { diameter: 0.14, height: 0.10, tessellation: 12 }, service.scene);
      wristCuff.position.set(-0.82, 1.24, 0);
      wristCuff.rotation.set(0, 0, Math.PI / 2);
      wristCuff.scaling.set(0.4, 2.2, 0.4);

      const shoulderCap = MeshBuilder.CreateSphere('Shoulder_cap_L', { diameter: 0.24, segments: 8 }, service.scene);
      shoulderCap.position.set(-0.34, 1.32, 0);
      shoulderCap.scaling.set(1.2, 0.7, 1.1);

      const chestEmblem = MeshBuilder.CreateBox('Chess_rook_emblem', { width: 0.12, height: 0.16, depth: 0.03 }, service.scene);
      chestEmblem.position.set(0, 1.16, 0.26);

      const all = [...Object.values(parts), armband, captainBadge, wristCuff, shoulderCap, chestEmblem];
      service.importedMeshes.push(...all);
      service.selectMesh(parts.torso);

      const origArmbandPos = armband.position.clone();
      const origArmbandRot = armband.rotation.clone();
      const origArmbandScale = armband.scaling.clone();

      const skel = service.weightPaintController.createAutoRig(parts.torso, 'humanoid');
      const specs = service.weightPaintController.getBoneSegments(parts.torso, skel);

      // 1. Heuristic part rules must NOT pin chest emblems, arm badges, or shoulder caps to the wrong bone
      expect(inferHeuristicPartRule(chestEmblem, specs)?.bone).toBe('Chest');
      expect(inferHeuristicPartRule(captainBadge, specs)).toBeNull();
      expect(inferHeuristicPartRule(shoulderCap, specs)).toBeNull();

      // 2. Rotated/scaled accessories must be baked to identity transform in skeleton bind space
      expect(armband.position.equalsWithEpsilon(Vector3.Zero(), 1e-4)).toBe(true);
      expect(armband.rotation.equalsWithEpsilon(Vector3.Zero(), 1e-4)).toBe(true);
      expect(armband.scaling.equalsWithEpsilon(Vector3.One(), 1e-4)).toBe(true);
      expect(wristCuff.position.equalsWithEpsilon(Vector3.Zero(), 1e-4)).toBe(true);
      expect(wristCuff.scaling.equalsWithEpsilon(Vector3.One(), 1e-4)).toBe(true);

      // 3. Rotate the -X upper arm bone (UpperArm_L) by 75 deg around Y and verify wristCuff stays attached to the arm
      //    without flying behind the elbow or shearing!
      const upperArmL = skel.bones.find((b) => b.name === 'UpperArm_L')!;
      const upperArmNode = upperArmL.getTransformNode()!;
      upperArmNode.computeWorldMatrix(true);
      const pivot = upperArmNode.getAbsolutePosition().clone();

      const cuffPos = wristCuff.getVerticesData(VertexBuffer.PositionKind)!;
      const cuffIdx = wristCuff.getVerticesData(VertexBuffer.MatricesIndicesKind)!;
      const cuffWts = wristCuff.getVerticesData(VertexBuffer.MatricesWeightsKind)!;

      // Capture bind-pose bounding diameter of cuff
      let bindMinX = Infinity, bindMaxX = -Infinity, bindMinY = Infinity, bindMaxY = -Infinity, bindMinZ = Infinity, bindMaxZ = -Infinity;
      for (let i = 0; i < cuffPos.length / 3; i++) {
        bindMinX = Math.min(bindMinX, cuffPos[i * 3]);
        bindMaxX = Math.max(bindMaxX, cuffPos[i * 3]);
        bindMinY = Math.min(bindMinY, cuffPos[i * 3 + 1]);
        bindMaxY = Math.max(bindMaxY, cuffPos[i * 3 + 1]);
        bindMinZ = Math.min(bindMinZ, cuffPos[i * 3 + 2]);
        bindMaxZ = Math.max(bindMaxZ, cuffPos[i * 3 + 2]);
      }
      const bindCenter = new Vector3((bindMinX + bindMaxX) * 0.5, (bindMinY + bindMaxY) * 0.5, (bindMinZ + bindMaxZ) * 0.5);
      const bindDiag = Math.hypot(bindMaxX - bindMinX, bindMaxY - bindMinY, bindMaxZ - bindMinZ);

      const angle = (75 * Math.PI) / 180;
      upperArmNode.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), angle);
      service.scene.render();
      skel.prepare(true);

      const mats = skel.getTransformMatrices(wristCuff);
      const wm = wristCuff.getWorldMatrix();
      const tmpM = new Matrix();
      const v = new Vector3();
      const acc = new Vector3();
      const pOut = new Vector3();

      let sMinX = Infinity, sMaxX = -Infinity, sMinY = Infinity, sMaxY = -Infinity, sMinZ = Infinity, sMaxZ = -Infinity;
      for (let i = 0; i < cuffPos.length / 3; i++) {
        v.set(cuffPos[i * 3], cuffPos[i * 3 + 1], cuffPos[i * 3 + 2]);
        acc.set(0, 0, 0);
        for (let k = 0; k < 4; k++) {
          const w = cuffWts[i * 4 + k];
          if (w <= 0) continue;
          Matrix.FromArrayToRef(mats, Math.round(cuffIdx[i * 4 + k]) * 16, tmpM);
          Vector3.TransformCoordinatesToRef(v, tmpM, pOut);
          acc.addInPlace(pOut.scale(w));
        }
        Vector3.TransformCoordinatesToRef(acc, wm, pOut);
        sMinX = Math.min(sMinX, pOut.x);
        sMaxX = Math.max(sMaxX, pOut.x);
        sMinY = Math.min(sMinY, pOut.y);
        sMaxY = Math.max(sMaxY, pOut.y);
        sMinZ = Math.min(sMinZ, pOut.z);
        sMaxZ = Math.max(sMaxZ, pOut.z);
      }

      const skinnedCenter = new Vector3((sMinX + sMaxX) * 0.5, (sMinY + sMaxY) * 0.5, (sMinZ + sMaxZ) * 0.5);
      const skinnedDiag = Math.hypot(sMaxX - sMinX, sMaxY - sMinY, sMaxZ - sMinZ);

      const rotMat = new Matrix();
      Quaternion.RotationAxis(Vector3.Up(), angle).toRotationMatrix(rotMat);
      const expectedCenter = Vector3.TransformCoordinates(bindCenter.subtract(pivot), rotMat).add(pivot);

      expect(Vector3.Distance(skinnedCenter, expectedCenter)).toBeLessThan(0.03);
      expect(Math.abs(skinnedDiag - bindDiag)).toBeLessThan(0.03);

      // 4. Undo must cleanly restore original unbaked transforms
      service.undo();
      expect(armband.skeleton).toBeNull();
      expect(armband.position.equalsWithEpsilon(origArmbandPos, 1e-4)).toBe(true);
      expect(armband.rotation.equalsWithEpsilon(origArmbandRot, 1e-4)).toBe(true);
      expect(armband.scaling.equalsWithEpsilon(origArmbandScale, 1e-4)).toBe(true);
    } finally {
      service.dispose();
    }
  });

  it('displays 3D Weight Paint brush ring, influence sphere, and X-mirror cursor even with skipPointerMovePicking enabled', () => {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 600;
    const svcEngine = new NullEngine();
    const service = new MeshEditorService(canvas, {}, svcEngine);
    try {
      expect(service.scene.skipPointerMovePicking).toBe(true);
      const body = MeshBuilder.CreateSphere('WeightPaintTarget', { diameter: 1.6, segments: 12 }, service.scene);
      body.position.set(0, 0.9, 0);
      service.importedMeshes.push(body);
      service.selectMesh(body);

      const wpc = service.weightPaintController;
      wpc.createAutoRig(body, 'mixamo_65', { weightMethod: 'envelope', useContourFit: false });
      wpc.setActive(true);
      wpc.setRadius(0.45);
      wpc.setBrushMode('subtract');
      wpc.setSymmetryX(true);

      // Simulate POINTERMOVE with empty pickInfo (because skipPointerMovePicking = true),
      // mocking scene.pick to return a hit on the left (-X) side of the mesh
      const hitPos = new Vector3(-0.4, 1.1, 0.45);
      const hitNorm = new Vector3(-0.3, 0.2, 0.9).normalize();
      const origPick = service.scene.pick.bind(service.scene);
      (service.scene as any).pick = () => ({
        hit: true,
        pickedMesh: body,
        pickedPoint: hitPos.clone(),
        getNormal: () => hitNorm.clone(),
      });
      try {
        service.scene.onPointerObservable.notifyObservers(
          new PointerInfo(PointerEventTypes.POINTERMOVE, { button: 0 } as any, null)
        );
      } finally {
        (service.scene as any).pick = origPick;
      }

      const ring = service.scene.getMeshByName('editor_weight_paint_cursor') as Mesh;
      const sphere = service.scene.getMeshByName('editor_weight_paint_sphere') as Mesh;
      const symRing = service.scene.getMeshByName('editor_weight_paint_sym_cursor') as Mesh;
      expect(ring).toBeTruthy();
      expect(sphere).toBeTruthy();
      expect(symRing).toBeTruthy();

      expect(ring.isVisible).toBe(true);
      expect(sphere.isVisible).toBe(true);
      expect(symRing.isVisible).toBe(true);
      expect(ring.scaling.x).toBeCloseTo(0.45 / 0.35, 3);
      expect(sphere.position.x).toBeCloseTo(-0.4, 3);
      expect(symRing.position.x).toBeCloseTo(0.4, 1);

      // Disabling X-Mirror hides the symmetry cursor immediately
      wpc.setSymmetryX(false);
      expect(symRing.isVisible).toBe(false);

      // Deactivating Weight Paint hides all brush cursors
      wpc.setActive(false);
      expect(ring.isVisible).toBe(false);
      expect(sphere.isVisible).toBe(false);
      expect(symRing.isVisible).toBe(false);
    } finally {
      service.dispose();
    }
  });
});
