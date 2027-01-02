import { Mesh, Node, Quaternion, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { GLTF2Export } from '@babylonjs/serializers';
import { createZipArchive, ZipEntryInput } from '../utils/zipBuilder';
import { sanitizeFileSlug } from './AssetPackTypes';

/**
 * Atomic serial commit queue so concurrent LLM responses never interleave Babylon.js scene mutations.
 */
export class SerialCommitQueue {
  private chain: Promise<void> = Promise.resolve();

  public enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.chain.then(task, task);
    this.chain = next.catch(() => {
      // Keep queue alive for subsequent commits even if one fails
    }) as Promise<void>;
    return next;
  }
}

export interface ParallelWorkerQueueOptions<T> {
  items: T[];
  concurrency: number;
  isCancelled: () => boolean;
  isPaused: () => boolean;
  waitWhilePaused: () => Promise<void>;
  onWorkerStart?: () => void;
  onWorkerEnd?: () => void;
  processItem: (item: T) => Promise<void>;
  onRemainingWhenCancelled?: (remaining: T[]) => void;
}

/**
 * Runs a bounded-concurrency parallel worker pool with cooperative pause/resume/cancel.
 */
export async function runParallelWorkerQueue<T>(options: ParallelWorkerQueueOptions<T>): Promise<void> {
  const queue = [...options.items];
  const workerCount = Math.max(1, Math.min(options.concurrency, queue.length));

  const runWorker = async (): Promise<void> => {
    while (true) {
      if (options.isCancelled()) return;
      if (options.isPaused()) {
        await options.waitWhilePaused();
        if (options.isCancelled()) return;
      }

      const item = queue.shift();
      if (!item) return;

      options.onWorkerStart?.();
      try {
        await options.processItem(item);
      } finally {
        options.onWorkerEnd?.();
      }
    }
  };

  try {
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  } finally {
    if (options.isCancelled() && queue.length > 0) {
      options.onRemainingWhenCancelled?.(queue);
    }
  }
}

export interface ExecuteBabylonScriptResult {
  newMeshes: Mesh[];
  newTransformNodes: TransformNode[];
}

/**
 * Executes a generated Babylon.js script via `modeler_execute_babylon_code`, checks for explicit
 * JSON error payloads, collects newly created visible user meshes & transform nodes, and registers
 * the meshes in `service.importedMeshes`.
 */
export async function executeBabylonScriptAndCollect(
  app: any,
  params: {
    description: string;
    code: string;
    maxPolygonsOverride?: number;
  }
): Promise<ExecuteBabylonScriptResult> {
  const service = app.service;
  const scene: Scene = service.scene;
  const aiAgent = service.aiAgent;

  const meshesBefore = new Set<any>(scene.meshes);
  const transformNodesBefore = new Set<any>(scene.transformNodes);

  const toolResultRaw: string = await aiAgent.executeToolCall('modeler_execute_babylon_code', {
    description: params.description,
    code: params.code,
    budgetScope: 'new_meshes',
    ...(params.maxPolygonsOverride !== undefined ? { maxPolygonsOverride: params.maxPolygonsOverride } : {}),
  });

  if (typeof toolResultRaw === 'string') {
    try {
      const parsed = JSON.parse(toolResultRaw);
      if (parsed && parsed.error) {
        throw new Error(String(parsed.error));
      }
    } catch (e: any) {
      if (e instanceof Error && !e.message.toLowerCase().includes('json')) {
        throw e;
      }
    }
  }

  const newMeshes: Mesh[] = [];
  for (const m of scene.meshes) {
    if (
      !meshesBefore.has(m) &&
      m instanceof Mesh &&
      !m.isDisposed() &&
      m.isEnabled() &&
      !service.isEditorHelper?.(m) &&
      !service.isGizmoMesh?.(m) &&
      m.getTotalVertices() > 0
    ) {
      newMeshes.push(m);
    }
  }

  const newTransformNodes: TransformNode[] = [];
  for (const tn of scene.transformNodes) {
    if (
      !transformNodesBefore.has(tn) &&
      !tn.isDisposed() &&
      !service.isEditorHelper?.(tn)
    ) {
      newTransformNodes.push(tn);
    }
  }

  if (newMeshes.length === 0) {
    for (const tn of newTransformNodes) {
      if (!tn.isDisposed()) tn.dispose(false, false);
    }
    throw new Error('Generated script executed without creating any visible 3D meshes.');
  }

  if (Array.isArray(service.importedMeshes)) {
    for (const m of newMeshes) {
      if (!service.importedMeshes.includes(m)) {
        service.importedMeshes.push(m);
      }
    }
  }

  return { newMeshes, newTransformNodes };
}

