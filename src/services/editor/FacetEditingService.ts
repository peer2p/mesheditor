import {
  Color3,
  LinesMesh,
  Material,
  Mesh,
  MeshBuilder,
  MultiMaterial,
  PointerInfo,
  StandardMaterial,
  SubMesh,
  TransformNode,
  Vector2,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import {
  captureMeshSurfaceSnapshot,
  getFaceTriangleMaterialIndices,
  getFacetMaterialInfo,
  getMeshSlotMaterials,
  MeshSurfaceSnapshot,
  rebuildMeshSubMeshes,
  restoreMeshSurfaceSnapshot,
} from '../../geometry/facetSurfaceUtils';
import { subdivideCatmullClarkMesh } from '../../geometry/organicGeometry';
import { ensureVertexAttributesMatchPositions } from '../../geometry/vertexAttributeUtils';
import {
  createMeshSkinningContext,
  getSkinnedVertexWorldPosition,
  worldToUnskinnedLocalPosition,
} from '../../geometry/vertexSkinningUtils';
import type { MeshEditorServiceHost } from './MeshEditorServiceHost';

function setExtendedVertexBuffer(
  mesh: Mesh,
  kind: string,
  source: VertexBuffer,
  values: number[],
  stride: number
): void {
  let type = source.type;
  let normalized = source.normalized;
  let data: Float32Array | Uint8Array | Int8Array | Uint16Array | Int16Array | Uint32Array | Int32Array;

  switch (type) {
    case VertexBuffer.BYTE:
      data = Int8Array.from(values, (value) =>
        normalized ? Math.round(Math.max(-1, Math.min(1, value)) * 127) : Math.round(value)
      );
      break;
    case VertexBuffer.UNSIGNED_BYTE:
      data = Uint8Array.from(values, (value) =>
        normalized ? Math.round(Math.max(0, Math.min(1, value)) * 255) : Math.round(value)
      );
      break;
    case VertexBuffer.SHORT:
      data = Int16Array.from(values, (value) =>
        normalized ? Math.round(Math.max(-1, Math.min(1, value)) * 32767) : Math.round(value)
      );
      break;
    case VertexBuffer.UNSIGNED_SHORT:
      data = Uint16Array.from(values, (value) =>
        normalized ? Math.round(Math.max(0, Math.min(1, value)) * 65535) : Math.round(value)
      );
      break;
    case VertexBuffer.INT:
      data = Int32Array.from(values, Math.round);
      break;
    case VertexBuffer.UNSIGNED_INT:
      data = Uint32Array.from(values, Math.round);
      break;
    case VertexBuffer.HALF_FLOAT:
      data = Float32Array.from(values);
      type = VertexBuffer.FLOAT;
      normalized = false;
      break;
    default:
      data = Float32Array.from(values);
      type = VertexBuffer.FLOAT;
      normalized = false;
      break;
  }

  mesh.setVerticesBuffer(
    new VertexBuffer(
      mesh.getEngine(),
      data,
      kind,
      source.isUpdatable(),
      false,
      stride,
      source.getIsInstanced(),
      0,
      stride,
      type,
      normalized
    )
  );
}

function extendVertexAttributes(mesh: Mesh, sourceVertexIndices: number[]): void {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (!positions || sourceVertexIndices.length === 0) return;
  const originalVertexCount = Math.floor(positions.length / 3);

  for (const kind of mesh.getVerticesDataKinds()) {
    if (
      kind === VertexBuffer.PositionKind ||
      kind === VertexBuffer.NormalKind ||
      kind === VertexBuffer.UVKind
    ) {
      continue;
    }
    const buffer = mesh.getVertexBuffer(kind);
    if (!buffer || buffer.getIsInstanced()) continue;
    const stride = buffer.getSize();
    const data = mesh.getVerticesData(kind);
    if (!data || stride <= 0 || data.length !== originalVertexCount * stride) continue;

    const values = Array.from(data);
    for (const vertexIndex of sourceVertexIndices) {
      const start = vertexIndex * stride;
      values.push(...Array.from(data.slice(start, start + stride)));
    }
    setExtendedVertexBuffer(mesh, kind, buffer, values, stride);
  }
}

/**
 * Domain service for facet/vertex editing, vertex gizmo dragging,
 * quad/face highlighting, and local mesh modeling operations
 * (extrude, inset, subdivide, SubD smooth, solidify, bevel, knife, loop cut, relax, array).
 */
export class FacetEditingService {
  private hoveredVertexMesh: Mesh | null = null;
  private hoveredVertexFaceId: number | null = null;
  private hoveredFaceMesh: Mesh | null = null;
  private hoveredFaceId: number | null = null;
  private hoveredFaceHighlightMesh: LinesMesh | null = null;
  private vertexPreDragPos: Vector3 = Vector3.Zero();

  constructor(private readonly host: MeshEditorServiceHost) {}


  /* =========================================================================
     10. FACET & VERTEX EDITING
     ========================================================================= */
  public toggleFacetEditor(active?: boolean): boolean {
    const nextActive = active !== undefined ? active : !this.host.facetEditorActive;
    if (nextActive === this.host.facetEditorActive) {
      return this.host.facetEditorActive;
    }
    if (nextActive) {
      this.host.deactivateOtherInteractive3DTools('facet');
    }
    this.host.facetEditorActive = nextActive;
    if (!this.host.facetEditorActive) {
      this.host.createFaceSelectionActive = false;
      this.hoveredVertexMesh = null;
      this.hoveredVertexFaceId = null;
      this.clearHoveredFaceHighlight();
      if (this.host.facetHighlightMesh) {
        this.host.facetHighlightMesh.dispose();
        this.host.facetHighlightMesh = null;
      }
      this.host.selectedFaceId = null;
      this.host.selectedFaceIsQuad = false;
      this.clearVertexSelection();
      this.disposeVertexHandles();
      this.detachVertexGizmo();
      this.host.events.onFaceSelected?.(null);
      this.host.events.onVertexSelected?.(null);
      this.host.refreshGizmoAttachment();
    } else {
      if (this.host.facetEditMode === 'vertex') {
        if (this.host.selectedMesh) {
          this.refreshVertexHandles();
        }
      } else {
        if (this.host.selectedMesh && this.host.selectedFaceId !== null) {
          this.highlightFace(this.host.selectedMesh, this.host.selectedFaceId);
        }
      }
      this.host.refreshGizmoAttachment();
    }
    this.host.events.onFacetEditorStateChanged?.(this.host.facetEditorActive);
    this.host.events.onToast?.(
      this.host.facetEditorActive
        ? `Facet & Vertex Editor enabled (${this.host.facetEditMode === 'vertex' ? 'Vertex' : 'Face'} Mode).`
        : 'Facet & Vertex Editor disabled.',
      'info'
    );
    return this.host.facetEditorActive;
  }

  public setFacetEditMode(mode: 'face' | 'vertex'): void {
    this.host.facetEditMode = mode;
    if (mode !== 'vertex') {
      this.host.createFaceSelectionActive = false;
      this.hoveredVertexMesh = null;
      this.hoveredVertexFaceId = null;
    }
    if (mode !== 'face') {
      this.clearHoveredFaceHighlight();
    }
    if (mode === 'vertex') {
      if (this.host.selectedMesh) {
        this.refreshVertexHandles();
      }
      if (this.host.selectedVertexIndex !== null) {
        this.attachVertexGizmo();
      }
    } else {
      this.disposeVertexHandles();
      this.detachVertexGizmo();
      if (this.host.selectedMesh && this.host.selectedFaceId !== null) {
        this.highlightFace(this.host.selectedMesh, this.host.selectedFaceId);
      }
    }
    this.host.events.onFacetEditModeChanged?.(mode);
    this.host.events.onToast?.(`Switched to ${mode === 'vertex' ? 'Vertex' : 'Face'} Mode.`, 'info');
  }

  public handleFacetPointer(pointerInfo: PointerInfo): void {
    let pick = pointerInfo.pickInfo;
    let picked = pick?.pickedMesh as Mesh | null | undefined;
    const additiveSelection = !!(pointerInfo.event as PointerEvent | undefined)?.shiftKey;

    // Check if clicked an interactive vertex handle directly
    if (picked && this.host.isEditorHelper(picked) && (picked as any).metadata?.vertexIndex !== undefined) {
      this.selectVertex((picked as any).metadata.vertexIndex, additiveSelection);
      return;
    }

    if (picked && this.host.isGizmoMesh(picked)) return;
    if (
      !pick?.hit ||
      !picked ||
      picked === this.host.facetHighlightMesh ||
      picked === this.host.gridMesh ||
      this.host.isEditorHelper(picked)
    ) {
      pick = this.host.scene.pick(
        this.host.scene.pointerX,
        this.host.scene.pointerY,
        (mesh) => mesh !== this.host.gridMesh && !this.host.isEditorHelper(mesh) && mesh.isPickable,
        false,
        this.host.camera
      );
      picked = pick?.pickedMesh as Mesh | null | undefined;
    }
    if (!pick?.hit || !picked || this.host.isEditorHelper(picked) || picked === this.host.gridMesh) return;

    if (!this.host.selectedMesh || this.host.selectedMesh !== picked) {
      this.host.selectMesh(picked);
    }

    if (this.host.facetEditMode === 'vertex') {
      if (pick.pickedPoint) {
        this.selectClosestVertex(picked, pick.pickedPoint, pick.faceId, additiveSelection);
      }
    } else {
      if (pick.faceId !== undefined) {
        this.host.selectedFaceId = pick.faceId;
        this.highlightFace(picked, pick.faceId);
        const quad = this.host.facetSingleTriangleMode ? null : this.getQuadFaceInfo(picked, pick.faceId);
        const matInfo = getFacetMaterialInfo(picked, pick.faceId);
        if (this.host.selectedSubMeshId !== matInfo.subMeshIndex) {
          this.host.selectedSubMeshId = matInfo.subMeshIndex;
          this.host.events.onSelectionChanged?.(this.host.selectedNodes, this.host.selectedMesh, this.host.selectedSubMeshId);
        }
        this.host.events.onFaceSelected?.(pick.faceId, !!quad);
        const desc = quad ? `Quad Face #${pick.faceId} & #${quad.faceIds[1]}` : `Face #${pick.faceId}`;
        this.host.events.onToast?.(`${desc} selected on "${picked.name}".`, 'info');
      }
    }
  }

  public updateHoveredVertexHandles(pointerInfo: PointerInfo): void {
    if (!this.host.facetEditorActive || this.host.facetEditMode !== 'vertex' || !this.host.selectedMesh) return;

    let pick = pointerInfo.pickInfo;
    if (!pick?.hit || pick.pickedMesh !== this.host.selectedMesh || !Number.isInteger(pick.faceId)) {
      pick = this.host.scene.pick(
        this.host.scene.pointerX,
        this.host.scene.pointerY,
        (mesh) => mesh === this.host.selectedMesh,
        false,
        this.host.camera
      );
    }

    const faceId =
      pick?.hit && pick.pickedMesh === this.host.selectedMesh && Number.isInteger(pick.faceId) ? pick.faceId! : null;
    const hoveredMesh = faceId === null ? null : this.host.selectedMesh;
    if (this.hoveredVertexMesh === hoveredMesh && this.hoveredVertexFaceId === faceId) return;

    this.hoveredVertexMesh = hoveredMesh;
    this.hoveredVertexFaceId = faceId;
    this.refreshVertexHandles();
  }

  public updateHoveredFaceHighlight(pointerInfo: PointerInfo): void {
    if (!this.host.facetEditorActive || this.host.facetEditMode !== 'face') {
      this.clearHoveredFaceHighlight();
      return;
    }

    let pick = pointerInfo.pickInfo;
    if (
      !pick?.hit ||
      !(pick.pickedMesh instanceof Mesh) ||
      this.host.isEditorHelper(pick.pickedMesh) ||
      !Number.isInteger(pick.faceId)
    ) {
      pick = this.host.scene.pick(
        this.host.scene.pointerX,
        this.host.scene.pointerY,
        (mesh) => mesh instanceof Mesh && mesh !== this.host.gridMesh && !this.host.isEditorHelper(mesh) && mesh.isPickable,
        false,
        this.host.camera
      );
    }

    const mesh = pick?.hit && pick.pickedMesh instanceof Mesh ? pick.pickedMesh : null;
    const faceId = mesh && Number.isInteger(pick?.faceId) ? pick!.faceId! : null;
    const indices = mesh?.getIndices();
    const isValidFace =
      mesh !== null &&
      faceId !== null &&
      faceId >= 0 &&
      !!indices &&
      faceId * 3 + 2 < indices.length;
    const hoveredMesh = isValidFace ? mesh : null;
    const hoveredFaceId = isValidFace ? faceId : null;

    if (
      hoveredMesh === this.host.selectedMesh &&
      hoveredFaceId !== null &&
      (hoveredFaceId === this.host.selectedFaceId ||
        (!this.host.facetSingleTriangleMode &&
          this.host.selectedFaceId !== null &&
          this.getQuadFaceInfo(hoveredMesh, hoveredFaceId)?.faceIds.includes(this.host.selectedFaceId)))
    ) {
      this.clearHoveredFaceHighlight();
      return;
    }

    if (this.hoveredFaceMesh === hoveredMesh && this.hoveredFaceId === hoveredFaceId) return;
    this.clearHoveredFaceHighlight();
    if (!hoveredMesh || hoveredFaceId === null) return;

    const outline = this.createFacetOutline(hoveredMesh, hoveredFaceId, 'editor_facet_hover');
    if (!outline) return;
    this.hoveredFaceMesh = hoveredMesh;
    this.hoveredFaceId = hoveredFaceId;
    this.hoveredFaceHighlightMesh = outline.mesh;
    this.hoveredFaceHighlightMesh.color = Color3.FromHexString('#66d9ef');
  }

  private clearHoveredFaceHighlight(): void {
    this.hoveredFaceHighlightMesh?.dispose();
    this.hoveredFaceHighlightMesh = null;
    this.hoveredFaceMesh = null;
    this.hoveredFaceId = null;
  }

  public selectVertex(vertexIndex: number, additiveSelection: boolean = false): void {
    if (!this.host.selectedMesh) return;
    const mesh = this.host.selectedMesh;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions || !Number.isInteger(vertexIndex) || vertexIndex < 0 || vertexIndex * 3 + 2 >= positions.length) return;

    if (!additiveSelection) {
      this.host.selectedFaceVertexIndices = [vertexIndex];
    } else if (!this.host.selectedFaceVertexIndices.includes(vertexIndex)) {
      this.host.selectedFaceVertexIndices.push(vertexIndex);
    }

    this.host.selectedVertexIndex = vertexIndex;
    const targetPos = new Vector3(
      positions[vertexIndex * 3],
      positions[vertexIndex * 3 + 1],
      positions[vertexIndex * 3 + 2]
    );

    // Collect all coincident vertices sharing the exact same spatial position
    this.host.selectedVertexIndices = [];
    const totalVerts = positions.length / 3;
    for (let i = 0; i < totalVerts; i++) {
      const d2 =
        (positions[i * 3] - targetPos.x) ** 2 +
        (positions[i * 3 + 1] - targetPos.y) ** 2 +
        (positions[i * 3 + 2] - targetPos.z) ** 2;
      if (d2 < 0.0001) {
        this.host.selectedVertexIndices.push(i);
      }
    }

    const skinCtx = createMeshSkinningContext(mesh);
    const worldPos = getSkinnedVertexWorldPosition(skinCtx, vertexIndex, targetPos);

    this.attachVertexGizmo(worldPos);
    this.refreshVertexHandles();
    this.host.events.onVertexSelected?.(vertexIndex, worldPos);
    this.host.events.onToast?.(
      `Vertex #${vertexIndex} selected (${this.host.selectedVertexIndices.length} linked). Drag 3D gizmo to move.`,
      'info'
    );
  }

  public selectClosestVertex(
    mesh: Mesh,
    worldPoint: Vector3,
    faceId?: number,
    additiveSelection: boolean = false
  ): void {
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    const indices = mesh.getIndices();
    if (!positions) return;

    const skinCtx = createMeshSkinningContext(mesh);

    let candidateIndices: number[] = [];
    if (faceId !== undefined && indices && faceId * 3 + 2 < indices.length) {
      const quad = this.getQuadFaceInfo(mesh, faceId);
      if (quad) {
        candidateIndices = [...quad.quadIndices];
      } else {
        candidateIndices = [indices[faceId * 3], indices[faceId * 3 + 1], indices[faceId * 3 + 2]];
      }
    } else {
      const total = positions.length / 3;
      for (let i = 0; i < total; i++) candidateIndices.push(i);
    }

    let closestIdx = candidateIndices[0];
    let minDistSq = Infinity;
    for (const idx of candidateIndices) {
      const localPos = new Vector3(positions[idx * 3], positions[idx * 3 + 1], positions[idx * 3 + 2]);
      const candidateWorld = getSkinnedVertexWorldPosition(skinCtx, idx, localPos);
      const d2 = Vector3.DistanceSquared(candidateWorld, worldPoint);
      if (d2 < minDistSq) {
        minDistSq = d2;
        closestIdx = idx;
      }
    }

    if (closestIdx !== undefined) {
      this.selectVertex(closestIdx, additiveSelection);
    }
  }

  public clearVertexSelection(): void {
    this.host.selectedVertexIndex = null;
    this.host.selectedVertexIndices = [];
    this.host.selectedFaceVertexIndices = [];
    this.detachVertexGizmo();
    this.host.events.onVertexSelected?.(null);
  }

  public beginCreateFaceSelection(): boolean {
    if (!this.host.selectedMesh || this.host.selectedMesh.isDisposed()) {
      this.host.events.onToast?.('Select a mesh before creating a face.', 'warning');
      return false;
    }
    if (this.host.facetEditMode !== 'vertex') {
      this.host.events.onToast?.('Switch to Vertex Mode to select vertices for a new face.', 'warning');
      return false;
    }

    this.host.createFaceSelectionActive = true;
    this.refreshVertexHandles();
    this.host.events.onToast?.('Nearby vertices are visible. Shift-click three vertices, then click Create Face again.', 'info');
    return true;
  }

  public createFaceFromSelectedVertices(): boolean {
    const mesh = this.host.selectedMesh;
    if (!mesh || mesh.isDisposed()) {
      this.host.events.onToast?.('Select a mesh before creating a face.', 'warning');
      return false;
    }
    if (this.host.facetEditMode !== 'vertex') {
      this.host.events.onToast?.('Switch to Vertex Mode and select three vertices first.', 'warning');
      return false;
    }
    if (this.host.selectedFaceVertexIndices.length !== 3) {
      this.host.events.onToast?.('Select exactly three vertices to create a face.', 'warning');
      return false;
    }

    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    const indices = Array.from(mesh.getIndices() || []);
    const selected = [...this.host.selectedFaceVertexIndices];
    if (
      !positions ||
      selected.some((index) => !Number.isInteger(index) || index < 0 || index * 3 + 2 >= positions.length)
    ) {
      this.host.events.onToast?.('The selected vertices are no longer valid.', 'warning');
      return false;
    }

    const points = selected.map(
      (index) => new Vector3(positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2])
    );
    if (points.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z))) {
      this.host.events.onToast?.('The selected vertices do not form a valid triangle.', 'warning');
      return false;
    }

    const positionToleranceSquared = 1e-10;
    if (
      Vector3.DistanceSquared(points[0], points[1]) <= positionToleranceSquared ||
      Vector3.DistanceSquared(points[1], points[2]) <= positionToleranceSquared ||
      Vector3.DistanceSquared(points[2], points[0]) <= positionToleranceSquared
    ) {
      this.host.events.onToast?.('The selected vertices do not form a valid triangle.', 'warning');
      return false;
    }

    const edgeScaleSquared = Math.max(
      Vector3.DistanceSquared(points[0], points[1]),
      Vector3.DistanceSquared(points[1], points[2]),
      Vector3.DistanceSquared(points[2], points[0])
    );
    const areaVector = Vector3.Cross(points[1].subtract(points[0]), points[2].subtract(points[0]));
    if (edgeScaleSquared <= 0 || areaVector.lengthSquared() <= edgeScaleSquared * edgeScaleSquared * 1e-12) {
      this.host.events.onToast?.('The selected vertices do not form a valid triangle.', 'warning');
      return false;
    }

    const samePosition = (a: number, b: number): boolean => {
      const dx = positions[a * 3] - positions[b * 3];
      const dy = positions[a * 3 + 1] - positions[b * 3 + 1];
      const dz = positions[a * 3 + 2] - positions[b * 3 + 2];
      return dx * dx + dy * dy + dz * dz <= positionToleranceSquared;
    };
    for (let faceOffset = 0; faceOffset + 2 < indices.length; faceOffset += 3) {
      const existingFace = indices.slice(faceOffset, faceOffset + 3);
      const matched = new Set<number>();
      const isDuplicate = selected.every((selectedIndex) => {
        const match = existingFace.findIndex(
          (existingIndex, corner) => !matched.has(corner) && samePosition(selectedIndex, existingIndex)
        );
        if (match < 0) return false;
        matched.add(match);
        return true;
      });
      if (isDuplicate && matched.size === 3) {
        this.host.events.onToast?.('A face already exists between these vertices.', 'warning');
        return false;
      }
    }

    const faceIdBefore = this.host.selectedFaceId;
    let orientedIndices: [number, number, number] = [selected[0], selected[1], selected[2]];
    const candidateEdges: Array<[number, number]> = [[0, 1], [1, 2], [2, 0]];
    let windingScore = 0;
    let selectedFaceWindingScore = 0;
    for (let faceOffset = 0; faceOffset + 2 < indices.length; faceOffset += 3) {
      const existingFace = indices.slice(faceOffset, faceOffset + 3);
      let faceWindingScore = 0;
      for (let edge = 0; edge < 3; edge++) {
        const start = existingFace[edge];
        const end = existingFace[(edge + 1) % 3];
        const startSlot = points.findIndex((point, slot) => {
          const dx = positions[start * 3] - point.x;
          const dy = positions[start * 3 + 1] - point.y;
          const dz = positions[start * 3 + 2] - point.z;
          return dx * dx + dy * dy + dz * dz <= positionToleranceSquared;
        });
        const endSlot = points.findIndex((point) => {
          const dx = positions[end * 3] - point.x;
          const dy = positions[end * 3 + 1] - point.y;
          const dz = positions[end * 3 + 2] - point.z;
          return dx * dx + dy * dy + dz * dz <= positionToleranceSquared;
        });
        if (startSlot < 0 || endSlot < 0 || startSlot === endSlot) continue;
        const candidateEdge = candidateEdges.find(
          ([a, b]) => (a === startSlot && b === endSlot) || (a === endSlot && b === startSlot)
        );
        if (!candidateEdge) continue;
        const edgeScore = candidateEdge[0] === startSlot && candidateEdge[1] === endSlot ? -1 : 1;
        windingScore += edgeScore;
        faceWindingScore += edgeScore;
      }
      if (Math.floor(faceOffset / 3) === faceIdBefore) selectedFaceWindingScore = faceWindingScore;
    }
    const preferredWindingScore = selectedFaceWindingScore !== 0 ? selectedFaceWindingScore : windingScore;
    if (preferredWindingScore < 0) {
      orientedIndices = [orientedIndices[0], orientedIndices[2], orientedIndices[1]];
    }

    const sourceMaterialIndex =
      faceIdBefore !== null && faceIdBefore * 3 + 2 < indices.length
        ? getFacetMaterialInfo(mesh, faceIdBefore).materialIndex
        : 0;
    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    const preEditSubMeshContext = this.capturePreEditSubMeshContext(mesh);
    const newFaceIdBeforeSubMeshRebuild = Math.floor(indices.length / 3);
    indices.push(...orientedIndices);
    mesh.setIndices(indices);

    const normals: number[] = [];
    VertexData.ComputeNormals(Array.from(positions), indices, normals);
    mesh.setVerticesData(VertexBuffer.NormalKind, normals);
    mesh.refreshBoundingInfo();

    const explicitTriMaterials = preEditSubMeshContext
      ? [...preEditSubMeshContext.triMaterials, sourceMaterialIndex]
      : undefined;
    const faceIdMap = this.finalizeSubMeshesAfterTopologyEdit(
      mesh,
      preEditSubMeshContext,
      sourceMaterialIndex,
      undefined,
      explicitTriMaterials
    );
    if (!preEditSubMeshContext) {
      const oldSubMesh = mesh.subMeshes?.[0];
      mesh.subMeshes = [];
      new SubMesh(
        oldSubMesh?.materialIndex ?? sourceMaterialIndex,
        oldSubMesh?.verticesStart ?? 0,
        Math.max(0, mesh.getTotalVertices() - (oldSubMesh?.verticesStart ?? 0)),
        oldSubMesh?.indexStart ?? 0,
        indices.length - (oldSubMesh?.indexStart ?? 0),
        mesh
      );
    }

    const newFaceId = faceIdMap?.[newFaceIdBeforeSubMeshRebuild] ?? newFaceIdBeforeSubMeshRebuild;
    this.host.selectedFaceId = newFaceId;
    this.host.selectedFaceIsQuad = false;
    this.host.createFaceSelectionActive = false;
    this.highlightFace(mesh, newFaceId);
    const materialInfo = getFacetMaterialInfo(mesh, newFaceId);
    this.host.selectedSubMeshId = materialInfo.subMeshIndex;
    if (this.host.facetEditMode === 'vertex') {
      this.refreshVertexHandles();
    }
    this.host.events.onFaceSelected?.(newFaceId, false);
    this.host.events.onSelectionChanged?.(this.host.selectedNodes, mesh, this.host.selectedSubMeshId);
    this.recordMeshSurfaceEdit(mesh, 'Create Face', beforeSnap, faceIdBefore, newFaceId);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.('Created a triangle from the selected vertices.', 'success');
    return true;
  }

  public setVertexHandleSizeMultiplier(multiplier: number): void {
    if (!Number.isFinite(multiplier)) return;
    const nextMultiplier = Math.max(0.05, Math.min(2, multiplier));
    if (nextMultiplier === this.host.vertexHandleSizeMultiplier) return;

    this.host.vertexHandleSizeMultiplier = nextMultiplier;
    if (this.host.facetEditMode === 'vertex' && this.host.selectedMesh) {
      this.refreshVertexHandles();
    }
  }

  public refreshVertexHandles(): void {
    this.disposeVertexHandles();
    if (!this.host.selectedMesh || this.host.selectedMesh.isDisposed()) return;
    const mesh = this.host.selectedMesh;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions) return;

    // Determine target vertex indices to show
    const targetIndices = new Set<number>();
    const indices = mesh.getIndices();
    const selectedFaceId = this.host.selectedFaceId;
    if (selectedFaceId !== null) {
      const quad = this.getQuadFaceInfo(mesh, selectedFaceId);
      if (quad) {
        quad.quadIndices.forEach((i) => targetIndices.add(i));
      } else {
        if (indices && selectedFaceId * 3 + 2 < indices.length) {
          targetIndices.add(indices[selectedFaceId * 3]);
          targetIndices.add(indices[selectedFaceId * 3 + 1]);
          targetIndices.add(indices[selectedFaceId * 3 + 2]);
        }
      }

      if (this.host.createFaceSelectionActive && indices) {
        const getPositionKey = (vertexIndex: number): string | null => {
          const offset = vertexIndex * 3;
          if (!Number.isInteger(vertexIndex) || vertexIndex < 0 || offset + 2 >= positions.length) return null;
          return `${positions[offset].toFixed(5)},${positions[offset + 1].toFixed(5)},${positions[offset + 2].toFixed(5)}`;
        };
        const getEdgeKey = (start: number, end: number): string | null => {
          const startKey = getPositionKey(start);
          const endKey = getPositionKey(end);
          if (startKey === null || endKey === null) return null;
          return startKey < endKey ? `${startKey}|${endKey}` : `${endKey}|${startKey}`;
        };
        const selectedFaceIds = quad?.faceIds ?? [selectedFaceId];
        const selectedFaceEdges = new Set<string>();

        for (const faceId of selectedFaceIds) {
          const offset = faceId * 3;
          if (offset < 0 || offset + 2 >= indices.length) continue;
          const faceVertices = [indices[offset], indices[offset + 1], indices[offset + 2]];
          for (let edge = 0; edge < 3; edge++) {
            const edgeKey = getEdgeKey(faceVertices[edge], faceVertices[(edge + 1) % 3]);
            if (edgeKey !== null) selectedFaceEdges.add(edgeKey);
          }
        }

        for (let offset = 0; offset + 2 < indices.length && targetIndices.size < 500; offset += 3) {
          const faceVertices = [indices[offset], indices[offset + 1], indices[offset + 2]];
          const sharesEdge = faceVertices.some((vertexIndex, corner) => {
            const edgeKey = getEdgeKey(vertexIndex, faceVertices[(corner + 1) % 3]);
            return edgeKey !== null && selectedFaceEdges.has(edgeKey);
          });
          if (sharesEdge) {
            faceVertices.forEach((vertexIndex) => targetIndices.add(vertexIndex));
          }
        }
      }
    } else {
      const totalVerts = positions.length / 3;
      const limit = Math.min(totalVerts, 500);
      for (let i = 0; i < limit; i++) {
        targetIndices.add(i);
      }
    }

    if (this.hoveredVertexMesh === mesh && this.hoveredVertexFaceId !== null && indices) {
      const hoveredFaceId = this.hoveredVertexFaceId;
      const hoveredQuad = this.host.facetSingleTriangleMode ? null : this.getQuadFaceInfo(mesh, hoveredFaceId);
      if (hoveredQuad) {
        hoveredQuad.quadIndices.forEach((i) => targetIndices.add(i));
      } else {
        const offset = hoveredFaceId * 3;
        if (offset >= 0 && offset + 2 < indices.length) {
          targetIndices.add(indices[offset]);
          targetIndices.add(indices[offset + 1]);
          targetIndices.add(indices[offset + 2]);
        }
      }
    }

    // Group coincident vertices
    const skinCtx = createMeshSkinningContext(mesh);
    const spatialMap = new Map<
      string,
      { worldPos: Vector3; localPos: Vector3; indices: number[]; primaryIndex: number }
    >();

    for (const idx of targetIndices) {
      const lx = positions[idx * 3];
      const ly = positions[idx * 3 + 1];
      const lz = positions[idx * 3 + 2];
      const key = `${lx.toFixed(3)},${ly.toFixed(3)},${lz.toFixed(3)}`;
      if (!spatialMap.has(key)) {
        const localPos = new Vector3(lx, ly, lz);
        const worldPos = getSkinnedVertexWorldPosition(skinCtx, idx, localPos);
        spatialMap.set(key, { worldPos, localPos, indices: [idx], primaryIndex: idx });
      } else {
        spatialMap.get(key)!.indices.push(idx);
      }
    }

    const ext = mesh.getBoundingInfo().boundingBox.extendSize;
    const diag = Math.max(ext.x, ext.y, ext.z);
    const diameter = Math.max(0.06, Math.min(0.24, diag * 0.05)) * this.host.vertexHandleSizeMultiplier;

    for (const group of spatialMap.values()) {
      const isSelected =
        (this.host.selectedVertexIndex !== null && group.indices.includes(this.host.selectedVertexIndex)) ||
        this.host.selectedFaceVertexIndices.some((index) => group.indices.includes(index));

      const handle = MeshBuilder.CreateSphere(
        `editor_vertex_handle_${group.primaryIndex}`,
        { diameter: isSelected ? diameter * 1.35 : diameter, segments: 8 },
        this.host.scene
      );
      handle.position.copyFrom(group.worldPos);
      handle.isPickable = true;

      const mat = new StandardMaterial(`editor_vh_mat_${group.primaryIndex}`, this.host.scene);
      mat.disableLighting = true;
      mat.emissiveColor = this.host.getVertexHandleColor(group.indices);
      handle.material = mat;

      (handle as any).metadata = {
        isEditorHelper: true,
        vertexIndex: group.primaryIndex,
        vertexIndices: group.indices,
        localPos: group.localPos,
      };

      if (this.host.selectedVertexIndex !== null && group.indices.includes(this.host.selectedVertexIndex)) {
        this.host.activeVertexHandle = handle;
      }
      this.host.vertexHandles.push(handle);
    }
  }

  public disposeVertexHandles(): void {
    for (const h of this.host.vertexHandles) {
      if (!h.isDisposed()) {
        if (h.material) h.material.dispose();
        h.dispose();
      }
    }
    this.host.vertexHandles = [];
    this.host.activeVertexHandle = null;
  }

  public attachVertexGizmo(worldPos?: Vector3): void {
    if (!this.host.vertexGizmoNode) {
      this.host.vertexGizmoNode = new TransformNode('editor_vertex_gizmo_node', this.host.scene);
      (this.host.vertexGizmoNode as any).metadata = { isEditorHelper: true };
    }
    if (worldPos) {
      this.host.vertexGizmoNode.position.copyFrom(worldPos);
    }
    this.host.gizmoManager.attachToNode(this.host.vertexGizmoNode);
    this.host.gizmoManager.positionGizmoEnabled = true;
    this.host.gizmoManager.rotationGizmoEnabled = false;
    this.host.gizmoManager.scaleGizmoEnabled = false;
    this.host.gizmoManager.boundingBoxGizmoEnabled = false;
  }

  public detachVertexGizmo(): void {
    if (this.host.gizmoManager.gizmos.positionGizmo?.attachedNode === this.host.vertexGizmoNode) {
      this.host.attachGizmoTarget(null);
    }
    if (this.host.vertexGizmoNode && !this.host.vertexGizmoNode.isDisposed()) {
      this.host.vertexGizmoNode.dispose();
      this.host.vertexGizmoNode = null;
    }
  }

  public onVertexDragStart(): void {
    if (this.host.selectedVertexIndex === null || !this.host.selectedMesh || !this.host.vertexGizmoNode) return;
    const positions = this.host.selectedMesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions) return;

    this.host.isDraggingVertex = true;
    this.vertexPreDragPos = new Vector3(
      positions[this.host.selectedVertexIndex * 3],
      positions[this.host.selectedVertexIndex * 3 + 1],
      positions[this.host.selectedVertexIndex * 3 + 2]
    );
  }

  public handleVertexGizmoDrag(): void {
    if (this.host.selectedVertexIndex === null || !this.host.selectedMesh || !this.host.vertexGizmoNode) return;
    const mesh = this.host.selectedMesh;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions) return;

    const skinCtx = createMeshSkinningContext(mesh);
    const localTarget = worldToUnskinnedLocalPosition(
      skinCtx,
      this.host.selectedVertexIndex,
      this.host.vertexGizmoNode.position
    );

    const posArray = Array.from(positions);
    for (const idx of this.host.selectedVertexIndices) {
      posArray[idx * 3] = localTarget.x;
      posArray[idx * 3 + 1] = localTarget.y;
      posArray[idx * 3 + 2] = localTarget.z;
    }

    mesh.setVerticesData(VertexBuffer.PositionKind, posArray);
    const indices = Array.from(mesh.getIndices() || []);
    const normals: number[] = [];
    VertexData.ComputeNormals(posArray, indices, normals);
    mesh.setVerticesData(VertexBuffer.NormalKind, normals);
    mesh.refreshBoundingInfo();

    if (this.host.activeVertexHandle) {
      this.host.activeVertexHandle.position.copyFrom(this.host.vertexGizmoNode.position);
    }
    if (this.host.selectedFaceId !== null) {
      this.highlightFace(mesh, this.host.selectedFaceId);
    }
    this.host.events.onVertexSelected?.(this.host.selectedVertexIndex, this.host.vertexGizmoNode.position);
  }

  public onVertexDragEnd(): void {
    if (!this.host.isDraggingVertex || this.host.selectedVertexIndex === null || !this.host.selectedMesh || !this.host.vertexGizmoNode) {
      this.host.isDraggingVertex = false;
      return;
    }
    this.host.isDraggingVertex = false;

    const mesh = this.host.selectedMesh;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions) return;

    const beforePos = this.vertexPreDragPos.clone();
    const afterPos = new Vector3(
      positions[this.host.selectedVertexIndex * 3],
      positions[this.host.selectedVertexIndex * 3 + 1],
      positions[this.host.selectedVertexIndex * 3 + 2]
    );

    if (Vector3.DistanceSquared(beforePos, afterPos) < 1e-6) return;

    const indicesToRestore = [...this.host.selectedVertexIndices];
    const targetMesh = mesh;
    const vertexIdx = this.host.selectedVertexIndex;

    this.host.recordAction({
      name: `Move Vertex #${vertexIdx}`,
      undo: () => {
        if (targetMesh.isDisposed()) return;
        const pos = Array.from(targetMesh.getVerticesData(VertexBuffer.PositionKind) || []);
        for (const i of indicesToRestore) {
          pos[i * 3] = beforePos.x;
          pos[i * 3 + 1] = beforePos.y;
          pos[i * 3 + 2] = beforePos.z;
        }
        targetMesh.setVerticesData(VertexBuffer.PositionKind, pos);
        const norm: number[] = [];
        VertexData.ComputeNormals(pos, Array.from(targetMesh.getIndices() || []), norm);
        targetMesh.setVerticesData(VertexBuffer.NormalKind, norm);
        targetMesh.refreshBoundingInfo();
        if (this.host.facetEditorActive && this.host.facetEditMode === 'vertex') {
          this.refreshVertexHandles();
          if (this.host.selectedVertexIndex === vertexIdx && this.host.vertexGizmoNode) {
            const skinCtx = createMeshSkinningContext(targetMesh);
            this.host.vertexGizmoNode.position.copyFrom(
              getSkinnedVertexWorldPosition(skinCtx, vertexIdx, beforePos)
            );
            this.host.events.onVertexSelected?.(vertexIdx, this.host.vertexGizmoNode.position);
          }
        }
        this.host.events.onSceneModified?.();
      },
      redo: () => {
        if (targetMesh.isDisposed()) return;
        const pos = Array.from(targetMesh.getVerticesData(VertexBuffer.PositionKind) || []);
        for (const i of indicesToRestore) {
          pos[i * 3] = afterPos.x;
          pos[i * 3 + 1] = afterPos.y;
          pos[i * 3 + 2] = afterPos.z;
        }
        targetMesh.setVerticesData(VertexBuffer.PositionKind, pos);
        const norm: number[] = [];
        VertexData.ComputeNormals(pos, Array.from(targetMesh.getIndices() || []), norm);
        targetMesh.setVerticesData(VertexBuffer.NormalKind, norm);
        targetMesh.refreshBoundingInfo();
        if (this.host.facetEditorActive && this.host.facetEditMode === 'vertex') {
          this.refreshVertexHandles();
          if (this.host.selectedVertexIndex === vertexIdx && this.host.vertexGizmoNode) {
            const skinCtx = createMeshSkinningContext(targetMesh);
            this.host.vertexGizmoNode.position.copyFrom(
              getSkinnedVertexWorldPosition(skinCtx, vertexIdx, afterPos)
            );
            this.host.events.onVertexSelected?.(vertexIdx, this.host.vertexGizmoNode.position);
          }
        }
        this.host.events.onSceneModified?.();
      },
    });

    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Vertex #${vertexIdx} moved.`, 'info');
  }

  public setVertexPosition(x: number, y: number, z: number): void {
    if (this.host.selectedVertexIndex === null || !this.host.selectedMesh) return;
    const mesh = this.host.selectedMesh;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions) return;

    const beforePos = new Vector3(
      positions[this.host.selectedVertexIndex * 3],
      positions[this.host.selectedVertexIndex * 3 + 1],
      positions[this.host.selectedVertexIndex * 3 + 2]
    );

    const skinCtx = createMeshSkinningContext(mesh);
    const localTarget = worldToUnskinnedLocalPosition(
      skinCtx,
      this.host.selectedVertexIndex,
      new Vector3(x, y, z)
    );

    const afterPos = localTarget.clone();
    const posArray = Array.from(positions);
    for (const idx of this.host.selectedVertexIndices) {
      posArray[idx * 3] = localTarget.x;
      posArray[idx * 3 + 1] = localTarget.y;
      posArray[idx * 3 + 2] = localTarget.z;
    }

    mesh.setVerticesData(VertexBuffer.PositionKind, posArray);
    const indices = Array.from(mesh.getIndices() || []);
    const normals: number[] = [];
    VertexData.ComputeNormals(posArray, indices, normals);
    mesh.setVerticesData(VertexBuffer.NormalKind, normals);
    mesh.refreshBoundingInfo();

    if (this.host.vertexGizmoNode) {
      this.host.vertexGizmoNode.position.set(x, y, z);
    }
    if (this.host.activeVertexHandle) {
      this.host.activeVertexHandle.position.set(x, y, z);
    }
    if (this.host.selectedFaceId !== null) {
      this.highlightFace(mesh, this.host.selectedFaceId);
    }

    const indicesToRestore = [...this.host.selectedVertexIndices];
    const targetMesh = mesh;
    const vertexIdx = this.host.selectedVertexIndex;

    this.host.recordAction({
      name: `Set Vertex #${vertexIdx} Position`,
      undo: () => {
        if (targetMesh.isDisposed()) return;
        const pos = Array.from(targetMesh.getVerticesData(VertexBuffer.PositionKind) || []);
        for (const i of indicesToRestore) {
          pos[i * 3] = beforePos.x;
          pos[i * 3 + 1] = beforePos.y;
          pos[i * 3 + 2] = beforePos.z;
        }
        targetMesh.setVerticesData(VertexBuffer.PositionKind, pos);
        const norm: number[] = [];
        VertexData.ComputeNormals(pos, Array.from(targetMesh.getIndices() || []), norm);
        targetMesh.setVerticesData(VertexBuffer.NormalKind, norm);
        targetMesh.refreshBoundingInfo();
        this.refreshVertexHandles();
        this.host.events.onSceneModified?.();
      },
      redo: () => {
        if (targetMesh.isDisposed()) return;
        const pos = Array.from(targetMesh.getVerticesData(VertexBuffer.PositionKind) || []);
        for (const i of indicesToRestore) {
          pos[i * 3] = afterPos.x;
          pos[i * 3 + 1] = afterPos.y;
          pos[i * 3 + 2] = afterPos.z;
        }
        targetMesh.setVerticesData(VertexBuffer.PositionKind, pos);
        const norm: number[] = [];
        VertexData.ComputeNormals(pos, Array.from(targetMesh.getIndices() || []), norm);
        targetMesh.setVerticesData(VertexBuffer.NormalKind, norm);
        targetMesh.refreshBoundingInfo();
        this.refreshVertexHandles();
        this.host.events.onSceneModified?.();
      },
    });

    this.host.events.onSceneModified?.();
    this.host.events.onVertexSelected?.(this.host.selectedVertexIndex, new Vector3(x, y, z));
  }

  public getSelectedVertexPosition(): Vector3 | null {
    if (this.host.selectedVertexIndex === null || !this.host.selectedMesh) return null;
    const positions = this.host.selectedMesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions || this.host.selectedVertexIndex * 3 + 2 >= positions.length) return null;
    const local = new Vector3(
      positions[this.host.selectedVertexIndex * 3],
      positions[this.host.selectedVertexIndex * 3 + 1],
      positions[this.host.selectedVertexIndex * 3 + 2]
    );
    this.host.selectedMesh.computeWorldMatrix(true);
    return Vector3.TransformCoordinates(local, this.host.selectedMesh.getWorldMatrix());
  }

  public getQuadFaceInfo(
    mesh: Mesh,
    faceId: number
  ): {
    faceIds: [number, number];
    quadIndices: [number, number, number, number];
    quadPositions: [Vector3, Vector3, Vector3, Vector3];
    quadUVs: [Vector2, Vector2, Vector2, Vector2] | null;
    normal: Vector3;
    centroid: Vector3;
  } | null {
    const indices = mesh.getIndices();
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    const uvs = mesh.getVerticesData(VertexBuffer.UVKind);
    if (!indices || !positions || faceId * 3 + 2 >= indices.length) return null;

    const numTriangles = indices.length / 3;
    const i0 = indices[faceId * 3];
    const i1 = indices[faceId * 3 + 1];
    const i2 = indices[faceId * 3 + 2];

    const p0 = new Vector3(positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]);
    const p1 = new Vector3(positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]);
    const p2 = new Vector3(positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]);

    const triPositions = [p0, p1, p2];
    const triIndices = [i0, i1, i2];

    const nA = Vector3.Cross(p2.subtract(p0), p1.subtract(p0));
    const lenA = nA.length();
    if (lenA < 1e-6) return null;
    const normalA = nA.scale(1 / lenA);
    const triMats = mesh.subMeshes && mesh.subMeshes.length > 1 ? getFaceTriangleMaterialIndices(mesh) : null;
    const matA = triMats ? (triMats[faceId] ?? 0) : 0;

    for (let f = 0; f < numTriangles; f++) {
      if (f === faceId) continue;
      if (triMats && (triMats[f] ?? 0) !== matA) continue;
      const j0 = indices[f * 3];
      const j1 = indices[f * 3 + 1];
      const j2 = indices[f * 3 + 2];

      const q0 = new Vector3(positions[j0 * 3], positions[j0 * 3 + 1], positions[j0 * 3 + 2]);
      const q1 = new Vector3(positions[j1 * 3], positions[j1 * 3 + 1], positions[j1 * 3 + 2]);
      const q2 = new Vector3(positions[j2 * 3], positions[j2 * 3 + 1], positions[j2 * 3 + 2]);

      const nB = Vector3.Cross(q2.subtract(q0), q1.subtract(q0));
      const lenB = nB.length();
      if (lenB < 1e-6) continue;
      const normalB = nB.scale(1 / lenB);

      // Must be coplanar with same orientation
      if (Vector3.Dot(normalA, normalB) < 0.99) continue;

      // Must lie on the same plane
      if (Math.abs(Vector3.Dot(q0.subtract(p0), normalA)) > 0.002) continue;

      const otherPositions = [q0, q1, q2];
      const otherIndices = [j0, j1, j2];

      const sharedInA: number[] = [];
      const sharedInB: number[] = [];
      for (let a = 0; a < 3; a++) {
        for (let b = 0; b < 3; b++) {
          if (Vector3.DistanceSquared(triPositions[a], otherPositions[b]) < 0.0001) {
            sharedInA.push(a);
            sharedInB.push(b);
            break;
          }
        }
      }

      if (sharedInA.length === 2) {
        const unsharedA = [0, 1, 2].find((idx) => !sharedInA.includes(idx))!;
        const s1A = (unsharedA + 1) % 3;
        const s2A = (unsharedA + 2) % 3;

        const unsharedB = [0, 1, 2].find((idx) => !sharedInB.includes(idx))!;

        const V0 = triPositions[unsharedA];
        const V1 = triPositions[s1A];
        const V2 = otherPositions[unsharedB];
        const V3 = triPositions[s2A];

        const idx0 = triIndices[unsharedA];
        const idx1 = triIndices[s1A];
        const idx2 = otherIndices[unsharedB];
        const idx3 = triIndices[s2A];

        // Convexity check around perimeter
        const e01 = V1.subtract(V0);
        const e12 = V2.subtract(V1);
        const e23 = V3.subtract(V2);
        const e30 = V0.subtract(V3);

        const c0 = Vector3.Dot(Vector3.Cross(e01, e30), normalA);
        const c1 = Vector3.Dot(Vector3.Cross(e12, e01), normalA);
        const c2 = Vector3.Dot(Vector3.Cross(e23, e12), normalA);
        const c3 = Vector3.Dot(Vector3.Cross(e30, e23), normalA);

        if (c0 > 0 && c1 > 0 && c2 > 0 && c3 > 0) {
          const centroid = V0.add(V1).add(V2).add(V3).scale(0.25);
          let quadUVs: [Vector2, Vector2, Vector2, Vector2] | null = null;
          if (uvs && uvs.length > 0) {
            quadUVs = [
              new Vector2(uvs[idx0 * 2] ?? 0, uvs[idx0 * 2 + 1] ?? 0),
              new Vector2(uvs[idx1 * 2] ?? 0, uvs[idx1 * 2 + 1] ?? 0),
              new Vector2(uvs[idx2 * 2] ?? 0, uvs[idx2 * 2 + 1] ?? 0),
              new Vector2(uvs[idx3 * 2] ?? 0, uvs[idx3 * 2 + 1] ?? 0),
            ];
          }

          return {
            faceIds: [faceId, f],
            quadIndices: [idx0, idx1, idx2, idx3],
            quadPositions: [V0, V1, V2, V3],
            quadUVs,
            normal: normalA,
            centroid,
          };
        }
      }
    }

    return null;
  }

  public highlightFace(mesh: Mesh, faceId: number): void {
    this.clearHoveredFaceHighlight();
    if (this.host.facetHighlightMesh) {
      this.host.facetHighlightMesh.dispose();
      this.host.facetHighlightMesh = null;
    }

    const outline = this.createFacetOutline(mesh, faceId, 'editor_facet_highlight');
    this.host.facetHighlightMesh = outline?.mesh ?? null;
    this.host.selectedFaceIsQuad = outline?.isQuad ?? false;
    if (this.host.facetHighlightMesh) {
      this.host.facetHighlightMesh.color = this.host.getFaceSelectionColor3();
    }

    if (this.host.facetEditMode === 'vertex') {
      this.refreshVertexHandles();
    }
  }

  private createFacetOutline(
    mesh: Mesh,
    faceId: number,
    name: string
  ): { mesh: LinesMesh; isQuad: boolean } | null {
    if (mesh.isDisposed() || !Number.isInteger(faceId) || faceId < 0) return null;

    const skinCtx = createMeshSkinningContext(mesh);
    const quad = this.host.facetSingleTriangleMode ? null : this.getQuadFaceInfo(mesh, faceId);
    let points: Vector3[];

    if (quad) {
      points = quad.quadPositions.map((position, cornerIdx) =>
        getSkinnedVertexWorldPosition(skinCtx, quad.quadIndices[cornerIdx], position)
      );
      points.push(points[0]);
    } else {
      const indices = mesh.getIndices();
      const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
      if (!indices || !positions || faceId * 3 + 2 >= indices.length) return null;

      const faceIndices = [indices[faceId * 3], indices[faceId * 3 + 1], indices[faceId * 3 + 2]];
      if (faceIndices.some((index) => !Number.isInteger(index) || index < 0 || index * 3 + 2 >= positions.length)) {
        return null;
      }
      points = faceIndices.map((index) => {
        const position = new Vector3(positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]);
        return getSkinnedVertexWorldPosition(skinCtx, index, position);
      });
      points.push(points[0]);
    }

    const outline = MeshBuilder.CreateLines(name, { points }, this.host.scene);
    outline.isPickable = false;
    (outline as any).metadata = { isEditorHelper: true };
    return { mesh: outline, isQuad: !!quad };
  }

  private orientTriangle(
    p0: Vector3,
    p1: Vector3,
    p2: Vector3,
    expectedNormal: Vector3,
    i0: number,
    i1: number,
    i2: number
  ): [number, number, number] {
    const p1p0 = p1.subtract(p0);
    const p2p0 = p2.subtract(p0);
    const calculated = Vector3.Cross(p2p0, p1p0);
    if (Vector3.Dot(calculated, expectedNormal) < 0) {
      return [i0, i2, i1];
    }
    return [i0, i1, i2];
  }

  public selectFace(mesh: Mesh, faceId: number): boolean {
    const indices = mesh.getIndices();
    if (!indices || faceId < 0 || faceId * 3 + 2 >= indices.length) return false;
    this.host.selectMesh(mesh);
    this.host.selectedFaceId = faceId;
    this.highlightFace(mesh, faceId);
    const quad = this.host.facetSingleTriangleMode ? null : this.getQuadFaceInfo(mesh, faceId);
    const matInfo = getFacetMaterialInfo(mesh, faceId);
    if (this.host.selectedSubMeshId !== matInfo.subMeshIndex) {
      this.host.selectedSubMeshId = matInfo.subMeshIndex;
      this.host.events.onSelectionChanged?.(this.host.selectedNodes, this.host.selectedMesh, this.host.selectedSubMeshId);
    }
    this.host.events.onFaceSelected?.(faceId, !!quad);
    return true;
  }

  public setFacetSingleTriangleMode(enabled: boolean): void {
    this.host.facetSingleTriangleMode = !!enabled;
    if (this.host.selectedMesh && this.host.selectedFaceId !== null) {
      const indices = this.host.selectedMesh.getIndices();
      if (indices && this.host.selectedFaceId * 3 + 2 < indices.length) {
        this.highlightFace(this.host.selectedMesh, this.host.selectedFaceId);
        const quad = this.host.facetSingleTriangleMode
          ? null
          : this.getQuadFaceInfo(this.host.selectedMesh, this.host.selectedFaceId);
        this.host.events.onFaceSelected?.(this.host.selectedFaceId, !!quad);
      }
    }
  }

  /** @internal */
  public resolveTargetFacet(
    mesh: Mesh,
    faceId: number
  ): {
    faceIds: number[];
    isQuad: boolean;
    normal: Vector3;
    cornerPositions: Vector3[];
  } | null {
    const indices = mesh.getIndices();
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!indices || !positions || faceId < 0 || faceId * 3 + 2 >= indices.length) return null;

    const quad = this.host.facetSingleTriangleMode ? null : this.getQuadFaceInfo(mesh, faceId);
    if (quad) {
      return {
        faceIds: [...quad.faceIds],
        isQuad: true,
        normal: quad.normal.clone(),
        cornerPositions: quad.quadPositions.map((p) => p.clone()),
      };
    }

    const i0 = indices[faceId * 3];
    const i1 = indices[faceId * 3 + 1];
    const i2 = indices[faceId * 3 + 2];
    const p0 = new Vector3(positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]);
    const p1 = new Vector3(positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]);
    const p2 = new Vector3(positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]);
    const n = Vector3.Cross(p2.subtract(p0), p1.subtract(p0));
    const normal = n.lengthSquared() > 1e-12 ? n.normalize() : new Vector3(0, 1, 0);

    return {
      faceIds: [faceId],
      isQuad: false,
      normal,
      cornerPositions: [p0, p1, p2],
    };
  }

  private capturePreEditSubMeshContext(mesh: Mesh): {
    triMaterials: number[];
    slotMaterials: (Material | null)[];
    origTriCount: number;
  } | null {
    const isMultiMat = mesh.material instanceof MultiMaterial;
    const hasMultipleSubMeshes = !!(mesh.subMeshes && mesh.subMeshes.length > 1);
    if (!isMultiMat && !hasMultipleSubMeshes) {
      return null;
    }
    const indices = mesh.getIndices();
    return {
      triMaterials: getFaceTriangleMaterialIndices(mesh),
      slotMaterials: getMeshSlotMaterials(mesh),
      origTriCount: Math.floor((indices?.length || 0) / 3),
    };
  }

  private finalizeSubMeshesAfterTopologyEdit(
    mesh: Mesh,
    ctx: { triMaterials: number[]; slotMaterials: (Material | null)[]; origTriCount: number } | null,
    sourceMaterialIndex: number,
    deletedFaceIds?: Set<number>,
    explicitTriMaterials?: number[]
  ): Int32Array | null {
    if (!ctx) return null;
    const indices = mesh.getIndices();
    const newTriCount = Math.floor((indices?.length || 0) / 3);
    let nextTriMats: number[];

    if (explicitTriMaterials) {
      nextTriMats = explicitTriMaterials;
    } else if (deletedFaceIds && deletedFaceIds.size > 0) {
      nextTriMats = [];
      for (let t = 0; t < ctx.origTriCount; t++) {
        if (!deletedFaceIds.has(t)) {
          nextTriMats.push(ctx.triMaterials[t] ?? 0);
        }
      }
      while (nextTriMats.length < newTriCount) {
        nextTriMats.push(sourceMaterialIndex);
      }
    } else {
      nextTriMats = new Array<number>(newTriCount);
      for (let t = 0; t < newTriCount; t++) {
        nextTriMats[t] = t < ctx.origTriCount ? (ctx.triMaterials[t] ?? 0) : sourceMaterialIndex;
      }
    }

    const { faceIdMap } = rebuildMeshSubMeshes(mesh, nextTriMats, ctx.slotMaterials, true);
    if (this.host.selectedFaceId !== null && this.host.selectedFaceId >= 0 && this.host.selectedFaceId < faceIdMap.length) {
      this.host.selectedFaceId = faceIdMap[this.host.selectedFaceId];
      const matInfo = getFacetMaterialInfo(mesh, this.host.selectedFaceId);
      this.host.selectedSubMeshId = matInfo.subMeshIndex;
    }
    return faceIdMap;
  }

  /** @internal */
  public recordMeshSurfaceEdit(
    mesh: Mesh,
    actionName: string,
    beforeSnap: MeshSurfaceSnapshot,
    faceIdBefore: number | null,
    faceIdAfter: number | null
  ): void {
    ensureVertexAttributesMatchPositions(mesh, beforeSnap);
    const afterSnap = captureMeshSurfaceSnapshot(mesh);
    const applySurfaceState = (snap: MeshSurfaceSnapshot, targetFaceId: number | null) => {
      restoreMeshSurfaceSnapshot(mesh, snap);
      if (this.host.selectedMesh === mesh) {
        const indices = mesh.getIndices();
        const validFace = targetFaceId !== null && !!indices && targetFaceId >= 0 && targetFaceId * 3 + 2 < indices.length;
        this.host.selectedFaceId = validFace ? targetFaceId : null;
        if (validFace && targetFaceId !== null) {
          this.highlightFace(mesh, targetFaceId);
          const quad = this.host.facetSingleTriangleMode ? null : this.getQuadFaceInfo(mesh, targetFaceId);
          const matInfo = getFacetMaterialInfo(mesh, targetFaceId);
          this.host.selectedSubMeshId = matInfo.subMeshIndex;
          this.host.events.onFaceSelected?.(targetFaceId, !!quad);
        } else {
          if (this.host.facetHighlightMesh) {
            this.host.facetHighlightMesh.dispose();
            this.host.facetHighlightMesh = null;
          }
          this.host.selectedFaceIsQuad = false;
          this.host.events.onFaceSelected?.(null, false);
        }
      }
      this.host.events.onSelectionChanged?.(this.host.selectedNodes, this.host.selectedMesh, this.host.selectedSubMeshId);
      this.host.events.onSceneModified?.();
    };

    this.host.recordAction({
      name: actionName,
      undo: () => applySurfaceState(beforeSnap, faceIdBefore),
      redo: () => applySurfaceState(afterSnap, faceIdAfter),
    });
  }

  public findFaceId(
    mesh: Mesh,
    query: {
      faceId?: number;
      direction?: string;
      normal?: { x: number; y: number; z: number } | [number, number, number];
      point?: { x: number; y: number; z: number } | [number, number, number];
    }
  ): number | null {
    const indices = mesh.getIndices();
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!indices || !positions || indices.length < 3) return null;

    if (query.faceId !== undefined && query.faceId !== null) {
      const fid = Math.floor(Number(query.faceId));
      if (fid >= 0 && fid * 3 + 2 < indices.length) return fid;
    }

    mesh.computeWorldMatrix(true);
    const wm = mesh.getWorldMatrix();
    const triCount = Math.floor(indices.length / 3);

    // If query by point
    if (query.point) {
      const p = Array.isArray(query.point)
        ? new Vector3(query.point[0], query.point[1], query.point[2])
        : new Vector3(query.point.x, query.point.y, query.point.z);

      let closestFid = 0;
      let minDistSq = Infinity;

      for (let t = 0; t < triCount; t++) {
        const i0 = indices[t * 3];
        const i1 = indices[t * 3 + 1];
        const i2 = indices[t * 3 + 2];
        const p0 = Vector3.TransformCoordinates(
          new Vector3(positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]),
          wm
        );
        const p1 = Vector3.TransformCoordinates(
          new Vector3(positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]),
          wm
        );
        const p2 = Vector3.TransformCoordinates(
          new Vector3(positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]),
          wm
        );
        const centroid = p0.add(p1).add(p2).scale(1 / 3);
        const dSq = Vector3.DistanceSquared(centroid, p);
        if (dSq < minDistSq) {
          minDistSq = dSq;
          closestFid = t;
        }
      }
      return closestFid;
    }

    // Target normal resolution
    let targetNormal: Vector3 | null = null;
    if (query.normal) {
      targetNormal = Array.isArray(query.normal)
        ? new Vector3(query.normal[0], query.normal[1], query.normal[2]).normalize()
        : new Vector3(query.normal.x, query.normal.y, query.normal.z).normalize();
    } else if (query.direction) {
      const dir = String(query.direction).trim().toLowerCase();
      if (dir === 'top' || dir === '+y' || dir === 'up') targetNormal = new Vector3(0, 1, 0);
      else if (dir === 'bottom' || dir === '-y' || dir === 'down') targetNormal = new Vector3(0, -1, 0);
      else if (dir === 'front' || dir === '+z' || dir === 'forward' || dir === 'north') targetNormal = new Vector3(0, 0, 1);
      else if (dir === 'back' || dir === '-z' || dir === 'backward' || dir === 'south') targetNormal = new Vector3(0, 0, -1);
      else if (dir === 'right' || dir === '+x' || dir === 'east') targetNormal = new Vector3(1, 0, 0);
      else if (dir === 'left' || dir === '-x' || dir === 'west') targetNormal = new Vector3(-1, 0, 0);
    }

    if (!targetNormal) return 0; // Default to first face if unspecified

    let bestFid = 0;
    let bestScore = -Infinity;

    for (let t = 0; t < triCount; t++) {
      const i0 = indices[t * 3];
      const i1 = indices[t * 3 + 1];
      const i2 = indices[t * 3 + 2];
      const p0 = Vector3.TransformCoordinates(
        new Vector3(positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]),
        wm
      );
      const p1 = Vector3.TransformCoordinates(
        new Vector3(positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]),
        wm
      );
      const p2 = Vector3.TransformCoordinates(
        new Vector3(positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]),
        wm
      );

      const cross = Vector3.Cross(p2.subtract(p0), p1.subtract(p0));
      const len = cross.length();
      if (len < 1e-6) continue;
      const normal = cross.scale(1 / len);
      const centroid = p0.add(p1).add(p2).scale(1 / 3);

      const alignment = Vector3.Dot(normal, targetNormal);
      const distAlong = Vector3.Dot(centroid, targetNormal);
      const score = alignment * 1000 + distAlong;

      if (score > bestScore) {
        bestScore = score;
        bestFid = t;
      }
    }

    return bestFid;
  }

  public selectFaceByQuery(
    mesh: Mesh,
    query: {
      faceId?: number;
      direction?: string;
      normal?: { x: number; y: number; z: number } | [number, number, number];
      point?: { x: number; y: number; z: number } | [number, number, number];
    }
  ): number | null {
    const fid = this.findFaceId(mesh, query);
    if (fid !== null) {
      this.selectFace(mesh, fid);
      return fid;
    }
    return null;
  }

  public extrudeFacet(
    mesh: Mesh,
    faceQuery?: { faceId?: number; direction?: string; normal?: any; point?: any },
    distance: number = 0.5
  ): boolean {
    if (faceQuery) {
      const fid = this.selectFaceByQuery(mesh, faceQuery);
      if (fid === null) return false;
    } else if (this.host.selectedMesh !== mesh || this.host.selectedFaceId === null) {
      const fid = this.selectFaceByQuery(mesh, { direction: 'top' });
      if (fid === null) return false;
    }
    this.extrudeSelectedFacet(distance);
    return true;
  }

  public insetFacet(
    mesh: Mesh,
    faceQuery?: { faceId?: number; direction?: string; normal?: any; point?: any },
    insetAmount: number = 0.25,
    depth: number = 0.0
  ): boolean {
    if (faceQuery) {
      const fid = this.selectFaceByQuery(mesh, faceQuery);
      if (fid === null) return false;
    } else if (this.host.selectedMesh !== mesh || this.host.selectedFaceId === null) {
      const fid = this.selectFaceByQuery(mesh, { direction: 'top' });
      if (fid === null) return false;
    }
    this.insetSelectedFacet(insetAmount, depth);
    return true;
  }

  public arcFacet(
    mesh: Mesh,
    faceQuery?: { faceId?: number; direction?: string; normal?: any; point?: any },
    segments: number = 4,
    height: number = 0.5
  ): boolean {
    if (faceQuery) {
      const fid = this.selectFaceByQuery(mesh, faceQuery);
      if (fid === null) return false;
    } else if (this.host.selectedMesh !== mesh || this.host.selectedFaceId === null) {
      const fid = this.selectFaceByQuery(mesh, { direction: 'top' });
      if (fid === null) return false;
    }
    this.arcSelectedFacet(segments, height);
    return true;
  }

  public cutThroughFacet(
    mesh: Mesh,
    faceQuery?: { faceId?: number; direction?: string; normal?: any; point?: any },
    depth: number = 1.0
  ): boolean {
    if (faceQuery) {
      const fid = this.selectFaceByQuery(mesh, faceQuery);
      if (fid === null) return false;
    } else if (this.host.selectedMesh !== mesh || this.host.selectedFaceId === null) {
      const fid = this.selectFaceByQuery(mesh, { direction: 'front' });
      if (fid === null) return false;
    }
    this.cutThroughSelectedFacet(depth);
    return true;
  }

  public extrudeSelectedFacet(distance: number = 0.5): void {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face first.', 'warning');
      return;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    const preCtx = this.capturePreEditSubMeshContext(mesh);
    const srcMatIdx = getFacetMaterialInfo(mesh, faceId).materialIndex;
    const indices = Array.from(mesh.getIndices() || []);
    const positions = Array.from(mesh.getVerticesData(VertexBuffer.PositionKind) || []);
    const uvs = Array.from(mesh.getVerticesData(VertexBuffer.UVKind) || []);
    const quad = this.host.facetSingleTriangleMode ? null : this.getQuadFaceInfo(mesh, faceId);

    if (quad) {
      const [V0, V1, V2, V3] = quad.quadPositions;
      const [idx0, idx1, idx2, idx3] = quad.quadIndices;
      const [fA, fB] = quad.faceIds;
      const normal = quad.normal;
      const offset = normal.scale(distance);

      const q0 = V0.add(offset);
      const q1 = V1.add(offset);
      const q2 = V2.add(offset);
      const q3 = V3.add(offset);

      const v0 = positions.length / 3;
      positions.push(q0.x, q0.y, q0.z);
      const v1 = positions.length / 3;
      positions.push(q1.x, q1.y, q1.z);
      const v2 = positions.length / 3;
      positions.push(q2.x, q2.y, q2.z);
      const v3 = positions.length / 3;
      positions.push(q3.x, q3.y, q3.z);

      if (uvs.length > 0 && quad.quadUVs) {
        const [u0, u1, u2, u3] = quad.quadUVs;
        uvs.push(u0.x, u0.y, u1.x, u1.y, u2.x, u2.y, u3.x, u3.y);
      }

      // Update top quad face (2 triangles)
      const topTri1 = this.orientTriangle(q0, q1, q2, normal, v0, v1, v2);
      const topTri2 = this.orientTriangle(q0, q2, q3, normal, v0, v2, v3);
      indices[fA * 3] = topTri1[0];
      indices[fA * 3 + 1] = topTri1[1];
      indices[fA * 3 + 2] = topTri1[2];

      indices[fB * 3] = topTri2[0];
      indices[fB * 3 + 1] = topTri2[1];
      indices[fB * 3 + 2] = topTri2[2];

      // 4 side quads (8 triangles)
      const nSide0 = Vector3.Cross(normal, V1.subtract(V0)).normalize();
      const nSide1 = Vector3.Cross(normal, V2.subtract(V1)).normalize();
      const nSide2 = Vector3.Cross(normal, V3.subtract(V2)).normalize();
      const nSide3 = Vector3.Cross(normal, V0.subtract(V3)).normalize();

      const side0A = this.orientTriangle(V0, V1, q1, nSide0, idx0, idx1, v1);
      const side0B = this.orientTriangle(V0, q1, q0, nSide0, idx0, v1, v0);
      const side1A = this.orientTriangle(V1, V2, q2, nSide1, idx1, idx2, v2);
      const side1B = this.orientTriangle(V1, q2, q1, nSide1, idx1, v2, v1);
      const side2A = this.orientTriangle(V2, V3, q3, nSide2, idx2, idx3, v3);
      const side2B = this.orientTriangle(V2, q3, q2, nSide2, idx2, v3, v2);
      const side3A = this.orientTriangle(V3, V0, q0, nSide3, idx3, idx0, v0);
      const side3B = this.orientTriangle(V3, q0, q3, nSide3, idx3, v0, v3);

      indices.push(
        ...side0A, ...side0B,
        ...side1A, ...side1B,
        ...side2A, ...side2B,
        ...side3A, ...side3B
      );

      extendVertexAttributes(mesh, [idx0, idx1, idx2, idx3]);
      mesh.setVerticesData(VertexBuffer.PositionKind, positions);
      mesh.setIndices(indices);
      if (uvs.length > 0) mesh.setVerticesData(VertexBuffer.UVKind, uvs);

      const normals: number[] = [];
      VertexData.ComputeNormals(positions, indices, normals);
      mesh.setVerticesData(VertexBuffer.NormalKind, normals);
      mesh.refreshBoundingInfo();

      this.finalizeSubMeshesAfterTopologyEdit(mesh, preCtx, srcMatIdx);
      const nextFaceId = this.host.selectedFaceId ?? fA;
      this.recordMeshSurfaceEdit(mesh, `Extrude Quad Face (${distance})`, beforeSnap, faceId, nextFaceId);
      this.highlightFace(mesh, nextFaceId);
      this.host.events.onSceneModified?.();
      this.host.events.onToast?.(`Extruded Quad Face by ${distance}!`, 'success');
      return;
    }

    if (faceId * 3 + 2 >= indices.length) return;

    const i0 = indices[faceId * 3];
    const i1 = indices[faceId * 3 + 1];
    const i2 = indices[faceId * 3 + 2];

    const p0 = new Vector3(positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]);
    const p1 = new Vector3(positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]);
    const p2 = new Vector3(positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]);

    // Face normal
    const normal = Vector3.Cross(p2.subtract(p0), p1.subtract(p0)).normalize();
    const offset = normal.scale(distance);

    const n0 = p0.add(offset);
    const n1 = p1.add(offset);
    const n2 = p2.add(offset);

    const newV0 = positions.length / 3;
    positions.push(n0.x, n0.y, n0.z);
    const newV1 = positions.length / 3;
    positions.push(n1.x, n1.y, n1.z);
    const newV2 = positions.length / 3;
    positions.push(n2.x, n2.y, n2.z);

    if (uvs.length > 0) {
      uvs.push(uvs[i0 * 2] ?? 0, uvs[i0 * 2 + 1] ?? 0);
      uvs.push(uvs[i1 * 2] ?? 0, uvs[i1 * 2 + 1] ?? 0);
      uvs.push(uvs[i2 * 2] ?? 0, uvs[i2 * 2 + 1] ?? 0);
    }

    // Update top face
    const topTri = this.orientTriangle(n0, n1, n2, normal, newV0, newV1, newV2);
    indices[faceId * 3] = topTri[0];
    indices[faceId * 3 + 1] = topTri[1];
    indices[faceId * 3 + 2] = topTri[2];

    // Create side quads (2 triangles each)
    const nSide0 = Vector3.Cross(normal, p1.subtract(p0)).normalize();
    const nSide1 = Vector3.Cross(normal, p2.subtract(p1)).normalize();
    const nSide2 = Vector3.Cross(normal, p0.subtract(p2)).normalize();

    const s0A = this.orientTriangle(p0, p1, n1, nSide0, i0, i1, newV1);
    const s0B = this.orientTriangle(p0, n1, n0, nSide0, i0, newV1, newV0);
    const s1A = this.orientTriangle(p1, p2, n2, nSide1, i1, i2, newV2);
    const s1B = this.orientTriangle(p1, n2, n1, nSide1, i1, newV2, newV1);
    const s2A = this.orientTriangle(p2, p0, n0, nSide2, i2, i0, newV0);
    const s2B = this.orientTriangle(p2, n0, n2, nSide2, i2, newV0, newV2);

    indices.push(...s0A, ...s0B, ...s1A, ...s1B, ...s2A, ...s2B);

    extendVertexAttributes(mesh, [i0, i1, i2]);
    mesh.setVerticesData(VertexBuffer.PositionKind, positions);
    mesh.setIndices(indices);
    if (uvs.length > 0) mesh.setVerticesData(VertexBuffer.UVKind, uvs);

    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    mesh.setVerticesData(VertexBuffer.NormalKind, normals);
    mesh.refreshBoundingInfo();

    this.finalizeSubMeshesAfterTopologyEdit(mesh, preCtx, srcMatIdx);
    const nextFaceId = this.host.selectedFaceId ?? faceId;
    this.recordMeshSurfaceEdit(mesh, `Extrude Face (${distance})`, beforeSnap, faceId, nextFaceId);
    this.highlightFace(mesh, nextFaceId);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Extruded face by ${distance}!`, 'success');
  }

  public insetSelectedFacet(insetAmount: number = 0.25, depth: number = 0.0, actionLabel?: string): void {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face to inset.', 'warning');
      return;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    const preCtx = this.capturePreEditSubMeshContext(mesh);
    const srcMatIdx = getFacetMaterialInfo(mesh, faceId).materialIndex;
    const indices = Array.from(mesh.getIndices() || []);
    const positions = Array.from(mesh.getVerticesData(VertexBuffer.PositionKind) || []);
    const uvs = Array.from(mesh.getVerticesData(VertexBuffer.UVKind) || []);

    const quad = this.host.facetSingleTriangleMode ? null : this.getQuadFaceInfo(mesh, faceId);

    if (quad) {
      const [V0, V1, V2, V3] = quad.quadPositions;
      const [idx0, idx1, idx2, idx3] = quad.quadIndices;
      const [fA, fB] = quad.faceIds;
      const centroid = quad.centroid;
      const normal = quad.normal;

      let ratio = insetAmount;
      if (ratio > 1) {
        const avgDist =
          (Vector3.Distance(V0, centroid) +
            Vector3.Distance(V1, centroid) +
            Vector3.Distance(V2, centroid) +
            Vector3.Distance(V3, centroid)) /
          4;
        ratio = Math.min(insetAmount / Math.max(avgDist, 0.001), 0.85);
      }
      ratio = Math.min(Math.max(ratio, 0.05), 0.95);

      const q0 = V0.add(centroid.subtract(V0).scale(ratio)).add(normal.scale(depth));
      const q1 = V1.add(centroid.subtract(V1).scale(ratio)).add(normal.scale(depth));
      const q2 = V2.add(centroid.subtract(V2).scale(ratio)).add(normal.scale(depth));
      const q3 = V3.add(centroid.subtract(V3).scale(ratio)).add(normal.scale(depth));

      const v0 = positions.length / 3;
      positions.push(q0.x, q0.y, q0.z);
      const v1 = positions.length / 3;
      positions.push(q1.x, q1.y, q1.z);
      const v2 = positions.length / 3;
      positions.push(q2.x, q2.y, q2.z);
      const v3 = positions.length / 3;
      positions.push(q3.x, q3.y, q3.z);

      if (uvs.length > 0 && quad.quadUVs) {
        const [u0, u1, u2, u3] = quad.quadUVs;
        const cu = (u0.x + u1.x + u2.x + u3.x) / 4;
        const cv = (u0.y + u1.y + u2.y + u3.y) / 4;
        uvs.push(u0.x + (cu - u0.x) * ratio, u0.y + (cv - u0.y) * ratio);
        uvs.push(u1.x + (cu - u1.x) * ratio, u1.y + (cv - u1.y) * ratio);
        uvs.push(u2.x + (cu - u2.x) * ratio, u2.y + (cv - u2.y) * ratio);
        uvs.push(u3.x + (cu - u3.x) * ratio, u3.y + (cv - u3.y) * ratio);
      }

      // Replace original 2 triangles with inner quad (2 triangles)
      const inTri1 = this.orientTriangle(q0, q1, q2, normal, v0, v1, v2);
      const inTri2 = this.orientTriangle(q0, q2, q3, normal, v0, v2, v3);
      indices[fA * 3] = inTri1[0];
      indices[fA * 3 + 1] = inTri1[1];
      indices[fA * 3 + 2] = inTri1[2];

      indices[fB * 3] = inTri2[0];
      indices[fB * 3 + 1] = inTri2[1];
      indices[fB * 3 + 2] = inTri2[2];

      // Add 4 quad skirts around perimeter (8 triangles)
      const skirt0A = this.orientTriangle(V0, q0, q1, normal, idx0, v0, v1);
      const skirt0B = this.orientTriangle(V0, q1, V1, normal, idx0, v1, idx1);
      const skirt1A = this.orientTriangle(V1, q1, q2, normal, idx1, v1, v2);
      const skirt1B = this.orientTriangle(V1, q2, V2, normal, idx1, v2, idx2);
      const skirt2A = this.orientTriangle(V2, q2, q3, normal, idx2, v2, v3);
      const skirt2B = this.orientTriangle(V2, q3, V3, normal, idx2, v3, idx3);
      const skirt3A = this.orientTriangle(V3, q3, q0, normal, idx3, v3, v0);
      const skirt3B = this.orientTriangle(V3, q0, V0, normal, idx3, v0, idx0);

      indices.push(
        ...skirt0A, ...skirt0B,
        ...skirt1A, ...skirt1B,
        ...skirt2A, ...skirt2B,
        ...skirt3A, ...skirt3B
      );

      mesh.setVerticesData(VertexBuffer.PositionKind, positions);
      mesh.setIndices(indices);
      if (uvs.length > 0) mesh.setVerticesData(VertexBuffer.UVKind, uvs);

      const normals: number[] = [];
      VertexData.ComputeNormals(positions, indices, normals);
      mesh.setVerticesData(VertexBuffer.NormalKind, normals);
      mesh.refreshBoundingInfo();

      this.finalizeSubMeshesAfterTopologyEdit(mesh, preCtx, srcMatIdx);
      const nextFaceId = this.host.selectedFaceId ?? fA;
      this.recordMeshSurfaceEdit(mesh, actionLabel || `Inset Quad Face (${ratio.toFixed(2)})`, beforeSnap, faceId, nextFaceId);
      this.highlightFace(mesh, nextFaceId);
      this.host.events.onSceneModified?.();
      this.host.events.onToast?.(`Inset Quad Face #${fA} & #${fB} (factor ${ratio.toFixed(2)})!`, 'success');
      return;
    }

    if (faceId * 3 + 2 >= indices.length) return;

    const i0 = indices[faceId * 3];
    const i1 = indices[faceId * 3 + 1];
    const i2 = indices[faceId * 3 + 2];

    const p0 = new Vector3(positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]);
    const p1 = new Vector3(positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]);
    const p2 = new Vector3(positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]);

    const centroid = p0.add(p1).add(p2).scale(1 / 3);
    const normal = Vector3.Cross(p2.subtract(p0), p1.subtract(p0)).normalize();

    let ratio = insetAmount;
    if (ratio > 1) {
      const avgDist =
        (Vector3.Distance(p0, centroid) + Vector3.Distance(p1, centroid) + Vector3.Distance(p2, centroid)) / 3;
      ratio = Math.min(insetAmount / Math.max(avgDist, 0.001), 0.85);
    }
    ratio = Math.min(Math.max(ratio, 0.05), 0.95);

    const q0 = p0.add(centroid.subtract(p0).scale(ratio)).add(normal.scale(depth));
    const q1 = p1.add(centroid.subtract(p1).scale(ratio)).add(normal.scale(depth));
    const q2 = p2.add(centroid.subtract(p2).scale(ratio)).add(normal.scale(depth));

    const v0 = positions.length / 3;
    positions.push(q0.x, q0.y, q0.z);
    const v1 = positions.length / 3;
    positions.push(q1.x, q1.y, q1.z);
    const v2 = positions.length / 3;
    positions.push(q2.x, q2.y, q2.z);

    if (uvs.length > 0) {
      const u0 = uvs[i0 * 2] ?? 0;
      const v_0 = uvs[i0 * 2 + 1] ?? 0;
      const u1 = uvs[i1 * 2] ?? 0;
      const v_1 = uvs[i1 * 2 + 1] ?? 0;
      const u2 = uvs[i2 * 2] ?? 0;
      const v_2 = uvs[i2 * 2 + 1] ?? 0;
      const cu = (u0 + u1 + u2) / 3;
      const cv = (v_0 + v_1 + v_2) / 3;
      uvs.push(u0 + (cu - u0) * ratio, v_0 + (cv - v_0) * ratio);
      uvs.push(u1 + (cu - u1) * ratio, v_1 + (cv - v_1) * ratio);
      uvs.push(u2 + (cu - u2) * ratio, v_2 + (cv - v_2) * ratio);
    }

    // Replace original face with inset face
    const inTri = this.orientTriangle(q0, q1, q2, normal, v0, v1, v2);
    indices[faceId * 3] = inTri[0];
    indices[faceId * 3 + 1] = inTri[1];
    indices[faceId * 3 + 2] = inTri[2];

    // Perimeter connecting quads
    const s0A = this.orientTriangle(p0, q0, q1, normal, i0, v0, v1);
    const s0B = this.orientTriangle(p0, q1, p1, normal, i0, v1, i1);
    const s1A = this.orientTriangle(p1, q1, q2, normal, i1, v1, v2);
    const s1B = this.orientTriangle(p1, q2, p2, normal, i1, v2, i2);
    const s2A = this.orientTriangle(p2, q2, q0, normal, i2, v2, v0);
    const s2B = this.orientTriangle(p2, q0, p0, normal, i2, v0, i0);

    indices.push(...s0A, ...s0B, ...s1A, ...s1B, ...s2A, ...s2B);

    mesh.setVerticesData(VertexBuffer.PositionKind, positions);
    mesh.setIndices(indices);
    if (uvs.length > 0) mesh.setVerticesData(VertexBuffer.UVKind, uvs);

    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    mesh.setVerticesData(VertexBuffer.NormalKind, normals);
    mesh.refreshBoundingInfo();

    this.finalizeSubMeshesAfterTopologyEdit(mesh, preCtx, srcMatIdx);
    const nextFaceId = this.host.selectedFaceId ?? faceId;
    this.recordMeshSurfaceEdit(mesh, actionLabel || `Inset Face (${ratio.toFixed(2)})`, beforeSnap, faceId, nextFaceId);
    this.highlightFace(mesh, nextFaceId);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Inset face #${faceId} (factor ${ratio.toFixed(2)})!`, 'success');
  }

  public subdivideSelectedFacet(): void {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      if (this.host.selectedMesh) {
        this.subdivideMesh(this.host.selectedMesh);
        return;
      }
      this.host.events.onToast?.('Please pick a face or select a mesh to subdivide.', 'warning');
      return;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    const preCtx = this.capturePreEditSubMeshContext(mesh);
    const srcMatIdx = getFacetMaterialInfo(mesh, faceId).materialIndex;
    const indices = Array.from(mesh.getIndices() || []);
    const positions = Array.from(mesh.getVerticesData(VertexBuffer.PositionKind) || []);
    const uvs = Array.from(mesh.getVerticesData(VertexBuffer.UVKind) || []);

    if (faceId * 3 + 2 >= indices.length) return;

    const i0 = indices[faceId * 3];
    const i1 = indices[faceId * 3 + 1];
    const i2 = indices[faceId * 3 + 2];

    const p0 = new Vector3(positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]);
    const p1 = new Vector3(positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]);
    const p2 = new Vector3(positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]);

    const m01 = p0.add(p1).scale(0.5);
    const m12 = p1.add(p2).scale(0.5);
    const m20 = p2.add(p0).scale(0.5);

    const v01 = positions.length / 3;
    positions.push(m01.x, m01.y, m01.z);
    const v12 = positions.length / 3;
    positions.push(m12.x, m12.y, m12.z);
    const v20 = positions.length / 3;
    positions.push(m20.x, m20.y, m20.z);

    if (uvs.length > 0) {
      const u0 = uvs[i0 * 2] ?? 0;
      const v_0 = uvs[i0 * 2 + 1] ?? 0;
      const u1 = uvs[i1 * 2] ?? 0;
      const v_1 = uvs[i1 * 2 + 1] ?? 0;
      const u2 = uvs[i2 * 2] ?? 0;
      const v_2 = uvs[i2 * 2 + 1] ?? 0;
      uvs.push((u0 + u1) * 0.5, (v_0 + v_1) * 0.5);
      uvs.push((u1 + u2) * 0.5, (v_1 + v_2) * 0.5);
      uvs.push((u2 + u0) * 0.5, (v_2 + v_0) * 0.5);
    }

    // Replace original face with corner triangle
    indices[faceId * 3] = i0;
    indices[faceId * 3 + 1] = v01;
    indices[faceId * 3 + 2] = v20;

    // Remaining 3 subtriangles
    indices.push(v01, i1, v12);
    indices.push(v20, v12, i2);
    indices.push(v01, v12, v20);

    mesh.setVerticesData(VertexBuffer.PositionKind, positions);
    mesh.setIndices(indices);
    if (uvs.length > 0) mesh.setVerticesData(VertexBuffer.UVKind, uvs);

    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    mesh.setVerticesData(VertexBuffer.NormalKind, normals);
    mesh.refreshBoundingInfo();

    this.finalizeSubMeshesAfterTopologyEdit(mesh, preCtx, srcMatIdx);
    const nextFaceId = this.host.selectedFaceId ?? faceId;
    this.recordMeshSurfaceEdit(mesh, `Subdivide Face #${faceId}`, beforeSnap, faceId, nextFaceId);
    this.highlightFace(mesh, nextFaceId);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Subdivided face #${faceId} into 4 facets!`, 'success');
  }

  public subdivideMesh(targetMesh?: Mesh): void {
    const mesh = targetMesh || this.host.selectedMesh;
    if (!mesh) {
      this.host.events.onToast?.('Please select a mesh to subdivide.', 'warning');
      return;
    }
    const faceIdBefore = this.host.selectedMesh === mesh ? this.host.selectedFaceId : null;
    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    const indices = Array.from(mesh.getIndices() || []);
    const positions = Array.from(mesh.getVerticesData(VertexBuffer.PositionKind) || []);
    const uvs = Array.from(mesh.getVerticesData(VertexBuffer.UVKind) || []);

    const edgeMap = new Map<string, number>();
    const getOrAddMidpoint = (a: number, b: number): number => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (edgeMap.has(key)) return edgeMap.get(key)!;
      const midIdx = positions.length / 3;
      const mx = (positions[a * 3] + positions[b * 3]) * 0.5;
      const my = (positions[a * 3 + 1] + positions[b * 3 + 1]) * 0.5;
      const mz = (positions[a * 3 + 2] + positions[b * 3 + 2]) * 0.5;
      positions.push(mx, my, mz);
      if (uvs.length > 0) {
        uvs.push(
          ((uvs[a * 2] ?? 0) + (uvs[b * 2] ?? 0)) * 0.5,
          ((uvs[a * 2 + 1] ?? 0) + (uvs[b * 2 + 1] ?? 0)) * 0.5
        );
      }
      edgeMap.set(key, midIdx);
      return midIdx;
    };

    const newIndices: number[] = [];
    const triCount = Math.floor(indices.length / 3);
    for (let t = 0; t < triCount; t++) {
      const i0 = indices[t * 3];
      const i1 = indices[t * 3 + 1];
      const i2 = indices[t * 3 + 2];

      const m01 = getOrAddMidpoint(i0, i1);
      const m12 = getOrAddMidpoint(i1, i2);
      const m20 = getOrAddMidpoint(i2, i0);

      newIndices.push(i0, m01, m20);
      newIndices.push(m01, i1, m12);
      newIndices.push(m20, m12, i2);
      newIndices.push(m01, m12, m20);
    }

    mesh.setVerticesData(VertexBuffer.PositionKind, positions);
    mesh.setIndices(newIndices);
    if (uvs.length > 0) mesh.setVerticesData(VertexBuffer.UVKind, uvs);

    // If mesh has multiple submeshes (MultiMaterial), scale their index ranges proportionally
    if (mesh.subMeshes && mesh.subMeshes.length > 1) {
      const oldSubMeshes = mesh.subMeshes.slice();
      mesh.subMeshes = [];
      const totalVerts = positions.length / 3;
      for (const sm of oldSubMeshes) {
        new SubMesh(
          sm.materialIndex,
          0,
          totalVerts,
          sm.indexStart * 4,
          sm.indexCount * 4,
          mesh
        );
      }
    }

    const normals: number[] = [];
    VertexData.ComputeNormals(positions, newIndices, normals);
    mesh.setVerticesData(VertexBuffer.NormalKind, normals);
    mesh.refreshBoundingInfo();

    if (this.host.selectedFaceId !== null) {
      this.host.selectedFaceId = null;
      if (this.host.facetHighlightMesh) {
        this.host.facetHighlightMesh.dispose();
        this.host.facetHighlightMesh = null;
      }
      this.host.events.onFaceSelected?.(null);
    }

    this.recordMeshSurfaceEdit(mesh, `Subdivide Mesh "${mesh.name}"`, beforeSnap, faceIdBefore, null);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Subdivided "${mesh.name}" (${triCount * 4} triangles)!`, 'success');
  }

  public subDSmoothMeshOrFacet(iterations: number = 1, targetMesh?: Mesh): void {
    const mesh = targetMesh || this.host.selectedMesh;
    if (!mesh) {
      this.host.events.onToast?.('Please select a mesh to apply Sub-D smoothing.', 'warning');
      return;
    }
    this.host.selectMesh(mesh);

    const faceIdBefore = this.host.selectedFaceId;
    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    const clampedIterations = Math.min(3, Math.max(1, Math.round(iterations)));
    const result = subdivideCatmullClarkMesh(mesh, clampedIterations, true);

    if (this.host.selectedFaceId !== null) {
      this.host.selectedFaceId = null;
      if (this.host.facetHighlightMesh) {
        this.host.facetHighlightMesh.dispose();
        this.host.facetHighlightMesh = null;
      }
      this.host.events.onFaceSelected?.(null);
    }

    this.recordMeshSurfaceEdit(mesh, `Sub-D Smooth "${mesh.name}" (${clampedIterations}x)`, beforeSnap, faceIdBefore, null);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(
      `Applied Catmull-Clark Sub-D smoothing (${clampedIterations}x, ${result.vertexCount} verts) to "${mesh.name}"!`,
      'success'
    );
  }

  public solidifyMeshOrFacet(thickness: number = 0.2, selectedOnly: boolean = false, targetMesh?: Mesh): void {
    const mesh = targetMesh || this.host.selectedMesh;
    if (!mesh) {
      this.host.events.onToast?.('Please select a mesh to solidify.', 'warning');
      return;
    }
    this.host.selectMesh(mesh);
    const faceIdBefore = this.host.selectedFaceId;
    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    const indices = Array.from(mesh.getIndices() || []);
    const positions = Array.from(mesh.getVerticesData(VertexBuffer.PositionKind) || []);
    const uvs = Array.from(mesh.getVerticesData(VertexBuffer.UVKind) || []);

    // If selected face only
    if (selectedOnly && this.host.selectedFaceId !== null && this.host.selectedFaceId * 3 + 2 < indices.length) {
      const faceId = this.host.selectedFaceId;
      const preCtx = this.capturePreEditSubMeshContext(mesh);
      const srcMatIdx = getFacetMaterialInfo(mesh, faceId).materialIndex;
      const i0 = indices[faceId * 3];
      const i1 = indices[faceId * 3 + 1];
      const i2 = indices[faceId * 3 + 2];

      const p0 = new Vector3(positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]);
      const p1 = new Vector3(positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]);
      const p2 = new Vector3(positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]);

      const normal = Vector3.Cross(p2.subtract(p0), p1.subtract(p0)).normalize();
      const offset = normal.scale(-thickness);

      const q0 = p0.add(offset);
      const q1 = p1.add(offset);
      const q2 = p2.add(offset);

      const v0 = positions.length / 3;
      positions.push(q0.x, q0.y, q0.z);
      const v1 = positions.length / 3;
      positions.push(q1.x, q1.y, q1.z);
      const v2 = positions.length / 3;
      positions.push(q2.x, q2.y, q2.z);

      if (uvs.length > 0) {
        uvs.push(uvs[i0 * 2] ?? 0, uvs[i0 * 2 + 1] ?? 0);
        uvs.push(uvs[i1 * 2] ?? 0, uvs[i1 * 2 + 1] ?? 0);
        uvs.push(uvs[i2 * 2] ?? 0, uvs[i2 * 2 + 1] ?? 0);
      }

      // Back face (reverse winding)
      indices.push(v0, v2, v1);

      // Side quads
      indices.push(i0, i1, v1, i0, v1, v0);
      indices.push(i1, i2, v2, i1, v2, v1);
      indices.push(i2, i0, v0, i2, v0, v2);

      mesh.setVerticesData(VertexBuffer.PositionKind, positions);
      mesh.setIndices(indices);
      if (uvs.length > 0) mesh.setVerticesData(VertexBuffer.UVKind, uvs);

      const normals: number[] = [];
      VertexData.ComputeNormals(positions, indices, normals);
      mesh.setVerticesData(VertexBuffer.NormalKind, normals);
      mesh.refreshBoundingInfo();

      this.finalizeSubMeshesAfterTopologyEdit(mesh, preCtx, srcMatIdx);
      const nextFaceId = this.host.selectedFaceId ?? faceId;
      this.recordMeshSurfaceEdit(mesh, `Solidify Face #${faceId}`, beforeSnap, faceId, nextFaceId);
      this.highlightFace(mesh, nextFaceId);
      this.host.events.onSceneModified?.();
      this.host.events.onToast?.(`Solidified face #${faceId} (thickness: ${thickness})!`, 'success');
      return;
    }

    // Solidify entire mesh
    const preCtx = this.capturePreEditSubMeshContext(mesh);
    const origVertCount = positions.length / 3;
    const normalsOrig: number[] = [];
    VertexData.ComputeNormals(positions, indices, normalsOrig);

    for (let v = 0; v < origVertCount; v++) {
      const nx = normalsOrig[v * 3] || 0;
      const ny = normalsOrig[v * 3 + 1] || 0;
      const nz = normalsOrig[v * 3 + 2] || 0;
      positions.push(
        positions[v * 3] - nx * thickness,
        positions[v * 3 + 1] - ny * thickness,
        positions[v * 3 + 2] - nz * thickness
      );
      if (uvs.length > 0) {
        uvs.push(uvs[v * 2] ?? 0, uvs[v * 2 + 1] ?? 0);
      }
    }

    const origTriCount = Math.floor(indices.length / 3);
    const explicitTriMats: number[] | undefined = preCtx ? [...preCtx.triMaterials] : undefined;
    for (let t = 0; t < origTriCount; t++) {
      const i0 = indices[t * 3];
      const i1 = indices[t * 3 + 1];
      const i2 = indices[t * 3 + 2];
      indices.push(i0 + origVertCount, i2 + origVertCount, i1 + origVertCount);
      if (explicitTriMats) {
        explicitTriMats.push(preCtx!.triMaterials[t] ?? 0);
      }
    }

    const edgeCounts = new Map<string, { count: number; a: number; b: number; tri: number }>();
    for (let t = 0; t < origTriCount; t++) {
      const tri = [indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]];
      for (let e = 0; e < 3; e++) {
        const a = tri[e];
        const b = tri[(e + 1) % 3];
        const key = a < b ? `${a}_${b}` : `${b}_${a}`;
        const cur = edgeCounts.get(key);
        if (cur) cur.count++;
        else edgeCounts.set(key, { count: 1, a, b, tri: t });
      }
    }

    for (const [, val] of edgeCounts) {
      if (val.count === 1) {
        const a = val.a;
        const b = val.b;
        const aInner = a + origVertCount;
        const bInner = b + origVertCount;
        indices.push(a, b, bInner, a, bInner, aInner);
        if (explicitTriMats) {
          const borderMat = preCtx!.triMaterials[val.tri] ?? 0;
          explicitTriMats.push(borderMat, borderMat);
        }
      }
    }

    mesh.setVerticesData(VertexBuffer.PositionKind, positions);
    mesh.setIndices(indices);
    if (uvs.length > 0) mesh.setVerticesData(VertexBuffer.UVKind, uvs);

    const newNormals: number[] = [];
    VertexData.ComputeNormals(positions, indices, newNormals);
    mesh.setVerticesData(VertexBuffer.NormalKind, newNormals);
    mesh.refreshBoundingInfo();

    this.finalizeSubMeshesAfterTopologyEdit(mesh, preCtx, 0, undefined, explicitTriMats);
    this.recordMeshSurfaceEdit(mesh, `Solidify "${mesh.name}"`, beforeSnap, faceIdBefore, this.host.selectedFaceId);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Solidified "${mesh.name}" with thickness ${thickness}!`, 'success');
  }

  public bevelSelectedFacet(width: number = 0.15): void {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face to bevel.', 'warning');
      return;
    }
    this.insetSelectedFacet(width, width * 0.4, `Bevel Face (${width})`);
    this.host.events.onToast?.(`Beveled face #${this.host.selectedFaceId}!`, 'success');
  }

  public arcSelectedFacet(segments: number = 4, height: number = 0.5): void {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face to arc.', 'warning');
      return;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    const preCtx = this.capturePreEditSubMeshContext(mesh);
    const srcMatIdx = getFacetMaterialInfo(mesh, faceId).materialIndex;
    const indices = Array.from(mesh.getIndices() || []);
    const positions = Array.from(mesh.getVerticesData(VertexBuffer.PositionKind) || []);
    const uvs = Array.from(mesh.getVerticesData(VertexBuffer.UVKind) || []);

    if (faceId * 3 + 2 >= indices.length) return;

    const prevI0 = indices[faceId * 3];
    const prevI1 = indices[faceId * 3 + 1];
    const prevI2 = indices[faceId * 3 + 2];

    const p0 = new Vector3(positions[prevI0 * 3], positions[prevI0 * 3 + 1], positions[prevI0 * 3 + 2]);
    const p1 = new Vector3(positions[prevI1 * 3], positions[prevI1 * 3 + 1], positions[prevI1 * 3 + 2]);
    const p2 = new Vector3(positions[prevI2 * 3], positions[prevI2 * 3 + 1], positions[prevI2 * 3 + 2]);

    const normal = Vector3.Cross(p2.subtract(p0), p1.subtract(p0)).normalize();
    const tangent = p1.subtract(p0).normalize();

    const segs = Math.max(2, Math.min(segments, 16));
    let lastV0 = prevI0;
    let lastV1 = prevI1;
    let lastV2 = prevI2;

    for (let s = 1; s <= segs; s++) {
      const t = s / segs;
      const angle = t * Math.PI;
      const arcH = Math.sin(angle) * height;
      const arcAdvance = (1 - Math.cos(angle)) * height * 0.75;
      const offset = normal.scale(arcH).add(tangent.scale(arcAdvance));

      const q0 = p0.add(offset);
      const q1 = p1.add(offset);
      const q2 = p2.add(offset);

      const v0 = positions.length / 3;
      positions.push(q0.x, q0.y, q0.z);
      const v1 = positions.length / 3;
      positions.push(q1.x, q1.y, q1.z);
      const v2 = positions.length / 3;
      positions.push(q2.x, q2.y, q2.z);

      if (uvs.length > 0) {
        uvs.push(uvs[prevI0 * 2] ?? 0, uvs[prevI0 * 2 + 1] ?? 0);
        uvs.push(uvs[prevI1 * 2] ?? 0, uvs[prevI1 * 2 + 1] ?? 0);
        uvs.push(uvs[prevI2 * 2] ?? 0, uvs[prevI2 * 2 + 1] ?? 0);
      }

      // Connecting side quads
      indices.push(lastV0, v0, v1, lastV0, v1, lastV1);
      indices.push(lastV1, v1, v2, lastV1, v2, lastV2);
      indices.push(lastV2, v2, v0, lastV2, v0, lastV0);

      lastV0 = v0;
      lastV1 = v1;
      lastV2 = v2;
    }

    // Replace original cap with end cap
    indices[faceId * 3] = lastV0;
    indices[faceId * 3 + 1] = lastV1;
    indices[faceId * 3 + 2] = lastV2;

    mesh.setVerticesData(VertexBuffer.PositionKind, positions);
    mesh.setIndices(indices);
    if (uvs.length > 0) mesh.setVerticesData(VertexBuffer.UVKind, uvs);

    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    mesh.setVerticesData(VertexBuffer.NormalKind, normals);
    mesh.refreshBoundingInfo();

    this.finalizeSubMeshesAfterTopologyEdit(mesh, preCtx, srcMatIdx);
    const nextFaceId = this.host.selectedFaceId ?? faceId;
    this.recordMeshSurfaceEdit(mesh, `Arc Face (${segs} segments)`, beforeSnap, faceId, nextFaceId);
    this.highlightFace(mesh, nextFaceId);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Created segmented arch (${segs} segments)!`, 'success');
  }

  public knifeSplitFacet(actionLabel?: string): void {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face to knife split.', 'warning');
      return;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    const preCtx = this.capturePreEditSubMeshContext(mesh);
    const srcMatIdx = getFacetMaterialInfo(mesh, faceId).materialIndex;
    const indices = Array.from(mesh.getIndices() || []);
    const positions = Array.from(mesh.getVerticesData(VertexBuffer.PositionKind) || []);
    const uvs = Array.from(mesh.getVerticesData(VertexBuffer.UVKind) || []);
    const vertexAttributes = new Map<
      string,
      { buffer: VertexBuffer; stride: number; values: number[] }
    >();
    const originalVertexCount = Math.floor(positions.length / 3);
    for (const kind of mesh.getVerticesDataKinds()) {
      if (
        kind === VertexBuffer.PositionKind ||
        kind === VertexBuffer.NormalKind ||
        kind === VertexBuffer.UVKind
      ) {
        continue;
      }
      const buffer = mesh.getVertexBuffer(kind);
      if (!buffer || buffer.getIsInstanced()) continue;
      const stride = buffer.getSize();
      const data = mesh.getVerticesData(kind);
      if (data && stride > 0 && data.length === originalVertexCount * stride) {
        vertexAttributes.set(kind, { buffer, stride, values: Array.from(data) });
      }
    }

    if (faceId * 3 + 2 >= indices.length) return;

    const i0 = indices[faceId * 3];
    const i1 = indices[faceId * 3 + 1];
    const i2 = indices[faceId * 3 + 2];

    const p0 = new Vector3(positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]);
    const p1 = new Vector3(positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]);
    const p2 = new Vector3(positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]);

    const d01 = Vector3.Distance(p0, p1);
    const d12 = Vector3.Distance(p1, p2);
    const d20 = Vector3.Distance(p2, p0);

    let m: Vector3;
    let edgeStart: number;
    let edgeEnd: number;
    const mIdx = positions.length / 3;
    let triA: [number, number, number];
    let triB: [number, number, number];

    if (d01 >= d12 && d01 >= d20) {
      m = p0.add(p1).scale(0.5);
      edgeStart = i0;
      edgeEnd = i1;
      triA = [i0, mIdx, i2];
      triB = [mIdx, i1, i2];
    } else if (d12 >= d01 && d12 >= d20) {
      m = p1.add(p2).scale(0.5);
      edgeStart = i1;
      edgeEnd = i2;
      triA = [i0, i1, mIdx];
      triB = [i0, mIdx, i2];
    } else {
      m = p2.add(p0).scale(0.5);
      edgeStart = i2;
      edgeEnd = i0;
      triA = [i0, i1, mIdx];
      triB = [mIdx, i1, i2];
    }

    positions.push(m.x, m.y, m.z);
    if (uvs.length > 0) {
      uvs.push(
        ((uvs[edgeStart * 2] ?? 0) + (uvs[edgeEnd * 2] ?? 0)) * 0.5,
        ((uvs[edgeStart * 2 + 1] ?? 0) + (uvs[edgeEnd * 2 + 1] ?? 0)) * 0.5
      );
    }

    const jointInfluences = new Map<number, number>();
    const skinAttributePairs = [
      [VertexBuffer.MatricesIndicesKind, VertexBuffer.MatricesWeightsKind],
      [VertexBuffer.MatricesIndicesExtraKind, VertexBuffer.MatricesWeightsExtraKind],
    ] as const;
    for (const [indicesKind, weightsKind] of skinAttributePairs) {
      const indexAttribute = vertexAttributes.get(indicesKind);
      const weightAttribute = vertexAttributes.get(weightsKind);
      if (!indexAttribute || !weightAttribute) continue;
      const componentCount = Math.min(indexAttribute.stride, weightAttribute.stride);
      for (const vertexIndex of [edgeStart, edgeEnd]) {
        for (let component = 0; component < componentCount; component++) {
          const weight = weightAttribute.values[vertexIndex * weightAttribute.stride + component] * 0.5;
          if (weight <= 0) continue;
          const joint = Math.round(indexAttribute.values[vertexIndex * indexAttribute.stride + component]);
          jointInfluences.set(joint, (jointInfluences.get(joint) ?? 0) + weight);
        }
      }
    }
    const influenceCapacity = skinAttributePairs.reduce((capacity, [indicesKind, weightsKind]) => {
      const indicesStride = vertexAttributes.get(indicesKind)?.stride ?? 0;
      const weightsStride = vertexAttributes.get(weightsKind)?.stride ?? 0;
      return capacity + Math.min(indicesStride, weightsStride);
    }, 0);
    const sortedInfluences = Array.from(jointInfluences.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, influenceCapacity);
    const totalInfluenceWeight = sortedInfluences.reduce((sum, [, weight]) => sum + weight, 0);
    const midpointAttributes = new Map<string, number[]>();
    let influenceOffset = 0;
    for (const [indicesKind, weightsKind] of skinAttributePairs) {
      const indexAttribute = vertexAttributes.get(indicesKind);
      const weightAttribute = vertexAttributes.get(weightsKind);
      if (!indexAttribute || !weightAttribute || totalInfluenceWeight <= 0) continue;
      const componentCount = Math.min(indexAttribute.stride, weightAttribute.stride);
      const jointValues = new Array(indexAttribute.stride).fill(0);
      const weightValues = new Array(weightAttribute.stride).fill(0);
      for (let component = 0; component < componentCount; component++) {
        const influence = sortedInfluences[influenceOffset + component];
        if (influence) {
          jointValues[component] = influence[0];
          weightValues[component] = influence[1] / totalInfluenceWeight;
        }
      }
      midpointAttributes.set(indicesKind, jointValues);
      midpointAttributes.set(weightsKind, weightValues);
      influenceOffset += componentCount;
    }
    for (const [kind, attribute] of vertexAttributes) {
      const midpoint = midpointAttributes.get(kind);
      const values = midpoint ?? Array.from({ length: attribute.stride }, (_, component) => {
        const a = attribute.values[edgeStart * attribute.stride + component] ?? 0;
        const b = attribute.values[edgeEnd * attribute.stride + component] ?? 0;
        return (a + b) * 0.5;
      });
      setExtendedVertexBuffer(mesh, kind, attribute.buffer, [...attribute.values, ...values], attribute.stride);
    }

    indices[faceId * 3] = triA[0];
    indices[faceId * 3 + 1] = triA[1];
    indices[faceId * 3 + 2] = triA[2];
    indices.push(triB[0], triB[1], triB[2]);

    mesh.setVerticesData(VertexBuffer.PositionKind, positions);
    mesh.setIndices(indices);
    if (uvs.length > 0) mesh.setVerticesData(VertexBuffer.UVKind, uvs);

    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    mesh.setVerticesData(VertexBuffer.NormalKind, normals);
    mesh.refreshBoundingInfo();

    this.finalizeSubMeshesAfterTopologyEdit(mesh, preCtx, srcMatIdx);
    const nextFaceId = this.host.selectedFaceId ?? faceId;
    this.recordMeshSurfaceEdit(mesh, actionLabel || `Knife Split Face #${faceId}`, beforeSnap, faceId, nextFaceId);
    this.highlightFace(mesh, nextFaceId);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Knife cut face #${faceId} in two!`, 'success');
  }

  public loopCutSelectedFacet(): void {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face for loop cut.', 'warning');
      return;
    }
    this.knifeSplitFacet(`Loop Cut Face #${this.host.selectedFaceId}`);
    this.host.events.onToast?.(`Loop cut executed on face #${this.host.selectedFaceId}!`, 'success');
  }

  public cutThroughSelectedFacet(depth: number = 1.0): void {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face to cut through.', 'warning');
      return;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    const preCtx = this.capturePreEditSubMeshContext(mesh);
    const srcMatIdx = getFacetMaterialInfo(mesh, faceId).materialIndex;
    const indices = Array.from(mesh.getIndices() || []);
    const positions = Array.from(mesh.getVerticesData(VertexBuffer.PositionKind) || []);
    const uvs = Array.from(mesh.getVerticesData(VertexBuffer.UVKind) || []);

    if (faceId * 3 + 2 >= indices.length) return;

    const i0 = indices[faceId * 3];
    const i1 = indices[faceId * 3 + 1];
    const i2 = indices[faceId * 3 + 2];

    const p0 = new Vector3(positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]);
    const p1 = new Vector3(positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]);
    const p2 = new Vector3(positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]);

    const normal = Vector3.Cross(p2.subtract(p0), p1.subtract(p0)).normalize();
    const offset = normal.scale(-depth);

    const q0 = p0.add(offset);
    const q1 = p1.add(offset);
    const q2 = p2.add(offset);

    const v0 = positions.length / 3;
    positions.push(q0.x, q0.y, q0.z);
    const v1 = positions.length / 3;
    positions.push(q1.x, q1.y, q1.z);
    const v2 = positions.length / 3;
    positions.push(q2.x, q2.y, q2.z);

    if (uvs.length > 0) {
      uvs.push(uvs[i0 * 2] ?? 0, uvs[i0 * 2 + 1] ?? 0);
      uvs.push(uvs[i1 * 2] ?? 0, uvs[i1 * 2 + 1] ?? 0);
      uvs.push(uvs[i2 * 2] ?? 0, uvs[i2 * 2 + 1] ?? 0);
    }

    // Tunnel inner walls (normals pointing inward)
    indices[faceId * 3] = i0;
    indices[faceId * 3 + 1] = v1;
    indices[faceId * 3 + 2] = i1;

    indices.push(i0, v0, v1);
    indices.push(i1, v2, i2);
    indices.push(i1, v1, v2);
    indices.push(i2, v0, i0);
    indices.push(i2, v2, v0);

    // End cap
    indices.push(v0, v1, v2);

    mesh.setVerticesData(VertexBuffer.PositionKind, positions);
    mesh.setIndices(indices);
    if (uvs.length > 0) mesh.setVerticesData(VertexBuffer.UVKind, uvs);

    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    mesh.setVerticesData(VertexBuffer.NormalKind, normals);
    mesh.refreshBoundingInfo();

    this.finalizeSubMeshesAfterTopologyEdit(mesh, preCtx, srcMatIdx);
    const nextFaceId = this.host.selectedFaceId ?? faceId;
    this.recordMeshSurfaceEdit(mesh, `Cut Through Face #${faceId}`, beforeSnap, faceId, nextFaceId);
    this.highlightFace(mesh, nextFaceId);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Cut through face #${faceId} (opening created)!`, 'success');
  }

  public relaxSelectedFacet(): void {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face to relax.', 'warning');
      return;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    const indices = Array.from(mesh.getIndices() || []);
    const positions = Array.from(mesh.getVerticesData(VertexBuffer.PositionKind) || []);

    if (faceId * 3 + 2 >= indices.length) return;

    const targetVerts = [indices[faceId * 3], indices[faceId * 3 + 1], indices[faceId * 3 + 2]];

    for (const v of targetVerts) {
      const neighborIndices = new Set<number>();
      for (let t = 0; t < indices.length; t += 3) {
        if (indices[t] === v || indices[t + 1] === v || indices[t + 2] === v) {
          neighborIndices.add(indices[t]);
          neighborIndices.add(indices[t + 1]);
          neighborIndices.add(indices[t + 2]);
        }
      }
      neighborIndices.delete(v);
      if (neighborIndices.size === 0) continue;

      let avgX = 0;
      let avgY = 0;
      let avgZ = 0;
      for (const n of neighborIndices) {
        avgX += positions[n * 3];
        avgY += positions[n * 3 + 1];
        avgZ += positions[n * 3 + 2];
      }
      avgX /= neighborIndices.size;
      avgY /= neighborIndices.size;
      avgZ /= neighborIndices.size;

      positions[v * 3] = positions[v * 3] * 0.6 + avgX * 0.4;
      positions[v * 3 + 1] = positions[v * 3 + 1] * 0.6 + avgY * 0.4;
      positions[v * 3 + 2] = positions[v * 3 + 2] * 0.6 + avgZ * 0.4;
    }

    mesh.setVerticesData(VertexBuffer.PositionKind, positions);
    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    mesh.setVerticesData(VertexBuffer.NormalKind, normals);
    mesh.refreshBoundingInfo();

    this.recordMeshSurfaceEdit(mesh, `Relax Face #${faceId}`, beforeSnap, faceId, faceId);
    this.highlightFace(mesh, faceId);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Relaxed vertices on face #${faceId}!`, 'success');
  }

  public arraySelectedFacetOrMesh(
    count: number = 3,
    offsetX: number = 1.0,
    offsetY: number = 0.0,
    offsetZ: number = 0.0
  ): void {
    if (!this.host.selectedMesh) {
      this.host.events.onToast?.('Please select a mesh to create an array.', 'warning');
      return;
    }
    const mesh = this.host.selectedMesh;
    const indices = Array.from(mesh.getIndices() || []);
    const positions = Array.from(mesh.getVerticesData(VertexBuffer.PositionKind) || []);
    const uvs = Array.from(mesh.getVerticesData(VertexBuffer.UVKind) || []);

    const numCopies = Math.max(1, Math.min(count, 10));

    if (this.host.selectedFaceId !== null && this.host.selectedFaceId * 3 + 2 < indices.length) {
      const faceId = this.host.selectedFaceId;
      const beforeSnap = captureMeshSurfaceSnapshot(mesh);
      const preCtx = this.capturePreEditSubMeshContext(mesh);
      const srcMatIdx = getFacetMaterialInfo(mesh, faceId).materialIndex;
      const i0 = indices[faceId * 3];
      const i1 = indices[faceId * 3 + 1];
      const i2 = indices[faceId * 3 + 2];

      const p0 = new Vector3(positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]);
      const p1 = new Vector3(positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]);
      const p2 = new Vector3(positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]);

      for (let c = 1; c <= numCopies; c++) {
        const off = new Vector3(offsetX * c, offsetY * c, offsetZ * c);
        const q0 = p0.add(off);
        const q1 = p1.add(off);
        const q2 = p2.add(off);

        const v0 = positions.length / 3;
        positions.push(q0.x, q0.y, q0.z);
        const v1 = positions.length / 3;
        positions.push(q1.x, q1.y, q1.z);
        const v2 = positions.length / 3;
        positions.push(q2.x, q2.y, q2.z);

        if (uvs.length > 0) {
          uvs.push(uvs[i0 * 2] ?? 0, uvs[i0 * 2 + 1] ?? 0);
          uvs.push(uvs[i1 * 2] ?? 0, uvs[i1 * 2 + 1] ?? 0);
          uvs.push(uvs[i2 * 2] ?? 0, uvs[i2 * 2 + 1] ?? 0);
        }

        indices.push(v0, v1, v2);
      }

      mesh.setVerticesData(VertexBuffer.PositionKind, positions);
      mesh.setIndices(indices);
      if (uvs.length > 0) mesh.setVerticesData(VertexBuffer.UVKind, uvs);

      const normals: number[] = [];
      VertexData.ComputeNormals(positions, indices, normals);
      mesh.setVerticesData(VertexBuffer.NormalKind, normals);
      mesh.refreshBoundingInfo();

      this.finalizeSubMeshesAfterTopologyEdit(mesh, preCtx, srcMatIdx);
      this.recordMeshSurfaceEdit(mesh, `Array Face (${numCopies}x)`, beforeSnap, faceId, this.host.selectedFaceId ?? faceId);
      this.host.events.onSceneModified?.();
      this.host.events.onToast?.(`Created array of ${numCopies} faces!`, 'success');
      return;
    }

    const createdClones: Mesh[] = [];
    for (let c = 1; c <= numCopies; c++) {
      const clone = mesh.clone(`${mesh.name}_array_${c}`);
      clone.position.addInPlace(new Vector3(offsetX * c, offsetY * c, offsetZ * c));
      this.host.importedMeshes.push(clone);
      createdClones.push(clone);
    }

    if (createdClones.length > 0) {
      this.host.recordAction({
        name: `Array "${mesh.name}" (${numCopies}x)`,
        undo: () => {
          this.host.clearSelectionProxy();
          for (const cl of createdClones) {
            if (!cl.isDisposed()) cl.setEnabled(false);
            const idx = this.host.importedMeshes.indexOf(cl);
            if (idx !== -1) this.host.importedMeshes.splice(idx, 1);
          }
          if (!mesh.isDisposed()) this.host.selectMesh(mesh);
        },
        redo: () => {
          this.host.clearSelectionProxy();
          for (const cl of createdClones) {
            if (!cl.isDisposed()) {
              cl.setEnabled(true);
              if (!this.host.importedMeshes.includes(cl)) this.host.importedMeshes.push(cl);
            }
          }
          this.host.selectNodes([mesh, ...createdClones].filter((m) => !m.isDisposed()));
        },
      });
    }

    this.host.updateStats();
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Created array of ${numCopies} copies of "${mesh.name}"!`, 'success');
  }

  public deleteSelectedFacet(): void {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face to delete.', 'warning');
      return;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    const preCtx = this.capturePreEditSubMeshContext(mesh);
    const srcMatIdx = getFacetMaterialInfo(mesh, faceId).materialIndex;
    const indices = Array.from(mesh.getIndices() || []);

    const quad = this.host.facetSingleTriangleMode ? null : this.getQuadFaceInfo(mesh, faceId);
    const deletedFaces = quad ? new Set(quad.faceIds) : new Set([faceId]);
    if (quad) {
      const facesToDelete = new Set(quad.faceIds);
      const newIndices: number[] = [];
      const numTriangles = indices.length / 3;
      for (let f = 0; f < numTriangles; f++) {
        if (!facesToDelete.has(f)) {
          newIndices.push(indices[f * 3], indices[f * 3 + 1], indices[f * 3 + 2]);
        }
      }
      mesh.setIndices(newIndices);
    } else {
      indices.splice(faceId * 3, 3);
      mesh.setIndices(indices);
    }

    const positions = Array.from(mesh.getVerticesData(VertexBuffer.PositionKind) || []);
    const normals: number[] = [];
    VertexData.ComputeNormals(positions, Array.from(mesh.getIndices() || []), normals);
    mesh.setVerticesData(VertexBuffer.NormalKind, normals);
    mesh.refreshBoundingInfo();

    this.finalizeSubMeshesAfterTopologyEdit(mesh, preCtx, srcMatIdx, deletedFaces);
    if (this.host.facetHighlightMesh) {
      this.host.facetHighlightMesh.dispose();
      this.host.facetHighlightMesh = null;
    }
    this.host.selectedFaceId = null;
    this.recordMeshSurfaceEdit(mesh, quad ? 'Delete Quad Face' : `Delete Face #${faceId}`, beforeSnap, faceId, null);
    this.host.events.onFaceSelected?.(null);
    this.host.events.onSelectionChanged?.(this.host.selectedNodes, this.host.selectedMesh, this.host.selectedSubMeshId);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(quad ? 'Quad face deleted.' : 'Face deleted.', 'success');
  }

  public flipSelectedFacetNormal(): void {
    if (!this.host.selectedMesh || this.host.selectedFaceId === null) {
      this.host.events.onToast?.('Please pick a face to flip.', 'warning');
      return;
    }
    const mesh = this.host.selectedMesh;
    const faceId = this.host.selectedFaceId;
    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    const preCtx = this.capturePreEditSubMeshContext(mesh);
    const srcMatIdx = getFacetMaterialInfo(mesh, faceId).materialIndex;
    const indices = Array.from(mesh.getIndices() || []);

    const quad = this.host.facetSingleTriangleMode ? null : this.getQuadFaceInfo(mesh, faceId);
    if (quad) {
      for (const f of quad.faceIds) {
        const temp = indices[f * 3 + 1];
        indices[f * 3 + 1] = indices[f * 3 + 2];
        indices[f * 3 + 2] = temp;
      }
    } else {
      // Swap 2 vertices to invert triangle winding
      const temp = indices[faceId * 3 + 1];
      indices[faceId * 3 + 1] = indices[faceId * 3 + 2];
      indices[faceId * 3 + 2] = temp;
    }

    mesh.setIndices(indices);
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (positions) {
      const normals: number[] = [];
      VertexData.ComputeNormals(positions, indices, normals);
      mesh.setVerticesData(VertexBuffer.NormalKind, normals);
    }
    mesh.refreshBoundingInfo();
    this.finalizeSubMeshesAfterTopologyEdit(mesh, preCtx, srcMatIdx);
    const nextFaceId = this.host.selectedFaceId ?? faceId;
    this.recordMeshSurfaceEdit(mesh, quad ? 'Flip Quad Face Normal' : `Flip Face #${faceId} Normal`, beforeSnap, faceId, nextFaceId);
    this.highlightFace(mesh, nextFaceId);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(quad ? 'Quad face normal inverted!' : 'Face normal inverted!', 'success');
  }}
