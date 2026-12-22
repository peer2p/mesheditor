import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bone, Matrix, Mesh, NullEngine, Skeleton, TransformNode, Vector3, VertexBuffer } from '@babylonjs/core';
import { MeshEditorService } from '../../src/MeshEditorService';
import {
  createMeshSkinningContext,
  getSkinnedVertexWorldPosition,
} from '../../src/geometry/vertexSkinningUtils';

describe('Facet & Vertex Editor on rigged/posed skinned meshes', () => {
  let canvas: HTMLCanvasElement;
  let service: MeshEditorService;

  beforeEach(() => {
    canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 600;
    document.body.appendChild(canvas);
    service = new MeshEditorService(canvas, {}, new NullEngine() as any);
  });

  afterEach(() => {
    service.dispose();
    canvas.remove();
  });

  function createPosedSkinnedTriangle(): { mesh: Mesh; boneNode: TransformNode } {
    const mesh = new Mesh('skinned_hand_patch', service.scene);
    // Bind-pose triangle near x=1..2, y=0..1, z=0
    mesh.setVerticesData(
      VertexBuffer.PositionKind,
      [
        1, 0, 0,
        2, 0, 0,
        1, 1, 0,
      ],
      true
    );
    mesh.setVerticesData(
      VertexBuffer.NormalKind,
      [
        0, 0, 1,
        0, 0, 1,
        0, 0, 1,
      ],
      true
    );
    mesh.setIndices([0, 1, 2]);
    // 100% weight on bone 0 for all 3 vertices
    mesh.setVerticesData(VertexBuffer.MatricesIndicesKind, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], true);
    mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], true);

    const skeleton = new Skeleton('hand_skel', 'hand_skel_id', service.scene);
    // Bone rest pose at origin (identity), then posed via linked TransformNode moved +5 on X and rotated 90° around Z
    const bone = new Bone('hand_bone', skeleton, null, Matrix.Identity());
    const boneNode = new TransformNode('hand_bone_node', service.scene);
    bone.linkTransformNode(boneNode);

    // Pose the bone far away from bind pose (like an animated arm/hand)
    boneNode.position.set(-3, 2, 1.5);
    boneNode.rotation.set(0, 0, Math.PI / 2);
    boneNode.computeWorldMatrix(true);

    mesh.skeleton = skeleton;
    skeleton.prepare();
    return { mesh, boneNode };
  }

  it('places vertex handles and face highlight at the posed skinned world positions instead of bind pose', () => {
    const { mesh } = createPosedSkinnedTriangle();
    service.selectMesh(mesh);
    service.toggleFacetEditor(true);
    service.setFacetEditMode('vertex');

    const ctx = createMeshSkinningContext(mesh);
    expect(ctx.hasSkinning).toBe(true);

    const expectedV0 = getSkinnedVertexWorldPosition(ctx, 0, new Vector3(1, 0, 0));
    const expectedV1 = getSkinnedVertexWorldPosition(ctx, 1, new Vector3(2, 0, 0));
    const expectedV2 = getSkinnedVertexWorldPosition(ctx, 2, new Vector3(1, 1, 0));

    // Verify posed position is far from bind pose (1, 0, 0)
    expect(Vector3.Distance(expectedV0, new Vector3(1, 0, 0))).toBeGreaterThan(3);

    expect(service.vertexHandles.length).toBe(3);
    const handle0 = service.vertexHandles.find((h) => (h as any).metadata?.vertexIndex === 0)!;
    const handle1 = service.vertexHandles.find((h) => (h as any).metadata?.vertexIndex === 1)!;
    const handle2 = service.vertexHandles.find((h) => (h as any).metadata?.vertexIndex === 2)!;

    expect(Vector3.Distance(handle0.position, expectedV0)).toBeLessThan(1e-4);
    expect(Vector3.Distance(handle1.position, expectedV1)).toBeLessThan(1e-4);
    expect(Vector3.Distance(handle2.position, expectedV2)).toBeLessThan(1e-4);

    // Face highlight outline should also match skinned world positions
    service.highlightFace(mesh, 0);
    expect(service.facetHighlightMesh).not.toBeNull();
    const outlinePositions = service.facetHighlightMesh!.getVerticesData(VertexBuffer.PositionKind)!;
    const outlineP0 = new Vector3(outlinePositions[0], outlinePositions[1], outlinePositions[2]);
    expect(Vector3.Distance(outlineP0, expectedV0)).toBeLessThan(1e-4);
  });

  it('selects closest vertex and moves vertices accurately in posed skinned world space with undo/redo', () => {
    const { mesh } = createPosedSkinnedTriangle();
    service.selectMesh(mesh);
    service.toggleFacetEditor(true);
    service.setFacetEditMode('vertex');

    const ctx = createMeshSkinningContext(mesh);
    const expectedV1 = getSkinnedVertexWorldPosition(ctx, 1, new Vector3(2, 0, 0));

    // Pick near the posed position of vertex #1
    service.selectClosestVertex(mesh, expectedV1.add(new Vector3(0.02, -0.01, 0)), 0);
    expect(service.selectedVertexIndex).toBe(1);
    expect(service.vertexGizmoNode).not.toBeNull();
    expect(Vector3.Distance(service.vertexGizmoNode!.position, expectedV1)).toBeLessThan(1e-4);

    // Drag the vertex gizmo by (+0.5, +0.25, -0.5) in world space
    const targetWorld = expectedV1.add(new Vector3(0.5, 0.25, -0.5));
    service.onVertexDragStart();
    service.vertexGizmoNode!.position.copyFrom(targetWorld);
    service.handleVertexGizmoDrag();
    service.onVertexDragEnd();

    // After drag, the vertex's skinned world position must match targetWorld
    const updatedPositions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
    const updatedLocalV1 = new Vector3(updatedPositions[3], updatedPositions[4], updatedPositions[5]);
    const updatedWorldV1 = getSkinnedVertexWorldPosition(createMeshSkinningContext(mesh), 1, updatedLocalV1);
    expect(Vector3.Distance(updatedWorldV1, targetWorld)).toBeLessThan(1e-4);

    // Undo should restore both bind-pose position and posed gizmo position
    service.undo();
    const undonePositions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
    expect(undonePositions[3]).toBeCloseTo(2, 4);
    expect(undonePositions[4]).toBeCloseTo(0, 4);
    expect(undonePositions[5]).toBeCloseTo(0, 4);
    expect(Vector3.Distance(service.vertexGizmoNode!.position, expectedV1)).toBeLessThan(1e-4);

    // Redo should restore the dragged world position
    service.redo();
    expect(Vector3.Distance(service.vertexGizmoNode!.position, targetWorld)).toBeLessThan(1e-4);
  });
});
