import {
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  Scene,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import { round3 } from '../assetPack/batchPipeline';
import {
  HeroAssetDNA,
  ModularGridPitch,
  ModularKitSlot,
  ModularSocketDirection,
  ModularSocketSpec,
} from './ModularKitTypes';

export interface SeamValidationResult {
  ok: boolean;
  actualSize: [number, number, number];
  warnings: string[];
}

export interface SnapAssemblyEntry {
  id: string;
  label: string;
  rootNode: TransformNode | Mesh;
  sockets: ModularSocketSpec[];
  gridFootprint: [number, number];
  isHero?: boolean;
}

export interface SnapAssemblyResult {
  placedIds: string[];
  snappedSocketKeys: Set<string>;
  unplacedIds: string[];
}

interface LocalBounds3D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

const DIRECTION_NORMALS: Record<ModularSocketDirection, [number, number, number]> = {
  '+X': [1, 0, 0],
  '-X': [-1, 0, 0],
  '+Z': [0, 0, 1],
  '-Z': [0, 0, -1],
  '+Y': [0, 1, 0],
  '-Y': [0, -1, 0],
};

const OPPOSITE_DIRECTION: Record<ModularSocketDirection, ModularSocketDirection> = {
  '+X': '-X',
  '-X': '+X',
  '+Z': '-Z',
  '-Z': '+Z',
  '+Y': '-Y',
  '-Y': '+Y',
};

/**
 * Converts a cardinal socket direction into a unit Vector3 normal.
 */
export function directionToNormal(dir: ModularSocketDirection): Vector3 {
  const [x, y, z] = DIRECTION_NORMALS[dir] || [0, 0, 1];
  return new Vector3(x, y, z);
}

/**
 * Returns the exact opposite cardinal direction.
 */
export function oppositeDirection(dir: ModularSocketDirection): ModularSocketDirection {
  return OPPOSITE_DIRECTION[dir] || '-Z';
}

/**
 * Rotates a horizontal cardinal direction around +Y by `quarterTurns` (each turn = +90° in Babylon.js left-handed Y-up:
 * +Z -> +X -> -Z -> -X).
 */
export function rotateDirectionY(dir: ModularSocketDirection, quarterTurns: number): ModularSocketDirection {
  if (dir === '+Y' || dir === '-Y') return dir;
  const ring: ModularSocketDirection[] = ['+Z', '+X', '-Z', '-X'];
  const idx = ring.indexOf(dir);
  if (idx < 0) return dir;
  const nextIdx = (((idx + quarterTurns) % 4) + 4) % 4;
  return ring[nextIdx];
}

/**
 * Computes the quarter-turns (0..3) around +Y required to rotate `sourceDir` so it becomes `targetDir`.
 */
export function computeQuarterTurnsY(
  sourceDir: ModularSocketDirection,
  targetDir: ModularSocketDirection
): number | null {
  const ring: ModularSocketDirection[] = ['+Z', '+X', '-Z', '-X'];
  const fromIdx = ring.indexOf(sourceDir);
  const toIdx = ring.indexOf(targetDir);
  if (fromIdx < 0 || toIdx < 0) return null;
  return (((toIdx - fromIdx) % 4) + 4) % 4;
}

/**
 * Rotates a local [x, y, z] offset around +Y by `quarterTurns` (+90° per step in Babylon.js left-handed Y-up).
 */
export function rotateLocalPointY(point: [number, number, number], quarterTurns: number): [number, number, number] {
  const q = ((quarterTurns % 4) + 4) % 4;
  const [x, y, z] = point;
  if (q === 0) return [x, y, z];
  if (q === 1) return [z, y, -x];
  if (q === 2) return [-x, y, -z];
  return [-z, y, x];
}

/**
 * Returns the Euler rotation Vector3 that orients a local +Z axis toward `dir`.
 */
function directionToEulerRotation(dir: ModularSocketDirection): Vector3 {
  switch (dir) {
    case '+Z':
      return new Vector3(0, 0, 0);
    case '+X':
      return new Vector3(0, Math.PI / 2, 0);
    case '-Z':
      return new Vector3(0, Math.PI, 0);
    case '-X':
      return new Vector3(0, -Math.PI / 2, 0);
    case '+Y':
      return new Vector3(-Math.PI / 2, 0, 0);
    case '-Y':
      return new Vector3(Math.PI / 2, 0, 0);
    default:
      return Vector3.Zero();
  }
}

/**
 * Collects all visible non-helper geometry meshes under a root node.
 */
function collectVisibleMeshes(rootNode: TransformNode | Mesh, service?: any): Mesh[] {
  const meshes: Mesh[] = [];
  if (
    rootNode instanceof Mesh &&
    !rootNode.isDisposed() &&
    rootNode.isEnabled() &&
    !service?.isEditorHelper?.(rootNode) &&
    !service?.isGizmoMesh?.(rootNode) &&
    rootNode.getTotalVertices() > 0
  ) {
    meshes.push(rootNode);
  }
  for (const m of rootNode.getChildMeshes(false)) {
    if (
      m instanceof Mesh &&
      !m.isDisposed() &&
      m.isEnabled() &&
      !service?.isEditorHelper?.(m) &&
      !service?.isGizmoMesh?.(m) &&
      m.getTotalVertices() > 0
    ) {
      meshes.push(m);
    }
  }
  return meshes;
}

/**
 * Samples mesh vertices in the local coordinate space of `rootNode` (rotation- and position-invariant).
 */
function sampleRootLocalVertices(
  rootNode: TransformNode | Mesh,
  service?: any,
  maxVertsPerMesh: number = 6000
): { points: number[]; bounds: LocalBounds3D } | null {
  const meshes = collectVisibleMeshes(rootNode, service);
  if (meshes.length === 0) return null;

  rootNode.computeWorldMatrix(true);
  const invRoot = Matrix.Invert(rootNode.getWorldMatrix());
  const localMat = new Matrix();

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const points: number[] = [];

  for (const m of meshes) {
    const positions = m.getVerticesData(VertexBuffer.PositionKind);
    if (!positions || positions.length < 3) continue;

    m.computeWorldMatrix(true);
    m.getWorldMatrix().multiplyToRef(invRoot, localMat);
    const arr = localMat.m;

    const vertCount = Math.floor(positions.length / 3);
    const stride = vertCount > maxVertsPerMesh ? Math.ceil(vertCount / maxVertsPerMesh) : 1;

    for (let vi = 0; vi < vertCount; vi += stride) {
      const i = vi * 3;
      const vx = positions[i];
      const vy = positions[i + 1];
      const vz = positions[i + 2];

      const lx = vx * arr[0] + vy * arr[4] + vz * arr[8] + arr[12];
      const ly = vx * arr[1] + vy * arr[5] + vz * arr[9] + arr[13];
      const lz = vx * arr[2] + vy * arr[6] + vz * arr[10] + arr[14];

      if (lx < minX) minX = lx;
      if (lx > maxX) maxX = lx;
      if (ly < minY) minY = ly;
      if (ly > maxY) maxY = ly;
      if (lz < minZ) minZ = lz;
      if (lz > maxZ) maxZ = lz;

      points.push(lx, ly, lz);
    }
  }

  if (points.length === 0 || !Number.isFinite(minX)) return null;
  return {
    points,
    bounds: { minX, maxX, minY, maxY, minZ, maxZ },
  };
}

/**
 * Measures the local-space bounding box of a module root (independent of world position/rotation).
 */
export function measureNodeLocalBounds(
  rootNode: TransformNode | Mesh,
  service?: any
): LocalBounds3D | null {
  const sampled = sampleRootLocalVertices(rootNode, service, 4000);
  return sampled ? sampled.bounds : null;
}

/**
 * Geometrically detects & snaps every declared socket directly onto the actual outer end-face
 * of the module's mesh geometry (dead-center on that arm's cross-section, zero floating sockets!).
 */
export function alignSocketsToGeometry(
  moduleRoot: TransformNode | Mesh,
  declaredSockets: ModularSocketSpec[],
  heroDNA?: HeroAssetDNA | null,
  service?: any
): ModularSocketSpec[] {
  const sampled = sampleRootLocalVertices(moduleRoot, service, 8000);
  if (!sampled) return declaredSockets.map((s) => ({ ...s, position: [...s.position] as [number, number, number] }));

  const { points, bounds } = sampled;
  const spanX = Math.max(0.1, bounds.maxX - bounds.minX);
  const spanZ = Math.max(0.1, bounds.maxZ - bounds.minZ);
  const heroThick = heroDNA ? Math.min(heroDNA.gridPitch.x, heroDNA.gridPitch.z) : 0.6;
  const bandDepthX = Math.max(0.06, Math.min(0.32, Math.min(spanX * 0.12, heroThick * 0.45)));
  const bandDepthZ = Math.max(0.06, Math.min(0.32, Math.min(spanZ * 0.12, heroThick * 0.45)));
  const baseY = round3(Math.max(0, bounds.minY));

  return declaredSockets.map((sock) => {
    if (sock.direction === '+Y' || sock.direction === '-Y') {
      return { ...sock, position: [...sock.position] as [number, number, number] };
    }

    let capMinCross = Infinity;
    let capMaxCross = -Infinity;
    let capMinY = Infinity;
    let capMaxY = -Infinity;
    let hitCount = 0;

    for (let i = 0; i < points.length; i += 3) {
      const lx = points[i];
      const ly = points[i + 1];
      const lz = points[i + 2];

      let inCap = false;
      let crossVal = 0;

      if (sock.direction === '-X' && lx <= bounds.minX + bandDepthX) {
        inCap = true;
        crossVal = lz;
      } else if (sock.direction === '+X' && lx >= bounds.maxX - bandDepthX) {
        inCap = true;
        crossVal = lz;
      } else if (sock.direction === '-Z' && lz <= bounds.minZ + bandDepthZ) {
        inCap = true;
        crossVal = lx;
      } else if (sock.direction === '+Z' && lz >= bounds.maxZ - bandDepthZ) {
        inCap = true;
        crossVal = lx;
      }

      if (!inCap) continue;
      hitCount += 1;
      if (crossVal < capMinCross) capMinCross = crossVal;
      if (crossVal > capMaxCross) capMaxCross = crossVal;
      if (ly < capMinY) capMinY = ly;
      if (ly > capMaxY) capMaxY = ly;
    }

    if (hitCount < 3 || !Number.isFinite(capMinCross)) {
      return { ...sock, position: [...sock.position] as [number, number, number] };
    }

    const capCenterCross = round3((capMinCross + capMaxCross) / 2);
    const capWidth = round3(Math.max(0.15, capMaxCross - capMinCross));
    const capHeight = round3(Math.max(0.2, capMaxY - capMinY));

    let pos: [number, number, number];
    if (sock.direction === '-X') {
      pos = [round3(bounds.minX), baseY, capCenterCross];
    } else if (sock.direction === '+X') {
      pos = [round3(bounds.maxX), baseY, capCenterCross];
    } else if (sock.direction === '-Z') {
      pos = [capCenterCross, baseY, round3(bounds.minZ)];
    } else {
      pos = [capCenterCross, baseY, round3(bounds.maxZ)];
    }

    return {
      ...sock,
      position: pos,
      width: capWidth,
      height: capHeight,
    };
  });
}

/**
 * Attaches (or replaces) standardized `Socket_*` TransformNode children onto a module or Hero root.
 * Each socket TransformNode is exportable in GLB and carries `metadata.modularSocket`.
 */
export function attachSocketNodes(
  scene: Scene,
  moduleRoot: TransformNode | Mesh,
  sockets: ModularSocketSpec[]
): TransformNode[] {
  // Dispose previous modular socket nodes under this root
  for (const child of moduleRoot.getChildTransformNodes(false)) {
    if ((child as any).metadata?.isModularSocket || child.name.startsWith('Socket_')) {
      child.dispose(false, false);
    }
  }

  const created: TransformNode[] = [];
  for (const spec of sockets) {
    const safeName = spec.name.startsWith('Socket_') ? spec.name : `Socket_${spec.name}`;
    const tn = new TransformNode(safeName, scene);
    tn.parent = moduleRoot;
    tn.position.set(spec.position[0], spec.position[1], spec.position[2]);
    tn.rotation.copyFrom(directionToEulerRotation(spec.direction));
    tn.metadata = {
      isModularSocket: true,
      modularSocket: { ...spec, name: safeName },
    };
    tn.computeWorldMatrix(true);
    created.push(tn);
  }
  return created;
}

/**
 * Reads back any attached `ModularSocketSpec` metadata (or infers from `Socket_*` TransformNodes) on a module root.
 */
export function readSocketNodes(moduleRoot: TransformNode | Mesh): ModularSocketSpec[] {
  const result: ModularSocketSpec[] = [];
  for (const child of moduleRoot.getChildTransformNodes(false)) {
    const meta = (child as any).metadata;
    if (meta?.isModularSocket && meta.modularSocket) {
      result.push({
        ...meta.modularSocket,
        position: [round3(child.position.x), round3(child.position.y), round3(child.position.z)],
      });
    } else if (child.name.startsWith('Socket_')) {
      const lower = child.name.toLowerCase();
      let dir: ModularSocketDirection = '+X';
      if (lower.includes('west')) dir = '-X';
      else if (lower.includes('east')) dir = '+X';
      else if (lower.includes('north')) dir = '+Z';
      else if (lower.includes('south')) dir = '-Z';
      result.push({
        name: child.name,
        direction: dir,
        position: [round3(child.position.x), round3(child.position.y), round3(child.position.z)],
        profile: 'kit_connector',
        width: 0.6,
        height: 3.0,
      });
    }
  }
  return result;
}

/**
 * Measures the visible mesh bounds under a root node in world space.
 */
export function measureNodeWorldBounds(
  rootNode: TransformNode | Mesh,
  service?: any
): { min: Vector3; max: Vector3; size: [number, number, number] } | null {
  const meshes = collectVisibleMeshes(rootNode, service);
  if (meshes.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const m of meshes) {
    m.computeWorldMatrix(true);
    m.refreshBoundingInfo(true, true);
    const bb = m.getBoundingInfo().boundingBox;
    if (bb.minimumWorld.x < minX) minX = bb.minimumWorld.x;
    if (bb.minimumWorld.y < minY) minY = bb.minimumWorld.y;
    if (bb.minimumWorld.z < minZ) minZ = bb.minimumWorld.z;
    if (bb.maximumWorld.x > maxX) maxX = bb.maximumWorld.x;
    if (bb.maximumWorld.y > maxY) maxY = bb.maximumWorld.y;
    if (bb.maximumWorld.z > maxZ) maxZ = bb.maximumWorld.z;
  }

  if (!Number.isFinite(minX)) return null;
  return {
    min: new Vector3(minX, minY, minZ),
    max: new Vector3(maxX, maxY, maxZ),
    size: [
      Math.max(0.05, round3(maxX - minX)),
      Math.max(0.05, round3(maxY - minY)),
      Math.max(0.05, round3(maxZ - minZ)),
    ],
  };
}

/**
 * Validates that a generated module respects its expected dimensions and reaches its declared socket planes
 * in local space (rotation-invariant so Live Snap Test rotations never cause false warnings).
 */
export function validateModuleSeams(
  moduleRoot: TransformNode | Mesh,
  slot: ModularKitSlot,
  heroDNA: HeroAssetDNA,
  service?: any
): SeamValidationResult {
  const local = measureNodeLocalBounds(moduleRoot, service);
  if (!local) {
    return {
      ok: false,
      actualSize: slot.targetSize,
      warnings: ['Module has no measurable geometry.'],
    };
  }

  const actualW = Math.max(0.05, round3(local.maxX - local.minX));
  const actualH = Math.max(0.05, round3(local.maxY - local.minY));
  const actualD = Math.max(0.05, round3(local.maxZ - local.minZ));

  const warnings: string[] = [];
  const expectedW = round3(slot.targetSize[0]);
  const expectedH = round3(slot.targetSize[1]);
  const expectedD = round3(slot.targetSize[2]);

  const tolW = Math.max(0.25, expectedW * 0.22);
  const tolH = Math.max(0.2, expectedH * 0.18);
  const tolD = Math.max(0.25, expectedD * 0.22);

  if (Math.abs(actualW - expectedW) > tolW) {
    warnings.push(`Width ${actualW}m differs from target ${expectedW}m.`);
  }
  if (slot.moduleType !== 'damaged_variant' && Math.abs(actualH - expectedH) > tolH) {
    warnings.push(`Height ${actualH}m differs from target ${expectedH}m.`);
  }
  if (Math.abs(actualD - expectedD) > tolD) {
    warnings.push(`Depth ${actualD}m differs from target ${expectedD}m.`);
  }

  const seamTol = Math.max(0.18, Math.min(heroDNA.gridPitch.x, heroDNA.gridPitch.z) * 0.15);

  for (const sock of slot.sockets) {
    if (sock.direction === '+X' && Math.abs(local.maxX - sock.position[0]) > seamTol) {
      warnings.push(`${sock.name} (+X) seam gap/overshoot: mesh ends at ${round3(local.maxX)}m vs socket ${sock.position[0]}m.`);
    } else if (sock.direction === '-X' && Math.abs(local.minX - sock.position[0]) > seamTol) {
      warnings.push(`${sock.name} (-X) seam gap/overshoot: mesh ends at ${round3(local.minX)}m vs socket ${sock.position[0]}m.`);
    } else if (sock.direction === '+Z' && Math.abs(local.maxZ - sock.position[2]) > seamTol) {
      warnings.push(`${sock.name} (+Z) seam gap/overshoot: mesh ends at ${round3(local.maxZ)}m vs socket ${sock.position[2]}m.`);
    } else if (sock.direction === '-Z' && Math.abs(local.minZ - sock.position[2]) > seamTol) {
      warnings.push(`${sock.name} (-Z) seam gap/overshoot: mesh ends at ${round3(local.minZ)}m vs socket ${sock.position[2]}m.`);
    }
  }

  return {
    ok: warnings.length === 0,
    actualSize: [actualW, actualH, actualD],
    warnings,
  };
}

/**
 * Grounds and optionally fits a module root's child geometry to match its target grid dimensions,
 * then re-aligns its sockets flush to the fitted geometry.
 */
export function autoFitModuleToGrid(
  moduleRoot: TransformNode,
  slot: ModularKitSlot,
  service?: any
): [number, number, number] {
  const local = measureNodeLocalBounds(moduleRoot, service);
  if (!local) return slot.targetSize;

  const actualW = Math.max(0.05, local.maxX - local.minX);
  const actualH = Math.max(0.05, local.maxY - local.minY);
  const actualD = Math.max(0.05, local.maxZ - local.minZ);
  const [targetW, targetH, targetD] = slot.targetSize;

  const scaleX = targetW / actualW;
  const scaleY = slot.moduleType === 'damaged_variant' ? 1 : targetH / actualH;
  const scaleZ = targetD / actualD;

  for (const child of moduleRoot.getChildren(undefined, true)) {
    if ((child as any).metadata?.isModularSocket || child.name.startsWith('Socket_')) continue;
    if (child instanceof Mesh || child instanceof TransformNode) {
      child.scaling.x *= scaleX;
      child.scaling.y *= scaleY;
      child.scaling.z *= scaleZ;
      child.position.x *= scaleX;
      child.position.y *= scaleY;
      child.position.z *= scaleZ;
      child.computeWorldMatrix(true);
    }
  }

  const after = measureNodeLocalBounds(moduleRoot, service);
  if (after) {
    const isAsymmetric =
      slot.moduleType === 'corner_outer_90' ||
      slot.moduleType === 'corner_inner_90' ||
      slot.moduleType === 't_junction' ||
      slot.moduleType === 'end_cap';
    const offsetX = isAsymmetric ? 0 : (after.minX + after.maxX) / 2;
    const offsetY = after.minY;
    const offsetZ = isAsymmetric ? 0 : (after.minZ + after.maxZ) / 2;
    for (const child of moduleRoot.getChildren(undefined, true)) {
      if ((child as any).metadata?.isModularSocket || child.name.startsWith('Socket_')) continue;
      if (child instanceof Mesh || child instanceof TransformNode) {
        child.position.x -= offsetX;
        child.position.y -= offsetY;
        child.position.z -= offsetZ;
        child.computeWorldMatrix(true);
      }
    }
    return [
      Math.max(0.05, round3(after.maxX - after.minX)),
      Math.max(0.05, round3(after.maxY - after.minY)),
      Math.max(0.05, round3(after.maxZ - after.minZ)),
    ];
  }

  return slot.targetSize;
}

/**
 * Arranges Hero + generated kit modules in an aligned, non-overlapping gallery grid on Y = 0.
 */
export function applyKitGridLayout(
  entries: SnapAssemblyEntry[],
  gridPitch: ModularGridPitch,
  padding: number = 1.0,
  origin: [number, number] = [0, 0]
): void {
  if (entries.length === 0) return;

  const cellStepX = Math.max(gridPitch.x, gridPitch.z) + Math.max(0.5, padding);
  const cellStepZ = Math.max(gridPitch.x, gridPitch.z) + Math.max(0.5, padding);
  const cols = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(entries.length))));

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const col = i % cols;
    const row = Math.floor(i / cols);

    entry.rootNode.rotationQuaternion = null;
    entry.rootNode.rotation.set(0, 0, 0);
    entry.rootNode.position.set(
      round3(origin[0] + col * cellStepX),
      0,
      round3(origin[1] + row * cellStepZ)
    );
    entry.rootNode.computeWorldMatrix(true);
    for (const tn of entry.rootNode.getChildTransformNodes(false)) {
      tn.computeWorldMatrix(true);
    }
    for (const m of entry.rootNode.getChildMeshes(false)) {
      m.computeWorldMatrix(true);
    }
  }
}

