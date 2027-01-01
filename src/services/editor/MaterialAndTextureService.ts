import {
  AbstractMesh,
  Color3,
  Layer,
  Material,
  Mesh,
  MultiMaterial,
  PBRMaterial,
  RawTexture,
  StandardMaterial,
  Texture,
  VertexBuffer,
} from '@babylonjs/core';
import { GridMaterial, TerrainMaterial } from '@babylonjs/materials';
import {
  applyFacetUVProjection,
  captureMeshSurfaceSnapshot,
  ensureBaseMaterial,
  FacetMaterialInfo,
  FacetUVInfo,
  FacetUVProjectionOptions,
  FacetUVTransformOptions,
  getFaceTriangleMaterialIndices,
  getFacetMaterialInfo,
  getFacetUVInfo,
  getMeshSlotMaterials,
  rebuildMeshSubMeshes,
  remapFacetUVRect,
  setFacetCornerUVs,
  transformFacetUVs,
} from '../../geometry/facetSurfaceUtils';
import { generateNormalMapFromCanvas } from '../../tools/textureUtils';
import type {
  ActiveMaterialTexturesInfo,
  ActiveTextureSlotInfo,
  SceneMaterialInfo,
} from '../../types';
import type { EmbeddedTextureInfo, TextureAtlasDefinition } from '../../voxel';
import type { MeshEditorServiceHost } from './MeshEditorServiceHost';

/**
 * Domain service for scene materials, texture slots, UV projections,
 * embedded textures, texture atlases, and WebP texture optimization.
 */
export class MaterialAndTextureService {
  constructor(private readonly host: MeshEditorServiceHost) {}


  public getSceneEditableMaterials(): Material[] {
    const result: Material[] = [];
    const seen = new Set<Material>();
    for (const mat of this.host.scene.materials) {
      if (!mat || seen.has(mat)) continue;
      if (mat instanceof MultiMaterial) continue;
      if (mat === this.host.gridMaterial) continue;
      if (
        mat.name.startsWith('editor_') ||
        mat.name === 'gridMat' ||
        mat.name.endsWith('_wiremat') ||
        mat.name === 'BackgroundSkyboxMaterial'
      ) {
        continue;
      }
      seen.add(mat);
      result.push(mat);
    }
    return result;
  }

