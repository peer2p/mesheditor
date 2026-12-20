import { AbstractMesh } from '@babylonjs/core';
import type { MeshEditorService } from '../MeshEditorService';
import { EasingType, isValidEasing } from './EasingFunctions';
import {
  KeyframeClip,
  KeyframeLoopMode,
  TransformKeyframe,
  Vec3Tuple,
} from './KeyframeAnimationService';

export interface AICharacterPoseKeyframe {
  /** Normalized time in [0, 1] */
  t: number;
  /** Optional hips vertical/forward offset in meters */
  hipsOffset?: Partial<Vec3Tuple>;
  /** Local Euler rotation deltas in degrees keyed by bone name (e.g. "UpperArm_L": [x, y, z]) */
  bones: Record<string, [number, number, number]>;
}

export interface AICharacterMotionPlan {
  name: string;
  duration: number;
  loop: boolean;
  reasoning: string;
  keyframes: AICharacterPoseKeyframe[];
}

const KEYFRAME_AI_SYSTEM_PROMPT = `You are a 3D Motion Designer creating keyframe transform animations for a Babylon.js 3D scene (Y-up, right/left-handed meters, Euler rotation in degrees).
Given a user motion description and the list of available meshes (with their current position, rotationDeg, scaling, and bounding box size), return ONLY a valid JSON object (no markdown fences, no commentary) with this schema:
{
  "name": "ShortClipName",
  "duration": 2.0,
  "loopMode": "loop" | "pingpong" | "once",
  "tracks": [
    {
      "meshName": "<exact mesh name from the scene>",
      "keyframes": [
        {
          "time": 0.0,
          "position": { "x": 0, "y": 0, "z": 0 },
          "rotationDeg": { "x": 0, "y": 0, "z": 0 },
          "scaling": { "x": 1, "y": 1, "z": 1 },
          "easing": "linear" | "easeIn" | "easeOut" | "easeInOut" | "easeInBack" | "easeOutBack" | "easeInOutBack" | "easeOutBounce" | "easeOutElastic" | "step"
        }
      ]
    }
  ]
}
Rules:
- Always preserve each mesh's starting position/rotation/scaling as the base at time 0 unless the prompt explicitly asks to move from elsewhere.
- For seamless loops, the final keyframe at time = duration should match time = 0 (or be +360 degrees on a spinning axis).
- Keep durations reasonable (0.5s to 8.0s) and use expressive easings (easeOutBack for overshoot, easeOutBounce for landing, easeInOut for smooth loops).`;

const CHARACTER_AI_SYSTEM_PROMPT = `You are a 3D Character Animator creating keyframed skeletal animations for a rigged character in Babylon.js (Y-up).
You will be given the character's bone names (e.g. Hips, Spine, Chest, Neck, Head, Shoulder_L/R, UpperArm_L/R, ForeArm_L/R, Hand_L/R, UpLeg_L/R, Leg_L/R, Foot_L/R) and a user motion prompt.
Return ONLY a valid JSON object (no markdown fences, no extra prose):
{
  "name": "ZombieWalk",
  "duration": 1.4,
  "loop": true,
  "reasoning": "One concise English sentence explaining the motion style.",
  "keyframes": [
    {
      "t": 0.0,
      "hipsOffset": { "x": 0, "y": -0.04, "z": 0 },
      "bones": {
        "Hips": [5, 0, -3],
        "Spine": [18, 4, 0],
        "Chest": [12, -4, 0],
        "Head": [-10, 6, 8],
        "UpperArm_L": [-65, 10, 15],
        "ForeArm_L": [-25, 0, 0],
        "UpperArm_R": [-55, -10, -15],
        "ForeArm_R": [-20, 0, 0],
        "UpLeg_L": [28, 0, 0],
        "Leg_L": [-30, 0, 0],
        "UpLeg_R": [-22, 0, 0],
        "Leg_R": [-15, 0, 0]
      }
    }
  ]
}
Conventions:
- Rotation triples [rx, ry, rz] are local Euler angle deltas in DEGREES relative to bind pose.
- +X pitches limbs/torso forward or backward (for UpLeg: +X swings thigh forward, -X swings thigh back; for Leg/knee: -X bends knee backward; for Spine/Chest: +X leans forward; for UpperArm: -X raises arm forward, +Z/-Z lowers or raises arms sideways).
- Provide 4 to 7 keyframes spanning t=0.0 to t=1.0. For looping motions, t=1.0 must match t=0.0.`;

const BONE_MAP_SYSTEM_PROMPT = `You are a 3D Rigging & Retargeting Engineer.
Given a list of source skeleton bone names and target skeleton bone names, return ONLY a valid JSON object mapping source bone names to target bone names:
{ "mapping": { "<sourceBoneName>": "<targetBoneName>" } }
Only include confident anatomical matches. Omit fingers or extra bones that do not exist in the target skeleton.`;