interface OpenWorldSocket {
  ownerId: string;
  socketName: string;
  profile: string;
  worldPos: [number, number, number];
  worldDir: ModularSocketDirection;
}

interface Box2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function computeRotatedWorldBox2D(
  local: LocalBounds3D,
  rootX: number,
  rootZ: number,
  qTurns: number
): Box2D {
  const corners: Array<[number, number, number]> = [
    [local.minX, 0, local.minZ],
    [local.maxX, 0, local.minZ],
    [local.maxX, 0, local.maxZ],
    [local.minX, 0, local.maxZ],
  ];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const c of corners) {
    const r = rotateLocalPointY(c, qTurns);
    const wx = rootX + r[0];
    const wz = rootZ + r[2];
    if (wx < minX) minX = wx;
    if (wx > maxX) maxX = wx;
    if (wz < minZ) minZ = wz;
    if (wz > maxZ) maxZ = wz;
  }
  return { minX, maxX, minZ, maxZ };
}

function boxesOverlapInterior(a: Box2D, b: Box2D, seamMargin: number = 0.14): boolean {
  const overlapX = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const overlapZ = Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ);
  return overlapX > seamMargin && overlapZ > seamMargin;
}

/**
 * 1-Click Live Snap Assembly Test:
 * Welds Hero + generated modules directly Socket-to-Socket with exact 90° Y rotations
 * and real 2D bounding-box collision checks so paired sockets join flush with zero overlap.
 */
