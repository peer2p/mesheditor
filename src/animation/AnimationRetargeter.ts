import {
  Animation,
  AnimationGroup,
  Bone,
  Matrix,
  Quaternion,
  SceneLoader,
  Skeleton,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import type { MeshEditorService } from '../MeshEditorService';
import { mapBoneNamesWithAI } from './AIAnimationService';
import {
  CharacterMotionParams,
  conjugateWorldQuatToParentLocal,
  ensureBoneRestPoseMetadata,
  extractOrthonormalBasis,
  resetSkeletonToBindPose,
} from './CharacterAnimationLibrary';

/**
 * Compact, mesh-free skeletal animation format (~5-15 KB per clip)
 * suitable for CC0 motion libraries and sharing across characters.
 */
export interface MotionPackBoneTrack {
  bone: string;
  /** Flattened [x, y, z, w, ...] quaternion delta samples per frame */
  rotations?: number[];
  /** Optional flattened [x, y, z, ...] position delta samples (typically Hips) */
  positions?: number[];
}

export interface MotionPackClip {
  format: 'mesheditor-motion-v1';
  name: string;
  fps: number;
  frameCount: number;
  loop: boolean;
  /** True when rotations are stored as world-space delta quaternions & positions as normalized hips-height ratios */
  worldSpaceDeltas?: boolean;
  /** World-space X sign (+1 or -1) of the source character's LeftArm relative to Hips (for automatic X-mirror alignment) */
  leftArmWorldSignX?: number;
  /** World-space Z sign (+1 or -1) of the source character's forward facing direction (e.g. Toe.z - Foot.z) */
  facingWorldSignZ?: number;
  tracks: MotionPackBoneTrack[];
}

export interface RetargetResult {
  animationGroup: AnimationGroup;
  mappedBoneCount: number;
  sourceBoneCount: number;
  mapping: Record<string, string>;
}

/**
 * Canonical bone alias table mapping Mixamo, Unity, Unreal Mannequin,
 * Blender Rigify/Metarig, Quaternius, KayKit, and CMU BVH names
 * to canonical anatomical keys.
 */
const CANONICAL_BONE_ALIASES: Record<string, string[]> = {
  Root: ['root', 'armature', 'rig', 'characterroot', 'master'],
  Hips: ['hips', 'pelvis', 'hip', 'cog', 'center', 'root_hips', 'bip01pelvis'],
  Spine: ['spine', 'spine1', 'spine01', 'abdomen', 'waist', 'lowerback', 'torso', 'bip01spine'],
  Chest: ['chest', 'spine2', 'spine02', 'spine3', 'upperchest', 'ribcage', 'upperback', 'bip01spine1', 'bip01spine2'],
  Neck: ['neck', 'neck1', 'neck01', 'bip01neck'],
  Head: ['head', 'headtop', 'skull', 'bip01head'],

  Shoulder_L: ['shoulderl', 'leftshoulder', 'claviclel', 'leftclavicle', 'collarl', 'lshoulder', 'bip01lclavicle'],
  UpperArm_L: ['upperarml', 'leftarm', 'leftupperarm', 'arml', 'lupperarm', 'larm', 'bip01lupperarm'],
  ForeArm_L: ['forearml', 'leftforearm', 'lowerarml', 'leftlowerarm', 'elbowl', 'lforearm', 'bip01lforearm'],
  Hand_L: ['handl', 'lefthand', 'wristl', 'leftwrist', 'lhand', 'bip01lhand'],

  Shoulder_R: ['shoulderr', 'rightshoulder', 'clavicler', 'rightclavicle', 'collarr', 'rshoulder', 'bip01rclavicle'],
  UpperArm_R: ['upperarmr', 'rightarm', 'rightupperarm', 'armr', 'rupperarm', 'rarm', 'bip01rupperarm'],
  ForeArm_R: ['forearmr', 'rightforearm', 'lowerarmr', 'rightlowerarm', 'elbowr', 'rforearm', 'bip01rforearm'],
  Hand_R: ['handr', 'righthand', 'wristr', 'rightwrist', 'rhand', 'bip01rhand'],

  UpLeg_L: ['uplegl', 'leftupleg', 'thighl', 'leftthigh', 'upperlegl', 'leftupperleg', 'hip_l', 'lupleg', 'bip01lthigh'],
  Leg_L: ['legl', 'leftleg', 'shinl', 'leftshin', 'calfl', 'leftcalf', 'lowerlegl', 'leftlowerleg', 'kneel', 'lleg', 'bip01lcalf'],
  Foot_L: ['footl', 'leftfoot', 'anklel', 'leftankle', 'lfoot', 'bip01lfoot'],
  Toe_L: ['toel', 'toesl', 'lefttoe', 'lefttoebase', 'lefttoeend', 'toebasel', 'balll', 'bip01ltoe0'],

  UpLeg_R: ['uplegr', 'rightupleg', 'thighr', 'rightthigh', 'upperlegr', 'rightupperleg', 'hip_r', 'rupleg', 'bip01rthigh'],
  Leg_R: ['legr', 'rightleg', 'shinr', 'rightshin', 'calfr', 'rightcalf', 'lowerlegr', 'rightlowerleg', 'kneer', 'rleg', 'bip01rcalf'],
  Foot_R: ['footr', 'rightfoot', 'ankler', 'rightankle', 'rfoot', 'bip01rfoot'],
  Toe_R: ['toer', 'toesr', 'righttoe', 'righttoebase', 'righttoeend', 'toebaser', 'ballr', 'bip01rtoe0'],
};

function normalizeBoneToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/^mixamorig\d*[:._-]*/i, '')
    .replace(/^def[._-]/i, '')
    .replace(/^org[._-]/i, '')
    .replace(/^mch[._-]/i, '')
    .replace(/^valvebiped[._-]/i, '')
    .replace(/^cc_base_/i, '')
    .replace(/[^a-z0-9]/g, '');
}

