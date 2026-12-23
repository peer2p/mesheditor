import { Mesh, Vector3, VertexBuffer } from '@babylonjs/core';
import type { AutoRigPreset, BoneNodeSpec } from './WeightPaintController';

export type SkinWeightMethod = 'geodesic' | 'envelope';

export interface ContourAnalysis {
  minWorld: Vector3;
  maxWorld: Vector3;
  width: number;
  height: number;
  depth: number;
  centerX: number;
  centerZ: number;
  hipRatio: number;
  chestRatio: number;
  neckRatio: number;
  shoulderRatio: number;
  elbowRatio: number;
  wristRatio: number;
  shoulderXRatio: number;
  elbowXRatio: number;
  wristXRatio: number;
  kneeRatio: number;
  ankleRatio: number;
  legXRatio: number;
  armZOffset: number;
  headCenterZ: number;
}

export interface SemanticPartRule {
  meshName: string;
  bone: string;
  rigid: boolean;
  falloff?: number;
}

export interface SmartSkinOptions {
  method?: SkinWeightMethod;
  smoothingIterations?: number;
  autoRigidParts?: boolean;
  partRules?: SemanticPartRule[];
}

export interface AISmartRigLandmarks {
  hipsY?: number;
  spineY?: number;
  chestY?: number;
  neckY?: number;
  headTopY?: number;
  shoulderY?: number;
  elbowY?: number;
  wristY?: number;
  shoulderX?: number;
  elbowX?: number;
  wristX?: number;
  kneeY?: number;
  ankleY?: number;
  legX?: number;
}

