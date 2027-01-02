import {
  BaseTexture,
  Color3,
  Material,
  Mesh,
  Node,
  PBRMaterial,
  StandardMaterial,
  Texture,
  TransformNode,
  VertexBuffer,
} from '@babylonjs/core';
import { round3 } from '../assetPack/batchPipeline';
import {
  CrossSectionBand,
  CrossSectionSlice,
  getArchetypePreset,
  HeroAssetDNA,
  HeroMaterialEntry,
  ModularGridPitch,
  ModularKitArchetype,
  ModularSocketDirection,
  ModularSocketSpec,
  snapDimensionToStep,
} from './ModularKitTypes';

export interface AnalyzeHeroOptions {
  archetype?: ModularKitArchetype;
  snapStep?: number;
  captureReferenceSheet?: boolean;
}

export interface ResolveHeroRootOptions {
  /** When nothing is selected, automatically pick the root asset if the scene has exactly one user asset. */
  fallbackToSingleSceneAsset?: boolean;
}

export interface ResolvedHeroRootResult {
  root: TransformNode | Mesh;
  autoPicked: boolean;
}

function walkToAssetRoot(node: Node, service?: any): TransformNode | Mesh | null {
  let root: Node = node;
  while (root.parent && !root.parent.isDisposed?.()) {
    const parent = root.parent;
    if (service?.isEditorHelper?.(parent)) break;
    if (parent instanceof TransformNode || parent instanceof Mesh) {
      root = parent;
    } else {
      break;
    }
  }
  if (root instanceof TransformNode || root instanceof Mesh) {
    return root;
  }
  return null;
}

function isUnderModularKitRoot(node: Node): boolean {
  let curr: Node | null = node;
  while (curr) {
    if ((curr as any).metadata?.isModularKitRoot) return true;
    curr = curr.parent;
  }
  return false;
}

/**
 * Resolves the best Hero root node (TransformNode or standalone Mesh) from the current editor selection
 * (`service.selectedNodes` or `service.selectedMesh`), with an optional fallback when the scene contains
 * a single top-level user asset.
 */
export function resolveSelectedHeroRootWithInfo(
  app: any,
  options: ResolveHeroRootOptions = {}
): ResolvedHeroRootResult | null {
  const service = app?.service;
  if (!service) return null;

  const selectedList: Node[] = [];
  if (Array.isArray(service.selectedNodes)) {
    for (const n of service.selectedNodes) {
      if (n && !n.isDisposed?.()) selectedList.push(n);
    }
  }
  if (selectedList.length === 0 && service.selectedMesh && !service.selectedMesh.isDisposed?.()) {
    selectedList.push(service.selectedMesh);
  }
  if (selectedList.length === 0 && service.selectedNode && !service.selectedNode.isDisposed?.()) {
    selectedList.push(service.selectedNode);
  }
  if (selectedList.length === 0 && Array.isArray(service.selectedMeshes)) {
    for (const m of service.selectedMeshes) {
      if (m && !m.isDisposed?.()) selectedList.push(m);
    }
  }

  if (selectedList.length > 0) {
    // Prefer a directly selected TransformNode group that already has child meshes; otherwise walk up to asset root
    const primary = selectedList[0];
    if (
      primary instanceof TransformNode &&
      !(primary instanceof Mesh) &&
      collectHeroMeshes(primary, service).length > 0
    ) {
      return { root: primary, autoPicked: false };
    }
    const walked = walkToAssetRoot(primary, service);
    if (walked && collectHeroMeshes(walked, service).length > 0) {
      return { root: walked, autoPicked: false };
    }
    if (primary instanceof TransformNode || primary instanceof Mesh) {
      return { root: primary, autoPicked: false };
    }
  }

  // Optional UX fallback: if nothing is selected and there is exactly 1 non-kit user asset in the scene, pick it
  if (options.fallbackToSingleSceneAsset) {
    const candidateMeshes: any[] =
      Array.isArray(service.importedMeshes) && service.importedMeshes.length > 0
        ? service.importedMeshes
        : Array.isArray(service.scene?.meshes)
        ? service.scene.meshes
        : [];

    const uniqueRoots = new Set<TransformNode | Mesh>();
    for (const m of candidateMeshes) {
      if (
        !m ||
        m.isDisposed?.() ||
        !m.isEnabled?.() ||
        service.isEditorHelper?.(m) ||
        service.isGizmoMesh?.(m) ||
        m === service.gridMesh ||
        isUnderModularKitRoot(m) ||
        (typeof m.getTotalVertices === 'function' && m.getTotalVertices() === 0)
      ) {
        continue;
      }
      const root = walkToAssetRoot(m, service);
      if (root && !isUnderModularKitRoot(root) && collectHeroMeshes(root, service).length > 0) {
        uniqueRoots.add(root);
      }
    }

    if (uniqueRoots.size === 1) {
      const [onlyRoot] = Array.from(uniqueRoots);
      return { root: onlyRoot, autoPicked: true };
    }
  }

  return null;
}