export function resolveCanonicalBoneKey(rawName: string): string | null {
  const token = normalizeBoneToken(rawName);
  if (!token) return null;
  for (const [canonical, aliases] of Object.entries(CANONICAL_BONE_ALIASES)) {
    if (normalizeBoneToken(canonical) === token || aliases.includes(token)) {
      return canonical;
    }
  }
  return null;
}

/**
 * Builds a source-bone -> target-bone mapping using exact matches and canonical
 * alias matching (Mixamo, Unity, Unreal, Blender, BVH).
 */
export function buildHeuristicBoneMapping(
  sourceBoneNames: string[],
  targetBoneNames: string[]
): Record<string, string> {
  const mapping: Record<string, string> = {};
  const targetByExact = new Map<string, string>();
  const targetByCanonical = new Map<string, string>();
  const usedTargets = new Set<string>();

  for (const t of targetBoneNames) {
    targetByExact.set(normalizeBoneToken(t), t);
    const canon = resolveCanonicalBoneKey(t);
    if (canon && !targetByCanonical.has(canon)) {
      targetByCanonical.set(canon, t);
    }
  }

  for (const s of sourceBoneNames) {
    const sNorm = normalizeBoneToken(s);
    let target = targetByExact.get(sNorm);
    if (!target) {
      const canon = resolveCanonicalBoneKey(s);
      if (canon) {
        target = targetByCanonical.get(canon);
      }
    }
    if (target && !usedTargets.has(target)) {
      mapping[s] = target;
      usedTargets.add(target);
    }
  }

  return mapping;
}

/* ============================================================================
   BVH Motion Capture Parser (Pure TypeScript)
   ============================================================================ */

interface BVHJoint {
  name: string;
  parentIndex: number;
  offset: [number, number, number];
  channels: string[];
  channelStartIndex: number;
}

export interface ParsedBVH {
  joints: BVHJoint[];
  frameCount: number;
  frameTime: number;
  frames: number[][];
}

export function parseBVH(text: string): ParsedBVH {
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const joints: BVHJoint[] = [];
  const stack: number[] = [];
  let channelCursor = 0;
  let inMotion = false;
  let frameCount = 0;
  let frameTime = 1 / 30;
  const frames: number[][] = [];
  let insideEndSite = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.toUpperCase() === 'MOTION') {
      inMotion = true;
      continue;
    }

    if (!inMotion) {
      if (line.startsWith('ROOT ') || line.startsWith('JOINT ')) {
        const name = line.split(/\s+/).slice(1).join(' ').trim();
        const parentIndex = stack.length > 0 ? stack[stack.length - 1] : -1;
        joints.push({
          name,
          parentIndex,
          offset: [0, 0, 0],
          channels: [],
          channelStartIndex: channelCursor,
        });
        stack.push(joints.length - 1);
      } else if (line.startsWith('End Site')) {
        insideEndSite = true;
      } else if (line.startsWith('OFFSET ') && !insideEndSite && stack.length > 0) {
        const parts = line.split(/\s+/).slice(1).map(Number);
        const cur = joints[stack[stack.length - 1]];
        if (cur && parts.length >= 3) {
          cur.offset = [parts[0] || 0, parts[1] || 0, parts[2] || 0];
        }
      } else if (line.startsWith('CHANNELS ') && !insideEndSite && stack.length > 0) {
        const parts = line.split(/\s+/);
        const count = parseInt(parts[1], 10) || 0;
        const chs = parts.slice(2, 2 + count);
        const cur = joints[stack[stack.length - 1]];
        if (cur) {
          cur.channels = chs;
          cur.channelStartIndex = channelCursor;
          channelCursor += chs.length;
        }
      } else if (line === '}') {
        if (insideEndSite) {
          insideEndSite = false;
        } else {
          stack.pop();
        }
      }
    } else {
      if (line.startsWith('Frames:')) {
        frameCount = parseInt(line.split(':')[1].trim(), 10) || 0;
      } else if (line.startsWith('Frame Time:')) {
        frameTime = parseFloat(line.split(':')[1].trim()) || 1 / 30;
      } else {
        const nums = line.split(/\s+/).map(Number);
        if (nums.length >= channelCursor && nums.every((n) => Number.isFinite(n))) {
          frames.push(nums);
        }
      }
    }
  }

  return {
    joints,
    frameCount: frames.length || frameCount,
    frameTime: Math.max(1 / 120, Math.min(0.2, frameTime)),
    frames,
  };
}