interface SliceStats {
  yRatio: number;
  count: number;
  minX: number;
  maxX: number;
  spanX: number;
  minZ: number;
  maxZ: number;
  sumZ: number;
  leftCount: number;
  rightCount: number;
  centerCount: number;
  leftSumX: number;
  rightSumX: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function distancePointToSegment(p: Vector3, a: Vector3, b: Vector3): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const lenSq = abx * abx + aby * aby + abz * abz;
  if (lenSq < 1e-8) {
    return Vector3.Distance(p, a);
  }
  const t = clamp(
    ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / lenSq,
    0,
    1
  );
  const cx = a.x + t * abx;
  const cy = a.y + t * aby;
  const cz = a.z + t * abz;
  const dx = p.x - cx;
  const dy = p.y - cy;
  const dz = p.z - cz;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Analyzes the 3D contour/silhouette of one or more character meshes by slicing
 * their world-space vertices horizontally to detect crotch/hips, arm/shoulder line,
 * elbow/wrist slope (supports T-pose and A-pose), neck narrowing, and leg spacing.
 */
export function analyzeMeshContour(targets: Mesh[]): ContourAnalysis {
  let minW = new Vector3(Infinity, Infinity, Infinity);
  let maxW = new Vector3(-Infinity, -Infinity, -Infinity);

  const worldPoints: number[] = [];
  const vLocal = new Vector3();
  const vWorld = new Vector3();

  for (const t of targets) {
    if (t.isDisposed()) continue;
    t.computeWorldMatrix(true);
    const wm = t.getWorldMatrix();
    const pos = t.getVerticesData(VertexBuffer.PositionKind);
    if (!pos) continue;

    // Sample up to ~20k vertices across the character for fast contour slicing
    const vertCount = Math.floor(pos.length / 3);
    const stride = Math.max(1, Math.floor(vertCount / 6000));
    for (let i = 0; i < vertCount; i += stride) {
      vLocal.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
      Vector3.TransformCoordinatesToRef(vLocal, wm, vWorld);
      if (!Number.isFinite(vWorld.x) || !Number.isFinite(vWorld.y) || !Number.isFinite(vWorld.z)) {
        continue;
      }
      if (vWorld.x < minW.x) minW.x = vWorld.x;
      if (vWorld.y < minW.y) minW.y = vWorld.y;
      if (vWorld.z < minW.z) minW.z = vWorld.z;
      if (vWorld.x > maxW.x) maxW.x = vWorld.x;
      if (vWorld.y > maxW.y) maxW.y = vWorld.y;
      if (vWorld.z > maxW.z) maxW.z = vWorld.z;
      worldPoints.push(vWorld.x, vWorld.y, vWorld.z);
    }
  }

  if (!Number.isFinite(minW.x)) {
    minW = new Vector3(-0.5, 0, -0.5);
    maxW = new Vector3(0.5, 1.8, 0.5);
  }

  const width = Math.max(0.2, maxW.x - minW.x);
  const height = Math.max(0.2, maxW.y - minW.y);
  const depth = Math.max(0.2, maxW.z - minW.z);
  const cx = (minW.x + maxW.x) * 0.5;
  const cz = (minW.z + maxW.z) * 0.5;
  const halfW = width * 0.5;

  const numSlices = 40;
  const slices: SliceStats[] = [];
  for (let s = 0; s < numSlices; s++) {
    slices.push({
      yRatio: (s + 0.5) / numSlices,
      count: 0,
      minX: Infinity,
      maxX: -Infinity,
      spanX: 0,
      minZ: Infinity,
      maxZ: -Infinity,
      sumZ: 0,
      leftCount: 0,
      rightCount: 0,
      centerCount: 0,
      leftSumX: 0,
      rightSumX: 0,
    });
  }

  // Scale center band by min(width, height) so wide T-pose arm spans do not swallow the thigh gap
  const centerBand = Math.max(Math.min(0.022 * height, 0.022 * width), 0.015);
  const numPts = Math.floor(worldPoints.length / 3);
  for (let i = 0; i < numPts; i++) {
    const x = worldPoints[i * 3];
    const y = worldPoints[i * 3 + 1];
    const z = worldPoints[i * 3 + 2];
    const yr = clamp((y - minW.y) / height, 0, 0.9999);
    const sIdx = Math.min(numSlices - 1, Math.floor(yr * numSlices));
    const sl = slices[sIdx];
    sl.count++;
    if (x < sl.minX) sl.minX = x;
    if (x > sl.maxX) sl.maxX = x;
    if (z < sl.minZ) sl.minZ = z;
    if (z > sl.maxZ) sl.maxZ = z;
    sl.sumZ += z;

    const dx = x - cx;
    if (Math.abs(dx) <= centerBand) {
      sl.centerCount++;
    } else if (dx > 0) {
      sl.leftCount++;
      sl.leftSumX += x;
    } else {
      sl.rightCount++;
      sl.rightSumX += x;
    }
  }

  for (const sl of slices) {
    sl.spanX = sl.count > 0 ? Math.max(0, sl.maxX - sl.minX) : 0;
  }

  // 1. Detect crotch / hip split: walk upward from legs [0.10..0.56] and find the
  // top of the split leg region (where left and right clusters are separated around centerX)
  let hipRatio = -1;
  let legXSum = 0;
  let legXSamples = 0;
  let seenSplit = false;
  for (let s = Math.floor(0.10 * numSlices); s <= Math.floor(0.56 * numSlices); s++) {
    const sl = slices[s];
    if (sl.count < 4) continue;
    const isSplit =
      sl.leftCount >= 2 &&
      sl.rightCount >= 2 &&
      sl.centerCount <= Math.max(0, Math.floor(sl.count * 0.03));
    if (isSplit) {
      seenSplit = true;
      hipRatio = sl.yRatio + 0.025;
      const lMean = sl.leftSumX / sl.leftCount;
      const rMean = sl.rightSumX / sl.rightCount;
      const avgOffset = ((lMean - cx) + (cx - rMean)) * 0.5;
      legXSum += avgOffset / halfW;
      legXSamples++;
    } else if (seenSplit && sl.centerCount >= Math.max(2, Math.ceil(sl.count * 0.06))) {
      // Entered solid torso above the crotch — stop scanning upward
      break;
    }
  }
  if (hipRatio < 0 || legXSamples === 0) {
    // Fallback heuristic: compact/chibi characters have wider aspect ratio
    const aspect = height / width;
    hipRatio = aspect < 1.35 ? 0.36 : 0.48;
  }
  hipRatio = clamp(hipRatio, 0.24, 0.56);
  const legXRatio = legXSamples > 0 ? clamp(legXSum / legXSamples, 0.1, 0.36) : 0.18;

  // 2. Detect arm line & slope (handles T-pose and A-pose)
  let maxSpanX = 0;
  let widestSliceIdx = Math.floor(0.72 * numSlices);
  for (let s = Math.floor(0.32 * numSlices); s <= Math.floor(0.88 * numSlices); s++) {
    if (slices[s].spanX > maxSpanX) {
      maxSpanX = slices[s].spanX;
      widestSliceIdx = s;
    }
  }

  // Bucket outer-arm vertices by horizontal distance from centerX to trace shoulder -> elbow -> wrist
  let shoulderYSum = 0, shoulderCount = 0;
  let elbowYSum = 0, elbowCount = 0;
  let wristYSum = 0, wristCount = 0;
  let armZSum = 0, armZCount = 0;

  for (let i = 0; i < numPts; i++) {
    const x = worldPoints[i * 3];
    const y = worldPoints[i * 3 + 1];
    const z = worldPoints[i * 3 + 2];
    const yr = (y - minW.y) / height;
    if (yr < hipRatio + 0.04 || yr > 0.90) continue;

    const absXRatio = Math.abs(x - cx) / halfW;
    if (absXRatio >= 0.28 && absXRatio < 0.48) {
      shoulderYSum += yr;
      shoulderCount++;
      armZSum += z;
      armZCount++;
    } else if (absXRatio >= 0.48 && absXRatio < 0.74) {
      elbowYSum += yr;
      elbowCount++;
      armZSum += z;
      armZCount++;
    } else if (absXRatio >= 0.74) {
      wristYSum += yr;
      wristCount++;
      armZSum += z;
      armZCount++;
    }
  }

  const widestYRatio = slices[widestSliceIdx].yRatio;
  let shoulderRatio =
    shoulderCount >= 8 ? shoulderYSum / shoulderCount : widestYRatio;
  shoulderRatio = clamp(shoulderRatio, hipRatio + 0.14, 0.85);

  const elbowRatio =
    elbowCount >= 8 ? clamp(elbowYSum / elbowCount, hipRatio + 0.05, 0.86) : shoulderRatio - 0.01;
  const wristRatio =
    wristCount >= 6 ? clamp(wristYSum / wristCount, hipRatio, 0.86) : elbowRatio - 0.01;

  // 3. Detect neck narrowing between shoulderRatio and 0.90
  let neckRatio = clamp(shoulderRatio + 0.07, shoulderRatio + 0.03, 0.88);
  let minNeckSpan = Infinity;
  const neckStart = Math.min(numSlices - 4, Math.floor((shoulderRatio + 0.02) * numSlices));
  const neckEnd = Math.min(numSlices - 2, Math.floor(0.88 * numSlices));
  for (let s = neckStart; s <= neckEnd; s++) {
    const sl = slices[s];
    if (sl.count < 4) continue;
    if (sl.spanX < minNeckSpan) {
      minNeckSpan = sl.spanX;
      neckRatio = sl.yRatio;
    }
  }
  neckRatio = clamp(neckRatio, shoulderRatio + 0.03, 0.88);

  // 4. Head Z center
  let headZSum = 0;
  let headZCount = 0;
  for (let s = Math.floor(neckRatio * numSlices); s < numSlices; s++) {
    headZSum += slices[s].sumZ;
    headZCount += slices[s].count;
  }
  const headCenterZ = headZCount > 0 ? (headZSum / headZCount - cz) / (depth * 0.5) : 0;
  const armZOffset = armZCount > 0 ? clamp((armZSum / armZCount - cz) / (depth * 0.5), -0.35, 0.35) : 0;

  const chestRatio = clamp(shoulderRatio, hipRatio + 0.12, neckRatio - 0.03);
  const kneeRatio = clamp(hipRatio * 0.52, 0.12, hipRatio - 0.08);
  const ankleRatio = clamp(hipRatio * 0.14, 0.03, kneeRatio - 0.06);

  return {
    minWorld: minW,
    maxWorld: maxW,
    width,
    height,
    depth,
    centerX: cx,
    centerZ: cz,
    hipRatio,
    chestRatio,
    neckRatio,
    shoulderRatio,
    elbowRatio,
    wristRatio,
    shoulderXRatio: 0.23,
    elbowXRatio: 0.54,
    wristXRatio: 0.82,
    kneeRatio,
    ankleRatio,
    legXRatio,
    armZOffset,
    headCenterZ: clamp(headCenterZ, -0.3, 0.3),
  };
}

/**
 * Generates 20-bone biped BoneNodeSpecs fitted to contour analysis and/or AI landmarks.
 */
export function buildContourFittedBipedSpecs(
  contour: ContourAnalysis,
  landmarks?: AISmartRigLandmarks
): BoneNodeSpec[] {
  const { minWorld, width, height, depth, centerX, centerZ } = contour;
  const bottomY = minWorld.y;

  const hipsY = clamp(landmarks?.hipsY ?? contour.hipRatio, 0.20, 0.62);
  const shoulderY = clamp(landmarks?.shoulderY ?? contour.shoulderRatio, hipsY + 0.12, 0.88);
  const neckY = clamp(landmarks?.neckY ?? contour.neckRatio, shoulderY + 0.03, 0.90);
  const headTopY = clamp(landmarks?.headTopY ?? 0.99, neckY + 0.06, 1.0);
  const chestY = clamp(landmarks?.chestY ?? contour.chestRatio, hipsY + 0.10, neckY - 0.02);
  const spineY = clamp(
    landmarks?.spineY ?? (hipsY + (chestY - hipsY) * 0.42),
    hipsY + 0.03,
    chestY - 0.02
  );
  const hipsTopY = clamp(hipsY + (spineY - hipsY) * 0.65, hipsY + 0.02, spineY);

  const elbowY = clamp(landmarks?.elbowY ?? contour.elbowRatio, 0.15, 0.88);
  const wristY = clamp(landmarks?.wristY ?? contour.wristRatio, 0.10, 0.88);
  const shoulderX = clamp(landmarks?.shoulderX ?? contour.shoulderXRatio, 0.12, 0.42);
  const elbowX = clamp(landmarks?.elbowX ?? contour.elbowXRatio, shoulderX + 0.12, 0.78);
  const wristX = clamp(landmarks?.wristX ?? contour.wristXRatio, elbowX + 0.10, 0.95);
  const handTipX = clamp(wristX + 0.13, wristX + 0.04, 0.99);

  const kneeY = clamp(landmarks?.kneeY ?? contour.kneeRatio, 0.08, hipsY - 0.06);
  const ankleY = clamp(landmarks?.ankleY ?? contour.ankleRatio, 0.02, kneeY - 0.04);
  const legX = clamp(landmarks?.legX ?? contour.legXRatio, 0.08, 0.36);

  const az = contour.armZOffset;
  const hz = contour.headCenterZ;

  const specs: BoneNodeSpec[] = [];
  const addBone = (
    name: string,
    parentName: string | null,
    hx: number,
    hy: number,
    hzVal: number,
    tx: number,
    ty: number,
    tzVal: number
  ) => {
    const parentIndex = parentName ? specs.findIndex((s) => s.name === parentName) : -1;
    specs.push({
      name,
      parentIndex,
      headWorldPos: new Vector3(
        centerX + hx * width * 0.5,
        bottomY + hy * height,
        centerZ + hzVal * depth * 0.5
      ),
      tailWorldPos: new Vector3(
        centerX + tx * width * 0.5,
        bottomY + ty * height,
        centerZ + tzVal * depth * 0.5
      ),
    });
  };

  addBone('Root', null, 0, 0.0, 0, 0, hipsY, 0);
  addBone('Hips', 'Root', 0, hipsY, 0, 0, hipsTopY, 0);
  addBone('Spine', 'Hips', 0, hipsTopY, 0, 0, spineY, 0);
  addBone('Chest', 'Spine', 0, spineY, 0, 0, chestY, 0);
  addBone('Neck', 'Chest', 0, chestY, hz * 0.5, 0, neckY, hz);
  addBone('Head', 'Neck', 0, neckY, hz, 0, headTopY, hz);

  // Left Arm (Babylon.js left-handed: character facing +Z has Left at -X, Right at +X)
  addBone('Shoulder_L', 'Chest', -0.08, shoulderY, az * 0.5, -shoulderX, shoulderY, az);
  addBone('UpperArm_L', 'Shoulder_L', -shoulderX, shoulderY, az, -elbowX, elbowY, az);
  addBone('ForeArm_L', 'UpperArm_L', -elbowX, elbowY, az, -wristX, wristY, az);
  addBone('Hand_L', 'ForeArm_L', -wristX, wristY, az, -handTipX, wristY, az);

  // Right Arm
  addBone('Shoulder_R', 'Chest', 0.08, shoulderY, az * 0.5, shoulderX, shoulderY, az);
  addBone('UpperArm_R', 'Shoulder_R', shoulderX, shoulderY, az, elbowX, elbowY, az);
  addBone('ForeArm_R', 'UpperArm_R', elbowX, elbowY, az, wristX, wristY, az);
  addBone('Hand_R', 'ForeArm_R', wristX, wristY, az, handTipX, wristY, az);

  // Left Leg
  addBone('UpLeg_L', 'Hips', -legX, hipsY, 0, -legX, kneeY, 0);
  addBone('Leg_L', 'UpLeg_L', -legX, kneeY, 0, -legX, ankleY, 0);
  addBone('Foot_L', 'Leg_L', -legX, ankleY, 0, -legX, 0.01, 0.25);

  // Right Leg
  addBone('UpLeg_R', 'Hips', legX, hipsY, 0, legX, kneeY, 0);
  addBone('Leg_R', 'UpLeg_R', legX, kneeY, 0, legX, ankleY, 0);
  addBone('Foot_R', 'Leg_R', legX, ankleY, 0, legX, 0.01, 0.25);

  return specs;
}

/**
 * Infers semantic rigid-part binding for common character accessories/details
 * (eyes, hats, caps, hair, mustaches, emblems, buttons) when no explicit AI rule is given.
 * Spatially verifies that the mesh actually sits near the candidate bone so limb parts
 * (e.g. "Shoulder_cap", "Knee_cap", "Captain_badge", "Chess_rook_emblem") are never
 * mistakenly pinned to the Head or Chest bone.
 */
export function inferHeuristicPartRule(
  mesh: Mesh,
  specs: BoneNodeSpec[]
): SemanticPartRule | null {
  const name = (mesh.name || '').toLowerCase();
  const findBoneSpec = (pattern: RegExp): BoneNodeSpec | null => {
    return specs.find((s) => pattern.test(s.name.toLowerCase())) || null;
  };

  mesh.computeWorldMatrix(true);
  mesh.refreshBoundingInfo();
  const center = mesh.getBoundingInfo().boundingBox.centerWorld;
  const hasCenter =
    Number.isFinite(center.x) && Number.isFinite(center.y) && Number.isFinite(center.z);

  const minDeformingBoneDist = (): number => {
    if (!hasCenter) return Infinity;
    let best = Infinity;
    for (const s of specs) {
      if (/^root$/i.test(s.name) && specs.length > 5) continue;
      const d = distancePointToSegment(center, s.headWorldPos, s.tailWorldPos);
      if (d < best) best = d;
    }
    return best;
  };

  const isLimbOrTorsoPartName =
    /(^|[^a-z])(shoulder|knee|elbow|toe|boot|cleat|arm|leg|wrist|ankle|shin|armband|sleeve|glove|hand|foot|shorts|chest|torso|pelvis|hip|cuff|guard|pad)([^a-z]|$)/i.test(
      name
    );

  // Rigid head accessories & facial features
  if (
    !isLimbOrTorsoPartName &&
    /(^|[^a-z])(eye|eyes|pupil|iris|cap|hat|helmet|crown|hair|mustache|moustache|beard|eyebrow|glasses|visor|ear|horn|nose|teeth|tongue)([^a-z]|$)/i.test(
      name
    )
  ) {
    const headSpec = findBoneSpec(/^head$/);
    if (headSpec) {
      if (!hasCenter) {
        return { meshName: mesh.name, bone: headSpec.name, rigid: true };
      }
      const headLen = Math.max(0.12, Vector3.Distance(headSpec.headWorldPos, headSpec.tailWorldPos));
      const distHead = distancePointToSegment(center, headSpec.headWorldPos, headSpec.tailWorldPos);
      const minDist = minDeformingBoneDist();
      const nearHeadY = center.y >= headSpec.headWorldPos.y - Math.max(headLen * 0.45, 0.08);
      if (nearHeadY && distHead <= Math.max(minDist * 1.45, 0.06)) {
        return { meshName: mesh.name, bone: headSpec.name, rigid: true };
      }
    }
  }

  // Rigid emblems, buttons, badges, buckles — pick the spatially closest trunk/head bone
  // ONLY if the mesh actually sits on the head or torso (never pin sleeve/armband badges to Chest!)
  if (/(^|[^a-z])(button|buttons|badge|buckle|medallion|brooch|emblem)([^a-z]|$)/i.test(name)) {
    const candidates = [
      findBoneSpec(/^head$/),
      findBoneSpec(/^chest$/),
      findBoneSpec(/^spine$/),
    ].filter((s): s is BoneNodeSpec => s !== null);

    if (candidates.length > 0) {
      if (!hasCenter) {
        const fallback = findBoneSpec(/^chest$/) || findBoneSpec(/^spine$/) || candidates[0];
        return { meshName: mesh.name, bone: fallback.name, rigid: true };
      }
      const minDist = minDeformingBoneDist();
      let bestSpec: BoneNodeSpec | null = null;
      let bestDist = Infinity;
      for (const c of candidates) {
        const d = distancePointToSegment(center, c.headWorldPos, c.tailWorldPos);
        if (d < bestDist) {
          bestDist = d;
          bestSpec = c;
        }
      }
      if (bestSpec && bestDist <= Math.max(minDist * 1.35, 0.05)) {
        return { meshName: mesh.name, bone: bestSpec.name, rigid: true };
      }
    }
  }

  return null;
}

/**
 * Computes topology-aware skin weights using seeded graph heat diffusion (Laplacian smoothing
 * over the welded mesh edge graph) with left/right side gating and optional rigid part rules.
 * Prevents cross-limb weight bleeding (e.g., arm <-> torso, left leg <-> right leg).
 */
export function computeGeodesicSkinWeights(
  mesh: Mesh,
  specs: BoneNodeSpec[],
  options: SmartSkinOptions = {}
): { indices: Float32Array; weights: Float32Array } | null {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (!positions || specs.length === 0) return null;

  const numVerts = Math.floor(positions.length / 3);
  const matrixIndices = new Float32Array(numVerts * 4);
  const matrixWeights = new Float32Array(numVerts * 4);

  // 1. Check explicit AI rule or heuristic rigid-part rule
  const explicitRule = options.partRules?.find(
    (r) => r.meshName.toLowerCase() === mesh.name.toLowerCase()
  );
  const rule =
    explicitRule || (options.autoRigidParts !== false ? inferHeuristicPartRule(mesh, specs) : null);

  if (rule && rule.rigid) {
    const boneIdx = specs.findIndex(
      (s) => s.name.toLowerCase() === rule.bone.toLowerCase()
    );
    if (boneIdx >= 0) {
      for (let i = 0; i < numVerts; i++) {
        matrixIndices[i * 4] = boneIdx;
        matrixWeights[i * 4] = 1.0;
        matrixIndices[i * 4 + 1] = 0;
        matrixWeights[i * 4 + 1] = 0;
        matrixIndices[i * 4 + 2] = 0;
        matrixWeights[i * 4 + 2] = 0;
        matrixIndices[i * 4 + 3] = 0;
        matrixWeights[i * 4 + 3] = 0;
      }
      return { indices: matrixIndices, weights: matrixWeights };
    }
  }

  mesh.computeWorldMatrix(true);
  const worldMat = mesh.getWorldMatrix();

  // Compute skeleton center X for left/right limb side gating
  let skelCenterX = 0;
  const rootSpec = specs.find((s) => /root|hips|pelvis/i.test(s.name)) || specs[0];
  if (rootSpec) {
    skelCenterX = rootSpec.headWorldPos.x;
  }

  // Precompute bone metadata (actual world X side sign, length) so side gating works
  // identically for Auto-Rig (-X=_L), Mixamo (-X=Left), and Blender (.L/.R) conventions
  const boneMeta = specs.map((seg) => {
    const isRootHelper = /^root$/i.test(seg.name);
    const len = Vector3.Distance(seg.headWorldPos, seg.tailWorldPos);
    const midX = (seg.headWorldPos.x + seg.tailWorldPos.x) * 0.5;
    const dxBone = midX - skelCenterX;
    const sideSign = dxBone > 0.02 ? 1 : dxBone < -0.02 ? -1 : 0;
    return { sideSign, isRootHelper, len };
  });

  // 2. Transform vertices to world space & compute sharp seeded weights (with side gating)
  const worldPos = new Float32Array(numVerts * 3);
  const vLocal = new Vector3();
  const vWorld = new Vector3();

  // Sparse top-4 weight buffer per vertex (double-buffered for Laplacian diffusion)
  let curIdx = new Uint16Array(numVerts * 4);
  let curW = new Float32Array(numVerts * 4);
  let nxtIdx = new Uint16Array(numVerts * 4);
  let nxtW = new Float32Array(numVerts * 4);

  const power = rule?.falloff ?? 5.5;

  for (let i = 0; i < numVerts; i++) {
    vLocal.set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
    Vector3.TransformCoordinatesToRef(vLocal, worldMat, vWorld);
    worldPos[i * 3] = vWorld.x;
    worldPos[i * 3 + 1] = vWorld.y;
    worldPos[i * 3 + 2] = vWorld.z;

    const dxFromCenter = vWorld.x - skelCenterX;

    let b0 = 0, b1 = 0, b2 = 0, b3 = 0;
    let w0 = -1, w1 = -1, w2 = -1, w3 = -1;

    for (let b = 0; b < specs.length; b++) {
      const meta = boneMeta[b];
      // Skip non-deforming ground-to-hip Root bone if Hips/Pelvis exists
      if (meta.isRootHelper && specs.length > 5) continue;

      let dist = distancePointToSegment(vWorld, specs[b].headWorldPos, specs[b].tailWorldPos);

      // Strong side gating so +X limb bones never pull -X limb vertices across the center gap (and vice versa)
      if (meta.sideSign > 0 && dxFromCenter < -0.015) {
        dist += Math.abs(dxFromCenter) * 4.5 + 0.15;
      } else if (meta.sideSign < 0 && dxFromCenter > 0.015) {
        dist += Math.abs(dxFromCenter) * 4.5 + 0.15;
      }

      const w = 1.0 / Math.pow(dist + 0.025, power);
      if (w > w0) {
        w3 = w2; b3 = b2;
        w2 = w1; b2 = b1;
        w1 = w0; b1 = b0;
        w0 = w; b0 = b;
      } else if (w > w1) {
        w3 = w2; b3 = b2;
        w2 = w1; b2 = b1;
        w1 = w; b1 = b;
      } else if (w > w2) {
        w3 = w2; b3 = b2;
        w2 = w; b2 = b;
      } else if (w > w3) {
        w3 = w; b3 = b;
      }
    }

    w0 = Math.max(0, w0);
    w1 = Math.max(0, w1);
    w2 = Math.max(0, w2);
    w3 = Math.max(0, w3);
    const sum = w0 + w1 + w2 + w3 || 1;
    const base = i * 4;
    curIdx[base] = b0; curW[base] = w0 / sum;
    curIdx[base + 1] = b1; curW[base + 1] = w1 / sum;
    curIdx[base + 2] = b2; curW[base + 2] = w2 / sum;
    curIdx[base + 3] = b3; curW[base + 3] = w3 / sum;
  }

  // 3. Build welded vertex adjacency graph from mesh triangle indices
  const rawIndices = mesh.getIndices();
  const smoothIters = clamp(options.smoothingIterations ?? 10, 0, 24);

  if (rawIndices && rawIndices.length >= 3 && smoothIters > 0) {
    // Weld UV/normal seam vertices into canonical position IDs so heat diffuses seamlessly across UV seams
    const posToCanon = new Map<string, number>();
    const canonOf = new Int32Array(numVerts);
    const canonMembers: number[][] = [];

    for (let i = 0; i < numVerts; i++) {
      const qx = Math.round(worldPos[i * 3] * 2000);
      const qy = Math.round(worldPos[i * 3 + 1] * 2000);
      const qz = Math.round(worldPos[i * 3 + 2] * 2000);
      const key = `${qx},${qy},${qz}`;
      let cId = posToCanon.get(key);
      if (cId === undefined) {
        cId = canonMembers.length;
        posToCanon.set(key, cId);
        canonMembers.push([i]);
      } else {
        canonMembers[cId].push(i);
      }
      canonOf[i] = cId;
    }

    const numCanon = canonMembers.length;
    const adjSets: Array<Set<number>> = Array.from({ length: numCanon }, () => new Set<number>());

    for (let t = 0; t + 2 < rawIndices.length; t += 3) {
      const a = canonOf[rawIndices[t]];
      const b = canonOf[rawIndices[t + 1]];
      const c = canonOf[rawIndices[t + 2]];
      if (a !== b) { adjSets[a].add(b); adjSets[b].add(a); }
      if (b !== c) { adjSets[b].add(c); adjSets[c].add(b); }
      if (c !== a) { adjSets[c].add(a); adjSets[a].add(c); }
    }

    const adj: number[][] = adjSets.map((s) => Array.from(s));

    // Representative vertex per canonical position
    const repVert = new Int32Array(numCanon);
    for (let c = 0; c < numCanon; c++) {
      repVert[c] = canonMembers[c][0];
    }

    // 4. Iterative Laplacian Heat Diffusion over the topological edge graph
    // Only flows along connected surface edges — never crosses gaps between limbs!
    const lambda = 0.55;
    const accum = new Map<number, number>();

    for (let iter = 0; iter < smoothIters; iter++) {
      for (let c = 0; c < numCanon; c++) {
        const v = repVert[c];
        const neighbors = adj[c];
        const base = v * 4;

        if (neighbors.length === 0) {
          for (let k = 0; k < 4; k++) {
            nxtIdx[base + k] = curIdx[base + k];
            nxtW[base + k] = curW[base + k];
          }
          continue;
        }

        accum.clear();
        const selfScale = 1 - lambda;
        for (let k = 0; k < 4; k++) {
          const w = curW[base + k];
          if (w > 1e-6) {
            const bIdx = curIdx[base + k];
            accum.set(bIdx, (accum.get(bIdx) || 0) + w * selfScale);
          }
        }

        const nScale = lambda / neighbors.length;
        for (let ni = 0; ni < neighbors.length; ni++) {
          const nv = repVert[neighbors[ni]];
          const nBase = nv * 4;
          for (let k = 0; k < 4; k++) {
            const w = curW[nBase + k];
            if (w > 1e-6) {
              const bIdx = curIdx[nBase + k];
              accum.set(bIdx, (accum.get(bIdx) || 0) + w * nScale);
            }
          }
        }

        // Pick top 4 bone influences & normalize
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0;
        let w0 = 0, w1 = 0, w2 = 0, w3 = 0;
        for (const [bIdx, w] of accum.entries()) {
          if (w > w0) {
            w3 = w2; b3 = b2;
            w2 = w1; b2 = b1;
            w1 = w0; b1 = b0;
            w0 = w; b0 = bIdx;
          } else if (w > w1) {
            w3 = w2; b3 = b2;
            w2 = w1; b2 = b1;
            w1 = w; b1 = bIdx;
          } else if (w > w2) {
            w3 = w2; b3 = b2;
            w2 = w; b2 = bIdx;
          } else if (w > w3) {
            w3 = w; b3 = bIdx;
          }
        }

        const sum = w0 + w1 + w2 + w3 || 1;
        nxtIdx[base] = b0; nxtW[base] = w0 / sum;
        nxtIdx[base + 1] = b1; nxtW[base + 1] = w1 / sum;
        nxtIdx[base + 2] = b2; nxtW[base + 2] = w2 / sum;
        nxtIdx[base + 3] = b3; nxtW[base + 3] = w3 / sum;
      }

      // Swap buffers
      const tmpI = curIdx; curIdx = nxtIdx; nxtIdx = tmpI;
      const tmpW = curW; curW = nxtW; nxtW = tmpW;
    }

    // Copy diffused canonical weights back to all seam duplicate vertices
    for (let c = 0; c < numCanon; c++) {
      const members = canonMembers[c];
      const repBase = repVert[c] * 4;
      for (let m = 0; m < members.length; m++) {
        const dstBase = members[m] * 4;
        for (let k = 0; k < 4; k++) {
          matrixIndices[dstBase + k] = curIdx[repBase + k];
          matrixWeights[dstBase + k] = curW[repBase + k];
        }
      }
    }
  } else {
    for (let i = 0; i < numVerts * 4; i++) {
      matrixIndices[i] = curIdx[i];
      matrixWeights[i] = curW[i];
    }
  }

  return { indices: matrixIndices, weights: matrixWeights };
}

/**
 * Checks whether a preset supports biped contour auto-fitting.
 */
export function isBipedContourPreset(preset: AutoRigPreset): boolean {
  return preset === 'humanoid' || preset === 'chibi';
}
