import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Mesh, MeshBuilder, NullEngine, Scene, Vector3, VertexBuffer } from '@babylonjs/core';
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
  const legL = MeshBuilder.CreateCylinder('Leg_L_Mesh', { diameter: 0.22, height: 0.72, tessellation: 12, subdivisions: 6 }, scene);
  legL.position.set(0.22, 0.36, 0);

  const legR = MeshBuilder.CreateCylinder('Leg_R_Mesh', { diameter: 0.22, height: 0.72, tessellation: 12, subdivisions: 6 }, scene);
  legR.position.set(-0.22, 0.36, 0);

  const torso = MeshBuilder.CreateCylinder('Torso_Mesh', { diameter: 0.54, height: 0.62, tessellation: 16, subdivisions: 6 }, scene);
  torso.position.set(0, 1.03, 0);

  const armL = MeshBuilder.CreateBox('Arm_L_Mesh', { width: 0.68, height: 0.16, depth: 0.16 }, scene);
  armL.position.set(0.62, 1.24, 0);

  const armR = MeshBuilder.CreateBox('Arm_R_Mesh', { width: 0.68, height: 0.16, depth: 0.16 }, scene);
  armR.position.set(-0.62, 1.24, 0);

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
});
