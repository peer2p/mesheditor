import {
  AbstractMesh,
  Color3,
  CSG,
  CSG2,
  InitializeCSG2Async,
  IsCSG2Ready,
  Material,
  Matrix,
  Mesh,
  MeshBuilder,
  MultiMaterial,
  PBRMaterial,
  Plane,
  PointerInfo,
  Quaternion,
  Space,
  StandardMaterial,
  SubMesh,
  TransformNode,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import {
  BevelModifierOptions,
  captureMeshSnapshot,
  computeBeveledSnapshot,
  NonDestructiveCSGMetadata,
  restoreMeshSnapshot,
} from '../../geometry/bevelModifier';
import {
  captureMeshSurfaceSnapshot,
  restoreMeshSurfaceSnapshot,
} from '../../geometry/facetSurfaceUtils';
import {
  ensureVertexAttributesMatchPositions,
  normalizeMeshesForMerge,
} from '../../geometry/vertexAttributeUtils';
import { isGaussianSplatMesh } from '../../splatting';
import type { CSGOperationType, PrimitiveConfig, TransformSnapshot } from '../../types';
import type { MeshEditorServiceHost } from './MeshEditorServiceHost';

/**
 * Domain service for mesh topology, duplication, deletion, pivot/origin recentering,
 * loose-part separation, merging, submesh operations, primitive creation/placement,
 * and CSG2 / non-destructive bevel modifiers.
 */
export class MeshTopologyService {
  private pendingPlacementConfig: PrimitiveConfig | null = null;

  constructor(private readonly host: MeshEditorServiceHost) {}


  public duplicateSelectedMesh(): void {
    if (this.host.selectedNodes.length > 0) {
      this.host.clipboardNodes = [...this.host.selectedNodes];
      this.host.pasteAtCursor(this.host.scene.pointerX + 30, this.host.scene.pointerY + 30);
    } else if (this.host.selectedMesh) {
      this.host.clipboardNodes = [this.host.selectedMesh];
      this.host.pasteAtCursor(this.host.scene.pointerX + 30, this.host.scene.pointerY + 30);
    } else {
      this.host.events.onToast?.('Please select a mesh to duplicate.', 'info');
    }
  }

  public collectNodeAndDescendants(node: TransformNode | AbstractMesh): { meshes: Mesh[]; transformNodes: TransformNode[] } {
    const meshes: Mesh[] = [];
    const transformNodes: TransformNode[] = [];
    const seenMeshes = new Set<Mesh>();
    const seenTransformNodes = new Set<TransformNode>();
    const visited = new Set<any>();

    const recurse = (current: any) => {
      if (!current || visited.has(current) || this.host.isEditorHelper(current) || current.isDisposed()) return;
      visited.add(current);
      if (current instanceof Mesh) {
        if (!seenMeshes.has(current)) {
          seenMeshes.add(current);
          meshes.push(current);
        }
      } else if (current instanceof TransformNode) {
        if (!seenTransformNodes.has(current)) {
          seenTransformNodes.add(current);
          transformNodes.push(current);
        }
      }
      const children = current.getChildren ? current.getChildren() : [];
      for (let i = 0; i < children.length; i++) {
        recurse(children[i]);
      }
    };
    recurse(node);
    return { meshes, transformNodes };
  }

  public deleteSelected(): void {
    const nodesToDelete =
      this.host.selectedNodes.length > 0
        ? [...this.host.selectedNodes]
        : this.host.selectedMesh
        ? [this.host.selectedMesh]
        : [];

    if (nodesToDelete.length === 0) {
      this.host.events.onToast?.('No mesh or group selected to delete.', 'info');
      return;
    }

    this.host.clearSelectionProxy();

    const affectedMeshes: Mesh[] = [];
    const affectedTransformNodes: TransformNode[] = [];

    for (const node of nodesToDelete) {
      const { meshes, transformNodes } = this.collectNodeAndDescendants(node);
      for (const m of meshes) {
        if (!affectedMeshes.includes(m)) affectedMeshes.push(m);
      }
      for (const tn of transformNodes) {
        if (!affectedTransformNodes.includes(tn)) affectedTransformNodes.push(tn);
      }
    }

    for (const m of affectedMeshes) {
      m.setEnabled(false);
      const idx = this.host.importedMeshes.indexOf(m);
      if (idx !== -1) this.host.importedMeshes.splice(idx, 1);
    }
    for (const tn of affectedTransformNodes) {
      tn.setEnabled(false);
      const idx = this.host.groups.indexOf(tn);
      if (idx !== -1) this.host.groups.splice(idx, 1);
    }

    this.host.selectNodes([]);

    this.host.recordAction({
      name: `Delete ${nodesToDelete.length} object(s)`,
      undo: () => {
        for (const m of affectedMeshes) {
          m.setEnabled(true);
          if (!this.host.importedMeshes.includes(m)) this.host.importedMeshes.push(m);
        }
        for (const tn of affectedTransformNodes) {
          tn.setEnabled(true);
          if (this.host.isGroupNode(tn) && !this.host.groups.includes(tn)) this.host.groups.push(tn);
        }
        this.host.selectNodes(nodesToDelete);
      },
      redo: () => {
        this.host.clearSelectionProxy();
        for (const m of affectedMeshes) {
          m.setEnabled(false);
          const idx = this.host.importedMeshes.indexOf(m);
          if (idx !== -1) this.host.importedMeshes.splice(idx, 1);
        }
        for (const tn of affectedTransformNodes) {
          tn.setEnabled(false);
          const idx = this.host.groups.indexOf(tn);
          if (idx !== -1) this.host.groups.splice(idx, 1);
        }
        this.host.selectNodes([]);
      },
    });

    this.host.updateStats();
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Deleted ${nodesToDelete.length} object(s).`, 'success');
  }

  /* =========================================================================
     6. TRANSFORMS & PIVOTS
     ========================================================================= */
  public snapSelectedToGround(): void {
    if (!this.host.selectedMesh) {
      this.host.events.onToast?.('Select a mesh to snap to ground.', 'info');
      return;
    }
    const mesh = this.host.selectedMesh;
    const prevY = mesh.position.y;
    mesh.computeWorldMatrix(true);
    const bounds = mesh.getBoundingInfo().boundingBox;
    const lowestY = bounds.minimumWorld.y;
    const nextY = prevY - lowestY;
    mesh.position.y = nextY;

    if (Math.abs(nextY - prevY) > 1e-6) {
      this.host.recordAction({
        name: `Snap "${mesh.name}" to Ground`,
        undo: () => {
          if (mesh.isDisposed()) return;
          mesh.position.y = prevY;
          mesh.computeWorldMatrix(true);
        },
        redo: () => {
          if (mesh.isDisposed()) return;
          mesh.position.y = nextY;
          mesh.computeWorldMatrix(true);
        },
      });
    }

    this.host.events.onSceneModified?.();
    this.host.events.onToast?.('Snapped mesh to ground plane.', 'success');
  }

  public centerSelectedToOrigin(): void {
    if (!this.host.selectedMesh) return;
    const mesh = this.host.selectedMesh;
    const prevPos = mesh.position.clone();
    mesh.position.set(0, 0, 0);

    if (prevPos.lengthSquared() > 1e-10) {
      this.host.recordAction({
        name: `Center "${mesh.name}" to Origin`,
        undo: () => {
          if (mesh.isDisposed()) return;
          mesh.position.copyFrom(prevPos);
          mesh.computeWorldMatrix(true);
        },
        redo: () => {
          if (mesh.isDisposed()) return;
          mesh.position.set(0, 0, 0);
          mesh.computeWorldMatrix(true);
        },
      });
    }

    this.host.events.onSceneModified?.();
    this.host.events.onToast?.('Moved mesh to world origin (0, 0, 0).', 'info');
  }

  private recomputeSubtreeWorldMatrices(root: TransformNode): void {
    if (!root || root.isDisposed()) return;
    const ancestors: TransformNode[] = [];
    let parent = root.parent;
    while (parent) {
      if (parent instanceof TransformNode && !parent.isDisposed()) {
        ancestors.push(parent);
      }
      parent = parent.parent;
    }
    for (let i = ancestors.length - 1; i >= 0; i--) {
      ancestors[i].computeWorldMatrix(true);
    }

    const visit = (node: TransformNode) => {
      if (node.isDisposed()) return;
      node.computeWorldMatrix(true);
      if (node instanceof AbstractMesh && !isGaussianSplatMesh(node)) {
        node.refreshBoundingInfo({});
      }
      for (const child of node.getChildren(undefined, true)) {
        if (child instanceof TransformNode && !child.isDisposed()) {
          visit(child);
        }
      }
    };
    visit(root);
  }

  private getDescendantGeometryBounds(root: TransformNode): { min: Vector3; max: Vector3 } | null {
    let min = new Vector3(Infinity, Infinity, Infinity);
    let max = new Vector3(-Infinity, -Infinity, -Infinity);

    const visit = (current: TransformNode) => {
      for (const child of current.getChildren(undefined, true)) {
        if (
          !(child instanceof TransformNode) ||
          child.isDisposed() ||
          this.host.isEditorHelper(child) ||
          !child.isEnabled(false)
        ) {
          continue;
        }
        if (
          child instanceof AbstractMesh &&
          (child.getTotalVertices() > 0 || isGaussianSplatMesh(child))
        ) {
          child.computeWorldMatrix(true);
          if (!isGaussianSplatMesh(child)) {
            child.refreshBoundingInfo({});
          }
          const bb = child.getBoundingInfo().boundingBox;
          min = Vector3.Minimize(min, bb.minimumWorld);
          max = Vector3.Maximize(max, bb.maximumWorld);
        }
        visit(child);
      }
    };

    visit(root);
    return min.x !== Infinity ? { min, max } : null;
  }

  private recenterNodeOriginToWorldCenter(
    node: TransformNode,
    targetWorldCenter: Vector3,
    isGeometryMesh: boolean,
    modifiedNodes?: Set<TransformNode>
  ): boolean {
    const hadNonZeroPivot = node.isUsingPivotMatrix();
    if (hadNonZeroPivot) {
      this.setNodePivotPoint(node, Vector3.Zero(), true);
      modifiedNodes?.add(node);
    }

    node.computeWorldMatrix(true);
    const delta = targetWorldCenter.subtract(node.getAbsolutePosition());
    if (delta.lengthSquared() < 1e-10) {
      return hadNonZeroPivot;
    }

    const worldMat = node.getWorldMatrix();
    if (Math.abs(worldMat.determinant()) < 1e-12) return hadNonZeroPivot;
    if (node.parent) {
      node.parent.computeWorldMatrix(true);
      if (Math.abs(node.parent.getWorldMatrix().determinant()) < 1e-12) return hadNonZeroPivot;
    }

    const invMat = Matrix.Invert(worldMat);
    const localDelta = Vector3.TransformNormal(delta, invMat);

    if (isGeometryMesh && node instanceof Mesh) {
      node.makeGeometryUnique();
      node.setAbsolutePosition(targetWorldCenter);
      node.computeWorldMatrix(true);
      const positions = node.getVerticesData(VertexBuffer.PositionKind);
      if (positions) {
        for (let i = 0; i < positions.length; i += 3) {
          positions[i] -= localDelta.x;
          positions[i + 1] -= localDelta.y;
          positions[i + 2] -= localDelta.z;
        }
        node.setVerticesData(VertexBuffer.PositionKind, positions, true);
      }
    } else {
      node.setAbsolutePosition(targetWorldCenter);
      node.computeWorldMatrix(true);
    }

    modifiedNodes?.add(node);

    for (const child of node.getChildren(undefined, true)) {
      if (child instanceof TransformNode && !child.isDisposed() && !this.host.isEditorHelper(child)) {
        child.position.subtractInPlace(localDelta);
        modifiedNodes?.add(child);
      }
    }

    this.recomputeSubtreeWorldMatrices(node);
    return true;
  }

  public centerMeshPivot(mesh: Mesh): void {
    this.centerNodePivot(mesh, false);
  }

  public centerNodePivot(
    node: TransformNode,
    recursive: boolean = true
  ): { processedCount: number; movedCount: number } {
    if (!node || node.isDisposed() || this.host.isEditorHelper(node)) {
      return { processedCount: 0, movedCount: 0 };
    }
    this.recomputeSubtreeWorldMatrices(node);
    return this.centerNodePivotInternal(node, recursive);
  }

  private centerNodePivotInternal(
    node: TransformNode,
    recursive: boolean,
    modifiedNodes?: Set<TransformNode>,
    visited?: Set<TransformNode>
  ): { processedCount: number; movedCount: number } {
    const seen = visited ?? new Set<TransformNode>();
    if (!node || node.isDisposed() || this.host.isEditorHelper(node) || seen.has(node)) {
      return { processedCount: 0, movedCount: 0 };
    }
    seen.add(node);

    let processedCount = 0;
    let movedCount = 0;

    if (recursive) {
      for (const child of node.getChildren(undefined, true)) {
        if (
          child instanceof TransformNode &&
          !child.isDisposed() &&
          !this.host.isEditorHelper(child) &&
          child.isEnabled(false)
        ) {
          const childResult = this.centerNodePivotInternal(child, true, modifiedNodes, seen);
          processedCount += childResult.processedCount;
          movedCount += childResult.movedCount;
        }
      }
    }

    if ((node as any).metadata?.isBoneNode || isGaussianSplatMesh(node)) {
      return { processedCount, movedCount };
    }

    const isGeometryMesh =
      node instanceof Mesh &&
      node.getTotalVertices() > 0 &&
      node.isVerticesDataPresent(VertexBuffer.PositionKind);

    if (isGeometryMesh) {
      processedCount++;
      node.computeWorldMatrix(true);
      node.refreshBoundingInfo();
      const center = node.getBoundingInfo().boundingBox.centerWorld.clone();
      if (this.recenterNodeOriginToWorldCenter(node, center, true, modifiedNodes)) {
        movedCount++;
      }
    } else {
      const bounds = this.getDescendantGeometryBounds(node);
      if (bounds) {
        processedCount++;
        const center = bounds.min.add(bounds.max).scale(0.5);
        if (this.recenterNodeOriginToWorldCenter(node, center, false, modifiedNodes)) {
          movedCount++;
        }
      }
    }

    return { processedCount, movedCount };
  }

  private centerNodesPivotsWithUndo(
    targets: TransformNode[],
    options: {
      recursive: boolean;
      actionName: (changedCount: number) => string;
      restoreSelection?: { nodes: TransformNode[]; subMeshId: number | null };
    }
  ): { totalProcessed: number; changedEntries: number } {
    this.host.clearSelectionProxy();

    const targetSet = new Set<TransformNode>(targets);
    const rootTargets = options.recursive
      ? targets.filter((node) => {
          let parent = node.parent;
          while (parent) {
            if (parent instanceof TransformNode && targetSet.has(parent)) {
              return false;
            }
            parent = parent.parent;
          }
          return true;
        })
      : targets;

    const trackedNodes: TransformNode[] = [];
    const seenTracked = new Set<TransformNode>();
    const collectNodes = (node: TransformNode, includeDescendants: boolean) => {
      if (!node || node.isDisposed() || this.host.isEditorHelper(node) || seenTracked.has(node)) return;
      seenTracked.add(node);
      trackedNodes.push(node);
      for (const child of node.getChildren(undefined, true)) {
        if (child instanceof TransformNode && !child.isDisposed() && !this.host.isEditorHelper(child)) {
          if (includeDescendants) {
            collectNodes(child, true);
          } else if (!seenTracked.has(child)) {
            seenTracked.add(child);
            trackedNodes.push(child);
          }
        }
      }
    };
    for (const root of rootTargets) {
      collectNodes(root, options.recursive);
    }

    const beforeMap = new Map<
      TransformNode,
      { pos: Vector3; verts: number[] | null; pivotMatrix: Matrix; postMultiplyPivot: boolean }
    >();
    for (const node of trackedNodes) {
      const bv =
        node instanceof Mesh && !isGaussianSplatMesh(node) && node.getTotalVertices() > 0
          ? node.getVerticesData(VertexBuffer.PositionKind)
          : null;
      beforeMap.set(node, {
        pos: node.position.clone(),
        verts: bv ? Array.from(bv) : null,
        pivotMatrix: node.getPivotMatrix().clone(),
        postMultiplyPivot: node.isUsingPostMultiplyPivotMatrix(),
      });
    }

    const modifiedNodes = new Set<TransformNode>();
    const visited = new Set<TransformNode>();
    let totalProcessed = 0;

    for (const root of rootTargets) {
      this.recomputeSubtreeWorldMatrices(root);
      const res = this.centerNodePivotInternal(root, options.recursive, modifiedNodes, visited);
      totalProcessed += res.processedCount;
    }

    const entries: Array<{
      node: TransformNode;
      beforePos: Vector3;
      beforeVerts: number[] | null;
      beforePivotMatrix: Matrix;
      beforePostMultiplyPivot: boolean;
      afterPos: Vector3;
      afterVerts: number[] | null;
      afterPivotMatrix: Matrix;
      afterPostMultiplyPivot: boolean;
    }> = [];

    for (const node of trackedNodes) {
      const before = beforeMap.get(node);
      if (!before) continue;
      const afterPos = node.position.clone();
      const posChanged = Vector3.DistanceSquared(before.pos, afterPos) > 1e-10;
      if (!posChanged && !modifiedNodes.has(node)) continue;

      const av =
        node instanceof Mesh && !isGaussianSplatMesh(node) && node.getTotalVertices() > 0
          ? node.getVerticesData(VertexBuffer.PositionKind)
          : null;
      entries.push({
        node,
        beforePos: before.pos,
        beforeVerts: before.verts,
        beforePivotMatrix: before.pivotMatrix,
        beforePostMultiplyPivot: before.postMultiplyPivot,
        afterPos,
        afterVerts: av ? Array.from(av) : null,
        afterPivotMatrix: node.getPivotMatrix().clone(),
        afterPostMultiplyPivot: node.isUsingPostMultiplyPivotMatrix(),
      });
    }

    if (entries.length > 0) {
      const applyEntries = (useAfter: boolean) => {
        const prevSelected = [...this.host.selectedNodes];
        const prevSub = this.host.selectedSubMeshId;
        this.host.clearSelectionProxy();
        for (const e of entries) {
          if (e.node.isDisposed()) continue;
          e.node.setPivotMatrix(
            (useAfter ? e.afterPivotMatrix : e.beforePivotMatrix).clone(),
            useAfter ? e.afterPostMultiplyPivot : e.beforePostMultiplyPivot
          );
          e.node.position.copyFrom(useAfter ? e.afterPos : e.beforePos);
          const verts = useAfter ? e.afterVerts : e.beforeVerts;
          if (verts && e.node instanceof Mesh) {
            e.node.setVerticesData(VertexBuffer.PositionKind, [...verts], true);
          }
        }
        for (const root of rootTargets) {
          if (!root.isDisposed()) {
            this.recomputeSubtreeWorldMatrices(root);
          }
        }
        for (const e of entries) {
          if (!e.node.isDisposed()) {
            e.node.computeWorldMatrix(true);
            if (e.node instanceof AbstractMesh && !isGaussianSplatMesh(e.node)) {
              e.node.refreshBoundingInfo({});
            }
          }
        }
        const liveSelected = prevSelected.filter((n) => n && !n.isDisposed());
        if (liveSelected.length === 1 && liveSelected[0] instanceof Mesh) {
          this.host.selectMesh(liveSelected[0], prevSub);
        } else if (liveSelected.length > 0) {
          this.host.selectNodes(liveSelected);
        }
      };

      this.host.recordAction({
        name: options.actionName(entries.length),
        undo: () => applyEntries(false),
        redo: () => applyEntries(true),
      });
    }

    if (options.restoreSelection) {
      const { nodes, subMeshId } = options.restoreSelection;
      if (nodes.length === 1 && nodes[0] instanceof Mesh) {
        this.host.selectMesh(nodes[0], subMeshId);
      } else {
        this.host.selectNodes(nodes);
      }
    }

    return { totalProcessed, changedEntries: entries.length };
  }

  public centerSelectedPivot(): void {
    const selectedSnapshot =
      this.host.selectedNodes.length > 0
        ? this.host.selectedNodes.filter((n) => n && !n.isDisposed() && !this.host.isEditorHelper(n))
        : this.host.selectedMesh && !this.host.selectedMesh.isDisposed() && !this.host.isEditorHelper(this.host.selectedMesh)
        ? [this.host.selectedMesh]
        : [];

    if (selectedSnapshot.length === 0) {
      this.host.events.onToast?.('Select a mesh or transform node first.', 'warning');
      return;
    }

    const { totalProcessed } = this.centerNodesPivotsWithUndo(selectedSnapshot, {
      recursive: true,
      actionName: () =>
        selectedSnapshot.length === 1
          ? `Center Pivot "${selectedSnapshot[0].name}"`
          : `Center Pivot (${selectedSnapshot.length} objects)`,
      restoreSelection: { nodes: selectedSnapshot, subMeshId: this.host.selectedSubMeshId },
    });

    if (totalProcessed === 0) {
      const targetLabel = selectedSnapshot.length === 1 ? `"${selectedSnapshot[0].name}"` : 'selected nodes';
      this.host.events.onToast?.(`No geometry found under ${targetLabel} to center pivot.`, 'warning');
      return;
    }

    this.host.events.onSceneModified?.();

    if (selectedSnapshot.length === 1) {
      const target = selectedSnapshot[0];
      const isSingleLeafMesh =
        target instanceof Mesh && target.getTotalVertices() > 0 && totalProcessed === 1;
      if (isSingleLeafMesh) {
        this.host.events.onToast?.(`Pivot centered to visual geometry for "${target.name}".`, 'success');
      } else {
        this.host.events.onToast?.(
          `Pivot centered recursively for "${target.name}" (${totalProcessed} node${totalProcessed === 1 ? '' : 's'}).`,
          'success'
        );
      }
    } else {
      this.host.events.onToast?.(
        `Centered pivots recursively for ${selectedSnapshot.length} selected objects (${totalProcessed} node${totalProcessed === 1 ? '' : 's'}).`,
        'success'
      );
    }
  }

  public centerAllMeshPivots(): void {
    const meshes = this.host.importedMeshes.filter((m) => m && !m.isDisposed() && !this.host.isEditorHelper(m));
    const { totalProcessed } = this.centerNodesPivotsWithUndo(meshes, {
      recursive: false,
      actionName: (changedCount) => `Center All Pivots (${changedCount} meshes)`,
      restoreSelection: { nodes: [...this.host.selectedNodes], subMeshId: this.host.selectedSubMeshId },
    });

    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Centered pivots for ${totalProcessed} meshes in scene!`, 'success');
  }

  public getNodePivotPoint(node: TransformNode): Vector3 {
    if (!node || node.isDisposed()) return Vector3.Zero();
    return node.getPivotPoint();
  }

  /**
   * Updates a node's local pivot point. When `preserveVisualPosition` is true (default),
   * adjusts `node.position` so rotated or scaled nodes remain visually stationary while
   * their pivot (and transform gizmos) relocate smoothly to the new pivot coordinates.
   */
  public setNodePivotPoint(
    node: TransformNode,
    pivot: Vector3,
    preserveVisualPosition: boolean = true
  ): void {
    if (!node || node.isDisposed()) return;
    const oldPivot = node.getPivotPoint();
    const nextPivot = new Vector3(
      Number.isFinite(pivot.x) ? pivot.x : oldPivot.x,
      Number.isFinite(pivot.y) ? pivot.y : oldPivot.y,
      Number.isFinite(pivot.z) ? pivot.z : oldPivot.z
    );

    if (Vector3.DistanceSquared(oldPivot, nextPivot) < 1e-12) {
      if (nextPivot.lengthSquared() < 1e-12 && node.isUsingPivotMatrix()) {
        node.setPivotMatrix(Matrix.Identity(), true);
        node.computeWorldMatrix(true);
      }
      return;
    }

    if (preserveVisualPosition && (!node.isUsingPivotMatrix() || node.isUsingPostMultiplyPivotMatrix())) {
      const delta = nextPivot.subtract(oldPivot);
      const rotQuat = node.rotationQuaternion
        ? node.rotationQuaternion
        : Quaternion.FromEulerVector(node.rotation);
      const srMat = Matrix.Compose(node.scaling, rotQuat, Vector3.Zero());
      const transformedDelta = Vector3.TransformNormal(delta, srMat);
      node.position.addInPlace(transformedDelta).subtractInPlace(delta);
    }

    if (nextPivot.lengthSquared() < 1e-12) {
      node.setPivotMatrix(Matrix.Identity(), true);
    } else {
      node.setPivotPoint(nextPivot, Space.LOCAL);
    }

    node.computeWorldMatrix(true);
    if (node instanceof AbstractMesh && !isGaussianSplatMesh(node)) {
      node.refreshBoundingInfo({});
    }
    this.host.markRenderDirty();
  }

  /**
   * Moves the selected mesh or transform node's pivot point to the bottom-center
   * of its bounding box while keeping the object visually stationary.
   */
  public setSelectedPivotToBottomCenter(): void {
    const node: TransformNode | null =
      this.host.selectedMesh && !this.host.selectedMesh.isDisposed()
        ? this.host.selectedMesh
        : this.host.selectedNodes.length === 1 && !this.host.selectedNodes[0].isDisposed()
          ? this.host.selectedNodes[0]
          : null;

    if (!node || this.host.isEditorHelper(node)) {
      this.host.events.onToast?.('Select a single mesh or transform node first.', 'warning');
      return;
    }

    node.computeWorldMatrix(true);
    let targetLocalPivot: Vector3 | null = null;

    if (node instanceof Mesh && !isGaussianSplatMesh(node) && node.getTotalVertices() > 0) {
      node.refreshBoundingInfo({});
      const bb = node.getBoundingInfo().boundingBox;
      targetLocalPivot = new Vector3(
        (bb.minimum.x + bb.maximum.x) * 0.5,
        bb.minimum.y,
        (bb.minimum.z + bb.maximum.z) * 0.5
      );
    } else {
      const bounds = this.getDescendantGeometryBounds(node);
      if (bounds) {
        const bottomCenterWorld = new Vector3(
          (bounds.min.x + bounds.max.x) * 0.5,
          bounds.min.y,
          (bounds.min.z + bounds.max.z) * 0.5
        );
        const wm = node.getWorldMatrix();
        if (Math.abs(wm.determinant()) > 1e-12) {
          const invWm = Matrix.Invert(wm);
          targetLocalPivot = Vector3.TransformCoordinates(bottomCenterWorld, invWm);
        }
      }
    }

    if (!targetLocalPivot) {
      this.host.events.onToast?.(`No geometry found under "${node.name}" to place pivot.`, 'warning');
      return;
    }

    const beforePos = node.position.clone();
    const beforePivot = node.getPivotPoint();

    this.setNodePivotPoint(node, targetLocalPivot, true);

    const afterPos = node.position.clone();
    const afterPivot = node.getPivotPoint();

    if (
      Vector3.DistanceSquared(beforePivot, afterPivot) > 1e-10 ||
      Vector3.DistanceSquared(beforePos, afterPos) > 1e-10
    ) {
      this.host.recordAction({
        name: `Set Bottom-Center Pivot "${node.name}"`,
        undo: () => {
          if (node.isDisposed()) return;
          this.setNodePivotPoint(node, beforePivot, false);
          node.position.copyFrom(beforePos);
          node.computeWorldMatrix(true);
        },
        redo: () => {
          if (node.isDisposed()) return;
          this.setNodePivotPoint(node, afterPivot, false);
          node.position.copyFrom(afterPos);
          node.computeWorldMatrix(true);
        },
      });
    }

    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Pivot set to bottom-center for "${node.name}".`, 'success');
  }

  public bakeSelectedTransform(): void {
    if (!this.host.selectedMesh) {
      this.host.events.onToast?.('Select a mesh to bake transform.', 'warning');
      return;
    }
    const mesh = this.host.selectedMesh;
    const beforeSnap = captureMeshSurfaceSnapshot(mesh);
    const beforeTransform: TransformSnapshot = {
      position: mesh.position.clone(),
      rotation: mesh.rotation.clone(),
      rotationQuaternion: mesh.rotationQuaternion ? mesh.rotationQuaternion.clone() : null,
      scaling: mesh.scaling.clone(),
    };
    const beforePivotMatrix = mesh.getPivotMatrix().clone();
    const beforePostMultiplyPivot = mesh.isUsingPostMultiplyPivotMatrix();

    mesh.bakeCurrentTransformIntoVertices();
    mesh.refreshBoundingInfo();

    const afterSnap = captureMeshSurfaceSnapshot(mesh);
    const afterTransform: TransformSnapshot = {
      position: mesh.position.clone(),
      rotation: mesh.rotation.clone(),
      rotationQuaternion: mesh.rotationQuaternion ? mesh.rotationQuaternion.clone() : null,
      scaling: mesh.scaling.clone(),
    };
    const afterPivotMatrix = mesh.getPivotMatrix().clone();
    const afterPostMultiplyPivot = mesh.isUsingPostMultiplyPivotMatrix();

    const applyTransform = (t: TransformSnapshot, pivotMat: Matrix, postMultiply: boolean) => {
      mesh.setPivotMatrix(pivotMat.clone(), postMultiply);
      mesh.position.copyFrom(t.position);
      mesh.rotation.copyFrom(t.rotation);
      mesh.rotationQuaternion = t.rotationQuaternion ? t.rotationQuaternion.clone() : null;
      mesh.scaling.copyFrom(t.scaling);
      mesh.computeWorldMatrix(true);
      mesh.refreshBoundingInfo();
    };

    this.host.recordAction({
      name: `Bake Transform "${mesh.name}"`,
      undo: () => {
        if (mesh.isDisposed()) return;
        restoreMeshSurfaceSnapshot(mesh, beforeSnap);
        applyTransform(beforeTransform, beforePivotMatrix, beforePostMultiplyPivot);
      },
      redo: () => {
        if (mesh.isDisposed()) return;
        restoreMeshSurfaceSnapshot(mesh, afterSnap);
        applyTransform(afterTransform, afterPivotMatrix, afterPostMultiplyPivot);
      },
    });

    this.host.events.onSceneModified?.();
    this.host.events.onToast?.('Current transforms baked into mesh geometry.', 'success');
  }

  /* =========================================================================
     WIREFRAME UTILITIES
     ========================================================================= */
  public isMeshWireframe(mesh: Mesh): boolean {
    if (!mesh || mesh.isDisposed()) return false;
    if (mesh.material) {
      return !!(mesh.material as any).wireframe;
    }
    return false;
  }

  public setMeshWireframe(mesh: Mesh, wireframe: boolean): void {
    if (!mesh || mesh.isDisposed() || isGaussianSplatMesh(mesh)) return;
    const prevMat = mesh.material;
    const prevWireframe = this.isMeshWireframe(mesh);
    if (prevMat && prevWireframe === wireframe) return;

    if (!mesh.material) {
      const mat = new StandardMaterial(`${mesh.name}_wiremat`, this.host.scene);
      mat.diffuseColor = new Color3(0.85, 0.85, 0.85);
      mesh.material = mat;
    } else {
      const sharing = this.host.importedMeshes.filter((m) => m !== mesh && m.material === mesh.material);
      if (sharing.length > 0) {
        mesh.material = mesh.material.clone(`${mesh.name}_wireframe_mat`);
      }
    }
    const nextMat = mesh.material;
    (nextMat as any).wireframe = wireframe;

    this.host.recordAction({
      name: `${wireframe ? 'Enable' : 'Disable'} Wireframe "${mesh.name}"`,
      undo: () => {
        if (mesh.isDisposed()) return;
        mesh.material = prevMat;
        if (prevMat) (prevMat as any).wireframe = prevWireframe;
      },
      redo: () => {
        if (mesh.isDisposed()) return;
        mesh.material = nextMat;
        if (nextMat) (nextMat as any).wireframe = wireframe;
      },
    });

    this.host.events.onSceneModified?.();
  }

  public toggleMeshWireframe(mesh: Mesh): boolean {
    const next = !this.isMeshWireframe(mesh);
    this.setMeshWireframe(mesh, next);
    return next;
  }

  public toggleSelectedWireframe(): boolean {
    const targets: Mesh[] = [];
    for (const node of this.host.selectedNodes) {
      if (node instanceof Mesh && !this.host.isEditorHelper(node)) {
        targets.push(node);
      } else {
        for (const child of node.getChildMeshes()) {
          if (child instanceof Mesh && !this.host.isEditorHelper(child)) {
            targets.push(child);
          }
        }
      }
    }
    if (targets.length === 0 && this.host.selectedMesh) {
      targets.push(this.host.selectedMesh);
    }
    if (targets.length === 0) {
      this.host.events.onToast?.('Please select a mesh first to toggle wireframe.', 'warning');
      return false;
    }

    const anyNotWireframe = targets.some((m) => !this.isMeshWireframe(m));
    const entries = targets.map((m) => ({
      mesh: m,
      prevMat: m.material,
      prevWireframe: this.isMeshWireframe(m),
      nextMat: m.material as Material | null,
    }));

    this.host.runWithoutRecording(() => {
      for (const e of entries) {
        this.setMeshWireframe(e.mesh, anyNotWireframe);
        e.nextMat = e.mesh.material;
      }
    });

    this.host.recordAction({
      name: `${anyNotWireframe ? 'Enable' : 'Disable'} Wireframe (${targets.length} mesh${targets.length === 1 ? '' : 'es'})`,
      undo: () => {
        for (const e of entries) {
          if (e.mesh.isDisposed()) continue;
          e.mesh.material = e.prevMat;
          if (e.prevMat) (e.prevMat as any).wireframe = e.prevWireframe;
        }
      },
      redo: () => {
        for (const e of entries) {
          if (e.mesh.isDisposed()) continue;
          e.mesh.material = e.nextMat;
          if (e.nextMat) (e.nextMat as any).wireframe = anyNotWireframe;
        }
      },
    });

    this.host.events.onToast?.(`Wireframe ${anyNotWireframe ? 'enabled' : 'disabled'} for ${targets.length} mesh(es)`, 'info');
    this.host.events.onSceneModified?.();
    return anyNotWireframe;
  }

  public setMeshRotationDegrees(mesh: TransformNode, axis: 'x' | 'y' | 'z', degrees: number): void {
    const rad = (degrees * Math.PI) / 180;
    if (mesh.rotationQuaternion) {
      const euler = mesh.rotationQuaternion.toEulerAngles();
      euler[axis] = rad;
      mesh.rotationQuaternion = Quaternion.FromEulerVector(euler);
    } else {
      mesh.rotation[axis] = rad;
    }
  }

  public getMeshRotationDegrees(mesh: TransformNode): Vector3 {
    if (mesh.rotationQuaternion) {
      const euler = mesh.rotationQuaternion.toEulerAngles();
      return new Vector3(
        (euler.x * 180) / Math.PI,
        (euler.y * 180) / Math.PI,
        (euler.z * 180) / Math.PI
      );
    }
    return new Vector3(
      (mesh.rotation.x * 180) / Math.PI,
      (mesh.rotation.y * 180) / Math.PI,
      (mesh.rotation.z * 180) / Math.PI
    );
  }

  /* =========================================================================
     7. SUBMESHES & LOOSE PARTS
     ========================================================================= */
  public separateMeshLooseParts(sourceMesh: Mesh): Mesh[] {
    if (!sourceMesh || sourceMesh.isDisposed()) return [];

    const positions = sourceMesh.getVerticesData(VertexBuffer.PositionKind);
    const indices = sourceMesh.getIndices();

    if (!positions || !indices || indices.length < 3) {
      return [sourceMesh];
    }

    const normals = sourceMesh.getVerticesData(VertexBuffer.NormalKind);
    const uvs = sourceMesh.getVerticesData(VertexBuffer.UVKind);
    const uv2s = sourceMesh.getVerticesData(VertexBuffer.UV2Kind);
    const tangents = sourceMesh.getVerticesData(VertexBuffer.TangentKind);
    const colors = sourceMesh.getVerticesData(VertexBuffer.ColorKind);

    const vertexCount = positions.length / 3;
    const triangleCount = indices.length / 3;

    // Disjoint-set union-find for connected triangle clusters
    const parent = new Int32Array(triangleCount);
    for (let i = 0; i < triangleCount; i++) parent[i] = i;

    const find = (i: number): number => {
      let root = i;
      while (root !== parent[root]) root = parent[root];
      let curr = i;
      while (curr !== root) {
        const nxt = parent[curr];
        parent[curr] = root;
        curr = nxt;
      }
      return root;
    };

    const union = (i: number, j: number) => {
      const rootI = find(i);
      const rootJ = find(j);
      if (rootI !== rootJ) parent[rootI] = rootJ;
    };

    // Quantize 3D positions to bridge split normals, UV seams, and color seams
    const vertToPosId = new Int32Array(vertexCount);
    const posMap = new Map<string, number>();

    for (let v = 0; v < vertexCount; v++) {
      const x = Math.round(positions[v * 3] * 10000);
      const y = Math.round(positions[v * 3 + 1] * 10000);
      const z = Math.round(positions[v * 3 + 2] * 10000);
      const key = `${x}_${y}_${z}`;
      let pid = posMap.get(key);
      if (pid === undefined) {
        pid = posMap.size;
        posMap.set(key, pid);
      }
      vertToPosId[v] = pid;
    }

    // Connect triangles that share an edge in 3D space
    const edgeToTriangles = new Map<string, number[]>();
    for (let t = 0; t < triangleCount; t++) {
      const p0 = vertToPosId[indices[t * 3]];
      const p1 = vertToPosId[indices[t * 3 + 1]];
      const p2 = vertToPosId[indices[t * 3 + 2]];

      const e0 = p0 < p1 ? `${p0}_${p1}` : `${p1}_${p0}`;
      const e1 = p1 < p2 ? `${p1}_${p2}` : `${p2}_${p1}`;
      const e2 = p2 < p0 ? `${p2}_${p0}` : `${p0}_${p2}`;

      for (const edgeKey of [e0, e1, e2]) {
        let arr = edgeToTriangles.get(edgeKey);
        if (!arr) {
          arr = [];
          edgeToTriangles.set(edgeKey, arr);
        }
        arr.push(t);
      }
    }

    for (const [, triList] of edgeToTriangles) {
      const first = triList[0];
      for (let k = 1; k < triList.length; k++) {
        union(first, triList[k]);
      }
    }

    const clusters = new Map<number, number[]>();
    for (let t = 0; t < triangleCount; t++) {
      const root = find(t);
      let arr = clusters.get(root);
      if (!arr) {
        arr = [];
        clusters.set(root, arr);
      }
      arr.push(t);
    }

    if (clusters.size <= 1) {
      return [sourceMesh];
    }

    const separatedMeshes: Mesh[] = [];
    const baseName = sourceMesh.name.replace(/_part\d+$/, '');
    let partNum = 1;

    // Submesh & Material mapping
    const sourceSubMeshes = sourceMesh.subMeshes || [];
    const isMultiMat = sourceMesh.material instanceof MultiMaterial;
    const multiMat = isMultiMat ? (sourceMesh.material as MultiMaterial) : null;

    const getTriangleMaterialInfo = (t: number): { materialIndex: number; material: Material | null } => {
      const offset = t * 3;
      if (sourceSubMeshes.length > 0) {
        for (const sm of sourceSubMeshes) {
          if (offset >= sm.indexStart && offset < sm.indexStart + sm.indexCount) {
            const matIdx = sm.materialIndex;
            const mat = (multiMat ? multiMat.subMaterials[matIdx] : null) || sm.getMaterial() || sourceMesh.material;
            return { materialIndex: matIdx, material: mat };
          }
        }
      }
      return { materialIndex: 0, material: sourceMesh.material };
    };

    for (const [, triList] of clusters) {
      // Analyze materials used in this cluster
      const matGroups = new Map<number, { material: Material | null; triangles: number[] }>();
      for (const t of triList) {
        const { materialIndex, material } = getTriangleMaterialInfo(t);
        let group = matGroups.get(materialIndex);
        if (!group) {
          group = { material, triangles: [] };
          matGroups.set(materialIndex, group);
        }
        group.triangles.push(t);
      }

      const hasMultipleMaterials = matGroups.size > 1;
      const newIndices: number[] = [];
      const newPositions: number[] = [];
      const newNormals: number[] = normals ? [] : [];
      const newUVs: number[] = uvs ? [] : [];
      const newUV2s: number[] = uv2s ? [] : [];
      const newTangents: number[] = tangents ? [] : [];
      const newColors: number[] = colors ? [] : [];

      const oldToNewVertMap = new Map<number, number>();
      const subMeshRanges: { materialIndex: number; indexStart: number; indexCount: number }[] = [];

      for (const [matIdx, group] of matGroups) {
        const rangeStart = newIndices.length;

        for (const t of group.triangles) {
          for (let j = 0; j < 3; j++) {
            const oldV = indices[t * 3 + j];
            let newV = oldToNewVertMap.get(oldV);
            if (newV === undefined) {
              newV = newPositions.length / 3;
              oldToNewVertMap.set(oldV, newV);

              newPositions.push(positions[oldV * 3], positions[oldV * 3 + 1], positions[oldV * 3 + 2]);
              if (normals) {
                newNormals.push(normals[oldV * 3], normals[oldV * 3 + 1], normals[oldV * 3 + 2]);
              }
              if (uvs) {
                newUVs.push(uvs[oldV * 2], uvs[oldV * 2 + 1]);
              }
              if (uv2s) {
                newUV2s.push(uv2s[oldV * 2], uv2s[oldV * 2 + 1]);
              }
              if (tangents) {
                newTangents.push(tangents[oldV * 4], tangents[oldV * 4 + 1], tangents[oldV * 4 + 2], tangents[oldV * 4 + 3]);
              }
              if (colors) {
                newColors.push(colors[oldV * 4], colors[oldV * 4 + 1], colors[oldV * 4 + 2], colors[oldV * 4 + 3]);
              }
            }
            newIndices.push(newV);
          }
        }

        const rangeCount = newIndices.length - rangeStart;
        subMeshRanges.push({ materialIndex: matIdx, indexStart: rangeStart, indexCount: rangeCount });
      }

      const partMesh = new Mesh(`${baseName}_part${partNum++}`, this.host.scene, sourceMesh.parent);
      const vd = new VertexData();
      vd.positions = newPositions;
      vd.indices = newIndices;
      if (normals) vd.normals = newNormals;
      if (uvs) vd.uvs = newUVs;
      if (uv2s) vd.uvs2 = newUV2s;
      if (tangents) vd.tangents = newTangents;
      if (colors) vd.colors = newColors;

      vd.applyToMesh(partMesh, true);

      if (colors) {
        partMesh.hasVertexAlpha = sourceMesh.hasVertexAlpha;
        if ((sourceMesh as any).useVertexColors !== undefined) {
          (partMesh as any).useVertexColors = (sourceMesh as any).useVertexColors;
        }
      }

      if (!hasMultipleMaterials) {
        const singleMat = [...matGroups.values()][0]?.material || sourceMesh.material;
        partMesh.material = singleMat;
        partMesh.subMeshes = [new SubMesh(0, 0, newPositions.length / 3, 0, newIndices.length, partMesh)];
      } else {
        partMesh.material = sourceMesh.material;
        partMesh.subMeshes = [];
        const totalVerts = newPositions.length / 3;
        for (const range of subMeshRanges) {
          new SubMesh(range.materialIndex, 0, totalVerts, range.indexStart, range.indexCount, partMesh);
        }
      }

      partMesh.position.copyFrom(sourceMesh.position);
      if (sourceMesh.rotationQuaternion) {
        partMesh.rotationQuaternion = sourceMesh.rotationQuaternion.clone();
      } else {
        partMesh.rotation.copyFrom(sourceMesh.rotation);
      }
      partMesh.scaling.copyFrom(sourceMesh.scaling);

      this.centerMeshPivot(partMesh);
      separatedMeshes.push(partMesh);
    }

    return separatedMeshes;
  }

  public separateSelectedLooseParts(): Mesh[] {
    const targetMeshes: Mesh[] = [];
    const nodes = this.host.selectedNodes.length > 0 ? this.host.selectedNodes : this.host.selectedMesh ? [this.host.selectedMesh] : [];

    for (const node of nodes) {
      if (node instanceof Mesh && !this.host.isEditorHelper(node) && !node.isDisposed() && node.getTotalVertices() > 0) {
        if (!targetMeshes.includes(node)) targetMeshes.push(node);
      }
      const children = node.getChildMeshes ? node.getChildMeshes() : [];
      for (const cm of children) {
        if (cm instanceof Mesh && !this.host.isEditorHelper(cm) && !cm.isDisposed() && cm.getTotalVertices() > 0) {
          if (!targetMeshes.includes(cm)) targetMeshes.push(cm);
        }
      }
    }

    if (targetMeshes.length === 0) {
      this.host.events.onToast?.('Please select a mesh to separate.', 'warning');
      return [];
    }

    this.host.events.onStatusChanged?.('Analyzing connected geometry components...', true);

    const allNewParts: Mesh[] = [];
    const sourcesReplaced: Mesh[] = [];

    for (const sourceMesh of targetMeshes) {
      const parts = this.separateMeshLooseParts(sourceMesh);
      if (parts.length > 1) {
        sourcesReplaced.push(sourceMesh);
        for (const p of parts) {
          allNewParts.push(p);
          this.host.importedMeshes.push(p);
        }
        const origIdx = this.host.importedMeshes.indexOf(sourceMesh);
        if (origIdx !== -1) this.host.importedMeshes.splice(origIdx, 1);
        sourceMesh.setEnabled(false);
      }
    }

    if (allNewParts.length === 0) {
      this.host.events.onStatusChanged?.('Ready', false);
      this.host.events.onToast?.(
        targetMeshes.length === 1
          ? 'Mesh is already a single unified piece (no separate parts detected).'
          : 'Selected meshes are already unified pieces (no separate parts detected).',
        'info'
      );
      return targetMeshes;
    }

    this.host.recordAction({
      name: `Separate Loose Parts (${allNewParts.length} parts)`,
      undo: () => {
        for (const p of allNewParts) {
          const idx = this.host.importedMeshes.indexOf(p);
          if (idx !== -1) this.host.importedMeshes.splice(idx, 1);
          p.setEnabled(false);
        }
        for (const sm of sourcesReplaced) {
          if (!this.host.importedMeshes.includes(sm)) this.host.importedMeshes.push(sm);
          sm.setEnabled(true);
        }
        this.host.selectNodes(sourcesReplaced);
      },
      redo: () => {
        for (const sm of sourcesReplaced) {
          const idx = this.host.importedMeshes.indexOf(sm);
          if (idx !== -1) this.host.importedMeshes.splice(idx, 1);
          sm.setEnabled(false);
        }
        for (const p of allNewParts) {
          if (!this.host.importedMeshes.includes(p)) this.host.importedMeshes.push(p);
          p.setEnabled(true);
        }
        this.host.selectNodes(allNewParts);
      },
    });

    this.host.selectNodes(allNewParts);
    this.host.updateStats();
    this.host.events.onStatusChanged?.('Ready', false);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(
      `Separated into ${allNewParts.length} individual parts!`,
      'success'
    );
    return allNewParts;
  }

  public mergeSelectedMeshes(): Mesh | null {
    const selected =
      this.host.selectedNodes.length > 0
        ? [...this.host.selectedNodes]
        : this.host.selectedMesh
        ? [this.host.selectedMesh]
        : [];

    const meshesToMerge: Mesh[] = [];
    const affectedParentNodes: TransformNode[] = [];

    for (const node of selected) {
      if (node instanceof Mesh && !this.host.isEditorHelper(node) && !node.isDisposed() && node.getTotalVertices() > 0) {
        if (!meshesToMerge.includes(node)) meshesToMerge.push(node);
      } else if (node instanceof TransformNode && !this.host.isEditorHelper(node) && !node.isDisposed()) {
        if (!affectedParentNodes.includes(node)) affectedParentNodes.push(node);
      }
      const children = node.getChildMeshes ? node.getChildMeshes() : [];
      for (const cm of children) {
        if (cm instanceof Mesh && !this.host.isEditorHelper(cm) && !cm.isDisposed() && cm.getTotalVertices() > 0) {
          if (!meshesToMerge.includes(cm)) meshesToMerge.push(cm);
        }
      }
    }

    if (meshesToMerge.length < 2) {
      this.host.events.onToast?.(
        meshesToMerge.length === 1
          ? 'Only 1 mesh found in selection. Need at least 2 meshes to merge.'
          : 'Please select at least 2 meshes (or a parent node containing multiple meshes) to merge.',
        'warning'
      );
      return null;
    }

    this.host.events.onStatusChanged?.('Merging meshes...', true);
    this.host.clearSelectionProxy();

    for (const m of meshesToMerge) {
      m.computeWorldMatrix(true);
    }
    normalizeMeshesForMerge(meshesToMerge, { ensureNormals: true });

    const firstMesh = meshesToMerge[0];
    const targetParent = firstMesh.parent;

    // Merge meshes into a single mesh; multiMultiMaterials preserves individual materials as subMeshes
    const merged = Mesh.MergeMeshes(
      meshesToMerge,
      false,
      true,
      undefined,
      false,
      true
    );

    if (!merged) {
      this.host.events.onStatusChanged?.('Ready', false);
      this.host.events.onToast?.('Failed to merge meshes.', 'error');
      return null;
    }

    const baseName = meshesToMerge[0].name.replace(/_merged(_\d+)?$/, '');
    merged.name = `${baseName}_merged`;
    merged.parent = targetParent;
    this.host.importedMeshes.push(merged);

    // Deselect source meshes before disabling them
    this.host.selectNodes([]);

    for (const m of meshesToMerge) {
      m.setEnabled(false);
      const idx = this.host.importedMeshes.indexOf(m);
      if (idx !== -1) this.host.importedMeshes.splice(idx, 1);
    }

    // Never disable targetParent or any of its ancestors, otherwise `merged` inherits
    // isEnabled(true) === false and disappears from the scene and all exports.
    const mergedAncestors = new Set<any>();
    let ancestor: any = targetParent;
    while (ancestor) {
      mergedAncestors.add(ancestor);
      ancestor = ancestor.parent;
    }
    const parentsToDisable = affectedParentNodes.filter((g) => !mergedAncestors.has(g));

    for (const g of parentsToDisable) {
      g.setEnabled(false);
      const idx = this.host.groups.indexOf(g);
      if (idx !== -1) this.host.groups.splice(idx, 1);
    }

    this.host.recordAction({
      name: `Merge Meshes (${meshesToMerge.length} meshes)`,
      undo: () => {
        this.host.clearSelectionProxy();
        const idx = this.host.importedMeshes.indexOf(merged);
        if (idx !== -1) this.host.importedMeshes.splice(idx, 1);
        merged.setEnabled(false);

        for (const m of meshesToMerge) {
          if (!this.host.importedMeshes.includes(m)) this.host.importedMeshes.push(m);
          m.setEnabled(true);
        }
        for (const g of parentsToDisable) {
          g.setEnabled(true);
          if (this.host.isGroupNode(g) && !this.host.groups.includes(g)) this.host.groups.push(g);
        }
        this.host.selectNodes(meshesToMerge);
      },
      redo: () => {
        this.host.clearSelectionProxy();
        for (const m of meshesToMerge) {
          const idx = this.host.importedMeshes.indexOf(m);
          if (idx !== -1) this.host.importedMeshes.splice(idx, 1);
          m.setEnabled(false);
        }
        for (const g of parentsToDisable) {
          g.setEnabled(false);
          const idx = this.host.groups.indexOf(g);
          if (idx !== -1) this.host.groups.splice(idx, 1);
        }
        if (!this.host.importedMeshes.includes(merged)) this.host.importedMeshes.push(merged);
        merged.setEnabled(true);
        this.host.selectMesh(merged);
      },
    });

    this.host.selectMesh(merged);
    this.host.updateStats();
    this.host.events.onStatusChanged?.('Ready', false);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Merged ${meshesToMerge.length} meshes into "${merged.name}"!`, 'success');
    return merged;
  }

  public separateSelectedSubMeshes(): Mesh[] {
    if (!this.host.selectedMesh) {
      this.host.events.onToast?.('Please select a mesh with submeshes to separate.', 'warning');
      return [];
    }
    const sourceMesh = this.host.selectedMesh;
    if (!sourceMesh.subMeshes || sourceMesh.subMeshes.length <= 1) {
      this.host.events.onToast?.('Selected mesh has only 1 submesh. Trying loose parts separation instead.', 'info');
      return this.separateSelectedLooseParts();
    }
    return this.splitAllSubMeshesOnSelected();
  }

  public splitAllSubMeshesOnSelected(): Mesh[] {
    if (!this.host.selectedMesh) return [];
    const sourceMesh = this.host.selectedMesh;
    const subMeshes = sourceMesh.subMeshes;
    if (!subMeshes || subMeshes.length <= 1) return [sourceMesh];

    const newMeshes: Mesh[] = [];
    this.host.runWithoutRecording(() => {
      for (let i = 0; i < subMeshes.length; i++) {
        const part = this.extractSelectedSubMesh(i, false);
        if (part) newMeshes.push(part);
      }
    });

    const origIdx = this.host.importedMeshes.indexOf(sourceMesh);
    if (origIdx !== -1) this.host.importedMeshes.splice(origIdx, 1);
    sourceMesh.setEnabled(false);

    this.host.recordAction({
      name: `Split SubMeshes "${sourceMesh.name}" (${newMeshes.length})`,
      undo: () => {
        this.host.clearSelectionProxy();
        for (const p of newMeshes) {
          if (!p.isDisposed()) p.setEnabled(false);
          const idx = this.host.importedMeshes.indexOf(p);
          if (idx !== -1) this.host.importedMeshes.splice(idx, 1);
        }
        if (!sourceMesh.isDisposed()) {
          sourceMesh.setEnabled(true);
          if (!this.host.importedMeshes.includes(sourceMesh)) this.host.importedMeshes.push(sourceMesh);
          this.host.selectMesh(sourceMesh);
        }
      },
      redo: () => {
        this.host.clearSelectionProxy();
        if (!sourceMesh.isDisposed()) sourceMesh.setEnabled(false);
        const idx = this.host.importedMeshes.indexOf(sourceMesh);
        if (idx !== -1) this.host.importedMeshes.splice(idx, 1);
        for (const p of newMeshes) {
          if (!p.isDisposed()) {
            p.setEnabled(true);
            if (!this.host.importedMeshes.includes(p)) this.host.importedMeshes.push(p);
          }
        }
        this.host.selectNodes(newMeshes);
      },
    });

    this.host.selectNodes(newMeshes);
    this.host.updateStats();
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Split mesh into ${newMeshes.length} submesh pieces!`, 'success');
    return newMeshes;
  }

  public extractSelectedSubMesh(subMeshIndex?: number, selectResult: boolean = true): Mesh | null {
    if (!this.host.selectedMesh) {
      this.host.events.onToast?.('Please select a mesh first.', 'warning');
      return null;
    }
    const sourceMesh = this.host.selectedMesh;
    const targetIdx = subMeshIndex !== undefined ? subMeshIndex : this.host.selectedSubMeshId || 0;
    const subMesh = sourceMesh.subMeshes?.[targetIdx];
    if (!subMesh) {
      this.host.events.onToast?.('No submesh found at this index.', 'warning');
      return null;
    }

    const indices = sourceMesh.getIndices();
    const positions = sourceMesh.getVerticesData(VertexBuffer.PositionKind);
    if (!indices || !positions) return null;

    const normals = sourceMesh.getVerticesData(VertexBuffer.NormalKind);
    const uvs = sourceMesh.getVerticesData(VertexBuffer.UVKind);

    const subIndices = indices.slice(subMesh.indexStart, subMesh.indexStart + subMesh.indexCount);
    const newPositions: number[] = [];
    const newNormals: number[] = normals ? [] : [];
    const newUVs: number[] = uvs ? [] : [];
    const newIndices: number[] = [];

    const map = new Map<number, number>();
    for (let i = 0; i < subIndices.length; i++) {
      const oldIdx = subIndices[i];
      let newIdx = map.get(oldIdx);
      if (newIdx === undefined) {
        newIdx = newPositions.length / 3;
        map.set(oldIdx, newIdx);
        newPositions.push(positions[oldIdx * 3], positions[oldIdx * 3 + 1], positions[oldIdx * 3 + 2]);
        if (normals) {
          newNormals.push(normals[oldIdx * 3], normals[oldIdx * 3 + 1], normals[oldIdx * 3 + 2]);
        }
        if (uvs) {
          newUVs.push(uvs[oldIdx * 2], uvs[oldIdx * 2 + 1]);
        }
      }
      newIndices.push(newIdx);
    }

    const partMesh = new Mesh(`${sourceMesh.name}_submesh_${targetIdx}`, this.host.scene, sourceMesh.parent);
    const vd = new VertexData();
    vd.positions = newPositions;
    vd.indices = newIndices;
    if (normals) vd.normals = newNormals;
    if (uvs) vd.uvs = newUVs;
    vd.applyToMesh(partMesh, true);

    const mat = subMesh.getMaterial();
    partMesh.material = mat || sourceMesh.material;
    partMesh.position.copyFrom(sourceMesh.position);
    if (sourceMesh.rotationQuaternion) {
      partMesh.rotationQuaternion = sourceMesh.rotationQuaternion.clone();
    } else {
      partMesh.rotation.copyFrom(sourceMesh.rotation);
    }
    partMesh.scaling.copyFrom(sourceMesh.scaling);

    this.centerMeshPivot(partMesh);
    this.host.importedMeshes.push(partMesh);

    this.host.recordAction({
      name: `Extract SubMesh "${partMesh.name}"`,
      undo: () => {
        this.host.clearSelectionProxy();
        if (!partMesh.isDisposed()) partMesh.setEnabled(false);
        const idx = this.host.importedMeshes.indexOf(partMesh);
        if (idx !== -1) this.host.importedMeshes.splice(idx, 1);
        if (!sourceMesh.isDisposed()) this.host.selectMesh(sourceMesh, targetIdx);
      },
      redo: () => {
        this.host.clearSelectionProxy();
        if (!partMesh.isDisposed()) {
          partMesh.setEnabled(true);
          if (!this.host.importedMeshes.includes(partMesh)) this.host.importedMeshes.push(partMesh);
          if (selectResult) this.host.selectMesh(partMesh);
        }
      },
    });

    if (selectResult) {
      this.host.selectMesh(partMesh);
      this.host.events.onToast?.(`Extracted submesh as "${partMesh.name}"!`, 'success');
      this.host.events.onSceneModified?.();
    }
    return partMesh;
  }

  public deleteSelectedSubMesh(): void {
    if (!this.host.selectedMesh || this.host.selectedSubMeshId === null) {
      this.host.events.onToast?.('Please pick a specific submesh first to delete it.', 'warning');
      return;
    }
    const sourceMesh = this.host.selectedMesh;
    const subMeshId = this.host.selectedSubMeshId;
    const subMesh = sourceMesh.subMeshes?.[subMeshId];
    if (!subMesh) return;

    const indices = sourceMesh.getIndices();
    if (!indices) return;

    const beforeSnap = captureMeshSurfaceSnapshot(sourceMesh);

    const nextIndices = [
      ...indices.slice(0, subMesh.indexStart),
      ...indices.slice(subMesh.indexStart + subMesh.indexCount),
    ];

    sourceMesh.setIndices(nextIndices);
    sourceMesh.subMeshes.splice(subMeshId, 1);
    this.host.selectedSubMeshId = null;

    const afterSnap = captureMeshSurfaceSnapshot(sourceMesh);
    this.host.recordAction({
      name: `Delete SubMesh ${subMeshId} from "${sourceMesh.name}"`,
      undo: () => {
        if (sourceMesh.isDisposed()) return;
        restoreMeshSurfaceSnapshot(sourceMesh, beforeSnap);
        this.host.selectMesh(sourceMesh, subMeshId);
      },
      redo: () => {
        if (sourceMesh.isDisposed()) return;
        restoreMeshSurfaceSnapshot(sourceMesh, afterSnap);
        this.host.selectMesh(sourceMesh, null);
      },
    });

    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Deleted submesh ${subMeshId} from "${sourceMesh.name}".`, 'success');
  }

  /* =========================================================================
     8. PRIMITIVES & SPAWNING
     ========================================================================= */
  public createPrimitive(config: PrimitiveConfig): Mesh {
    const baseName = (config.name?.trim() || config.shape).replace(/\s+/g, '_');
    const uniqueName = `${baseName}_${Date.now().toString().slice(-4)}`;
    let mesh: Mesh;

    const diameter = config.diameter !== undefined ? config.diameter : config.size;
    const tess = config.tessellation || 24;
    const subs = config.subdivisions || 2;

    switch (config.shape) {
      case 'Sphere':
        mesh = MeshBuilder.CreateSphere(uniqueName, { diameter, segments: subs || tess }, this.host.scene);
        break;
      case 'Cylinder':
        mesh = MeshBuilder.CreateCylinder(uniqueName, { height: config.height, diameter, tessellation: tess }, this.host.scene);
        break;
      case 'Cone':
        mesh = MeshBuilder.CreateCylinder(uniqueName, { height: config.height, diameterTop: 0, diameterBottom: diameter, tessellation: tess }, this.host.scene);
        break;
      case 'Capsule':
        mesh = MeshBuilder.CreateCapsule(uniqueName, { height: config.height, radius: diameter * 0.5, tessellation: tess }, this.host.scene);
        break;
      case 'Torus':
        mesh = MeshBuilder.CreateTorus(uniqueName, { diameter, thickness: config.thickness || (diameter * 0.25), tessellation: tess }, this.host.scene);
        break;
      case 'TorusKnot':
        mesh = MeshBuilder.CreateTorusKnot(uniqueName, { radius: diameter * 0.4, tube: config.thickness || 0.1, radialSegments: tess }, this.host.scene);
        break;
      case 'Plane':
        mesh = MeshBuilder.CreatePlane(uniqueName, { width: config.width || config.size, height: config.height || config.size }, this.host.scene);
        break;
      case 'Disc':
        mesh = MeshBuilder.CreateDisc(uniqueName, { radius: diameter * 0.5, tessellation: tess }, this.host.scene);
        break;
      case 'Ground':
        mesh = MeshBuilder.CreateGround(uniqueName, { width: config.width || config.size, height: config.depth || config.size, subdivisions: subs }, this.host.scene);
        break;
      case 'Polyhedron':
        mesh = MeshBuilder.CreatePolyhedron(uniqueName, { type: config.polyType ?? 1, size: (config.size || 1) * 0.5 }, this.host.scene);
        break;
      case 'Box':
      default:
        mesh = MeshBuilder.CreateBox(uniqueName, { width: config.width, height: config.height, depth: config.depth }, this.host.scene);
        break;
    }

    const mat = new PBRMaterial(`${uniqueName}_mat`, this.host.scene);
    mat.albedoColor = Color3.FromHexString(config.color || '#4f8cf6');
    mat.roughness = config.roughness !== undefined ? config.roughness : 0.4;
    mat.metallic = config.metallic !== undefined ? config.metallic : 0.1;
    mat.backFaceCulling = false;
    mesh.material = mat;

    // Center pivot
    const prevSelected = [...this.host.selectedNodes];
    this.centerMeshPivot(mesh);
    this.host.importedMeshes.push(mesh);
    this.host.selectMesh(mesh);

    this.host.recordAction({
      name: `Create ${config.shape} "${mesh.name}"`,
      undo: () => {
        this.host.clearSelectionProxy();
        if (!mesh.isDisposed()) mesh.setEnabled(false);
        const idx = this.host.importedMeshes.indexOf(mesh);
        if (idx !== -1) this.host.importedMeshes.splice(idx, 1);
        this.host.selectNodes(prevSelected.filter((n) => !n.isDisposed()));
      },
      redo: () => {
        this.host.clearSelectionProxy();
        if (!mesh.isDisposed()) {
          mesh.setEnabled(true);
          if (!this.host.importedMeshes.includes(mesh)) this.host.importedMeshes.push(mesh);
          this.host.selectMesh(mesh);
        }
      },
    });

    if (this.host.viewportShadingMode !== 'textured' && !this.host.viewportShadingSuspendedForExport) {
      this.host.applyViewportShadingToMesh(mesh);
    }
    this.host.updateStats();
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Created ${config.shape} "${mesh.name}"!`, 'success');
    return mesh;
  }

  public startPlacementMode(config?: PrimitiveConfig): void {
    this.host.isPlaceModeActive = true;
    this.pendingPlacementConfig = config || null;
    this.host.events.onToast?.('Click anywhere in scene to place mesh (Esc to cancel).', 'info');
  }

  public cancelPlacementMode(): void {
    this.host.isPlaceModeActive = false;
    this.pendingPlacementConfig = null;
    this.host.events.onToast?.('Placement mode cancelled.', 'info');
  }

  public handlePlacementPointer(pointerInfo: PointerInfo): void {
    const pick = pointerInfo.pickInfo;
    if (pick && pick.hit && pick.pickedPoint) {
      this.host.isPlaceModeActive = false;
      const cfg = this.pendingPlacementConfig || {
        shape: 'Box' as const,
        size: 1,
        width: 1,
        height: 1,
        depth: 1,
        subdivisions: 1,
        tessellation: 24,
        color: '#4f8cf6',
      };
      this.pendingPlacementConfig = null;
      const mesh = this.createPrimitive(cfg);
      mesh.position.copyFrom(pick.pickedPoint);
      this.host.selectMesh(mesh);
    }
  }

  /* =========================================================================
     9. CSG2 BOOLEAN SCULPTING
     ========================================================================= */
  public async initCSG2(): Promise<boolean> {
    if (this.host.csg2Initialized) return true;
    try {
      await InitializeCSG2Async();
      this.host.csg2Initialized = true;
      return true;
    } catch (err) {
      console.warn('CSG2 wasm init failed:', err);
      return false;
    }
  }

  public addQuickCutter(shape: 'Box' | 'Cylinder' | 'Sphere', targetMeshName?: string): Mesh {
    let target: Mesh | undefined;
    if (targetMeshName && targetMeshName !== 'None') {
      target = this.host.importedMeshes.find((m) => m.name === targetMeshName);
    }
    if (!target && this.host.selectedMesh && !this.host.isEditorHelper(this.host.selectedMesh) && this.host.selectedMesh.getTotalVertices() > 0) {
      target = this.host.selectedMesh;
    }
    if (!target) {
      target = this.host.importedMeshes.find((m) => !this.host.isEditorHelper(m) && m.name !== '__root__' && m.getTotalVertices() > 0);
    }

    const uniqueId = Date.now().toString().slice(-4);
    const cutterName = `Cutter_${shape}_${uniqueId}`;
    let cutterMesh: Mesh;

    let pos = new Vector3(0, 1, 0);
    let scaleDim = 1.0;
    if (target) {
      target.computeWorldMatrix(true);
      const bbox = target.getBoundingInfo().boundingBox;
      pos = bbox.centerWorld.clone();
      const ext = bbox.extendSizeWorld;
      scaleDim = Math.max(0.4, Math.min(ext.x, ext.y, ext.z) * 1.2);
    }

    if (shape === 'Box') {
      cutterMesh = MeshBuilder.CreateBox(cutterName, { size: scaleDim }, this.host.scene);
    } else if (shape === 'Cylinder') {
      cutterMesh = MeshBuilder.CreateCylinder(cutterName, { height: scaleDim * 1.5, diameter: scaleDim, tessellation: 24 }, this.host.scene);
    } else {
      cutterMesh = MeshBuilder.CreateSphere(cutterName, { diameter: scaleDim * 1.2, segments: 24 }, this.host.scene);
    }

    // Translucent glowing sculpting cutter material
    const cutterMat = new PBRMaterial(`${cutterName}_mat`, this.host.scene);
    cutterMat.albedoColor = new Color3(1.0, 0.4, 0.1);
    cutterMat.emissiveColor = new Color3(0.9, 0.3, 0.05);
    cutterMat.alpha = 0.65;
    cutterMat.roughness = 0.3;
    cutterMat.metallic = 0.1;
    cutterMat.backFaceCulling = false;
    cutterMesh.material = cutterMat;

    const prevSelected = [...this.host.selectedNodes];
    cutterMesh.position.copyFrom(pos);
    cutterMesh.computeWorldMatrix(true);
    this.centerMeshPivot(cutterMesh);

    this.host.importedMeshes.push(cutterMesh);
    this.host.selectMesh(cutterMesh);

    this.host.recordAction({
      name: `Add ${shape} Cutter "${cutterName}"`,
      undo: () => {
        this.host.clearSelectionProxy();
        if (!cutterMesh.isDisposed()) cutterMesh.setEnabled(false);
        const idx = this.host.importedMeshes.indexOf(cutterMesh);
        if (idx !== -1) this.host.importedMeshes.splice(idx, 1);
        this.host.selectNodes(prevSelected.filter((n) => !n.isDisposed()));
      },
      redo: () => {
        this.host.clearSelectionProxy();
        if (!cutterMesh.isDisposed()) {
          cutterMesh.setEnabled(true);
          if (!this.host.importedMeshes.includes(cutterMesh)) this.host.importedMeshes.push(cutterMesh);
          this.host.selectMesh(cutterMesh);
        }
      },
    });

    this.host.updateStats();
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Added ${shape} cutter "${cutterName}". Transform it into place, then click Subtract / Cut!`, 'success');

    return cutterMesh;
  }

  public ensureMeshHasCSGGeometry(mesh: Mesh | string | null | undefined): Mesh | null {
    if (!mesh) return null;
    if (typeof mesh === 'string') {
      const found =
        this.host.importedMeshes.find((m) => m.name === mesh && !m.isDisposed()) ||
        (this.host.scene?.getMeshByName(mesh) as Mesh | null);
      if (!found) return null;
      mesh = found;
    }
    if (typeof mesh !== 'object') return null;
    if (typeof (mesh as any).isDisposed === 'function' && (mesh as any).isDisposed()) return null;

    const hasVertexApi =
      typeof (mesh as any).getTotalVertices === 'function' &&
      typeof (mesh as any).isVerticesDataPresent === 'function';

    // If mesh has 0 vertices, no positions, or is a TransformNode container, check child geometry
    if (!hasVertexApi || mesh.getTotalVertices() === 0 || !mesh.isVerticesDataPresent(VertexBuffer.PositionKind)) {
      if (typeof (mesh as any).getChildMeshes !== 'function') return null;
      const childMeshes = (mesh as any).getChildMeshes(
        false,
        (c: any) =>
          c instanceof Mesh &&
          typeof c.isDisposed === 'function' &&
          !c.isDisposed() &&
          c.getTotalVertices() > 0 &&
          c.isVerticesDataPresent(VertexBuffer.PositionKind)
      ) as Mesh[];
      if (childMeshes.length === 1) {
        return childMeshes[0];
      }
      if (childMeshes.length > 1) {
        for (const cm of childMeshes) {
          cm.computeWorldMatrix(true);
        }
        normalizeMeshesForMerge(childMeshes, { ensureNormals: true });
        const merged = Mesh.MergeMeshes(childMeshes, false, true, undefined, false, true);
        if (merged) {
          for (const cm of childMeshes) {
            if (!cm.isDisposed()) cm.setEnabled(false);
          }
          merged.name = mesh.name || 'Merged_CSG_Source';
          const idx = this.host.importedMeshes.indexOf(mesh);
          if (idx !== -1) {
            this.host.importedMeshes.splice(idx, 1, merged);
          } else {
            this.host.importedMeshes.push(merged);
          }
          return merged;
        }
      }
      return null;
    }

    // Ensure indices exist for CSG/CSG2
    const indices = mesh.getIndices();
    if (!indices || indices.length === 0) {
      const vertexCount = mesh.getTotalVertices();
      const newIndices: number[] = new Array(vertexCount);
      for (let i = 0; i < vertexCount; i++) {
        newIndices[i] = i;
      }
      mesh.setIndices(newIndices);
    }

    // Ensure normals exist
    if (!mesh.isVerticesDataPresent(VertexBuffer.NormalKind)) {
      mesh.createNormals(true);
    }

    return mesh;
  }

  public async performCSGOperation(
    targetMesh: Mesh | string | Promise<Mesh | null>,
    toolMesh: Mesh | string | Promise<Mesh | null>,
    op: 'subtract' | 'union' | 'intersect',
    keepToolMesh: boolean = false,
    options?: {
      nonDestructive?: boolean;
      bevelWidth?: number;
      bevelSegments?: number;
      angleThresholdDeg?: number;
    }
  ): Promise<Mesh | null> {
    const resolvedTarget = await Promise.resolve(targetMesh as any);
    const resolvedTool = await Promise.resolve(toolMesh as any);

    if (!resolvedTarget || !resolvedTool) {
      this.host.events.onToast?.('Please specify both a target mesh and a cutter mesh.', 'warning');
      return null;
    }
    if (resolvedTarget === resolvedTool) {
      this.host.events.onToast?.('Target mesh and tool mesh cannot be the same mesh.', 'warning');
      return null;
    }

    const targetLabel = typeof resolvedTarget === 'string' ? resolvedTarget : resolvedTarget?.name || 'Target';
    const toolLabel = typeof resolvedTool === 'string' ? resolvedTool : resolvedTool?.name || 'Tool';

    const validTarget = this.ensureMeshHasCSGGeometry(resolvedTarget);
    if (!validTarget) {
      this.host.events.onStatusChanged?.('Ready', false);
      this.host.events.onToast?.(`Target mesh "${targetLabel}" has no 3D vertices/geometry. Please select a valid solid mesh.`, 'warning');
      return null;
    }

    const validTool = this.ensureMeshHasCSGGeometry(resolvedTool);
    if (!validTool) {
      this.host.events.onStatusChanged?.('Ready', false);
      this.host.events.onToast?.(`Tool mesh "${toolLabel}" has no 3D vertices/geometry. Please select a valid solid mesh.`, 'warning');
      return null;
    }

    if (validTarget === validTool) {
      this.host.events.onStatusChanged?.('Ready', false);
      this.host.events.onToast?.('Target mesh and tool mesh cannot be the same mesh.', 'warning');
      return null;
    }

    this.host.events.onStatusChanged?.(`Executing CSG ${op}...`, true);

    validTarget.computeWorldMatrix(true);
    validTool.computeWorldMatrix(true);

    const originalTargetSnapshot =
      options?.nonDestructive !== false ? captureMeshSnapshot(validTarget) : undefined;
    const origTargetName = validTarget.name;
    const origToolName = validTool.name;

    const targetMat = validTarget.material;
    const targetParent = validTarget.parent;
    const newName = `${validTarget.name}_${op}_${Date.now().toString().slice(-4)}`;

    let resultMesh: Mesh | null = null;

    // Attempt CSG2 (fast Manifold wasm engine) first if ready
    if (this.host.csg2Initialized || (typeof IsCSG2Ready === 'function' && IsCSG2Ready())) {
      try {
        const targetCSG2 = CSG2.FromMesh(validTarget, false);
        const toolCSG2 = CSG2.FromMesh(validTool, false);
        let resCSG2: CSG2;

        if (op === 'subtract') {
          resCSG2 = targetCSG2.subtract(toolCSG2);
        } else if (op === 'union') {
          resCSG2 = targetCSG2.add(toolCSG2);
        } else {
          resCSG2 = targetCSG2.intersect(toolCSG2);
        }

        resultMesh = resCSG2.toMesh(newName, this.host.scene, { rebuildNormals: true });
        resCSG2.dispose();
        targetCSG2.dispose();
        toolCSG2.dispose();
      } catch (err) {
        console.warn('CSG2 operation note (trying legacy CSG fallback):', err);
        resultMesh = null;
      }
    }

    // Fallback to legacy CSG
    if (!resultMesh) {
      try {
        const targetCSG = CSG.FromMesh(validTarget);
        const toolCSG = CSG.FromMesh(validTool);
        let resCSG: CSG;

        if (op === 'subtract') {
          resCSG = targetCSG.subtract(toolCSG);
        } else if (op === 'union') {
          resCSG = targetCSG.union(toolCSG);
        } else {
          resCSG = targetCSG.intersect(toolCSG);
        }

        resultMesh = resCSG.toMesh(newName, targetMat, this.host.scene);
      } catch (errLegacy: any) {
        console.error('CSG operation failed completely:', errLegacy);
        this.host.events.onStatusChanged?.('Ready', false);
        this.host.events.onToast?.(`CSG ${op} failed: ${errLegacy?.message || 'Invalid or non-manifold geometry'}`, 'error');
        return null;
      }
    }

    if (!resultMesh) {
      this.host.events.onStatusChanged?.('Ready', false);
      this.host.events.onToast?.(`CSG ${op} failed to produce a valid mesh.`, 'error');
      return null;
    }

    // Preserve material and hierarchy
    if (targetMat && !resultMesh.material) {
      resultMesh.material = targetMat;
    }
    if (resultMesh.material) {
      resultMesh.material.backFaceCulling = false;
    }
    resultMesh.parent = targetParent;
    resultMesh.computeWorldMatrix(true);
    this.centerMeshPivot(resultMesh);

    // Store Non-Destructive CSG & Bevel Modifier metadata on resultMesh
    const unbeveledBaseSnapshot = captureMeshSnapshot(resultMesh);
    const nonDestructiveMeta: NonDestructiveCSGMetadata = {
      isNonDestructive: options?.nonDestructive !== false,
      operation: op,
      targetMeshName: origTargetName,
      toolMeshName: origToolName,
      originalTargetSnapshot,
      unbeveledBaseSnapshot,
      bevel: {
        enabled: (options?.bevelWidth || 0) > 0,
        width: options?.bevelWidth || 0,
        segments: options?.bevelSegments || 2,
        angleThresholdDeg: options?.angleThresholdDeg ?? 30,
        sharpEdgeCount: 0,
      },
    };
    if (!resultMesh.metadata) resultMesh.metadata = {};
    resultMesh.metadata.nonDestructiveCSG = nonDestructiveMeta;

    if (options?.bevelWidth && options.bevelWidth > 0) {
      this.host.runWithoutRecording(() => {
        this.applyNonDestructiveBevel(resultMesh!, {
          width: options.bevelWidth!,
          segments: options.bevelSegments || 2,
          angleThresholdDeg: options.angleThresholdDeg ?? 30,
          nonDestructive: nonDestructiveMeta.isNonDestructive,
        });
      });
    }

    const targetMeshObj = resolvedTarget instanceof Mesh ? resolvedTarget : validTarget;
    const toolMeshObj = resolvedTool instanceof Mesh ? resolvedTool : validTool;

    // Detach gizmos and highlights from target before disabling
    this.host.clearSelectionProxy();
    this.host.attachGizmoTarget(null);
    if (this.host.selectedMesh === validTarget || this.host.selectedMesh === targetMeshObj) {
      this.host.highlightLayer.removeMesh(validTarget);
      if (validTarget !== targetMeshObj) this.host.highlightLayer.removeMesh(targetMeshObj);
      this.host.selectedMesh = null;
    }

    // Track meshes disabled/removed so Undo can restore them cleanly
    const removedMeshes: Mesh[] = [];
    const removedFromImported: Mesh[] = [];
    const disableAndTrack = (m: Mesh) => {
      if (m.isDisposed()) return;
      if (!removedMeshes.includes(m)) removedMeshes.push(m);
      const idx = this.host.importedMeshes.indexOf(m);
      if (idx !== -1) {
        this.host.importedMeshes.splice(idx, 1);
        if (!removedFromImported.includes(m)) removedFromImported.push(m);
      }
      m.setEnabled(false);
    };

    // Replace target in importedMeshes
    const targetIdx = this.host.importedMeshes.indexOf(validTarget);
    if (targetIdx !== -1) {
      this.host.importedMeshes.splice(targetIdx, 1, resultMesh);
      removedFromImported.push(validTarget);
      removedMeshes.push(validTarget);
      validTarget.setEnabled(false);
    } else {
      const origIdx = this.host.importedMeshes.indexOf(targetMeshObj);
      if (origIdx !== -1) {
        this.host.importedMeshes.splice(origIdx, 1, resultMesh);
        removedFromImported.push(targetMeshObj);
        removedMeshes.push(targetMeshObj);
        targetMeshObj.setEnabled(false);
      } else {
        this.host.importedMeshes.push(resultMesh);
      }
    }
    if (targetMeshObj !== validTarget) {
      disableAndTrack(targetMeshObj);
    }
    if (!removedMeshes.includes(validTarget) && !validTarget.isDisposed()) {
      removedMeshes.push(validTarget);
      validTarget.setEnabled(false);
    }

    // Soft-disable tool mesh unless user toggled 'keepToolMesh'
    if (!keepToolMesh) {
      if (this.host.selectedMesh === validTool || this.host.selectedMesh === toolMeshObj) {
        this.host.highlightLayer.removeMesh(validTool);
        if (validTool !== toolMeshObj) this.host.highlightLayer.removeMesh(toolMeshObj);
        this.host.selectedMesh = null;
      }
      disableAndTrack(validTool);
      if (toolMeshObj !== validTool) {
        disableAndTrack(toolMeshObj);
      }
    }

    const finalResultMesh = resultMesh;
    this.host.recordAction({
      name: `CSG ${op} "${origTargetName}"`,
      undo: () => {
        this.host.clearSelectionProxy();
        if (!finalResultMesh.isDisposed()) finalResultMesh.setEnabled(false);
        const resIdx = this.host.importedMeshes.indexOf(finalResultMesh);
        if (resIdx !== -1) this.host.importedMeshes.splice(resIdx, 1);

        for (const m of removedMeshes) {
          if (!m.isDisposed()) m.setEnabled(true);
        }
        for (const m of removedFromImported) {
          if (!m.isDisposed() && !this.host.importedMeshes.includes(m)) {
            this.host.importedMeshes.push(m);
          }
        }
        const restoreSelection = [validTarget, ...(keepToolMesh ? [] : [validTool])].filter((m) => !m.isDisposed());
        this.host.selectNodes(restoreSelection);
      },
      redo: () => {
        this.host.clearSelectionProxy();
        for (const m of removedMeshes) {
          if (!m.isDisposed()) m.setEnabled(false);
          const idx = this.host.importedMeshes.indexOf(m);
          if (idx !== -1) this.host.importedMeshes.splice(idx, 1);
        }
        if (!finalResultMesh.isDisposed()) {
          finalResultMesh.setEnabled(true);
          if (!this.host.importedMeshes.includes(finalResultMesh)) {
            this.host.importedMeshes.push(finalResultMesh);
          }
          this.host.selectMesh(finalResultMesh);
        }
      },
    });

    this.host.selectMesh(resultMesh);
    this.host.updateStats();
    this.host.events.onStatusChanged?.('Ready', false);
    this.host.events.onSceneModified?.();
    this.host.events.onToast?.(`Constructive Solid Geometry ${op} successful: Created "${resultMesh.name}"!`, 'success');

    return resultMesh;
  }

  public async applyCSGOperation(op: CSGOperationType): Promise<Mesh | null> {
    if (this.host.selectedNodes.length < 2) {
      this.host.events.onToast?.('Please select at least 2 meshes for sculpting (first selected is base).', 'warning');
      return null;
    }

    const meshes = this.host.selectedNodes.filter((n): n is Mesh => n instanceof Mesh && !this.host.isEditorHelper(n));
    if (meshes.length < 2) {
      this.host.events.onToast?.('Constructive Solid Geometry requires at least 2 valid meshes.', 'warning');
      return null;
    }

    return this.performCSGOperation(meshes[0], meshes[1], op as 'subtract' | 'union' | 'intersect');
  }

  /**
   * Applies or updates a Non-Destructive Bevel Modifier (Chamfer / Fillet) on `mesh`
   * without destroying the underlying base mesh geometry.
   */
  public applyNonDestructiveBevel(
    mesh: Mesh,
    options: BevelModifierOptions
  ): { mesh: Mesh; sharpEdgeCount: number } {
    if (!mesh || mesh.isDisposed()) {
      return { mesh, sharpEdgeCount: 0 };
    }

    if (!mesh.metadata) mesh.metadata = {};
    let ndMeta: NonDestructiveCSGMetadata | undefined = mesh.metadata.nonDestructiveCSG;
    if (!ndMeta || !ndMeta.unbeveledBaseSnapshot) {
      const snap = captureMeshSnapshot(mesh);
      ndMeta = {
        isNonDestructive: options.nonDestructive !== false,
        operation: 'bevel_only',
        targetMeshName: mesh.name,
        originalTargetSnapshot: snap,
        unbeveledBaseSnapshot: snap,
        bevel: {
          enabled: true,
          width: options.width,
          segments: options.segments,
          angleThresholdDeg: options.angleThresholdDeg ?? 30,
          sharpEdgeCount: 0,
        },
      };
      mesh.metadata.nonDestructiveCSG = ndMeta;
    }

    const preBevelSnap = captureMeshSnapshot(mesh);
    const preBevelSurfaceSnapshot = captureMeshSurfaceSnapshot(mesh);
    const { snapshot: beveledSnap, sharpEdgeCount } = computeBeveledSnapshot(
      ndMeta.unbeveledBaseSnapshot,
      options
    );

    restoreMeshSnapshot(mesh, beveledSnap);
    ensureVertexAttributesMatchPositions(mesh, preBevelSurfaceSnapshot);
    const postBevelSurfaceSnapshot = captureMeshSurfaceSnapshot(mesh);
    ndMeta.bevel = {
      enabled: options.width > 0,
      width: options.width,
      segments: options.segments,
      angleThresholdDeg: options.angleThresholdDeg ?? 30,
      sharpEdgeCount,
    };

    this.host.recordAction({
      name: `Bevel Modifier (${mesh.name}, w=${options.width.toFixed(2)})`,
      undo: () => {
        if (!mesh.isDisposed()) {
          restoreMeshSnapshot(mesh, preBevelSnap);
          ensureVertexAttributesMatchPositions(mesh, preBevelSurfaceSnapshot, true);
          this.host.updateStats();
          this.host.events.onSceneModified?.();
        }
      },
      redo: () => {
        if (!mesh.isDisposed()) {
          restoreMeshSnapshot(mesh, beveledSnap);
          ensureVertexAttributesMatchPositions(mesh, postBevelSurfaceSnapshot, true);
          this.host.updateStats();
          this.host.events.onSceneModified?.();
        }
      },
    });

    this.host.updateStats();
    this.host.events.onSceneModified?.();
    return { mesh, sharpEdgeCount };
  }

  /**
   * Non-destructively reverts `mesh` back to its un-beveled base (or pre-CSG original base).
   */
  public revertNonDestructiveMesh(mesh: Mesh, restorePreCSG: boolean = false): boolean {
    if (!mesh || mesh.isDisposed()) return false;
    const ndMeta: NonDestructiveCSGMetadata | undefined = mesh.metadata?.nonDestructiveCSG;
    if (!ndMeta) return false;

    const targetSnap =
      restorePreCSG && ndMeta.originalTargetSnapshot
        ? ndMeta.originalTargetSnapshot
        : ndMeta.unbeveledBaseSnapshot;
    if (!targetSnap) return false;

    const preRevertSnap = captureMeshSnapshot(mesh);
    const preRevertSurfaceSnapshot = captureMeshSurfaceSnapshot(mesh);
    restoreMeshSnapshot(mesh, targetSnap);
    ensureVertexAttributesMatchPositions(mesh, preRevertSurfaceSnapshot);
    const postRevertSurfaceSnapshot = captureMeshSurfaceSnapshot(mesh);
    ndMeta.bevel.enabled = false;
    ndMeta.bevel.width = 0;

    this.host.recordAction({
      name: `Revert Non-Destructive Base (${mesh.name})`,
      undo: () => {
        if (!mesh.isDisposed()) {
          restoreMeshSnapshot(mesh, preRevertSnap);
          ensureVertexAttributesMatchPositions(mesh, preRevertSurfaceSnapshot, true);
          this.host.updateStats();
          this.host.events.onSceneModified?.();
        }
      },
      redo: () => {
        if (!mesh.isDisposed()) {
          restoreMeshSnapshot(mesh, targetSnap);
          ensureVertexAttributesMatchPositions(mesh, postRevertSurfaceSnapshot, true);
          this.host.updateStats();
          this.host.events.onSceneModified?.();
        }
      },
    });

    this.host.updateStats();
    this.host.events.onSceneModified?.();
    return true;
  }}