/**
 * Resolves the best Hero root node (TransformNode or standalone Mesh) from the current editor selection.
 */
export function resolveSelectedHeroRoot(
  app: any,
  options: ResolveHeroRootOptions = {}
): TransformNode | Mesh | null {
  return resolveSelectedHeroRootWithInfo(app, options)?.root || null;
}

/**
 * Collects all visible, non-helper meshes belonging to a Hero root node.
 */
export function collectHeroMeshes(rootNode: TransformNode | Mesh, service?: any): Mesh[] {
  const meshes: Mesh[] = [];
  const addIfValid = (m: any) => {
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
  };

  if (rootNode instanceof Mesh) {
    addIfValid(rootNode);
  }
  for (const child of rootNode.getChildMeshes(false)) {
    addIfValid(child);
  }
  return meshes;
}

/**
 * Extracts deterministic Hero Asset DNA:
 * - World bounds & proposed grid pitch
 * - Primary axis ('X' or 'Z')
 * - End-cap cross-section vertical profile bands
 * - Unique Material inventory with PBR parameters
 * - Default connector sockets
 * - Optional viewport reference capture
 */
export async function analyzeHeroAsset(
  app: any,
  rootNode: TransformNode | Mesh,
  options: AnalyzeHeroOptions = {}
): Promise<HeroAssetDNA> {
  const service = app?.service;
  const archetype: ModularKitArchetype = options.archetype || 'wall_dungeon';
  const snapStep = options.snapStep ?? 0;
  const preset = getArchetypePreset(archetype);

  const meshes = collectHeroMeshes(rootNode, service);
  if (meshes.length === 0) {
    throw new Error('Selected Hero Asset contains no visible 3D meshes.');
  }

  // 1. Compute combined world bounding box and triangle count
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let totalTriangles = 0;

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

    const idxCount = m.getTotalIndices();
    totalTriangles += idxCount > 0 ? Math.floor(idxCount / 3) : Math.floor(m.getTotalVertices() / 3);
  }

  const width = Math.max(0.1, round3(maxX - minX));
  const height = Math.max(0.1, round3(maxY - minY));
  const depth = Math.max(0.1, round3(maxZ - minZ));
  const primaryAxis: 'X' | 'Z' = width >= depth ? 'X' : 'Z';

  const gridPitch: ModularGridPitch = {
    x: snapDimensionToStep(width, snapStep),
    y: snapDimensionToStep(height, snapStep),
    z: snapDimensionToStep(depth, snapStep),
    snapStep,
  };

  // 2. Sample end-cap cross-section slices along primary axis
  const crossSections = sampleEndCapCrossSections(
    meshes,
    { minX, maxX, minY, maxY, minZ, maxZ },
    primaryAxis
  );

  // 3. Build default Hero sockets
  const heroSockets = buildDefaultHeroSockets(gridPitch, primaryAxis, archetype, preset.defaultProfile);

  // 4. Extract unique shared material inventory
  const materials = extractHeroMaterials(meshes);

  // 5. Optional viewport reference snapshot for Vision LLM
  let referenceSheetDataUrl: string | undefined;
  if (options.captureReferenceSheet !== false) {
    referenceSheetDataUrl = await captureHeroReferenceImage(app, rootNode);
  }

  const rawName = (rootNode.name || 'Hero_Asset').replace(/^Pack_\d+_/i, '').replace(/^Kit_\d+_/i, '');
  const displayName = rawName.replace(/[_-]+/g, ' ').trim() || 'Hero Asset';

  return {
    rootNodeUniqueId: rootNode.uniqueId,
    rootNodeName: rootNode.name || 'Hero_Asset',
    displayName,
    triangles: totalTriangles,
    meshCount: meshes.length,
    boundsSize: [width, height, depth],
    gridPitch,
    primaryAxis,
    archetype,
    defaultProfile: preset.defaultProfile,
    heroSockets,
    crossSections,
    materials,
    referenceSheetDataUrl,
  };
}