function bvhChannelsToQuaternion(channels: string[], values: number[]): Quaternion {
  const DEG = Math.PI / 180;
  let q = Quaternion.Identity();
  for (let i = 0; i < channels.length; i++) {
    const ch = channels[i].toLowerCase();
    const rad = (values[i] || 0) * DEG;
    if (ch === 'xrotation') {
      q = q.multiply(Quaternion.RotationAxis(Vector3.Right(), rad));
    } else if (ch === 'yrotation') {
      q = q.multiply(Quaternion.RotationAxis(Vector3.Up(), rad));
    } else if (ch === 'zrotation') {
      q = q.multiply(Quaternion.RotationAxis(Vector3.Forward(), rad));
    }
  }
  return q;
}

/**
 * Converts a parsed BVH capture into a compact MotionPackClip.
 */
export function bvhToMotionPack(
  parsed: ParsedBVH,
  clipName: string,
  inPlace = true
): MotionPackClip {
  const fps = Math.max(12, Math.min(60, Math.round(1 / parsed.frameTime)));
  const frameCount = parsed.frames.length;
  const tracks: MotionPackBoneTrack[] = [];

  for (let jIdx = 0; jIdx < parsed.joints.length; jIdx++) {
    const joint = parsed.joints[jIdx];
    if (joint.channels.length === 0) continue;

    const hasRot = joint.channels.some((c) => c.toLowerCase().includes('rotation'));
    const hasPos = jIdx === 0 && joint.channels.some((c) => c.toLowerCase().includes('position'));
    if (!hasRot && !hasPos) continue;

    const rotations: number[] = [];
    const positions: number[] = [];

    // Compute frame-0 position baseline so Hips offset is relative
    let baseX = 0;
    let baseY = 0;
    let baseZ = 0;
    if (hasPos && frameCount > 0) {
      const f0 = parsed.frames[0];
      for (let c = 0; c < joint.channels.length; c++) {
        const ch = joint.channels[c].toLowerCase();
        const v = f0[joint.channelStartIndex + c] || 0;
        if (ch === 'xposition') baseX = v;
        if (ch === 'yposition') baseY = v;
        if (ch === 'zposition') baseZ = v;
      }
    }

    // Heuristic scale: CMU BVH often uses cm (~90-100 hip height), normalize to meters
    const scaleFactor = Math.abs(baseY) > 10 ? 0.01 : 1.0;

    for (let f = 0; f < frameCount; f++) {
      const row = parsed.frames[f];
      const slice = row.slice(joint.channelStartIndex, joint.channelStartIndex + joint.channels.length);

      if (hasRot) {
        const q = bvhChannelsToQuaternion(joint.channels, slice);
        rotations.push(
          Number(q.x.toFixed(5)),
          Number(q.y.toFixed(5)),
          Number(q.z.toFixed(5)),
          Number(q.w.toFixed(5))
        );
      }

      if (hasPos) {
        let px = 0;
        let py = 0;
        let pz = 0;
        for (let c = 0; c < joint.channels.length; c++) {
          const ch = joint.channels[c].toLowerCase();
          const v = slice[c] || 0;
          if (ch === 'xposition') px = (v - baseX) * scaleFactor;
          if (ch === 'yposition') py = (v - baseY) * scaleFactor;
          if (ch === 'zposition') pz = (v - baseZ) * scaleFactor;
        }
        positions.push(
          Number((inPlace ? 0 : px).toFixed(4)),
          Number(py.toFixed(4)),
          Number((inPlace ? 0 : pz).toFixed(4))
        );
      }
    }

    tracks.push({
      bone: joint.name,
      ...(hasRot ? { rotations } : {}),
      ...(hasPos ? { positions } : {}),
    });
  }

  return {
    format: 'mesheditor-motion-v1',
    name: clipName,
    fps,
    frameCount,
    loop: true,
    tracks,
  };
}

/**
 * Applies a MotionPackClip to a target skeleton via heuristic + optional AI bone mapping,
 * supporting Mixamo-style Live Motion Tuning (speed, intensity, armSpace, posture, mirror, inPlace).
 */
