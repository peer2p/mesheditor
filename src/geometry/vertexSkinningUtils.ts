import { Matrix, Mesh, Vector3, VertexBuffer } from '@babylonjs/core';

export interface MeshSkinningContext {
  mesh: Mesh;
  worldMatrix: Matrix;
  invWorldMatrix: Matrix | null;
  hasSkinning: boolean;
  boneMatrices: Float32Array | null;
  matricesIndices: ArrayLike<number> | null;
  matricesWeights: ArrayLike<number> | null;
  matricesIndicesExtra: ArrayLike<number> | null;
  matricesWeightsExtra: ArrayLike<number> | null;
}

/**
 * Captures the world matrix and active skeletal skinning buffers for a mesh so
 * multiple vertex transforms can be evaluated without redundant lookups.
 */
export function createMeshSkinningContext(mesh: Mesh): MeshSkinningContext {
  mesh.computeWorldMatrix(true);
  const worldMatrix = mesh.getWorldMatrix().clone();
  const skeleton = mesh.skeleton;

  if (skeleton) {
    skeleton.prepare();
    const boneMatrices = skeleton.getTransformMatrices(mesh);
    const matricesIndices = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind);
    const matricesWeights = mesh.getVerticesData(VertexBuffer.MatricesWeightsKind);

    if (boneMatrices && boneMatrices.length >= 16 && matricesIndices && matricesWeights) {
      const matricesIndicesExtra =
        mesh.numBoneInfluencers > 4
          ? mesh.getVerticesData(VertexBuffer.MatricesIndicesExtraKind)
          : null;
      const matricesWeightsExtra =
        mesh.numBoneInfluencers > 4
          ? mesh.getVerticesData(VertexBuffer.MatricesWeightsExtraKind)
          : null;

      return {
        mesh,
        worldMatrix,
        invWorldMatrix: null,
        hasSkinning: true,
        boneMatrices,
        matricesIndices,
        matricesWeights,
        matricesIndicesExtra,
        matricesWeightsExtra,
      };
    }
  }

  return {
    mesh,
    worldMatrix,
    invWorldMatrix: null,
    hasSkinning: false,
    boneMatrices: null,
    matricesIndices: null,
    matricesWeights: null,
    matricesIndicesExtra: null,
    matricesWeightsExtra: null,
  };
}

/**
 * Computes the blended bone skinning matrix for a single vertex in local bind space.
 * Returns null if the mesh is unskinned or the vertex has zero bone weight.
 */
export function getVertexSkinMatrix(
  ctx: MeshSkinningContext,
  vertexIndex: number
): Matrix | null {
  if (
    !ctx.hasSkinning ||
    !ctx.boneMatrices ||
    !ctx.matricesIndices ||
    !ctx.matricesWeights
  ) {
    return null;
  }

  const baseOffset = vertexIndex * 4;
  if (
    baseOffset < 0 ||
    baseOffset + 3 >= ctx.matricesIndices.length ||
    baseOffset + 3 >= ctx.matricesWeights.length
  ) {
    return null;
  }

  const boneCount = Math.floor(ctx.boneMatrices.length / 16);
  const m = new Float32Array(16);
  let totalWeight = 0;

  const accumulate = (indices: ArrayLike<number>, weights: ArrayLike<number>) => {
    for (let i = 0; i < 4; i++) {
      const weight = weights[baseOffset + i];
      if (!weight || weight <= 0) continue;
      const boneIdx = Math.round(indices[baseOffset + i]);
      if (boneIdx < 0 || boneIdx >= boneCount) continue;
      const matOffset = boneIdx * 16;
      for (let k = 0; k < 16; k++) {
        m[k] += ctx.boneMatrices![matOffset + k] * weight;
      }
      totalWeight += weight;
    }
  };

  accumulate(ctx.matricesIndices, ctx.matricesWeights);

  if (
    ctx.matricesIndicesExtra &&
    ctx.matricesWeightsExtra &&
    baseOffset + 3 < ctx.matricesIndicesExtra.length &&
    baseOffset + 3 < ctx.matricesWeightsExtra.length
  ) {
    accumulate(ctx.matricesIndicesExtra, ctx.matricesWeightsExtra);
  }

  if (totalWeight <= 1e-6) {
    return null;
  }

  return Matrix.FromArray(m, 0);
}

/**
 * Transforms a bind-pose local vertex position into world space, applying the
 * active skeletal pose if the mesh is skinned.
 */
export function getSkinnedVertexWorldPosition(
  ctx: MeshSkinningContext,
  vertexIndex: number,
  localPos: Vector3
): Vector3 {
  const skinMatrix = getVertexSkinMatrix(ctx, vertexIndex);
  if (skinMatrix) {
    const skinnedLocal = Vector3.TransformCoordinates(localPos, skinMatrix);
    return Vector3.TransformCoordinates(skinnedLocal, ctx.worldMatrix);
  }
  return Vector3.TransformCoordinates(localPos, ctx.worldMatrix);
}

/**
 * Transforms a target world-space position back into bind-pose local space,
 * inverting both the mesh world matrix and the vertex's active skinning matrix.
 */
export function worldToUnskinnedLocalPosition(
  ctx: MeshSkinningContext,
  vertexIndex: number,
  worldPos: Vector3
): Vector3 {
  const skinMatrix = getVertexSkinMatrix(ctx, vertexIndex);
  if (skinMatrix) {
    const combined = skinMatrix.multiply(ctx.worldMatrix);
    const det = combined.determinant();
    if (Number.isFinite(det) && Math.abs(det) > 1e-10) {
      const invCombined = combined.invert();
      return Vector3.TransformCoordinates(worldPos, invCombined);
    }
  }
  if (!ctx.invWorldMatrix) {
    ctx.invWorldMatrix = ctx.worldMatrix.clone().invert();
  }
  return Vector3.TransformCoordinates(worldPos, ctx.invWorldMatrix);
}