/**
 * Rebuilds default connector sockets for a Hero Asset based on grid pitch, primary axis, and archetype.
 */
export function buildDefaultHeroSockets(
  gridPitch: ModularGridPitch,
  primaryAxis: 'X' | 'Z',
  archetype: ModularKitArchetype,
  profile: string
): ModularSocketSpec[] {
  const halfX = round3(gridPitch.x / 2);
  const halfZ = round3(gridPitch.z / 2);

  if (archetype === 'floor_platform') {
    return [
      {
        name: 'Socket_West',
        direction: '-X',
        position: [-halfX, 0, 0],
        profile,
        width: gridPitch.z,
        height: gridPitch.y,
      },
      {
        name: 'Socket_East',
        direction: '+X',
        position: [halfX, 0, 0],
        profile,
        width: gridPitch.z,
        height: gridPitch.y,
      },
      {
        name: 'Socket_South',
        direction: '-Z',
        position: [0, 0, -halfZ],
        profile,
        width: gridPitch.x,
        height: gridPitch.y,
      },
      {
        name: 'Socket_North',
        direction: '+Z',
        position: [0, 0, halfZ],
        profile,
        width: gridPitch.x,
        height: gridPitch.y,
      },
    ];
  }

  if (primaryAxis === 'X') {
    return [
      {
        name: 'Socket_West',
        direction: '-X',
        position: [-halfX, 0, 0],
        profile,
        width: gridPitch.z,
        height: gridPitch.y,
      },
      {
        name: 'Socket_East',
        direction: '+X',
        position: [halfX, 0, 0],
        profile,
        width: gridPitch.z,
        height: gridPitch.y,
      },
    ];
  }

  return [
    {
      name: 'Socket_South',
      direction: '-Z',
      position: [0, 0, -halfZ],
      profile,
      width: gridPitch.x,
      height: gridPitch.y,
    },
    {
      name: 'Socket_North',
      direction: '+Z',
      position: [0, 0, halfZ],
      profile,
      width: gridPitch.x,
      height: gridPitch.y,
    },
  ];
}

/**
 * Samples the two outer end-cap regions of the Hero Asset along its primary axis
 * and summarizes vertical bands (Base / Mid / Top) so generated modules match the seam silhouette.
 */