/**
 * Extracts the binary `.glb` Blob from a Babylon.js `GLTF2Export.GLBAsync` result.
 */
export function extractGlbBlob(glb: any): Blob | null {
  const fileMap = glb?._glTFData?.files || glb?.files;
  if (!fileMap) return null;
  for (const key of Object.keys(fileMap)) {
    if (key.endsWith('.glb')) {
      const val = fileMap[key];
      if (val instanceof Blob) return val;
      if (val instanceof Uint8Array || val instanceof ArrayBuffer) {
        return new Blob([val as BlobPart], { type: 'model/gltf-binary' });
      }
    }
  }
  return null;
}

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Collects a root node and all non-editor-helper child TransformNodes and Meshes into a Set.
 */
export function collectExportableHierarchy(
  rootNode: TransformNode | Mesh,
  service?: any,
  target: Set<Node> = new Set<Node>()
): Set<Node> {
  target.add(rootNode);
  for (const tn of rootNode.getChildTransformNodes(false)) {
    if (!tn.isDisposed() && !service?.isEditorHelper?.(tn)) {
      target.add(tn);
    }
  }
  for (const m of rootNode.getChildMeshes(false)) {
    if (!m.isDisposed() && !service?.isEditorHelper?.(m) && !service?.isGizmoMesh?.(m)) {
      target.add(m);
    }
  }
  return target;
}

/**
 * Exports a list of root nodes together as a single combined GLB file.
 */
export async function exportNodeRootsAsCombinedGlb(
  app: any,
  roots: Array<TransformNode | Mesh>,
  baseNameInput: string,
  fallbackSlug: string = 'asset_pack'
): Promise<number> {
  const service = app?.service;
  const scene: Scene | undefined = service?.scene;
  if (!scene) throw new Error('No active 3D scene available.');

  const allowedNodes = new Set<Node>();
  let count = 0;
  for (const root of roots) {
    if (!root || root.isDisposed()) continue;
    count += 1;
    collectExportableHierarchy(root, service, allowedNodes);
  }

  if (count === 0) {
    throw new Error('No generated assets in the scene to export yet.');
  }

  const baseName = sanitizeFileSlug(baseNameInput, fallbackSlug);
  const glb = await GLTF2Export.GLBAsync(scene, baseName, {
    shouldExportNode: (node) => allowedNodes.has(node),
  });

  const blob = extractGlbBlob(glb);
  if (!blob) {
    throw new Error('GLB export did not produce a binary file.');
  }

  if (typeof app.triggerDownloadBlob === 'function') {
    app.triggerDownloadBlob(blob, `${baseName}.glb`);
  } else {
    glb.downloadFiles();
  }
  return count;
}

export interface IndividualGlbExportItem {
  label: string;
  slug: string;
  rootNode: TransformNode | Mesh;
  resetRotationOnExport?: boolean;
  buildManifestEntry: (ctx: {
    file: string;
    savedPosition: Vector3;
    savedRotation: Vector3;
    savedRotationQuaternion: Quaternion | null;
  }) => Record<string, any>;
}

/**
 * Exports each root node as its own standalone GLB centered at (0, 0, 0) + a JSON manifest,
 * packaged into a downloadable `.zip` archive.
 */
