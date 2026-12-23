import {
  Curve3,
  Material,
  Matrix,
  Mesh,
  MeshBuilder,
  Quaternion,
  Ray,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import * as earcutModule from 'earcut';
const earcut: any = (earcutModule as any).default || earcutModule;
import { buildMoldingMesh, buildWallMesh } from '../../geometry/architecture';
import {
  captureMeshSnapshot,
  computeBeveledSnapshot,
  restoreMeshSnapshot,
} from '../../geometry/bevelModifier';
import {
  applyStandProudOffset,
  buildTaperedSweepVertexData,
  computeParallelTransportFrames,
  StandProudOptions,
  TaperedSweepStationInput,
} from '../../geometry/organicGeometry';
import { createRoundedBoxMesh } from '../../geometry/roundedBox';
import { ToolExecutionContext } from '../ToolExecutionContext';
import {
  ScriptWarningFn,
  validateOptions,
  weldNormalPair,
} from './babylonScriptValidation';

function seededRand(seed: number): () => number {
  let s = (Math.floor(seed) || 1337) >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function applyPosition(
  mesh: Mesh,
  pos?: [number, number, number] | { x: number; y: number; z: number } | Vector3,
  yOffset: number = 0
): void {
  if (!pos) return;
  if (pos instanceof Vector3) {
    mesh.position.set(pos.x, pos.y + yOffset, pos.z);
  } else if (Array.isArray(pos)) {
    mesh.position.set(Number(pos[0]) || 0, (Number(pos[1]) || 0) + yOffset, Number(pos[2]) || 0);
  } else {
    mesh.position.set(Number(pos.x) || 0, (Number(pos.y) || 0) + yOffset, Number(pos.z) || 0);
  }
}

function toVec3(pt: any): Vector3 {
  if (pt instanceof Vector3) return pt.clone();
  if (Array.isArray(pt)) return new Vector3(Number(pt[0]) || 0, Number(pt[1]) || 0, Number(pt[2]) || 0);
  return new Vector3(Number(pt?.x) || 0, Number(pt?.y) || 0, Number(pt?.z) || 0);
}

function to2DPair(pt: any): [number, number] {
  if (pt instanceof Vector3) return [pt.x, pt.z !== 0 || pt.y === 0 ? pt.z : pt.y];
  if (Array.isArray(pt)) return [Number(pt[0]) || 0, Number(pt[1]) || 0];
  return [Number(pt?.x) || 0, Number(pt?.z ?? pt?.y) || 0];
}

function toXYPair(pt: any): [number, number] {
  if (pt instanceof Vector3) return [pt.x, pt.y];
  if (Array.isArray(pt)) return [Number(pt[0]) || 0, Number(pt[1]) || 0];
  return [Number(pt?.x) || 0, Number(pt?.y ?? pt?.z) || 0];
}

function toXZVec3(pt: any): Vector3 {
  const [u, v] = to2DPair(pt);
  return new Vector3(u, 0, v);
}

function stripClosingDuplicate2D(pts: Array<[number, number]>): Array<[number, number]> {
  const clean: Array<[number, number]> = [];
  for (const p of pts) {
    if (clean.length === 0) {
      clean.push(p);
    } else {
      const prev = clean[clean.length - 1];
      if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 1e-6) {
        clean.push(p);
      }
    }
  }
  while (
    clean.length > 2 &&
    Math.hypot(clean[clean.length - 1][0] - clean[0][0], clean[clean.length - 1][1] - clean[0][1]) <= 1e-6
  ) {
    clean.pop();
  }
  return clean;
}

function polygonSignedArea2D(pts: Array<[number, number]>): number {
  let area = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % n];
    area += x0 * y1 - x1 * y0;
  }
  return area * 0.5;
}

/**
 * Computes a mitered inward offset for a counter-clockwise 2D polygon.
 * Falls back to radial centroid inset if the polygon is too small or self-collapses.
 */
function insetPolygon2D(ccwPts: Array<[number, number]>, amount: number): Array<[number, number]> {
  const n = ccwPts.length;
  if (n < 3 || amount <= 1e-6) return ccwPts.map((p) => [p[0], p[1]]);

  const inset: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const prev = ccwPts[(i - 1 + n) % n];
    const curr = ccwPts[i];
    const next = ccwPts[(i + 1) % n];

    let e1x = curr[0] - prev[0];
    let e1y = curr[1] - prev[1];
    const l1 = Math.hypot(e1x, e1y) || 1;
    e1x /= l1;
    e1y /= l1;

    let e2x = next[0] - curr[0];
    let e2y = next[1] - curr[1];
    const l2 = Math.hypot(e2x, e2y) || 1;
    e2x /= l2;
    e2y /= l2;

    // For CCW polygon, inward left-hand normal of edge (ex, ey) is (-ey, ex)
    const n1x = -e1y;
    const n1y = e1x;
    const n2x = -e2y;
    const n2y = e2x;

    let bx = n1x + n2x;
    let by = n1y + n2y;
    const blen = Math.hypot(bx, by);
    if (blen < 1e-6) {
      inset.push([curr[0] + n2x * amount, curr[1] + n2y * amount]);
    } else {
      bx /= blen;
      by /= blen;
      const dot = Math.max(0.4, bx * n2x + by * n2y);
      const miterDist = Math.min(amount * 2.2, amount / dot);
      inset.push([curr[0] + bx * miterDist, curr[1] + by * miterDist]);
    }
  }

  // Validate inset polygon did not flip orientation or invert edges
  const origArea = Math.abs(polygonSignedArea2D(ccwPts));
  const insetArea = polygonSignedArea2D(inset);
  if (insetArea > origArea * 0.05 && insetArea < origArea * 0.999) {
    return inset;
  }

  // Fallback: radial shrink toward centroid
  let cx = 0;
  let cy = 0;
  for (const [x, y] of ccwPts) {
    cx += x;
    cy += y;
  }
  cx /= n;
  cy /= n;
  return ccwPts.map(([x, y]) => {
    const dx = x - cx;
    const dy = y - cy;
    const dist = Math.hypot(dx, dy);
    const factor = dist > amount * 1.4 ? (dist - amount) / dist : 0.85;
    return [cx + dx * factor, cy + dy * factor];
  });
}

/**
 * Pushes triangle (a, b, c) oriented so Babylon's ComputeNormals cross product Cross(a - b, c - b)
 * aligns positively with outwardRef.
 */
function pushOutwardTri(
  positions: number[],
  indices: number[],
  a: number,
  b: number,
  c: number,
  outwardRef: Vector3
): void {
  const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
  const bx = positions[b * 3], by = positions[b * 3 + 1], bz = positions[b * 3 + 2];
  const cx = positions[c * 3], cy = positions[c * 3 + 1], cz = positions[c * 3 + 2];

  const abx = ax - bx, aby = ay - by, abz = az - bz;
  const cbx = cx - bx, cby = cy - by, cbz = cz - bz;
  const nx = aby * cbz - abz * cby;
  const ny = abz * cbx - abx * cbz;
  const nz = abx * cby - aby * cbx;

  const dot = nx * outwardRef.x + ny * outwardRef.y + nz * outwardRef.z;
  if (dot >= 0) {
    indices.push(a, b, c);
  } else {
    indices.push(a, c, b);
  }
}

function catmullRom1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function superellipseUnit(angle: number, squareness: number): [number, number] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  if (Math.abs(squareness - 2) < 1e-4) {
    return [c, s];
  }
  const n = Math.max(0.5, Math.min(12, squareness));
  const exp = 2 / n;
  return [
    Math.sign(c) * Math.pow(Math.abs(c), exp),
    Math.sign(s) * Math.pow(Math.abs(s), exp),
  ];
}

export interface ScriptGeometryHelperOptions {
  warn?: ScriptWarningFn;
  registerPendingMeshes?: () => Mesh[];
}

const BEVELED_BOX_KEYS = ['width', 'height', 'depth', 'size', 'radius', 'segments', 'material', 'position'] as const;
const BEVELED_BOX_ALIASES: Readonly<Record<string, string>> = {
  bevel: 'radius',
  bevelRadius: 'radius',
  bevelWidth: 'radius',
  cornerRadius: 'radius',
  fillet: 'radius',
  bevelSegments: 'segments',
  w: 'width',
  h: 'height',
  d: 'depth',
};

const BEVEL_MESH_KEYS = ['width', 'segments', 'angleThresholdDeg'] as const;
const BEVEL_MESH_ALIASES: Readonly<Record<string, string>> = {
  radius: 'width',
  bevelWidth: 'width',
  amount: 'width',
  bevelSegments: 'segments',
  angle: 'angleThresholdDeg',
};

const PLACE_RELATIVE_KEYS = ['side', 'gap', 'alignX', 'alignY', 'alignZ', 'offset'] as const;
const PLACE_RELATIVE_ALIASES: Readonly<Record<string, string>> = {
  margin: 'gap',
};

const EXTRUDE_2D_KEYS = ['holes', 'plane', 'center', 'y', 'bevel', 'material', 'position'] as const;
const EXTRUDE_2D_ALIASES: Readonly<Record<string, string>> = {
  bevelWidth: 'bevel',
  bevelSize: 'bevel',
  chamfer: 'bevel',
  centered: 'center',
};

const SWEPT_PROFILE_KEYS = [
  'smooth',
  'closed',
  'closedProfile',
  'mitered',
  'cap',
  'scale',
  'scaleStart',
  'scaleEnd',
  'material',
  'position',
] as const;
const SWEPT_PROFILE_ALIASES: Readonly<Record<string, string>> = {
  smoothPath: 'smooth',
  closedPath: 'closed',
};

const LATHE_KEYS = ['tessellation', 'arc', 'smooth', 'cap', 'closed', 'material', 'position'] as const;
const LATHE_ALIASES: Readonly<Record<string, string>> = {
  segments: 'tessellation',
  sides: 'tessellation',
};

const TUBE_KEYS = [
  'stations',
  'path',
  'radius',
  'radiusStart',
  'radiusEnd',
  'radii',
  'ellipticalRatio',
  'tessellation',
  'tubularSegments',
  'cap',
  'smooth',
  'smoothPath',
  'closed',
  'material',
  'position',
] as const;
const TUBE_ALIASES: Readonly<Record<string, string>> = {
  radialSegments: 'tessellation',
  segments: 'tessellation',
  sides: 'tessellation',
  startRadius: 'radiusStart',
  endRadius: 'radiusEnd',
  rStart: 'radiusStart',
  rEnd: 'radiusEnd',
};

const TUBE_STATION_KEYS = ['x', 'y', 'z', 'rx', 'rz', 'twist'] as const;
const TUBE_STATION_ALIASES: Readonly<Record<string, string>> = {
  r: 'rx',
  radius: 'rx',
  radiusX: 'rx',
  radiusZ: 'rz',
};

const LOFT_KEYS = ['sides', 'cap', 'smooth', 'subdivisions', 'squareness', 'material', 'position'] as const;
const LOFT_ALIASES: Readonly<Record<string, string>> = {
  tessellation: 'sides',
  segments: 'sides',
  radialSegments: 'sides',
  smoothPath: 'smooth',
};

const LOFT_RING_KEYS = ['y', 'rx', 'rz', 'offsetX', 'offsetZ', 'twist', 'tiltX', 'tiltZ', 'squareness'] as const;
const LOFT_RING_ALIASES: Readonly<Record<string, string>> = {
  r: 'rx',
  radius: 'rx',
  radiusX: 'rx',
  radiusZ: 'rz',
  x: 'offsetX',
  z: 'offsetZ',
};

const SDF_OPTS_KEYS = [
  'parts',
  'primitives',
  'symmetryX',
  'resolution',
  'smoothK',
  'subdivide',
  'smoothIterations',
  'targetTriangles',
  'color',
  'roughness',
  'metallic',
  'materialName',
  'materialPreset',
  'rootTipGradient',
  'vertexPaintRegions',
  'standProud',
  'rotationDegrees',
  'scaling',
  'material',
  'position',
] as const;
const SDF_OPTS_ALIASES: Readonly<Record<string, string>> = {
  mirrorX: 'symmetryX',
  blend: 'smoothK',
  preset: 'materialPreset',
  subdivisions: 'subdivide',
};

const SDF_PART_KEYS = [
  'shape',
  'type',
  'op',
  'blend',
  'center',
  'pos',
  'size',
  'radius',
  'endRadius',
  'thickness',
  'height',
  'rounding',
  'start',
  'end',
  'rotationDegrees',
  'color',
  'mirrorX',
  'normal',
  'offset',
] as const;
const SDF_PART_ALIASES: Readonly<Record<string, string>> = {
  position: 'center',
  r: 'radius',
  r1: 'radius',
  r2: 'endRadius',
  operation: 'op',
  smooth: 'blend',
  smoothK: 'blend',
};

const ARRAY_PATH_KEYS = ['alignToTangent', 'keepOriginal', 'merge', 'name'] as const;
const RADIAL_ARRAY_KEYS = ['center', 'startAngle', 'endAngle', 'faceOutward', 'keepOriginal', 'merge', 'name'] as const;
const GRID_ARRAY_KEYS = ['cols', 'rows', 'layers', 'spacingX', 'spacingZ', 'spacingY', 'center', 'keepOriginal', 'merge', 'name'] as const;
const SCATTER_KEYS = [
  'seed',
  'minScale',
  'maxScale',
  'randomYaw',
  'alignToNormal',
  'minDistance',
  'yOffset',
  'margin',
  'keepOriginal',
  'merge',
  'name',
] as const;
const WALL_OPENINGS_KEYS = [
  'width',
  'height',
  'thickness',
  'openings',
  'plinthHeight',
  'corniceHeight',
  'bevelRadius',
  'material',
  'position',
] as const;
const FOLIAGE_KEYS = ['radius', 'lobes', 'detail', 'seed', 'material', 'position'] as const;
const TREE_KEYS = ['style', 'height', 'bend', 'fronds', 'seed', 'trunkMat', 'foliageMat', 'position'] as const;
const TERRAIN_KEYS = ['width', 'depth', 'subdivisions', 'heightFn', 'material', 'position'] as const;
const PLACE_ON_SURFACE_KEYS = [
  'from',
  'direction',
  'side',
  'at',
  'embed',
  'alignToNormal',
  'upAxis',
  'offset',
] as const;
const PLACE_ON_SURFACE_ALIASES: Readonly<Record<string, string>> = {
  origin: 'from',
  dir: 'direction',
  face: 'side',
  depth: 'embed',
  targetPoint: 'at',
};
const HUMANOID_LANDMARKS_KEYS = [
  'height',
  'style',
  'heads',
  'shoulderWidth',
  'hipWidth',
  'armPose',
] as const;

