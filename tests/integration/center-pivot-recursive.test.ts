import {
  Mesh,
  MeshBuilder,
  NullEngine,
  Quaternion,
  TransformNode,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MeshEditorService } from '../../src/MeshEditorService';

function shiftMeshVertices(mesh: Mesh, offset: Vector3): void {
  const positions = Array.from(mesh.getVerticesData(VertexBuffer.PositionKind)!);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] += offset.x;
    positions[i + 1] += offset.y;
    positions[i + 2] += offset.z;
  }
  mesh.setVerticesData(VertexBuffer.PositionKind, positions, true);
  mesh.computeWorldMatrix(true);
  mesh.refreshBoundingInfo();
}

function getWorldBounds(mesh: Mesh): { min: Vector3; max: Vector3; center: Vector3 } {
  mesh.computeWorldMatrix(true);
  mesh.refreshBoundingInfo();
  const bb = mesh.getBoundingInfo().boundingBox;
  return {
    min: bb.minimumWorld.clone(),
    max: bb.maximumWorld.clone(),
    center: bb.centerWorld.clone(),
  };
}

function expectVectorCloseTo(actual: Vector3, expected: Vector3, precision: number = 3): void {
  expect(actual.x).toBeCloseTo(expected.x, precision);
  expect(actual.y).toBeCloseTo(expected.y, precision);
  expect(actual.z).toBeCloseTo(expected.z, precision);
}