export function sampleEndCapCrossSections(
  meshes: Mesh[],
  bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number },
  primaryAxis: 'X' | 'Z'
): CrossSectionSlice[] {
  const axisMin = primaryAxis === 'X' ? bounds.minX : bounds.minZ;
  const axisMax = primaryAxis === 'X' ? bounds.maxX : bounds.maxZ;
  const crossCenter = primaryAxis === 'X' ? (bounds.minZ + bounds.maxZ) / 2 : (bounds.minX + bounds.maxX) / 2;
  const axisSpan = Math.max(0.05, axisMax - axisMin);
  const height = Math.max(0.05, bounds.maxY - bounds.minY);
  const sliceDepth = Math.max(0.05, axisSpan * 0.14);

  const ends: Array<{
    endLabel: string;
    direction: ModularSocketDirection;
    inSlice: (axisVal: number) => boolean;
  }> =
    primaryAxis === 'X'
      ? [
          { endLabel: 'West End (-X)', direction: '-X', inSlice: (v) => v <= axisMin + sliceDepth },
          { endLabel: 'East End (+X)', direction: '+X', inSlice: (v) => v >= axisMax - sliceDepth },
        ]
      : [
          { endLabel: 'South End (-Z)', direction: '-Z', inSlice: (v) => v <= axisMin + sliceDepth },
          { endLabel: 'North End (+Z)', direction: '+Z', inSlice: (v) => v >= axisMax - sliceDepth },
        ];

  const bandDefs = [
    { label: 'Lower Base', startFrac: 0, endFrac: 0.25 },
    { label: 'Main Body', startFrac: 0.25, endFrac: 0.8 },
    { label: 'Top Crown / Cap', startFrac: 0.8, endFrac: 1.01 },
  ];

  const slices: CrossSectionSlice[] = [];

  for (const end of ends) {
    let sliceMinY = Infinity;
    let sliceMaxY = -Infinity;
    let sliceMinCross = Infinity;
    let sliceMaxCross = -Infinity;

    const bandAccum = bandDefs.map((b) => ({
      label: b.label,
      minY: Infinity,
      maxY: -Infinity,
      minCross: Infinity,
      maxCross: -Infinity,
    }));

    for (const m of meshes) {
      const positions = m.getVerticesData(VertexBuffer.PositionKind);
      const wm = m.getWorldMatrix();
      if (positions && positions.length >= 3) {
        // Sample vertices (stride down if very high-poly to stay instant)
        const vertexCount = Math.floor(positions.length / 3);
        const stride = vertexCount > 6000 ? Math.ceil(vertexCount / 6000) : 1;
        const mArr = wm.m;

        for (let vi = 0; vi < vertexCount; vi += stride) {
          const i = vi * 3;
          const lx = positions[i];
          const ly = positions[i + 1];
          const lz = positions[i + 2];

          const wx = lx * mArr[0] + ly * mArr[4] + lz * mArr[8] + mArr[12];
          const wy = lx * mArr[1] + ly * mArr[5] + lz * mArr[9] + mArr[13];
          const wz = lx * mArr[2] + ly * mArr[6] + lz * mArr[10] + mArr[14];

          const axisVal = primaryAxis === 'X' ? wx : wz;
          if (!end.inSlice(axisVal)) continue;

          const crossVal = primaryAxis === 'X' ? wz : wx;
          const relY = wy - bounds.minY;
          const yFrac = relY / height;

          if (relY < sliceMinY) sliceMinY = relY;
          if (relY > sliceMaxY) sliceMaxY = relY;
          if (crossVal < sliceMinCross) sliceMinCross = crossVal;
          if (crossVal > sliceMaxCross) sliceMaxCross = crossVal;

          for (let bi = 0; bi < bandDefs.length; bi += 1) {
            if (yFrac >= bandDefs[bi].startFrac && yFrac < bandDefs[bi].endFrac) {
              const acc = bandAccum[bi];
              if (relY < acc.minY) acc.minY = relY;
              if (relY > acc.maxY) acc.maxY = relY;
              if (crossVal < acc.minCross) acc.minCross = crossVal;
              if (crossVal > acc.maxCross) acc.maxCross = crossVal;
              break;
            }
          }
        }
      }
    }

    const bands: CrossSectionBand[] = bandAccum
      .filter((acc) => Number.isFinite(acc.minCross) && Number.isFinite(acc.maxCross))
      .map((acc) => ({
        label: acc.label,
        minY: round3(Math.max(0, acc.minY)),
        maxY: round3(Math.max(0, acc.maxY)),
        crossSpan: round3(Math.max(0.02, acc.maxCross - acc.minCross)),
        centerOffset: round3((acc.minCross + acc.maxCross) / 2 - crossCenter),
      }));

    slices.push({
      endLabel: end.endLabel,
      direction: end.direction,
      minY: Number.isFinite(sliceMinY) ? round3(Math.max(0, sliceMinY)) : 0,
      maxY: Number.isFinite(sliceMaxY) ? round3(sliceMaxY) : round3(height),
      crossSpan:
        Number.isFinite(sliceMinCross) && Number.isFinite(sliceMaxCross)
          ? round3(Math.max(0.02, sliceMaxCross - sliceMinCross))
          : round3(primaryAxis === 'X' ? bounds.maxZ - bounds.minZ : bounds.maxX - bounds.minX),
      bands,
    });
  }

  return slices;
}