export function applyLiveSnapAssembly(
  entries: SnapAssemblyEntry[],
  gridPitch: ModularGridPitch,
  origin: [number, number] = [0, 0],
  service?: any
): SnapAssemblyResult {
  const placedIds: string[] = [];
  const unplacedIds: string[] = [];
  const snappedSocketKeys = new Set<string>();

  if (entries.length === 0) {
    return { placedIds, snappedSocketKeys, unplacedIds };
  }

  // Measure every entry's local bounding box once before moving anything
  const localBoxMap = new Map<string, LocalBounds3D>();
  const halfDefaultX = gridPitch.x / 2;
  const halfDefaultZ = gridPitch.z / 2;
  for (const e of entries) {
    const measured = measureNodeLocalBounds(e.rootNode, service);
    localBoxMap.set(
      e.id,
      measured || {
        minX: -halfDefaultX,
        maxX: halfDefaultX,
        minY: 0,
        maxY: gridPitch.y,
        minZ: -halfDefaultZ,
        maxZ: halfDefaultZ,
      }
    );
  }

  // Hero (or first entry) anchors at origin with rotation 0
  const anchor = entries.find((e) => e.isHero) || entries[0];
  anchor.rootNode.rotationQuaternion = null;
  anchor.rootNode.rotation.set(0, 0, 0);
  anchor.rootNode.position.set(origin[0], 0, origin[1]);
  anchor.rootNode.computeWorldMatrix(true);
  for (const tn of anchor.rootNode.getChildTransformNodes(false)) tn.computeWorldMatrix(true);
  for (const m of anchor.rootNode.getChildMeshes(false)) m.computeWorldMatrix(true);
  placedIds.push(anchor.id);

  const placedBoxes: Box2D[] = [
    computeRotatedWorldBox2D(localBoxMap.get(anchor.id)!, origin[0], origin[1], 0),
  ];

  const openSockets: OpenWorldSocket[] = anchor.sockets
    .filter((s) => s.direction !== '+Y' && s.direction !== '-Y')
    .map((s) => ({
      ownerId: anchor.id,
      socketName: s.name,
      profile: s.profile,
      worldPos: [
        round3(origin[0] + s.position[0]),
        round3(s.position[1]),
        round3(origin[1] + s.position[2]),
      ],
      worldDir: s.direction,
    }));

  // Order remaining modules: multi-socket pieces first (more open branches), single-socket caps last
  const remaining = entries
    .filter((e) => e.id !== anchor.id)
    .sort((a, b) => {
      const aCount = a.sockets.filter((s) => s.direction !== '+Y' && s.direction !== '-Y').length;
      const bCount = b.sockets.filter((s) => s.direction !== '+Y' && s.direction !== '-Y').length;
      return bCount - aCount;
    });

  for (const candidate of remaining) {
    const candidateHorizSockets = candidate.sockets.filter(
      (s) => s.direction !== '+Y' && s.direction !== '-Y'
    );
    const candLocal = localBoxMap.get(candidate.id)!;

    let placed = false;

    for (let oi = 0; oi < openSockets.length && !placed; oi += 1) {
      const target = openSockets[oi];
      const desiredCandidateDir = oppositeDirection(target.worldDir);

      // Prefer matching profile first, then any horizontal socket
      const sortedCandidateSockets = [...candidateHorizSockets].sort((a, b) => {
        const aMatch = a.profile === target.profile ? 0 : 1;
        const bMatch = b.profile === target.profile ? 0 : 1;
        return aMatch - bMatch;
      });

      for (const cSock of sortedCandidateSockets) {
        const qTurns = computeQuarterTurnsY(cSock.direction, desiredCandidateDir);
        if (qTurns === null) continue;

        const rotOffset = rotateLocalPointY(cSock.position, qTurns);
        const rootX = round3(target.worldPos[0] - rotOffset[0]);
        const rootY = round3(target.worldPos[1] - rotOffset[1]);
        const rootZ = round3(target.worldPos[2] - rotOffset[2]);

        // True 2D AABB overlap check so touching seam faces are allowed while solid collisions are rejected
        const candWorldBox = computeRotatedWorldBox2D(candLocal, rootX, rootZ, qTurns);
        const collides = placedBoxes.some((pb) => boxesOverlapInterior(candWorldBox, pb, 0.16));
        if (collides) continue;

        // Place candidate module welded flush at the socket
        candidate.rootNode.rotationQuaternion = null;
        candidate.rootNode.rotation.set(0, qTurns * (Math.PI / 2), 0);
        candidate.rootNode.position.set(rootX, Math.max(0, rootY), rootZ);
        candidate.rootNode.computeWorldMatrix(true);
        for (const tn of candidate.rootNode.getChildTransformNodes(false)) {
          tn.computeWorldMatrix(true);
        }
        for (const m of candidate.rootNode.getChildMeshes(false)) {
          m.computeWorldMatrix(true);
        }

        placedBoxes.push(candWorldBox);
        placedIds.push(candidate.id);
        snappedSocketKeys.add(`${target.ownerId}::${target.socketName}`);
        snappedSocketKeys.add(`${candidate.id}::${cSock.name}`);

        // Consume target socket and expose candidate's remaining open sockets
        openSockets.splice(oi, 1);
        for (const otherSock of candidateHorizSockets) {
          if (otherSock.name === cSock.name) continue;
          const otherRotOffset = rotateLocalPointY(otherSock.position, qTurns);
          openSockets.push({
            ownerId: candidate.id,
            socketName: otherSock.name,
            profile: otherSock.profile,
            worldPos: [
              round3(rootX + otherRotOffset[0]),
              round3(Math.max(0, rootY) + otherRotOffset[1]),
              round3(rootZ + otherRotOffset[2]),
            ],
            worldDir: rotateDirectionY(otherSock.direction, qTurns),
          });
        }

        placed = true;
        break;
      }
    }

    if (!placed) {
      unplacedIds.push(candidate.id);
    }
  }

  // Park any unplaced modules cleanly off to the side so nothing overlaps
  if (unplacedIds.length > 0) {
    const maxZ = placedBoxes.reduce((acc, b) => Math.max(acc, b.maxZ), origin[1]);
    const step = Math.max(gridPitch.x, gridPitch.z) + 1.2;
    unplacedIds.forEach((id, idx) => {
      const entry = entries.find((e) => e.id === id);
      if (!entry) return;
      entry.rootNode.rotationQuaternion = null;
      entry.rootNode.rotation.set(0, 0, 0);
      entry.rootNode.position.set(round3(origin[0] + idx * step), 0, round3(maxZ + step));
      entry.rootNode.computeWorldMatrix(true);
    });
  }

  return { placedIds, snappedSocketKeys, unplacedIds };
}

