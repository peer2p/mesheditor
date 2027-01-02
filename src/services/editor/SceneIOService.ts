import {
  AbstractMesh,
  AnimationGroup,
  Color3,
  FilesInputStore,
  Material,
  Mesh,
  MeshBuilder,
  MultiMaterial,
  Nullable,
  PBRMaterial,
  RawTexture,
  Scene,
  SceneLoader,
  SceneSerializer,
  Skeleton,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { GridMaterial, TerrainMaterial } from '@babylonjs/materials';
import { GLTF2Export, OBJExport, STLExport } from '@babylonjs/serializers';
import {
  ModelCompressor,
  ModelCompressorOptions,
  ModelCompressorStats,
} from '../../compression/ModelCompressor';
import { normalizeWireframeFillModesForGltfExport } from '../../geometry/exportFillModeUtils';
import {
  captureMeshSurfaceSnapshot,
  MeshSurfaceSnapshot,
  restoreMeshSurfaceSnapshot,
} from '../../geometry/facetSurfaceUtils';
import { ColladaConverter } from '../../loaders/ColladaConverter';
import { isGaussianSplatMesh, isGaussianSplatProxyMesh } from '../../splatting';
import type { ExportOptions, MeshEditorProjectData } from '../../types';
import { serializeJsonToBlob } from '../../utils/jsonBlobSerializer';
import { DEFAULT_SCENE_NAME, type MeshEditorServiceHost } from './MeshEditorServiceHost';

/**
 * Domain service for animation playback/selection, scene export/import pipelines,
 * loader interceptors, model compression, sample models, and scene reset/clear.
 */
export class SceneIOService {
  constructor(private readonly host: MeshEditorServiceHost) {}



  /* =========================================================================
     13. ANIMATIONS
     ========================================================================= */
  public loadAnimationsFromScene(): void {
    this.host.animationGroups = this.host.scene.animationGroups.slice();
    if (this.host.animationGroups.length > 0) {
      this.host.activeAnimationGroup = this.host.animationGroups[0];
      const names = this.host.animationGroups.map((ag) => ag.name || 'Animation');
      this.host.events.onAnimationsLoaded?.(names, this.host.activeAnimationGroup);
    } else {
      this.host.activeAnimationGroup = null;
      this.host.events.onAnimationsLoaded?.([], null);
    }
  }

  public selectAnimationGroup(nameOrIndex: string | number): AnimationGroup | null {
    for (const ag of this.host.animationGroups) {
      ag.stop();
    }
    let found: AnimationGroup | undefined;
    if (typeof nameOrIndex === 'number') {
      found = this.host.animationGroups[nameOrIndex];
    } else {
      found = this.host.animationGroups.find((ag) => ag.name === nameOrIndex);
    }
    if (found) {
      this.host.activeAnimationGroup = found;
      this.host.animFrameCurrent = Math.floor(found.from || 0);
      return found;
    }
    return null;
  }

  public playAnimation(loop?: boolean, speed?: number): void {
    if (!this.host.activeAnimationGroup) return;
    // Ensure no other AnimationGroup is running concurrently and fighting the same skeleton
    for (const ag of this.host.scene.animationGroups) {
      if (ag !== this.host.activeAnimationGroup && ag.isPlaying) {
        ag.stop();
      }
    }
    if (speed !== undefined) {
      this.host.activeAnimationGroup.speedRatio = speed;
    }
    const shouldLoop = loop !== undefined ? loop : (this.host.activeAnimationGroup.loopAnimation ?? true);
    if (!this.host.activeAnimationGroup.isPlaying || this.host.activeAnimationGroup.loopAnimation !== shouldLoop) {
      this.host.activeAnimationGroup.play(shouldLoop);
    }
    this.host.isAnimPlaying = true;
    this.host.events.onToast?.(`Animation "${this.host.activeAnimationGroup.name}" playing`, 'info');
  }

  public pauseAnimation(): void {
    if (this.host.activeAnimationGroup) {
      this.host.activeAnimationGroup.pause();
      this.host.isAnimPlaying = false;
    }
  }

  public stopAnimation(): void {
    if (this.host.activeAnimationGroup) {
      this.host.activeAnimationGroup.reset();
      this.host.activeAnimationGroup.stop();
      this.host.isAnimPlaying = false;
      this.host.animFrameCurrent = Math.floor(this.host.activeAnimationGroup.from || 0);
      this.host.events.onAnimProgress?.(this.host.animFrameCurrent);
    }
  }

  public setAnimationLoop(loop: boolean): void {
    if (this.host.activeAnimationGroup) {
      this.host.activeAnimationGroup.loopAnimation = loop;
    }
  }

  public setAnimationSpeed(speed: number): void {
    if (this.host.activeAnimationGroup) {
      this.host.activeAnimationGroup.speedRatio = speed;
    }
  }

  public setAnimFrame(frame: number): void {
    if (this.host.activeAnimationGroup) {
      this.host.activeAnimationGroup.goToFrame(frame);
      this.host.animFrameCurrent = frame;
    }
  }

  public getCurrentAnimFrame(): number {
    if (!this.host.activeAnimationGroup) return 0;
    const animatables = (this.host.activeAnimationGroup as any)._animatables || (this.host.activeAnimationGroup as any).animatables;
    if (animatables && animatables.length > 0 && animatables[0].masterFrame !== undefined) {
      return Math.floor(animatables[0].masterFrame);
    }
    const animators = this.host.activeAnimationGroup.targetedAnimations;
    if (animators && animators.length > 0) {
      const runtime = animators[0].animation.runtimeAnimations;
      if (runtime && runtime.length > 0 && runtime[0].currentFrame !== undefined) {
        return Math.floor(runtime[0].currentFrame);
      }
    }
    return this.host.animFrameCurrent;
  }

  public updateLiveAnimationProgress(): void {
    if (this.host.isAnimPlaying && this.host.activeAnimationGroup && this.host.activeAnimationGroup.isPlaying) {
      const frame = this.getCurrentAnimFrame();
      if (frame !== this.host.animFrameCurrent) {
        this.host.animFrameCurrent = frame;
        this.host.events.onAnimProgress?.(frame);
      }
    }
  }

  /* =========================================================================
     14. EXPORTING
     ========================================================================= */
  public isNodeSelectedForExport(node: any, selectedNodes: any[]): boolean {
    if (!node) return false;
    const selectedSet = new Set(selectedNodes);
    if (selectedSet.has(node)) return true;

    const selectedSkeletons = new Set<Skeleton>();
    const selectedSkeletonIds = new Set<string>();

    for (const sel of selectedNodes) {
      if (sel instanceof AbstractMesh && (sel as Mesh).skeleton) {
        selectedSkeletons.add((sel as Mesh).skeleton!);
        if ((sel as Mesh).skeleton!.id) {
          selectedSkeletonIds.add((sel as Mesh).skeleton!.id);
        }
      } else if (sel?.metadata?.isBoneNode && sel.metadata?.skeletonId) {
        selectedSkeletonIds.add(sel.metadata.skeletonId);
      }
    }

    for (const skel of this.host.scene.skeletons) {
      if (selectedSkeletons.has(skel) || selectedSkeletonIds.has(skel.id)) {
        selectedSkeletons.add(skel);
        if (skel.id) selectedSkeletonIds.add(skel.id);
        continue;
      }
      for (const bone of skel.bones) {
        const linked = bone.getTransformNode();
        if (linked && selectedSet.has(linked)) {
          selectedSkeletons.add(skel);
          if (skel.id) selectedSkeletonIds.add(skel.id);
          break;
        }
      }
    }

    // Include skinned meshes whose skeleton has a selected bone transform node
    if (
      node instanceof AbstractMesh &&
      (node as Mesh).skeleton &&
      (selectedSkeletons.has((node as Mesh).skeleton!) ||
        selectedSkeletonIds.has((node as Mesh).skeleton!.id))
    ) {
      return true;
    }

    // Include linked bone transform nodes of any selected skinned mesh or selected bone
    for (const skel of selectedSkeletons) {
      for (const bone of skel.bones) {
        if (bone.getTransformNode() === node) {
          return true;
        }
      }
    }
    if (
      node?.metadata?.isBoneNode &&
      node.metadata?.skeletonId &&
      selectedSkeletonIds.has(node.metadata.skeletonId)
    ) {
      return true;
    }

    // Check if any ancestor is in selectedSet (child of selected parent/group)
    let parent = node.parent;
    while (parent) {
      if (selectedSet.has(parent)) return true;
      parent = parent.parent;
    }

    // Check if any descendant is in selectedSet (parent/group of selected child)
    const hasSelectedDescendant = (n: any): boolean => {
      if (!n || !n.getChildren) return false;
      for (const child of n.getChildren()) {
        if (selectedSet.has(child) || hasSelectedDescendant(child)) return true;
      }
      return false;
    };

    return hasSelectedDescendant(node);
  }

  public shouldExportNode(node: any, selectedOnly: boolean = false): boolean {
    if (!node) return false;
    if (node.isDisposed && node.isDisposed()) return false;
    if (this.host.isEditorHelper(node)) return false;
    // Exclude editor camera/lights and any unnamed utility cameras/lights from model exports
    if (node === this.host.camera || node === this.host.ambientLight || node === this.host.sunLight) return false;
    if (node.isEnabled && !node.isEnabled(true)) return false;
    if (node instanceof AbstractMesh && !this.host.importedMeshes.includes(node as Mesh)) return false;
    if (selectedOnly && !this.isNodeSelectedForExport(node, this.host.selectedNodes)) return false;
    return true;
  }

  /**
   * Collects all referenced Texture instances from a set of materials (covering active
   * and nested PBR/Standard/Terrain texture slots) and ensures every texture serializes
   * with a clean non-data name and an embedded `data:image/...;base64,...` buffer so
   * saved `.babylon` files are 100% self-contained and reload with all textures intact.
   * Returns a restore callback that reverts all temporary property changes after export.
   */
  private async prepareTexturesForBabylonSerialization(materials: Iterable<Material>): Promise<() => void> {
    const textures = new Set<Texture>();

    const collectTex = (candidate: any) => {
      if (!candidate || candidate.isCube || candidate.isRenderTarget || candidate.isVideo) return;
      if (candidate instanceof Texture) {
        textures.add(candidate);
      }
    };

    for (const mat of materials) {
      if (!mat) continue;
      if (typeof mat.getActiveTextures === 'function') {
        for (const t of mat.getActiveTextures()) {
          collectTex(t);
        }
      }
      if (mat instanceof PBRMaterial) {
        collectTex(mat.albedoTexture);
        collectTex(mat.bumpTexture);
        collectTex(mat.metallicTexture);
        collectTex(mat.microSurfaceTexture);
        collectTex(mat.reflectivityTexture);
        collectTex(mat.ambientTexture);
        collectTex(mat.opacityTexture);
        collectTex(mat.emissiveTexture);
        collectTex(mat.lightmapTexture);
        collectTex(mat.metallicReflectanceTexture);
        collectTex(mat.reflectanceTexture);
        collectTex(mat.clearCoat?.texture);
        collectTex(mat.clearCoat?.bumpTexture);
        collectTex(mat.clearCoat?.textureRoughness);
        collectTex(mat.sheen?.texture);
        collectTex(mat.sheen?.textureRoughness);
        collectTex(mat.subSurface?.thicknessTexture);
        collectTex(mat.anisotropy?.texture);
        collectTex(mat.iridescence?.texture);
        collectTex(mat.iridescence?.thicknessTexture);
      } else if (mat instanceof StandardMaterial) {
        collectTex(mat.diffuseTexture);
        collectTex(mat.bumpTexture);
        collectTex(mat.specularTexture);
        collectTex(mat.ambientTexture);
        collectTex(mat.opacityTexture);
        collectTex(mat.emissiveTexture);
        collectTex(mat.lightmapTexture);
      } else if (mat instanceof TerrainMaterial) {
        collectTex(mat.mixTexture);
        collectTex(mat.diffuseTexture1);
        collectTex(mat.diffuseTexture2);
        collectTex(mat.diffuseTexture3);
        collectTex(mat.bumpTexture1);
        collectTex(mat.bumpTexture2);
        collectTex(mat.bumpTexture3);
      }
    }

    const bytesToBase64 = (bytes: Uint8Array): string => {
      const nodeBuffer = (
        globalThis as unknown as { Buffer?: { from(data: Uint8Array): { toString(enc: string): string } } }
      ).Buffer;
      if (nodeBuffer) {
        return nodeBuffer.from(bytes).toString('base64');
      }
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        const sub = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
        binary += String.fromCharCode.apply(null, Array.from(sub));
      }
      return typeof btoa === 'function' ? btoa(binary) : '';
    };

    const detectImageMime = (bytes: Uint8Array, fallback = 'image/png'): string => {
      if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
        return 'image/png';
      }
      if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return 'image/jpeg';
      }
      if (bytes.length >= 4 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
        return 'image/webp';
      }
      return fallback;
    };

    const resolveDataUrl = async (tex: Texture): Promise<string> => {
      const isBase64ImageDataUrl = (u: string): boolean =>
        /^data:image\/[a-zA-Z0-9+.-]+;base64,/i.test(u);

      if (typeof tex.url === 'string' && isBase64ImageDataUrl(tex.url)) {
        return tex.url;
      }

      const resolved = this.host.resolveTextureImageUrl(tex);
      if (resolved && isBase64ImageDataUrl(resolved)) {
        return resolved;
      }

      const blobCandidate =
        (typeof tex.url === 'string' && tex.url.startsWith('blob:') ? tex.url : '') ||
        (resolved && resolved.startsWith('blob:') ? resolved : '');
      if (blobCandidate && typeof fetch === 'function') {
        try {
          const resp = await fetch(blobCandidate);
          if (resp.ok) {
            const buf = await resp.arrayBuffer();
            const bytes = new Uint8Array(buf);
            if (bytes.length > 0) {
              const headerMime = (resp.headers.get('content-type') || '').split(';')[0].trim();
              const mimeType = headerMime.startsWith('image/') ? headerMime : detectImageMime(bytes);
              const b64 = bytesToBase64(bytes);
              if (b64) return `data:${mimeType};base64,${b64}`;
            }
          }
        } catch {
          // Fall through to canvas / pixel readback
        }
      }

      if (typeof document !== 'undefined') {
        const source = (tex as any)._texture?._source;
        const isDrawableSource =
          source &&
          ((typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement && source.naturalWidth > 0) ||
            (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap && source.width > 0) ||
            (typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement && source.width > 0));
        if (isDrawableSource) {
          try {
            const w = (source as any).naturalWidth || (source as any).width;
            const h = (source as any).naturalHeight || (source as any).height;
            if (w > 0 && h > 0) {
              const canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(source, 0, 0, w, h);
                const dataUrl = canvas.toDataURL('image/png');
                if (isBase64ImageDataUrl(dataUrl)) return dataUrl;
              }
            }
          } catch {
            // Fall through to GPU pixel readback
          }
        }

        // GPU readback fallback (e.g. RawTexture or GLB textures whose CPU buffer was cleared)
        try {
          const size = tex.getSize();
          if (size && size.width > 0 && size.height > 0 && typeof tex.readPixels === 'function') {
            const pixels = await tex.readPixels();
            const pixelCount = size.width * size.height * 4;
            if (pixels && (pixels instanceof Float32Array ? pixels.length >= pixelCount : pixels.byteLength >= pixelCount)) {
              let rgba: Uint8ClampedArray;
              if (pixels instanceof Float32Array) {
                rgba = new Uint8ClampedArray(pixelCount);
                for (let i = 0; i < pixelCount; i++) {
                  rgba[i] = Math.max(0, Math.min(255, Math.round(pixels[i] * 255)));
                }
              } else {
                rgba = new Uint8ClampedArray(
                  pixels.buffer,
                  pixels.byteOffset,
                  pixelCount
                );
              }
              const srcCanvas = document.createElement('canvas');
              srcCanvas.width = size.width;
              srcCanvas.height = size.height;
              const srcCtx = srcCanvas.getContext('2d');
              if (srcCtx) {
                srcCtx.putImageData(new ImageData(new Uint8ClampedArray(rgba), size.width, size.height), 0, 0);
                if (tex.invertY) {
                  const flipped = document.createElement('canvas');
                  flipped.width = size.width;
                  flipped.height = size.height;
                  const fCtx = flipped.getContext('2d');
                  if (fCtx) {
                    fCtx.translate(0, size.height);
                    fCtx.scale(1, -1);
                    fCtx.drawImage(srcCanvas, 0, 0);
                    const dataUrl = flipped.toDataURL('image/png');
                    if (isBase64ImageDataUrl(dataUrl)) return dataUrl;
                  }
                }
                const dataUrl = srcCanvas.toDataURL('image/png');
                if (isBase64ImageDataUrl(dataUrl)) return dataUrl;
              }
            }
          }
        } catch {
          // Ignore readback errors in headless/NullEngine environments
        }
      }

      return '';
    };

    const restorations: Array<{ tex: Texture; name: string; url: Nullable<string>; buffer: any }> = [];
    let texIdx = 0;

    for (const tex of textures) {
      texIdx++;
      const origName = tex.name;
      const origUrl = tex.url;
      const origBuffer = (tex as any)._buffer;

      const dataUrl = await resolveDataUrl(tex);
      const mimeExtMatch = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,/i);
      const ext = mimeExtMatch ? (mimeExtMatch[1].toLowerCase() === 'jpeg' ? 'jpg' : mimeExtMatch[1].toLowerCase()) : 'png';
      const needsCleanName =
        !origName ||
        origName.startsWith('data:') ||
        origName.startsWith('blob:');
      const cleanName = needsCleanName ? `texture_${texIdx}.${ext}` : origName;

      if (dataUrl) {
        restorations.push({ tex, name: origName, url: origUrl, buffer: origBuffer });
        tex.name = cleanName;
        (tex as any)._buffer = dataUrl;
        // Keep url clean (non-data, non-blob) so SceneSerializer embeds the payload once in `base64String`
        // without duplicating megabytes or leaking unresolvable glTF `data:<uuid>#imageN` URLs.
        tex.url = cleanName;
      } else if (needsCleanName) {
        restorations.push({ tex, name: origName, url: origUrl, buffer: origBuffer });
        tex.name = cleanName;
      }
    }

    return () => {
      for (let i = restorations.length - 1; i >= 0; i--) {
        const { tex, name, url, buffer } = restorations[i];
        if (!tex) continue;
        tex.name = name;
        tex.url = url;
        (tex as any)._buffer = buffer;
      }
    };
  }

  public async exportCurrentModel(options?: Partial<ExportOptions>): Promise<void> {
    const selectedOnly = options?.selectedOnly ?? this.host.exportParams.selectedOnly ?? false;
    const saveIntent = options?.saveIntent ?? 'export';
    const defaultFilename = selectedOnly
      ? this.host.getSuggestedExportFilename(true)
      : this.host.exportParams.filename || this.host.sceneName;
    const opts: ExportOptions = {
      format: (options?.format || this.host.exportParams.format || 'glb') as ExportOptions['format'],
      filename: this.host.sanitizeSceneName(options?.filename || defaultFilename),
      selectedOnly,
      saveIntent,
      compression: options?.compression ?? this.host.exportParams.compression,
      textureOptimization: options?.textureOptimization ?? this.host.exportParams.textureOptimization,
    };

    const format = opts.format.toLowerCase() as ExportOptions['format'];
    const isSceneSave = saveIntent === 'save' || saveIntent === 'save-as';
    this.host.events.onStatusChanged?.(
      isSceneSave ? 'Saving scene...' : `Exporting as ${format.toUpperCase()}...`,
      true
    );

    // Temporarily suspend the multi-selection proxy node so selected meshes are restored
    // to their real parents & world transforms (prevents Babylon's inherited `doNotSerialize`
    // from dropping every selected mesh and prevents proxy-offset transforms in exports).
    const hadSelectionProxy = this.host.selectionProxyActive;
    if (hadSelectionProxy) {
      this.host.clearSelectionProxy();
    }

    // Fuse any unmerged decals into their target meshes prior to export
    if (this.host.decalController && this.host.decalController.getUnmergedDecals().length > 0) {
      this.host.decalController.mergeAllDecalsIntoMeshes();
    }

    // Restore materials & clean up temporary weight heatmap vertex colors and ensure bone nodes before export
    this.host.weightPaintController?.prepareMeshesForExport();
    await this.host.texturePaintController?.prepareMeshesForExport();
    if (format === 'glb' || format === 'gltf') {
      await this.host.heightmapController?.prepareMeshesForExport();
    } else if (format === 'babylon') {
      await this.host.heightmapController?.prepareTexturesForBabylonSerialization();
    }

    const shouldExport = (node: any) =>
      this.shouldExportNode(node, opts.selectedOnly) &&
      (format === 'babylon' || (!isGaussianSplatMesh(node) && !isGaussianSplatProxyMesh(node)));
    const restoreWireframeFillModes =
      format === 'glb' || format === 'gltf' ? normalizeWireframeFillModesForGltfExport(this.host.scene) : null;
    const restoreViewportShading = this.host.suspendViewportShadingForExport();

    // Non-destructive export-time geometry & texture optimization snapshots
    const preExportSurfaceSnapshots: Array<{ mesh: Mesh; snapshot: MeshSurfaceSnapshot }> = [];
    const preExportTextureReplacements: Array<{ oldTex: Texture; newTex: Texture }> = [];
    let useDracoCompression = false;

    const isMeshFormat = format === 'glb' || format === 'gltf' || format === 'obj' || format === 'stl';
    const isGltfFormat = format === 'glb' || format === 'gltf';

    try {
      if (isMeshFormat && opts.compression && opts.compression.preset !== 'none') {
        const targetMeshes = this.host.importedMeshes.filter((m) => !m.isDisposed() && shouldExport(m));
        const comp = opts.compression;
        const preset = opts.compression.preset;
        const decimatePercent = Math.max(0, Math.min(80, comp.decimatePercent ?? (preset === 'decimate_50' ? 50 : 0)));
        const simplifyRatio = (100 - decimatePercent) / 100;
        const resolved = ModelCompressor.resolveOptions({
          preset,
          weldVertices: comp.weldVertices,
          removeDegenerateFaces: comp.removeDegenerateFaces,
          removeUnusedVertices: comp.removeUnusedVertices,
          dracoCompression: comp.dracoCompression,
          simplifyMesh: simplifyRatio < 1.0,
          simplifyRatio,
          exportFormat: format,
        });

        useDracoCompression = isGltfFormat && !!resolved.dracoCompression;

        const needsGeometryPass =
          targetMeshes.length > 0 &&
          (resolved.weldVertices || resolved.removeDegenerateFaces || resolved.removeUnusedVertices || resolved.simplifyMesh);

        if (needsGeometryPass) {
          this.host.events.onStatusChanged?.('Optimizing geometry for export...', true);
          for (const m of targetMeshes) {
            preExportSurfaceSnapshots.push({
              mesh: m,
              snapshot: captureMeshSurfaceSnapshot(m),
            });
          }
          await ModelCompressor.optimizeMeshes(targetMeshes, resolved);
        }
      }

      if (isGltfFormat && opts.textureOptimization?.enabled) {
        const textures = this.host.scanSceneTextures();
        if (textures.length > 0) {
          this.host.events.onStatusChanged?.('Optimizing textures to WebP for export...', true);
          const quality = Math.max(0.1, Math.min(1, (opts.textureOptimization.quality ?? 80) / 100));
          const maxResolution = opts.textureOptimization.maxResolution ?? 1024;
          for (const tex of textures) {
            try {
              const optimizedTexture = await this.host.convertTextureToWebP(tex, quality, maxResolution, {
                preserveDataPrecision: true,
              });
              if (optimizedTexture) {
                this.host.replaceTextureInAllMaterials(tex, optimizedTexture);
                preExportTextureReplacements.push({ oldTex: tex, newTex: optimizedTexture });
              }
            } catch (e) {
              console.warn('Failed to optimize texture for export:', tex.name, e);
            }
          }
        }
      }

      let exportedBlob: Blob | null = null;
      let downloadFallback: (() => void) | null = null;

      if (format === 'splat' || format === 'ply') {
        const targetSplat = this.host.gaussianSplatController.getActiveSplatMesh();
        if (!targetSplat) {
          throw new Error('No Gaussian Splat mesh is active in the scene to export.');
        }
        exportedBlob = this.host.gaussianSplatController.exportSplatBlob(targetSplat, format, true);
        downloadFallback = () => {
          const url = URL.createObjectURL(exportedBlob!);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${opts.filename}.${format}`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 5000);
        };
      } else if (format === 'glb') {
        const glb = await GLTF2Export.GLBAsync(this.host.scene, opts.filename, {
          shouldExportNode: shouldExport,
          ...(useDracoCompression ? { meshCompressionMethod: 'Draco' as const } : {}),
        });
        const fileMap = (glb as any)._glTFData?.files || (glb as any).files;
        if (fileMap) {
          for (const k in fileMap) {
            if (k.endsWith('.glb')) {
              exportedBlob = fileMap[k] as Blob;
              break;
            }
          }
        }
        downloadFallback = () => glb.downloadFiles();
      } else if (format === 'gltf') {
        const gltf = await GLTF2Export.GLTFAsync(this.host.scene, opts.filename, {
          shouldExportNode: shouldExport,
          ...(useDracoCompression ? { meshCompressionMethod: 'Draco' as const } : {}),
        });
        const fileMap = (gltf as any)._glTFData?.files || (gltf as any).files;
        if (fileMap) {
          for (const k in fileMap) {
            if (k.endsWith('.gltf')) {
              const val = fileMap[k];
              exportedBlob = val instanceof Blob ? val : new Blob([val], { type: 'model/gltf+json' });
              break;
            }
          }
        }
        downloadFallback = () => gltf.downloadFiles();
      } else if (format === 'obj') {
        const meshes = this.host.importedMeshes.filter((m) => shouldExport(m));
        const objText = OBJExport.OBJ(meshes as any, false, '', true);
        exportedBlob = new Blob([objText], { type: 'text/plain' });
        downloadFallback = () => {
          const url = URL.createObjectURL(exportedBlob!);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${opts.filename}.obj`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 5000);
        };
      } else if (format === 'stl') {
        const meshes = this.host.importedMeshes.filter((m) => shouldExport(m));
        const stlData = STLExport.CreateSTL(meshes, false, opts.filename, true, true);
        exportedBlob = new Blob([stlData as any], { type: 'application/sla' });
        downloadFallback = () => {
          STLExport.CreateSTL(meshes, true, opts.filename, true, true);
        };
      } else if (format === 'babylon') {
        const projectData: MeshEditorProjectData = {
          version: 1,
          generator: 'MeshEditor',
          timestamp: Date.now(),
          tools: {
            voxelPainter:
              this.host.voxelPainter.blocks.size > 0
                ? {
                    voxelSize: this.host.voxelPainter.voxelSize,
                    paletteId: this.host.voxelPainter.currentPaletteId,
                    atlasId: this.host.voxelPainter.currentAtlasId,
                    voxelData: this.host.voxelPainter.exportVoxelData(),
                  }
                : undefined,
            pathExtrusion:
              this.host.pathExtrusion && this.host.pathExtrusion.paths.length > 0
                ? this.host.pathExtrusion.exportState()
                : undefined,
            pathWays:
              this.host.pathExtrusion && this.host.pathExtrusion.paths.length > 0
                ? this.host.pathExtrusion.exportState()
                : undefined,
            heightmap: this.host.heightmapController?.exportState(),
            shaderStudio: this.host.shaderStudioStateProvider?.exportState(),
            parametricGenerator: this.host.parametricGeneratorStateProvider?.exportState(),
            modularKit: this.host.modularKitStateProvider?.exportState(),
          },
        };

        this.host.scene.metadata = { ...(this.host.scene.metadata || {}), meshEditor: projectData };

        const originalDoNotSerialize = new Map<any, boolean>();
        const markDoNotSerialize = (target: any, value: boolean): void => {
          if (!target) return;
          if (!originalDoNotSerialize.has(target)) {
            const ownFlag = Object.prototype.hasOwnProperty.call(target, '_doNotSerialize')
              ? !!target._doNotSerialize
              : !!target.doNotSerialize;
            originalDoNotSerialize.set(target, ownFlag);
          }
          target.doNotSerialize = value;
        };

        // Determine exported meshes and collect only the materials, multiMaterials,
        // skeletons, bone nodes, and ancestor containers actively referenced by them.
        const exportedMeshes = new Set<AbstractMesh>();
        const usedMaterials = new Set<Material>();
        const usedMultiMaterials = new Set<MultiMaterial>();
        const usedSkeletons = new Set<Skeleton>();
        const usedSkeletonIds = new Set<string>();
        const usedBoneTransformNodes = new Set<any>();

        for (const mesh of this.host.scene.meshes) {
          if (!mesh) continue;
          const includeMesh = this.shouldExportNode(mesh, opts.selectedOnly) && mesh !== this.host.gridMesh;
          if (includeMesh) {
            exportedMeshes.add(mesh);
            if (mesh.material instanceof MultiMaterial) {
              usedMultiMaterials.add(mesh.material);
              for (const subMat of mesh.material.subMaterials) {
                if (subMat) usedMaterials.add(subMat);
              }
            } else if (mesh.material) {
              usedMaterials.add(mesh.material);
            }
            if (mesh.skeleton) {
              usedSkeletons.add(mesh.skeleton);
              if (mesh.skeleton.id) usedSkeletonIds.add(mesh.skeleton.id);
              for (const bone of mesh.skeleton.bones) {
                const linked = bone.getTransformNode();
                if (linked) usedBoneTransformNodes.add(linked);
              }
            }
          }
        }

        // Preserve every non-helper ancestor of exported meshes (e.g. 0-vertex root Meshes
        // or TransformNode groups). Babylon inherits `doNotSerialize` from parent nodes,
        // so marking any ancestor `doNotSerialize = true` would drop all its child meshes.
        const requiredAncestors = new Set<any>();
        for (const mesh of exportedMeshes) {
          let parent: any = mesh.parent;
          while (parent) {
            if (parent.isDisposed?.() || this.host.isEditorHelper(parent)) break;
            requiredAncestors.add(parent);
            parent = parent.parent;
          }
        }

        const excludedEditorNodes: any[] = [
          this.host.camera,
          this.host.ambientLight,
          this.host.sunLight,
          this.host.gridMesh,
          this.host.facetHighlightMesh,
          this.host.selectionProxyNode,
        ];
        for (const node of excludedEditorNodes) {
          markDoNotSerialize(node, true);
        }

        for (const mesh of this.host.scene.meshes) {
          markDoNotSerialize(mesh, !exportedMeshes.has(mesh) && !requiredAncestors.has(mesh));
        }

        for (const tNode of this.host.scene.transformNodes) {
          if (!tNode) continue;
          let excludeNode = !requiredAncestors.has(tNode) && !this.shouldExportNode(tNode, opts.selectedOnly);
          if (!excludeNode && !requiredAncestors.has(tNode) && tNode.metadata?.isBoneNode) {
            const belongsToExportedRig =
              usedBoneTransformNodes.has(tNode) ||
              (typeof tNode.metadata?.skeletonId === 'string' &&
                usedSkeletonIds.has(tNode.metadata.skeletonId));
            if (!belongsToExportedRig) {
              excludeNode = true;
            }
          }
          markDoNotSerialize(tNode, excludeNode);
        }

        // Exclude editor helper materials (especially GridMaterial, which breaks standard
        // Babylon loaders when @babylonjs/materials is not registered) and unused/orphaned materials.
        for (const mat of this.host.scene.materials) {
          if (!mat) continue;
          const excludeMat = mat instanceof GridMaterial || !usedMaterials.has(mat);
          markDoNotSerialize(mat, excludeMat);
        }

        // Exclude orphaned skeletons not referenced by any exported mesh.
        for (const skel of this.host.scene.skeletons) {
          if (!skel) continue;
          markDoNotSerialize(skel, !usedSkeletons.has(skel));
        }

        const restoreBabylonTextures = await this.prepareTexturesForBabylonSerialization(usedMaterials);

        try {
          const serialized = await SceneSerializer.SerializeAsync(this.host.scene);

          // SceneSerializer does not check doNotSerialize on multiMaterials, so filter out orphaned entries.
          if (Array.isArray(serialized.multiMaterials)) {
            const usedMultiMatUniqueIds = new Set<number>();
            const usedMultiMatIds = new Set<string>();
            for (const mm of usedMultiMaterials) {
              if (typeof mm.uniqueId === 'number') usedMultiMatUniqueIds.add(mm.uniqueId);
              if (typeof mm.id === 'string') usedMultiMatIds.add(mm.id);
            }
            serialized.multiMaterials = serialized.multiMaterials.filter((mm: any) => {
              if (typeof mm?.uniqueId === 'number') {
                return usedMultiMatUniqueIds.has(mm.uniqueId);
              }
              return typeof mm?.id === 'string' && usedMultiMatIds.has(mm.id);
            });
          }

          // Strip internal editor effect layers (e.g. editor_highlight).
          if (Array.isArray(serialized.effectLayers)) {
            serialized.effectLayers = serialized.effectLayers.filter(
              (layer: any) =>
                layer &&
                layer.name !== 'editor_highlight' &&
                !String(layer.name || '').startsWith('editor_')
            );
          }

          // Strip the editor's built-in procedural daylight cubemap (recreated on startup;
          // serializing it bloats the file with 6 BMP data URLs concatenated into url).
          if (
            serialized.environmentTexture &&
            (serialized.environmentTexture === 'procedural_daylight_env' ||
              serialized.environmentTexture?.name === 'procedural_daylight_env')
          ) {
            delete serialized.environmentTexture;
          }

          // Remove activeCameraID if it points to a camera that was not serialized (e.g. editorCamera).
          if (serialized.activeCameraID !== undefined) {
            const exportedCameraIds = new Set(
              Array.isArray(serialized.cameras) ? serialized.cameras.map((c: any) => c?.id) : []
            );
            if (!exportedCameraIds.has(serialized.activeCameraID)) {
              delete serialized.activeCameraID;
            }
          }

          // Guard against silently saving an empty .babylon file with 0 meshes.
          const serializedMeshCount = Array.isArray(serialized.meshes) ? serialized.meshes.length : 0;
          const hasEmbeddedToolState = !!(
            projectData.tools.voxelPainter ||
            projectData.tools.pathExtrusion ||
            projectData.tools.heightmap ||
            projectData.tools.shaderStudio
          );
          if (serializedMeshCount === 0) {
            if (opts.selectedOnly) {
              throw new Error(
                'No exportable meshes found in the current selection. Select one or more meshes or disable "Export selected objects only".'
              );
            }
            const hasUserMeshes = this.host.importedMeshes.some((m) => !m.isDisposed());
            if (hasUserMeshes) {
              throw new Error(
                'No exportable meshes were serialized. Ensure your meshes and their parent groups are enabled.'
              );
            }
            if (!hasEmbeddedToolState) {
              throw new Error('No meshes or project data available to export.');
            }
          }

          exportedBlob = serializeJsonToBlob(serialized, 'application/json');
          downloadFallback = () => {
            const url = URL.createObjectURL(exportedBlob!);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${opts.filename}.babylon`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
          };
        } finally {
          restoreBabylonTextures();
          for (const [target, original] of originalDoNotSerialize.entries()) {
            target.doNotSerialize = original;
          }
        }
      }

      let handledByAdapter = false;
      if (exportedBlob && this.host.events.onExportModel) {
        handledByAdapter = !!(await this.host.events.onExportModel(exportedBlob, opts.filename, format, saveIntent));
      }

      if (!handledByAdapter && downloadFallback) {
        downloadFallback();
        if (isSceneSave && !opts.selectedOnly) {
          this.host.markDocumentClean();
        }
        const sizeNote =
          exportedBlob && (preExportSurfaceSnapshots.length > 0 || preExportTextureReplacements.length > 0 || useDracoCompression)
            ? ` (${exportedBlob.size < 1024 * 1024 ? `${(exportedBlob.size / 1024).toFixed(1)} KB` : `${(exportedBlob.size / (1024 * 1024)).toFixed(2)} MB`})`
            : '';
        if (isSceneSave) {
          this.host.events.onToast?.(`Scene saved as "${opts.filename}.${format}"!`, 'success');
          this.host.events.onStatusChanged?.('Scene saved');
        } else {
          this.host.events.onToast?.(`Model successfully exported as ${format.toUpperCase()}${sizeNote}!`, 'success');
          this.host.events.onStatusChanged?.('Export complete');
        }
      } else if (handledByAdapter) {
        this.host.events.onStatusChanged?.('Ready');
      }
    } catch (err: any) {
      console.error('Export error:', err);
      this.host.events.onToast?.(`Export failed: ${err.message || err}`, 'error');
      this.host.events.onStatusChanged?.('Export error');
    } finally {
      restoreViewportShading();
      restoreWireframeFillModes?.();
      // Restore non-destructive export-time texture replacements
      for (let i = preExportTextureReplacements.length - 1; i >= 0; i--) {
        const { oldTex, newTex } = preExportTextureReplacements[i];
        try {
          this.host.replaceTextureInAllMaterials(newTex, oldTex);
          newTex.dispose();
        } catch {
          // Ignore disposal errors
        }
      }
      // Restore non-destructive export-time geometry snapshots (including subMeshes & tangents)
      for (const entry of preExportSurfaceSnapshots) {
        if (!entry.mesh.isDisposed()) {
          restoreMeshSurfaceSnapshot(entry.mesh, entry.snapshot);
        }
      }
      this.host.heightmapController?.restoreMeshesAfterExport();
      this.host.texturePaintController?.restoreAfterExport();
      this.host.weightPaintController?.restoreMeshesAfterExport();
      if (hadSelectionProxy && this.host.selectedNodes.filter((n) => !n.isDisposed()).length > 1) {
        this.host.setupSelectionProxy();
      }
    }
  }

  public async exportToGLBBlob(filename: string = 'model'): Promise<Blob> {
    const hadSelectionProxy = this.host.selectionProxyActive;
    if (hadSelectionProxy) {
      this.host.clearSelectionProxy();
    }
    if (this.host.decalController && this.host.decalController.getUnmergedDecals().length > 0) {
      this.host.decalController.mergeAllDecalsIntoMeshes();
    }
    this.host.weightPaintController?.prepareMeshesForExport();
    await this.host.texturePaintController?.prepareMeshesForExport();
    await this.host.heightmapController?.prepareMeshesForExport();
    const restoreWireframeFillModes = normalizeWireframeFillModesForGltfExport(this.host.scene);
    const restoreViewportShading = this.host.suspendViewportShadingForExport();
    try {
      const shouldExport = (node: any) => this.shouldExportNode(node, false);
      const glb = await GLTF2Export.GLBAsync(this.host.scene, filename, {
        shouldExportNode: shouldExport,
      });

      const fileMap = (glb as any)._glTFData?.files || (glb as any).files;
      if (fileMap) {
        for (const k in fileMap) {
          if (k.endsWith('.glb')) {
            return fileMap[k] as Blob;
          }
        }
      }

      // Fallback: intercept download
      return new Promise<Blob>((resolve, reject) => {
        const originalCreateObjectURL = URL.createObjectURL;
        URL.createObjectURL = (blob: any) => {
          URL.createObjectURL = originalCreateObjectURL;
          resolve(blob);
          return originalCreateObjectURL(blob);
        };
        try {
          glb.downloadFiles();
        } catch (err) {
          URL.createObjectURL = originalCreateObjectURL;
          reject(err);
        }
      });
    } finally {
      restoreViewportShading();
      restoreWireframeFillModes();
      this.host.heightmapController?.restoreMeshesAfterExport();
      this.host.texturePaintController?.restoreAfterExport();
      this.host.weightPaintController?.restoreMeshesAfterExport();
      if (hadSelectionProxy && this.host.selectedNodes.filter((n) => !n.isDisposed()).length > 1) {
        this.host.setupSelectionProxy();
      }
    }
  }

  /**
   * Compresses the currently selected mesh or all visible scene meshes.
   * Performs lossless vertex deduplication, degenerate facet culling, and unused buffer cleanup.
   * Full Undo / Redo history is recorded.
   */
  public async compressActiveModel(
    options?: Partial<ModelCompressorOptions>
  ): Promise<ModelCompressorStats> {
    const targetMeshes = this.host.selectedMesh
      ? [this.host.selectedMesh]
      : this.host.importedMeshes.filter((m) => !m.isDisposed() && m.isEnabled());

    if (targetMeshes.length === 0) {
      throw new Error('No 3D meshes available in scene to compress.');
    }

    // Capture full pre-compression surface snapshots (including subMeshes, tangents, materials) for undo
    const preSnapshots = targetMeshes.map((m) => ({
      mesh: m,
      snapshot: captureMeshSurfaceSnapshot(m),
    }));

    const stats = await ModelCompressor.optimizeMeshes(targetMeshes, options);

    // Capture full post-compression surface snapshots for redo
    const postSnapshots = targetMeshes.map((m) => ({
      mesh: m,
      snapshot: captureMeshSurfaceSnapshot(m),
    }));

    this.host.recordAction({
      name: `Compress Model (${stats.duplicateVerticesRemoved} duplicate verts welded, ${stats.degenerateFacesRemoved} faces cleaned)`,
      undo: () => {
        for (const entry of preSnapshots) {
          if (!entry.mesh.isDisposed()) {
            restoreMeshSurfaceSnapshot(entry.mesh, entry.snapshot);
          }
        }
        this.host.updateStats();
        this.host.events.onSceneModified?.();
      },
      redo: () => {
        for (const entry of postSnapshots) {
          if (!entry.mesh.isDisposed()) {
            restoreMeshSurfaceSnapshot(entry.mesh, entry.snapshot);
          }
        }
        this.host.updateStats();
        this.host.events.onSceneModified?.();
      },
    });

    this.host.updateStats();
    this.host.events.onSceneModified?.();
    return stats;
  }

  /**
   * Compresses active scene meshes and exports them directly to the chosen format (GLB, glTF, OBJ, STL)
   * with optional Draco compression.
   */
  public async exportCompressedActiveModel(
    options?: Partial<ModelCompressorOptions>,
    filename?: string
  ): Promise<{ blob: Blob; filename: string; size: number }> {
    if (this.host.decalController && this.host.decalController.getUnmergedDecals().length > 0) {
      this.host.decalController.mergeAllDecalsIntoMeshes();
    }
    const targetMeshes = this.host.selectedMesh
      ? [this.host.selectedMesh]
      : this.host.importedMeshes.filter((m) => !m.isDisposed() && m.isEnabled());

    if (targetMeshes.length === 0) {
      throw new Error('No 3D meshes available in scene to export.');
    }

    const baseName = filename || this.host.currentFilename || 'compressed_model';
    await this.host.texturePaintController?.prepareMeshesForExport();
    await this.host.heightmapController?.prepareMeshesForExport();
    try {
      return await ModelCompressor.exportCompressedModel(this.host.scene, targetMeshes, baseName, options);
    } finally {
      this.host.heightmapController?.restoreMeshesAfterExport();
      this.host.texturePaintController?.restoreAfterExport();
    }
  }

  /* =========================================================================
     15. FILE LOADING & SCENE MANAGEMENT
     ========================================================================= */
  public setupLoaderInterceptors(): void {
    this.host.loaderObserver = SceneLoader.OnPluginActivatedObservable.add((loader) => {
      if (loader.name === 'gltf') {
        const gltfLoader = loader as any;
        gltfLoader.preprocessUrlAsync = async (url: string, rootUrl?: string): Promise<string> => {
          return await this.preprocessLoaderUrl(url, rootUrl);
        };
      } else if (loader.name === 'splat') {
        const splatLoader = loader as any;
        if (splatLoader._loadingOptions) {
          splatLoader._loadingOptions.keepInRam = true;
          splatLoader._loadingOptions.disableAutoCameraLimits = true;
        }
      }
    });
  }

  public registerDroppedFiles(files: File[]): void {
    for (const f of files) {
      if (f.name.startsWith('.')) continue;
      const lowerName = f.name.toLowerCase();
      this.host.inMemoryFiles.set(lowerName, f);
      this.host.inMemoryFiles.set('textures/' + lowerName, f);
      FilesInputStore.FilesToLoad[lowerName] = f;
      FilesInputStore.FilesToLoad['textures/' + lowerName] = f;

      const correctName = (f as any).correctName || (f as any).fullRelativePath || f.webkitRelativePath;
      if (correctName) {
        const cleanPath = correctName.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
        this.host.inMemoryFiles.set(cleanPath, f);
        FilesInputStore.FilesToLoad[cleanPath] = f;

        let currentSub = cleanPath;
        let slashIdx = currentSub.indexOf('/');
        while (slashIdx !== -1) {
          currentSub = currentSub.substring(slashIdx + 1);
          this.host.inMemoryFiles.set(currentSub, f);
          FilesInputStore.FilesToLoad[currentSub] = f;
          slashIdx = currentSub.indexOf('/');
        }
      }
    }
  }

  private async preprocessLoaderUrl(url: string, rootUrl?: string): Promise<string> {
    // 1x1 neutral white fallback PNG data URI (pure white #FFFFFF with alpha 255)
    const FALLBACK_1X1_PNG =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=';

    if (url.startsWith('data:') || url.startsWith('blob:')) {
      return url;
    }

    const rawUri = url.startsWith('file:') ? url.substring(5) : url;
    const decodedUri = decodeURIComponent(rawUri);
    const cleanUri = decodedUri.replace(/\\/g, '/').replace(/^(\.\/|\/)+/, '');
    const lowerCleanUri = cleanUri.toLowerCase();
    const fileName = cleanUri.split('/').pop() || cleanUri;
    const lowerFileName = fileName.toLowerCase();

    // 1. Try finding in inMemoryFiles or FilesInputStore
    let matchedFile: File | undefined =
      this.host.inMemoryFiles.get(lowerCleanUri) ||
      this.host.inMemoryFiles.get(lowerFileName) ||
      FilesInputStore.FilesToLoad[lowerCleanUri] ||
      FilesInputStore.FilesToLoad[lowerFileName];

    if (!matchedFile) {
      for (const [key, file] of this.host.inMemoryFiles.entries()) {
        const lowerKey = key.toLowerCase();
        if (
          lowerKey === lowerFileName ||
          lowerKey.endsWith('/' + lowerFileName) ||
          lowerKey === lowerCleanUri ||
          lowerKey.endsWith('/' + lowerCleanUri)
        ) {
          matchedFile = file;
          break;
        }
      }
    }

    if (!matchedFile && FilesInputStore.FilesToLoad) {
      for (const key of Object.keys(FilesInputStore.FilesToLoad)) {
        const lowerKey = key.toLowerCase();
        if (
          lowerKey === lowerFileName ||
          lowerKey.endsWith('/' + lowerFileName) ||
          lowerKey === lowerCleanUri ||
          lowerKey.endsWith('/' + lowerCleanUri)
        ) {
          matchedFile = FilesInputStore.FilesToLoad[key];
          break;
        }
      }
    }

    if (matchedFile) {
      const blobUrl = URL.createObjectURL(matchedFile);
      this.host.objectUrls.add(blobUrl);
      console.log(`[MeshEditor] Texture '${cleanUri}' resolved to in-memory file '${matchedFile.name}'`);
      return blobUrl;
    }

    // 2. Fallback placeholder for image textures so model loading never crashes
    if (/\.(png|jpe?g|webp|bmp|gif|dds|ktx2?)$/i.test(fileName)) {
      console.warn(`[MeshEditor] Texture '${cleanUri}' not found in dropped files. Using fallback placeholder.`);
      this.host.events.onToast?.(`Texture "${cleanUri}" not found. Loaded with neutral fallback. Drop the texture file to apply it.`, 'warning');
      return FALLBACK_1X1_PNG;
    }

    return url;
  }

  private async preprocessImportBatch(files: File[]) {
    const validFiles = files.filter((f) => !f.name.startsWith('.'));
    if (ColladaConverter.hasColladaFiles(validFiles)) {
      this.host.events.onStatusChanged?.('Converting Collada (.dae) to GLB...', true);
    }
    const batch = await ColladaConverter.preprocessImportFiles(validFiles);
    for (const warning of batch.warnings) {
      this.host.events.onToast?.(warning, 'warning');
    }
    return batch;
  }

  public async loadFiles(files: File[]): Promise<void> {
    if (!files || files.length === 0) return;
    const modelExtensions = ['.glb', '.gltf', '.obj', '.stl', '.ply', '.fbx', '.dae', '.babylon', '.splat', '.spz', '.sog'];

    const initialValid = files.filter((f) => !f.name.startsWith('.'));
    if (initialValid.length === 0) return;

    try {
      const batch = await this.preprocessImportBatch(initialValid);
      const validFiles = batch.files;
      if (validFiles.length === 0) return;

      const primaryFile =
        validFiles.find((f) => {
          const ext = '.' + (f.name.split('.').pop() || '').toLowerCase();
          return modelExtensions.includes(ext);
        }) || validFiles[0];
      const displayName = batch.originalNames.get(primaryFile) || primaryFile.name;

      this.host.events.onStatusChanged?.(`Loading ${displayName}...`, true);
      this.clearModel();
      this.registerDroppedFiles(validFiles);
      this.host.currentFilename = displayName;
      this.host.setSceneName(displayName.replace(/\.[^/.]+$/, ''), {
        markCustom: true,
        syncCurrentFilename: false,
      });

      const result = await SceneLoader.ImportMeshAsync('', 'file:', primaryFile, this.host.scene);

      this.processLoadedScene(result.meshes as Mesh[]);

      // Restore embedded project tool state if loading a .babylon project file
      if (primaryFile.name.toLowerCase().endsWith('.babylon')) {
        try {
          const text = await primaryFile.text();
          const parsed = JSON.parse(text);
          if (parsed.metadata?.meshEditor) {
            this.restoreProjectState(parsed.metadata.meshEditor);
          }
        } catch (err) {
          console.warn('Could not read project metadata from .babylon file:', err);
        }
      }

      // Ensure any unconsumed images included in the multi-file drop are immediately applied to materials
      const imageExtensions = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.dds', '.ktx2'];
      const imagesInDrop = validFiles.filter((f) => {
        if (batch.consumedTextureFiles.has(f)) return false;
        const ext = '.' + (f.name.split('.').pop() || '').toLowerCase();
        return imageExtensions.includes(ext);
      });
      if (imagesInDrop.length > 0) {
        await this.host.runWithoutRecordingAsync(() => this.host.applyDroppedTextures(imagesInDrop));
      }

      this.host.markDocumentClean();
      this.host.events.onModelLoaded?.(displayName);
      this.host.events.onRecentSourceLoaded?.({ name: displayName, files: initialValid });
      this.host.events.onToast?.(`File "${displayName}" loaded successfully!`, 'success');
      this.host.events.onStatusChanged?.('Ready');
    } catch (err: any) {
      console.error('Error loading file:', err);
      this.host.events.onToast?.(`Failed to load file: ${err.message || err}`, 'error');
      this.host.events.onStatusChanged?.('Error loading model');
    }
  }

  public async importFiles(files: File[]): Promise<void> {
    if (!files || files.length === 0) return;
    const modelExtensions = ['.glb', '.gltf', '.obj', '.stl', '.ply', '.fbx', '.dae', '.babylon', '.splat', '.spz', '.sog'];

    const initialValid = files.filter((f) => !f.name.startsWith('.'));
    if (initialValid.length === 0) return;

    try {
      const batch = await this.preprocessImportBatch(initialValid);
      const validFiles = batch.files;
      if (validFiles.length === 0) return;

      this.registerDroppedFiles(validFiles);

      const modelFiles = validFiles.filter((f) => {
        const ext = '.' + (f.name.split('.').pop() || '').toLowerCase();
        return modelExtensions.includes(ext);
      });

      if (modelFiles.length > 0) {
        for (const m of modelFiles) {
          await this.importPreparedFile(m, batch.originalNames.get(m) || m.name);
        }
      } else {
        await this.importPreparedFile(validFiles[0], batch.originalNames.get(validFiles[0]) || validFiles[0].name);
      }

      const imageExtensions = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.dds', '.ktx2'];
      const imagesInDrop = validFiles.filter((f) => {
        if (batch.consumedTextureFiles.has(f)) return false;
        const ext = '.' + (f.name.split('.').pop() || '').toLowerCase();
        return imageExtensions.includes(ext);
      });
      if (imagesInDrop.length > 0) {
        await this.host.applyDroppedTextures(imagesInDrop);
      }
    } catch (err: any) {
      console.error('Error importing files:', err);
      this.host.events.onToast?.(`Failed to import: ${err.message || err}`, 'error');
      this.host.events.onStatusChanged?.('Error importing');
    }
  }

  public async loadFile(file: File): Promise<void> {
    await this.loadFiles([file]);
  }

  public async importFile(file: File): Promise<void> {
    if (ColladaConverter.isColladaFile(file)) {
      await this.importFiles([file]);
      return;
    }
    await this.importPreparedFile(file, file.name);
  }

  private async importPreparedFile(file: File, displayName: string): Promise<void> {
    this.host.events.onStatusChanged?.(`Importing ${displayName}...`, true);
    try {
      if (!this.host.hasCustomSceneName) {
        this.host.currentFilename = displayName;
        this.host.setSceneName(displayName.replace(/\.[^/.]+$/, ''), {
          markCustom: true,
          syncCurrentFilename: false,
        });
      }
      FilesInputStore.FilesToLoad[file.name.toLowerCase()] = file;
      const result = await SceneLoader.ImportMeshAsync('', 'file:', file, this.host.scene);
      this.processImportedMeshes(result.meshes as Mesh[], displayName);

      if (file.name.toLowerCase().endsWith('.babylon')) {
        try {
          const text = await file.text();
          const parsed = JSON.parse(text);
          if (parsed.metadata?.meshEditor) {
            this.restoreProjectState(parsed.metadata.meshEditor);
          }
        } catch (err) {
          console.warn('Could not read project metadata from imported .babylon file:', err);
        }
      }

      this.host.markDocumentDirty(true);
      this.host.events.onToast?.(`"${displayName}" imported into scene!`, 'success');
      this.host.events.onStatusChanged?.('Ready');
    } catch (err: any) {
      console.error('Error importing file:', err);
      this.host.events.onToast?.(`Failed to import: ${err.message || err}`, 'error');
      this.host.events.onStatusChanged?.('Error importing');
    }
  }

  public async loadFromUrl(url: string, name?: string): Promise<void> {
    const filename = name || url.split('/').pop() || 'model.glb';
    this.host.events.onStatusChanged?.(`Loading ${filename}...`, true);
    try {
      let result;
      if (ColladaConverter.isColladaFile(filename) || ColladaConverter.isColladaFile(url)) {
        this.host.events.onStatusChanged?.('Converting Collada (.dae) to GLB...', true);
        const converted = await ColladaConverter.convertUrlToGlbFile(url, filename);
        for (const warning of converted.warnings) {
          this.host.events.onToast?.(warning, 'warning');
        }
        this.clearModel();
        this.host.currentFilename = filename;
        this.host.setSceneName(filename.replace(/\.[^/.]+$/, ''), {
          markCustom: true,
          syncCurrentFilename: false,
        });
        FilesInputStore.FilesToLoad[converted.glbFile.name.toLowerCase()] = converted.glbFile;
        result = await SceneLoader.ImportMeshAsync('', 'file:', converted.glbFile, this.host.scene);
      } else {
        this.clearModel();
        this.host.currentFilename = filename;
        this.host.setSceneName(filename.replace(/\.[^/.]+$/, ''), {
          markCustom: true,
          syncCurrentFilename: false,
        });

        const lastSlash = url.lastIndexOf('/');
        const rootUrl = lastSlash !== -1 ? url.substring(0, lastSlash + 1) : './';
        const file = lastSlash !== -1 ? url.substring(lastSlash + 1) : url;

        result = await SceneLoader.ImportMeshAsync('', rootUrl, file, this.host.scene);
      }
      this.processLoadedScene(result.meshes as Mesh[]);

      if (filename.toLowerCase().endsWith('.babylon')) {
        try {
          const res = await fetch(url);
          const parsed = await res.json();
          if (parsed.metadata?.meshEditor) {
            this.restoreProjectState(parsed.metadata.meshEditor);
          }
        } catch (err) {
          console.warn('Could not read project metadata from URL:', err);
        }
      }

      this.host.markDocumentClean();
      this.host.events.onModelLoaded?.(filename);
      this.host.events.onRecentSourceLoaded?.({ name: filename, url });
      this.host.events.onToast?.(`Model "${filename}" loaded successfully!`, 'success');
      this.host.events.onStatusChanged?.('Ready');
    } catch (err: any) {
      console.error('Error loading model from URL:', err);
      this.host.events.onToast?.(`Failed to load: ${err.message || err}`, 'error');
      this.host.events.onStatusChanged?.('Error loading');
    }
  }

  public async importFromUrl(url: string, name?: string): Promise<void> {
    const filename = name || url.split('/').pop() || 'model.glb';
    this.host.events.onStatusChanged?.(`Importing ${filename}...`, true);
    try {
      let result;
      if (ColladaConverter.isColladaFile(filename) || ColladaConverter.isColladaFile(url)) {
        this.host.events.onStatusChanged?.('Converting Collada (.dae) to GLB...', true);
        const converted = await ColladaConverter.convertUrlToGlbFile(url, filename);
        for (const warning of converted.warnings) {
          this.host.events.onToast?.(warning, 'warning');
        }
        FilesInputStore.FilesToLoad[converted.glbFile.name.toLowerCase()] = converted.glbFile;
        result = await SceneLoader.ImportMeshAsync('', 'file:', converted.glbFile, this.host.scene);
      } else {
        const lastSlash = url.lastIndexOf('/');
        const rootUrl = lastSlash !== -1 ? url.substring(0, lastSlash + 1) : './';
        const file = lastSlash !== -1 ? url.substring(lastSlash + 1) : url;

        result = await SceneLoader.ImportMeshAsync('', rootUrl, file, this.host.scene);
      }
      this.processImportedMeshes(result.meshes as Mesh[], filename);

      if (filename.toLowerCase().endsWith('.babylon')) {
        try {
          const res = await fetch(url);
          const parsed = await res.json();
          if (parsed.metadata?.meshEditor) {
            this.restoreProjectState(parsed.metadata.meshEditor);
          }
        } catch (err) {
          console.warn('Could not read project metadata from imported URL:', err);
        }
      }

      this.host.events.onToast?.(`Model "${filename}" imported into scene!`, 'success');
      this.host.events.onStatusChanged?.('Ready');
    } catch (err: any) {
      console.error('Error importing model from URL:', err);
      this.host.events.onToast?.(`Failed to import: ${err.message || err}`, 'error');
      this.host.events.onStatusChanged?.('Error importing');
    }
  }

  /**
   * Restores embedded project state (e.g. VoxelPainter blocks/palette, pathways, custom tool state)
   * from a loaded .babylon scene file.
   */
  public restoreProjectState(projectData: MeshEditorProjectData | any): void {
    if (!projectData || typeof projectData !== 'object') return;
    const tools = projectData.tools || {};

    // Restore VoxelPainter state
    if (tools.voxelPainter) {
      const vp = tools.voxelPainter;
      if (vp.voxelSize !== undefined && typeof vp.voxelSize === 'number') {
        this.host.voxelPainter.setVoxelSize(vp.voxelSize);
      }
      if (vp.atlasId !== undefined) {
        this.host.voxelPainter.useTextureAtlas(vp.atlasId || null);
      }
      if (vp.paletteId) {
        this.host.voxelPainter.setPaletteItem(vp.paletteId);
      }
      if (vp.voxelData) {
        const count = this.host.voxelPainter.loadVoxelData(vp.voxelData);
        this.host.events.onToast?.(`Restored ${count} painted voxels from project state.`, 'info');
      }
    }

    // Restore Path Extrusion state
    const pathsToRestore = tools.pathExtrusion || tools.pathWays;
    if (pathsToRestore && Array.isArray(pathsToRestore)) {
      this.host.pathExtrusion.loadState(pathsToRestore);
      this.host.events.onToast?.(`Restored ${pathsToRestore.length} path extrusions from project state.`, 'info');
    }

    // Restore Heightmap Terrain state
    if (tools.heightmap && this.host.heightmapController) {
      this.host.heightmapController.restoreState(tools.heightmap);
    }

    // Restore AI Shader Studio state (Material & Post-Process shaders + mesh assignments)
    if (tools.shaderStudio && this.host.shaderStudioStateProvider) {
      void this.host.shaderStudioStateProvider.restoreState(tools.shaderStudio);
    }

    // Restore AI Parametric Generator state (blueprint, live slider values & root TransformNode link)
    if (tools.parametricGenerator && this.host.parametricGeneratorStateProvider) {
      void this.host.parametricGeneratorStateProvider.restoreState(tools.parametricGenerator);
    }

    // Restore AI Modular Kit Expander state (Hero DNA, grid pitch, planned/built modules & Agent manifest)
    if (tools.modularKit && this.host.modularKitStateProvider) {
      void this.host.modularKitStateProvider.restoreState(tools.modularKit);
    }

    this.host.events.onSceneModified?.();
  }

  /**
   * Removes duplicate editor lights/cameras accidentally baked into exported GLBs
   * (e.g. repeated `sunLight` / `ambientLight` / `editorCamera` nodes that multiply
   * PBR fragment shader cost) and optimizes loaded skeletons for GPU skinning.
   */
  private optimizeLoadedSceneAssets(meshes: Mesh[]): void {
    for (const light of this.host.scene.lights.slice()) {
      if (
        light !== this.host.ambientLight &&
        light !== this.host.sunLight &&
        (light.name === 'ambientLight' || light.name === 'sunLight')
      ) {
        light.dispose();
      }
    }
    for (const cam of this.host.scene.cameras.slice()) {
      if (cam !== this.host.camera && cam.name === 'editorCamera') {
        cam.dispose();
      }
    }
    for (const skel of this.host.scene.skeletons) {
      skel.useTextureToStoreBoneMatrices = true;
    }
    for (const mesh of meshes) {
      if (mesh.skeleton) {
        mesh.doNotSyncBoundingInfo = true;
      }
    }
  }

  private processLoadedScene(newMeshes?: Mesh[]): void {
    const meshes = (newMeshes || (this.host.scene.meshes as Mesh[])).filter(
      (m) => !this.host.isEditorHelper(m) && m !== this.host.gridMesh
    );
    this.host.importedMeshes = meshes;

    for (const mesh of meshes) {
      mesh.isPickable = true;
    }

    this.optimizeLoadedSceneAssets(meshes);
    this.centerSceneToOrigin();
    this.loadAnimationsFromScene();
    this.host.updateStats();

    // Auto-frame camera to maximize mesh in frustum
    this.host.focusOnAll();

    this.host.events.onSceneModified?.();

    // Do not auto-select any mesh after opening a file
    this.host.selectNodes([]);
  }

  private centerSceneToOrigin(): void {
    const validMeshes = this.host.scene.meshes.filter(
      (m) => !this.host.isEditorHelper(m) && m !== this.host.gridMesh && m instanceof Mesh && m.getTotalVertices() > 0
    ) as Mesh[];
    if (validMeshes.length === 0) return;

    let min = new Vector3(Infinity, Infinity, Infinity);
    let max = new Vector3(-Infinity, -Infinity, -Infinity);
    let hasGeometry = false;

    for (const m of validMeshes) {
      m.computeWorldMatrix(true);
      const bb = m.getBoundingInfo()?.boundingBox;
      if (bb && isFinite(bb.minimumWorld.x) && isFinite(bb.maximumWorld.x)) {
        min = Vector3.Minimize(min, bb.minimumWorld);
        max = Vector3.Maximize(max, bb.maximumWorld);
        hasGeometry = true;
      }
    }

    if (!hasGeometry) {
      this.host.resetCamera();
      return;
    }

    const center = min.add(max).scale(0.5);
    const radius = Math.max(Vector3.Distance(min, max) * 0.5, 0.5);

    // Find top-level root nodes
    const topLevelNodes = new Set<TransformNode>();
    for (const m of validMeshes) {
      let top: TransformNode = m;
      while (top.parent && top.parent instanceof TransformNode && !this.host.isEditorHelper(top.parent)) {
        top = top.parent as TransformNode;
      }
      topLevelNodes.add(top);
    }

    const delta = new Vector3(-center.x, -min.y, -center.z);
    if (delta.lengthSquared() > 0.002) {
      for (const node of topLevelNodes) {
        node.position.addInPlace(delta);
        node.computeWorldMatrix(true);
      }
    }

    this.host.updateGridForModel(radius);
  }

  private processImportedMeshes(newMeshes: Mesh[], sourceName: string): void {
    const valid = newMeshes.filter((m) => !this.host.isEditorHelper(m) && m !== this.host.gridMesh);
    if (valid.length === 0) return;

    this.optimizeLoadedSceneAssets(valid);

    this.host.groupCounter++;
    const groupName = `${sourceName.replace(/\.[^/.]+$/, '')}_group_${this.host.groupCounter}`;
    const group = new TransformNode(groupName, this.host.scene);
    (group as any).metadata = { isEditorGroup: true };

    for (const m of valid) {
      m.isPickable = true;
      if (!this.host.importedMeshes.includes(m)) {
        this.host.importedMeshes.push(m);
      }
      if (!m.parent) {
        m.setParent(group);
      }
    }

    const prevSelected = [...this.host.selectedNodes];
    this.host.groups.push(group);
    this.host.selectNodes([group]);

    this.host.recordAction({
      name: `Import "${sourceName}"`,
      undo: () => {
        this.host.clearSelectionProxy();
        for (const m of valid) {
          if (!m.isDisposed()) m.setEnabled(false);
          const idx = this.host.importedMeshes.indexOf(m);
          if (idx !== -1) this.host.importedMeshes.splice(idx, 1);
        }
        if (!group.isDisposed()) group.setEnabled(false);
        const gIdx = this.host.groups.indexOf(group);
        if (gIdx !== -1) this.host.groups.splice(gIdx, 1);
        this.host.selectNodes(prevSelected.filter((n) => !n.isDisposed()));
      },
      redo: () => {
        this.host.clearSelectionProxy();
        if (!group.isDisposed()) {
          group.setEnabled(true);
          if (!this.host.groups.includes(group)) this.host.groups.push(group);
        }
        for (const m of valid) {
          if (!m.isDisposed()) {
            m.setEnabled(true);
            if (!this.host.importedMeshes.includes(m)) this.host.importedMeshes.push(m);
          }
        }
        this.host.selectNodes([group]);
      },
    });

    if (this.host.scene.animationGroups.length > 0) {
      this.loadAnimationsFromScene();
    }
    this.host.updateStats();
    this.host.events.onSceneModified?.();
  }

  public loadSampleModel(): void {
    this.clearModel();
    const box = MeshBuilder.CreateBox('sample_body', { size: 1.2 }, this.host.scene);
    box.position.y = 1.0;
    const boxMat = new PBRMaterial('sample_body_mat', this.host.scene);
    boxMat.albedoColor = new Color3(0.3, 0.6, 0.9);
    box.material = boxMat;

    const head = MeshBuilder.CreateSphere('sample_head', { diameter: 0.8 }, this.host.scene);
    head.position.y = 2.0;
    const headMat = new PBRMaterial('sample_head_mat', this.host.scene);
    headMat.albedoColor = new Color3(0.9, 0.7, 0.5);
    head.material = headMat;

    this.host.importedMeshes = [box, head];
    this.centerSceneToOrigin();
    this.host.focusOnAll();
    this.host.selectMesh(box);
    this.host.updateStats();
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.('Loaded sample 3D character.', 'success');
  }

  public clearModel(options?: { silent?: boolean }): void {
    this.host.clearSelectionProxy();
    this.host.attachGizmoTarget(null);
    this.host.highlightLayer.removeAllMeshes();
    for (const mesh of Array.from(this.host.boundingBoxHighlightedMeshes)) {
      if (!mesh.isDisposed()) {
        mesh.showBoundingBox = false;
      }
    }
    this.host.boundingBoxHighlightedMeshes.clear();

    for (const layer of [...(this.host.scene.effectLayers || [])]) {
      if (layer !== this.host.highlightLayer) {
        layer.dispose();
      }
    }

    for (const mesh of this.host.importedMeshes) {
      if (!mesh.isDisposed()) mesh.dispose();
    }
    this.host.importedMeshes = [];

    for (const group of this.host.groups) {
      if (!group.isDisposed()) group.dispose();
    }
    this.host.groups = [];

    if (this.host.currentModelRoot && !this.host.currentModelRoot.isDisposed()) {
      this.host.currentModelRoot.dispose();
      this.host.currentModelRoot = null;
    }

    if (this.host.voxelPainter && this.host.voxelPainter.blocks.size > 0) {
      this.host.voxelPainter.clear();
    }

    if (this.host.pathExtrusion) {
      this.host.pathExtrusion.clear();
    }

    // Stop and clear animations
    while (this.host.scene.animationGroups.length > 0) {
      this.host.scene.animationGroups[0].dispose();
    }
    while (this.host.scene.skeletons.length > 0) {
      this.host.scene.skeletons[0].dispose();
    }
    for (const light of this.host.scene.lights.slice()) {
      if (light !== this.host.ambientLight && light !== this.host.sunLight) {
        light.dispose();
      }
    }
    for (const cam of this.host.scene.cameras.slice()) {
      if (cam !== this.host.camera) {
        cam.dispose();
      }
    }
    this.host.animationGroups = [];
    this.host.activeAnimationGroup = null;
    this.host.isAnimPlaying = false;
    this.host.animFrameCurrent = 0;
    this.host.events.onAnimationsLoaded?.([], null);

    this.host.selectedNodes = [];
    this.host.selectedMesh = null;
    this.host.selectedSubMeshId = null;
    for (const mesh of Array.from(this.host.viewportShadingAppliedMeshes)) {
      if (mesh.isDisposed()) {
        this.host.viewportShadingAppliedMeshes.delete(mesh);
      }
    }
    this.host.undoStack = [];
    this.host.redoStack = [];
    this.host.savedUndoAction = null;
    this.host.setDocumentDirty(false);
    this.host.parametricGeneratorStateProvider?.resetState?.();
    this.host.modularKitStateProvider?.resetState?.();

    // Revoke any created blob URLs and clear memory caches
    for (const url of this.host.objectUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch {}
    }
    this.host.objectUrls.clear();
    this.host.inMemoryFiles.clear();

    this.host.resetCamera();
    this.host.updateStats();
    this.host.events.onHistoryChanged?.(false, false);
    this.host.events.onSceneModified?.();
    if (!options?.silent) {
      this.host.events.onToast?.('Scene cleared.', 'info');
    }
  }

  /**
   * Returns true if the current scene contains any user work, unsaved changes,
   * history entries, or session state that would be discarded by starting a new scene.
   */
  public hasSceneWork(): boolean {
    if (this.host.isDocumentDirty) return true;
    if (this.host.hasCustomSceneName) return true;
    if (this.host.importedMeshes.some((m) => !m.isDisposed())) return true;
    if (this.host.groups.some((g) => !g.isDisposed())) return true;
    if (this.host.undoStack.length > 0 || this.host.redoStack.length > 0) return true;
    if (this.host.voxelPainter && this.host.voxelPainter.blocks.size > 0) return true;
    if (this.host.pathExtrusion && this.host.pathExtrusion.paths.length > 0) return true;
    if (this.host.animationGroups.length > 0) return true;
    if (this.host.aiAgent && this.host.aiAgent.chatHistory.length > 0) return true;
    return false;
  }

  /**
   * Discards all current work and resets the 3D scene, tools, history, camera,
   * and document identity back to the clean initial-load state.
   */
  public newScene(): void {
    // 1. Deactivate all interactive 3D tools, placement mode, and viewport rotation
    this.host.deactivateOtherInteractive3DTools('none');
    if (this.host.isPlaceModeActive) {
      this.host.cancelPlacementMode();
    }
    if (this.host.isViewportRotationActive()) {
      this.host.setViewportRotation(false);
    }
    if (this.host.viewportShadingMode !== 'textured') {
      this.host.setViewportShadingMode('textured');
    }
    this.host.setGizmoMode('translate');

    // 2. Clear clipboard & facet/vertex editor selection state
    this.host.clipboardNodes = [];
    this.host.clipboardMesh = null;
    this.host.selectedFaceId = null;
    this.host.selectedFaceIsQuad = false;
    this.host.selectedVertexIndex = null;
    this.host.selectedVertexIndices = [];
    this.host.selectedFaceVertexIndices = [];

    // 3. Clear standard scene models, groups, voxels, paths, animations, lights, cameras, URLs
    this.clearModel({ silent: true });

    // 4. Dispose any remaining non-helper user meshes, transform nodes, or particle systems
    for (const mesh of this.host.scene.meshes.slice()) {
      if (mesh.isDisposed()) continue;
      if (mesh === this.host.gridMesh || this.host.isEditorHelper(mesh)) continue;
      try {
        mesh.dispose();
      } catch {
        // Ignore disposal errors on already-invalid meshes
      }
    }
    for (const node of this.host.scene.transformNodes.slice()) {
      if (node.isDisposed()) continue;
      if (this.host.isEditorHelper(node)) continue;
      try {
        node.dispose();
      } catch {
        // Ignore disposal errors
      }
    }
    for (const ps of (this.host.scene.particleSystems || []).slice()) {
      try {
        ps.dispose();
      } catch {
        // Ignore
      }
    }

    // 5. Clear embedded project metadata on the Babylon scene
    if (this.host.scene.metadata && typeof this.host.scene.metadata === 'object' && 'meshEditor' in this.host.scene.metadata) {
      const nextMetadata = { ...this.host.scene.metadata };
      delete nextMetadata.meshEditor;
      this.host.scene.metadata = Object.keys(nextMetadata).length > 0 ? nextMetadata : null;
    }

    // 6. Reset tool controllers to initial state
    try {
      this.host.heightmapController?.clearHeightmapToBlack(false);
    } catch {
      // Ignore in headless/non-canvas environments
    }
    try {
      this.host.decalController?.clearUnmergedDecals();
    } catch {
      // Ignore
    }
    try {
      this.host.weightPaintController?.clearBoneOverlay();
    } catch {
      // Ignore
    }
    try {
      this.host.keyframeAnimationService?.clearActiveClipTracks();
    } catch {
      // Ignore
    }
    this.host.aiAgent?.clearChatHistory();
    this.host.parametricGeneratorStateProvider?.resetState?.();
    this.host.modularKitStateProvider?.resetState?.();

    // 7. Reset document identity, history state, and export parameters
    this.host.undoStack = [];
    this.host.redoStack = [];
    this.host.savedUndoAction = null;
    this.host.historySuppressionDepth = 0;
    this.host.capturedActionBatches = [];
    this.host.sceneName = DEFAULT_SCENE_NAME;
    this.host.hasCustomSceneName = false;
    this.host.currentFilename = 'model.glb';
    this.host.exportParams = {
      format: 'glb',
      filename: DEFAULT_SCENE_NAME,
      selectedOnly: false,
    };
    this.host.setDocumentDirty(false);
    this.host.events.onDocumentStateChanged?.(this.host.sceneName, false);
    this.host.events.onHistoryChanged?.(false, false);
    this.host.events.onSelectionChanged?.([], null, null);

    // 8. Reset camera, stats, and trigger full UI refresh
    this.host.resetCamera();
    this.host.updateStats();
    this.host.markRenderDirty();
    this.host.events.onSceneModified?.();
  }}