function extractJsonObject(rawText: string): any {
  const trimmed = (rawText || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  const jsonStr =
    firstBrace !== -1 && lastBrace > firstBrace
      ? candidate.slice(firstBrace, lastBrace + 1)
      : candidate;
  return JSON.parse(jsonStr);
}

function numOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function parseVec3(raw: any, fallback: Vec3Tuple): Vec3Tuple {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  return {
    x: numOr(raw.x, fallback.x),
    y: numOr(raw.y, fallback.y),
    z: numOr(raw.z, fallback.z),
  };
}

export function parseAIKeyframeResponse(
  rawText: string,
  sceneMeshes: AbstractMesh[]
): {
  name: string;
  duration: number;
  loopMode: KeyframeLoopMode;
  tracks: Array<{ meshName: string; keyframes: TransformKeyframe[] }>;
} {
  const parsed = extractJsonObject(rawText);
  const name =
    typeof parsed?.name === 'string' && parsed.name.trim()
      ? parsed.name.trim()
      : 'AI_Motion';
  const duration = Math.max(0.2, Math.min(30, numOr(parsed?.duration, 2.0)));
  const loopMode: KeyframeLoopMode =
    parsed?.loopMode === 'pingpong' || parsed?.loopMode === 'once'
      ? parsed.loopMode
      : 'loop';

  const meshByLower = new Map<string, AbstractMesh>();
  for (const m of sceneMeshes) {
    meshByLower.set(m.name.toLowerCase(), m);
  }

  const tracks: Array<{ meshName: string; keyframes: TransformKeyframe[] }> = [];
  if (Array.isArray(parsed?.tracks)) {
    for (const tr of parsed.tracks) {
      if (!tr || typeof tr.meshName !== 'string' || !Array.isArray(tr.keyframes)) continue;
      const matched =
        meshByLower.get(tr.meshName.trim().toLowerCase()) ||
        (sceneMeshes.length === 1 ? sceneMeshes[0] : undefined);
      if (!matched) continue;

      const basePos: Vec3Tuple = {
        x: matched.position.x,
        y: matched.position.y,
        z: matched.position.z,
      };
      const baseRot: Vec3Tuple = {
        x: (matched.rotation.x * 180) / Math.PI,
        y: (matched.rotation.y * 180) / Math.PI,
        z: (matched.rotation.z * 180) / Math.PI,
      };
      const baseScale: Vec3Tuple = {
        x: matched.scaling.x,
        y: matched.scaling.y,
        z: matched.scaling.z,
      };

      const keyframes: TransformKeyframe[] = [];
      for (const kf of tr.keyframes) {
        if (!kf || typeof kf !== 'object') continue;
        const time = Math.max(0, Math.min(duration, numOr(kf.time, 0)));
        const easing: EasingType = isValidEasing(kf.easing) ? kf.easing : 'easeInOut';
        keyframes.push({
          time,
          position: parseVec3(kf.position, basePos),
          rotationDeg: parseVec3(kf.rotationDeg, baseRot),
          scaling: parseVec3(kf.scaling, baseScale),
          easing,
        });
      }

      if (keyframes.length > 0) {
        keyframes.sort((a, b) => a.time - b.time);
        tracks.push({ meshName: matched.name, keyframes });
      }
    }
  }

  if (tracks.length === 0) {
    throw new Error('AI response did not include any valid mesh animation tracks.');
  }

  return { name, duration, loopMode, tracks };
}

export async function generateAIKeyframeAnimation(
  service: MeshEditorService,
  prompt: string,
  targetMeshes?: AbstractMesh[],
  signal?: AbortSignal
): Promise<KeyframeClip> {
  if (!service.aiAgent || !service.aiAgent.isAIConfigured()) {
    throw new Error('AI Keyframe Generator requires a configured AI provider in Settings.');
  }

  const selectedFromNodes = (service.selectedNodes || []).filter(
    (n): n is AbstractMesh => n instanceof AbstractMesh && !n.isDisposed()
  );
  const meshes =
    targetMeshes && targetMeshes.length > 0
      ? targetMeshes
      : selectedFromNodes.length > 0
        ? selectedFromNodes
        : service.selectedMesh
          ? [service.selectedMesh]
          : service.scene.meshes.filter(
              (m) => !m.isDisposed() && !m.name.startsWith('__') && m !== service.gridMesh
            );

  if (meshes.length === 0) {
    throw new Error('Add or select at least one mesh before generating an AI animation.');
  }

  const meshSummaries = meshes.slice(0, 24).map((m) => {
    m.computeWorldMatrix(true);
    const bb = m.getBoundingInfo().boundingBox;
    return {
      meshName: m.name,
      position: {
        x: Number(m.position.x.toFixed(3)),
        y: Number(m.position.y.toFixed(3)),
        z: Number(m.position.z.toFixed(3)),
      },
      rotationDeg: {
        x: Number(((m.rotation.x * 180) / Math.PI).toFixed(1)),
        y: Number(((m.rotation.y * 180) / Math.PI).toFixed(1)),
        z: Number(((m.rotation.z * 180) / Math.PI).toFixed(1)),
      },
      scaling: {
        x: Number(m.scaling.x.toFixed(3)),
        y: Number(m.scaling.y.toFixed(3)),
        z: Number(m.scaling.z.toFixed(3)),
      },
      size: {
        w: Number((bb.maximumWorld.x - bb.minimumWorld.x).toFixed(3)),
        h: Number((bb.maximumWorld.y - bb.minimumWorld.y).toFixed(3)),
        d: Number((bb.maximumWorld.z - bb.minimumWorld.z).toFixed(3)),
      },
    };
  });

  const userPrompt = JSON.stringify(
    {
      instruction: prompt.trim(),
      meshes: meshSummaries,
    },
    null,
    2
  );

  const raw = await service.aiAgent.sendVisionChat(
    KEYFRAME_AI_SYSTEM_PROMPT,
    userPrompt,
    [],
    signal
  );

  const parsed = parseAIKeyframeResponse(raw, meshes);
  const kfService = service.keyframeAnimationService;
  const clip = kfService.createClip(parsed.name, parsed.duration, parsed.loopMode, 30);
  for (const tr of parsed.tracks) {
    for (const kf of tr.keyframes) {
      kfService.setMeshKeyframe(tr.meshName, kf, clip);
    }
  }
  kfService.bakeClipToAnimationGroup(clip, true);
  kfService.evaluateAtTime(0);
  return clip;
}

export function parseAICharacterMotionResponse(rawText: string): AICharacterMotionPlan {
  const parsed = extractJsonObject(rawText);
  const name =
    typeof parsed?.name === 'string' && parsed.name.trim()
      ? parsed.name.trim()
      : 'AI_CharacterMotion';
  const duration = Math.max(0.4, Math.min(10, numOr(parsed?.duration, 1.4)));
  const loop = parsed?.loop !== false;
  const reasoning =
    typeof parsed?.reasoning === 'string'
      ? parsed.reasoning.trim()
      : 'Generated skeletal motion from prompt.';

  const keyframes: AICharacterPoseKeyframe[] = [];
  if (Array.isArray(parsed?.keyframes)) {
    for (const kf of parsed.keyframes) {
      if (!kf || typeof kf !== 'object') continue;
      const t = Math.max(0, Math.min(1, numOr(kf.t, 0)));
      const bones: Record<string, [number, number, number]> = {};
      if (kf.bones && typeof kf.bones === 'object') {
        for (const [boneName, angles] of Object.entries(kf.bones)) {
          if (Array.isArray(angles) && angles.length >= 3) {
            bones[boneName] = [
              Math.max(-180, Math.min(180, numOr(angles[0], 0))),
              Math.max(-180, Math.min(180, numOr(angles[1], 0))),
              Math.max(-180, Math.min(180, numOr(angles[2], 0))),
            ];
          }
        }
      }
      const hipsOffset =
        kf.hipsOffset && typeof kf.hipsOffset === 'object'
          ? {
              x: numOr(kf.hipsOffset.x, 0),
              y: numOr(kf.hipsOffset.y, 0),
              z: numOr(kf.hipsOffset.z, 0),
            }
          : undefined;
      keyframes.push({ t, hipsOffset, bones });
    }
  }

  if (keyframes.length < 2) {
    throw new Error('AI response did not include at least 2 skeletal pose keyframes.');
  }

  keyframes.sort((a, b) => a.t - b.t);
  return { name, duration, loop, reasoning, keyframes };
}

export async function generateAICharacterMotionPlan(
  service: MeshEditorService,
  prompt: string,
  boneNames: string[],
  rigType: string,
  signal?: AbortSignal
): Promise<AICharacterMotionPlan> {
  if (!service.aiAgent || !service.aiAgent.isAIConfigured()) {
    throw new Error('AI Character Animator requires a configured AI provider in Settings.');
  }

  const userPrompt = JSON.stringify(
    {
      instruction: prompt.trim(),
      rigType,
      boneNames,
    },
    null,
    2
  );

  const raw = await service.aiAgent.sendVisionChat(
    CHARACTER_AI_SYSTEM_PROMPT,
    userPrompt,
    [],
    signal
  );

  return parseAICharacterMotionResponse(raw);
}

export async function mapBoneNamesWithAI(
  service: MeshEditorService,
  sourceBoneNames: string[],
  targetBoneNames: string[],
  signal?: AbortSignal
): Promise<Record<string, string>> {
  if (!service.aiAgent || !service.aiAgent.isAIConfigured()) {
    return {};
  }

  const userPrompt = JSON.stringify({
    sourceBones: sourceBoneNames,
    targetBones: targetBoneNames,
  });

  const raw = await service.aiAgent.sendVisionChat(
    BONE_MAP_SYSTEM_PROMPT,
    userPrompt,
    [],
    signal
  );

  const parsed = extractJsonObject(raw);
  const result: Record<string, string> = {};
  if (parsed?.mapping && typeof parsed.mapping === 'object') {
    const targetSet = new Set(targetBoneNames);
    for (const [src, dst] of Object.entries(parsed.mapping)) {
      if (typeof dst === 'string' && targetSet.has(dst)) {
        result[src] = dst;
      }
    }
  }
  return result;
}