export async function applyMotionPackToSkeleton(
  service: MeshEditorService,
  skeleton: Skeleton,
  pack: MotionPackClip,
  options?: {
    clipName?: string;
    useAIFallback?: boolean;
    tuning?: Partial<CharacterMotionParams>;
    autoPlay?: boolean;
  }
): Promise<RetargetResult> {
  ensureBoneRestPoseMetadata(skeleton);
  resetSkeletonToBindPose(skeleton);

  const sourceBones = pack.tracks.map((t) => t.bone);
  const targetBones = skeleton.bones.map((b) => b.name);

  const mapping = buildHeuristicBoneMapping(sourceBones, targetBones);

  // Optional AI Bone Mapper fallback if few bones matched automatically
  if (
    options?.useAIFallback &&
    Object.keys(mapping).length < Math.min(4, sourceBones.length) &&
    service.aiAgent?.isAIConfigured()
  ) {
    try {
      const aiMap = await mapBoneNamesWithAI(service, sourceBones, targetBones);
      for (const [s, t] of Object.entries(aiMap)) {
        if (!mapping[s]) mapping[s] = t;
      }
    } catch {
      // Keep heuristic mapping on AI error
    }
  }

  const tuning = options?.tuning;
  const speed = tuning?.speed ?? 1.0;
  const intensity = tuning?.intensity ?? 1.0;
  const armSpaceDeg = tuning?.armSpace ?? 0;
  const postureDeg = tuning?.posture ?? 0;
  const mirrorLR = Boolean(tuning?.mirror);
  const inPlace = tuning?.inPlace ?? true;

  const groupName = (options?.clipName || pack.name || 'Retargeted_Clip').trim();
  const scene = service.scene;
  const existing = scene.animationGroups.find((ag) => ag.name === groupName);
  if (existing) {
    existing.stop();
    existing.dispose();
  }

  const fps = Math.max(12, Math.min(60, pack.fps || 30));
  const group = new AnimationGroup(groupName, scene);
  let mappedBoneCount = 0;

  // Measure target skeleton's hips height & LeftArm world X sign
  const targetHipsBone =
    skeleton.bones.find((b) => resolveCanonicalBoneKey(b.name) === 'Hips') || skeleton.bones[0];
  const targetHipsNode = targetHipsBone?.getTransformNode() || null;
  let targetHipsHeight = 0.85;
  if (targetHipsNode) {
    targetHipsNode.computeWorldMatrix(true);
    const h = Math.abs(targetHipsNode.getAbsolutePosition().y);
    if (h > 0.05) targetHipsHeight = h;
  }

  let dstLeftArmSignX = -1;
  const dstLeftArmNode = skeleton.bones
    .find((b) => resolveCanonicalBoneKey(b.name) === 'UpperArm_L')
    ?.getTransformNode();
  if (dstLeftArmNode && targetHipsNode) {
    dstLeftArmNode.computeWorldMatrix(true);
    targetHipsNode.computeWorldMatrix(true);
    const dx = dstLeftArmNode.getAbsolutePosition().x - targetHipsNode.getAbsolutePosition().x;
    if (Math.abs(dx) > 1e-4) {
      dstLeftArmSignX = dx < 0 ? -1 : 1;
    }
  }

  // Detect target character's forward facing Z sign (+1 for +Z, -1 for -Z)
  let dstFacingSignZ = 0;
  const dstFootL = skeleton.bones.find((b) => resolveCanonicalBoneKey(b.name) === 'Foot_L')?.getTransformNode();
  const dstToeL = skeleton.bones.find((b) => resolveCanonicalBoneKey(b.name) === 'Toe_L')?.getTransformNode();
  if (dstFootL && dstToeL) {
    dstFootL.computeWorldMatrix(true);
    dstToeL.computeWorldMatrix(true);
    const dz = dstToeL.getAbsolutePosition().z - dstFootL.getAbsolutePosition().z;
    if (Math.abs(dz) > 1e-4) dstFacingSignZ = dz < 0 ? -1 : 1;
  }
  if (dstFacingSignZ === 0) {
    const dstHead = skeleton.bones.find((b) => resolveCanonicalBoneKey(b.name) === 'Head')?.getTransformNode();
    const dstEye = skeleton.bones.find((b) => /eye|nose/i.test(b.name))?.getTransformNode();
    if (dstHead && dstEye) {
      dstHead.computeWorldMatrix(true);
      dstEye.computeWorldMatrix(true);
      const dz = dstEye.getAbsolutePosition().z - dstHead.getAbsolutePosition().z;
      if (Math.abs(dz) > 1e-4) dstFacingSignZ = dz < 0 ? -1 : 1;
    }
  }
  if (dstFacingSignZ === 0) {
    // Standard Babylon left-handed upright humanoid: LeftArm at -X faces +Z, LeftArm at +X faces -Z
    dstFacingSignZ = -dstLeftArmSignX;
  }

  // Compute exact 3D alignment signs (sX, sZ) between source and target skeletons:
  // - Opposite X & opposite Z => 180-deg Y rotation: q' = (-qx, +qy, -qz, qw), pos' = (-dx, dy, -dz)
  // - Opposite X & same Z     => YZ-plane mirror:    q' = (+qx, -qy, -qz, qw), pos' = (-dx, dy, +dz)
  // - Same X & same Z         => Identity:           q' = (+qx, +qy, +qz, qw), pos' = (+dx, dy, +dz)
  let alignSignX = 1;
  let alignSignZ = 1;
  if (pack.worldSpaceDeltas) {
    const srcLeftArmSignX =
      typeof pack.leftArmWorldSignX === 'number' && pack.leftArmWorldSignX !== 0
        ? pack.leftArmWorldSignX
        : -1;
    const srcFacingSignZ =
      typeof pack.facingWorldSignZ === 'number' && pack.facingWorldSignZ !== 0
        ? pack.facingWorldSignZ
        : -srcLeftArmSignX;
    if (dstLeftArmSignX !== srcLeftArmSignX) alignSignX = -1;
    if (dstFacingSignZ !== srcFacingSignZ) alignSignZ = -1;
  }
  const sX = mirrorLR ? -alignSignX : alignSignX;
  const sZ = alignSignZ;

  const swapCanonicalLR = (canon: string | null): string | null => {
    if (!canon) return null;
    if (canon.endsWith('_L')) return `${canon.slice(0, -2)}_R`;
    if (canon.endsWith('_R')) return `${canon.slice(0, -2)}_L`;
    return canon;
  };

  const DEG = Math.PI / 180;
  const identQ = Quaternion.Identity();

  for (const track of pack.tracks) {
    let targetBoneName = mapping[track.bone];
    if (!targetBoneName) continue;

    let targetCanon = resolveCanonicalBoneKey(targetBoneName);
    if (mirrorLR && targetCanon) {
      const swappedCanon = swapCanonicalLR(targetCanon);
      if (swappedCanon && swappedCanon !== targetCanon) {
        const swappedBone = skeleton.bones.find(
          (b) => resolveCanonicalBoneKey(b.name) === swappedCanon
        );
        if (swappedBone) {
          targetBoneName = swappedBone.name;
          targetCanon = swappedCanon;
        }
      }
    }

    const bone = skeleton.bones.find((b) => b.name === targetBoneName);
    const tNode: TransformNode | null = bone?.getTransformNode() || null;
    if (!tNode) continue;

    const rq: number[] = tNode.metadata?.restRotationQuat || [0, 0, 0, 1];
    const restQ = new Quaternion(rq[0], rq[1], rq[2], rq[3]);
    const basisArr: number[] | undefined = tNode.metadata?.restParentWorldBasis;
    const parentBasis =
      basisArr && basisArr.length === 16 ? Matrix.FromArray(basisArr) : Matrix.Identity();

    // Compute optional world-space Arm Space & Posture offset quaternion
    let tuningOffsetWorldQ: Quaternion | null = null;
    if (armSpaceDeg !== 0 && (targetCanon === 'UpperArm_L' || targetCanon === 'UpperArm_R')) {
      // Positive armSpace always abducts both arms OUTWARD away from torso:
      // For an arm along +X, +Z roll lifts outward; for an arm along -X, -Z roll lifts outward.
      const armDirX = targetCanon === 'UpperArm_L' ? dstLeftArmSignX : -dstLeftArmSignX;
      tuningOffsetWorldQ = Quaternion.RotationYawPitchRoll(0, 0, armSpaceDeg * DEG * armDirX);
    } else if (postureDeg !== 0 && (targetCanon === 'Spine' || targetCanon === 'Chest')) {
      tuningOffsetWorldQ = Quaternion.RotationYawPitchRoll(
        0,
        postureDeg * 0.5 * DEG * dstFacingSignZ,
        0
      );
    }

    if (track.rotations && track.rotations.length >= 4) {
      const count = Math.floor(track.rotations.length / 4);
      const rotAnim = new Animation(
        `${groupName}_${tNode.name}_rot`,
        'rotationQuaternion',
        fps,
        Animation.ANIMATIONTYPE_QUATERNION,
        Animation.ANIMATIONLOOPMODE_CYCLE
      );
      const keys: Array<{ frame: number; value: Quaternion }> = [];
      let prevQ: Quaternion | null = null;
      for (let f = 0; f < count; f++) {
        const i = f * 4;
        let q = new Quaternion(
          track.rotations[i],
          track.rotations[i + 1],
          track.rotations[i + 2],
          track.rotations[i + 3]
        );
        let finalQ: Quaternion;
        if (pack.worldSpaceDeltas) {
          let alignedWorldQ =
            sX === 1 && sZ === 1
              ? q
              : new Quaternion(sZ * q.x, sX * sZ * q.y, sX * q.z, q.w);
          if (Math.abs(intensity - 1.0) > 0.005) {
            // Slerp/extrapolate intensity around identity
            const clampedT = Math.max(0.1, Math.min(1.8, intensity));
            alignedWorldQ = Quaternion.Slerp(identQ, alignedWorldQ, Math.min(1, clampedT));
            if (clampedT > 1) {
              const extra = Quaternion.Slerp(identQ, alignedWorldQ, clampedT - 1);
              alignedWorldQ = extra.multiply(alignedWorldQ);
            }
          }
          if (tuningOffsetWorldQ) {
            alignedWorldQ = tuningOffsetWorldQ.multiply(alignedWorldQ);
          }
          const localDeltaQ = conjugateWorldQuatToParentLocal(alignedWorldQ, parentBasis);
          finalQ = localDeltaQ.multiply(restQ);
        } else {
          finalQ = restQ.multiply(q);
        }
        // Enforce quaternion hemisphere continuity to prevent 1-frame SLERP hitches/flips
        if (prevQ && Quaternion.Dot(prevQ, finalQ) < 0) {
          finalQ.scaleInPlace(-1);
        }
        prevQ = finalQ;
        keys.push({ frame: f, value: finalQ });
      }
      rotAnim.setKeys(keys);
      group.addTargetedAnimation(rotAnim, tNode);
      mappedBoneCount++;
    }

    if (track.positions && track.positions.length >= 3) {
      const rp: number[] = tNode.metadata?.restPosition || [
        tNode.position.x,
        tNode.position.y,
        tNode.position.z,
      ];
      const hipsParent = tNode.parent as TransformNode | null;
      const invHipsParentMat =
        hipsParent && typeof hipsParent.computeWorldMatrix === 'function'
          ? Matrix.Invert(hipsParent.computeWorldMatrix(true))
          : null;
      const posScale = (pack.worldSpaceDeltas ? targetHipsHeight : 1.0) * intensity;

      const count = Math.floor(track.positions.length / 3);
      const posAnim = new Animation(
        `${groupName}_${tNode.name}_pos`,
        'position',
        fps,
        Animation.ANIMATIONTYPE_VECTOR3,
        Animation.ANIMATIONLOOPMODE_CYCLE
      );
      const keys: Array<{ frame: number; value: Vector3 }> = [];
      for (let f = 0; f < count; f++) {
        const i = f * 3;
        const worldOff = new Vector3(
          inPlace ? 0 : track.positions[i] * posScale * sX,
          track.positions[i + 1] * posScale,
          inPlace ? 0 : track.positions[i + 2] * posScale * sZ
        );
        const localOff =
          pack.worldSpaceDeltas && invHipsParentMat
            ? Vector3.TransformNormal(worldOff, invHipsParentMat)
            : worldOff;
        keys.push({
          frame: f,
          value: new Vector3(rp[0] + localOff.x, rp[1] + localOff.y, rp[2] + localOff.z),
        });
      }
      posAnim.setKeys(keys);
      group.addTargetedAnimation(posAnim, tNode);
    }
  }

  group.normalize(0, Math.max(1, pack.frameCount - 1));
  group.loopAnimation = pack.loop !== false;
  group.speedRatio = Math.max(0.1, Math.min(3.0, speed));

  // Register pack in CharacterAnimationService so Live Motion Tuning sliders can re-tune it anytime!
  service.characterAnimationService?.registerRetargetedPack(group.name, pack);

  service.loadAnimationsFromScene();
  service.selectAnimationGroup(group.name);
  if (options?.autoPlay !== false) {
    group.play(group.loopAnimation);
  }

  return {
    animationGroup: group,
    mappedBoneCount,
    sourceBoneCount: sourceBones.length,
    mapping,
  };
}

