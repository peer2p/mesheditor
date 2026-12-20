import { Mesh, Vector3 } from '@babylonjs/core';
import type { MeshEditorService } from '../MeshEditorService';
import type { AutoRigPreset } from './WeightPaintController';
import {
  AISmartRigLandmarks,
  analyzeMeshContour,
  SemanticPartRule,
} from './SmartRigSolver';

export interface AISmartRigPlan {
  preset: AutoRigPreset;
  reasoning: string;
  landmarks?: AISmartRigLandmarks;
  partRules: SemanticPartRule[];
  smoothingIterations: number;
}

const AI_SMART_RIG_SYSTEM_PROMPT = `You are a 3D Character Technical Director specializing in skeletal rigging and skin weight assignment.
You receive front and side orthographic-style viewport images of a 3D model along with its geometric contour measurements and list of mesh parts.

Your task is to return ONLY a valid JSON object (no markdown fences, no extra prose) describing:
1. "preset": one of "humanoid", "chibi", "quadruped", or "spine_chain".
2. "landmarks": normalized anatomical joint coordinates in [0.01, 0.99] relative to the character's bounding box:
   - Y coordinates: 0.0 = bottom of feet/base, 1.0 = top of head/model.
   - X coordinates: 0.0 = center spine axis, 1.0 = outermost tip of extended arm/hand.
   Fields (for bipeds "humanoid" or "chibi"):
   - "hipsY", "spineY", "chestY", "neckY", "headTopY"
   - "shoulderY", "elbowY", "wristY"
   - "shoulderX", "elbowX", "wristX"
   - "kneeY", "ankleY", "legX"
3. "partRules": array of semantic skinning rules for individual mesh parts when the model has multiple parts:
   Each item: { "meshName": "<exact mesh name>", "bone": "<bone name e.g. Head, Chest, Foot_L, Hand_L>", "rigid": true|false, "falloff": 3.5..7.0 }
   Mark rigid accessories/details (hats, caps, eyes, hair, mustache, emblems, glasses, buttons, helmets, rigid armor) with "rigid": true and their parent bone so they do not stretch unnaturally.
4. "smoothingIterations": integer from 4 to 18 controlling geodesic weight smoothness across joints (default 10; higher for smooth organic characters, lower for blocky/stylized characters).
5. "reasoning": one concise English sentence summarizing your rig plan.`;

function clampNum(v: unknown, min: number, max: number): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
  return Math.max(min, Math.min(max, v));
}