/**
 * Estimates average UV-units per meter on a mesh so generated modules sharing a textured Hero material
 * can match the Hero's texture tiling density.
 */
function estimateMeshUvScalePerMeter(mesh: Mesh): number | undefined {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  const uvs = mesh.getVerticesData(VertexBuffer.UVKind);
  const indices = mesh.getIndices();
  if (!positions || !uvs || !indices || indices.length < 3) return undefined;

  const wm = mesh.getWorldMatrix();
  const m = wm.m;
  const triCount = Math.floor(indices.length / 3);
  const stride = triCount > 300 ? Math.ceil(triCount / 300) : 1;

  let ratioSum = 0;
  let ratioCount = 0;

  for (let t = 0; t < triCount; t += stride) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const p0 = i0 * 3;
    const p1 = i1 * 3;
    const u0 = i0 * 2;
    const u1 = i1 * 2;
    if (p1 + 2 >= positions.length || u1 + 1 >= uvs.length) continue;

    const dxL = positions[p1] - positions[p0];
    const dyL = positions[p1 + 1] - positions[p0 + 1];
    const dzL = positions[p1 + 2] - positions[p0 + 2];

    const dxW = dxL * m[0] + dyL * m[4] + dzL * m[8];
    const dyW = dxL * m[1] + dyL * m[5] + dzL * m[9];
    const dzW = dxL * m[2] + dyL * m[6] + dzL * m[10];
    const worldDist = Math.hypot(dxW, dyW, dzW);
    if (worldDist < 0.01) continue;

    const uvDist = Math.hypot(uvs[u1] - uvs[u0], uvs[u1 + 1] - uvs[u0 + 1]);
    if (uvDist > 0.0001) {
      const ratio = uvDist / worldDist;
      if (ratio >= 0.02 && ratio <= 20) {
        ratioSum += ratio;
        ratioCount += 1;
      }
    }
  }

  if (ratioCount === 0) return undefined;
  return round3(ratioSum / ratioCount);
}

/**
 * Computes average vertex color hex if the mesh uses per-vertex colors (supports both RGB stride=3 and RGBA stride=4).
 */
function sampleAverageVertexColorHex(mesh: Mesh): string | undefined {
  const colors = mesh.getVerticesData(VertexBuffer.ColorKind);
  if (!colors || colors.length < 3) return undefined;
  const totalVerts = mesh.getTotalVertices();
  const strideFloats =
    totalVerts > 0 && Math.abs(colors.length / totalVerts - 3) < 0.01 ? 3 : 4;
  const vertCount = Math.floor(colors.length / strideFloats);
  if (vertCount === 0) return undefined;

  const step = vertCount > 1000 ? Math.ceil(vertCount / 1000) : 1;
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let i = 0; i < vertCount; i += step) {
    r += colors[i * strideFloats];
    g += colors[i * strideFloats + 1];
    b += colors[i * strideFloats + 2];
    count += 1;
  }
  if (count === 0) return undefined;
  const avgR = Math.min(1, Math.max(0, r / count));
  const avgG = Math.min(1, Math.max(0, g / count));
  const avgB = Math.min(1, Math.max(0, b / count));
  // Ignore pure default white vertex buffers (1, 1, 1)
  if (avgR > 0.985 && avgG > 0.985 && avgB > 0.985) return undefined;
  return new Color3(avgR, avgG, avgB).toHexString().toLowerCase();
}