export function createScriptGeometryHelpers(
  context: ToolExecutionContext,
  registerMesh: (m: Mesh) => Mesh,
  helperOpts: ScriptGeometryHelperOptions = {}
) {
  const warn = helperOpts.warn;

  const warnNullMesh = (fnName: string, role: string = 'mesh') => {
    warn?.(`${fnName}() received a null or disposed ${role} (no-op). Check if an upstream helper returned null.`);
  };

  const warnNullResult = (fnName: string, name?: string) => {
    warn?.(`${fnName}(${name ? `"${name}"` : ''}) returned null (mesh creation failed).`);
  };
  const resolveToolCreatedMesh = (parsed: any, fallbackName: string): Mesh | null => {
    const candidateNames = [parsed?.meshName, parsed?.resultMeshName, parsed?.name, fallbackName].filter(
      (n): n is string => typeof n === 'string' && n.trim().length > 0
    );
    for (const candidate of candidateNames) {
      const exact = context.scene.getMeshByName(candidate) as Mesh | null;
      if (exact && !exact.isDisposed()) return exact;
      const sanitized = candidate.replace(/\s+/g, '_');
      if (sanitized !== candidate) {
        const sanitizedMatch = context.scene.getMeshByName(sanitized) as Mesh | null;
        if (sanitizedMatch && !sanitizedMatch.isDisposed()) return sanitizedMatch;
      }
      const found = context.findMeshByNameOrId(candidate);
      if (found && !found.isDisposed()) return found;
    }
    return null;
  };

  const createBeveledBox = (
    name: string,
    rawOpts: {
      width?: number;
      height?: number;
      depth?: number;
      size?: number;
      radius?: number;
      segments?: number;
      material?: Material;
      position?: [number, number, number] | Vector3 | { x: number; y: number; z: number };
    } = {}
  ): Mesh => {
    const opts = validateOptions(
      `createBeveledBox("${name || 'beveled_box'}")`,
      rawOpts,
      BEVELED_BOX_KEYS,
      BEVELED_BOX_ALIASES,
      warn
    );
    const m = createRoundedBoxMesh(
      name || 'beveled_box',
      {
        width: opts.width,
        height: opts.height,
        depth: opts.depth,
        size: opts.size,
        radius: opts.radius ?? 0.04,
        segments: opts.segments ?? 3,
      },
      context.scene
    );
    if (opts.material) m.material = opts.material;
    applyPosition(m, opts.position);
    return registerMesh(m);
  };

  const bevelMesh = (
    mesh: Mesh,
    widthOrOpts:
      | number
      | { width?: number; segments?: number; angleThresholdDeg?: number } = 0.03,
    segments: number = 2
  ): Mesh => {
    if (!mesh || mesh.isDisposed()) {
      warnNullMesh('bevelMesh');
      return mesh;
    }
    const validatedObj =
      typeof widthOrOpts === 'object' && widthOrOpts !== null
        ? validateOptions('bevelMesh', widthOrOpts, BEVEL_MESH_KEYS, BEVEL_MESH_ALIASES, warn)
        : null;
    const opts = validatedObj
      ? {
          width: Math.max(0.001, Number(validatedObj.width ?? 0.03)),
          segments: Math.max(1, Math.min(4, Math.round(Number(validatedObj.segments ?? segments ?? 2)))),
          angleThresholdDeg: Number(validatedObj.angleThresholdDeg ?? 30),
        }
      : {
          width: Math.max(0.001, Number(widthOrOpts) || 0.03),
          segments: Math.max(1, Math.min(4, Math.round(Number(segments) || 2))),
          angleThresholdDeg: 30,
        };
    const baseSnap = captureMeshSnapshot(mesh);
    const { snapshot } = computeBeveledSnapshot(baseSnap, opts);
    restoreMeshSnapshot(mesh, snapshot);
    mesh.computeWorldMatrix(true);
    mesh.refreshBoundingInfo({});
    return mesh;
  };

  const groundMesh = (m: Mesh, targetY: number = 0): Mesh => {
    if (!m || m.isDisposed()) {
      warnNullMesh('groundMesh');
      return m;
    }
    m.refreshBoundingInfo({});
    m.computeWorldMatrix(true);
    m.getBoundingInfo()?.update(m.getWorldMatrix());
    const minY = m.getBoundingInfo()?.boundingBox?.minimumWorld?.y;
    if (typeof minY === 'number' && Number.isFinite(minY)) {
      m.position.y += targetY - minY;
      m.computeWorldMatrix(true);
      m.getBoundingInfo()?.update(m.getWorldMatrix());
    }
    return m;
  };

  const placeOnTop = (mesh: Mesh, targetMesh: Mesh, gap: number = 0): Mesh => {
    if (!mesh || mesh.isDisposed() || !targetMesh || targetMesh.isDisposed()) {
      warnNullMesh('placeOnTop', !mesh || mesh.isDisposed() ? 'mesh' : 'targetMesh');
      return mesh;
    }
    targetMesh.computeWorldMatrix(true);
    targetMesh.refreshBoundingInfo({});
    const targetMaxY = targetMesh.getBoundingInfo().boundingBox.maximumWorld.y;
    mesh.computeWorldMatrix(true);
    mesh.refreshBoundingInfo({});
    const meshMinY = mesh.getBoundingInfo().boundingBox.minimumWorld.y;
    if (Number.isFinite(targetMaxY) && Number.isFinite(meshMinY)) {
      mesh.position.y += targetMaxY + gap - meshMinY;
      mesh.computeWorldMatrix(true);
      mesh.getBoundingInfo()?.update(mesh.getWorldMatrix());
    }
    return mesh;
  };

  const placeRelative = (
    mesh: Mesh,
    targetMesh: Mesh,
    rawOpts: {
      side?: 'top' | 'bottom' | 'left' | 'right' | 'front' | 'back' | 'center';
      gap?: number;
      alignX?: 'min' | 'center' | 'max';
      alignY?: 'min' | 'center' | 'max';
      alignZ?: 'min' | 'center' | 'max';
      offset?: [number, number, number] | { x?: number; y?: number; z?: number } | Vector3;
    } = {}
  ): Mesh => {
    if (!mesh || mesh.isDisposed() || !targetMesh || targetMesh.isDisposed()) {
      warnNullMesh('placeRelative', !mesh || mesh.isDisposed() ? 'mesh' : 'targetMesh');
      return mesh;
    }
    const opts = validateOptions(
      'placeRelative',
      rawOpts,
      PLACE_RELATIVE_KEYS,
      PLACE_RELATIVE_ALIASES,
      warn
    );
    targetMesh.computeWorldMatrix(true);
    targetMesh.refreshBoundingInfo({});
    targetMesh.getBoundingInfo()?.update(targetMesh.getWorldMatrix());
    const tbb = targetMesh.getBoundingInfo().boundingBox;
    const tMin = tbb.minimumWorld;
    const tMax = tbb.maximumWorld;
    const tCenter = tbb.centerWorld;

    mesh.computeWorldMatrix(true);
    mesh.refreshBoundingInfo({});
    mesh.getBoundingInfo()?.update(mesh.getWorldMatrix());
    const mbb = mesh.getBoundingInfo().boundingBox;
    const mMin = mbb.minimumWorld;
    const mMax = mbb.maximumWorld;
    const mCenter = mbb.centerWorld;

    const gap = Number(opts.gap ?? 0);
    let dx = 0;
    let dy = 0;
    let dz = 0;

    const alignAxis = (
      mode: 'min' | 'center' | 'max' | undefined,
      mLo: number,
      mHi: number,
      mMid: number,
      tLo: number,
      tHi: number,
      tMid: number
    ): number => {
      if (mode === 'min') return tLo - mLo;
      if (mode === 'max') return tHi - mHi;
      if (mode === 'center') return tMid - mMid;
      return 0;
    };

    dx = alignAxis(opts.alignX, mMin.x, mMax.x, mCenter.x, tMin.x, tMax.x, tCenter.x);
    dy = alignAxis(opts.alignY, mMin.y, mMax.y, mCenter.y, tMin.y, tMax.y, tCenter.y);
    dz = alignAxis(opts.alignZ, mMin.z, mMax.z, mCenter.z, tMin.z, tMax.z, tCenter.z);

    switch (opts.side) {
      case 'top':
        dy = tMax.y + gap - mMin.y;
        break;
      case 'bottom':
        dy = tMin.y - gap - mMax.y;
        break;
      case 'right':
        dx = tMax.x + gap - mMin.x;
        break;
      case 'left':
        dx = tMin.x - gap - mMax.x;
        break;
      case 'front':
        dz = tMax.z + gap - mMin.z;
        break;
      case 'back':
        dz = tMin.z - gap - mMax.z;
        break;
      case 'center':
        if (!opts.alignX) dx = tCenter.x - mCenter.x;
        if (!opts.alignY) dy = tCenter.y - mCenter.y;
        if (!opts.alignZ) dz = tCenter.z - mCenter.z;
        break;
    }

    if (opts.offset) {
      const off = toVec3(opts.offset);
      dx += off.x;
      dy += off.y;
      dz += off.z;
    }

    mesh.position.x += dx;
    mesh.position.y += dy;
    mesh.position.z += dz;
    mesh.computeWorldMatrix(true);
    mesh.getBoundingInfo()?.update(mesh.getWorldMatrix());
    return mesh;
  };

  const mergeMeshes = (
    meshes: Array<Mesh | null | undefined>,
    name: string = 'MergedMesh',
    opts: { multiMaterial?: boolean; disposeSource?: boolean } = {}
  ): Mesh | null => {
    const valid = (Array.isArray(meshes) ? meshes : []).filter(
      (m): m is Mesh => !!m && m instanceof Mesh && !m.isDisposed() && m.getTotalVertices() > 0
    );
    if (valid.length === 0) {
      warnNullResult('mergeMeshes', name);
      return null;
    }
    if (valid.length === 1) {
      if (name) valid[0].name = name;
      return registerMesh(valid[0]);
    }

    const anyHasUV = valid.some((m) => !!m.getVerticesData(VertexBuffer.UVKind));
    const anyHasColors = valid.some((m) => !!m.getVerticesData(VertexBuffer.ColorKind));
    const uniqueMats = new Set(valid.map((m) => m.material || null));
    const useMultiMat = opts.multiMaterial !== undefined ? opts.multiMaterial : uniqueMats.size > 1;
    const disposeSource = opts.disposeSource !== false;

    for (const m of valid) {
      m.computeWorldMatrix(true);
      const vertCount = m.getTotalVertices();
      if (!m.getVerticesData(VertexBuffer.NormalKind)) {
        const pos = m.getVerticesData(VertexBuffer.PositionKind);
        const idx = m.getIndices();
        if (pos && idx) {
          const normals: number[] = [];
          VertexData.ComputeNormals(pos, idx, normals);
          m.setVerticesData(VertexBuffer.NormalKind, normals);
        }
      }
      if (anyHasUV && !m.getVerticesData(VertexBuffer.UVKind)) {
        m.setVerticesData(VertexBuffer.UVKind, new Float32Array(vertCount * 2));
      }
      if (anyHasColors && !m.getVerticesData(VertexBuffer.ColorKind)) {
        const white = new Float32Array(vertCount * 4);
        white.fill(1);
        m.setVerticesData(VertexBuffer.ColorKind, white);
      }
    }

    const merged = Mesh.MergeMeshes(valid, disposeSource, true, undefined, false, useMultiMat);
    if (!merged) {
      warnNullResult('mergeMeshes', name);
      return null;
    }
    merged.name = name || merged.name;
    return registerMesh(merged);
  };

  const mirrorMesh = (
    m: Mesh,
    axis: 'x' | 'y' | 'z' = 'x',
    newNameOrOpts?: string | { name?: string; merge?: boolean; disposeOriginal?: boolean },
    extraOpts?: { merge?: boolean; disposeOriginal?: boolean }
  ): Mesh | null => {
    if (!m || m.isDisposed()) {
      warnNullMesh('mirrorMesh');
      return null;
    }
    const ax = axis.toLowerCase();
    const opts: { name?: string; merge?: boolean; disposeOriginal?: boolean } =
      typeof newNameOrOpts === 'object' && newNameOrOpts !== null
        ? newNameOrOpts
        : { name: typeof newNameOrOpts === 'string' ? newNameOrOpts : undefined, ...(extraOpts || {}) };
    const finalName: string = opts.name || `${m.name}_mirror_${ax}`;

    m.computeWorldMatrix(true);
    const cloned = m.clone(finalName, null, true) as Mesh;
    if (!cloned) return null;
    cloned.makeGeometryUnique();

    const worldMat = m.getWorldMatrix().clone();
    const absPos = m.getAbsolutePosition().clone();
    const sx = ax === 'x' ? -1 : 1;
    const sy = ax === 'y' ? -1 : 1;
    const sz = ax === 'z' ? -1 : 1;
    const mirroredPivot = new Vector3(absPos.x * sx, absPos.y * sy, absPos.z * sz);

    const pos = cloned.getVerticesData(VertexBuffer.PositionKind);
    if (pos && pos.length >= 3) {
      const vertCount = pos.length / 3;
      const newPos = new Float32Array(pos.length);
      const tmp = new Vector3();
      const worldPt = new Vector3();
      for (let i = 0; i < vertCount; i++) {
        tmp.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
        Vector3.TransformCoordinatesToRef(tmp, worldMat, worldPt);
        newPos[i * 3] = worldPt.x * sx - mirroredPivot.x;
        newPos[i * 3 + 1] = worldPt.y * sy - mirroredPivot.y;
        newPos[i * 3 + 2] = worldPt.z * sz - mirroredPivot.z;
      }
      cloned.setVerticesData(VertexBuffer.PositionKind, newPos, true);

      // Flip triangle winding for odd reflection so outward faces remain outward
      const indices = cloned.getIndices();
      if (indices && indices.length >= 3) {
        const flipped = Array.from(indices);
        for (let i = 0; i + 2 < flipped.length; i += 3) {
          const t = flipped[i + 1];
          flipped[i + 1] = flipped[i + 2];
          flipped[i + 2] = t;
        }
        cloned.setIndices(flipped);
      }

      // Preserve crisp split normals by transforming & reflecting existing normals
      const origNormals = cloned.getVerticesData(VertexBuffer.NormalKind);
      if (origNormals && origNormals.length === pos.length) {
        const invWorld = new Matrix();
        worldMat.invertToRef(invWorld);
        const normalMat = invWorld.transpose();
        const newNormals = new Float32Array(origNormals.length);
        const nTmp = new Vector3();
        const nWorld = new Vector3();
        for (let i = 0; i < vertCount; i++) {
          nTmp.set(origNormals[i * 3], origNormals[i * 3 + 1], origNormals[i * 3 + 2]);
          Vector3.TransformNormalToRef(nTmp, normalMat, nWorld);
          nWorld.x *= sx;
          nWorld.y *= sy;
          nWorld.z *= sz;
          if (nWorld.lengthSquared() > 1e-10) nWorld.normalize();
          newNormals[i * 3] = nWorld.x;
          newNormals[i * 3 + 1] = nWorld.y;
          newNormals[i * 3 + 2] = nWorld.z;
        }
        cloned.setVerticesData(VertexBuffer.NormalKind, newNormals, true);
      } else {
        const idx = cloned.getIndices();
        if (idx) {
          const norms: number[] = [];
          VertexData.ComputeNormals(newPos, idx, norms);
          cloned.setVerticesData(VertexBuffer.NormalKind, norms, true);
        }
      }
    }

    cloned.parent = null;
    cloned.rotationQuaternion = null;
    cloned.rotation.set(0, 0, 0);
    cloned.scaling.set(1, 1, 1);
    cloned.position.copyFrom(mirroredPivot);
    cloned.computeWorldMatrix(true);
    cloned.refreshBoundingInfo({});

    if (opts.merge) {
      const merged = mergeMeshes([m, cloned], finalName, {
        disposeSource: opts.disposeOriginal !== false,
      });
      return merged;
    }

    return registerMesh(cloned);
  };

  const arrayAlongPath = (
    m: Mesh,
    points: Array<{ x: number; y: number; z: number } | [number, number, number] | Vector3>,
    rawOpts: { alignToTangent?: boolean; keepOriginal?: boolean; merge?: boolean; name?: string } = {}
  ): Mesh[] => {
    if (!m || m.isDisposed()) {
      warnNullMesh('arrayAlongPath');
      return [];
    }
    if (!Array.isArray(points) || points.length === 0) return [];
    const opts = validateOptions('arrayAlongPath', rawOpts, ARRAY_PATH_KEYS, {}, warn);
    const vecs = points.map(toVec3);
    const clones: Mesh[] = [];
    for (let i = 0; i < vecs.length; i++) {
      const c = m.clone(`${opts.name || m.name}_${i}`, null, true) as Mesh;
      if (!c) continue;
      c.position.copyFrom(vecs[i]);
      if (opts.alignToTangent && vecs.length > 1) {
        const prev = vecs[Math.max(0, i - 1)];
        const next = vecs[Math.min(vecs.length - 1, i + 1)];
        const dir = next.subtract(prev);
        if (dir.lengthSquared() > 1e-6) {
          c.rotation.y = Math.atan2(dir.x, dir.z);
        }
      }
      clones.push(c);
    }
    if (opts.keepOriginal === false && !m.isDisposed()) {
      m.dispose();
    }
    if (opts.merge && clones.length > 1) {
      const merged = mergeMeshes(clones, opts.name || `${m.name}_array`, { disposeSource: true });
      if (merged) return [merged];
    }
    return clones.map((c) => registerMesh(c));
  };

  const radialArray = (
    m: Mesh,
    count: number,
    radius: number = 1,
    rawOpts: {
      center?: [number, number, number] | { x: number; y: number; z: number } | Vector3;
      startAngle?: number;
      endAngle?: number;
      faceOutward?: boolean;
      keepOriginal?: boolean;
      merge?: boolean;
      name?: string;
    } = {}
  ): Mesh[] => {
    if (!m || m.isDisposed()) {
      warnNullMesh('radialArray');
      return [];
    }
    if (count <= 0) return [];
    const opts = validateOptions('radialArray', rawOpts, RADIAL_ARRAY_KEYS, {}, warn);
    const n = Math.max(1, Math.round(count));
    const center = opts.center ? toVec3(opts.center) : new Vector3(0, m.position.y, 0);
    const start = opts.startAngle ?? 0;
    const end = opts.endAngle ?? start + Math.PI * 2;
    const fullCircle = Math.abs(end - start - Math.PI * 2) < 1e-4;
    const clones: Mesh[] = [];

    for (let i = 0; i < n; i++) {
      const t = fullCircle ? i / n : n > 1 ? i / (n - 1) : 0;
      const angle = start + (end - start) * t;
      const c = m.clone(`${opts.name || m.name}_r${i}`, null, true) as Mesh;
      if (!c) continue;
      c.position.set(
        center.x + Math.cos(angle) * radius,
        center.y,
        center.z + Math.sin(angle) * radius
      );
      if (opts.faceOutward !== false) {
        c.rotation.y = -angle + Math.PI * 0.5;
      }
      clones.push(c);
    }

    if (opts.keepOriginal === false && !m.isDisposed()) {
      m.dispose();
    }
    if (opts.merge && clones.length > 1) {
      const merged = mergeMeshes(clones, opts.name || `${m.name}_radial`, { disposeSource: true });
      if (merged) return [merged];
    }
    return clones.map((c) => registerMesh(c));
  };

  const gridArray = (
    m: Mesh,
    rawOpts: {
      cols?: number;
      rows?: number;
      layers?: number;
      spacingX?: number;
      spacingZ?: number;
      spacingY?: number;
      center?: boolean;
      keepOriginal?: boolean;
      merge?: boolean;
      name?: string;
    } = {}
  ): Mesh[] => {
    if (!m || m.isDisposed()) {
      warnNullMesh('gridArray');
      return [];
    }
    const opts = validateOptions('gridArray', rawOpts, GRID_ARRAY_KEYS, {}, warn);
    const cols = Math.max(1, Math.round(opts.cols ?? 2));
    const rows = Math.max(1, Math.round(opts.rows ?? 2));
    const layers = Math.max(1, Math.round(opts.layers ?? 1));
    const sx = opts.spacingX ?? 1;
    const sz = opts.spacingZ ?? 1;
    const sy = opts.spacingY ?? 1;
    const ox = opts.center !== false ? -((cols - 1) * sx) * 0.5 : 0;
    const oz = opts.center !== false ? -((rows - 1) * sz) * 0.5 : 0;
    const basePos = m.position.clone();
    const clones: Mesh[] = [];

    for (let ly = 0; ly < layers; ly++) {
      for (let r = 0; r < rows; r++) {
        for (let cIdx = 0; cIdx < cols; cIdx++) {
          const clone = m.clone(`${opts.name || m.name}_${cIdx}_${r}_${ly}`, null, true) as Mesh;
          if (!clone) continue;
          clone.position.set(
            basePos.x + ox + cIdx * sx,
            basePos.y + ly * sy,
            basePos.z + oz + r * sz
          );
          clones.push(clone);
        }
      }
    }

    if (opts.keepOriginal === false && !m.isDisposed()) {
      m.dispose();
    }
    if (opts.merge && clones.length > 1) {
      const merged = mergeMeshes(clones, opts.name || `${m.name}_grid`, { disposeSource: true });
      if (merged) return [merged];
    }
    return clones.map((c) => registerMesh(c));
  };

  const scatterOnMesh = (
    proto: Mesh,
    target: Mesh,
    count: number = 10,
    rawOpts: {
      seed?: number;
      minScale?: number;
      maxScale?: number;
      randomYaw?: boolean;
      alignToNormal?: boolean;
      minDistance?: number;
      yOffset?: number;
      margin?: number;
      keepOriginal?: boolean;
      merge?: boolean;
      name?: string;
    } = {}
  ): Mesh[] => {
    if (!proto || proto.isDisposed() || !target || target.isDisposed()) {
      warnNullMesh('scatterOnMesh', !proto || proto.isDisposed() ? 'proto' : 'target');
      return [];
    }
    if (count <= 0) return [];
    const opts = validateOptions('scatterOnMesh', rawOpts, SCATTER_KEYS, {}, warn);
    target.computeWorldMatrix(true);
    target.refreshBoundingInfo({});
    target.getBoundingInfo()?.update(target.getWorldMatrix());
    const bb = target.getBoundingInfo().boundingBox;
    const margin = opts.margin ?? 0.05;
    const minX = bb.minimumWorld.x + margin;
    const maxX = bb.maximumWorld.x - margin;
    const minZ = bb.minimumWorld.z + margin;
    const maxZ = bb.maximumWorld.z - margin;
    const rayStartY = bb.maximumWorld.y + 1.0;
    const rayLength = Math.max(2.0, bb.maximumWorld.y - bb.minimumWorld.y + 3.0);
    const yOffset = opts.yOffset ?? 0;
    const minDistSq = Math.max(0, Number(opts.minDistance ?? 0)) ** 2;

    const rng = seededRand(opts.seed ?? 77);
    const minS = opts.minScale ?? 0.8;
    const maxS = opts.maxScale ?? 1.2;
    const targetCount = Math.round(count);
    const maxAttempts = Math.max(targetCount * 12, targetCount + 16);
    const placements: Array<{ point: Vector3; normal: Vector3 }> = [];

    for (let attempt = 0; attempt < maxAttempts && placements.length < targetCount; attempt++) {
      const x = minX + rng() * Math.max(0.01, maxX - minX);
      const z = minZ + rng() * Math.max(0.01, maxZ - minZ);

      if (minDistSq > 1e-8) {
        let tooClose = false;
        for (const p of placements) {
          const dx = p.point.x - x;
          const dz = p.point.z - z;
          if (dx * dx + dz * dz < minDistSq) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;
      }

      const ray = new Ray(new Vector3(x, rayStartY, z), new Vector3(0, -1, 0), rayLength);
      const pick = ray.intersectsMesh(target, false);
      if (pick && pick.hit && pick.pickedPoint) {
        const hitNormal = pick.getNormal(true, false) || new Vector3(0, 1, 0);
        if (hitNormal.y < 0) hitNormal.scaleInPlace(-1);
        if (hitNormal.lengthSquared() < 1e-6) hitNormal.set(0, 1, 0);
        else hitNormal.normalize();
        placements.push({ point: pick.pickedPoint.clone(), normal: hitNormal });
      }
    }

    // Fallback to top bounding plane if raycast missed completely (e.g. non-pickable or degenerate surface)
    while (placements.length < targetCount) {
      const x = minX + rng() * Math.max(0.01, maxX - minX);
      const z = minZ + rng() * Math.max(0.01, maxZ - minZ);
      placements.push({
        point: new Vector3(x, bb.maximumWorld.y, z),
        normal: new Vector3(0, 1, 0),
      });
    }

    proto.computeWorldMatrix(true);
    proto.refreshBoundingInfo({});
    const protoLocalMinY = proto.getBoundingInfo().boundingBox.minimum.y;
    const clones: Mesh[] = [];

    for (let i = 0; i < placements.length; i++) {
      const { point, normal } = placements[i];
      const c = proto.clone(`${opts.name || proto.name}_s${i}`, null, true) as Mesh;
      if (!c) continue;
      const s = minS + rng() * Math.max(0, maxS - minS);
      c.scaling.scaleInPlace(s);
      const yaw = opts.randomYaw !== false ? rng() * Math.PI * 2 : 0;

      if (opts.alignToNormal) {
        const up = Vector3.Up();
        const dot = Math.max(-1, Math.min(1, Vector3.Dot(up, normal)));
        let alignQ: Quaternion;
        if (dot > 0.9999) {
          alignQ = Quaternion.Identity();
        } else if (dot < -0.9999) {
          alignQ = Quaternion.RotationAxis(Vector3.Right(), Math.PI);
        } else {
          const rotAxis = Vector3.Cross(up, normal).normalize();
          alignQ = Quaternion.RotationAxis(rotAxis, Math.acos(dot));
        }
        const yawQ = Quaternion.RotationAxis(up, yaw);
        c.rotationQuaternion = alignQ.multiply(yawQ);
        const bottomOffset = Math.max(0, -protoLocalMinY * c.scaling.y) + yOffset;
        c.position.copyFrom(point.add(normal.scale(bottomOffset)));
        c.computeWorldMatrix(true);
      } else {
        c.rotationQuaternion = null;
        if (opts.randomYaw !== false) {
          c.rotation.y = yaw;
        }
        c.position.set(point.x, point.y + yOffset, point.z);
        groundMesh(c, point.y + yOffset);
      }
      clones.push(c);
    }

    if (opts.keepOriginal === false && !proto.isDisposed()) {
      proto.dispose();
    }
    if (opts.merge && clones.length > 1) {
      const merged = mergeMeshes(clones, opts.name || `${proto.name}_scattered`, { disposeSource: true });
      if (merged) return [merged];
    }
    return clones.map((c) => registerMesh(c));
  };

  const extrudeShape2D = (
    name: string,
    points2D: Array<[number, number] | { x: number; z?: number; y?: number } | Vector3>,
    height: number = 1,
    rawOpts: {
      holes?: Array<Array<[number, number] | { x: number; z?: number; y?: number } | Vector3>>;
      plane?: 'xz' | 'xy' | 'yz';
      center?: boolean;
      y?: number;
      bevel?: number;
      material?: Material;
      position?: [number, number, number] | { x: number; y: number; z: number } | Vector3;
    } = {}
  ): Mesh => {
    const opts = validateOptions(
      `extrudeShape2D("${name || 'ExtrudedShape'}")`,
      rawOpts,
      EXTRUDE_2D_KEYS,
      EXTRUDE_2D_ALIASES,
      warn
    );
    const plane = (opts.plane || 'xz').toLowerCase() as 'xz' | 'xy' | 'yz';
    const depth = Math.max(0.001, Number(height) || 1);
    const bevel = Math.max(0, Math.min(depth * 0.45, Number(opts.bevel) || 0));
    const centered = opts.center !== undefined ? !!opts.center : plane !== 'xz';
    const rawPts2D = stripClosingDuplicate2D(
      (Array.isArray(points2D) ? points2D : []).map(plane === 'xz' ? to2DPair : toXYPair)
    );
    const rawHoles = Array.isArray(opts.holes)
      ? opts.holes.map((h) => stripClosingDuplicate2D(h.map(plane === 'xz' ? to2DPair : toXYPair))).filter((h) => h.length >= 3)
      : [];

    const mapToPlane = (u: number, extrudeCoord: number, v: number): [number, number, number] => {
      if (plane === 'xy') return [u, v, extrudeCoord];
      if (plane === 'yz') return [extrudeCoord, v, u];
      return [u, extrudeCoord, v];
    };

    const eMin = centered ? -depth * 0.5 : 0;
    const eMax = centered ? depth * 0.5 : depth;
    const baseY = typeof opts.y === 'number' ? opts.y : 0;

    // Fast, genuine 45-degree chamfered extrusion for polygons without holes
    if (bevel > 1e-4 && rawPts2D.length >= 3 && rawHoles.length === 0) {
      const ccwOuter = polygonSignedArea2D(rawPts2D) >= 0 ? rawPts2D : [...rawPts2D].reverse();
      const ccwInset = insetPolygon2D(ccwOuter, bevel);
      const n = ccwOuter.length;

      const positions: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];

      const pushVert = (u: number, e: number, v: number, tu: number, tv: number): number => {
        const idx = positions.length / 3;
        const [x, y, z] = mapToPlane(u, e, v);
        positions.push(x, y, z);
        uvs.push(tu, tv);
        return idx;
      };

      const flatOuter = ccwInset.flat();
      const capTris: number[] = earcut(flatOuter, undefined, 2);

      // Compute UV bounding box for caps
      let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
      for (const [u, v] of ccwOuter) {
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
      const spanU = Math.max(1e-5, maxU - minU);
      const spanV = Math.max(1e-5, maxV - minV);

      const negAxis = new Vector3(...mapToPlane(0, -1, 0)).normalize();
      const posAxis = new Vector3(...mapToPlane(0, 1, 0)).normalize();

      // Bottom cap at eMin
      const botStart = positions.length / 3;
      for (let i = 0; i < n; i++) {
        const [u, v] = ccwInset[i];
        pushVert(u, eMin, v, (u - minU) / spanU, (v - minV) / spanV);
      }
      for (let t = 0; t + 2 < capTris.length; t += 3) {
        pushOutwardTri(
          positions,
          indices,
          botStart + capTris[t],
          botStart + capTris[t + 1],
          botStart + capTris[t + 2],
          negAxis
        );
      }

      // Top cap at eMax
      const topStart = positions.length / 3;
      for (let i = 0; i < n; i++) {
        const [u, v] = ccwInset[i];
        pushVert(u, eMax, v, (u - minU) / spanU, (v - minV) / spanV);
      }
      for (let t = 0; t + 2 < capTris.length; t += 3) {
        pushOutwardTri(
          positions,
          indices,
          topStart + capTris[t],
          topStart + capTris[t + 1],
          topStart + capTris[t + 2],
          posAxis
        );
      }

      // 3 crisp side bands: bottom 45-deg bevel, main vertical side wall, top 45-deg bevel
      const rings: Array<{ pts: Array<[number, number]>; e: number; vTex: number }> = [
        { pts: ccwInset, e: eMin, vTex: 0 },
        { pts: ccwOuter, e: eMin + bevel, vTex: bevel / depth },
        { pts: ccwOuter, e: eMax - bevel, vTex: (depth - bevel) / depth },
        { pts: ccwInset, e: eMax, vTex: 1 },
      ];

      let perimAccum = 0;
      for (let i = 0; i < n; i++) {
        const next = (i + 1) % n;
        const p0 = ccwOuter[i];
        const p1 = ccwOuter[next];
        const segLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        // For CCW polygon, outward edge normal in 2D is (dy, -dx)
        const out2x = segLen > 1e-6 ? (p1[1] - p0[1]) / segLen : 1;
        const out2y = segLen > 1e-6 ? -(p1[0] - p0[0]) / segLen : 0;

        const bandNormals: Vector3[] = [
          new Vector3(...mapToPlane(out2x, -1, out2y)).normalize(),
          new Vector3(...mapToPlane(out2x, 0, out2y)).normalize(),
          new Vector3(...mapToPlane(out2x, 1, out2y)).normalize(),
        ];

        for (let b = 0; b < 3; b++) {
          const rA = rings[b];
          const rB = rings[b + 1];
          if (Math.abs(rB.e - rA.e) < 1e-6) continue;
          const a0 = pushVert(rA.pts[i][0], rA.e, rA.pts[i][1], perimAccum, rA.vTex);
          const a1 = pushVert(rA.pts[next][0], rA.e, rA.pts[next][1], perimAccum + segLen, rA.vTex);
          const b1 = pushVert(rB.pts[next][0], rB.e, rB.pts[next][1], perimAccum + segLen, rB.vTex);
          const b0 = pushVert(rB.pts[i][0], rB.e, rB.pts[i][1], perimAccum, rB.vTex);
          pushOutwardTri(positions, indices, a0, a1, b1, bandNormals[b]);
          pushOutwardTri(positions, indices, a0, b1, b0, bandNormals[b]);
        }
        perimAccum += segLen;
      }

      const normals: number[] = [];
      VertexData.ComputeNormals(positions, indices, normals);
      const vd = new VertexData();
      vd.positions = positions;
      vd.indices = indices;
      vd.normals = normals;
      vd.uvs = uvs;

      const mesh = new Mesh(name || 'ExtrudedShape', context.scene);
      vd.applyToMesh(mesh, true);
      if (baseY !== 0) mesh.position.y += baseY;
      applyPosition(mesh, opts.position);
      if (opts.material) mesh.material = opts.material;
      return registerMesh(mesh);
    }

    // Standard extrusion (supports holes and arbitrary planes)
    const shape = rawPts2D.map(([u, v]) => new Vector3(u, 0, v));
    const holes = rawHoles.length > 0 ? rawHoles.map((h) => h.map(([u, v]) => new Vector3(u, 0, v))) : undefined;
    const mesh = MeshBuilder.ExtrudePolygon(
      name || 'ExtrudedShape',
      { shape, depth, holes, wrap: true, updatable: true },
      context.scene,
      earcut
    );

    // Babylon ExtrudePolygon extrudes along -Y from 0 to -depth. Shift vertices to [eMin, eMax] and map to plane.
    const posData = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (posData && posData.length >= 3) {
      const vertCount = posData.length / 3;
      const mapped = new Float32Array(posData.length);
      const shift = centered ? depth * 0.5 : depth;
      for (let i = 0; i < vertCount; i++) {
        const u = posData[i * 3];
        const e = posData[i * 3 + 1] + shift; // now in [eMin, eMax]
        const v = posData[i * 3 + 2];
        const [x, y, z] = mapToPlane(u, e, v);
        mapped[i * 3] = x;
        mapped[i * 3 + 1] = y;
        mapped[i * 3 + 2] = z;
      }
      mesh.setVerticesData(VertexBuffer.PositionKind, mapped, true);

      // Plane 'xy' and 'yz' perform an odd permutation of axes compared to 'xz', so flip triangle winding
      if (plane === 'xy' || plane === 'yz') {
        const idx = mesh.getIndices();
        if (idx && idx.length >= 3) {
          const flipped = Array.from(idx);
          for (let i = 0; i + 2 < flipped.length; i += 3) {
            const tmp = flipped[i + 1];
            flipped[i + 1] = flipped[i + 2];
            flipped[i + 2] = tmp;
          }
          mesh.setIndices(flipped);
        }
      }
      const finalIdx = mesh.getIndices();
      if (finalIdx) {
        const recomputedNormals: number[] = [];
        VertexData.ComputeNormals(mapped, finalIdx, recomputedNormals);
        mesh.setVerticesData(VertexBuffer.NormalKind, recomputedNormals, true);
      }
      mesh.refreshBoundingInfo({});
    }

    // Apply bevel modifier if requested alongside holes
    if (bevel > 1e-4) {
      bevelMesh(mesh, { width: bevel, segments: 1, angleThresholdDeg: 35 });
    }

    if (baseY !== 0) mesh.position.y += baseY;
    applyPosition(mesh, opts.position);
    if (opts.material) mesh.material = opts.material;
    return registerMesh(mesh);
  };

  const createWallWithOpenings = (
    name: string,
    rawOpts: {
      width?: number;
      height?: number;
      thickness?: number;
      openings?: Array<{
        type?: 'rect' | 'arch' | 'round';
        x: number;
        y: number;
        width?: number;
        w?: number;
        height?: number;
        h?: number;
        archRise?: number;
        frame?: boolean;
        frameWidth?: number;
        frameDepth?: number;
      }>;
      plinthHeight?: number;
      corniceHeight?: number;
      bevelRadius?: number;
      material?: Material;
      position?: [number, number, number] | { x: number; y: number; z: number } | Vector3;
    } = {}
  ): Mesh => {
    const opts = validateOptions(
      `createWallWithOpenings("${name || 'Wall'}")`,
      rawOpts,
      WALL_OPENINGS_KEYS,
      {},
      warn
    );
    const normalizedOpenings = Array.isArray(opts.openings)
      ? opts.openings.map((o) => ({
          type: o.type || 'rect',
          x: Number(o.x) || 0,
          y: Number(o.y) || 0,
          width: Math.max(0.05, Number(o.width ?? o.w ?? 1)),
          height: Math.max(0.05, Number(o.height ?? o.h ?? 1.2)),
          archRise: o.archRise,
          frame: o.frame,
          frameWidth: o.frameWidth,
          frameDepth: o.frameDepth,
        }))
      : [];

    const wall = buildWallMesh(context.scene, name || 'Wall', {
      width: opts.width,
      height: opts.height,
      thickness: opts.thickness,
      openings: normalizedOpenings,
      plinthHeight: opts.plinthHeight,
      corniceHeight: opts.corniceHeight,
      bevelRadius: opts.bevelRadius,
    });
    if (opts.material) wall.material = opts.material;
    applyPosition(wall, opts.position);
    return registerMesh(wall);
  };

  const createSweptProfile = (
    name: string,
    profile2D: Array<[number, number] | { x: number; y: number } | Vector3>,
    path3D: Array<[number, number, number] | { x: number; y: number; z: number } | Vector3>,
    rawOpts: {
      smooth?: boolean;
      closed?: boolean;
      closedProfile?: boolean;
      mitered?: boolean;
      cap?: number;
      scale?: number;
      scaleStart?: number;
      scaleEnd?: number;
      material?: Material;
      position?: [number, number, number] | { x: number; y: number; z: number } | Vector3;
    } = {}
  ): Mesh => {
    const opts = validateOptions(
      `createSweptProfile("${name || 'SweptProfile'}")`,
      rawOpts,
      SWEPT_PROFILE_KEYS,
      SWEPT_PROFILE_ALIASES,
      warn
    );
    const rawProfile = stripClosingDuplicate2D((Array.isArray(profile2D) ? profile2D : []).map(toXYPair));
    let path = (Array.isArray(path3D) ? path3D : []).map(toVec3);
    if (rawProfile.length < 2 || path.length < 2) {
      const fallback = MeshBuilder.CreateBox(name || 'SweptProfile', { size: 0.1 }, context.scene);
      if (opts.material) fallback.material = opts.material;
      return registerMesh(fallback);
    }

    // Mitered architectural sweep (sharp 90-deg corners for frames, cornices, baseboards)
    if (opts.mitered) {
      const scale = opts.scale ?? 1;
      const scaledProf: Array<[number, number]> = rawProfile.map(([x, y]) => [x * scale, y * scale]);
      const mesh = buildMoldingMesh(context.scene, name || 'SweptProfile', {
        path: path.map((p) => ({ x: p.x, y: p.y, z: p.z })),
        profile: 'custom',
        profilePoints: scaledProf,
        closed: !!opts.closed,
      });
      if (opts.material) mesh.material = opts.material;
      applyPosition(mesh, opts.position);
      return registerMesh(mesh);
    }

    const closedPath = !!opts.closed;
    const closedProfile = opts.closedProfile !== false;
    if (opts.smooth && path.length >= 3) {
      path = Curve3.CreateCatmullRomSpline(
        path,
        Math.max(8, Math.min(36, path.length * 4)),
        closedPath
      ).getPoints();
      if (closedPath && path.length > 2 && Vector3.Distance(path[0], path[path.length - 1]) < 1e-5) {
        path.pop();
      }
    }

    const { tangents, normals, binormals } = computeParallelTransportFrames(path, closedPath);
    const nPath = path.length;
    const nProf = rawProfile.length;
    const ccwProfile =
      closedProfile && nProf >= 3 && polygonSignedArea2D(rawProfile) < 0
        ? [...rawProfile].reverse()
        : rawProfile;

    const sStart = opts.scaleStart ?? opts.scale ?? 1;
    const sEnd = opts.scaleEnd ?? opts.scale ?? sStart;

    // Profile centroid for outward reference
    let pcx = 0;
    let pcy = 0;
    for (const [px, py] of ccwProfile) {
      pcx += px;
      pcy += py;
    }
    pcx /= nProf;
    pcy /= nProf;

    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const ringCount = closedPath ? nPath + 1 : nPath;
    const profVertsPerRing = closedProfile ? nProf + 1 : nProf;
    let accumLen = 0;

    for (let i = 0; i < ringCount; i++) {
      const pi = i % nPath;
      if (i > 0) {
        accumLen += Vector3.Distance(path[(i - 1) % nPath], path[pi]);
      }
      const t = ringCount > 1 ? i / (ringCount - 1) : 0;
      const sc = sStart + (sEnd - sStart) * t;
      const pt = path[pi];
      const nVec = normals[pi];
      const bVec = binormals[pi];

      for (let j = 0; j < profVertsPerRing; j++) {
        const [px, py] = ccwProfile[j % nProf];
        const vx = pt.x + (nVec.x * px + bVec.x * py) * sc;
        const vy = pt.y + (nVec.y * px + bVec.y * py) * sc;
        const vz = pt.z + (nVec.z * px + bVec.z * py) * sc;
        positions.push(vx, vy, vz);
        uvs.push(j / Math.max(1, profVertsPerRing - 1), accumLen);
      }
    }

    for (let i = 0; i < ringCount - 1; i++) {
      const r0 = i * profVertsPerRing;
      const r1 = (i + 1) * profVertsPerRing;
      const c0 = path[i % nPath].add(
        normals[i % nPath].scale(pcx).add(binormals[i % nPath].scale(pcy))
      );
      const c1 = path[(i + 1) % nPath].add(
        normals[(i + 1) % nPath].scale(pcx).add(binormals[(i + 1) % nPath].scale(pcy))
      );
      const midCenter = c0.add(c1).scale(0.5);

      for (let j = 0; j < profVertsPerRing - 1; j++) {
        const a = r0 + j;
        const b = r0 + j + 1;
        const c = r1 + j + 1;
        const d = r1 + j;

        const qCenter = new Vector3(
          (positions[a * 3] + positions[b * 3] + positions[c * 3] + positions[d * 3]) * 0.25,
          (positions[a * 3 + 1] + positions[b * 3 + 1] + positions[c * 3 + 1] + positions[d * 3 + 1]) * 0.25,
          (positions[a * 3 + 2] + positions[b * 3 + 2] + positions[c * 3 + 2] + positions[d * 3 + 2]) * 0.25
        );
        const outward = qCenter.subtract(midCenter);
        if (outward.lengthSquared() < 1e-10) outward.copyFrom(normals[i % nPath]);
        pushOutwardTri(positions, indices, a, b, c, outward);
        pushOutwardTri(positions, indices, a, c, d, outward);
      }
    }

    // Triangulated start & end caps for open paths with closed 2D profiles
    const capMode = opts.cap ?? Mesh.CAP_ALL;
    const capStart = !closedPath && closedProfile && nProf >= 3 && (capMode === Mesh.CAP_START || capMode === Mesh.CAP_ALL || capMode === 1 || capMode === 3);
    const capEnd = !closedPath && closedProfile && nProf >= 3 && (capMode === Mesh.CAP_END || capMode === Mesh.CAP_ALL || capMode === 2 || capMode === 3);

    if (capStart || capEnd) {
      const capTris: number[] = earcut(ccwProfile.flat(), undefined, 2);
      if (capStart) {
        const baseIdx = positions.length / 3;
        const pt = path[0];
        const nVec = normals[0];
        const bVec = binormals[0];
        const outDir = tangents[0].scale(-1);
        for (let j = 0; j < nProf; j++) {
          const [px, py] = ccwProfile[j];
          positions.push(
            pt.x + (nVec.x * px + bVec.x * py) * sStart,
            pt.y + (nVec.y * px + bVec.y * py) * sStart,
            pt.z + (nVec.z * px + bVec.z * py) * sStart
          );
          uvs.push(px, py);
        }
        for (let t = 0; t + 2 < capTris.length; t += 3) {
          pushOutwardTri(positions, indices, baseIdx + capTris[t], baseIdx + capTris[t + 1], baseIdx + capTris[t + 2], outDir);
        }
      }
      if (capEnd) {
        const last = nPath - 1;
        const baseIdx = positions.length / 3;
        const pt = path[last];
        const nVec = normals[last];
        const bVec = binormals[last];
        const outDir = tangents[last];
        for (let j = 0; j < nProf; j++) {
          const [px, py] = ccwProfile[j];
          positions.push(
            pt.x + (nVec.x * px + bVec.x * py) * sEnd,
            pt.y + (nVec.y * px + bVec.y * py) * sEnd,
            pt.z + (nVec.z * px + bVec.z * py) * sEnd
          );
          uvs.push(px, py);
        }
        for (let t = 0; t + 2 < capTris.length; t += 3) {
          pushOutwardTri(positions, indices, baseIdx + capTris[t], baseIdx + capTris[t + 1], baseIdx + capTris[t + 2], outDir);
        }
      }
    }

    const computedNormals: number[] = [];
    VertexData.ComputeNormals(positions, indices, computedNormals);

    // Weld UV-seam normals on closed profile rings (j=0 and j=nProf) and closed path ends
    if (closedProfile) {
      for (let i = 0; i < ringCount; i++) {
        const ringStart = i * profVertsPerRing;
        weldNormalPair(computedNormals, ringStart, ringStart + nProf);
      }
    }
    if (closedPath && ringCount >= 2) {
      const lastStart = (ringCount - 1) * profVertsPerRing;
      for (let j = 0; j < profVertsPerRing; j++) {
        weldNormalPair(computedNormals, j, lastStart + j);
      }
    }

    const vd = new VertexData();
    vd.positions = positions;
    vd.indices = indices;
    vd.normals = computedNormals;
    vd.uvs = uvs;

    const mesh = new Mesh(name || 'SweptProfile', context.scene);
    vd.applyToMesh(mesh, true);
    if (opts.material) mesh.material = opts.material;
    applyPosition(mesh, opts.position);
    return registerMesh(mesh);
  };

  const createArch = async (name: string, opts: Record<string, any> = {}): Promise<Mesh | null> => {
    const registry = context.aiAgent?.toolRegistry;
    if (registry) {
      const resStr = await registry.execute('modeler_create_arch', { name, ...opts }, context);
      const parsed = JSON.parse(resStr);
      const found = resolveToolCreatedMesh(parsed, name);
      if (found) {
        if (opts.material) found.material = opts.material;
        return registerMesh(found);
      }
    }
    warnNullResult('createArch', name);
    return null;
  };

  const createStairs = async (name: string, opts: Record<string, any> = {}): Promise<Mesh | null> => {
    const registry = context.aiAgent?.toolRegistry;
    if (registry) {
      const resStr = await registry.execute('modeler_create_stairs', { name, ...opts }, context);
      const parsed = JSON.parse(resStr);
      const found = resolveToolCreatedMesh(parsed, name);
      if (found) {
        if (opts.material) found.material = opts.material;
        return registerMesh(found);
      }
    }
    warnNullResult('createStairs', name);
    return null;
  };

  const createColumn = async (name: string, opts: Record<string, any> = {}): Promise<Mesh | null> => {
    const registry = context.aiAgent?.toolRegistry;
    if (registry) {
      const resStr = await registry.execute('modeler_create_column', { name, ...opts }, context);
      const parsed = JSON.parse(resStr);
      const found = resolveToolCreatedMesh(parsed, name);
      if (found) {
        if (opts.material) found.material = opts.material;
        return registerMesh(found);
      }
    }
    warnNullResult('createColumn', name);
    return null;
  };

  const createRoof = async (name: string, opts: Record<string, any> = {}): Promise<Mesh | null> => {
    const registry = context.aiAgent?.toolRegistry;
    if (registry) {
      const resStr = await registry.execute('modeler_create_roof', { name, ...opts }, context);
      const parsed = JSON.parse(resStr);
      const found = resolveToolCreatedMesh(parsed, name);
      if (found) {
        if (opts.material) found.material = opts.material;
        return registerMesh(found);
      }
    }
    warnNullResult('createRoof', name);
    return null;
  };

  const createMolding = async (name: string, opts: Record<string, any> = {}): Promise<Mesh | null> => {
    const registry = context.aiAgent?.toolRegistry;
    if (registry) {
      const resStr = await registry.execute('modeler_create_molding', { name, ...opts }, context);
      const parsed = JSON.parse(resStr);
      const found = resolveToolCreatedMesh(parsed, name);
      if (found) {
        if (opts.material) found.material = opts.material;
        return registerMesh(found);
      }
    }
    warnNullResult('createMolding', name);
    return null;
  };

  const facetExtrude = (
    mesh: Mesh,
    direction: 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' = 'top',
    distance: number = 0.25,
    faceId?: number
  ): Mesh => {
    if (!mesh || mesh.isDisposed()) {
      warnNullMesh('facetExtrude');
      return mesh;
    }
    context.service.extrudeFacet(mesh, { direction, faceId }, distance);
    return mesh;
  };

  const facetInset = (
    mesh: Mesh,
    direction: 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' = 'front',
    insetAmount: number = 0.2,
    depth: number = -0.05,
    faceId?: number
  ): Mesh => {
    if (!mesh || mesh.isDisposed()) {
      warnNullMesh('facetInset');
      return mesh;
    }
    context.service.insetFacet(mesh, { direction, faceId }, insetAmount, depth);
    return mesh;
  };

  const facetArc = (
    mesh: Mesh,
    direction: 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' = 'top',
    segments: number = 6,
    height: number = 0.5,
    faceId?: number
  ): Mesh => {
    if (!mesh || mesh.isDisposed()) {
      warnNullMesh('facetArc');
      return mesh;
    }
    context.service.arcFacet(mesh, { direction, faceId }, segments, height);
    return mesh;
  };

  const facetCutThrough = (
    mesh: Mesh,
    direction: 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' = 'front',
    depth: number = 1.0,
    faceId?: number
  ): Mesh => {
    if (!mesh || mesh.isDisposed()) {
      warnNullMesh('facetCutThrough');
      return mesh;
    }
    context.service.cutThroughFacet(mesh, { direction, faceId }, depth);
    return mesh;
  };

  const subdivideMesh = (mesh: Mesh, iterations: number = 1): Mesh => {
    if (!mesh || mesh.isDisposed()) {
      warnNullMesh('subdivideMesh');
      return mesh;
    }
    const iters = Math.max(1, Math.min(3, Math.round(iterations) || 1));
    for (let i = 0; i < iters; i++) {
      context.service.subdivideMesh(mesh);
    }
    return mesh;
  };

  const bakeTextures = async (
    lowPolyMesh: Mesh | string,
    highPolyMesh: Mesh | string,
    opts: Record<string, any> = {}
  ): Promise<any> => {
    const registry = context.aiAgent?.toolRegistry;
    if (!registry) return null;
    const lowName = typeof lowPolyMesh === 'string' ? lowPolyMesh : lowPolyMesh?.name;
    const highName = typeof highPolyMesh === 'string' ? highPolyMesh : highPolyMesh?.name;
    const resStr = await registry.execute(
      'modeler_bake_textures',
      { lowPolyMeshName: lowName, highPolyMeshName: highName, ...opts },
      context
    );
    return JSON.parse(resStr);
  };

  const separateMesh = (mesh: Mesh, mode: 'loose_parts' | 'submeshes' = 'loose_parts'): Mesh[] => {
    if (!mesh || mesh.isDisposed()) {
      warnNullMesh('separateMesh');
      return [];
    }
    const before = new Set(context.service.importedMeshes);
    context.service.selectMesh(mesh);
    if (mode === 'submeshes') {
      context.service.separateSelectedSubMeshes();
    } else {
      context.service.separateSelectedLooseParts();
    }
    return context.service.importedMeshes.filter((m) => !before.has(m) && !m.isDisposed());
  };

  const getMesh = (nameOrId: string): Mesh | null => {
    if (!nameOrId) return null;
    return (
      context.findMeshByNameOrId(nameOrId) ||
      (context.scene.getMeshByName(nameOrId) as Mesh | null) ||
      null
    );
  };

  const getBounds = (mesh: Mesh | string): {
    min: { x: number; y: number; z: number };
    max: { x: number; y: number; z: number };
    size: { x: number; y: number; z: number };
    center: { x: number; y: number; z: number };
  } | null => {
    const target = typeof mesh === 'string' ? getMesh(mesh) : mesh;
    if (!target || target.isDisposed()) return null;
    target.computeWorldMatrix(true);
    target.refreshBoundingInfo({});
    const bb = target.getBoundingInfo().boundingBox;
    const min = bb.minimumWorld;
    const max = bb.maximumWorld;
    return {
      min: { x: min.x, y: min.y, z: min.z },
      max: { x: max.x, y: max.y, z: max.z },
      size: { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z },
      center: { x: (min.x + max.x) * 0.5, y: (min.y + max.y) * 0.5, z: (min.z + max.z) * 0.5 },
    };
  };

  const createSDFMesh = async (
    name: string,
    partsOrOpts: any[] | Record<string, any>,
    opts: {
      symmetryX?: boolean;
      resolution?: number;
      smoothK?: number;
      subdivide?: number;
      smoothIterations?: number;
      targetTriangles?: number;
      color?: string;
      roughness?: number;
      metallic?: number;
      materialName?: string;
      materialPreset?: string;
      rootTipGradient?: any;
      vertexPaintRegions?: any[];
      standProud?: StandProudOptions;
      rotationDegrees?: any;
      scaling?: any;
      material?: Material;
      position?: any;
    } = {}
  ): Promise<Mesh | null> => {
    const registry = context.aiAgent?.toolRegistry;
    if (!registry) {
      warnNullResult('createSDFMesh', name);
      return null;
    }

    const isObjArg = !Array.isArray(partsOrOpts) && typeof partsOrOpts === 'object' && partsOrOpts !== null;
    const rawMergedOpts: Record<string, any> = isObjArg ? { ...partsOrOpts, ...opts } : { ...opts };
    const mergedOpts = validateOptions(
      `createSDFMesh("${name || 'SDFMesh'}")`,
      rawMergedOpts,
      SDF_OPTS_KEYS,
      SDF_OPTS_ALIASES,
      warn
    );
    const rawList: any[] = isObjArg
      ? Array.isArray(partsOrOpts.parts)
        ? partsOrOpts.parts
        : Array.isArray(partsOrOpts.primitives)
          ? partsOrOpts.primitives
          : []
      : Array.isArray(partsOrOpts)
        ? partsOrOpts
        : [];

    const defaultBlend = typeof mergedOpts.smoothK === 'number' ? mergedOpts.smoothK : undefined;
    const normalizeVecObj = (v: any) => {
      if (!v) return undefined;
      if (v instanceof Vector3) return { x: v.x, y: v.y, z: v.z };
      if (Array.isArray(v)) return { x: Number(v[0]) || 0, y: Number(v[1]) || 0, z: Number(v[2]) || 0 };
      return v;
    };

    const parts = rawList.map((rawPart: any, partIdx: number) => {
      const partCopy: Record<string, any> = rawPart && typeof rawPart === 'object' ? { ...rawPart } : {};
      // Handle "radii" (half-extents) specially -> convert to 2x full-extent "size" with a warning
      if (partCopy.radii !== undefined && partCopy.size === undefined) {
        const rv = normalizeVecObj(partCopy.radii);
        if (rv) {
          partCopy.size = {
            x: (Number(rv.x) || 0) * 2,
            y: (Number(rv.y) || 0) * 2,
            z: (Number(rv.z) || 0) * 2,
          };
          warn?.(
            `createSDFMesh("${name}") part[${partIdx}]: "radii" (half-extents) was converted to 2x full-extent "size". Use "size" (full extents) directly.`
          );
        }
        delete partCopy.radii;
      }
      const p = validateOptions(
        `createSDFMesh("${name}") part[${partIdx}]`,
        partCopy,
        SDF_PART_KEYS,
        SDF_PART_ALIASES,
        warn
      );
      const normalized: Record<string, any> = {
        ...p,
        shape: p?.shape || p?.type || 'sphere',
      };
      if (normalized.center === undefined && p?.pos !== undefined) {
        normalized.center = p.pos;
      }
      if (normalized.center !== undefined) normalized.center = normalizeVecObj(normalized.center);
      if (normalized.size !== undefined) normalized.size = normalizeVecObj(normalized.size);
      if (normalized.start !== undefined) normalized.start = normalizeVecObj(normalized.start);
      if (normalized.end !== undefined) normalized.end = normalizeVecObj(normalized.end);
      if (normalized.rotationDegrees !== undefined) {
        normalized.rotationDegrees = normalizeVecObj(normalized.rotationDegrees);
      }
      if (normalized.blend === undefined && defaultBlend !== undefined) {
        normalized.blend = defaultBlend;
      }
      return normalized;
    });

    const toolArgs: Record<string, any> = {
      name,
      parts,
      symmetryX: !!mergedOpts.symmetryX,
      resolution: mergedOpts.resolution ?? 44,
      subdivide: mergedOpts.subdivide,
      smoothIterations: mergedOpts.smoothIterations,
      targetTriangles: mergedOpts.targetTriangles,
      color: mergedOpts.color,
      roughness: mergedOpts.roughness,
      metallic: mergedOpts.metallic,
      materialName: mergedOpts.materialName,
      materialPreset: mergedOpts.materialPreset,
      rootTipGradient: mergedOpts.rootTipGradient,
      vertexPaintRegions: mergedOpts.vertexPaintRegions,
      standProud: mergedOpts.standProud,
      rotationDegrees: mergedOpts.rotationDegrees ? normalizeVecObj(mergedOpts.rotationDegrees) : undefined,
      scaling: mergedOpts.scaling ? normalizeVecObj(mergedOpts.scaling) : undefined,
    };

    const resStr = await registry.execute('modeler_create_sdf_mesh', toolArgs, context);
    const parsed = JSON.parse(resStr);
    if (Array.isArray(parsed?.warnings)) {
      for (const w of parsed.warnings) {
        if (typeof w === 'string') warn?.(w);
      }
    }
    const found = resolveToolCreatedMesh(parsed, name);
    if (found) {
      if (typeof parsed?.voxelSize === 'number') {
        found.metadata = {
          ...(found.metadata && typeof found.metadata === 'object' ? found.metadata : {}),
          sdfVoxelSize: parsed.voxelSize,
        };
      }
      if (mergedOpts.material) found.material = mergedOpts.material;
      applyPosition(found, mergedOpts.position);
      return registerMesh(found);
    }
    warnNullResult('createSDFMesh', name);
    return null;
  };

  const applyStandProud = (mesh: Mesh, options: StandProudOptions): Mesh => {
    if (!mesh || mesh.isDisposed()) {
      warnNullMesh('applyStandProud');
      return mesh;
    }
    if (!options) return mesh;
    applyStandProudOffset(mesh, options);
    return mesh;
  };

  const subdSmooth = (mesh: Mesh, iterations: number = 1): Mesh => {
    if (!mesh || mesh.isDisposed()) {
      warnNullMesh('subdSmooth');
      return mesh;
    }
    const iters = Math.max(1, Math.min(3, Math.round(iterations) || 1));
    context.service.subDSmoothMeshOrFacet(iters, mesh);
    return mesh;
  };

  const solidifyMesh = (mesh: Mesh, thickness: number = 0.08, flip: boolean = false): Mesh => {
    if (!mesh || mesh.isDisposed()) {
      warnNullMesh('solidifyMesh');
      return mesh;
    }
    const signedThickness = flip ? -Math.abs(thickness) : thickness;
    context.service.solidifyMeshOrFacet(signedThickness, false, mesh);
    return mesh;
  };

  const createTextMesh = async (
    text: string,
    opts: {
      name?: string;
      font?: string;
      size?: number;
      depth?: number;
      resolution?: number;
      color?: string;
      material?: Material;
      position?: [number, number, number] | { x: number; y: number; z: number } | Vector3;
    } = {}
  ): Promise<Mesh | null> => {
    const registry = context.aiAgent?.toolRegistry;
    if (registry) {
      const resStr = await registry.execute(
        'modeler_create_text_mesh',
        {
          text,
          name: opts.name,
          font: opts.font,
          size: opts.size,
          depth: opts.depth,
          resolution: opts.resolution,
          color: opts.color,
        },
        context
      );
      const parsed = JSON.parse(resStr);
      const found = resolveToolCreatedMesh(parsed, opts.name || '');
      if (found) {
        if (opts.material) found.material = opts.material;
        applyPosition(found, opts.position);
        return registerMesh(found);
      }
    }
    warnNullResult('createTextMesh', opts.name || text);
    return null;
  };

  const placeDecal = async (targetMesh: Mesh | string, opts: Record<string, any> = {}): Promise<any> => {
    const registry = context.aiAgent?.toolRegistry;
    if (!registry) return null;
    const meshName = typeof targetMesh === 'string' ? targetMesh : targetMesh?.name;
    const decalType = opts.decalType ?? opts.preset;
    const resStr = await registry.execute(
      'modeler_decal',
      {
        action: opts.action || 'place',
        ...opts,
        targetMesh: meshName,
        ...(decalType !== undefined ? { decalType } : {}),
      },
      context
    );
    return JSON.parse(resStr);
  };

  const createHeightmap = async (name: string, opts: Record<string, any> = {}): Promise<Mesh | null> => {
    const registry = context.aiAgent?.toolRegistry;
    if (!registry) {
      warnNullResult('createHeightmap', name);
      return null;
    }
    const toolArgs: Record<string, any> = {
      name,
      ...opts,
      ...(opts.height === undefined && opts.depth !== undefined ? { height: opts.depth } : {}),
    };
    const resStr = await registry.execute('modeler_create_heightmap', toolArgs, context);
    const parsed = JSON.parse(resStr);
    const found = resolveToolCreatedMesh(parsed, name);
    if (found) {
      if (opts.material) found.material = opts.material;
      return registerMesh(found);
    }
    warnNullResult('createHeightmap', name);
    return null;
  };

  const retopologizeMesh = async (
    targetMesh: Mesh | string,
    opts: {
      mode?: string;
      targetFaces?: number;
      targetTriangles?: number;
      ratio?: number;
      targetHighPolyMeshName?: string;
      surfaceOffset?: number;
      stripWidth?: number;
      strokePoints?: number[][];
    } = {}
  ): Promise<any> => {
    const registry = context.aiAgent?.toolRegistry;
    if (!registry) return null;
    const meshObj = typeof targetMesh === 'string' ? getMesh(targetMesh) : targetMesh;
    const meshName = typeof targetMesh === 'string' ? targetMesh : targetMesh?.name;
    let targetFaces = opts.targetFaces ?? opts.targetTriangles;
    if (targetFaces === undefined && typeof opts.ratio === 'number' && opts.ratio > 0 && meshObj && !meshObj.isDisposed()) {
      const currentTris = Math.floor(meshObj.getTotalIndices() / 3);
      if (currentTris > 0) {
        targetFaces = Math.max(300, Math.round(currentTris * opts.ratio));
      }
    }
    const resStr = await registry.execute(
      'modeler_retopologize_mesh',
      {
        ...opts,
        meshName,
        mode: opts.mode || 'decimate',
        ...(targetFaces !== undefined ? { targetFaces } : {}),
      },
      context
    );
    return JSON.parse(resStr);
  };

  const uvUnwrap = async (targetMesh: Mesh | string, opts: Record<string, any> = {}): Promise<any> => {
    const registry = context.aiAgent?.toolRegistry;
    if (!registry) return null;
    const meshName = typeof targetMesh === 'string' ? targetMesh : targetMesh?.name;
    const resStr = await registry.execute(
      'modeler_uv_unwrap',
      { meshName, ...opts },
      context
    );
    return JSON.parse(resStr);
  };

  const rigMesh = async (
    targetMesh: Mesh | string | Array<Mesh | string> | { getChildMeshes?: (directDescendantsOnly?: boolean) => any[]; name?: string },
    opts: {
      preset?: 'humanoid' | 'chibi' | 'mixamo_65' | 'quadruped' | 'spine_chain';
      rigType?: 'humanoid' | 'chibi' | 'mixamo_65' | 'quadruped' | 'spine' | 'spine_chain';
      action?: 'auto_rig' | 'paint_weight' | 'pose_bone' | 'reset_pose';
      [key: string]: any;
    } = {}
  ): Promise<any> => {
    const registry = context.aiAgent?.toolRegistry;
    if (!registry) return null;

    // Auto-register any raw MeshBuilder / new Mesh instances created in this script before rigging
    // so multi-part characters built with mixed helpers + MeshBuilder are rigged completely together.
    const pendingScriptMeshes = helperOpts.registerPendingMeshes?.() || [];

    let primaryMeshName: string | undefined;
    let explicitTargetNames: string[] | undefined;

    if (Array.isArray(targetMesh)) {
      const resolved = targetMesh
        .map((item) => {
          if (typeof item === 'string') return item.trim();
          if (item instanceof Mesh && !item.isDisposed()) {
            registerMesh(item);
            return item.name;
          }
          return '';
        })
        .filter((n) => n.length > 0);
      if (resolved.length === 0) {
        warnNullMesh('rigMesh', 'mesh list');
        return null;
      }
      primaryMeshName = resolved[0];
      explicitTargetNames = resolved;
    } else if (typeof targetMesh === 'string') {
      primaryMeshName = targetMesh;
    } else if (targetMesh instanceof Mesh) {
      if (targetMesh.isDisposed()) {
        warnNullMesh('rigMesh');
        return null;
      }
      registerMesh(targetMesh);
      primaryMeshName = targetMesh.name;
      // When rigging a mesh created in this script run, include all other unrigged meshes
      // created in this script run (unless grouped under a parent) without stealing already-rigged characters.
      const unriggedPending = pendingScriptMeshes.filter((m) => m === targetMesh || !m.skeleton);
      if (!targetMesh.parent && unriggedPending.length > 1 && unriggedPending.includes(targetMesh)) {
        explicitTargetNames = unriggedPending.map((m) => m.name);
      }
    } else if (targetMesh && typeof targetMesh.getChildMeshes === 'function') {
      const children = (targetMesh.getChildMeshes(false) || []).filter(
        (m: any): m is Mesh => m instanceof Mesh && !m.isDisposed() && m.getTotalVertices() > 0
      );
      if (children.length === 0) {
        warnNullMesh('rigMesh', 'TransformNode children');
        return null;
      }
      for (const c of children) registerMesh(c);
      primaryMeshName = children[0].name;
      explicitTargetNames = children.map((c) => c.name);
    }

    if (!primaryMeshName) {
      warnNullMesh('rigMesh');
      return null;
    }

    const rawRig = opts.preset || opts.rigType || 'humanoid';
    const preset = rawRig === 'spine' ? 'spine_chain' : rawRig;
    const resStr = await registry.execute(
      'modeler_rig_and_weight_paint',
      {
        ...opts,
        meshName: primaryMeshName,
        ...(explicitTargetNames && explicitTargetNames.length > 0
          ? { targetMeshNames: explicitTargetNames }
          : {}),
        action: opts.action || 'auto_rig',
        preset,
      },
      context
    );
    return JSON.parse(resStr);
  };

  const deformMesh = (
    mesh: Mesh,
    fn: (pos: Vector3, normal: Vector3, uv: { u: number; v: number }, index: number) => Vector3 | void
  ): Mesh => {
    if (!mesh || mesh.isDisposed()) {
      warnNullMesh('deformMesh');
      return mesh;
    }
    if (typeof fn !== 'function') return mesh;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions) return mesh;
    const normals = mesh.getVerticesData(VertexBuffer.NormalKind);
    const uvs = mesh.getVerticesData(VertexBuffer.UVKind);
    const nextPos = new Float32Array(positions.length);
    const vertCount = positions.length / 3;
    const p = new Vector3();
    const n = new Vector3();

    for (let i = 0; i < vertCount; i++) {
      p.set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
      if (normals) {
        n.set(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]);
      } else {
        n.set(0, 1, 0);
      }
      const uv = uvs ? { u: uvs[i * 2], v: uvs[i * 2 + 1] } : { u: 0, v: 0 };
      const res = fn(p, n, uv, i);
      const out = res instanceof Vector3 ? res : p;
      nextPos[i * 3] = out.x;
      nextPos[i * 3 + 1] = out.y;
      nextPos[i * 3 + 2] = out.z;
    }

    mesh.setVerticesData(VertexBuffer.PositionKind, nextPos, false);
    const indices = mesh.getIndices();
    if (indices) {
      const recomputedNormals: number[] = [];
      VertexData.ComputeNormals(nextPos, indices, recomputedNormals);
      mesh.setVerticesData(VertexBuffer.NormalKind, recomputedNormals, false);
    }
    mesh.refreshBoundingInfo({});
    return mesh;
  };

  const createLathe = (
    name: string,
    profile2D: Array<[number, number] | { x?: number; r?: number; y: number } | Vector3>,
    rawOpts: {
      tessellation?: number;
      arc?: number;
      smooth?: boolean;
      cap?: number;
      closed?: boolean;
      material?: Material;
      position?: [number, number, number] | { x: number; y: number; z: number } | Vector3;
    } = {}
  ): Mesh => {
    const opts = validateOptions(
      `createLathe("${name || 'LatheMesh'}")`,
      rawOpts,
      LATHE_KEYS,
      LATHE_ALIASES,
      warn
    );
    let shape = (Array.isArray(profile2D) ? profile2D : []).map((pt: any) => {
      if (pt instanceof Vector3) return pt.clone();
      if (Array.isArray(pt)) return new Vector3(Math.max(0, Number(pt[0]) || 0), Number(pt[1]) || 0, 0);
      return new Vector3(Math.max(0, Number(pt?.r ?? pt?.x) || 0), Number(pt?.y) || 0, 0);
    });
    if (opts.smooth && shape.length >= 3) {
      const steps = Math.max(8, Math.min(48, (shape.length - 1) * 4));
      const smoothed: Vector3[] = [];
      const n = shape.length;
      for (let i = 0; i <= steps; i++) {
        const u = (i / steps) * (n - 1);
        const idx = Math.min(n - 2, Math.floor(u));
        const lt = u - idx;
        const p0 = shape[Math.max(0, idx - 1)];
        const p1 = shape[idx];
        const p2 = shape[Math.min(n - 1, idx + 1)];
        const p3 = shape[Math.min(n - 1, idx + 2)];
        smoothed.push(
          new Vector3(
            Math.max(0, catmullRom1D(p0.x, p1.x, p2.x, p3.x, lt)),
            catmullRom1D(p0.y, p1.y, p2.y, p3.y, lt),
            0
          )
        );
      }
      smoothed[0].copyFrom(shape[0]);
      smoothed[smoothed.length - 1].copyFrom(shape[n - 1]);
      shape = smoothed;
    }
    const arc = opts.arc !== undefined ? Math.max(0.05, Math.min(1, Number(opts.arc))) : 1;
    const closed = opts.closed !== undefined ? opts.closed : arc >= 0.999;
    const mesh = MeshBuilder.CreateLathe(
      name || 'LatheMesh',
      {
        shape,
        arc,
        tessellation: Math.max(6, Math.min(64, Math.round(opts.tessellation ?? 20))),
        cap: opts.cap ?? Mesh.CAP_ALL,
        closed,
      },
      context.scene
    );
    applyPosition(mesh, opts.position);
    if (opts.material) mesh.material = opts.material;
    return registerMesh(mesh);
  };

  const createTube = (
    name: string,
    pathOrStations:
      | Array<[number, number, number] | { x: number; y: number; z: number; rx?: number; rz?: number; twist?: number } | Vector3>
      | {
          stations?: TaperedSweepStationInput[];
          path?: any[];
          radius?: number;
          radiusStart?: number;
          radiusEnd?: number;
          radii?: number[];
          ellipticalRatio?: number;
          tessellation?: number;
          tubularSegments?: number;
          cap?: number;
          smooth?: boolean;
          smoothPath?: boolean;
          closed?: boolean;
          material?: Material;
          position?: [number, number, number] | { x: number; y: number; z: number } | Vector3;
        },
    opts: {
      stations?: TaperedSweepStationInput[];
      radius?: number;
      radiusStart?: number;
      radiusEnd?: number;
      radii?: number[];
      ellipticalRatio?: number;
      tessellation?: number;
      tubularSegments?: number;
      cap?: number;
      smooth?: boolean;
      smoothPath?: boolean;
      closed?: boolean;
      material?: Material;
      position?: [number, number, number] | { x: number; y: number; z: number } | Vector3;
    } = {}
  ): Mesh => {
    const isObjInput = !Array.isArray(pathOrStations) && typeof pathOrStations === 'object' && pathOrStations !== null;
    const rawMergedOpts = isObjInput ? { ...pathOrStations, ...opts } : opts;
    const mergedOpts = validateOptions(
      `createTube("${name || 'TubeMesh'}")`,
      rawMergedOpts,
      TUBE_KEYS,
      TUBE_ALIASES,
      warn
    );
    const rawItems = isObjInput ? pathOrStations.stations || pathOrStations.path || [] : pathOrStations;

    const isStationLikeObject = (item: any): boolean => {
      if (!item || typeof item !== 'object' || Array.isArray(item) || item instanceof Vector3) return false;
      return (
        typeof item.rx === 'number' ||
        typeof item.rz === 'number' ||
        typeof item.r === 'number' ||
        typeof item.radius === 'number' ||
        typeof item.radiusX === 'number' ||
        typeof item.radiusZ === 'number' ||
        typeof item.twist === 'number'
      );
    };

    const normalizeStations = (items: any[]): TaperedSweepStationInput[] => {
      const warnedKeys = new Set<string>();
      const stationWarn: ScriptWarningFn = (msg) => {
        if (!warnedKeys.has(msg)) {
          warnedKeys.add(msg);
          warn?.(msg);
        }
      };
      return items.map((s: any) => {
        const validated = validateOptions(
          `createTube("${name || 'TubeMesh'}") station`,
          s,
          TUBE_STATION_KEYS,
          TUBE_STATION_ALIASES,
          stationWarn
        );
        return {
          x: Number(validated.x) || 0,
          y: Number(validated.y) || 0,
          z: Number(validated.z) || 0,
          rx: typeof validated.rx === 'number' ? validated.rx : (mergedOpts.radius ?? 0.1),
          ...(typeof validated.rz === 'number' ? { rz: validated.rz } : {}),
          ...(typeof validated.twist === 'number' ? { twist: validated.twist } : {}),
        };
      });
    };

    let stations: TaperedSweepStationInput[] | undefined = Array.isArray(mergedOpts.stations)
      ? normalizeStations(mergedOpts.stations)
      : undefined;
    let path: Vector3[] | undefined;

    if (!stations && Array.isArray(rawItems) && rawItems.length >= 2) {
      if (rawItems.some(isStationLikeObject)) {
        stations = normalizeStations(rawItems);
      } else {
        path = rawItems.map(toVec3);
      }
    }

    const cap = mergedOpts.cap ?? Mesh.CAP_ALL;
    const capStart = cap === Mesh.CAP_START || cap === Mesh.CAP_ALL || cap === 1 || cap === 3;
    const capEnd = cap === Mesh.CAP_END || cap === Mesh.CAP_ALL || cap === 2 || cap === 3;
    const smoothPath = mergedOpts.smoothPath ?? mergedOpts.smooth ?? false;
    const count = stations ? stations.length : path ? path.length : 0;
    const defaultTubularSegs = smoothPath && count >= 3
      ? Math.max(8, Math.min(32, (count - 1) * 4))
      : Math.max(1, count - 1);

    const vd = buildTaperedSweepVertexData({
      stations,
      path: stations ? undefined : path,
      radius: mergedOpts.radius ?? 0.1,
      radiusStart: mergedOpts.radiusStart,
      radiusEnd: mergedOpts.radiusEnd,
      radii: mergedOpts.radii,
      ellipticalRatio: mergedOpts.ellipticalRatio,
      radialSegments: Math.max(6, Math.min(48, Math.round(mergedOpts.tessellation ?? 12))),
      tubularSegments: mergedOpts.tubularSegments ?? defaultTubularSegs,
      smoothPath,
      capStart,
      capEnd,
      closed: !!mergedOpts.closed,
    });

    const mesh = new Mesh(name || 'TubeMesh', context.scene);
    vd.applyToMesh(mesh, true);
    applyPosition(mesh, mergedOpts.position);
    if (mergedOpts.material) mesh.material = mergedOpts.material;
    return registerMesh(mesh);
  };

  const createLoft = (
    name: string,
    rings: Array<{
      y: number;
      rx: number;
      rz?: number;
      offsetX?: number;
      offsetZ?: number;
      twist?: number;
      tiltX?: number;
      tiltZ?: number;
      squareness?: number;
    }>,
    rawOpts: {
      sides?: number;
      cap?: boolean;
      smooth?: boolean;
      subdivisions?: number;
      squareness?: number;
      material?: Material;
      position?: [number, number, number] | { x: number; y: number; z: number } | Vector3;
    } = {}
  ): Mesh => {
    const opts = validateOptions(
      `createLoft("${name || 'LoftMesh'}")`,
      rawOpts,
      LOFT_KEYS,
      LOFT_ALIASES,
      warn
    );
    const sides = Math.max(5, Math.min(64, Math.round(opts.sides ?? 16)));
    const globalSquareness = opts.squareness ?? 2;
    const ringWarned = new Set<string>();
    const ringWarn: ScriptWarningFn = (msg) => {
      if (!ringWarned.has(msg)) {
        ringWarned.add(msg);
        warn?.(msg);
      }
    };
    const normalizedRings = (Array.isArray(rings) ? rings : []).map((rawR) => {
      const r = validateOptions(
        `createLoft("${name || 'LoftMesh'}") ring`,
        rawR,
        LOFT_RING_KEYS,
        LOFT_RING_ALIASES,
        ringWarn
      );
      return {
        y: Number(r.y) || 0,
        rx: Math.max(0.001, Number(r.rx) || 0.001),
        rz: Math.max(0.001, Number(r.rz ?? r.rx) || 0.001),
        offsetX: Number(r.offsetX ?? 0),
        offsetZ: Number(r.offsetZ ?? 0),
        twist: Number(r.twist ?? 0),
        tiltX: Number(r.tiltX ?? 0),
        tiltZ: Number(r.tiltZ ?? 0),
        squareness: Number(r.squareness ?? globalSquareness),
      };
    });

    if (normalizedRings.length < 2) {
      const fallback = MeshBuilder.CreateCylinder(name || 'LoftMesh', { height: 1, diameter: 0.5 }, context.scene);
      if (opts.material) fallback.material = opts.material;
      applyPosition(fallback, opts.position);
      return registerMesh(fallback);
    }

    // Ensure bottom-to-top ordering for predictable outward normals
    if (normalizedRings[normalizedRings.length - 1].y < normalizedRings[0].y) {
      normalizedRings.reverse();
    }

    // Optional Catmull-Rom spline interpolation between rings
    let sampledRings = normalizedRings;
    if (opts.smooth && normalizedRings.length >= 3) {
      const n = normalizedRings.length;
      const stepsPerSpan = Math.max(2, Math.min(10, Math.round(opts.subdivisions ?? 4)));
      const totalSteps = (n - 1) * stepsPerSpan;
      sampledRings = [];
      for (let s = 0; s <= totalSteps; s++) {
        const u = (s / totalSteps) * (n - 1);
        const idx = Math.min(n - 2, Math.floor(u));
        const lt = u - idx;
        const r0 = normalizedRings[Math.max(0, idx - 1)];
        const r1 = normalizedRings[idx];
        const r2 = normalizedRings[Math.min(n - 1, idx + 1)];
        const r3 = normalizedRings[Math.min(n - 1, idx + 2)];
        sampledRings.push({
          y: catmullRom1D(r0.y, r1.y, r2.y, r3.y, lt),
          rx: Math.max(0.001, catmullRom1D(r0.rx, r1.rx, r2.rx, r3.rx, lt)),
          rz: Math.max(0.001, catmullRom1D(r0.rz, r1.rz, r2.rz, r3.rz, lt)),
          offsetX: catmullRom1D(r0.offsetX, r1.offsetX, r2.offsetX, r3.offsetX, lt),
          offsetZ: catmullRom1D(r0.offsetZ, r1.offsetZ, r2.offsetZ, r3.offsetZ, lt),
          twist: catmullRom1D(r0.twist, r1.twist, r2.twist, r3.twist, lt),
          tiltX: catmullRom1D(r0.tiltX, r1.tiltX, r2.tiltX, r3.tiltX, lt),
          tiltZ: catmullRom1D(r0.tiltZ, r1.tiltZ, r2.tiltZ, r3.tiltZ, lt),
          squareness: Math.max(0.5, catmullRom1D(r0.squareness, r1.squareness, r2.squareness, r3.squareness, lt)),
        });
      }
      sampledRings[0] = normalizedRings[0];
      sampledRings[sampledRings.length - 1] = normalizedRings[n - 1];
    }

    const computeRingPoint = (ring: (typeof sampledRings)[number], angle: number): Vector3 => {
      const [ux, uz] = superellipseUnit(angle, ring.squareness);
      const cosTw = Math.cos(ring.twist);
      const sinTw = Math.sin(ring.twist);
      const lx = ux * ring.rx;
      const lz = uz * ring.rz;
      let rx = lx * cosTw - lz * sinTw;
      let ry = 0;
      let rz = lx * sinTw + lz * cosTw;

      if (Math.abs(ring.tiltX) > 1e-6) {
        const c = Math.cos(ring.tiltX);
        const s = Math.sin(ring.tiltX);
        const ny = ry * c - rz * s;
        const nz = ry * s + rz * c;
        ry = ny;
        rz = nz;
      }
      if (Math.abs(ring.tiltZ) > 1e-6) {
        const c = Math.cos(ring.tiltZ);
        const s = Math.sin(ring.tiltZ);
        const nx = rx * c - ry * s;
        const ny = rx * s + ry * c;
        rx = nx;
        ry = ny;
      }
      return new Vector3(ring.offsetX + rx, ring.y + ry, ring.offsetZ + rz);
    };

    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const nRings = sampledRings.length;
    const vertsPerRing = sides + 1;

    for (let r = 0; r < nRings; r++) {
      const ring = sampledRings[r];
      const vCoord = r / (nRings - 1);
      for (let i = 0; i <= sides; i++) {
        const uCoord = i / sides;
        const pt = computeRingPoint(ring, uCoord * Math.PI * 2);
        positions.push(pt.x, pt.y, pt.z);
        uvs.push(uCoord, vCoord);
      }
    }

    for (let r = 0; r < nRings - 1; r++) {
      const row0 = r * vertsPerRing;
      const row1 = (r + 1) * vertsPerRing;
      const cMid = new Vector3(
        (sampledRings[r].offsetX + sampledRings[r + 1].offsetX) * 0.5,
        (sampledRings[r].y + sampledRings[r + 1].y) * 0.5,
        (sampledRings[r].offsetZ + sampledRings[r + 1].offsetZ) * 0.5
      );
      for (let i = 0; i < sides; i++) {
        const a = row0 + i;
        const b = row0 + i + 1;
        const c = row1 + i + 1;
        const d = row1 + i;
        const qCenter = new Vector3(
          (positions[a * 3] + positions[b * 3] + positions[c * 3] + positions[d * 3]) * 0.25,
          (positions[a * 3 + 1] + positions[b * 3 + 1] + positions[c * 3 + 1] + positions[d * 3 + 1]) * 0.25,
          (positions[a * 3 + 2] + positions[b * 3 + 2] + positions[c * 3 + 2] + positions[d * 3 + 2]) * 0.25
        );
        const outward = qCenter.subtract(cMid);
        pushOutwardTri(positions, indices, a, b, c, outward);
        pushOutwardTri(positions, indices, a, c, d, outward);
      }
    }

    // Integrated aligned fan caps (with duplicate rim vertices for crisp flat cap normals)
    if (opts.cap !== false) {
      const addCap = (ring: (typeof sampledRings)[number], outwardDir: Vector3) => {
        if (ring.rx <= 0.002 && ring.rz <= 0.002) return;
        const centerIdx = positions.length / 3;
        positions.push(ring.offsetX, ring.y, ring.offsetZ);
        uvs.push(0.5, 0.5);
        const rimStart = positions.length / 3;
        for (let i = 0; i < sides; i++) {
          const a = (i / sides) * Math.PI * 2;
          const pt = computeRingPoint(ring, a);
          positions.push(pt.x, pt.y, pt.z);
          uvs.push(0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a));
        }
        for (let i = 0; i < sides; i++) {
          const v1 = rimStart + i;
          const v2 = rimStart + ((i + 1) % sides);
          pushOutwardTri(positions, indices, centerIdx, v1, v2, outwardDir);
        }
      };

      addCap(sampledRings[0], new Vector3(0, -1, 0));
      addCap(sampledRings[nRings - 1], new Vector3(0, 1, 0));
    }

    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);

    // Weld UV-seam normals (i=0 and i=sides) on each loft ring so smooth sides have no visible seam crease
    for (let r = 0; r < nRings; r++) {
      const row = r * vertsPerRing;
      weldNormalPair(normals, row, row + sides);
    }

    const vd = new VertexData();
    vd.positions = positions;
    vd.indices = indices;
    vd.normals = normals;
    vd.uvs = uvs;

    const mesh = new Mesh(name || 'LoftMesh', context.scene);
    vd.applyToMesh(mesh, true);
    if (opts.material) mesh.material = opts.material;
    applyPosition(mesh, opts.position);
    return registerMesh(mesh);
  };

  const createFoliageCluster = (
    name: string,
    rawOpts: {
      radius?: number;
      lobes?: number;
      detail?: 'low' | 'medium';
      seed?: number;
      material?: Material;
      position?: [number, number, number] | { x: number; y: number; z: number } | Vector3;
    } = {}
  ): Mesh => {
    const opts = validateOptions(`createFoliageCluster("${name || 'FoliageCluster'}")`, rawOpts, FOLIAGE_KEYS, {}, warn);
    const radius = Math.max(0.08, opts.radius ?? 0.5);
    const lobes = Math.max(1, Math.min(8, Math.round(opts.lobes ?? 4)));
    const subs = opts.detail === 'medium' ? 2 : 1;
    const rng = seededRand(opts.seed ?? 31);
    const parts: Mesh[] = [];

    for (let i = 0; i < lobes; i++) {
      const r = radius * (i === 0 ? 0.72 : 0.42 + rng() * 0.28);
      const lobe = MeshBuilder.CreateIcoSphere(
        `${name}_lobe_${i}`,
        { radius: r, subdivisions: subs },
        context.scene
      );
      if (i > 0) {
        const angle = ((i - 1) / Math.max(1, lobes - 1)) * Math.PI * 2 + rng() * 0.5;
        const dist = radius * (0.35 + rng() * 0.25);
        lobe.position.set(Math.cos(angle) * dist, (rng() - 0.35) * radius * 0.4, Math.sin(angle) * dist);
      }
      lobe.scaling.set(0.9 + rng() * 0.25, 0.75 + rng() * 0.3, 0.9 + rng() * 0.25);
      if (opts.material) lobe.material = opts.material;
      parts.push(lobe);
    }

    const cluster = mergeMeshes(parts, name || 'FoliageCluster', { disposeSource: true })!;
    if (opts.material) cluster.material = opts.material;
    groundMesh(cluster, 0);
    applyPosition(cluster, opts.position);
    return registerMesh(cluster);
  };

  const createTree = (
    name: string,
    rawOpts: {
      style?: 'palm' | 'pine' | 'oak' | 'cypress';
      height?: number;
      bend?: number;
      fronds?: number;
      seed?: number;
      trunkMat?: Material;
      foliageMat?: Material;
      position?: [number, number, number] | { x: number; y: number; z: number } | Vector3;
    } = {}
  ): Mesh => {
    const opts = validateOptions(`createTree("${name || 'Tree'}")`, rawOpts, TREE_KEYS, {}, warn);
    const style = opts.style || 'oak';
    const H = Math.max(0.5, opts.height ?? 3.5);
    const rng = seededRand(opts.seed ?? 19);
    const parts: Mesh[] = [];

    if (style === 'palm') {
      const bend = opts.bend ?? H * 0.14;
      const trunkPts = [
        new Vector3(0, 0, 0),
        new Vector3(bend * 0.3, H * 0.35, 0),
        new Vector3(bend * 0.85, H * 0.72, bend * 0.15),
        new Vector3(bend, H * 0.96, bend * 0.25),
      ];
      const trunk = createTube(`${name}_trunk`, trunkPts, {
        radiusStart: H * 0.045,
        radiusEnd: H * 0.024,
        tessellation: 7,
        smooth: false,
        material: opts.trunkMat,
      });
      parts.push(trunk);

      // Low-poly arched ribbon fronds (~24 tris each -> ~200 tris total per palm!)
      const frondCount = Math.max(5, Math.min(12, Math.round(opts.fronds ?? 8)));
      const crown = trunkPts[trunkPts.length - 1];
      const frondLen = H * 0.42;
      const frondW = H * 0.095;

      for (let f = 0; f < frondCount; f++) {
        const yaw = (f / frondCount) * Math.PI * 2 + (rng() - 0.5) * 0.25;
        const pitch = 0.25 + (f % 2) * 0.28;
        const segs = 5;
        const leftEdge: Vector3[] = [];
        const rightEdge: Vector3[] = [];
        const cosY = Math.cos(yaw);
        const sinY = Math.sin(yaw);

        for (let s = 0; s <= segs; s++) {
          const t = s / segs;
          const dist = t * frondLen;
          const archY = Math.sin(t * Math.PI * 0.82) * frondLen * pitch - t * t * frondLen * 0.38;
          const halfW = Math.sin(t * Math.PI) * frondW * (1 - t * 0.25);
          const cx = crown.x + cosY * dist;
          const cy = crown.y + archY;
          const cz = crown.z + sinY * dist;
          const px = -sinY * halfW;
          const pz = cosY * halfW;
          leftEdge.push(new Vector3(cx + px, cy - halfW * 0.18, cz + pz));
          rightEdge.push(new Vector3(cx - px, cy - halfW * 0.18, cz - pz));
        }

        const blade = MeshBuilder.CreateRibbon(
          `${name}_frond_${f}`,
          { pathArray: [leftEdge, rightEdge] },
          context.scene
        );
        if (opts.foliageMat) blade.material = opts.foliageMat;
        parts.push(blade);
      }
    } else if (style === 'pine') {
      const trunk = MeshBuilder.CreateCylinder(
        `${name}_trunk`,
        { height: H * 0.35, diameterBottom: H * 0.12, diameterTop: H * 0.07, tessellation: 7 },
        context.scene
      );
      trunk.position.y = H * 0.175;
      if (opts.trunkMat) trunk.material = opts.trunkMat;
      parts.push(trunk);

      const tiers = 3;
      for (let t = 0; t < tiers; t++) {
        const frac = t / tiers;
        const coneH = H * (0.42 - frac * 0.07);
        const coneD = H * (0.56 - frac * 0.14);
        const cone = MeshBuilder.CreateCylinder(
          `${name}_tier_${t}`,
          { height: coneH, diameterTop: 0.02, diameterBottom: coneD, tessellation: 8 },
          context.scene
        );
        cone.position.y = H * (0.38 + frac * 0.24);
        if (opts.foliageMat) cone.material = opts.foliageMat;
        parts.push(cone);
      }
    } else if (style === 'cypress') {
      const trunk = MeshBuilder.CreateCylinder(
        `${name}_trunk`,
        { height: H * 0.22, diameterBottom: H * 0.1, diameterTop: H * 0.07, tessellation: 7 },
        context.scene
      );
      trunk.position.y = H * 0.11;
      if (opts.trunkMat) trunk.material = opts.trunkMat;
      parts.push(trunk);

      const body = createLoft(
        `${name}_body`,
        [
          { y: H * 0.16, rx: H * 0.12 },
          { y: H * 0.45, rx: H * 0.18 },
          { y: H * 0.78, rx: H * 0.12 },
          { y: H, rx: 0.015 },
        ],
        { sides: 8, material: opts.foliageMat }
      );
      parts.push(body);
    } else {
      // Oak / deciduous
      const trunk = MeshBuilder.CreateCylinder(
        `${name}_trunk`,
        { height: H * 0.48, diameterBottom: H * 0.15, diameterTop: H * 0.09, tessellation: 8 },
        context.scene
      );
      trunk.position.y = H * 0.24;
      if (opts.trunkMat) trunk.material = opts.trunkMat;
      parts.push(trunk);

      const canopy = createFoliageCluster(`${name}_canopy`, {
        radius: H * 0.36,
        lobes: 5,
        detail: 'low',
        seed: opts.seed ?? 19,
        material: opts.foliageMat,
      });
      canopy.position.y = H * 0.44;
      parts.push(canopy);
    }

    const tree = mergeMeshes(parts, name || `Tree_${style}`, { disposeSource: true })!;
    groundMesh(tree, 0);
    applyPosition(tree, opts.position);
    return registerMesh(tree);
  };

  const createTerrainPatch = (
    name: string,
    rawOpts: {
      width?: number;
      depth?: number;
      subdivisions?: number;
      heightFn?: (x: number, z: number) => number;
      material?: Material;
      position?: [number, number, number] | { x: number; y: number; z: number } | Vector3;
    } = {}
  ): Mesh => {
    const opts = validateOptions(`createTerrainPatch("${name || 'TerrainPatch'}")`, rawOpts, TERRAIN_KEYS, {}, warn);
    const W = Math.max(0.5, opts.width ?? 10);
    const D = Math.max(0.5, opts.depth ?? 10);
    const subs = Math.max(4, Math.min(64, Math.round(opts.subdivisions ?? 24)));
    const mesh = MeshBuilder.CreateGround(
      name || 'TerrainPatch',
      { width: W, height: D, subdivisions: subs, updatable: true },
      context.scene
    );
    if (typeof opts.heightFn === 'function') {
      const fn = opts.heightFn;
      deformMesh(mesh, (pos) => {
        pos.y = Number(fn(pos.x, pos.z)) || 0;
      });
    }
    if (opts.material) mesh.material = opts.material;
    applyPosition(mesh, opts.position);
    return registerMesh(mesh);
  };

  const autoUV = (m: Mesh, scale: number = 1.0): Mesh => {
    if (!m || !(m instanceof Mesh) || m.isDisposed()) {
      warnNullMesh('autoUV');
      return m;
    }
    {
      const existingUvs = m.getVerticesData(VertexBuffer.UVKind);
      const normals = m.getVerticesData(VertexBuffer.NormalKind);
      const indices = m.getIndices();
      let hasCurvedSeam = false;
      if (existingUvs && normals && indices && indices.length >= 3) {
        const dominantAxis = (idx: number): number => {
          const nx = Math.abs(normals[idx * 3]);
          const ny = Math.abs(normals[idx * 3 + 1]);
          const nz = Math.abs(normals[idx * 3 + 2]);
          if (ny >= nx && ny >= nz) return 1;
          return nx >= nz ? 0 : 2;
        };
        for (let t = 0; t + 2 < indices.length; t += 3) {
          const a = dominantAxis(indices[t]);
          const b = dominantAxis(indices[t + 1]);
          const c = dominantAxis(indices[t + 2]);
          if (a !== b || b !== c) {
            hasCurvedSeam = true;
            break;
          }
        }
      }
      if (hasCurvedSeam && existingUvs) {
        const scaled = new Float32Array(existingUvs.length);
        for (let i = 0; i < existingUvs.length; i++) {
          scaled[i] = existingUvs[i] * scale;
        }
        m.setVerticesData(VertexBuffer.UVKind, scaled);
      } else {
        const prev = context.service.selectedMesh;
        context.service.selectedMesh = m;
        context.service.applyTriplanarUVs(scale);
        context.service.selectedMesh = prev;
      }
    }
    return m;
  };

  const getPolyCount = (mesh?: Mesh): number => {
    if (mesh && mesh instanceof Mesh && !mesh.isDisposed()) {
      return Math.floor(mesh.getTotalIndices() / 3);
    }
    let total = 0;
    for (const m of context.service.scene.meshes) {
      if (m instanceof Mesh && !m.isDisposed() && !context.service.isEditorHelper(m)) {
        total += Math.floor(m.getTotalIndices() / 3);
      }
    }
    return total;
  };

  const placeOnSurface = (
    mesh: Mesh,
    target: Mesh,
    rawOpts: {
      from?: [number, number, number] | { x: number; y: number; z: number } | Vector3;
      direction?:
        | 'front'
        | 'back'
        | 'left'
        | 'right'
        | 'top'
        | 'bottom'
        | [number, number, number]
        | { x: number; y: number; z: number }
        | Vector3;
      side?: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';
      at?: [number, number, number] | { x: number; y: number; z: number } | Vector3;
      embed?: number;
      alignToNormal?: boolean;
      upAxis?: 'y' | '-y' | 'z' | '-z' | 'x' | '-x';
      offset?: [number, number, number] | { x?: number; y?: number; z?: number } | Vector3;
    } = {}
  ): Mesh => {
    if (!mesh || mesh.isDisposed() || !target || target.isDisposed()) {
      warnNullMesh('placeOnSurface', !mesh || mesh.isDisposed() ? 'mesh' : 'target');
      return mesh;
    }
    const opts = validateOptions(
      'placeOnSurface',
      rawOpts,
      PLACE_ON_SURFACE_KEYS,
      PLACE_ON_SURFACE_ALIASES,
      warn
    );

    target.computeWorldMatrix(true);
    target.refreshBoundingInfo({});
    target.getBoundingInfo()?.update(target.getWorldMatrix());
    const tbb = target.getBoundingInfo().boundingBox;
    const tMin = tbb.minimumWorld;
    const tMax = tbb.maximumWorld;
    const tCenter = tbb.centerWorld.clone();
    const diag = Math.max(0.5, Vector3.Distance(tMin, tMax));
    const pad = Math.max(0.5, diag * 0.5);
    const aim = opts.at ? toVec3(opts.at) : tCenter.clone();

    const sideStr =
      typeof opts.side === 'string'
        ? opts.side.toLowerCase()
        : typeof opts.direction === 'string'
          ? opts.direction.toLowerCase()
          : null;

    let rayOrigin: Vector3;
    let rayDir: Vector3;

    if (sideStr) {
      switch (sideStr) {
        case 'front':
          rayOrigin = new Vector3(aim.x, aim.y, tMax.z + pad);
          rayDir = new Vector3(0, 0, -1);
          break;
        case 'back':
          rayOrigin = new Vector3(aim.x, aim.y, tMin.z - pad);
          rayDir = new Vector3(0, 0, 1);
          break;
        case 'right':
          rayOrigin = new Vector3(tMax.x + pad, aim.y, aim.z);
          rayDir = new Vector3(-1, 0, 0);
          break;
        case 'left':
          rayOrigin = new Vector3(tMin.x - pad, aim.y, aim.z);
          rayDir = new Vector3(1, 0, 0);
          break;
        case 'top':
          rayOrigin = new Vector3(aim.x, tMax.y + pad, aim.z);
          rayDir = new Vector3(0, -1, 0);
          break;
        case 'bottom':
          rayOrigin = new Vector3(aim.x, tMin.y - pad, aim.z);
          rayDir = new Vector3(0, 1, 0);
          break;
        default:
          warn?.(`placeOnSurface: unknown side "${sideStr}"; falling back to "front".`);
          rayOrigin = new Vector3(aim.x, aim.y, tMax.z + pad);
          rayDir = new Vector3(0, 0, -1);
          break;
      }
    } else if (opts.from && opts.direction && typeof opts.direction !== 'string') {
      rayOrigin = toVec3(opts.from);
      rayDir = toVec3(opts.direction);
      if (rayDir.lengthSquared() < 1e-8) rayDir = aim.subtract(rayOrigin);
      if (rayDir.lengthSquared() < 1e-8) rayDir = new Vector3(0, 0, -1);
      rayDir.normalize();
    } else if (opts.from) {
      rayOrigin = toVec3(opts.from);
      rayDir = aim.subtract(rayOrigin);
      if (rayDir.lengthSquared() < 1e-8) rayDir = new Vector3(0, 0, -1);
      rayDir.normalize();
    } else if (opts.direction && typeof opts.direction !== 'string') {
      rayDir = toVec3(opts.direction);
      if (rayDir.lengthSquared() < 1e-8) rayDir = new Vector3(0, 0, -1);
      rayDir.normalize();
      rayOrigin = aim.subtract(rayDir.scale(diag + 1.0));
    } else {
      mesh.computeWorldMatrix(true);
      rayOrigin = mesh.getAbsolutePosition().clone();
      rayDir = aim.subtract(rayOrigin);
      if (rayDir.lengthSquared() < 1e-6) {
        rayOrigin = new Vector3(aim.x, aim.y, tMax.z + pad);
        rayDir = new Vector3(0, 0, -1);
      } else {
        rayDir.normalize();
      }
    }

    const rayLen = Math.max(diag * 3 + 4, Vector3.Distance(rayOrigin, tCenter) + diag + 2);
    const ray = new Ray(rayOrigin, rayDir, rayLen);
    const pick = ray.intersectsMesh(target, false);

    if (!pick || !pick.hit || !pick.pickedPoint) {
      warn?.(
        `placeOnSurface("${mesh.name}", "${target.name}"): raycast missed target surface from [${rayOrigin.x.toFixed(2)}, ${rayOrigin.y.toFixed(2)}, ${rayOrigin.z.toFixed(2)}] along [${rayDir.x.toFixed(2)}, ${rayDir.y.toFixed(2)}, ${rayDir.z.toFixed(2)}].`
      );
      return mesh;
    }

    const hitPoint = pick.pickedPoint.clone();
    const hitNormal = pick.getNormal(true, false)?.clone() || rayDir.scale(-1);
    if (hitNormal.lengthSquared() < 1e-8) {
      hitNormal.copyFrom(rayDir.scale(-1));
    } else {
      hitNormal.normalize();
    }
    if (Vector3.Dot(hitNormal, rayDir) > 0) {
      hitNormal.scaleInPlace(-1);
    }

    if (opts.alignToNormal !== false) {
      const axisKey = (opts.upAxis || 'y').toLowerCase();
      let localAxis = Vector3.Up();
      if (axisKey === '-y') localAxis = new Vector3(0, -1, 0);
      else if (axisKey === 'z') localAxis = new Vector3(0, 0, 1);
      else if (axisKey === '-z') localAxis = new Vector3(0, 0, -1);
      else if (axisKey === 'x') localAxis = new Vector3(1, 0, 0);
      else if (axisKey === '-x') localAxis = new Vector3(-1, 0, 0);

      const dot = Math.max(-1, Math.min(1, Vector3.Dot(localAxis, hitNormal)));
      let alignQ: Quaternion;
      if (dot > 0.9999) {
        alignQ = Quaternion.Identity();
      } else if (dot < -0.9999) {
        const refAxis = Math.abs(localAxis.y) < 0.9 ? Vector3.Up() : Vector3.Right();
        const perp = Vector3.Cross(localAxis, refAxis).normalize();
        alignQ = Quaternion.RotationAxis(perp, Math.PI);
      } else {
        const rotAxis = Vector3.Cross(localAxis, hitNormal).normalize();
        alignQ = Quaternion.RotationAxis(rotAxis, Math.acos(dot));
      }
      mesh.rotationQuaternion = alignQ;
    }

    // Measure how far the mesh extends backward along -hitNormal from its pivot so embed is exact
    mesh.computeWorldMatrix(true);
    mesh.refreshBoundingInfo({});
    const mbb = mesh.getBoundingInfo().boundingBox;
    const wm = mesh.getWorldMatrix();
    const pivotWorld = mesh.getAbsolutePosition().clone();
    const lMin = mbb.minimum;
    const lMax = mbb.maximum;
    let minProj = Infinity;
    const corner = new Vector3();
    const worldCorner = new Vector3();
    for (const cx of [lMin.x, lMax.x]) {
      for (const cy of [lMin.y, lMax.y]) {
        for (const cz of [lMin.z, lMax.z]) {
          corner.set(cx, cy, cz);
          Vector3.TransformCoordinatesToRef(corner, wm, worldCorner);
          const proj = Vector3.Dot(worldCorner.subtract(pivotWorld), hitNormal);
          if (proj < minProj) minProj = proj;
        }
      }
    }
    if (!Number.isFinite(minProj)) minProj = 0;

    const embed = Number(opts.embed ?? 0.01);
    const targetWorldPos = hitPoint.add(hitNormal.scale(-minProj - embed));
    if (opts.offset) {
      targetWorldPos.addInPlace(toVec3(opts.offset));
    }

    const delta = targetWorldPos.subtract(pivotWorld);
    mesh.position.addInPlace(delta);
    mesh.computeWorldMatrix(true);
    mesh.refreshBoundingInfo({});
    return mesh;
  };

  const getHumanoidLandmarks = (
    rawOpts: {
      height?: number;
      style?: 'realistic' | 'stylized' | 'chibi' | 'heroic';
      heads?: number;
      shoulderWidth?: number;
      hipWidth?: number;
      armPose?: 'a_pose' | 'relaxed' | 't_pose';
    } = {}
  ) => {
    const opts = validateOptions(
      'getHumanoidLandmarks',
      rawOpts,
      HUMANOID_LANDMARKS_KEYS,
      {},
      warn
    );
    const style = (opts.style || 'realistic').toLowerCase() as 'realistic' | 'stylized' | 'chibi' | 'heroic';
    const defaultHeight =
      style === 'heroic' ? 1.9 : style === 'stylized' ? 1.45 : style === 'chibi' ? 1.15 : 1.75;
    const defaultHeads =
      style === 'heroic' ? 8.0 : style === 'stylized' ? 4.2 : style === 'chibi' ? 2.8 : 7.5;

    const H = Math.max(0.4, Number(opts.height ?? defaultHeight));
    const heads = Math.max(2.0, Math.min(10.0, Number(opts.heads ?? defaultHeads)));
    const headH = H / heads;
    const headW = headH * (style === 'chibi' ? 0.98 : style === 'stylized' ? 0.86 : 0.72);
    const headD = headH * (style === 'chibi' ? 0.94 : style === 'stylized' ? 0.84 : 0.78);

    const crownY = H;
    const chinY = H - headH;
    const headCenterY = H - headH * 0.5;
    const eyeLineY = H - headH * 0.48;
    const neckH = headH * (style === 'chibi' ? 0.12 : 0.22);
    const neckBaseY = Math.max(H * 0.25, chinY - neckH);
    const bodyH = neckBaseY;

    const shoulderY = bodyH * 0.96;
    const chestY = bodyH * 0.86;
    const waistY = bodyH * 0.70;
    const pelvisY = bodyH * 0.58;
    const crotchY = bodyH * 0.53;
    const kneeY = bodyH * 0.29;
    const ankleY = bodyH * 0.06;

    const defaultShoulderW =
      style === 'heroic'
        ? bodyH * 0.34
        : style === 'chibi'
          ? headW * 0.88
          : style === 'stylized'
            ? bodyH * 0.34
            : bodyH * 0.30;
    const shoulderWidth = Math.max(0.1, Number(opts.shoulderWidth ?? defaultShoulderW));
    const hipWidth = Math.max(0.08, Number(opts.hipWidth ?? shoulderWidth * (style === 'heroic' ? 0.72 : 0.78)));
    const waistWidth = shoulderWidth * 0.68;
    const torsoDepth = shoulderWidth * 0.52;

    const shoulderHalfX = shoulderWidth * 0.5;
    const hipHalfX = hipWidth * 0.38;
    const armLen = bodyH * (style === 'chibi' ? 0.42 : 0.46);
    const upperArmLen = armLen * 0.48;
    const forearmLen = armLen * 0.44;
    const handLen = armLen * 0.18;

    const armPose = (opts.armPose || 'a_pose').toLowerCase();
    const angleRad = armPose === 't_pose' ? Math.PI * 0.5 : armPose === 'relaxed' ? 0.16 : 0.66;
    const sinA = Math.sin(angleRad);
    const cosA = Math.cos(angleRad);

    const elbowR_X = shoulderHalfX + upperArmLen * sinA;
    const elbowY = shoulderY - upperArmLen * cosA;
    const elbowZ = -torsoDepth * 0.08;
    const wristR_X = elbowR_X + forearmLen * sinA;
    const wristY = elbowY - forearmLen * cosA;
    const wristZ = torsoDepth * 0.06;
    const handTipR_X = wristR_X + handLen * sinA;
    const handTipY = wristY - handLen * cosA;
    const handTipZ = torsoDepth * 0.10;

    const footLen = H * (style === 'chibi' ? 0.18 : 0.145);
    const r3 = (n: number) => Number(n.toFixed(3));
    const pt = (x: number, y: number, z: number): [number, number, number] => [r3(x), r3(y), r3(z)];

    // Left-handed Y-up, Front = +Z: +X is character's RIGHT side, -X is character's LEFT side
    return {
      frontAxis: '+Z',
      rightAxis: '+X',
      ground: pt(0, 0, 0),
      crown: pt(0, crownY, 0),
      headCenter: pt(0, headCenterY, 0.01 * H),
      chin: pt(0, chinY, headD * 0.25),
      neckBase: pt(0, neckBaseY, 0),
      chest: pt(0, chestY, torsoDepth * 0.08),
      waist: pt(0, waistY, -torsoDepth * 0.04),
      pelvis: pt(0, pelvisY, 0),
      crotch: pt(0, crotchY, 0),
      // Right side (+X)
      shoulderR: pt(shoulderHalfX, shoulderY, 0),
      elbowR: pt(elbowR_X, elbowY, elbowZ),
      wristR: pt(wristR_X, wristY, wristZ),
      handTipR: pt(handTipR_X, handTipY, handTipZ),
      hipR: pt(hipHalfX, pelvisY, 0),
      kneeR: pt(hipHalfX * 1.02, kneeY, torsoDepth * 0.08),
      ankleR: pt(hipHalfX * 1.04, ankleY, -torsoDepth * 0.04),
      footFrontR: pt(hipHalfX * 1.08, ankleY * 0.4, footLen * 0.65),
      eyeR: pt(headW * 0.22, eyeLineY, headD * 0.46),
      earR: pt(headW * 0.5, eyeLineY - headH * 0.04, 0),
      // Left side (-X)
      shoulderL: pt(-shoulderHalfX, shoulderY, 0),
      elbowL: pt(-elbowR_X, elbowY, elbowZ),
      wristL: pt(-wristR_X, wristY, wristZ),
      handTipL: pt(-handTipR_X, handTipY, handTipZ),
      hipL: pt(-hipHalfX, pelvisY, 0),
      kneeL: pt(-hipHalfX * 1.02, kneeY, torsoDepth * 0.08),
      ankleL: pt(-hipHalfX * 1.04, ankleY, -torsoDepth * 0.04),
      footFrontL: pt(-hipHalfX * 1.08, ankleY * 0.4, footLen * 0.65),
      eyeL: pt(-headW * 0.22, eyeLineY, headD * 0.46),
      earL: pt(-headW * 0.5, eyeLineY - headH * 0.04, 0),
      metrics: {
        height: r3(H),
        headHeight: r3(headH),
        headWidth: r3(headW),
        headDepth: r3(headD),
        shoulderWidth: r3(shoulderWidth),
        waistWidth: r3(waistWidth),
        hipWidth: r3(hipWidth),
        torsoDepth: r3(torsoDepth),
        footLength: r3(footLen),
        limbRadius: {
          neck: r3(headW * 0.30),
          upperArm: r3(shoulderWidth * 0.13),
          forearm: r3(shoulderWidth * 0.10),
          thigh: r3(hipWidth * 0.24),
          calf: r3(hipWidth * 0.17),
        },
      },
    };
  };

  // --- 2D Hard-Surface Profile Generators (CCW point arrays for extrudeShape2D / createLathe / createSweptProfile) ---

  const roundedRect = (
    width: number = 1,
    height: number = 1,
    radius: number = 0.1,
    segments: number = 4
  ): Array<[number, number]> => {
    const hw = Math.max(0.001, Number(width) || 1) * 0.5;
    const hh = Math.max(0.001, Number(height) || 1) * 0.5;
    const r = Math.max(0, Math.min(Number(radius) || 0, hw * 0.98, hh * 0.98));
    if (r <= 1e-6) {
      return [
        [-hw, -hh],
        [hw, -hh],
        [hw, hh],
        [-hw, hh],
      ];
    }
    const segs = Math.max(1, Math.min(24, Math.round(segments) || 4));
    const pts: Array<[number, number]> = [];
    const corners: Array<{ cx: number; cy: number; startAngle: number }> = [
      { cx: hw - r, cy: -hh + r, startAngle: -Math.PI * 0.5 },
      { cx: hw - r, cy: hh - r, startAngle: 0 },
      { cx: -hw + r, cy: hh - r, startAngle: Math.PI * 0.5 },
      { cx: -hw + r, cy: -hh + r, startAngle: Math.PI },
    ];
    for (const c of corners) {
      for (let i = 0; i <= segs; i++) {
        const a = c.startAngle + (i / segs) * (Math.PI * 0.5);
        pts.push([c.cx + Math.cos(a) * r, c.cy + Math.sin(a) * r]);
      }
    }
    return stripClosingDuplicate2D(pts);
  };

  const circle = (
    radius: number = 0.5,
    segments: number = 24,
    opts: { center?: [number, number] | { x: number; y: number }; rx?: number; ry?: number } = {}
  ): Array<[number, number]> => {
    const rx = Math.max(0.001, Number(opts.rx ?? radius) || 0.5);
    const ry = Math.max(0.001, Number(opts.ry ?? radius) || 0.5);
    const segs = Math.max(3, Math.min(128, Math.round(segments) || 24));
    const [cx, cy] = opts.center ? toXYPair(opts.center) : [0, 0];
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
    }
    return pts;
  };

  const slot = (
    length: number = 1,
    width: number = 0.25,
    segments: number = 8
  ): Array<[number, number]> => {
    const w = Math.max(0.002, Number(width) || 0.25);
    const r = w * 0.5;
    const len = Math.max(w, Number(length) || 1);
    const halfStraight = Math.max(0, len * 0.5 - r);
    const segs = Math.max(2, Math.min(32, Math.round(segments) || 8));
    if (halfStraight <= 1e-6) {
      return circle(r, segs * 2);
    }
    const pts: Array<[number, number]> = [];
    // Right semicircle (-PI/2 to +PI/2)
    for (let i = 0; i <= segs; i++) {
      const a = -Math.PI * 0.5 + (i / segs) * Math.PI;
      pts.push([halfStraight + Math.cos(a) * r, Math.sin(a) * r]);
    }
    // Left semicircle (+PI/2 to +3*PI/2)
    for (let i = 0; i <= segs; i++) {
      const a = Math.PI * 0.5 + (i / segs) * Math.PI;
      pts.push([-halfStraight + Math.cos(a) * r, Math.sin(a) * r]);
    }
    return stripClosingDuplicate2D(pts);
  };

  const filletPolygon = (
    points: Array<[number, number] | { x: number; y?: number; z?: number; r?: number }>,
    radius: number | number[] = 0.05,
    segments: number = 4
  ): Array<[number, number]> => {
    if (!Array.isArray(points) || points.length < 3) {
      return (Array.isArray(points) ? points : []).map(toXYPair);
    }
    const perVertexR = points.map((p: any, idx: number) => {
      if (p && typeof p === 'object' && !Array.isArray(p) && typeof p.r === 'number') {
        return Math.max(0, p.r);
      }
      if (Array.isArray(radius)) {
        return Math.max(0, Number(radius[idx] ?? 0));
      }
      return Math.max(0, Number(radius) || 0);
    });
    const rawPts = stripClosingDuplicate2D(points.map(toXYPair));
    const n = rawPts.length;
    if (n < 3) return rawPts;

    const segs = Math.max(1, Math.min(24, Math.round(segments) || 4));
    const out: Array<[number, number]> = [];

    for (let i = 0; i < n; i++) {
      const prev = rawPts[(i - 1 + n) % n];
      const curr = rawPts[i];
      const next = rawPts[(i + 1) % n];
      const rReq = perVertexR[i] ?? 0;

      const v1x = prev[0] - curr[0];
      const v1y = prev[1] - curr[1];
      const v2x = next[0] - curr[0];
      const v2y = next[1] - curr[1];
      const l1 = Math.hypot(v1x, v1y);
      const l2 = Math.hypot(v2x, v2y);

      if (rReq <= 1e-6 || l1 <= 1e-6 || l2 <= 1e-6) {
        out.push([curr[0], curr[1]]);
        continue;
      }

      const u1x = v1x / l1;
      const u1y = v1y / l1;
      const u2x = v2x / l2;
      const u2y = v2y / l2;
      const dot = Math.max(-1, Math.min(1, u1x * u2x + u1y * u2y));
      const theta = Math.acos(dot);

      if (theta < 1e-3 || Math.PI - theta < 1e-3) {
        out.push([curr[0], curr[1]]);
        continue;
      }

      const halfTheta = theta * 0.5;
      const tanHalf = Math.tan(halfTheta);
      const maxTanDist = Math.min(l1, l2) * 0.45;
      const tanDist = Math.min(rReq / tanHalf, maxTanDist);
      const rEff = tanDist * tanHalf;

      if (rEff <= 1e-6) {
        out.push([curr[0], curr[1]]);
        continue;
      }

      const t1x = curr[0] + u1x * tanDist;
      const t1y = curr[1] + u1y * tanDist;
      const t2x = curr[0] + u2x * tanDist;
      const t2y = curr[1] + u2y * tanDist;

      let bx = u1x + u2x;
      let by = u1y + u2y;
      const bLen = Math.hypot(bx, by);
      if (bLen <= 1e-8) {
        out.push([curr[0], curr[1]]);
        continue;
      }
      bx /= bLen;
      by /= bLen;

      const centerDist = rEff / Math.sin(halfTheta);
      const cx = curr[0] + bx * centerDist;
      const cy = curr[1] + by * centerDist;

      const a1 = Math.atan2(t1y - cy, t1x - cx);
      const a2 = Math.atan2(t2y - cy, t2x - cx);
      let da = a2 - a1;
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;

      for (let s = 0; s <= segs; s++) {
        const a = a1 + (s / segs) * da;
        out.push([cx + Math.cos(a) * rEff, cy + Math.sin(a) * rEff]);
      }
    }

    return stripClosingDuplicate2D(out);
  };

  return {
    createBeveledBox,
    bevelMesh,
    groundMesh,
    placeOnTop,
    placeRelative,
    placeOnSurface,
    getHumanoidLandmarks,
    roundedRect,
    circle,
    slot,
    filletPolygon,
    mergeMeshes,
    mirrorMesh,
    arrayAlongPath,
    radialArray,
    gridArray,
    scatterOnMesh,
    extrudeShape2D,
    createWallWithOpenings,
    createSweptProfile,
    createArch,
    createStairs,
    createColumn,
    createRoof,
    createMolding,
    facetExtrude,
    facetInset,
    facetArc,
    facetCutThrough,
    subdivideMesh,
    bakeTextures,
    separateMesh,
    getMesh,
    getBounds,
    createSDFMesh,
    applyStandProud,
    subdSmooth,
    solidifyMesh,
    createTextMesh,
    placeDecal,
    createHeightmap,
    retopologizeMesh,
    uvUnwrap,
    rigMesh,
    deformMesh,
    createLathe,
    createTube,
    createLoft,
    createFoliageCluster,
    createTree,
    createTerrainPatch,
    autoUV,
    getPolyCount,
  };
}