  public getSelectedFacetUVInfo(): FacetUVInfo | null {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) return null;
    const target = this.host.resolveTargetFacet(this.host.selectedMesh, this.host.selectedFaceId);
    if (!target) return null;
    return getFacetUVInfo(this.host.selectedMesh, target.faceIds, target.cornerPositions, target.isQuad);
  }

  public getSelectedFacetMaterialInfo(): FacetMaterialInfo | null {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) return null;
    const indices = this.host.selectedMesh.getIndices();
    if (!indices || this.host.selectedFaceId < 0 || this.host.selectedFaceId * 3 + 2 >= indices.length) {
      return null;
    }
    return getFacetMaterialInfo(this.host.selectedMesh, this.host.selectedFaceId);
  }

  public projectSelectedFacetUVs(
    mode: 'fit' | 'planar',
    options: FacetUVProjectionOptions = {}
  ): boolean {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face first.', 'warning');
      return false;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const target = this.host.resolveTargetFacet(mesh, faceId);
    if (!target) return false;

    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    applyFacetUVProjection(mesh, target.faceIds, target.normal, mode, options);
    this.host.highlightFace(mesh, faceId);
    this.host.recordMeshSurfaceEdit(
      mesh,
      mode === 'fit' ? 'Facet UV Fit [0..1]' : 'Facet UV World Planar',
      beforeSnap,
      faceId,
      faceId
    );
    this.host.events.onFaceSelected?.(faceId, target.isQuad);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(
      `Projected ${mode === 'fit' ? 'Fit [0..1]' : 'World Planar'} UVs onto ${
        target.isQuad ? 'quad' : 'face'
      } #${faceId}.`,
      'success'
    );
    return true;
  }

  public setSelectedFacetUVRect(
    uMin: number,
    uMax: number,
    vMin: number,
    vMax: number
  ): boolean {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face first.', 'warning');
      return false;
    }
    if (![uMin, uMax, vMin, vMax].every((n) => Number.isFinite(n))) {
      this.host.events.onToast?.('Invalid UV bounds.', 'warning');
      return false;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const target = this.host.resolveTargetFacet(mesh, faceId);
    if (!target) return false;

    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    remapFacetUVRect(mesh, target.faceIds, target.normal, uMin, uMax, vMin, vMax);
    this.host.highlightFace(mesh, faceId);
    this.host.recordMeshSurfaceEdit(mesh, 'Remap Facet UV Region', beforeSnap, faceId, faceId);
    this.host.events.onFaceSelected?.(faceId, target.isQuad);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Updated UV region for ${target.isQuad ? 'quad' : 'face'} #${faceId}.`, 'success');
    return true;
  }

  public transformSelectedFacetUVs(options: FacetUVTransformOptions): boolean {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face first.', 'warning');
      return false;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const target = this.host.resolveTargetFacet(mesh, faceId);
    if (!target) return false;

    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    if (!mesh.isVerticesDataPresent(VertexBuffer.UVKind)) {
      applyFacetUVProjection(mesh, target.faceIds, target.normal, 'fit');
    }
    transformFacetUVs(mesh, target.faceIds, options);
    this.host.highlightFace(mesh, faceId);
    this.host.recordMeshSurfaceEdit(mesh, 'Transform Facet UVs', beforeSnap, faceId, faceId);
    this.host.events.onFaceSelected?.(faceId, target.isQuad);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Transformed UVs on ${target.isQuad ? 'quad' : 'face'} #${faceId}.`, 'success');
    return true;
  }

  public setSelectedFacetCornerUVs(cornerUVs: Array<{ u: number; v: number }>): boolean {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face first.', 'warning');
      return false;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const target = this.host.resolveTargetFacet(mesh, faceId);
    if (!target) return false;
    if (
      cornerUVs.length < target.cornerPositions.length ||
      cornerUVs.some((c) => !Number.isFinite(c.u) || !Number.isFinite(c.v))
    ) {
      this.host.events.onToast?.('Invalid corner UV coordinates.', 'warning');
      return false;
    }

    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    setFacetCornerUVs(mesh, target.faceIds, target.cornerPositions, cornerUVs);
    this.host.highlightFace(mesh, faceId);
    this.host.recordMeshSurfaceEdit(mesh, 'Edit Facet Corner UVs', beforeSnap, faceId, faceId);
    this.host.events.onFaceSelected?.(faceId, target.isQuad);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Updated corner UVs on ${target.isQuad ? 'quad' : 'face'} #${faceId}.`, 'success');
    return true;
  }

  private applyMaterialToTargetFacet(
    mesh: Mesh,
    faceIds: number[],
    mat: Material
  ): { newFaceId: number; isQuad: boolean } {
    ensureBaseMaterial(mesh);
    const triMats = getFaceTriangleMaterialIndices(mesh);
    const slots = getMeshSlotMaterials(mesh);

    let slotIdx = slots.indexOf(mat);
    if (slotIdx === -1) {
      slotIdx = slots.length;
      slots.push(mat);
    }

    for (const fid of faceIds) {
      if (fid >= 0 && fid < triMats.length) {
        triMats[fid] = slotIdx;
      }
    }

    const { faceIdMap } = rebuildMeshSubMeshes(mesh, triMats, slots, true);
    const primaryOldFaceId = faceIds[0] ?? 0;
    const newFaceId =
      primaryOldFaceId >= 0 && primaryOldFaceId < faceIdMap.length
        ? faceIdMap[primaryOldFaceId]
        : primaryOldFaceId;

    this.host.selectedFaceId = newFaceId;
    const matInfo = getFacetMaterialInfo(mesh, newFaceId);
    this.host.selectedSubMeshId = matInfo.subMeshIndex;
    const quadAfter = this.host.facetSingleTriangleMode ? null : this.host.getQuadFaceInfo(mesh, newFaceId);
    this.host.highlightFace(mesh, newFaceId);
    return { newFaceId, isQuad: !!quadAfter };
  }

  public assignMaterialToSelectedFacet(materialOrId: Material | string): boolean {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face first.', 'warning');
      return false;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const target = this.host.resolveTargetFacet(mesh, faceId);
    if (!target) return false;

    let mat: Material | undefined;
    if (typeof materialOrId === 'string') {
      mat =
        this.getSceneEditableMaterials().find(
          (m) => m.id === materialOrId || m.name === materialOrId
        ) ||
        this.host.scene.materials.find(
          (m) => !(m instanceof MultiMaterial) && (m.id === materialOrId || m.name === materialOrId)
        );
    } else if (!(materialOrId instanceof MultiMaterial)) {
      mat = materialOrId;
    }

    if (!mat) {
      this.host.events.onToast?.('Material not found.', 'warning');
      return false;
    }

    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    const { newFaceId, isQuad } = this.applyMaterialToTargetFacet(mesh, target.faceIds, mat);
    this.host.recordMeshSurfaceEdit(mesh, 'Assign Material to Facet', beforeSnap, faceId, newFaceId);
    this.host.events.onSelectionChanged?.(this.host.selectedNodes, this.host.selectedMesh, this.host.selectedSubMeshId);
    this.host.events.onFaceSelected?.(newFaceId, isQuad);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(
      `Assigned material "${mat.name}" to ${isQuad ? 'quad' : 'face'} #${newFaceId}.`,
      'success'
    );
    return true;
  }

  public assignNewColorMaterialToSelectedFacet(
    hexColor: string,
    name?: string
  ): Material | null {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face first.', 'warning');
      return null;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const target = this.host.resolveTargetFacet(mesh, faceId);
    if (!target) return null;

    const cleanHex = (hexColor || '#4f8cf6').trim();
    let color: Color3;
    try {
      color = Color3.FromHexString(cleanHex.startsWith('#') ? cleanHex : `#${cleanHex}`);
    } catch {
      color = new Color3(0.31, 0.55, 0.96);
    }

    const matName =
      name?.trim() || `FacetMat_${cleanHex.replace('#', '')}_${Date.now().toString().slice(-4)}`;
    const mat = new PBRMaterial(matName, this.host.scene);
    mat.albedoColor = color;
    mat.roughness = 0.5;
    mat.metallic = 0.0;
    mat.backFaceCulling = false;
    mat.twoSidedLighting = true;

    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    const { newFaceId, isQuad } = this.applyMaterialToTargetFacet(mesh, target.faceIds, mat);
    this.host.recordMeshSurfaceEdit(
      mesh,
      'Assign Color Material to Facet',
      beforeSnap,
      faceId,
      newFaceId
    );
    this.host.events.onSelectionChanged?.(this.host.selectedNodes, this.host.selectedMesh, this.host.selectedSubMeshId);
    this.host.events.onFaceSelected?.(newFaceId, isQuad);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Assigned new material "${mat.name}" to facet.`, 'success');
    return mat;
  }

  public assignTextureToSelectedFacet(fileOrUrl: File | string, name?: string): boolean {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face first.', 'warning');
      return false;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const target = this.host.resolveTargetFacet(mesh, faceId);
    if (!target) return false;

    let url: string;
    let texName: string;
    if (fileOrUrl instanceof File) {
      url = URL.createObjectURL(fileOrUrl);
      this.host.objectUrls.add(url);
      texName = name?.trim() || fileOrUrl.name;
      this.host.registerDroppedFiles([fileOrUrl]);
    } else {
      url = fileOrUrl;
      texName = name?.trim() || 'FacetTexture';
    }
    if (!url) {
      this.host.events.onToast?.('No texture source provided.', 'warning');
      return false;
    }

    let tex = this.host.scene.textures.find(
      (t): t is Texture => t instanceof Texture && !(t as any).isRenderTarget && t.url === url
    );
    if (!tex) {
      tex = new Texture(url, this.host.scene, false, false, Texture.NEAREST_SAMPLINGMODE);
      tex.name = texName;
    } else if (name) {
      tex.name = texName;
    }
    tex.hasAlpha = false;

    let mat = this.host.scene.materials.find(
      (m): m is PBRMaterial =>
        m instanceof PBRMaterial && m.metadata && m.metadata.facetTextureUrl === url
    );
    if (!mat) {
      const safeName = texName.replace(/[^a-zA-Z0-9_-]/g, '_');
      mat = new PBRMaterial(`FacetTex_${safeName}_${Date.now().toString().slice(-4)}`, this.host.scene);
      mat.albedoColor = Color3.White();
      mat.albedoTexture = tex;
      mat.roughness = 0.6;
      mat.metallic = 0.0;
      mat.useAlphaFromAlbedoTexture = false;
      mat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
      mat.metadata = { facetTextureUrl: url };
    }

    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    if (!mesh.isVerticesDataPresent(VertexBuffer.UVKind)) {
      applyFacetUVProjection(mesh, target.faceIds, target.normal, 'fit');
    }
    const { newFaceId, isQuad } = this.applyMaterialToTargetFacet(mesh, target.faceIds, mat);
    this.host.recordMeshSurfaceEdit(mesh, 'Assign Texture to Facet', beforeSnap, faceId, newFaceId);
    this.host.events.onSelectionChanged?.(this.host.selectedNodes, this.host.selectedMesh, this.host.selectedSubMeshId);
    this.host.events.onFaceSelected?.(newFaceId, isQuad);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Applied texture "${texName}" to facet.`, 'success');
    return true;
  }

  public assignAtlasTileToSelectedFacet(
    atlasId: string,
    frameId: string,
    assignAtlasMaterial: boolean = true
  ): boolean {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face first.', 'warning');
      return false;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const target = this.host.resolveTargetFacet(mesh, faceId);
    if (!target) return false;

    const atlas = this.host.textureAtlasManager.getAtlas(atlasId);
    if (!atlas) {
      this.host.events.onToast?.('Atlas not found.', 'error');
      return false;
    }
    const frame = atlas.frames.find((f) => f.id === frameId || f.name === frameId);
    if (!frame) {
      this.host.events.onToast?.('Tile not found in atlas.', 'error');
      return false;
    }

    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    remapFacetUVRect(
      mesh,
      target.faceIds,
      target.normal,
      frame.uMin,
      frame.uMax,
      frame.vMin,
      frame.vMax
    );

    let finalFaceId = faceId;
    let isQuad = target.isQuad;
    if (assignAtlasMaterial) {
      let atlasMat = this.host.scene.materials.find(
        (m): m is PBRMaterial =>
          m instanceof PBRMaterial && m.metadata && m.metadata.atlasId === atlas.id
      );
      if (!atlasMat) {
        let atlasTex = atlas.texture;
        if (!atlasTex && atlas.dataUrl) {
          atlasTex = new Texture(atlas.dataUrl, this.host.scene, false, true, Texture.NEAREST_SAMPLINGMODE);
        }
        atlasMat = new PBRMaterial(`Atlas_${atlas.name}`, this.host.scene);
        atlasMat.albedoColor = Color3.White();
        atlasMat.albedoTexture = atlasTex || null;
        atlasMat.roughness = 0.85;
        atlasMat.metallic = 0.0;
        atlasMat.useAlphaFromAlbedoTexture = false;
        atlasMat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
        atlasMat.metadata = { atlasId: atlas.id };
      }
      const res = this.applyMaterialToTargetFacet(mesh, target.faceIds, atlasMat);
      finalFaceId = res.newFaceId;
      isQuad = res.isQuad;
    } else {
      this.host.highlightFace(mesh, finalFaceId);
    }

    this.host.recordMeshSurfaceEdit(
      mesh,
      assignAtlasMaterial ? 'Assign Atlas Tile to Facet' : 'Map Facet UVs to Atlas Tile',
      beforeSnap,
      faceId,
      finalFaceId
    );
    this.host.events.onSelectionChanged?.(this.host.selectedNodes, this.host.selectedMesh, this.host.selectedSubMeshId);
    this.host.events.onFaceSelected?.(finalFaceId, isQuad);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(
      `Mapped tile "${frame.name}" from "${atlas.name}" onto ${isQuad ? 'quad' : 'face'} #${finalFaceId}.`,
      'success'
    );
    return true;
  }

  /* =========================================================================
     11. MATERIALS & UV MAPPING
     ========================================================================= */
  public getSelectedMaterial(): Material | null {
    if (!this.host.selectedMesh) return null;
    if (this.host.selectedSubMeshId !== null && this.host.selectedMesh.subMeshes) {
      const sm = this.host.selectedMesh.subMeshes[this.host.selectedSubMeshId];
      if (sm) {
        const mat = sm.getMaterial();
        if (mat) return mat;
      }
    }
    return this.host.selectedMesh.material;
  }

  public getTargetMeshesForMaterial(): Mesh[] {
    const meshes: Mesh[] = [];
    const seen = new Set<AbstractMesh>();
    const addMesh = (m: AbstractMesh | null | undefined) => {
      if (!m || m.isDisposed?.() || this.host.isEditorHelper(m)) return;
      if (m instanceof Mesh && !seen.has(m)) {
        seen.add(m);
        meshes.push(m);
      }
    };

    if (this.host.selectedMesh) {
      addMesh(this.host.selectedMesh);
    }
    if (Array.isArray(this.host.selectedNodes)) {
      for (const node of this.host.selectedNodes) {
        if (!node || node.isDisposed?.()) continue;
        if (node instanceof Mesh) {
          addMesh(node);
        } else if (typeof (node as any).getChildMeshes === 'function') {
          for (const child of (node as any).getChildMeshes(false)) {
            addMesh(child);
          }
        }
      }
    }
    return meshes;
  }

  public isEditorHelperMaterial(mat: Material | null | undefined): boolean {
    if (!mat) return true;
    if (
      mat === this.host.gridMaterial ||
      mat === this.host.viewportSolidMaterial ||
      mat === this.host.viewportWireframeOverlayMaterial
    ) {
      return true;
    }
    if (mat instanceof GridMaterial) return true;
    if ((mat as any).metadata?.isEditorHelper) return true;

    const name = mat.name || '';
    const lower = name.toLowerCase();
    if (
      name === 'gridMat' ||
      name === 'default material' ||
      name === 'minicad_face_highlight_mat' ||
      name === 'colorShader' ||
      name.startsWith('editor_') ||
      name.startsWith('__') ||
      lower.includes('gizmo') ||
      lower.includes('highlight_mat') ||
      lower.includes('skybox') ||
      lower.includes('backgroundmaterial')
    ) {
      return true;
    }

    // If bound exclusively to internal editor helper meshes, treat as helper material.
    let helperUses = 0;
    let userUses = 0;
    for (const mesh of this.host.scene.meshes) {
      if (!mesh || mesh.isDisposed?.()) continue;
      let usesMat = mesh.material === mat;
      if (!usesMat && mesh.material instanceof MultiMaterial) {
        usesMat = mesh.material.subMaterials.includes(mat);
      }
      if (!usesMat) continue;
      if (this.host.isEditorHelper(mesh)) helperUses++;
      else userUses++;
    }
    if (helperUses > 0 && userUses === 0) return true;

    return false;
  }

  public getSceneMaterials(): Material[] {
    const result: Material[] = [];
    const seen = new Set<Material>();
    for (const mat of this.host.scene.materials) {
      if (!mat || seen.has(mat)) continue;
      if (this.isEditorHelperMaterial(mat)) continue;
      seen.add(mat);
      result.push(mat);
    }
    return result;
  }

  public getMaterialByUniqueId(uniqueId: number): Material | null {
    return this.getSceneMaterials().find((m) => m.uniqueId === uniqueId) || null;
  }

  public getMaterialUsageMeshes(mat: Material): AbstractMesh[] {
    const users: AbstractMesh[] = [];
    for (const mesh of this.host.scene.meshes) {
      if (!mesh || mesh.isDisposed?.() || this.host.isEditorHelper(mesh)) continue;
      if (mesh.material === mat) {
        users.push(mesh);
      } else if (mesh.material instanceof MultiMaterial && mesh.material.subMaterials.includes(mat)) {
        users.push(mesh);
      }
    }
    return users;
  }

  public getSceneMaterialsInfo(): SceneMaterialInfo[] {
    const selectedMat = this.getSelectedMaterial();
    const materials = this.getSceneMaterials();

    return materials.map((mat) => {
      const users = this.getMaterialUsageMeshes(mat);
      let type: SceneMaterialInfo['type'] = 'Other';
      let colorHex = '#8b949e';
      let thumbnailUrl = '';
      let roughness: number | null = null;
      let metallic: number | null = null;

      if (mat instanceof PBRMaterial) {
        type = 'PBR';
        if (mat.albedoColor) colorHex = mat.albedoColor.toHexString();
        roughness = mat.roughness !== undefined ? mat.roughness : 0.5;
        metallic = mat.metallic !== undefined ? mat.metallic : 0.0;
        if (mat.albedoTexture instanceof Texture) {
          thumbnailUrl = this.resolveTextureImageUrl(mat.albedoTexture) || mat.albedoTexture.url || '';
        }
      } else if (mat instanceof StandardMaterial) {
        type = 'Standard';
        if (mat.diffuseColor) colorHex = mat.diffuseColor.toHexString();
        if (mat.diffuseTexture instanceof Texture) {
          thumbnailUrl = this.resolveTextureImageUrl(mat.diffuseTexture) || mat.diffuseTexture.url || '';
        }
      } else if (mat instanceof MultiMaterial) {
        type = 'Multi';
        const firstSub = mat.subMaterials.find((s) => !!s);
        if (firstSub instanceof PBRMaterial && firstSub.albedoColor) {
          colorHex = firstSub.albedoColor.toHexString();
        } else if (firstSub instanceof StandardMaterial && firstSub.diffuseColor) {
          colorHex = firstSub.diffuseColor.toHexString();
        }
      } else if (mat instanceof TerrainMaterial) {
        type = 'Terrain';
        colorHex = '#4e7c44';
        if (mat.diffuseTexture1 instanceof Texture) {
          thumbnailUrl = this.resolveTextureImageUrl(mat.diffuseTexture1) || mat.diffuseTexture1.url || '';
        }
      } else if (mat.getClassName?.() === 'ShaderMaterial') {
        type = 'Shader';
        colorHex = '#7c3aed';
      }

      const isProceduralAI = Boolean(
        mat instanceof PBRMaterial && (mat.metadata?.aiMaterialSpec?.proceduralTexture || mat.metadata?.aiProceduralRecipe)
      );

      return {
        uniqueId: mat.uniqueId,
        name: mat.name || `Material_${mat.uniqueId}`,
        type,
        colorHex,
        thumbnailUrl,
        roughness,
        metallic,
        meshCount: users.length,
        meshNames: users.map((u) => u.name || 'Mesh'),
        isActive: selectedMat === mat,
        isProceduralAI,
      };
    });
  }

  public generateUniqueMaterialName(baseName: string): string {
    const cleanBase = (baseName || 'Material').trim() || 'Material';
    const existing = new Set(this.host.scene.materials.map((m) => m.name));
    if (!existing.has(cleanBase)) return cleanBase;
    let idx = 2;
    while (existing.has(`${cleanBase}_${idx}`)) {
      idx++;
    }
    return `${cleanBase}_${idx}`;
  }

  public createLibraryPbrMaterial(name?: string, assignToSelected = false): PBRMaterial {
    const targetMeshes = assignToSelected ? this.getTargetMeshesForMaterial() : [];
    const baseName =
      name ||
      (targetMeshes.length === 1
        ? `Mat_${targetMeshes[0].name}`
        : `Material_${this.getSceneMaterials().length + 1}`);
    const matName = this.generateUniqueMaterialName(baseName);
    const mat = new PBRMaterial(matName, this.host.scene);
    mat.albedoColor = new Color3(0.9, 0.9, 0.9);
    mat.roughness = 0.5;
    mat.metallic = 0.0;
    mat.backFaceCulling = false;
    mat.twoSidedLighting = true;

    this.host.aiAgent?.materialRegistry?.set(mat.name, mat);

    if (assignToSelected && targetMeshes.length > 0) {
      const assignment = this.buildMaterialAssignmentOps(targetMeshes, mat);
      assignment.apply(mat);
      this.host.recordAction({
        name: `Create Material "${matName}"`,
        undo: () => {
          assignment.restorePrevious();
          this.host.scene.removeMaterial(mat);
          this.host.aiAgent?.materialRegistry?.delete(mat.name);
          this.host.events.onTexturesChanged?.();
          this.host.events.onSceneModified?.();
        },
        redo: () => {
          if (!this.host.scene.materials.includes(mat)) this.host.scene.addMaterial(mat);
          this.host.aiAgent?.materialRegistry?.set(mat.name, mat);
          assignment.apply(mat);
          this.host.events.onTexturesChanged?.();
          this.host.events.onSceneModified?.();
        },
      });
      this.host.events.onToast?.(`Created & assigned material "${matName}".`, 'success');
    } else {
      this.host.recordAction({
        name: `Create Library Material "${matName}"`,
        undo: () => {
          this.host.scene.removeMaterial(mat);
          this.host.aiAgent?.materialRegistry?.delete(mat.name);
          this.host.events.onTexturesChanged?.();
          this.host.events.onSceneModified?.();
        },
        redo: () => {
          if (!this.host.scene.materials.includes(mat)) this.host.scene.addMaterial(mat);
          this.host.aiAgent?.materialRegistry?.set(mat.name, mat);
          this.host.events.onTexturesChanged?.();
          this.host.events.onSceneModified?.();
        },
      });
      this.host.events.onToast?.(`Created material "${matName}" in Library.`, 'success');
    }

    this.host.events.onTexturesChanged?.();
    this.host.events.onSceneModified?.();
    return mat;
  }

  private buildMaterialAssignmentOps(
    targetMeshes: Mesh[],
    newMat: Material
  ): {
    apply: (m: Material | null) => void;
    restorePrevious: () => void;
  } {
    const primaryMesh = targetMeshes[0];
    const subMeshId: number | null =
      targetMeshes.length === 1 && this.host.selectedMesh === primaryMesh
        ? (this.host.selectedSubMeshId ?? null)
        : null;

    if (
      subMeshId !== null &&
      primaryMesh?.subMeshes?.[subMeshId] &&
      primaryMesh.material instanceof MultiMaterial
    ) {
      const multi = primaryMesh.material;
      const matIdx = primaryMesh.subMeshes[subMeshId].materialIndex;
      const prevSubMat = multi.subMaterials[matIdx] || null;
      const apply = (m: Material | null) => {
        if (primaryMesh.isDisposed()) return;
        multi.subMaterials[matIdx] = m;
      };
      return {
        apply,
        restorePrevious: () => apply(prevSubMat),
      };
    }

    const prevMaterials = targetMeshes.map((m) => ({ mesh: m, mat: m.material || null }));
    const apply = (m: Material | null) => {
      for (const entry of prevMaterials) {
        if (!entry.mesh.isDisposed()) {
          entry.mesh.material = m;
        }
      }
    };
    const restorePrevious = () => {
      for (const entry of prevMaterials) {
        if (!entry.mesh.isDisposed()) {
          entry.mesh.material = entry.mat;
        }
      }
    };
    return { apply, restorePrevious };
  }

  public assignMaterialToSelected(mat: Material): boolean {
    const targetMeshes = this.getTargetMeshesForMaterial();
    if (targetMeshes.length === 0) {
      this.host.events.onToast?.('Please select a mesh first.', 'warning');
      return false;
    }

    const ops = this.buildMaterialAssignmentOps(targetMeshes, mat);
    ops.apply(mat);

    this.host.recordAction({
      name: `Assign Material "${mat.name}"`,
      undo: () => {
        ops.restorePrevious();
        this.host.events.onTexturesChanged?.();
        this.host.events.onSceneModified?.();
      },
      redo: () => {
        ops.apply(mat);
        this.host.events.onTexturesChanged?.();
        this.host.events.onSceneModified?.();
      },
    });

    this.host.events.onTexturesChanged?.();
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(
      targetMeshes.length > 1
        ? `Assigned "${mat.name}" to ${targetMeshes.length} meshes.`
        : `Assigned "${mat.name}" to "${targetMeshes[0].name}".`,
      'success'
    );
    return true;
  }

  private ensureIndependentTextureClones(sourceMat: Material, clonedMat: Material): void {
    const textureKeys = [
      'albedoTexture',
      'diffuseTexture',
      'bumpTexture',
      'metallicTexture',
      'ambientTexture',
      'opacityTexture',
      'emissiveTexture',
      'specularTexture',
      'microSurfaceTexture',
      'reflectivityTexture',
    ];
    for (const key of textureKeys) {
      const srcTex = (sourceMat as any)[key];
      const dstTex = (clonedMat as any)[key];
      if (srcTex instanceof Texture && (!dstTex || dstTex === srcTex)) {
        const texClone = srcTex.clone();
        if (texClone) {
          texClone.uOffset = srcTex.uOffset;
          texClone.vOffset = srcTex.vOffset;
          texClone.uScale = srcTex.uScale;
          texClone.vScale = srcTex.vScale;
          texClone.wAng = srcTex.wAng;
          texClone.wrapU = srcTex.wrapU;
          texClone.wrapV = srcTex.wrapV;
          (clonedMat as any)[key] = texClone;
        }
      }
    }

    if (sourceMat instanceof PBRMaterial && clonedMat instanceof PBRMaterial) {
      const subBlocks: Array<[any, any, string[]]> = [
        [sourceMat.clearCoat, clonedMat.clearCoat, ['texture', 'bumpTexture']],
        [sourceMat.sheen, clonedMat.sheen, ['texture']],
        [sourceMat.anisotropy, clonedMat.anisotropy, ['texture']],
        [sourceMat.subSurface, clonedMat.subSurface, ['thicknessTexture']],
      ];
      for (const [srcBlock, dstBlock, keys] of subBlocks) {
        if (!srcBlock || !dstBlock) continue;
        for (const k of keys) {
          const srcTex = srcBlock[k];
          const dstTex = dstBlock[k];
          if (srcTex instanceof Texture && (!dstTex || dstTex === srcTex)) {
            const texClone = srcTex.clone();
            if (texClone) {
              texClone.uOffset = srcTex.uOffset;
              texClone.vOffset = srcTex.vOffset;
              texClone.uScale = srcTex.uScale;
              texClone.vScale = srcTex.vScale;
              texClone.wAng = srcTex.wAng;
              texClone.wrapU = srcTex.wrapU;
              texClone.wrapV = srcTex.wrapV;
              dstBlock[k] = texClone;
            }
          }
        }
      }
    }
  }

  public cloneMaterial(
    sourceMat: Material,
    options?: { name?: string; assignToSelected?: boolean }
  ): Material | null {
    if (!sourceMat) return null;
    const baseName = options?.name || `${sourceMat.name || 'Material'}_Copy`;
    const uniqueName = this.generateUniqueMaterialName(baseName);
    const cloned = sourceMat.clone(uniqueName);
    if (!cloned) {
      this.host.events.onToast?.(`Failed to clone material "${sourceMat.name}".`, 'error');
      return null;
    }

    this.ensureIndependentTextureClones(sourceMat, cloned);

    if ((sourceMat as any).metadata) {
      try {
        (cloned as any).metadata = JSON.parse(JSON.stringify((sourceMat as any).metadata));
      } catch {
        (cloned as any).metadata = { ...(sourceMat as any).metadata };
      }
    }

    if (cloned instanceof PBRMaterial) {
      this.host.aiAgent?.materialRegistry?.set(cloned.name, cloned);
    }

    const assignToSelected = Boolean(options?.assignToSelected);
    const targetMeshes = assignToSelected ? this.getTargetMeshesForMaterial() : [];

    if (assignToSelected && targetMeshes.length > 0) {
      const ops = this.buildMaterialAssignmentOps(targetMeshes, cloned);
      ops.apply(cloned);
      this.host.recordAction({
        name: `Clone & Assign Material "${cloned.name}"`,
        undo: () => {
          ops.restorePrevious();
          this.host.scene.removeMaterial(cloned);
          if (cloned instanceof PBRMaterial) {
            this.host.aiAgent?.materialRegistry?.delete(cloned.name);
          }
          this.host.events.onTexturesChanged?.();
          this.host.events.onSceneModified?.();
        },
        redo: () => {
          if (!this.host.scene.materials.includes(cloned)) this.host.scene.addMaterial(cloned);
          if (cloned instanceof PBRMaterial) {
            this.host.aiAgent?.materialRegistry?.set(cloned.name, cloned);
          }
          ops.apply(cloned);
          this.host.events.onTexturesChanged?.();
          this.host.events.onSceneModified?.();
        },
      });
      this.host.events.onToast?.(`Cloned "${sourceMat.name}" as "${cloned.name}" with independent UVs.`, 'success');
    } else {
      this.host.recordAction({
        name: `Clone Material "${cloned.name}"`,
        undo: () => {
          this.host.scene.removeMaterial(cloned);
          if (cloned instanceof PBRMaterial) {
            this.host.aiAgent?.materialRegistry?.delete(cloned.name);
          }
          this.host.events.onTexturesChanged?.();
          this.host.events.onSceneModified?.();
        },
        redo: () => {
          if (!this.host.scene.materials.includes(cloned)) this.host.scene.addMaterial(cloned);
          if (cloned instanceof PBRMaterial) {
            this.host.aiAgent?.materialRegistry?.set(cloned.name, cloned);
          }
          this.host.events.onTexturesChanged?.();
          this.host.events.onSceneModified?.();
        },
      });
      this.host.events.onToast?.(`Cloned material "${sourceMat.name}" → "${cloned.name}".`, 'success');
    }

    this.host.events.onTexturesChanged?.();
    this.host.events.onSceneModified?.();
    return cloned;
  }

  public deleteSceneMaterial(mat: Material): boolean {
    if (!mat || this.isEditorHelperMaterial(mat)) return false;

    const directUsers: AbstractMesh[] = [];
    const multiUsers: Array<{ multi: MultiMaterial; index: number }> = [];

    for (const mesh of this.host.scene.meshes) {
      if (!mesh || mesh.isDisposed?.() || this.host.isEditorHelper(mesh)) continue;
      if (mesh.material === mat) {
        directUsers.push(mesh);
      } else if (mesh.material instanceof MultiMaterial) {
        mesh.material.subMaterials.forEach((sub, idx) => {
          if (sub === mat) {
            multiUsers.push({ multi: mesh.material as MultiMaterial, index: idx });
          }
        });
      }
    }

    const doDelete = () => {
      for (const m of directUsers) {
        if (!m.isDisposed?.()) m.material = null;
      }
      for (const entry of multiUsers) {
        entry.multi.subMaterials[entry.index] = null;
      }
      this.host.scene.removeMaterial(mat);
      if (mat instanceof PBRMaterial) {
        this.host.aiAgent?.materialRegistry?.delete(mat.name);
      }
      this.host.events.onTexturesChanged?.();
      this.host.events.onSceneModified?.();
    };

    const doRestore = () => {
      if (!this.host.scene.materials.includes(mat)) {
        this.host.scene.addMaterial(mat);
      }
      if (mat instanceof PBRMaterial) {
        this.host.aiAgent?.materialRegistry?.set(mat.name, mat);
      }
      for (const m of directUsers) {
        if (!m.isDisposed?.()) m.material = mat;
      }
      for (const entry of multiUsers) {
        entry.multi.subMaterials[entry.index] = mat;
      }
      this.host.events.onTexturesChanged?.();
      this.host.events.onSceneModified?.();
    };

    doDelete();

    this.host.recordAction({
      name: `Delete Material "${mat.name}"`,
      undo: doRestore,
      redo: doDelete,
    });

    this.host.events.onToast?.(`Deleted material "${mat.name}".`, 'info');
    return true;
  }

  public createNewMaterialForSelected(name?: string): Material | null {
    if (!this.host.selectedMesh) {
      this.host.events.onToast?.('Please select a mesh first.', 'warning');
      return null;
    }
    return this.createLibraryPbrMaterial(name, true);
  }

  public getActiveMaterialTexture(): Texture | null {
    const mat = this.getSelectedMaterial();
    if (!mat) return null;
    if (mat instanceof PBRMaterial) {
      return (mat.albedoTexture as Texture) || null;
    } else if (mat instanceof StandardMaterial) {
      return (mat.diffuseTexture as Texture) || null;
    }
    return null;
  }

  private buildActiveTextureSlot(
    tex: unknown,
    slot: ActiveTextureSlotInfo['slot'],
    label: string
  ): ActiveTextureSlotInfo | null {
    if (!(tex instanceof Texture)) return null;
    const size = tex.getSize();
    return {
      slot,
      label,
      name: tex.name || 'embedded_texture',
      url: this.resolveTextureImageUrl(tex) || tex.url || '',
      width: size.width || 0,
      height: size.height || 0,
    };
  }

  /**
   * Returns structured metadata about all textures currently assigned to the selected material.
   */
  public getActiveMaterialTexturesInfo(): ActiveMaterialTexturesInfo {
    const mat = this.getSelectedMaterial();
    if (!mat) {
      return {
        hasMaterial: false,
        materialName: 'No material',
        materialType: 'None',
        albedo: null,
        bump: null,
        emissive: null,
        metallic: null,
        extra: [],
      };
    }

    if (mat instanceof PBRMaterial) {
      return {
        hasMaterial: true,
        materialName: mat.name || 'Material',
        materialType: 'PBR',
        albedo: this.buildActiveTextureSlot(mat.albedoTexture, 'albedo', 'Albedo'),
        bump: this.buildActiveTextureSlot(mat.bumpTexture, 'normal', 'Normal / Bump'),
        emissive: this.buildActiveTextureSlot(mat.emissiveTexture, 'emissive', 'Emissive'),
        metallic: this.buildActiveTextureSlot(mat.metallicTexture, 'metallic', 'Metallic / Roughness'),
        extra: [],
      };
    }

    if (mat instanceof StandardMaterial) {
      return {
        hasMaterial: true,
        materialName: mat.name || 'Standard Material',
        materialType: 'Standard',
        albedo: this.buildActiveTextureSlot(mat.diffuseTexture, 'diffuse', 'Diffuse'),
        bump: this.buildActiveTextureSlot(mat.bumpTexture, 'normal', 'Normal / Bump'),
        emissive: this.buildActiveTextureSlot(mat.emissiveTexture, 'emissive', 'Emissive'),
        metallic: null,
        extra: [],
      };
    }

    if (mat instanceof TerrainMaterial) {
      const extra: ActiveTextureSlotInfo[] = [];
      const t1 = this.buildActiveTextureSlot(mat.diffuseTexture1, 'terrain1', 'Layer 1 (High)');
      const t2 = this.buildActiveTextureSlot(mat.diffuseTexture2, 'terrain2', 'Layer 2 (Mid)');
      const t3 = this.buildActiveTextureSlot(mat.diffuseTexture3, 'terrain3', 'Layer 3 (Low)');
      if (t1) extra.push(t1);
      if (t2) extra.push(t2);
      if (t3) extra.push(t3);
      return {
        hasMaterial: true,
        materialName: mat.name || 'Terrain Material',
        materialType: 'Terrain',
        albedo: null,
        bump: null,
        emissive: null,
        metallic: null,
        extra,
      };
    }

    if (mat instanceof MultiMaterial) {
      const extra: ActiveTextureSlotInfo[] = [];
      for (const sub of mat.subMaterials || []) {
        if (!sub) continue;
        if (sub instanceof PBRMaterial && sub.albedoTexture) {
          const slot = this.buildActiveTextureSlot(sub.albedoTexture, 'albedo', sub.name || 'Sub-material');
          if (slot) extra.push(slot);
        } else if (sub instanceof StandardMaterial && sub.diffuseTexture) {
          const slot = this.buildActiveTextureSlot(sub.diffuseTexture, 'diffuse', sub.name || 'Sub-material');
          if (slot) extra.push(slot);
        }
      }
      return {
        hasMaterial: true,
        materialName: mat.name || 'MultiMaterial',
        materialType: 'MultiMaterial',
        albedo: null,
        bump: null,
        emissive: null,
        metallic: null,
        extra,
      };
    }

    return {
      hasMaterial: true,
      materialName: mat.name || 'Material',
      materialType: mat.getClassName?.() || 'Material',
      albedo: null,
      bump: null,
      emissive: null,
      metallic: null,
      extra: [],
    };
  }

  /**
   * Checks whether an embedded texture entry is currently assigned to the given material.
   */
  public isTextureAssignedToMaterial(
    mat: Material | null,
    texInfo: Pick<EmbeddedTextureInfo, 'id' | 'name' | 'url' | 'width' | 'height' | 'isAtlas' | 'atlasId'>
  ): { isAlbedo: boolean; isBump: boolean; isOther: boolean } {
    if (!mat) return { isAlbedo: false, isBump: false, isOther: false };

    const atlasTex =
      texInfo.isAtlas && texInfo.atlasId ? this.host.textureAtlasManager.getAtlas(texInfo.atlasId)?.texture : undefined;

    const matches = (matTex: unknown): boolean => {
      if (!(matTex instanceof Texture)) return false;
      if (texInfo.isAtlas && texInfo.atlasId) {
        if (mat.metadata?.atlasId === texInfo.atlasId || atlasTex === matTex) {
          return true;
        }
      }
      if (texInfo.id && matTex.uniqueId && String(matTex.uniqueId) === texInfo.id) {
        return true;
      }
      if (texInfo.url && matTex.url === texInfo.url) {
        return true;
      }
      if (texInfo.url && this.resolveTextureImageUrl(matTex) === texInfo.url) {
        return true;
      }
      if (
        texInfo.name &&
        matTex.name === texInfo.name &&
        texInfo.name !== 'embedded_texture' &&
        !texInfo.name.startsWith('data:')
      ) {
        const size = matTex.getSize();
        if (texInfo.width > 0 && size.width > 0) {
          return size.width === texInfo.width && size.height === texInfo.height;
        }
        return true;
      }
      return false;
    };

    if (mat instanceof PBRMaterial) {
      return {
        isAlbedo: matches(mat.albedoTexture),
        isBump: matches(mat.bumpTexture),
        isOther: matches(mat.emissiveTexture) || matches(mat.metallicTexture) || matches(mat.opacityTexture),
      };
    }

    if (mat instanceof StandardMaterial) {
      return {
        isAlbedo: matches(mat.diffuseTexture),
        isBump: matches(mat.bumpTexture),
        isOther: matches(mat.emissiveTexture) || matches(mat.specularTexture) || matches(mat.opacityTexture),
      };
    }

    if (mat instanceof TerrainMaterial) {
      return {
        isAlbedo: matches(mat.diffuseTexture1) || matches(mat.diffuseTexture2) || matches(mat.diffuseTexture3),
        isBump: false,
        isOther: matches(mat.mixTexture),
      };
    }

    return { isAlbedo: false, isBump: false, isOther: false };
  }

  public applyTextureToSelectedMaterial(url: string, name?: string): boolean {
    const mesh = this.host.selectedMesh;
    const prevMeshMat = mesh ? mesh.material : null;
    let selMat = this.getSelectedMaterial();
    let createdNewMat = false;
    if (!selMat && mesh) {
      selMat = this.host.runWithoutRecording(() => this.createNewMaterialForSelected());
      createdNewMat = !!selMat;
    }
    if (!selMat) {
      this.host.events.onToast?.('Please select a mesh first', 'warning');
      return false;
    }

    // Capture previous texture state
    const targetMat = selMat;
    const prevAlbedo =
      targetMat instanceof PBRMaterial
        ? targetMat.albedoTexture
        : targetMat instanceof StandardMaterial
        ? targetMat.diffuseTexture
        : null;
    const prevUseAlpha =
      targetMat instanceof PBRMaterial
        ? targetMat.useAlphaFromAlbedoTexture
        : targetMat instanceof StandardMaterial
        ? targetMat.useAlphaFromDiffuseTexture
        : false;
    const prevTransMode =
      targetMat instanceof PBRMaterial ? targetMat.transparencyMode : null;

    // Reuse existing Texture instance in the scene with the same URL if available
    let tex = this.host.scene.textures.find(
      (t): t is Texture =>
        t instanceof Texture && !(t as any).isRenderTarget && (t.url === url || this.resolveTextureImageUrl(t) === url)
    );
    if (!tex) {
      tex = new Texture(url, this.host.scene, false, false, Texture.NEAREST_SAMPLINGMODE);
      if (name) tex.name = name;
    } else if (name) {
      tex.name = name;
    }

    // Default texture alpha to false - the user decides whether to enable alpha and transparency
    const prevTexHasAlpha = tex.hasAlpha;
    tex.hasAlpha = false;

    if (targetMat instanceof PBRMaterial) {
      targetMat.albedoTexture = tex;
      targetMat.useAlphaFromAlbedoTexture = false;
      targetMat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
    } else if (targetMat instanceof StandardMaterial) {
      targetMat.diffuseTexture = tex;
      targetMat.useAlphaFromDiffuseTexture = false;
    }

    const appliedTex = tex;
    this.host.recordAction({
      name: `Apply Texture "${appliedTex.name || 'texture'}"`,
      undo: () => {
        if (createdNewMat && mesh && !mesh.isDisposed()) {
          mesh.material = prevMeshMat;
        } else if (targetMat instanceof PBRMaterial) {
          targetMat.albedoTexture = prevAlbedo;
          targetMat.useAlphaFromAlbedoTexture = prevUseAlpha;
          targetMat.transparencyMode = prevTransMode;
        } else if (targetMat instanceof StandardMaterial) {
          targetMat.diffuseTexture = prevAlbedo;
          targetMat.useAlphaFromDiffuseTexture = prevUseAlpha;
        }
        appliedTex.hasAlpha = prevTexHasAlpha;
        this.host.events.onTexturesChanged?.();
      },
      redo: () => {
        if (createdNewMat && mesh && !mesh.isDisposed()) {
          mesh.material = targetMat;
        }
        appliedTex.hasAlpha = false;
        if (targetMat instanceof PBRMaterial) {
          targetMat.albedoTexture = appliedTex;
          targetMat.useAlphaFromAlbedoTexture = false;
          targetMat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
        } else if (targetMat instanceof StandardMaterial) {
          targetMat.diffuseTexture = appliedTex;
          targetMat.useAlphaFromDiffuseTexture = false;
        }
        this.host.events.onTexturesChanged?.();
      },
    });

    this.host.events.onTexturesChanged?.();
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Applied texture to material "${selMat.name}"`, 'success');
    return true;
  }

  /**
   * Removes the active diffuse/albedo texture from the selected material without deleting the embedded texture.
   */
  public removeTextureFromSelectedMaterial(): boolean {
    const selMat = this.getSelectedMaterial();
    if (!selMat) return false;
    if (selMat instanceof PBRMaterial) {
      if (!selMat.albedoTexture) return false;
      const prevTex = selMat.albedoTexture;
      const prevUseAlpha = selMat.useAlphaFromAlbedoTexture;
      const prevTransMode = selMat.transparencyMode;
      selMat.albedoTexture = null;
      selMat.useAlphaFromAlbedoTexture = false;
      selMat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
      this.host.recordAction({
        name: `Remove Texture from "${selMat.name}"`,
        undo: () => {
          selMat.albedoTexture = prevTex;
          selMat.useAlphaFromAlbedoTexture = prevUseAlpha;
          selMat.transparencyMode = prevTransMode;
          this.host.events.onTexturesChanged?.();
        },
        redo: () => {
          selMat.albedoTexture = null;
          selMat.useAlphaFromAlbedoTexture = false;
          selMat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
          this.host.events.onTexturesChanged?.();
        },
      });
      this.host.events.onTexturesChanged?.();
      this.host.events.onSceneModified?.();
      this.host.events.onToast?.(`Removed texture from material "${selMat.name}"`, 'info');
      return true;
    }
    if (selMat instanceof StandardMaterial) {
      if (!selMat.diffuseTexture) return false;
      const prevTex = selMat.diffuseTexture;
      const prevUseAlpha = selMat.useAlphaFromDiffuseTexture;
      selMat.diffuseTexture = null;
      selMat.useAlphaFromDiffuseTexture = false;
      this.host.recordAction({
        name: `Remove Texture from "${selMat.name}"`,
        undo: () => {
          selMat.diffuseTexture = prevTex;
          selMat.useAlphaFromDiffuseTexture = prevUseAlpha;
          this.host.events.onTexturesChanged?.();
        },
        redo: () => {
          selMat.diffuseTexture = null;
          selMat.useAlphaFromDiffuseTexture = false;
          this.host.events.onTexturesChanged?.();
        },
      });
      this.host.events.onTexturesChanged?.();
      this.host.events.onSceneModified?.();
      this.host.events.onToast?.(`Removed texture from material "${selMat.name}"`, 'info');
      return true;
    }
    return false;
  }

  public applyBumpTextureToSelectedMaterial(fileOrUrl: File | string, name?: string): boolean {
    const mesh = this.host.selectedMesh;
    const prevMeshMat = mesh ? mesh.material : null;
    let selMat = this.getSelectedMaterial();
    let createdNewMat = false;
    if (!selMat && mesh) {
      selMat = this.host.runWithoutRecording(() => this.createNewMaterialForSelected());
      createdNewMat = !!selMat;
    }
    if (!selMat) {
      this.host.events.onToast?.('Please select a mesh first', 'warning');
      return false;
    }

    const targetMat = selMat;
    const prevBump =
      targetMat instanceof PBRMaterial || targetMat instanceof StandardMaterial ? targetMat.bumpTexture : null;
    const prevBumpLevel = prevBump ? prevBump.level : 1.0;

    let url: string;
    let texName = name;
    if (fileOrUrl instanceof File) {
      url = URL.createObjectURL(fileOrUrl);
      this.host.objectUrls.add(url);
      if (!texName) texName = fileOrUrl.name;
      this.host.registerDroppedFiles([fileOrUrl]);
    } else {
      url = fileOrUrl;
    }

    // Reuse existing Texture instance in the scene with the same URL if available
    let tex = this.host.scene.textures.find(
      (t): t is Texture =>
        t instanceof Texture && !(t as any).isRenderTarget && (t.url === url || this.resolveTextureImageUrl(t) === url)
    );
    if (!tex) {
      tex = new Texture(url, this.host.scene, false, false, Texture.NEAREST_SAMPLINGMODE);
      if (texName) tex.name = texName;
    } else if (texName) {
      tex.name = texName;
    }
    tex.hasAlpha = false;

    const baseTex = this.getActiveMaterialTexture();
    if (baseTex) {
      tex.uOffset = baseTex.uOffset;
      tex.vOffset = baseTex.vOffset;
      tex.uScale = baseTex.uScale;
      tex.vScale = baseTex.vScale;
      tex.wAng = baseTex.wAng;
      tex.wrapU = baseTex.wrapU;
      tex.wrapV = baseTex.wrapV;
    }

    if (targetMat instanceof PBRMaterial || targetMat instanceof StandardMaterial) {
      targetMat.bumpTexture = tex;
      tex.level = 1.0;
    }

    const appliedTex = tex;
    this.host.recordAction({
      name: `Apply Bump/Normal Map "${appliedTex.name || 'normal'}"`,
      undo: () => {
        if (createdNewMat && mesh && !mesh.isDisposed()) {
          mesh.material = prevMeshMat;
        } else if (targetMat instanceof PBRMaterial || targetMat instanceof StandardMaterial) {
          targetMat.bumpTexture = prevBump;
          if (prevBump) prevBump.level = prevBumpLevel;
        }
        this.host.events.onTexturesChanged?.();
      },
      redo: () => {
        if (createdNewMat && mesh && !mesh.isDisposed()) {
          mesh.material = targetMat;
        }
        if (targetMat instanceof PBRMaterial || targetMat instanceof StandardMaterial) {
          targetMat.bumpTexture = appliedTex;
          appliedTex.level = 1.0;
        }
        this.host.events.onTexturesChanged?.();
      },
    });

    this.host.events.onTexturesChanged?.();
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Applied bump/normal map to material "${selMat.name}"`, 'success');
    return true;
  }

  public applyNormalMapToSelectedMaterial(fileOrUrl: File | string, name?: string): boolean {
    const res = this.applyBumpTextureToSelectedMaterial(fileOrUrl, name);
    if (res) {
      const selMat = this.getSelectedMaterial();
      this.host.events.onToast?.(`Applied normal map to material "${selMat?.name || 'selected'}"`, 'success');
    }
    return res;
  }

  public removeBumpTextureFromSelectedMaterial(): boolean {
    const selMat = this.getSelectedMaterial();
    if (!selMat) return false;
    if (selMat instanceof PBRMaterial || selMat instanceof StandardMaterial) {
      if (!selMat.bumpTexture) return false;
      const prevBump = selMat.bumpTexture;
      selMat.bumpTexture = null;
      this.host.recordAction({
        name: `Remove Bump Map from "${selMat.name}"`,
        undo: () => {
          selMat.bumpTexture = prevBump;
          this.host.events.onTexturesChanged?.();
        },
        redo: () => {
          selMat.bumpTexture = null;
          this.host.events.onTexturesChanged?.();
        },
      });
      this.host.events.onTexturesChanged?.();
      this.host.events.onSceneModified?.();
      this.host.events.onToast?.(`Removed normal / bump map from material "${selMat.name}"`, 'info');
      return true;
    }
    return false;
  }

  public setBumpLevel(level: number): void {
    const selMat = this.getSelectedMaterial();
    if (!selMat) return;
    if ((selMat instanceof PBRMaterial || selMat instanceof StandardMaterial) && selMat.bumpTexture) {
      selMat.bumpTexture.level = level;
      this.host.events.onSceneModified?.();
    }
  }

  public setInvertNormalMapX(invert: boolean): void {
    const selMat = this.getSelectedMaterial();
    if (!selMat) return;
    if (selMat instanceof PBRMaterial || selMat instanceof StandardMaterial) {
      const prev = !!selMat.invertNormalMapX;
      if (prev === invert) return;
      selMat.invertNormalMapX = invert;
      this.host.recordAction({
        name: `Invert Normal Map X (${invert ? 'On' : 'Off'})`,
        undo: () => {
          selMat.invertNormalMapX = prev;
        },
        redo: () => {
          selMat.invertNormalMapX = invert;
        },
      });
      this.host.events.onSceneModified?.();
    }
  }

  public setInvertNormalMapY(invert: boolean): void {
    const selMat = this.getSelectedMaterial();
    if (!selMat) return;
    if (selMat instanceof PBRMaterial || selMat instanceof StandardMaterial) {
      const prev = !!selMat.invertNormalMapY;
      if (prev === invert) return;
      selMat.invertNormalMapY = invert;
      this.host.recordAction({
        name: `Invert Normal Map Y (${invert ? 'On' : 'Off'})`,
        undo: () => {
          selMat.invertNormalMapY = prev;
        },
        redo: () => {
          selMat.invertNormalMapY = invert;
        },
      });
      this.host.events.onSceneModified?.();
    }
  }

  public setUseParallax(enabled: boolean): void {
    const selMat = this.getSelectedMaterial();
    if (!selMat) return;
    if (selMat instanceof PBRMaterial || selMat instanceof StandardMaterial) {
      const prev = !!selMat.useParallax;
      if (prev === enabled) return;
      selMat.useParallax = enabled;
      this.host.recordAction({
        name: `Parallax Mapping (${enabled ? 'On' : 'Off'})`,
        undo: () => {
          selMat.useParallax = prev;
        },
        redo: () => {
          selMat.useParallax = enabled;
        },
      });
      this.host.events.onSceneModified?.();
    }
  }

  public setUseParallaxOcclusion(enabled: boolean): void {
    const selMat = this.getSelectedMaterial();
    if (!selMat) return;
    if (selMat instanceof PBRMaterial || selMat instanceof StandardMaterial) {
      const prevOcclusion = !!selMat.useParallaxOcclusion;
      const prevParallax = !!selMat.useParallax;
      if (prevOcclusion === enabled && (!enabled || prevParallax)) return;
      selMat.useParallaxOcclusion = enabled;
      if (enabled) {
        selMat.useParallax = true;
      }
      const nextParallax = !!selMat.useParallax;
      this.host.recordAction({
        name: `Parallax Occlusion (${enabled ? 'On' : 'Off'})`,
        undo: () => {
          selMat.useParallaxOcclusion = prevOcclusion;
          selMat.useParallax = prevParallax;
        },
        redo: () => {
          selMat.useParallaxOcclusion = enabled;
          selMat.useParallax = nextParallax;
        },
      });
      this.host.events.onSceneModified?.();
    }
  }

  public setParallaxScaleBias(scale: number): void {
    const selMat = this.getSelectedMaterial();
    if (!selMat) return;
    if (selMat instanceof PBRMaterial || selMat instanceof StandardMaterial) {
      selMat.parallaxScaleBias = scale;
      this.host.events.onSceneModified?.();
    }
  }

  public generateNormalMapFromActiveTexture(strength: number = 2.0): boolean {
    const selMat = this.getSelectedMaterial();
    if (!selMat || !(selMat instanceof PBRMaterial || selMat instanceof StandardMaterial)) {
      this.host.events.onToast?.('Please select a mesh with a material first', 'warning');
      return false;
    }
    const baseTex = this.getActiveMaterialTexture();
    if (!baseTex || !baseTex.url) {
      this.host.events.onToast?.('No active diffuse/albedo texture found to generate normal map from', 'warning');
      return false;
    }

    if (typeof document === 'undefined') return false;

    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth || 256;
          canvas.height = img.naturalHeight || 256;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const normalUrl = generateNormalMapFromCanvas(canvas, strength, !!selMat.invertNormalMapY);
          const normName = `${(baseTex.name || 'texture').replace(/\.[^/.]+$/, '')}_normal.png`;
          this.applyBumpTextureToSelectedMaterial(normalUrl, normName);
          this.host.events.onToast?.(`Generated and applied normal map from "${baseTex.name || 'texture'}"`, 'success');
        } catch (e: any) {
          this.host.events.onToast?.(`Failed to generate normal map: ${e.message}`, 'error');
        }
      };
      img.onerror = () => {
        this.host.events.onToast?.('Failed to load active texture image for normal map generation', 'error');
      };
      img.src = baseTex.url;
      return true;
    } catch {
      return false;
    }
  }

  public getMaterialBumpInfo(): {
    hasBump: boolean;
    name: string;
    level: number;
    invertX: boolean;
    invertY: boolean;
    useParallax: boolean;
    useParallaxOcclusion: boolean;
    parallaxScaleBias: number;
  } {
    const selMat = this.getSelectedMaterial();
    if (!selMat || !(selMat instanceof PBRMaterial || selMat instanceof StandardMaterial)) {
      return {
        hasBump: false,
        name: 'None',
        level: 1.0,
        invertX: false,
        invertY: false,
        useParallax: false,
        useParallaxOcclusion: false,
        parallaxScaleBias: 0.05,
      };
    }
    const hasBump = !!selMat.bumpTexture;
    const name = selMat.bumpTexture?.name || 'None';
    const level = selMat.bumpTexture?.level ?? 1.0;
    const invertX = !!selMat.invertNormalMapX;
    const invertY = !!selMat.invertNormalMapY;
    const useParallax = !!selMat.useParallax;
    const useParallaxOcclusion = !!selMat.useParallaxOcclusion;
    const parallaxScaleBias = typeof selMat.parallaxScaleBias === 'number' ? selMat.parallaxScaleBias : 0.05;
    return { hasBump, name, level, invertX, invertY, useParallax, useParallaxOcclusion, parallaxScaleBias };
  }

  public setTextureAlpha(enabled: boolean): void {
    const mat = this.getSelectedMaterial();
    if (!mat) return;
    const tex = this.getActiveMaterialTexture();
    const prevTexAlpha = tex ? !!tex.hasAlpha : false;
    const prevBackFace = mat.backFaceCulling;
    const prevUseAlpha =
      mat instanceof PBRMaterial
        ? mat.useAlphaFromAlbedoTexture
        : mat instanceof StandardMaterial
        ? mat.useAlphaFromDiffuseTexture
        : false;
    const prevTransMode = mat instanceof PBRMaterial ? mat.transparencyMode : null;

    if (tex) {
      tex.hasAlpha = enabled;
    }
    if (mat instanceof PBRMaterial) {
      mat.useAlphaFromAlbedoTexture = enabled;
      if (
        enabled &&
        (mat.transparencyMode === PBRMaterial.PBRMATERIAL_OPAQUE ||
          mat.transparencyMode === undefined ||
          mat.transparencyMode === null)
      ) {
        mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATESTANDBLEND;
      } else if (!enabled) {
        mat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
      }
      mat.backFaceCulling = !enabled;
    } else if (mat instanceof StandardMaterial) {
      mat.useAlphaFromDiffuseTexture = enabled;
      mat.backFaceCulling = !enabled;
    }

    const nextBackFace = mat.backFaceCulling;
    const nextTransMode = mat instanceof PBRMaterial ? mat.transparencyMode : null;
    this.host.recordAction({
      name: `Texture Alpha (${enabled ? 'On' : 'Off'})`,
      undo: () => {
        if (tex) tex.hasAlpha = prevTexAlpha;
        mat.backFaceCulling = prevBackFace;
        if (mat instanceof PBRMaterial) {
          mat.useAlphaFromAlbedoTexture = prevUseAlpha;
          mat.transparencyMode = prevTransMode;
        } else if (mat instanceof StandardMaterial) {
          mat.useAlphaFromDiffuseTexture = prevUseAlpha;
        }
      },
      redo: () => {
        if (tex) tex.hasAlpha = enabled;
        mat.backFaceCulling = nextBackFace;
        if (mat instanceof PBRMaterial) {
          mat.useAlphaFromAlbedoTexture = enabled;
          mat.transparencyMode = nextTransMode;
        } else if (mat instanceof StandardMaterial) {
          mat.useAlphaFromDiffuseTexture = enabled;
        }
      },
    });

    this.host.events.onSceneModified?.();
  }

  public setMaterialTransparencyMode(mode: number): void {
    const mat = this.getSelectedMaterial();
    if (!mat) return;
    const tex = this.getActiveMaterialTexture();
    const prevTexAlpha = tex ? !!tex.hasAlpha : false;
    const prevBackFace = mat.backFaceCulling;
    const prevMode = (mat as any).transparencyMode;
    const prevUseAlpha =
      mat instanceof PBRMaterial
        ? mat.useAlphaFromAlbedoTexture
        : mat instanceof StandardMaterial
        ? mat.useAlphaFromDiffuseTexture
        : false;

    if (mat instanceof PBRMaterial) {
      mat.transparencyMode = mode;
      mat.useAlphaFromAlbedoTexture = mode !== PBRMaterial.PBRMATERIAL_OPAQUE;
      if (mode !== PBRMaterial.PBRMATERIAL_OPAQUE) mat.backFaceCulling = false;
    } else if (mat instanceof StandardMaterial) {
      mat.transparencyMode = mode;
      mat.useAlphaFromDiffuseTexture = mode !== 0;
      if (mode !== 0) mat.backFaceCulling = false;
    }
    if (tex) {
      tex.hasAlpha = mode !== 0;
    }

    const nextBackFace = mat.backFaceCulling;
    const nextUseAlpha =
      mat instanceof PBRMaterial
        ? mat.useAlphaFromAlbedoTexture
        : mat instanceof StandardMaterial
        ? mat.useAlphaFromDiffuseTexture
        : false;
    this.host.recordAction({
      name: `Change Transparency Mode`,
      undo: () => {
        if (tex) tex.hasAlpha = prevTexAlpha;
        mat.backFaceCulling = prevBackFace;
        if (mat instanceof PBRMaterial) {
          mat.transparencyMode = prevMode;
          mat.useAlphaFromAlbedoTexture = prevUseAlpha;
        } else if (mat instanceof StandardMaterial) {
          mat.transparencyMode = prevMode;
          mat.useAlphaFromDiffuseTexture = prevUseAlpha;
        }
      },
      redo: () => {
        if (tex) tex.hasAlpha = mode !== 0;
        mat.backFaceCulling = nextBackFace;
        if (mat instanceof PBRMaterial) {
          mat.transparencyMode = mode;
          mat.useAlphaFromAlbedoTexture = nextUseAlpha;
        } else if (mat instanceof StandardMaterial) {
          mat.transparencyMode = mode;
          mat.useAlphaFromDiffuseTexture = nextUseAlpha;
        }
      },
    });

    this.host.events.onSceneModified?.();
  }

  public setMaterialTwoSided(twoSided: boolean): void {
    const mat = this.getSelectedMaterial();
    if (!mat) return;
    const prevBackFace = mat.backFaceCulling;
    const nextBackFace = !twoSided;
    if (prevBackFace === nextBackFace) return;
    mat.backFaceCulling = nextBackFace;
    this.host.recordAction({
      name: `Two-Sided Material (${twoSided ? 'On' : 'Off'})`,
      undo: () => {
        mat.backFaceCulling = prevBackFace;
      },
      redo: () => {
        mat.backFaceCulling = nextBackFace;
      },
    });
    this.host.events.onSceneModified?.();
  }

  public setMaterialAlphaCutOff(cutoff: number): void {
    const mat = this.getSelectedMaterial();
    if (!mat) return;
    if (mat instanceof PBRMaterial) {
      mat.alphaCutOff = cutoff;
    }
    this.host.events.onSceneModified?.();
  }

  public getMaterialTransparencyInfo(): {
    hasAlpha: boolean;
    mode: number;
    twoSided: boolean;
    alphaCutOff: number;
  } {
    const mat = this.getSelectedMaterial();
    if (!mat) return { hasAlpha: false, mode: 0, twoSided: true, alphaCutOff: 0.5 };
    const tex = this.getActiveMaterialTexture();
    const hasAlpha = tex ? !!tex.hasAlpha : false;
    let mode = 0;
    let alphaCutOff = 0.5;
    if (mat instanceof PBRMaterial) {
      mode = mat.transparencyMode ?? (hasAlpha ? PBRMaterial.PBRMATERIAL_ALPHATESTANDBLEND : 0);
      alphaCutOff = mat.alphaCutOff ?? 0.5;
    } else if (mat instanceof StandardMaterial) {
      mode = (mat as any).transparencyMode ?? (hasAlpha ? 2 : 0);
    }
    const twoSided = mat.backFaceCulling === false;
    return { hasAlpha, mode, twoSided, alphaCutOff };
  }

  private recordMeshUVEdit(
    mesh: Mesh,
    actionName: string,
    beforeUVs: number[] | null,
    afterUVs: number[]
  ): void {
    const afterCopy = [...afterUVs];
    const beforeCopy = beforeUVs ? [...beforeUVs] : null;
    this.host.recordAction({
      name: actionName,
      undo: () => {
        if (mesh.isDisposed()) return;
        if (beforeCopy) {
          mesh.setVerticesData(VertexBuffer.UVKind, [...beforeCopy], true);
        } else {
          mesh.removeVerticesData(VertexBuffer.UVKind);
        }
      },
      redo: () => {
        if (mesh.isDisposed()) return;
        mesh.setVerticesData(VertexBuffer.UVKind, [...afterCopy], true);
      },
    });
  }

  public applyTriplanarUVs(scaleOrUScale: number = 1.0, vScaleParam?: number): void {
    if (!this.host.selectedMesh) {
      this.host.events.onToast?.('Please select a mesh first.', 'warning');
      return;
    }
    const mesh = this.host.selectedMesh;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    const normals = mesh.getVerticesData(VertexBuffer.NormalKind);
    if (!positions || !normals) return;

    const prevUVRaw = mesh.getVerticesData(VertexBuffer.UVKind);
    const beforeUVs = prevUVRaw ? Array.from(prevUVRaw) : null;

    const uScale = typeof scaleOrUScale === 'number' && !isNaN(scaleOrUScale) ? scaleOrUScale : 1.0;
    const vScale = typeof vScaleParam === 'number' && !isNaN(vScaleParam) ? vScaleParam : uScale;

    const uvs: number[] = [];
    const count = positions.length / 3;

    for (let i = 0; i < count; i++) {
      const x = positions[i * 3];
      const y = positions[i * 3 + 1];
      const z = positions[i * 3 + 2];

      const nx = Math.abs(normals[i * 3]);
      const ny = Math.abs(normals[i * 3 + 1]);
      const nz = Math.abs(normals[i * 3 + 2]);

      let u = 0;
      let v = 0;

      if (ny >= nx && ny >= nz) {
        // Top projection (XZ)
        u = x * uScale;
        v = z * vScale;
      } else if (nx >= ny && nx >= nz) {
        // Side projection (ZY)
        u = z * uScale;
        v = y * vScale;
      } else {
        // Front projection (XY)
        u = x * uScale;
        v = y * vScale;
      }

      uvs.push(u, v);
    }

    mesh.setVerticesData(VertexBuffer.UVKind, uvs);
    this.recordMeshUVEdit(mesh, `Triplanar UVs "${mesh.name}"`, beforeUVs, uvs);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Applied Triplanar UV mapping to mesh (uScale: ${uScale}, vScale: ${vScale})!`, 'success');
  }

  public applyPlanarUVs(
    direction: 'top' | 'front' | 'side' = 'top',
    scaleOrUScale: number = 1.0,
    vScaleParam?: number
  ): void {
    if (!this.host.selectedMesh) {
      this.host.events.onToast?.('Please select a mesh first.', 'warning');
      return;
    }
    const mesh = this.host.selectedMesh;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions) return;

    const prevUVRaw = mesh.getVerticesData(VertexBuffer.UVKind);
    const beforeUVs = prevUVRaw ? Array.from(prevUVRaw) : null;

    const uScale = typeof scaleOrUScale === 'number' && !isNaN(scaleOrUScale) ? scaleOrUScale : 1.0;
    const vScale = typeof vScaleParam === 'number' && !isNaN(vScaleParam) ? vScaleParam : uScale;

    const uvs: number[] = [];
    const count = positions.length / 3;

    for (let i = 0; i < count; i++) {
      const x = positions[i * 3];
      const y = positions[i * 3 + 1];
      const z = positions[i * 3 + 2];

      let u = 0;
      let v = 0;

      if (direction === 'top') {
        u = x * uScale;
        v = z * vScale;
      } else if (direction === 'side') {
        u = z * uScale;
        v = y * vScale;
      } else {
        u = x * uScale;
        v = y * vScale;
      }
      uvs.push(u, v);
    }

    mesh.setVerticesData(VertexBuffer.UVKind, uvs);
    this.recordMeshUVEdit(mesh, `Planar (${direction}) UVs "${mesh.name}"`, beforeUVs, uvs);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Applied Planar (${direction}) UVs (uScale: ${uScale}, vScale: ${vScale})!`, 'success');
  }

  public applyCylindricalUVs(scaleOrUScale: number = 1.0, vScaleParam?: number): void {
    if (!this.host.selectedMesh) {
      this.host.events.onToast?.('Please select a mesh first.', 'warning');
      return;
    }
    const mesh = this.host.selectedMesh;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions) return;

    const prevUVRaw = mesh.getVerticesData(VertexBuffer.UVKind);
    const beforeUVs = prevUVRaw ? Array.from(prevUVRaw) : null;

    const uScale = typeof scaleOrUScale === 'number' && !isNaN(scaleOrUScale) ? scaleOrUScale : 1.0;
    const vScale = typeof vScaleParam === 'number' && !isNaN(vScaleParam) ? vScaleParam : uScale;

    const uvs: number[] = [];
    const count = positions.length / 3;

    for (let i = 0; i < count; i++) {
      const x = positions[i * 3];
      const y = positions[i * 3 + 1];
      const z = positions[i * 3 + 2];

      const theta = Math.atan2(z, x); // [-PI, PI]
      const u = ((theta + Math.PI) / (2 * Math.PI)) * uScale;
      const v = y * vScale;
      uvs.push(u, v);
    }

    mesh.setVerticesData(VertexBuffer.UVKind, uvs);
    this.recordMeshUVEdit(mesh, `Cylindrical UVs "${mesh.name}"`, beforeUVs, uvs);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Applied Cylindrical UVs to mesh (uScale: ${uScale}, vScale: ${vScale})!`, 'success');
  }

  public scaleMeshUVs(
    scaleOrUScale: number = 1.0,
    vScaleParam?: number,
    uOffset: number = 0,
    vOffset: number = 0
  ): void {
    if (!this.host.selectedMesh) {
      this.host.events.onToast?.('Please select a mesh first.', 'warning');
      return;
    }
    const mesh = this.host.selectedMesh;
    const uvs = mesh.getVerticesData(VertexBuffer.UVKind);
    if (!uvs || uvs.length === 0) {
      this.host.events.onToast?.('Selected mesh has no UV coordinates to transform.', 'warning');
      return;
    }

    const beforeUVs = Array.from(uvs);

    const uScale = typeof scaleOrUScale === 'number' && !isNaN(scaleOrUScale) ? scaleOrUScale : 1.0;
    const vScale = typeof vScaleParam === 'number' && !isNaN(vScaleParam) ? vScaleParam : uScale;
    const safeUOffset = typeof uOffset === 'number' && !isNaN(uOffset) ? uOffset : 0;
    const safeVOffset = typeof vOffset === 'number' && !isNaN(vOffset) ? vOffset : 0;

    const newUVs = new Float32Array(uvs.length);
    for (let i = 0; i < uvs.length; i += 2) {
      newUVs[i] = uvs[i] * uScale + safeUOffset;
      newUVs[i + 1] = uvs[i + 1] * vScale + safeVOffset;
    }

    mesh.setVerticesData(VertexBuffer.UVKind, newUVs);
    this.recordMeshUVEdit(mesh, `Scale UVs "${mesh.name}"`, beforeUVs, Array.from(newUVs));
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Baked UV transform to mesh (uScale: ${uScale}, vScale: ${vScale})!`, 'success');
  }

  public async replaceSelectedTexture(file: File): Promise<void> {
    await this.applyDroppedTextures([file]);
  }

  public async applyDroppedTextures(files: File[]): Promise<void> {
    const imageExtensions = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.dds', '.ktx2'];
    const imageFiles = files.filter((f) => {
      const ext = '.' + (f.name.split('.').pop() || '').toLowerCase();
      return imageExtensions.includes(ext);
    });

    if (imageFiles.length === 0) return;

    this.host.registerDroppedFiles(imageFiles);

    // Snapshot existing material texture assignments for Undo/Redo
    type MatSlotSnap = {
      mat: PBRMaterial | StandardMaterial;
      albedoOrDiffuse: any;
      bump: any;
      useAlpha: boolean;
      transparencyMode: any;
    };
    const captureMatSlots = (): Map<PBRMaterial | StandardMaterial, MatSlotSnap> => {
      const map = new Map<PBRMaterial | StandardMaterial, MatSlotSnap>();
      for (const m of this.host.scene.materials) {
        if (m instanceof PBRMaterial) {
          map.set(m, {
            mat: m,
            albedoOrDiffuse: m.albedoTexture,
            bump: m.bumpTexture,
            useAlpha: m.useAlphaFromAlbedoTexture,
            transparencyMode: m.transparencyMode,
          });
        } else if (m instanceof StandardMaterial) {
          map.set(m, {
            mat: m,
            albedoOrDiffuse: m.diffuseTexture,
            bump: m.bumpTexture,
            useAlpha: m.useAlphaFromDiffuseTexture,
            transparencyMode: (m as any).transparencyMode,
          });
        }
      }
      return map;
    };
    const beforeMatSlots = captureMatSlots();

    let totalApplied = 0;

    for (const file of imageFiles) {
      const blobUrl = URL.createObjectURL(file);
      this.host.objectUrls.add(blobUrl);

      // invertY = false is critical for glTF; NEAREST preserves crisp color-palette swatches
      const tex = new Texture(blobUrl, this.host.scene, false, false, Texture.NEAREST_SAMPLINGMODE);
      tex.name = file.name;

      const lowerFileName = file.name.toLowerCase();
      const baseNameWithoutExt = lowerFileName.substring(0, lowerFileName.lastIndexOf('.')) || lowerFileName;

      const isBumpMap =
        lowerFileName.includes('normal') ||
        lowerFileName.includes('bump') ||
        lowerFileName.includes('_norm') ||
        lowerFileName.includes('_nrm') ||
        baseNameWithoutExt.endsWith('_n') ||
        baseNameWithoutExt.endsWith('-n');

      const cleanBumpBase = isBumpMap
        ? baseNameWithoutExt
            .replace(/[_\-.](normal|bump|norm|nrm|n)$/i, '')
            .replace(/^(normal|bump)[_\-.]/i, '')
        : baseNameWithoutExt;

      // Default texture alpha to false - the user decides whether to enable transparency
      tex.hasAlpha = false;

      let fileAppliedCount = 0;

      // 1. Match scene materials by material name or current texture name
      for (const mesh of this.host.importedMeshes) {
        const mat = mesh.material;
        if (!mat || mat.name === 'gridMat' || mat.name.startsWith('editor_')) continue;

        const matNameLower = mat.name.toLowerCase();
        let matches = false;

        if (
          matNameLower === baseNameWithoutExt ||
          matNameLower === lowerFileName ||
          (isBumpMap && cleanBumpBase && matNameLower === cleanBumpBase)
        ) {
          matches = true;
        }

        if (!matches) {
          if (mat instanceof PBRMaterial && mat.albedoTexture) {
            const curTexName = (mat.albedoTexture.name || '').toLowerCase();
            if (
              curTexName.includes(lowerFileName) ||
              curTexName.includes(baseNameWithoutExt) ||
              (isBumpMap && cleanBumpBase && curTexName.includes(cleanBumpBase))
            ) {
              matches = true;
            }
          } else if (mat instanceof StandardMaterial && mat.diffuseTexture) {
            const curTexName = (mat.diffuseTexture.name || '').toLowerCase();
            if (
              curTexName.includes(lowerFileName) ||
              curTexName.includes(baseNameWithoutExt) ||
              (isBumpMap && cleanBumpBase && curTexName.includes(cleanBumpBase))
            ) {
              matches = true;
            }
          }
        }

        if (matches) {
          if (isBumpMap) {
            if (mat instanceof PBRMaterial || mat instanceof StandardMaterial) {
              mat.bumpTexture = tex;
              tex.level = 1.0;
              const baseTex = mat instanceof PBRMaterial ? mat.albedoTexture : mat.diffuseTexture;
              if (baseTex instanceof Texture) {
                tex.uOffset = baseTex.uOffset;
                tex.vOffset = baseTex.vOffset;
                tex.uScale = baseTex.uScale;
                tex.vScale = baseTex.vScale;
                tex.wAng = baseTex.wAng;
                tex.wrapU = baseTex.wrapU;
                tex.wrapV = baseTex.wrapV;
              }
              fileAppliedCount++;
            }
          } else if (mat instanceof PBRMaterial) {
            mat.albedoTexture = tex;
            mat.useAlphaFromAlbedoTexture = false;
            mat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
            if (mat.bumpTexture instanceof Texture) {
              mat.bumpTexture.uOffset = tex.uOffset;
              mat.bumpTexture.vOffset = tex.vOffset;
              mat.bumpTexture.uScale = tex.uScale;
              mat.bumpTexture.vScale = tex.vScale;
              mat.bumpTexture.wAng = tex.wAng;
              mat.bumpTexture.wrapU = tex.wrapU;
              mat.bumpTexture.wrapV = tex.wrapV;
            }
            fileAppliedCount++;
          } else if (mat instanceof StandardMaterial) {
            mat.diffuseTexture = tex;
            mat.useAlphaFromDiffuseTexture = false;
            if (mat.bumpTexture instanceof Texture) {
              mat.bumpTexture.uOffset = tex.uOffset;
              mat.bumpTexture.vOffset = tex.vOffset;
              mat.bumpTexture.uScale = tex.uScale;
              mat.bumpTexture.vScale = tex.vScale;
              mat.bumpTexture.wAng = tex.wAng;
              mat.bumpTexture.wrapU = tex.wrapU;
              mat.bumpTexture.wrapV = tex.wrapV;
            }
            fileAppliedCount++;
          }
        }
      }

      // 2. If no name match was found and a mesh is selected, apply to selected mesh
      if (fileAppliedCount === 0 && this.getSelectedMaterial()) {
        const selMat = this.getSelectedMaterial();
        if (isBumpMap) {
          if (selMat instanceof PBRMaterial || selMat instanceof StandardMaterial) {
            selMat.bumpTexture = tex;
            tex.level = 1.0;
            const baseTex = selMat instanceof PBRMaterial ? selMat.albedoTexture : selMat.diffuseTexture;
            if (baseTex instanceof Texture) {
              tex.uOffset = baseTex.uOffset;
              tex.vOffset = baseTex.vOffset;
              tex.uScale = baseTex.uScale;
              tex.vScale = baseTex.vScale;
              tex.wAng = baseTex.wAng;
              tex.wrapU = baseTex.wrapU;
              tex.wrapV = baseTex.wrapV;
            }
            fileAppliedCount++;
          }
        } else if (selMat instanceof PBRMaterial) {
          selMat.albedoTexture = tex;
          selMat.useAlphaFromAlbedoTexture = false;
          selMat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
          if (selMat.bumpTexture instanceof Texture) {
            selMat.bumpTexture.uOffset = tex.uOffset;
            selMat.bumpTexture.vOffset = tex.vOffset;
            selMat.bumpTexture.uScale = tex.uScale;
            selMat.bumpTexture.vScale = tex.vScale;
            selMat.bumpTexture.wAng = tex.wAng;
            selMat.bumpTexture.wrapU = tex.wrapU;
            selMat.bumpTexture.wrapV = tex.wrapV;
          }
          fileAppliedCount++;
        } else if (selMat instanceof StandardMaterial) {
          selMat.diffuseTexture = tex;
          selMat.useAlphaFromDiffuseTexture = false;
          if (selMat.bumpTexture instanceof Texture) {
            selMat.bumpTexture.uOffset = tex.uOffset;
            selMat.bumpTexture.vOffset = tex.vOffset;
            selMat.bumpTexture.uScale = tex.uScale;
            selMat.bumpTexture.vScale = tex.vScale;
            selMat.bumpTexture.wAng = tex.wAng;
            selMat.bumpTexture.wrapU = tex.wrapU;
            selMat.bumpTexture.wrapV = tex.wrapV;
          }
          fileAppliedCount++;
        }
      }

      // 3. If still not applied and only 1 image was dropped, apply to all imported meshes
      if (fileAppliedCount === 0 && imageFiles.length === 1) {
        for (const mesh of this.host.importedMeshes) {
          const mat = mesh.material;
          if (!mat || mat.name === 'gridMat' || mat.name.startsWith('editor_')) continue;
          if (isBumpMap) {
            if (mat instanceof PBRMaterial || mat instanceof StandardMaterial) {
              mat.bumpTexture = tex;
              tex.level = 1.0;
              fileAppliedCount++;
            }
          } else if (mat instanceof PBRMaterial) {
            mat.albedoTexture = tex;
            mat.useAlphaFromAlbedoTexture = false;
            mat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
            fileAppliedCount++;
          } else if (mat instanceof StandardMaterial) {
            mat.diffuseTexture = tex;
            mat.useAlphaFromDiffuseTexture = false;
            fileAppliedCount++;
          }
        }
      }

      totalApplied += fileAppliedCount;
    }

    if (totalApplied > 0) {
      const afterMatSlots = captureMatSlots();
      const changed: Array<{ before: MatSlotSnap; after: MatSlotSnap }> = [];
      for (const [mat, after] of afterMatSlots.entries()) {
        const before = beforeMatSlots.get(mat);
        if (
          before &&
          (before.albedoOrDiffuse !== after.albedoOrDiffuse ||
            before.bump !== after.bump ||
            before.useAlpha !== after.useAlpha ||
            before.transparencyMode !== after.transparencyMode)
        ) {
          changed.push({ before, after });
        }
      }
      if (changed.length > 0) {
        const applySlotSnap = (snap: MatSlotSnap) => {
          if (snap.mat instanceof PBRMaterial) {
            snap.mat.albedoTexture = snap.albedoOrDiffuse;
            snap.mat.bumpTexture = snap.bump;
            snap.mat.useAlphaFromAlbedoTexture = snap.useAlpha;
            snap.mat.transparencyMode = snap.transparencyMode;
          } else {
            snap.mat.diffuseTexture = snap.albedoOrDiffuse;
            snap.mat.bumpTexture = snap.bump;
            snap.mat.useAlphaFromDiffuseTexture = snap.useAlpha;
            (snap.mat as any).transparencyMode = snap.transparencyMode;
          }
        };
        this.host.recordAction({
          name: `Apply Dropped Texture (${imageFiles.length} file${imageFiles.length === 1 ? '' : 's'})`,
          undo: () => {
            for (const c of changed) applySlotSnap(c.before);
            this.host.events.onTexturesChanged?.();
          },
          redo: () => {
            for (const c of changed) applySlotSnap(c.after);
            this.host.events.onTexturesChanged?.();
          },
        });
      }
    }

    this.host.events.onTexturesChanged?.();

    if (totalApplied > 0) {
      this.host.events.onSceneModified?.();
      this.host.events.onToast?.(`Texture applied to ${totalApplied} material(s)!`, 'success');
    } else {
      this.host.events.onToast?.(`Texture cached in memory (${imageFiles.length} file(s)).`, 'info');
    }
  }

  /* =========================================================================
     12. TEXTURE OPTIMIZATION (WEBP)
     ========================================================================= */
  private isSupportedImageUrl(url: string): boolean {
    const lowerUrl = url.toLowerCase();
    return (
      lowerUrl.startsWith('data:image/') ||
      lowerUrl.startsWith('blob:') ||
      lowerUrl.startsWith('http://') ||
      lowerUrl.startsWith('https://') ||
      lowerUrl.startsWith('./') ||
      lowerUrl.startsWith('/')
    );
  }

  /**
   * Resolves any scene Texture (including GLB/glTF binary buffer textures whose URL is "data:file:...#imageN",
   * RawTexture/DynamicTexture canvases, or standard image URLs) into a directly displayable image URL.
   */
  public resolveTextureImageUrl(tex: Texture): string {
    const rawUrl = tex.url || '';
    if (rawUrl && this.isSupportedImageUrl(rawUrl)) {
      return rawUrl;
    }

    const cached = (tex as any).__resolvedDataUrl;
    if (typeof cached === 'string' && this.isSupportedImageUrl(cached)) {
      return cached;
    }

    const internal = tex.getInternalTexture?.();
    const candidateBuffer = (tex as any)._buffer ?? (internal as any)?._buffer;

    if (typeof candidateBuffer === 'string' && this.isSupportedImageUrl(candidateBuffer)) {
      (tex as any).__resolvedDataUrl = candidateBuffer;
      return candidateBuffer;
    }

    if (candidateBuffer && (candidateBuffer instanceof ArrayBuffer || ArrayBuffer.isView(candidateBuffer))) {
      try {
        const bytes =
          candidateBuffer instanceof ArrayBuffer
            ? new Uint8Array(candidateBuffer)
            : new Uint8Array(candidateBuffer.buffer, candidateBuffer.byteOffset, candidateBuffer.byteLength);
        if (bytes.length > 0) {
          let mimeType = (tex as any).mimeType || '';
          if (!mimeType || !mimeType.startsWith('image/')) {
            if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
              mimeType = 'image/png';
            } else if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
              mimeType = 'image/jpeg';
            } else if (bytes.length >= 4 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
              mimeType = 'image/webp';
            } else {
              mimeType = 'image/png';
            }
          }

          let binary = '';
          const chunkSize = 0x8000;
          for (let i = 0; i < bytes.length; i += chunkSize) {
            const sub = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
            binary += String.fromCharCode.apply(null, Array.from(sub));
          }
          const nodeBuffer = (
            globalThis as unknown as { Buffer?: { from(data: Uint8Array): { toString(enc: string): string } } }
          ).Buffer;
          const b64 =
            typeof btoa === 'function'
              ? btoa(binary)
              : nodeBuffer
                ? nodeBuffer.from(bytes).toString('base64')
                : '';
          if (b64) {
            const dataUrl = `data:${mimeType};base64,${b64}`;
            (tex as any).__resolvedDataUrl = dataUrl;
            return dataUrl;
          }
        }
      } catch {
        // Ignore binary encoding failures and fall through
      }
    }

    if (
      typeof HTMLImageElement !== 'undefined' &&
      candidateBuffer instanceof HTMLImageElement &&
      candidateBuffer.src &&
      this.isSupportedImageUrl(candidateBuffer.src)
    ) {
      (tex as any).__resolvedDataUrl = candidateBuffer.src;
      return candidateBuffer.src;
    }

    if (typeof (tex as any).getContext === 'function') {
      try {
        const ctx = (tex as any).getContext();
        const canvas = ctx?.canvas as HTMLCanvasElement | undefined;
        if (canvas && typeof canvas.toDataURL === 'function') {
          const dataUrl = canvas.toDataURL('image/png');
          if (this.isSupportedImageUrl(dataUrl)) {
            (tex as any).__resolvedDataUrl = dataUrl;
            return dataUrl;
          }
        }
      } catch {
        // Ignore
      }
    }

    return '';
  }

  public scanSceneTextures(): Texture[] {
    const texList: Texture[] = [];
    const internalKeywords = [
      'rtt',
      'effectlayer',
      'highlightlayer',
      'postprocess',
      'environment',
      'mirror',
      'shadowmap',
      'probe',
      'reflection',
      'pass',
      'depth',
      'normal',
      'editor_',
      'gridmat',
      'envbrdf',
    ];

    const surfaceAssignedTextures = new Set<Texture>();
    for (const mat of this.host.scene.materials) {
      const matName = (mat?.name || '').toLowerCase();
      if (!mat || matName === 'gridmat' || matName.startsWith('editor_')) continue;
      if (mat instanceof PBRMaterial) {
        if (mat.albedoTexture instanceof Texture) surfaceAssignedTextures.add(mat.albedoTexture);
        if (mat.emissiveTexture instanceof Texture) surfaceAssignedTextures.add(mat.emissiveTexture);
      } else if (mat instanceof StandardMaterial) {
        if (mat.diffuseTexture instanceof Texture) surfaceAssignedTextures.add(mat.diffuseTexture);
        if (mat.emissiveTexture instanceof Texture) surfaceAssignedTextures.add(mat.emissiveTexture);
      } else if (mat instanceof TerrainMaterial) {
        if (mat.diffuseTexture1 instanceof Texture) surfaceAssignedTextures.add(mat.diffuseTexture1);
        if (mat.diffuseTexture2 instanceof Texture) surfaceAssignedTextures.add(mat.diffuseTexture2);
        if (mat.diffuseTexture3 instanceof Texture) surfaceAssignedTextures.add(mat.diffuseTexture3);
      }
    }

    for (const t of this.host.scene.textures) {
      if (!(t instanceof Texture)) continue;

      const lowerName = (t.name || '').toLowerCase();
      const isSurfaceMaterialTex = surfaceAssignedTextures.has(t);

      // Filter out internal RenderTargetTextures, cubes, post-processes and Babylon system layers
      if ((t as any).isRenderTarget || (t as any)._isRenderTarget || (t as any).isCube) continue;
      if (lowerName === 'gridmat' || lowerName.startsWith('editor_')) continue;
      if (!isSurfaceMaterialTex && internalKeywords.some((kw) => lowerName.includes(kw))) continue;

      // Real user / material textures must have a valid URL, buffer, or internal GPU buffer
      const hasBuffer = Boolean((t as any)._buffer || t.getInternalTexture?.()?._buffer);
      if (!t.url && !hasBuffer) continue;

      // Filter out non-image data URLs like data:application/ or data:Environment or raw .env/.dds
      if (t.url) {
        const lowerUrl = t.url.toLowerCase();
        if (
          lowerUrl.startsWith('data:application/') ||
          lowerUrl.startsWith('data:text/') ||
          lowerUrl.startsWith('data:environment') ||
          lowerUrl.includes('environment') ||
          lowerUrl.endsWith('.env') ||
          lowerUrl.endsWith('.dds')
        ) {
          continue;
        }
      }

      // Filter out 1x1 dummy colormaps without materials
      const size = t.getSize();
      if (!isSurfaceMaterialTex && size.width <= 1 && size.height <= 1 && lowerName.includes('color')) {
        continue;
      }

      texList.push(t);
    }
    return texList;
  }

  /**
   * Scans and returns detailed metadata for all distinct textures currently embedded in the scene/materials.
   * Duplicate texture instances with identical URLs or matching names/dimensions are automatically consolidated.
   */
  public getEmbeddedTexturesInfo(): EmbeddedTextureInfo[] {
    const textures = this.scanSceneTextures();
    const atlases = this.host.textureAtlasManager.getAtlases();
    const result: EmbeddedTextureInfo[] = [];

    // Always include registered atlases
    for (const atlas of atlases) {
      if (!atlas.dataUrl) continue;
      result.push({
        id: atlas.id,
        name: atlas.name,
        width: atlas.width,
        height: atlas.height,
        url: atlas.dataUrl,
        isAtlas: true,
        atlasId: atlas.id,
        columns: atlas.columns,
        rows: atlas.rows,
        framesCount: atlas.frames.length,
        materialsCount: 0,
        materialNames: [],
      });
    }

    for (const tex of textures) {
      // Don't re-add atlas textures already in result
      if (atlases.some((a) => a.texture === tex || a.id === tex.name || (a.dataUrl && a.dataUrl === tex.url))) {
        continue;
      }

      const size = tex.getSize();
      const url = this.resolveTextureImageUrl(tex);
      if (!url) continue;

      const matNames: string[] = [];
      for (const m of this.host.scene.materials) {
        if (m instanceof PBRMaterial) {
          if (
            m.albedoTexture === tex ||
            m.bumpTexture === tex ||
            m.metallicTexture === tex ||
            m.emissiveTexture === tex
          ) {
            matNames.push(m.name);
          }
        } else if (m instanceof StandardMaterial) {
          if (
            m.diffuseTexture === tex ||
            m.bumpTexture === tex ||
            m.specularTexture === tex ||
            m.emissiveTexture === tex
          ) {
            matNames.push(m.name);
          }
        } else if (m instanceof TerrainMaterial) {
          if (
            m.diffuseTexture1 === tex ||
            m.diffuseTexture2 === tex ||
            m.diffuseTexture3 === tex ||
            m.mixTexture === tex
          ) {
            matNames.push(m.name);
          }
        }
      }

      // Check if this texture is already represented in result (deduplicate distinct textures)
      const existing = result.find((item) => {
        // Direct match on URL / image source (data URL, blob, path)
        if (item.url && item.url === url) {
          return true;
        }
        // Match on identical non-generic name with identical dimensions
        if (
          item.name &&
          tex.name &&
          item.name === tex.name &&
          item.name !== 'embedded_texture' &&
          !item.name.startsWith('data:') &&
          size.width > 0 &&
          item.width === size.width &&
          item.height === size.height
        ) {
          return true;
        }
        return false;
      });

      if (existing) {
        // Merge material associations without duplicates
        for (const mName of matNames) {
          if (!existing.materialNames.includes(mName)) {
            existing.materialNames.push(mName);
          }
        }
        existing.materialsCount = existing.materialNames.length;

        // Upgrade name if current is generic and this instance has a descriptive name
        if (
          (!existing.name || existing.name === 'embedded_texture' || existing.name.startsWith('data:')) &&
          tex.name &&
          tex.name !== 'embedded_texture' &&
          !tex.name.startsWith('data:')
        ) {
          existing.name = tex.name;
        }

        // Update dimensions if previously not loaded
        if ((!existing.width || existing.width <= 0) && size.width > 0) {
          existing.width = size.width;
          existing.height = size.height;
        }
        continue;
      }

      result.push({
        id: tex.uniqueId ? String(tex.uniqueId) : tex.name,
        name: tex.name || 'embedded_texture',
        width: size.width || 0,
        height: size.height || 0,
        url,
        isAtlas: false,
        materialsCount: matNames.length,
        materialNames: matNames,
      });
    }

    return result;
  }

  private detachTextureFromSceneMaterials(tex: Texture, atlasId?: string): number {
    let detachedCount = 0;
    const clearSlots = (mat: Material | null | undefined) => {
      if (!mat) return;
      if (mat instanceof PBRMaterial) {
        if (mat.albedoTexture === tex) {
          mat.albedoTexture = null;
          mat.useAlphaFromAlbedoTexture = false;
          mat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
          detachedCount++;
        }
        if (mat.bumpTexture === tex) {
          mat.bumpTexture = null;
          detachedCount++;
        }
        if (mat.metallicTexture === tex) {
          mat.metallicTexture = null;
          detachedCount++;
        }
        if (mat.emissiveTexture === tex) {
          mat.emissiveTexture = null;
          detachedCount++;
        }
        if (mat.ambientTexture === tex) {
          mat.ambientTexture = null;
          detachedCount++;
        }
        if (mat.opacityTexture === tex) {
          mat.opacityTexture = null;
          detachedCount++;
        }
        if (mat.reflectionTexture === tex) {
          mat.reflectionTexture = null;
          detachedCount++;
        }
      } else if (mat instanceof StandardMaterial) {
        if (mat.diffuseTexture === tex) {
          mat.diffuseTexture = null;
          mat.useAlphaFromDiffuseTexture = false;
          detachedCount++;
        }
        if (mat.bumpTexture === tex) {
          mat.bumpTexture = null;
          detachedCount++;
        }
        if (mat.specularTexture === tex) {
          mat.specularTexture = null;
          detachedCount++;
        }
        if (mat.emissiveTexture === tex) {
          mat.emissiveTexture = null;
          detachedCount++;
        }
        if (mat.ambientTexture === tex) {
          mat.ambientTexture = null;
          detachedCount++;
        }
        if (mat.opacityTexture === tex) {
          mat.opacityTexture = null;
          detachedCount++;
        }
        if (mat.reflectionTexture === tex) {
          mat.reflectionTexture = null;
          detachedCount++;
        }
      } else if (mat instanceof TerrainMaterial) {
        if (mat.diffuseTexture1 === tex) {
          mat.diffuseTexture1 = null;
          detachedCount++;
        }
        if (mat.diffuseTexture2 === tex) {
          mat.diffuseTexture2 = null;
          detachedCount++;
        }
        if (mat.diffuseTexture3 === tex) {
          mat.diffuseTexture3 = null;
          detachedCount++;
        }
        if (mat.mixTexture === tex) {
          mat.mixTexture = null;
          detachedCount++;
        }
      }
      if (atlasId && mat.metadata?.atlasId === atlasId) {
        delete mat.metadata.atlasId;
      }
    };

    for (const mat of this.host.scene.materials) {
      if (mat instanceof MultiMaterial) {
        for (const sub of mat.subMaterials || []) {
          clearSlots(sub);
        }
      } else {
        clearSlots(mat);
      }
    }
    return detachedCount;
  }

  private buildTextureDownloadFilename(rawName: string, url: string): string {
    const cleanBase = (rawName || 'texture').trim().replace(/[\\/:*?"<>|]+/g, '_') || 'texture';
    let mimeExt = '';
    const mimeMatch = url.match(/^data:image\/([a-zA-Z0-9+.-]+);/i);
    if (mimeMatch) {
      const subtype = mimeMatch[1].toLowerCase();
      if (subtype === 'jpeg') mimeExt = 'jpg';
      else if (subtype === 'svg+xml') mimeExt = 'svg';
      else mimeExt = subtype;
    }

    const extMatch = cleanBase.match(/\.([a-zA-Z0-9]+)$/);
    if (extMatch) {
      const existingExt = extMatch[1].toLowerCase();
      if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'].includes(existingExt)) {
        if (mimeExt && mimeExt !== existingExt && !(mimeExt === 'jpg' && existingExt === 'jpeg')) {
          return cleanBase.replace(/\.[^.]+$/, `.${mimeExt}`);
        }
        return cleanBase;
      }
    }
    return `${cleanBase}.${mimeExt || 'png'}`;
  }

  /**
   * Triggers a browser download of an embedded texture or texture atlas image.
   */
  public async downloadEmbeddedTexture(
    texOrIdentifier: Pick<EmbeddedTextureInfo, 'name' | 'url' | 'isAtlas' | 'atlasId'> | string
  ): Promise<boolean> {
    if (typeof document === 'undefined') return false;

    let name = 'texture';
    let url = '';

    if (typeof texOrIdentifier === 'string') {
      const match = this.getEmbeddedTexturesInfo().find(
        (t) => t.id === texOrIdentifier || t.url === texOrIdentifier || t.name === texOrIdentifier
      );
      if (match) {
        name = match.name;
        url = match.url;
      } else {
        url = texOrIdentifier;
      }
    } else {
      name = texOrIdentifier.name || 'texture';
      url = texOrIdentifier.url || '';
      if (!url && texOrIdentifier.isAtlas && texOrIdentifier.atlasId) {
        const atlas = this.host.textureAtlasManager.getAtlas(texOrIdentifier.atlasId);
        if (atlas) {
          url = atlas.dataUrl || this.resolveTextureImageUrl(atlas.texture);
          name = atlas.name || name;
        }
      }
    }

    if (!url) {
      this.host.events.onToast?.('Texture image data is unavailable for download.', 'warning');
      return false;
    }

    const filename = this.buildTextureDownloadFilename(name, url);
    let downloadHref = url;
    let tempObjectUrl: string | null = null;

    if (url.startsWith('http://') || url.startsWith('https://')) {
      try {
        const resp = await fetch(url);
        if (resp.ok) {
          const blob = await resp.blob();
          tempObjectUrl = URL.createObjectURL(blob);
          downloadHref = tempObjectUrl;
        }
      } catch {
        // Fall back to direct URL download if fetch is blocked by CORS
      }
    }

    const a = document.createElement('a');
    a.href = downloadHref;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    if (tempObjectUrl) {
      setTimeout(() => URL.revokeObjectURL(tempObjectUrl!), 1000);
    }

    this.host.events.onToast?.(`Downloaded texture "${filename}".`, 'success');
    return true;
  }

  /**
   * Deletes an embedded texture or texture atlas from the scene, detaching it from any materials that reference it.
   */
  public deleteEmbeddedTexture(
    identifier:
      | Pick<EmbeddedTextureInfo, 'id' | 'name' | 'url' | 'width' | 'height' | 'isAtlas' | 'atlasId'>
      | string
  ): boolean {
    const info =
      typeof identifier === 'string'
        ? this.getEmbeddedTexturesInfo().find(
            (t) => t.id === identifier || t.url === identifier || t.name === identifier || t.atlasId === identifier
          ) || { id: identifier, url: identifier, name: identifier, width: 0, height: 0, isAtlas: false }
        : identifier;

    // 1. Handle Texture Atlas deletion
    const atlasId = info.atlasId || (info.isAtlas ? info.id : undefined);
    if (atlasId) {
      const atlas = this.host.textureAtlasManager.getAtlas(atlasId);
      if (atlas) {
        this.detachTextureFromSceneMaterials(atlas.texture, atlas.id);
        this.host.textureAtlasManager.removeAtlas(atlas.id);

        if (this.host.voxelPainter.currentAtlasId === atlas.id) {
          const remaining = this.host.textureAtlasManager.getAtlases()[0];
          this.host.voxelPainter.useTextureAtlas(remaining ? remaining.id : null);
        }

        if (atlas.dataUrl && this.host.objectUrls.has(atlas.dataUrl)) {
          URL.revokeObjectURL(atlas.dataUrl);
          this.host.objectUrls.delete(atlas.dataUrl);
        }

        this.host.events.onTexturesChanged?.();
        this.host.events.onSceneModified?.();
        this.host.events.onToast?.(`Deleted texture atlas "${atlas.name}".`, 'info');
        return true;
      }
    }

    // 2. Handle standalone / material scene Texture deletion
    const matchedTextures = this.scanSceneTextures().filter((t) => {
      if (info.id && t.uniqueId && String(t.uniqueId) === info.id) return true;
      const resolvedUrl = this.resolveTextureImageUrl(t);
      if (info.url && (t.url === info.url || resolvedUrl === info.url)) return true;
      if (
        info.name &&
        t.name === info.name &&
        info.name !== 'embedded_texture' &&
        !info.name.startsWith('data:')
      ) {
        if (typeof info.width === 'number' && info.width > 0 && typeof info.height === 'number' && info.height > 0) {
          const s = t.getSize();
          return s.width === info.width && s.height === info.height;
        }
        return !info.id && !info.url;
      }
      return false;
    });

    if (matchedTextures.length === 0) {
      return false;
    }

    const displayName = info.name || matchedTextures[0].name || 'embedded_texture';

    for (const tex of matchedTextures) {
      this.detachTextureFromSceneMaterials(tex);
      tex.dispose();
    }

    // Clean up matching custom palette items in Voxel Painter
    const matchedSet = new Set<Texture>(matchedTextures);
    for (const [key, item] of Array.from(this.host.voxelPainter.palette.entries())) {
      if ((info.url && item.textureUrl === info.url) || (item.texture && matchedSet.has(item.texture))) {
        this.host.voxelPainter.palette.delete(key);
        if (this.host.voxelPainter.currentPaletteId === key) {
          const firstKey = this.host.voxelPainter.palette.keys().next().value;
          if (firstKey) this.host.voxelPainter.currentPaletteId = firstKey;
        }
      }
    }

    if (info.url && this.host.objectUrls.has(info.url)) {
      URL.revokeObjectURL(info.url);
      this.host.objectUrls.delete(info.url);
    }

    this.host.events.onTexturesChanged?.();
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Deleted embedded texture "${displayName}".`, 'info');
    return true;
  }

  /**
   * Adds an embedded texture to the scene from a data URL string.
   */
  public addTextureFromDataUrl(name: string, dataUrl: string): Texture {
    let existing = this.host.scene.textures.find(
      (t): t is Texture => t instanceof Texture && !(t as any).isRenderTarget && t.url === dataUrl
    );
    if (existing) {
      if (name && (!existing.name || existing.name === 'embedded_texture')) {
        existing.name = name;
      }
      this.host.events.onTexturesChanged?.();
      return existing;
    }
    const tex = new Texture(dataUrl, this.host.scene, false, false);
    tex.name = name;
    tex.hasAlpha = false;
    this.host.events.onTexturesChanged?.();
    this.host.events.onToast?.(`Embedded texture "${name}" added to scene.`, 'success');
    return tex;
  }

  /**
   * Uploads an image file and embeds it into the active scene as a Texture.
   */
  public async addTextureFromFile(file: File): Promise<Texture> {
    if (/\.(json|tps|xml)$/i.test(file.name)) {
      throw new Error(`"${file.name}" is an atlas descriptor file. Please load it via the Atlas import button.`);
    }

    return new Promise<Texture>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          const tex = this.addTextureFromDataUrl(file.name, reader.result);
          resolve(tex);
        } else {
          reject(new Error('Failed to read texture file.'));
        }
      };
      reader.onerror = (e) => reject(e);
      reader.readAsDataURL(file);
    });
  }

  /**
   * Loads a TextureAtlas from an image file (and optional JSON descriptor) into the scene.
   */
  public async loadTextureAtlasFromFile(
    imageFile: File,
    columns: number = 4,
    rows: number = 4,
    jsonFile?: File
  ): Promise<TextureAtlasDefinition> {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(imageFile);
    });

    let atlas: TextureAtlasDefinition;
    if (jsonFile) {
      const jsonText = await jsonFile.text();
      atlas = await this.host.textureAtlasManager.createAtlasFromJson(imageFile.name, dataUrl, jsonText);
    } else {
      atlas = await this.host.textureAtlasManager.createGridAtlasFromImage(
        imageFile.name,
        dataUrl,
        columns,
        rows
      );
    }

    // Automatically connect with Voxel Painter
    this.host.voxelPainter.useTextureAtlas(atlas.id);
    this.host.events.onToast?.(`Texture Atlas "${atlas.name}" (${atlas.frames.length} tiles) loaded into scene.`, 'success');
    return atlas;
  }

  /**
   * Smart unified loader for Texture Atlases from multi-file selection (image + JSON/TPS/XML).
   */
  public async importAtlasFiles(files: FileList | File[]): Promise<TextureAtlasDefinition> {
    const fileList = Array.from(files);
    if (fileList.length === 0) {
      throw new Error('No files provided');
    }

    const imageFile = fileList.find((f) => /\.(png|jpe?g|webp|bmp|gif)$/i.test(f.name));
    const descFile = fileList.find((f) => /\.(json|tps|xml)$/i.test(f.name));

    if (imageFile && descFile) {
      return this.loadTextureAtlasFromFile(imageFile, 4, 4, descFile);
    } else if (imageFile) {
      return this.loadTextureAtlasFromFile(imageFile, 4, 4);
    } else if (descFile) {
      const descText = await descFile.text();
      const parsed = this.host.textureAtlasManager.parseAtlasDescriptor(descText);
      const expectedImgName = parsed.imagePath?.replace(/^.*[\\/]/, '');

      // Check if image is already in scene
      const existingTextures = this.scanSceneTextures();
      const matchedTex = existingTextures.find((t) => {
        const lower = (t.name || '').toLowerCase();
        return expectedImgName && lower.includes(expectedImgName.toLowerCase());
      });

      if (matchedTex && matchedTex.url) {
        const atlas = await this.host.textureAtlasManager.createAtlasFromJson(
          descFile.name.replace(/\.[^/.]+$/, ''),
          matchedTex.url,
          descText
        );
        this.host.voxelPainter.useTextureAtlas(atlas.id);
        this.host.events.onToast?.(
          `Texture Atlas "${atlas.name}" (${atlas.frames.length} tiles) paired with scene texture!`,
          'success'
        );
        return atlas;
      }

      throw new Error(
        `Descriptor "${descFile.name}" requires an atlas image file${expectedImgName ? ` ("${expectedImgName}")` : ''}. Please select both the image and descriptor files together.`
      );
    }

    throw new Error('No supported image or atlas descriptor file found.');
  }

  /**
   * Applies an individual frame/tile from a texture atlas to the selected mesh material.
   * Extracts the tile at native pixel resolution as a crisp standalone texture.
   */
  public applyAtlasFrameToSelectedMaterial(atlasId: string, frameId: string): boolean {
    const atlas = this.host.textureAtlasManager.getAtlas(atlasId);
    if (!atlas) {
      this.host.events.onToast?.('Atlas not found', 'error');
      return false;
    }
    const frame = atlas.frames.find((f) => f.id === frameId || f.name === frameId);
    if (!frame) {
      this.host.events.onToast?.('Tile not found in atlas', 'error');
      return false;
    }

    const tileDataUrl = this.host.textureAtlasManager.extractFrameDataUrl(atlasId, frame.id);
    if (!tileDataUrl) {
      this.host.events.onToast?.('Failed to extract tile image', 'error');
      return false;
    }

    const tileName = `${atlas.name}_${frame.name}`;
    const success = this.applyTextureToSelectedMaterial(tileDataUrl, tileName);
    if (success) {
      this.host.events.onToast?.(`Applied tile "${frame.name}" from atlas "${atlas.name}" to material!`, 'success');
    }
    return success;
  }

  /**
   * Sets an atlas frame as the active paint tile in Voxel Painter.
   */
  public useAtlasFrameInVoxelPainter(atlasId: string, frameId: string): void {
    this.host.voxelPainter.useTextureAtlas(atlasId);
    const palId = `atlas_${atlasId}_${frameId}`;
    if (this.host.voxelPainter.palette.has(palId)) {
      this.host.voxelPainter.currentPaletteId = palId;
    }
    this.host.events.onToast?.(`Selected tile for Voxel Painter`, 'info');
  }

  /**
   * Returns true if the texture is bound to a non-color PBR/material data slot
   * (normal/bump, metallic/roughness/ORM, AO, specular, clearcoat, anisotropy, etc.)
   * where lossy YUV 4:2:0 WebP compression would distort gloss, roughness, or normals.
   */
  public isPBRDataTexture(texture: Texture): boolean {
    for (const mat of this.host.scene.materials) {
      if (mat instanceof PBRMaterial) {
        if (
          mat.bumpTexture === texture ||
          mat.metallicTexture === texture ||
          mat.microSurfaceTexture === texture ||
          mat.reflectivityTexture === texture ||
          mat.ambientTexture === texture ||
          mat.metallicReflectanceTexture === texture ||
          mat.reflectanceTexture === texture ||
          mat.clearCoat?.bumpTexture === texture ||
          mat.clearCoat?.texture === texture ||
          mat.clearCoat?.textureRoughness === texture ||
          mat.sheen?.textureRoughness === texture ||
          mat.subSurface?.thicknessTexture === texture ||
          mat.anisotropy?.texture === texture ||
          mat.iridescence?.thicknessTexture === texture
        ) {
          return true;
        }
      } else if (mat instanceof StandardMaterial) {
        if (
          mat.bumpTexture === texture ||
          mat.specularTexture === texture ||
          mat.ambientTexture === texture
        ) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Copies sampler, UV transform, color-space, and metadata properties from one Texture to another.
   */
  private copyTextureProperties(source: Texture, target: Texture): void {
    target.name = source.name;
    target.hasAlpha = !!source.hasAlpha;
    target.getAlphaFromRGB = !!source.getAlphaFromRGB;
    target.gammaSpace = Boolean(source.gammaSpace);
    target.level = source.level;
    target.uScale = source.uScale;
    target.vScale = source.vScale;
    target.uOffset = source.uOffset;
    target.vOffset = source.vOffset;
    target.uAng = source.uAng;
    target.vAng = source.vAng;
    target.wAng = source.wAng;
    target.uRotationCenter = source.uRotationCenter;
    target.vRotationCenter = source.vRotationCenter;
    target.wRotationCenter = source.wRotationCenter;
    target.wrapU = source.wrapU;
    target.wrapV = source.wrapV;
    target.wrapR = source.wrapR;
    target.coordinatesIndex = source.coordinatesIndex;
    target.coordinatesMode = source.coordinatesMode;
    target.anisotropicFilteringLevel = source.anisotropicFilteringLevel;
  }

  public async optimizeAllTexturesToWebP(quality: number = 0.85, maxResolution: number = 1024): Promise<number> {
    const textures = this.scanSceneTextures();
    if (textures.length === 0) {
      this.host.events.onToast?.('No textures to optimize in model.', 'info');
      return 0;
    }

    this.host.events.onStatusChanged?.('Optimizing textures to WebP...', true);
    let optimizedCount = 0;
    const replacements: Array<{ oldTex: Texture; newTex: Texture }> = [];

    for (const tex of textures) {
      try {
        const optimizedTexture = await this.convertTextureToWebP(tex, quality, maxResolution, {
          preserveDataPrecision: true,
        });
        if (optimizedTexture) {
          this.replaceTextureInAllMaterials(tex, optimizedTexture);
          replacements.push({ oldTex: tex, newTex: optimizedTexture });
          optimizedCount++;
        }
      } catch (e) {
        console.warn('Failed to optimize texture:', tex.name, e);
      }
    }

    if (optimizedCount > 0) {
      this.host.recordAction({
        name: `Optimize ${optimizedCount} Texture(s) to WebP`,
        undo: () => {
          for (let i = replacements.length - 1; i >= 0; i--) {
            this.replaceTextureInAllMaterials(replacements[i].newTex, replacements[i].oldTex);
          }
          this.host.events.onTexturesChanged?.();
        },
        redo: () => {
          for (const r of replacements) {
            this.replaceTextureInAllMaterials(r.oldTex, r.newTex);
          }
          this.host.events.onTexturesChanged?.();
        },
      });
      this.host.events.onTexturesChanged?.();
      this.host.events.onStatusChanged?.('Ready');
      this.host.events.onToast?.(`${optimizedCount} textures successfully optimized to WebP!`, 'success');
    } else {
      this.host.events.onStatusChanged?.('Ready');
      this.host.events.onToast?.('Textures are already optimal (PBR data maps preserved losslessly).', 'info');
    }
    return optimizedCount;
  }

  public async convertTextureToWebP(
    texture: Texture,
    quality: number,
    maxResolution: number,
    options?: { preserveDataPrecision?: boolean }
  ): Promise<Texture | null> {
    const size = texture.getSize();
    let width = size.width;
    let height = size.height;
    if (width === 0 || height === 0) return null;

    const needsResize = maxResolution > 0 && (width > maxResolution || height > maxResolution);
    const isDataMap = !!options?.preserveDataPrecision && this.isPBRDataTexture(texture);

    // Avoid lossy YUV WebP re-encoding on linear PBR data maps (roughness/metallic/normal)
    // unless downscaling is needed, in which case re-encode losslessly as PNG.
    if (isDataMap && !needsResize) {
      return null;
    }

    if (needsResize) {
      const ratio = Math.min(maxResolution / width, maxResolution / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const invertY = !!texture.invertY;
    const noMipmap = texture.getInternalTexture()?.generateMipMaps === false;

    const source = (texture as any)._texture?._source;
    const isDrawableSource =
      source &&
      ((typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) ||
        (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) ||
        (typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement));
    if (isDrawableSource) {
      ctx.drawImage(source, 0, 0, width, height);
    } else {
      const pixels = await texture.readPixels();
      if (!pixels) return null;
      const imgData = ctx.createImageData(size.width, size.height);
      imgData.data.set(pixels as any);

      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = size.width;
      tempCanvas.height = size.height;
      tempCanvas.getContext('2d')!.putImageData(imgData, 0, 0);

      // readPixels() yields WebGL GPU rows bottom-to-top (row 0 = v=0).
      // When invertY is true, flip vertically so WebGL upload with UNPACK_FLIP_Y restores exact orientation.
      if (invertY) {
        ctx.save();
        ctx.translate(0, height);
        ctx.scale(1, -1);
        ctx.drawImage(tempCanvas, 0, 0, width, height);
        ctx.restore();
      } else {
        ctx.drawImage(tempCanvas, 0, 0, width, height);
      }
    }

    const mimeType = isDataMap ? 'image/png' : 'image/webp';
    const dataUrl = isDataMap ? canvas.toDataURL(mimeType) : canvas.toDataURL(mimeType, quality);
    const newTex = new Texture(dataUrl, this.host.scene, noMipmap, invertY, texture.samplingMode);
    this.copyTextureProperties(texture, newTex);
    return newTex;
  }

  public replaceTextureInAllMaterials(oldTex: Texture, newTex: Texture): void {
    for (const mat of this.host.scene.materials) {
      if (mat instanceof PBRMaterial) {
        if (mat.albedoTexture === oldTex) mat.albedoTexture = newTex;
        if (mat.bumpTexture === oldTex) mat.bumpTexture = newTex;
        if (mat.metallicTexture === oldTex) mat.metallicTexture = newTex;
        if (mat.microSurfaceTexture === oldTex) mat.microSurfaceTexture = newTex;
        if (mat.reflectivityTexture === oldTex) mat.reflectivityTexture = newTex;
        if (mat.ambientTexture === oldTex) mat.ambientTexture = newTex;
        if (mat.opacityTexture === oldTex) mat.opacityTexture = newTex;
        if (mat.emissiveTexture === oldTex) mat.emissiveTexture = newTex;
        if (mat.lightmapTexture === oldTex) mat.lightmapTexture = newTex;
        if (mat.metallicReflectanceTexture === oldTex) mat.metallicReflectanceTexture = newTex;
        if (mat.reflectanceTexture === oldTex) mat.reflectanceTexture = newTex;
        if (mat.clearCoat?.texture === oldTex) mat.clearCoat.texture = newTex;
        if (mat.clearCoat?.bumpTexture === oldTex) mat.clearCoat.bumpTexture = newTex;
        if (mat.clearCoat?.textureRoughness === oldTex) mat.clearCoat.textureRoughness = newTex;
        if (mat.sheen?.texture === oldTex) mat.sheen.texture = newTex;
        if (mat.sheen?.textureRoughness === oldTex) mat.sheen.textureRoughness = newTex;
        if (mat.subSurface?.thicknessTexture === oldTex) mat.subSurface.thicknessTexture = newTex;
        if (mat.anisotropy?.texture === oldTex) mat.anisotropy.texture = newTex;
        if (mat.iridescence?.texture === oldTex) mat.iridescence.texture = newTex;
        if (mat.iridescence?.thicknessTexture === oldTex) mat.iridescence.thicknessTexture = newTex;
      } else if (mat instanceof StandardMaterial) {
        if (mat.diffuseTexture === oldTex) mat.diffuseTexture = newTex;
        if (mat.bumpTexture === oldTex) mat.bumpTexture = newTex;
        if (mat.specularTexture === oldTex) mat.specularTexture = newTex;
        if (mat.ambientTexture === oldTex) mat.ambientTexture = newTex;
        if (mat.opacityTexture === oldTex) mat.opacityTexture = newTex;
        if (mat.emissiveTexture === oldTex) mat.emissiveTexture = newTex;
        if (mat.lightmapTexture === oldTex) mat.lightmapTexture = newTex;
      } else if (mat instanceof TerrainMaterial) {
        if (mat.diffuseTexture1 === oldTex) mat.diffuseTexture1 = newTex;
        if (mat.diffuseTexture2 === oldTex) mat.diffuseTexture2 = newTex;
        if (mat.diffuseTexture3 === oldTex) mat.diffuseTexture3 = newTex;
        if (mat.bumpTexture1 === oldTex) mat.bumpTexture1 = newTex;
        if (mat.bumpTexture2 === oldTex) mat.bumpTexture2 = newTex;
        if (mat.bumpTexture3 === oldTex) mat.bumpTexture3 = newTex;
      }
    }
  }}