/**
 * Samples the true visual average color of a Babylon BaseTexture (DynamicTexture / Texture / Canvas / Image)
 * so textured PBR materials whose `albedoColor` was reset to `#ffffff` report their real pigment color.
 */
function sampleTextureAverageHex(tex: BaseTexture | null | undefined): string | undefined {
  if (!tex || typeof document === 'undefined') return undefined;
  try {
    let source: CanvasImageSource | null = null;
    const anyTex = tex as any;
    if (typeof anyTex.getContext === 'function') {
      const ctx = anyTex.getContext();
      if (ctx && ctx.canvas) source = ctx.canvas;
    }
    if (!source && anyTex._canvas) {
      source = anyTex._canvas;
    }
    if (!source && anyTex._texture?._hardwareTexture?.underlyingResource) {
      const res = anyTex._texture._hardwareTexture.underlyingResource;
      if (res instanceof HTMLImageElement || res instanceof HTMLCanvasElement || res instanceof ImageBitmap) {
        source = res;
      }
    }
    if (!source && tex instanceof Texture && (tex as any)._buffer) {
      // Data URL / image element might still be attached on _image
      const img = (tex as any)._image;
      if (img && img.complete && img.naturalWidth > 0) source = img;
    }
    if (!source) return undefined;

    const canvas = document.createElement('canvas');
    canvas.width = 24;
    canvas.height = 24;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(source, 0, 0, 24, 24);
    const data = ctx.getImageData(0, 0, 24, 24).data;
    let r = 0;
    let g = 0;
    let b = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 16) continue;
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
      count += 1;
    }
    if (count === 0) return undefined;
    return new Color3(r / (count * 255), g / (count * 255), b / (count * 255))
      .toHexString()
      .toLowerCase();
  } catch {
    return undefined;
  }
}

/**
 * Extracts unique Material instances from the Hero Asset meshes, sorted by descending
 * triangle/surface coverage so index 0 is ALWAYS the primary structural material (never tiny mortar/detail meshes).
 */