export function parseAISmartRigResponse(rawText: string, fallbackPreset: AutoRigPreset = 'humanoid'): AISmartRigPlan {
  const trimmed = (rawText || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  const jsonStr =
    firstBrace !== -1 && lastBrace > firstBrace
      ? candidate.slice(firstBrace, lastBrace + 1)
      : candidate;

  let parsed: any;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (err) {
    throw new Error(`AI returned invalid JSON for Smart Rig plan: ${(err as Error).message}`);
  }

  const validPresets: AutoRigPreset[] = ['humanoid', 'chibi', 'mixamo_65', 'quadruped', 'spine_chain'];
  const preset: AutoRigPreset = validPresets.includes(parsed?.preset)
    ? parsed.preset
    : fallbackPreset;

  const lmRaw = parsed?.landmarks && typeof parsed.landmarks === 'object' ? parsed.landmarks : null;
  const landmarks: AISmartRigLandmarks | undefined = lmRaw
    ? {
        hipsY: clampNum(lmRaw.hipsY, 0.18, 0.65),
        spineY: clampNum(lmRaw.spineY, 0.22, 0.72),
        chestY: clampNum(lmRaw.chestY, 0.30, 0.85),
        neckY: clampNum(lmRaw.neckY, 0.40, 0.92),
        headTopY: clampNum(lmRaw.headTopY, 0.65, 1.0),
        shoulderY: clampNum(lmRaw.shoulderY, 0.35, 0.88),
        elbowY: clampNum(lmRaw.elbowY, 0.15, 0.88),
        wristY: clampNum(lmRaw.wristY, 0.10, 0.88),
        shoulderX: clampNum(lmRaw.shoulderX, 0.10, 0.45),
        elbowX: clampNum(lmRaw.elbowX, 0.25, 0.78),
        wristX: clampNum(lmRaw.wristX, 0.45, 0.96),
        kneeY: clampNum(lmRaw.kneeY, 0.08, 0.45),
        ankleY: clampNum(lmRaw.ankleY, 0.02, 0.20),
        legX: clampNum(lmRaw.legX, 0.08, 0.38),
      }
    : undefined;

  const partRules: SemanticPartRule[] = [];
  if (Array.isArray(parsed?.partRules)) {
    for (const item of parsed.partRules) {
      if (item && typeof item.meshName === 'string' && typeof item.bone === 'string') {
        partRules.push({
          meshName: item.meshName.trim(),
          bone: item.bone.trim(),
          rigid: Boolean(item.rigid),
          falloff: clampNum(item.falloff, 2.5, 8.0),
        });
      }
    }
  }

  const smoothingIterations = Math.round(
    clampNum(parsed?.smoothingIterations, 4, 18) ?? 10
  );
  const reasoning =
    typeof parsed?.reasoning === 'string' && parsed.reasoning.trim().length > 0
      ? parsed.reasoning.trim()
      : `Fitted ${preset} skeleton with geodesic skin weights.`;

  return {
    preset,
    reasoning,
    landmarks,
    partRules,
    smoothingIterations,
  };
}

/**
 * Captures clean Front and Side reference views of the target character for Vision AI analysis,
 * restoring camera, grid, gizmos, and weight overlays immediately afterward.
 */
function captureFrontAndSideViews(
  service: MeshEditorService,
  minWorld: Vector3,
  maxWorld: Vector3
): string[] {
  const canvas = service.canvas;
  const camera = service.camera;
  const scene = service.scene;
  if (!canvas || !camera || !scene || typeof canvas.toDataURL !== 'function') {
    return [];
  }

  const ctrl = service.weightPaintController;
  const wasHeatmapActive = ctrl.isActive;
  const prevPosition = camera.position.clone();
  const prevTarget = camera.getTarget ? camera.getTarget().clone() : Vector3.Zero();
  const prevRotation = camera.rotation ? camera.rotation.clone() : null;
  const prevGridVis = service.gridMesh ? service.gridMesh.isVisible : false;
  const prevBoneVis = ctrl.boneOverlayMesh ? ctrl.boneOverlayMesh.isVisible : false;
  const prevMarkerVis = ctrl.activeBoneMarker ? ctrl.activeBoneMarker.isVisible : false;

  const images: string[] = [];
  try {
    // Temporarily restore original materials so AI sees actual character textures/parts
    if (wasHeatmapActive) {
      ctrl.restoreOriginalVertexColors();
    }
    if (service.gridMesh) service.gridMesh.isVisible = false;
    if (ctrl.boneOverlayMesh) ctrl.boneOverlayMesh.isVisible = false;
    if (ctrl.activeBoneMarker) ctrl.activeBoneMarker.isVisible = false;
    if (service.highlightLayer) service.highlightLayer.removeAllMeshes();

    const center = minWorld.add(maxWorld).scale(0.5);
    const size = maxWorld.subtract(minWorld);
    const maxDim = Math.max(size.x, size.y, size.z, 0.5);
    const dist = maxDim * 1.95;

    // 1. Front view (+Z looking toward center)
    camera.position.set(center.x, center.y + size.y * 0.04, center.z + dist);
    camera.setTarget(center);
    scene.render();
    try {
      const frontUrl = canvas.toDataURL('image/jpeg', 0.82);
      if (frontUrl && frontUrl.startsWith('data:image/')) {
        images.push(frontUrl);
      }
    } catch {
      // Ignore tainted canvas / headless NullEngine
    }

    // 2. Side view (+X looking toward center)
    camera.position.set(center.x + dist, center.y + size.y * 0.04, center.z);
    camera.setTarget(center);
    scene.render();
    try {
      const sideUrl = canvas.toDataURL('image/jpeg', 0.82);
      if (sideUrl && sideUrl.startsWith('data:image/')) {
        images.push(sideUrl);
      }
    } catch {
      // Ignore tainted canvas / headless NullEngine
    }
  } finally {
    camera.position.copyFrom(prevPosition);
    camera.setTarget(prevTarget);
    if (prevRotation && camera.rotation) {
      camera.rotation.copyFrom(prevRotation);
    }
    if (service.gridMesh) service.gridMesh.isVisible = prevGridVis;
    if (ctrl.boneOverlayMesh) ctrl.boneOverlayMesh.isVisible = prevBoneVis;
    if (ctrl.activeBoneMarker) ctrl.activeBoneMarker.isVisible = prevMarkerVis;
    if (wasHeatmapActive && ctrl.showHeatmap) {
      ctrl.updateWeightHeatmap();
    }
    scene.render();
  }

  return images;
}

/**
 * Runs Vision + Semantic AI Auto-Rigging using the configured AI endpoint.
 * Analyzes Front/Side views + geometric contour + part list to produce accurate
 * joint landmarks and semantic rigid/soft part rules, then feeds them into the
 * local geodesic heat skinning solver.
 */
export async function analyzeMeshWithAISmartRig(
  service: MeshEditorService,
  mesh: Mesh,
  fallbackPreset: AutoRigPreset = 'humanoid',
  signal?: AbortSignal
): Promise<AISmartRigPlan> {
  if (!service.aiAgent || !service.aiAgent.isAIConfigured()) {
    throw new Error('AI Smart Rig requires a configured AI provider in Settings.');
  }

  const targets = service.weightPaintController.getTargetMeshes(mesh);
  if (targets.length === 0) {
    throw new Error('No valid target meshes found for AI Smart Rig.');
  }

  const contour = analyzeMeshContour(targets);
  const images = captureFrontAndSideViews(service, contour.minWorld, contour.maxWorld);

  const partSummaries = targets.slice(0, 40).map((t) => {
    t.computeWorldMatrix(true);
    t.refreshBoundingInfo();
    const bb = t.getBoundingInfo().boundingBox;
    const centerYRatio = Number(
      (((bb.centerWorld.y - contour.minWorld.y) / contour.height)).toFixed(3)
    );
    const centerXRatio = Number(
      (((bb.centerWorld.x - contour.centerX) / (contour.width * 0.5))).toFixed(3)
    );
    return {
      meshName: t.name,
      vertices: t.getTotalVertices(),
      material: t.material?.name || null,
      centerXRatio,
      centerYRatio,
    };
  });

  const userPrompt = JSON.stringify(
    {
      task: 'Estimate exact skeleton preset, anatomical joint landmarks, and semantic part skinning rules for this 3D character.',
      dimensions: {
        width: Number(contour.width.toFixed(3)),
        height: Number(contour.height.toFixed(3)),
        depth: Number(contour.depth.toFixed(3)),
        heightToWidthRatio: Number((contour.height / contour.width).toFixed(3)),
      },
      geometricContourEstimate: {
        hipsY: Number(contour.hipRatio.toFixed(3)),
        chestY: Number(contour.chestRatio.toFixed(3)),
        neckY: Number(contour.neckRatio.toFixed(3)),
        shoulderY: Number(contour.shoulderRatio.toFixed(3)),
        elbowY: Number(contour.elbowRatio.toFixed(3)),
        wristY: Number(contour.wristRatio.toFixed(3)),
        kneeY: Number(contour.kneeRatio.toFixed(3)),
        ankleY: Number(contour.ankleRatio.toFixed(3)),
        legX: Number(contour.legXRatio.toFixed(3)),
      },
      parts: partSummaries,
      attachedImages: images.length > 0 ? ['front_view', 'side_view'] : [],
    },
    null,
    2
  );

  const rawResponse = await service.aiAgent.sendVisionChat(
    AI_SMART_RIG_SYSTEM_PROMPT,
    userPrompt,
    images,
    signal
  );

  return parseAISmartRigResponse(rawResponse, fallbackPreset);
}