describe('Recursive Center Pivot on TransformNodes', () => {
  let canvas: HTMLCanvasElement;
  let engine: NullEngine;
  let service: MeshEditorService;
  let onToast: ReturnType<
    typeof vi.fn<(message: string, type: 'info' | 'success' | 'warning' | 'error') => void>
  >;

  beforeEach(() => {
    canvas = document.createElement('canvas');
    canvas.id = 'renderCanvas';
    document.body.appendChild(canvas);

    onToast = vi.fn<(message: string, type: 'info' | 'success' | 'warning' | 'error') => void>();
    engine = new NullEngine();
    service = new MeshEditorService(
      canvas,
      {
        onSelectionChanged: vi.fn(),
        onSceneModified: vi.fn(),
        onHistoryChanged: vi.fn(),
        onToast,
        onStatsUpdated: vi.fn(),
      },
      engine
    );
  });

  afterEach(() => {
    service.dispose();
    canvas.remove();
  });

  it('recursively centers nested TransformNodes and child meshes while preserving world geometry and supporting single-step undo/redo', () => {
    const root = new TransformNode('RootGroup', service.scene);
    const subGroup = new TransformNode('SubGroup', service.scene);
    subGroup.parent = root;

    // Box1: local origin at (0,0,0), vertices shifted by (+10, 0, 0) -> world center (10, 0, 0), bounds [9..11, -1..1, -1..1]
    const box1 = MeshBuilder.CreateBox('Box1', { size: 2 }, service.scene);
    box1.parent = subGroup;
    shiftMeshVertices(box1, new Vector3(10, 0, 0));

    // Box2: local position at (14, 0, 0), vertices centered -> world center (14, 0, 0), bounds [13..15, -1..1, -1..1]
    const box2 = MeshBuilder.CreateBox('Box2', { size: 2 }, service.scene);
    box2.parent = subGroup;
    box2.position.set(14, 0, 0);

    // Box3: direct child of root, vertices shifted by (0, +6, 0) -> world center (0, 6, 0), bounds [-1..1, 5..7, -1..1]
    const box3 = MeshBuilder.CreateBox('Box3', { size: 2 }, service.scene);
    box3.parent = root;
    shiftMeshVertices(box3, new Vector3(0, 6, 0));

    service.importedMeshes.push(box1, box2, box3);
    service.groups.push(root, subGroup);

    const beforeBox1 = getWorldBounds(box1);
    const beforeBox2 = getWorldBounds(box2);
    const beforeBox3 = getWorldBounds(box3);

    service.selectNodes([root]);
    const stackBefore = service.undoStack.length;
    service.centerSelectedPivot();

    // Must record a single undo step
    expect(service.undoStack.length).toBe(stackBefore + 1);

    // World bounds of every mesh must stay completely stationary
    const afterBox1 = getWorldBounds(box1);
    const afterBox2 = getWorldBounds(box2);
    const afterBox3 = getWorldBounds(box3);
    expectVectorCloseTo(afterBox1.min, beforeBox1.min);
    expectVectorCloseTo(afterBox1.max, beforeBox1.max);
    expectVectorCloseTo(afterBox2.min, beforeBox2.min);
    expectVectorCloseTo(afterBox2.max, beforeBox2.max);
    expectVectorCloseTo(afterBox3.min, beforeBox3.min);
    expectVectorCloseTo(afterBox3.max, beforeBox3.max);

    // Every mesh's pivot (absolute position) matches its own visual center
    expectVectorCloseTo(box1.getAbsolutePosition(), new Vector3(10, 0, 0));
    expectVectorCloseTo(box2.getAbsolutePosition(), new Vector3(14, 0, 0));
    expectVectorCloseTo(box3.getAbsolutePosition(), new Vector3(0, 6, 0));

    // SubGroup pivot matches combined bounds center of Box1 + Box2: ([9..15], [-1..1], [-1..1]) -> (12, 0, 0)
    subGroup.computeWorldMatrix(true);
    expectVectorCloseTo(subGroup.getAbsolutePosition(), new Vector3(12, 0, 0));

    // RootGroup pivot matches combined bounds center of Box1 + Box2 + Box3: ([-1..15], [-1..7], [-1..1]) -> (7, 3, 0)
    root.computeWorldMatrix(true);
    expectVectorCloseTo(root.getAbsolutePosition(), new Vector3(7, 3, 0));

    // Selection remains on RootGroup
    expect(service.selectedNodes).toEqual([root]);

    // Single Undo restores all node positions and vertices
    service.undo();
    root.computeWorldMatrix(true);
    subGroup.computeWorldMatrix(true);
    box1.computeWorldMatrix(true);
    box2.computeWorldMatrix(true);
    box3.computeWorldMatrix(true);
    expectVectorCloseTo(root.getAbsolutePosition(), Vector3.Zero());
    expectVectorCloseTo(subGroup.getAbsolutePosition(), Vector3.Zero());
    expectVectorCloseTo(box1.getAbsolutePosition(), Vector3.Zero());
    expectVectorCloseTo(box2.getAbsolutePosition(), new Vector3(14, 0, 0));
    expectVectorCloseTo(box3.getAbsolutePosition(), Vector3.Zero());
    expectVectorCloseTo(getWorldBounds(box1).center, beforeBox1.center);
    expectVectorCloseTo(getWorldBounds(box2).center, beforeBox2.center);
    expectVectorCloseTo(getWorldBounds(box3).center, beforeBox3.center);

    // Redo re-centers everything identically
    service.redo();
    root.computeWorldMatrix(true);
    subGroup.computeWorldMatrix(true);
    expectVectorCloseTo(root.getAbsolutePosition(), new Vector3(7, 3, 0));
    expectVectorCloseTo(subGroup.getAbsolutePosition(), new Vector3(12, 0, 0));
    expectVectorCloseTo(box1.getAbsolutePosition(), new Vector3(10, 0, 0));
    expectVectorCloseTo(box3.getAbsolutePosition(), new Vector3(0, 6, 0));
    expectVectorCloseTo(getWorldBounds(box1).center, beforeBox1.center);
    expectVectorCloseTo(getWorldBounds(box3).center, beforeBox3.center);
  });

  it('handles rotated, non-uniformly scaled, and glTF-style negative-scale __root__ hierarchies accurately', () => {
    // Mimics Babylon glTF __root__ (0-vertex Mesh with 180 deg Y quaternion and (1, 1, -1) scaling)
    const gltfRoot = new Mesh('__root__', service.scene);
    gltfRoot.position.set(2, -1, 3);
    gltfRoot.rotationQuaternion = new Quaternion(0, 1, 0, 0);
    gltfRoot.scaling.set(1, 1, -1);

    const sub = new TransformNode('ArmatureNode', service.scene);
    sub.parent = gltfRoot;
    sub.position.set(1, 2, -1);
    sub.rotation.set(0.3, 0.7, -0.2);
    sub.scaling.set(2, 0.5, 1.5);

    const partA = MeshBuilder.CreateBox('PartA', { size: 2 }, service.scene);
    partA.parent = sub;
    shiftMeshVertices(partA, new Vector3(3, -2, 4));

    const partB = MeshBuilder.CreateBox('PartB', { size: 1 }, service.scene);
    partB.parent = sub;
    partB.position.set(-2, 4, 1);
    shiftMeshVertices(partB, new Vector3(1, 1, -2));

    service.importedMeshes.push(gltfRoot, partA, partB);

    const beforeA = getWorldBounds(partA);
    const beforeB = getWorldBounds(partB);
    const expectedCombinedCenter = Vector3.Minimize(beforeA.min, beforeB.min)
      .add(Vector3.Maximize(beforeA.max, beforeB.max))
      .scale(0.5);

    service.selectNodes([gltfRoot]);
    service.centerSelectedPivot();

    const afterA = getWorldBounds(partA);
    const afterB = getWorldBounds(partB);
    expectVectorCloseTo(afterA.min, beforeA.min, 2);
    expectVectorCloseTo(afterA.max, beforeA.max, 2);
    expectVectorCloseTo(afterB.min, beforeB.min, 2);
    expectVectorCloseTo(afterB.max, beforeB.max, 2);

    // Child mesh pivots centered to their world visual centers
    expectVectorCloseTo(partA.getAbsolutePosition(), beforeA.center, 2);
    expectVectorCloseTo(partB.getAbsolutePosition(), beforeB.center, 2);

    // Both intermediate TransformNode and 0-vertex __root__ centered to combined visual center
    sub.computeWorldMatrix(true);
    gltfRoot.computeWorldMatrix(true);
    expectVectorCloseTo(sub.getAbsolutePosition(), expectedCombinedCenter, 2);
    expectVectorCloseTo(gltfRoot.getAbsolutePosition(), expectedCombinedCenter, 2);

    // Undo restores exact original world bounds and original root position
    service.undo();
    gltfRoot.computeWorldMatrix(true);
    expectVectorCloseTo(gltfRoot.position, new Vector3(2, -1, 3), 2);
    expectVectorCloseTo(getWorldBounds(partA).center, beforeA.center, 2);
    expectVectorCloseTo(getWorldBounds(partB).center, beforeB.center, 2);
  });

  it('properly undoes vertex changes when a single child mesh ends up with net-zero local position change', () => {
    const group = new TransformNode('SingleChildGroup', service.scene);
    const box = MeshBuilder.CreateBox('ShiftedBox', { size: 2 }, service.scene);
    box.parent = group;
    shiftMeshVertices(box, new Vector3(5, 0, 0));
    service.importedMeshes.push(box);
    service.groups.push(group);

    const beforeBounds = getWorldBounds(box);

    service.selectNodes([group]);
    service.centerSelectedPivot();

    // Group moved to (5,0,0), box local position compensated back to (0,0,0), vertices centered at (0,0,0)
    expectVectorCloseTo(group.position, new Vector3(5, 0, 0));
    expectVectorCloseTo(box.position, Vector3.Zero());
    expectVectorCloseTo(getWorldBounds(box).center, beforeBounds.center);

    // Undo must restore BOTH group.position AND box vertices
    service.undo();
    expectVectorCloseTo(group.position, Vector3.Zero());
    expectVectorCloseTo(box.position, Vector3.Zero());
    expectVectorCloseTo(getWorldBounds(box).center, beforeBounds.center);
  });

  it('handles mesh-with-child-mesh hierarchies and keeps child meshes stationary in world space', () => {
    const parentMesh = MeshBuilder.CreateBox('ParentMesh', { size: 2 }, service.scene);
    shiftMeshVertices(parentMesh, new Vector3(4, 0, 0));

    const childMesh = MeshBuilder.CreateBox('ChildMesh', { size: 2 }, service.scene);
    childMesh.parent = parentMesh;
    childMesh.position.set(0, 6, 0);
    shiftMeshVertices(childMesh, new Vector3(0, 2, 0));

    service.importedMeshes.push(parentMesh, childMesh);

    const beforeParent = getWorldBounds(parentMesh);
    const beforeChild = getWorldBounds(childMesh);

    service.selectMesh(parentMesh);
    service.centerSelectedPivot();

    expectVectorCloseTo(parentMesh.getAbsolutePosition(), beforeParent.center);
    expectVectorCloseTo(childMesh.getAbsolutePosition(), beforeChild.center);
    expectVectorCloseTo(getWorldBounds(parentMesh).center, beforeParent.center);
    expectVectorCloseTo(getWorldBounds(childMesh).center, beforeChild.center);

    service.undo();
    expectVectorCloseTo(parentMesh.getAbsolutePosition(), Vector3.Zero());
    expectVectorCloseTo(childMesh.getAbsolutePosition(), new Vector3(0, 6, 0));
    expectVectorCloseTo(getWorldBounds(parentMesh).center, beforeParent.center);
    expectVectorCloseTo(getWorldBounds(childMesh).center, beforeChild.center);
  });

  it('supports multi-selection including mixed TransformNodes and redundant descendant selections', () => {
    const groupA = new TransformNode('GroupA', service.scene);
    const boxA = MeshBuilder.CreateBox('BoxA', { size: 2 }, service.scene);
    boxA.parent = groupA;
    shiftMeshVertices(boxA, new Vector3(-6, 0, 0));

    const boxB = MeshBuilder.CreateBox('BoxB', { size: 2 }, service.scene);
    shiftMeshVertices(boxB, new Vector3(8, 0, 0));

    service.importedMeshes.push(boxA, boxB);
    service.groups.push(groupA);

    const beforeA = getWorldBounds(boxA);
    const beforeB = getWorldBounds(boxB);

    // Select GroupA, its descendant BoxA, and standalone BoxB simultaneously
    service.selectNodes([groupA, boxA, boxB]);
    const stackBefore = service.undoStack.length;
    service.centerSelectedPivot();

    expect(service.undoStack.length).toBe(stackBefore + 1);
    expectVectorCloseTo(groupA.getAbsolutePosition(), new Vector3(-6, 0, 0));
    expectVectorCloseTo(boxA.getAbsolutePosition(), new Vector3(-6, 0, 0));
    expectVectorCloseTo(boxB.getAbsolutePosition(), new Vector3(8, 0, 0));
    expectVectorCloseTo(getWorldBounds(boxA).center, beforeA.center);
    expectVectorCloseTo(getWorldBounds(boxB).center, beforeB.center);

    service.undo();
    expectVectorCloseTo(groupA.getAbsolutePosition(), Vector3.Zero());
    expectVectorCloseTo(boxA.getAbsolutePosition(), Vector3.Zero());
    expectVectorCloseTo(boxB.getAbsolutePosition(), Vector3.Zero());
    expectVectorCloseTo(getWorldBounds(boxA).center, beforeA.center);
    expectVectorCloseTo(getWorldBounds(boxB).center, beforeB.center);
  });

  it('ignores soft-deleted disabled child meshes and warns on empty TransformNodes', () => {
    const group = new TransformNode('GroupWithDeletedChild', service.scene);
    const activeBox = MeshBuilder.CreateBox('ActiveBox', { size: 2 }, service.scene);
    activeBox.parent = group;
    activeBox.position.set(4, 0, 0);

    const deletedBox = MeshBuilder.CreateBox('DeletedBox', { size: 2 }, service.scene);
    deletedBox.parent = group;
    deletedBox.position.set(100, 0, 0);
    deletedBox.setEnabled(false);

    service.importedMeshes.push(activeBox);
    service.groups.push(group);

    service.selectNodes([group]);
    service.centerSelectedPivot();

    // Should center strictly to ActiveBox (4, 0, 0), ignoring disabled DeletedBox at x=100
    expectVectorCloseTo(group.getAbsolutePosition(), new Vector3(4, 0, 0));

    // Empty TransformNode should warn and not push to undo stack
    const emptyGroup = new TransformNode('EmptyGroup', service.scene);
    emptyGroup.position.set(3, 4, 5);
    service.groups.push(emptyGroup);
    service.selectNodes([emptyGroup]);

    const stackBefore = service.undoStack.length;
    onToast.mockClear();
    service.centerSelectedPivot();
    expect(service.undoStack.length).toBe(stackBefore);
    expectVectorCloseTo(emptyGroup.position, new Vector3(3, 4, 5));
    expect(onToast).toHaveBeenCalledWith(
      expect.stringContaining('No geometry found'),
      'warning'
    );
  });
});