export function extractHeroMaterials(meshes: Mesh[]): HeroMaterialEntry[] {
  const byMat = new Map<
    Material,
    {
      entry: HeroMaterialEntry;
      uvScaleSum: number;
      uvScaleCount: number;
    }
  >();
  const list: HeroMaterialEntry[] = [];
  let grandTotalTris = 0;

  for (const m of meshes) {
    const mat = m.material;
    if (!mat) continue;

    const idxCount = m.getTotalIndices();
    const tris = idxCount > 0 ? Math.floor(idxCount / 3) : Math.floor(m.getTotalVertices() / 3);
    grandTotalTris += Math.max(1, tris);

    const meshUvScale = estimateMeshUvScalePerMeter(m);
    const meshVertHex = sampleAverageVertexColorHex(m);

    const existing = byMat.get(mat);
    if (existing) {
      existing.entry.triangleCount += Math.max(1, tris);
      if (existing.entry.meshNames.length < 8 && !existing.entry.meshNames.includes(m.name)) {
        existing.entry.meshNames.push(m.name);
      }
      if (meshVertHex && !existing.entry.hasVertexColors) {
        existing.entry.hasVertexColors = true;
        existing.entry.averageVertexColorHex = meshVertHex;
      }
      if (meshUvScale !== undefined) {
        existing.uvScaleSum += meshUvScale;
        existing.uvScaleCount += 1;
      }
      continue;
    }

    let color = new Color3(0.65, 0.65, 0.65);
    let metallic = 0.05;
    let roughness = 0.72;
    let hasTextures = false;
    let sampledTexHex: string | undefined;

    if (mat instanceof PBRMaterial) {
      if (mat.albedoColor) color = mat.albedoColor;
      metallic = typeof mat.metallic === 'number' && Number.isFinite(mat.metallic) ? mat.metallic : 0.05;
      roughness = typeof mat.roughness === 'number' && Number.isFinite(mat.roughness) ? mat.roughness : 0.72;
      hasTextures = Boolean(mat.albedoTexture || mat.bumpTexture || mat.metallicTexture);
      if (mat.albedoTexture) {
        sampledTexHex = sampleTextureAverageHex(mat.albedoTexture);
      }
    } else if (mat instanceof StandardMaterial) {
      if (mat.diffuseColor) color = mat.diffuseColor;
      metallic = 0.05;
      roughness = 0.75;
      hasTextures = Boolean(mat.diffuseTexture || mat.bumpTexture);
      if (mat.diffuseTexture) {
        sampledTexHex = sampleTextureAverageHex(mat.diffuseTexture);
      }
    }

    const baseHex = color.toHexString().toLowerCase();
    const isNearWhite = color.r > 0.96 && color.g > 0.96 && color.b > 0.96;
    const effectiveHex =
      meshVertHex && isNearWhite
        ? meshVertHex
        : sampledTexHex && isNearWhite
        ? sampledTexHex
        : baseHex;

    const entry: HeroMaterialEntry = {
      index: list.length,
      name: mat.name || `HeroMaterial_${list.length}`,
      uniqueId: mat.uniqueId,
      albedoHex: effectiveHex,
      metallic: round3(metallic),
      roughness: round3(roughness),
      hasTextures,
      hasVertexColors: Boolean(meshVertHex),
      averageVertexColorHex: meshVertHex,
      uvScalePerMeter: meshUvScale,
      triangleCount: Math.max(1, tris),
      triangleSharePercent: 0,
      meshNames: [m.name || 'Mesh'],
    };

    byMat.set(mat, {
      entry,
      uvScaleSum: meshUvScale ?? 0,
      uvScaleCount: meshUvScale !== undefined ? 1 : 0,
    });
    list.push(entry);
  }

  // Finalize average UV scale, compute surface share %, and sort by descending triangle coverage
  const denom = Math.max(1, grandTotalTris);
  for (const rec of byMat.values()) {
    if (rec.uvScaleCount > 0) {
      rec.entry.uvScalePerMeter = round3(rec.uvScaleSum / rec.uvScaleCount);
    }
    rec.entry.triangleSharePercent = Math.round((rec.entry.triangleCount / denom) * 1000) / 10;
  }

  list.sort((a, b) => b.triangleCount - a.triangleCount);
  list.forEach((entry, idx) => {
    entry.index = idx;
  });

  return list;
}

/**
 * Captures a compact reference image of the Hero Asset from the active 3D viewport for Vision LLM context.
 * Returns undefined safely when running headless or if capture is unavailable.
 */
async function captureHeroReferenceImage(app: any, rootNode: TransformNode | Mesh): Promise<string | undefined> {
  try {
    const service = app?.service;
    if (!service) return undefined;

    if (typeof service.focusOnTarget === 'function') {
      service.focusOnTarget(rootNode);
    }
    service.scene?.render?.();

    // Reuse the canonical AI Agent viewport capture helper when available (handles WebGL safely)
    if (typeof service.aiAgent?.captureViewportDataUrl === 'function') {
      const dataUrl = service.aiAgent.captureViewportDataUrl();
      if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
        return dataUrl;
      }
    }

    const canvas: HTMLCanvasElement | undefined = service?.canvas || service?.engine?.getRenderingCanvas?.();
    if (!canvas || typeof canvas.toDataURL !== 'function') return undefined;

    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
      return dataUrl;
    }
  } catch {
    // Headless or tainted canvas — continue cleanly with geometric DNA only
  }
  return undefined;
}