/**
 * Renders lightweight, non-pickable 3D Socket Overlays (directional arrows + connector profile frames)
 * in the Babylon.js viewport. Marked with `metadata.isEditorHelper = true` so they are never exported.
 */
export class SocketOverlayManager {
  private overlayRoot: TransformNode | null = null;
  private openMat: StandardMaterial | null = null;
  private snappedMat: StandardMaterial | null = null;
  private warningMat: StandardMaterial | null = null;

  public refresh(
    scene: Scene,
    entries: Array<{
      id: string;
      rootNode: TransformNode | Mesh;
      sockets: ModularSocketSpec[];
      hasWarnings?: boolean;
    }>,
    visible: boolean,
    snappedSocketKeys: ReadonlySet<string> = new Set()
  ): void {
    this.dispose();
    if (!visible || !scene || entries.length === 0) return;

    this.overlayRoot = new TransformNode('__ModularKitSocketOverlays__', scene);
    this.overlayRoot.metadata = { isEditorHelper: true, isModularSocketOverlay: true };

    const makeMat = (name: string, hex: string, alpha: number): StandardMaterial => {
      const mat = new StandardMaterial(name, scene);
      const col = Color3.FromHexString(hex);
      mat.emissiveColor = col;
      mat.diffuseColor = col;
      mat.disableLighting = true;
      mat.alpha = alpha;
      mat.backFaceCulling = false;
      return mat;
    };

    this.openMat = makeMat('__ModularSocketOpenMat__', '#38bdf8', 0.85);
    this.snappedMat = makeMat('__ModularSocketSnappedMat__', '#22c55e', 0.9);
    this.warningMat = makeMat('__ModularSocketWarnMat__', '#f59e0b', 0.9);

    for (const entry of entries) {
      if (!entry.rootNode || entry.rootNode.isDisposed()) continue;
      entry.rootNode.computeWorldMatrix(true);
      const worldMat = entry.rootNode.getWorldMatrix();

      for (const sock of entry.sockets) {
        const key = `${entry.id}::${sock.name}`;
        const isSnapped = snappedSocketKeys.has(key);
        const mat = isSnapped ? this.snappedMat : entry.hasWarnings ? this.warningMat : this.openMat;

        const holder = new TransformNode(`__SocketOverlay_${entry.id}_${sock.name}`, scene);
        holder.parent = this.overlayRoot;
        holder.metadata = { isEditorHelper: true, isModularSocketOverlay: true };

        const localPos = new Vector3(sock.position[0], sock.position[1], sock.position[2]);
        const worldPos = Vector3.TransformCoordinates(localPos, worldMat);
        const localDir = directionToNormal(sock.direction);
        const worldDir = Vector3.TransformNormal(localDir, worldMat).normalize();

        const midY = Math.max(0.25, sock.height * 0.5);
        holder.position.set(worldPos.x, worldPos.y + midY, worldPos.z);
        holder.lookAt(holder.position.add(worldDir));

        // 1. Outward arrow shaft + cone head along local +Z
        const shaft = MeshBuilder.CreateCylinder(
          `__SockShaft_${entry.id}_${sock.name}`,
          { height: 0.36, diameter: 0.045, tessellation: 8 },
          scene
        );
        shaft.parent = holder;
        shaft.rotation.x = Math.PI / 2;
        shaft.position.z = 0.2;
        shaft.material = mat;
        shaft.isPickable = false;
        shaft.metadata = { isEditorHelper: true, isModularSocketOverlay: true };

        const head = MeshBuilder.CreateCylinder(
          `__SockHead_${entry.id}_${sock.name}`,
          { height: 0.18, diameterTop: 0, diameterBottom: 0.14, tessellation: 8 },
          scene
        );
        head.parent = holder;
        head.rotation.x = Math.PI / 2;
        head.position.z = 0.44;
        head.material = mat;
        head.isPickable = false;
        head.metadata = { isEditorHelper: true, isModularSocketOverlay: true };

        // 2. Connector profile frame outline (width x height) on the seam plane
        const hw = Math.max(0.15, sock.width * 0.5);
        const hh = Math.max(0.15, sock.height * 0.5);
        const frame = MeshBuilder.CreateLines(
          `__SockFrame_${entry.id}_${sock.name}`,
          {
            points: [
              new Vector3(-hw, -hh, 0.01),
              new Vector3(hw, -hh, 0.01),
              new Vector3(hw, hh, 0.01),
              new Vector3(-hw, hh, 0.01),
              new Vector3(-hw, -hh, 0.01),
            ],
          },
          scene
        );
        frame.parent = holder;
        frame.color = isSnapped
          ? Color3.FromHexString('#22c55e')
          : entry.hasWarnings
          ? Color3.FromHexString('#f59e0b')
          : Color3.FromHexString('#38bdf8');
        frame.isPickable = false;
        frame.metadata = { isEditorHelper: true, isModularSocketOverlay: true };
      }
    }
  }

  public dispose(): void {
    if (this.overlayRoot && !this.overlayRoot.isDisposed()) {
      this.overlayRoot.dispose(false, true);
    }
    this.overlayRoot = null;
    this.openMat?.dispose(false, true);
    this.snappedMat?.dispose(false, true);
    this.warningMat?.dispose(false, true);
    this.openMat = null;
    this.snappedMat = null;
    this.warningMat = null;
  }
}