/**
 * Extracts all skeletal animations from an external GLB / GLTF file (e.g. Mixamo,
 * Quaternius, KayKit) into compact, world-space-normalized MotionPackClips without
 * polluting the scene with source meshes. Ideal for populating a browsable Custom Set.
 */
export async function extractMotionPacksFromGLBFile(
  service: MeshEditorService,
  file: File,
  options?: { inPlace?: boolean }
): Promise<MotionPackClip[]> {
  const blobUrl = URL.createObjectURL(file);
  const ext = file.name.toLowerCase().endsWith('.gltf') ? '.gltf' : '.glb';
  const container = await SceneLoader.LoadAssetContainerAsync(
    '',
    blobUrl,
    service.scene,
    undefined,
    ext
  );
  URL.revokeObjectURL(blobUrl);

  const packs: MotionPackClip[] = [];
  try {
    const groups = container.animationGroups || [];
    if (groups.length === 0) {
      throw new Error(`No skeletal animations found in "${file.name}".`);
    }

    const srcSkel = container.skeletons?.[0] || null;
    const srcBoneParentWorldBasis = new Map<string, Matrix>();
    const srcBoneLocalBindQ = new Map<string, Quaternion>();
    let srcHipsBindPos: Vector3 | null = null;
    let srcHipsHeight = 1.0;
    let srcLeftArmWorldSignX = 0;
    let srcFacingWorldSignZ = 0;

    if (srcSkel) {
      const srcRootMesh = container.meshes?.[0] || null;
      const srcRootWorldMat = srcRootMesh
        ? srcRootMesh.computeWorldMatrix(true)
        : Matrix.Identity();

      const boneBindAbsByBone = new Map<Bone, { mat: Matrix; q: Quaternion; pos: Vector3 }>();
      for (const b of srcSkel.bones) {
        const absBind = Matrix.Invert(b.getInvertedAbsoluteTransform());
        const s = new Vector3();
        const r = new Quaternion();
        const t = new Vector3();
        if (absBind.decompose(s, r, t)) {
          boneBindAbsByBone.set(b, { mat: absBind, q: r, pos: t });
        } else {
          boneBindAbsByBone.set(b, { mat: Matrix.Identity(), q: Quaternion.Identity(), pos: Vector3.Zero() });
        }
      }
      let srcHipsWorldPos: Vector3 | null = null;
      let srcLeftArmWorldPos: Vector3 | null = null;
      let srcFootLWorldPos: Vector3 | null = null;
      let srcToeLWorldPos: Vector3 | null = null;
      for (const b of srcSkel.bones) {
        const cur = boneBindAbsByBone.get(b)!;
        const p = b.getParent();
        const pInfo = p ? boneBindAbsByBone.get(p) : null;
        const parentQ = pInfo ? pInfo.q : Quaternion.Identity();
        const localBindQ = Quaternion.Inverse(parentQ).multiply(cur.q);
        srcBoneLocalBindQ.set(b.name, localBindQ);

        const parentWorldMat = (pInfo ? pInfo.mat : Matrix.Identity()).multiply(srcRootWorldMat);
        srcBoneParentWorldBasis.set(b.name, extractOrthonormalBasis(parentWorldMat));

        const canon = resolveCanonicalBoneKey(b.name);
        if (canon === 'Hips') {
          srcHipsBindPos = cur.pos.clone();
          srcHipsWorldPos = Vector3.TransformCoordinates(cur.pos, srcRootWorldMat);
          if (Math.abs(cur.pos.y) > 0.05) {
            srcHipsHeight = Math.abs(cur.pos.y);
          }
        } else if (canon === 'UpperArm_L') {
          srcLeftArmWorldPos = Vector3.TransformCoordinates(cur.pos, srcRootWorldMat);
        } else if (canon === 'Foot_L') {
          srcFootLWorldPos = Vector3.TransformCoordinates(cur.pos, srcRootWorldMat);
        } else if (canon === 'Toe_L') {
          srcToeLWorldPos = Vector3.TransformCoordinates(cur.pos, srcRootWorldMat);
        }
      }
      if (srcHipsWorldPos && srcLeftArmWorldPos) {
        const dx = srcLeftArmWorldPos.x - srcHipsWorldPos.x;
        if (Math.abs(dx) > 1e-4) {
          srcLeftArmWorldSignX = dx < 0 ? -1 : 1;
        }
      }
      if (srcFootLWorldPos && srcToeLWorldPos) {
        const dz = srcToeLWorldPos.z - srcFootLWorldPos.z;
        if (Math.abs(dz) > 1e-4) {
          srcFacingWorldSignZ = dz < 0 ? -1 : 1;
        }
      }
    }

    for (const srcGroup of groups) {
      const tracks: MotionPackBoneTrack[] = [];
      const fps = 30;
      const from = Number.isFinite(srcGroup.from) ? srcGroup.from : 0;
      const to =
        Number.isFinite(srcGroup.to) && srcGroup.to > from ? srcGroup.to : from + 30;
      const srcFps = srcGroup.targetedAnimations[0]?.animation?.framePerSecond || 60;
      const durationSec = Math.max(0.1, (to - from) / Math.max(1, srcFps));
      const maxFrames = Math.max(8, Math.min(600, Math.round(durationSec * fps)));

      for (const ta of srcGroup.targetedAnimations) {
        const target = ta.target as any;
        const anim = ta.animation;
        if (!target || !anim) continue;
        const boneName: string = target.name || '';
        if (!boneName) continue;

        if (anim.targetProperty === 'rotationQuaternion') {
          const keys = anim.getKeys();
          if (!keys || keys.length === 0) continue;

          const srcParentBasis = srcBoneParentWorldBasis.get(boneName) || Matrix.Identity();
          const srcParentBasisT = Matrix.Transpose(srcParentBasis);
          const srcLocalBindQ =
            srcBoneLocalBindQ.get(boneName) ||
            target.rotationQuaternion?.clone?.() ||
            (keys[0].value instanceof Quaternion ? keys[0].value.clone() : Quaternion.Identity());
          const invSrcLocalBindQ = Quaternion.Inverse(srcLocalBindQ);

          const rotations: number[] = [];
          const mLocal = Matrix.Identity();
          let prevWorldQ: Quaternion | null = null;
          for (let f = 0; f <= maxFrames; f++) {
            const sampleFrame = from + (f / maxFrames) * (to - from);
            const val = anim.evaluate(sampleFrame) as Quaternion;
            const localDelta =
              val instanceof Quaternion ? val.multiply(invSrcLocalBindQ) : Quaternion.Identity();
            localDelta.toRotationMatrix(mLocal);
            const mWorld = srcParentBasisT.multiply(mLocal).multiply(srcParentBasis);
            const worldDeltaQ = Quaternion.FromRotationMatrix(mWorld);
            worldDeltaQ.normalize();
            if (prevWorldQ && Quaternion.Dot(prevWorldQ, worldDeltaQ) < 0) {
              worldDeltaQ.scaleInPlace(-1);
            }
            prevWorldQ = worldDeltaQ;
            rotations.push(
              Number(worldDeltaQ.x.toFixed(5)),
              Number(worldDeltaQ.y.toFixed(5)),
              Number(worldDeltaQ.z.toFixed(5)),
              Number(worldDeltaQ.w.toFixed(5))
            );
          }

          let tr = tracks.find((t) => t.bone === boneName);
          if (!tr) {
            tr = { bone: boneName };
            tracks.push(tr);
          }
          tr.rotations = rotations;
        } else if (
          anim.targetProperty === 'position' &&
          resolveCanonicalBoneKey(boneName) === 'Hips'
        ) {
          const keys = anim.getKeys();
          if (!keys || keys.length === 0) continue;
          const basePos: Vector3 =
            srcHipsBindPos ||
            (keys[0].value instanceof Vector3 ? keys[0].value.clone() : Vector3.Zero());
          const normScale = srcHipsHeight > 1e-4 ? 1.0 / srcHipsHeight : 1.0;

          const positions: number[] = [];
          for (let f = 0; f <= maxFrames; f++) {
            const sampleFrame = from + (f / maxFrames) * (to - from);
            const val = anim.evaluate(sampleFrame) as Vector3;
            if (val instanceof Vector3) {
              const nx = Math.max(-1.0, Math.min(1.0, (val.x - basePos.x) * normScale));
              const ny = Math.max(-0.65, Math.min(1.2, (val.y - basePos.y) * normScale));
              const nz = Math.max(-1.0, Math.min(1.0, (val.z - basePos.z) * normScale));
              positions.push(
                Number((options?.inPlace ? 0 : nx).toFixed(4)),
                Number(ny.toFixed(4)),
                Number((options?.inPlace ? 0 : nz).toFixed(4))
              );
            } else {
              positions.push(0, 0, 0);
            }
          }
          let tr = tracks.find((t) => t.bone === boneName);
          if (!tr) {
            tr = { bone: boneName };
            tracks.push(tr);
          }
          tr.positions = positions;
        }
      }

      if (tracks.length === 0) continue;

      const baseName = file.name.replace(/\.(glb|gltf)$/i, '');
      const clipName =
        srcGroup.name && srcGroup.name !== 'mixamo.com' && srcGroup.name !== 'Animation'
          ? srcGroup.name
          : baseName;

      packs.push({
        format: 'mesheditor-motion-v1',
        name: clipName,
        fps,
        frameCount: maxFrames + 1,
        loop: true,
        worldSpaceDeltas: true,
        ...(srcLeftArmWorldSignX !== 0 ? { leftArmWorldSignX: srcLeftArmWorldSignX } : {}),
        ...(srcFacingWorldSignZ !== 0 ? { facingWorldSignZ: srcFacingWorldSignZ } : {}),
        tracks,
      });
    }
  } finally {
    container.dispose();
  }

  return packs;
}