export async function exportNodeRootsAsIndividualGlbZip(
  app: any,
  items: IndividualGlbExportItem[],
  options: {
    baseNameInput: string;
    fallbackSlug?: string;
    zipSuffix?: string;
    manifestFilename?: string;
    buildManifest: (entries: Array<Record<string, any>>) => Record<string, any>;
  }
): Promise<number> {
  const service = app?.service;
  const scene: Scene | undefined = service?.scene;
  if (!scene) throw new Error('No active 3D scene available.');

  const validItems = items.filter((it) => it.rootNode && !it.rootNode.isDisposed());
  if (validItems.length === 0) {
    throw new Error('No generated assets in the scene to export yet.');
  }

  const zipEntries: ZipEntryInput[] = [];
  const manifestEntries: Array<Record<string, any>> = [];
  const usedSlugs = new Set<string>();

  for (let i = 0; i < validItems.length; i += 1) {
    const item = validItems[i];
    let assetSlug = sanitizeFileSlug(item.slug, `asset_${i + 1}`);
    if (usedSlugs.has(assetSlug)) {
      let suffix = 2;
      while (usedSlugs.has(`${assetSlug}_${suffix}`)) suffix += 1;
      assetSlug = `${assetSlug}_${suffix}`;
    }
    usedSlugs.add(assetSlug);

    const slotNodes = collectExportableHierarchy(item.rootNode, service);
    const savedPos = item.rootNode.position.clone();
    const savedRot = item.rootNode.rotation.clone();
    const savedQuat = item.rootNode.rotationQuaternion ? item.rootNode.rotationQuaternion.clone() : null;

    try {
      item.rootNode.position.set(0, 0, 0);
      if (item.resetRotationOnExport) {
        item.rootNode.rotationQuaternion = null;
        item.rootNode.rotation.set(0, 0, 0);
      }
      item.rootNode.computeWorldMatrix(true);
      for (const tn of item.rootNode.getChildTransformNodes(false)) {
        tn.computeWorldMatrix(true);
      }
      for (const m of item.rootNode.getChildMeshes(false)) {
        m.computeWorldMatrix(true);
      }

      const glb = await GLTF2Export.GLBAsync(scene, assetSlug, {
        shouldExportNode: (node) => slotNodes.has(node),
      });
      const blob = extractGlbBlob(glb);
      if (!blob) {
        throw new Error(`Failed to serialize GLB for "${item.label}".`);
      }

      const bytes = new Uint8Array(await blob.arrayBuffer());
      const fileName = `${assetSlug}.glb`;
      zipEntries.push({ name: fileName, data: bytes });
      manifestEntries.push(
        item.buildManifestEntry({
          file: fileName,
          savedPosition: savedPos,
          savedRotation: savedRot,
          savedRotationQuaternion: savedQuat,
        })
      );
    } finally {
      item.rootNode.position.copyFrom(savedPos);
      item.rootNode.rotation.copyFrom(savedRot);
      item.rootNode.rotationQuaternion = savedQuat;
      item.rootNode.computeWorldMatrix(true);
      for (const tn of item.rootNode.getChildTransformNodes(false)) {
        tn.computeWorldMatrix(true);
      }
      for (const m of item.rootNode.getChildMeshes(false)) {
        m.computeWorldMatrix(true);
      }
    }
  }

  const manifestJson = JSON.stringify(options.buildManifest(manifestEntries), null, 2);
  zipEntries.push({
    name: options.manifestFilename || 'manifest.json',
    data: new TextEncoder().encode(manifestJson),
  });

  const zipBytes = createZipArchive(zipEntries);
  const zipBlob = new Blob([zipBytes as unknown as BlobPart], { type: 'application/zip' });
  const baseName = sanitizeFileSlug(options.baseNameInput, options.fallbackSlug || 'asset_pack');
  const suffix = options.zipSuffix ?? '_assets.zip';

  if (typeof app.triggerDownloadBlob === 'function') {
    app.triggerDownloadBlob(zipBlob, `${baseName}${suffix}`);
  }
  return validItems.length;
}