/**
 * Retargets animations from an external GLB / GLTF file (e.g. Mixamo, Quaternius, KayKit)
 * onto the active character's skeleton without polluting the scene with source meshes.
 */
export async function retargetFromGLBFile(
  service: MeshEditorService,
  skeleton: Skeleton,
  file: File,
  options?: { inPlace?: boolean; useAIFallback?: boolean }
): Promise<RetargetResult[]> {
  const packs = await extractMotionPacksFromGLBFile(service, file, {
    inPlace: options?.inPlace,
  });
  const results: RetargetResult[] = [];
  for (const pack of packs) {
    const res = await applyMotionPackToSkeleton(service, skeleton, pack, {
      clipName: pack.name,
      useAIFallback: options?.useAIFallback ?? true,
      tuning: service.characterAnimationService?.params,
    });
    results.push(res);
  }
  return results;
}

/**
 * Exports an existing skeletal AnimationGroup as a compact MotionPackClip JSON object.
 */
export function exportAnimationGroupToMotionPack(group: AnimationGroup): MotionPackClip {
  const tracks: MotionPackBoneTrack[] = [];
  const from = group.from || 0;
  const to = Math.max(from + 1, group.to || 30);
  const frameCount = Math.max(2, Math.min(300, Math.round(to - from) + 1));
  let fps = 30;

  for (const ta of group.targetedAnimations) {
    const target = ta.target as any;
    const anim = ta.animation;
    if (!target || !anim) continue;
    fps = anim.framePerSecond || fps;
    const boneName: string = target.name || '';
    if (!boneName) continue;

    if (anim.targetProperty === 'rotationQuaternion') {
      const rq: number[] = target.metadata?.restRotationQuat || [0, 0, 0, 1];
      const invRestQ = Quaternion.Inverse(new Quaternion(rq[0], rq[1], rq[2], rq[3]));
      const rotations: number[] = [];
      for (let f = 0; f < frameCount; f++) {
        const sampleFrame = from + (f / Math.max(1, frameCount - 1)) * (to - from);
        const val = anim.evaluate(sampleFrame) as Quaternion;
        const deltaQ = val instanceof Quaternion ? invRestQ.multiply(val) : Quaternion.Identity();
        rotations.push(
          Number(deltaQ.x.toFixed(5)),
          Number(deltaQ.y.toFixed(5)),
          Number(deltaQ.z.toFixed(5)),
          Number(deltaQ.w.toFixed(5))
        );
      }
      let tr = tracks.find((t) => t.bone === boneName);
      if (!tr) {
        tr = { bone: boneName };
        tracks.push(tr);
      }
      tr.rotations = rotations;
    } else if (anim.targetProperty === 'position') {
      const rp: number[] = target.metadata?.restPosition || [0, 0, 0];
      const positions: number[] = [];
      for (let f = 0; f < frameCount; f++) {
        const sampleFrame = from + (f / Math.max(1, frameCount - 1)) * (to - from);
        const val = anim.evaluate(sampleFrame) as Vector3;
        if (val instanceof Vector3) {
          positions.push(
            Number((val.x - rp[0]).toFixed(4)),
            Number((val.y - rp[1]).toFixed(4)),
            Number((val.z - rp[2]).toFixed(4))
          );
        } else {
          positions.push(0, 0, 0);
        }
      }
      let tr = tracks.find((t) => t.bone === boneName);
      if (!tr) {
        tr = { bone: boneName };
        tracks.push(tr);
      }
      tr.positions = positions;
    }
  }

  return {
    format: 'mesheditor-motion-v1',
    name: group.name || 'ExportedClip',
    fps,
    frameCount,
    loop: group.loopAnimation !== false,
    tracks,
  };
}
