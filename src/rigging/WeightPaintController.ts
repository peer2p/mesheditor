import {
  Bone,
  Color3,
  FloatArray,
  LinesMesh,
  Matrix,
  Mesh,
  MeshBuilder,
  Node,
  Nullable,
  PointerEventTypes,
  PointerInfo,
  Quaternion,
  Scene,
  Skeleton,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import { MeshEditorService } from '../MeshEditorService';
import {
  AISmartRigLandmarks,
  analyzeMeshContour,
  buildContourFittedBipedSpecs,
  computeGeodesicSkinWeights,
  isBipedContourPreset,
  SemanticPartRule,
  SkinWeightMethod,
} from './SmartRigSolver';
import { AISmartRigPlan, analyzeMeshWithAISmartRig } from './AISmartRigService';

export type WeightBrushMode = 'add' | 'subtract' | 'smooth' | 'replace';
export type AutoRigPreset = 'humanoid' | 'chibi' | 'mixamo_65' | 'quadruped' | 'spine_chain';

export interface AutoRigOptions {
  useContourFit?: boolean;
  landmarks?: AISmartRigLandmarks;
  partRules?: SemanticPartRule[];
  smoothingIterations?: number;
  weightMethod?: SkinWeightMethod;
  autoRigidParts?: boolean;
  targetMeshes?: Mesh[];
}

export interface BoneNodeSpec {
  name: string;
  parentIndex: number; // -1 for root
  headWorldPos: Vector3;
  tailWorldPos: Vector3;
}

export interface WeightStats {
  meshName: string;
  hasSkeleton: boolean;
  boneCount: number;
  activeBoneName: string;
  activeBoneIndex: number;
  influencedVertexCount: number;
  averageActiveWeight: number;
}

/**
 * Controller for Skeleton Auto-Rigging, Envelope Skinning, Interactive 3D Weight Painting,
 * Weight Heatmap Visualization, and Real-Time Bone Pose Testing.
 */
export class WeightPaintController {
  public service: MeshEditorService;
  public scene: Scene;

  public isActive: boolean = false;
  public brushMode: WeightBrushMode = 'add';
  public radius: number = 0.35;
  public strength: number = 0.5;
  public targetWeight: number = 1.0;
  public symmetryX: boolean = true;
  public showHeatmap: boolean = true;
  public showBoneOverlay: boolean = true;
  public activeBoneIndex: number = 0;
  public weightMethod: SkinWeightMethod = 'geodesic';
  public useContourFit: boolean = true;
  public autoRigidParts: boolean = true;
  public smoothingIterations: number = 10;
  public activePartRules: SemanticPartRule[] = [];

  private isPainting: boolean = false;
  public get isStrokeActive(): boolean {
    return this.isPainting;
  }
  private activeMesh: Nullable<Mesh> = null;
  private strokePreStates: Map<Mesh, { indices: number[]; weights: number[] }> = new Map();

  private cursorRing: Nullable<Mesh> = null;
  private cursorSphere: Nullable<Mesh> = null;
  private symCursorRing: Nullable<Mesh> = null;
  private cursorMat: Nullable<StandardMaterial> = null;
  private cursorSphereMat: Nullable<StandardMaterial> = null;
  private pointerLeaveHandler: (() => void) | null = null;
  public boneOverlayMesh: Nullable<LinesMesh> = null;
  public activeBoneMarker: Nullable<Mesh> = null;

  private originalColorsMap: Map<Mesh, Nullable<number[]>> = new Map();
  private originalVertexColorFlag: Map<Mesh, boolean> = new Map();
  private originalMaterialMap: Map<Mesh, any> = new Map();
  private heatmapMaterial: Nullable<StandardMaterial> = null;

  public onStateChanged?: (isActive: boolean) => void;
  public onWeightsModified?: (mesh: Mesh, stats: WeightStats) => void;

  constructor(service: MeshEditorService) {
    this.service = service;
    this.scene = service.scene;
    this.initCursor();
    this.initPointerHandling();
  }

  private getBrushModeColor(): Color3 {
    switch (this.brushMode) {
      case 'subtract':
        return new Color3(0.22, 0.74, 0.97); // Sky blue
      case 'smooth':
        return new Color3(0.20, 0.83, 0.60); // Emerald green
      case 'replace':
        return new Color3(0.96, 0.45, 0.71); // Vivid magenta/pink
      case 'add':
      default:
        return new Color3(1.0, 0.55, 0.15); // Warm orange
    }
  }

  private updateCursorColor(): void {
    const color = this.getBrushModeColor();
    if (this.cursorMat && !(this.cursorMat as any)._isDisposed) {
      this.cursorMat.diffuseColor = color.clone();
      this.cursorMat.emissiveColor = color.clone();
    }
    if (this.cursorSphereMat && !(this.cursorSphereMat as any)._isDisposed) {
      this.cursorSphereMat.diffuseColor = color.clone();
      this.cursorSphereMat.emissiveColor = color.clone();
    }
  }

  private updateCursorScale(): void {
    const scale = this.radius / 0.35;
    if (this.cursorRing && !this.cursorRing.isDisposed()) {
      this.cursorRing.scaling.set(scale, scale, scale);
    }
    if (this.cursorSphere && !this.cursorSphere.isDisposed()) {
      this.cursorSphere.scaling.set(scale, scale, scale);
    }
    if (this.symCursorRing && !this.symCursorRing.isDisposed()) {
      this.symCursorRing.scaling.set(scale, scale, scale);
    }
  }

  private hideBrushCursors(): void {
    if (this.cursorRing && !this.cursorRing.isDisposed()) this.cursorRing.isVisible = false;
    if (this.cursorSphere && !this.cursorSphere.isDisposed()) this.cursorSphere.isVisible = false;
    if (this.symCursorRing && !this.symCursorRing.isDisposed()) this.symCursorRing.isVisible = false;
  }

  private initCursor(): void {
    if (this.cursorRing && !this.cursorRing.isDisposed()) return;

    const color = this.getBrushModeColor();

    // 1. Primary 3D surface torus ring (diameter = 2 * default radius 0.35 = 0.70)
    this.cursorRing = MeshBuilder.CreateTorus(
      'editor_weight_paint_cursor',
      { diameter: 0.7, thickness: 0.016, tessellation: 48 },
      this.scene
    );
    this.cursorMat = new StandardMaterial('editor_weight_paint_cursor_mat', this.scene);
    this.cursorMat.diffuseColor = color.clone();
    this.cursorMat.emissiveColor = color.clone();
    this.cursorMat.disableLighting = true;
    this.cursorMat.backFaceCulling = false;
    this.cursorRing.material = this.cursorMat;
    this.cursorRing.isPickable = false;
    this.cursorRing.isVisible = false;
    this.cursorRing.renderingGroupId = 2;
    (this.cursorRing as any).metadata = { isEditorHelper: true };

    // 2. Subtle translucent 3D brush influence sphere (shows exact 3D spherical falloff area)
    this.cursorSphere = MeshBuilder.CreateSphere(
      'editor_weight_paint_sphere',
      { diameter: 0.7, segments: 18 },
      this.scene
    );
    this.cursorSphereMat = new StandardMaterial('editor_weight_paint_sphere_mat', this.scene);
    this.cursorSphereMat.diffuseColor = color.clone();
    this.cursorSphereMat.emissiveColor = color.clone();
    this.cursorSphereMat.alpha = 0.14;
    this.cursorSphereMat.disableLighting = true;
    this.cursorSphereMat.backFaceCulling = true;
    this.cursorSphere.material = this.cursorSphereMat;
    this.cursorSphere.isPickable = false;
    this.cursorSphere.isVisible = false;
    this.cursorSphere.renderingGroupId = 1;
    (this.cursorSphere as any).metadata = { isEditorHelper: true };

    // 3. X-Mirror symmetry preview ring (cyan)
    this.symCursorRing = MeshBuilder.CreateTorus(
      'editor_weight_paint_sym_cursor',
      { diameter: 0.7, thickness: 0.012, tessellation: 40 },
      this.scene
    );
    const symMat = new StandardMaterial('editor_weight_paint_sym_mat', this.scene);
    symMat.diffuseColor = new Color3(0.3, 0.78, 1.0);
    symMat.emissiveColor = new Color3(0.3, 0.78, 1.0);
    symMat.alpha = 0.85;
    symMat.disableLighting = true;
    symMat.backFaceCulling = false;
    this.symCursorRing.material = symMat;
    this.symCursorRing.isPickable = false;
    this.symCursorRing.isVisible = false;
    this.symCursorRing.renderingGroupId = 2;
    (this.symCursorRing as any).metadata = { isEditorHelper: true };

    this.updateCursorScale();
  }

  public setRadius(newRadius: number): void {
    this.radius = Math.max(0.02, Math.min(newRadius, 3.0));
    this.updateCursorScale();
  }

  public setStrength(newStrength: number): void {
    this.strength = Math.max(0.02, Math.min(newStrength, 1.0));
  }

  public setBrushMode(mode: WeightBrushMode): void {
    this.brushMode = mode;
    this.updateCursorColor();
  }

  public setSymmetryX(enabled: boolean): void {
    this.symmetryX = enabled;
    if (!enabled && this.symCursorRing && !this.symCursorRing.isDisposed()) {
      this.symCursorRing.isVisible = false;
    }
  }

  public setActiveBoneIndex(index: number): void {
    this.activeBoneIndex = Math.max(0, index);
    const mesh = this.getActiveTargetMesh();
    if (mesh) {
      const targets = this.getTargetMeshes(mesh);
      if (this.showHeatmap && this.isActive) {
        for (const t of targets) {
          this.updateWeightHeatmap(t);
        }
      }
      if (this.showBoneOverlay && this.isActive) {
        this.refreshBoneOverlay(mesh);
      }
      this.onWeightsModified?.(mesh, this.analyzeWeights(mesh));
    }
  }

  public setActive(active: boolean): void {
    if (!active && !this.isActive) return;
    if (active) {
      this.service.deactivateOtherInteractive3DTools('weight');
    }
    this.isActive = active;
    if (active) {
      this.initCursor();
      this.updateCursorColor();
      this.updateCursorScale();
    }
    this.hideBrushCursors();

    const canvas = this.service.canvas;
    if (canvas) {
      canvas.style.cursor = active ? 'crosshair' : 'default';
    }

    const mesh = this.getActiveTargetMesh();
    const targets = this.getTargetMeshes(mesh);

    if (active) {
      this.service.gizmoManager?.attachToNode(null);
      if (this.service.highlightLayer) {
        this.service.highlightLayer.removeAllMeshes();
      }
      for (const t of targets) {
        if (this.showHeatmap) this.updateWeightHeatmap(t);
      }
      if (mesh && this.showBoneOverlay) this.refreshBoneOverlay(mesh);
    } else {
      if (this.isPainting) {
        this.endPaintStroke();
      }
      const meshesToRestore = new Set<Mesh>([
        ...targets,
        ...this.originalColorsMap.keys(),
        ...this.originalMaterialMap.keys(),
      ]);
      for (const m of meshesToRestore) {
        if (!m.isDisposed()) this.restoreOriginalVertexColors(m);
      }
      this.clearBoneOverlay();
      if (
        !this.service.isSceneInteractionLocked &&
        this.service.selectedMesh &&
        !this.service.isGizmoMesh(this.service.selectedMesh)
      ) {
        this.service.gizmoManager?.attachToNode(this.service.selectedMesh);
      }
    }

    this.onStateChanged?.(active);
  }

  public getActiveTargetMesh(): Nullable<Mesh> {
    if (
      this.service.selectedMesh &&
      !this.service.isEditorHelper(this.service.selectedMesh) &&
      !this.service.selectedMesh.isDisposed() &&
      this.service.selectedMesh.getTotalVertices() > 0
    ) {
      return this.service.selectedMesh;
    }
    const first = this.service.importedMeshes.find(
      (m) => !this.service.isEditorHelper(m) && !m.isDisposed() && m.getTotalVertices() > 0
    );
    return first || null;
  }

  /**
   * Returns all meshes in the scene that share the same skeleton or character group as `primaryMesh`.
   * Essential for multi-part models (e.g. Mario cap, head, body, hands, boots) so heatmaps,
   * bone influence stats, and weight painting operate simultaneously across the entire character!
   */
  public getTargetMeshes(primaryMesh?: Nullable<Mesh>): Mesh[] {
    const root = primaryMesh || this.getActiveTargetMesh();
    if (!root || root.isDisposed()) return [];

    const scene = root.getScene() || this.scene;
    if (root.skeleton) {
      const skel = root.skeleton;
      const skinnedMeshes = scene.meshes.filter(
        (m): m is Mesh =>
          m instanceof Mesh &&
          !m.isDisposed() &&
          !this.service.isEditorHelper(m) &&
          !this.service.isGizmoMesh(m) &&
          m !== this.service.gridMesh &&
          m.skeleton === skel &&
          m.getTotalVertices() > 0
      );
      if (skinnedMeshes.length > 0) return skinnedMeshes;
    }

    if (this.service.selectedNodes.length > 1) {
      const selected = this.service.selectedNodes.filter(
        (m): m is Mesh =>
          m instanceof Mesh &&
          !m.isDisposed() &&
          !this.service.isEditorHelper(m) &&
          !this.service.isGizmoMesh(m) &&
          m.getTotalVertices() > 0
      );
      if (selected.includes(root)) return selected;
    }

    if (root.parent) {
      const siblings = (root.parent.getChildMeshes() || []).filter(
        (m): m is Mesh =>
          m instanceof Mesh &&
          !m.isDisposed() &&
          !this.service.isEditorHelper(m) &&
          !this.service.isGizmoMesh(m) &&
          m !== this.service.gridMesh &&
          m.getTotalVertices() > 0
      );
      if (siblings.length > 1) return siblings;
    }

    const visibleMeshes = this.service.importedMeshes.filter(
      (m) =>
        m instanceof Mesh &&
        !this.service.isEditorHelper(m) &&
        !this.service.isGizmoMesh(m) &&
        !m.isDisposed() &&
        m.isVisible &&
        m.getTotalVertices() > 0
    );
    if (visibleMeshes.length > 1 && visibleMeshes.includes(root)) {
      return visibleMeshes;
    }

    return [root];
  }

  private isMatrixNearIdentity(mat: Matrix, eps: number = 1e-4): boolean {
    const m = mat.m;
    return (
      Math.abs(m[0] - 1) <= eps &&
      Math.abs(m[1]) <= eps &&
      Math.abs(m[2]) <= eps &&
      Math.abs(m[3]) <= eps &&
      Math.abs(m[4]) <= eps &&
      Math.abs(m[5] - 1) <= eps &&
      Math.abs(m[6]) <= eps &&
      Math.abs(m[7]) <= eps &&
      Math.abs(m[8]) <= eps &&
      Math.abs(m[9]) <= eps &&
      Math.abs(m[10] - 1) <= eps &&
      Math.abs(m[11]) <= eps &&
      Math.abs(m[12]) <= eps &&
      Math.abs(m[13]) <= eps &&
      Math.abs(m[14]) <= eps &&
      Math.abs(m[15] - 1) <= eps
    );
  }

  /**
   * Generates a complete hierarchical game-ready Skeleton fitted to `mesh`'s contour/bounding box
   * and binds smooth geodesic or envelope skin weights (4 bone influences per vertex).
   */
  public createAutoRig(
    mesh: Mesh,
    preset: AutoRigPreset = 'humanoid',
    options?: AutoRigOptions
  ): Skeleton {
    if (options?.weightMethod) this.weightMethod = options.weightMethod;
    if (options?.autoRigidParts !== undefined) this.autoRigidParts = options.autoRigidParts;
    if (options?.smoothingIterations !== undefined) this.smoothingIterations = options.smoothingIterations;
    this.activePartRules = options?.partRules ? [...options.partRules] : [];

    const explicitTargets =
      options?.targetMeshes && options.targetMeshes.length > 0
        ? options.targetMeshes.filter(
            (m): m is Mesh =>
              m instanceof Mesh &&
              !m.isDisposed() &&
              !this.service.isEditorHelper(m) &&
              !this.service.isGizmoMesh(m) &&
              m.getTotalVertices() > 0
          )
        : null;
    const targets =
      explicitTargets && explicitTargets.length > 0
        ? Array.from(new Set(explicitTargets.includes(mesh) ? explicitTargets : [mesh, ...explicitTargets]))
        : this.getTargetMeshes(mesh);

    // Determine a consistent skeleton root parent shared by all rigged meshes
    const candidateParent = mesh.parent as Nullable<Node>;
    const allShareParent =
      candidateParent !== null &&
      targets.every((t) => {
        let cur: Nullable<Node> = t.parent;
        while (cur) {
          if (cur === candidateParent) return true;
          cur = cur.parent;
        }
        return false;
      });
    const rootParent: Nullable<Node> = allShareParent ? candidateParent : null;
    let invParentMat: Nullable<Matrix> = null;
    if (rootParent && 'getWorldMatrix' in rootParent) {
      (rootParent as any).computeWorldMatrix(true);
      invParentMat = Matrix.Invert((rootParent as any).getWorldMatrix());
    }

    // Capture pre-rig & pre-bake transform/geometry state for every target BEFORE mutating hierarchy.
    // Babylon.js & glTF 2.0 skinning apply bone transforms in mesh local space before mesh.worldMatrix;
    // any non-identity position, rotation, or non-uniform scaling on a rigged mesh causes severe
    // detachment, wrong pivot offsets, and shearing as soon as bones animate.
    const targetSet = new Set<Node>(targets);
    const bakePlans = targets.map((t) => {
      t.computeWorldMatrix(true);
      const worldMat = t.getWorldMatrix().clone();
      const relMat = invParentMat ? worldMat.multiply(invParentMat) : worldMat;
      const needsBake = t.parent !== rootParent || !this.isMatrixNearIdentity(relMat);
      return { mesh: t, relMat, needsBake };
    });

    const prevTargetStates = bakePlans.map(({ mesh: t, needsBake }) => ({
      mesh: t,
      baked: needsBake,
      origParent: t.parent,
      origPosition: t.position.clone(),
      origRotation: t.rotation.clone(),
      origRotationQuaternion: t.rotationQuaternion ? t.rotationQuaternion.clone() : null,
      origScaling: t.scaling.clone(),
      origPositions:
        needsBake && t.getVerticesData(VertexBuffer.PositionKind)
          ? Array.from(t.getVerticesData(VertexBuffer.PositionKind)!)
          : null,
      origNormals:
        needsBake && t.getVerticesData(VertexBuffer.NormalKind)
          ? Array.from(t.getVerticesData(VertexBuffer.NormalKind)!)
          : null,
      origIndices: needsBake && t.getIndices() ? Array.from(t.getIndices()!) : null,
      skeleton: t.skeleton,
      rigBoneSpecs: t.metadata?.rigBoneSpecs ? JSON.parse(JSON.stringify(t.metadata.rigBoneSpecs)) : undefined,
      bindPosePositions: Array.isArray(t.metadata?.bindPosePositions) ? [...t.metadata.bindPosePositions] : undefined,
      bindPoseNormals: Array.isArray(t.metadata?.bindPoseNormals) ? [...t.metadata.bindPoseNormals] : undefined,
      indices: t.getVerticesData(VertexBuffer.MatricesIndicesKind)
        ? Array.from(t.getVerticesData(VertexBuffer.MatricesIndicesKind)!)
        : null,
      weights: t.getVerticesData(VertexBuffer.MatricesWeightsKind)
        ? Array.from(t.getVerticesData(VertexBuffer.MatricesWeightsKind)!)
        : null,
    }));
    const prevActiveBoneIndex = this.activeBoneIndex;

    // Preserve world transforms of any non-target child nodes before baking target transforms
    for (const plan of bakePlans) {
      if (!plan.needsBake) continue;
      const children = plan.mesh.getChildren(undefined, true);
      for (const child of children) {
        if (!targetSet.has(child) && 'setParent' in child && typeof (child as any).setParent === 'function') {
          (child as any).setParent(rootParent);
        }
      }
    }

    // Bake each target mesh into skeleton bind space (identity transform relative to rootParent)
    for (const plan of bakePlans) {
      if (!plan.needsBake) continue;
      const t = plan.mesh;
      t.makeGeometryUnique();
      t.bakeTransformIntoVertices(plan.relMat);
      t.parent = rootParent;
      t.position.set(0, 0, 0);
      t.rotation.set(0, 0, 0);
      t.rotationQuaternion = null;
      t.scaling.set(1, 1, 1);
      t.computeWorldMatrix(true);
      t.refreshBoundingInfo();
    }

    let minW = new Vector3(Infinity, Infinity, Infinity);
    let maxW = new Vector3(-Infinity, -Infinity, -Infinity);

    for (const t of targets) {
      t.computeWorldMatrix(true);
      t.refreshBoundingInfo();
      const b = t.getBoundingInfo().boundingBox;
      minW = Vector3.Minimize(minW, b.minimumWorld);
      maxW = Vector3.Maximize(maxW, b.maximumWorld);
    }

    const width = Math.max(0.2, maxW.x - minW.x);
    const height = Math.max(0.2, maxW.y - minW.y);
    const depth = Math.max(0.2, maxW.z - minW.z);
    const cx = (minW.x + maxW.x) * 0.5;
    const cz = (minW.z + maxW.z) * 0.5;
    const bottomY = minW.y;

    const specs: BoneNodeSpec[] = [];

    const shouldContourFit =
      preset === 'humanoid' &&
      (Boolean(options?.landmarks) || (options?.useContourFit ?? this.useContourFit));

    const addBone = (
      name: string,
      parentName: string | null,
      hx: number,
      hy: number,
      hz: number,
      tx: number,
      ty: number,
      tz: number
    ) => {
      const parentIndex = parentName ? specs.findIndex((s) => s.name === parentName) : -1;
      specs.push({
        name,
        parentIndex,
        headWorldPos: new Vector3(cx + hx * width * 0.5, bottomY + hy * height, cz + hz * depth * 0.5),
        tailWorldPos: new Vector3(cx + tx * width * 0.5, bottomY + ty * height, cz + tz * depth * 0.5),
      });
    };

    if (shouldContourFit) {
      const contour = analyzeMeshContour(targets);
      specs.push(...buildContourFittedBipedSpecs(contour, options?.landmarks));
    } else if (preset === 'humanoid') {
      // 20-Bone Unreal / Unity Standard Humanoid Skeleton Hierarchy
      addBone('Root', null, 0, 0.0, 0, 0, 0.48, 0);
      addBone('Hips', 'Root', 0, 0.48, 0, 0, 0.56, 0);
      addBone('Spine', 'Hips', 0, 0.56, 0, 0, 0.68, 0);
      addBone('Chest', 'Spine', 0, 0.68, 0, 0, 0.80, 0);
      addBone('Neck', 'Chest', 0, 0.80, 0, 0, 0.86, 0);
      addBone('Head', 'Neck', 0, 0.86, 0, 0, 0.99, 0);

      // Left Arm (Babylon.js left-handed: character facing +Z has Left at -X, Right at +X)
      addBone('Shoulder_L', 'Chest', -0.08, 0.78, 0, -0.24, 0.78, 0);
      addBone('UpperArm_L', 'Shoulder_L', -0.24, 0.78, 0, -0.55, 0.76, 0);
      addBone('ForeArm_L', 'UpperArm_L', -0.55, 0.76, 0, -0.82, 0.75, 0);
      addBone('Hand_L', 'ForeArm_L', -0.82, 0.75, 0, -0.96, 0.75, 0);

      // Right Arm
      addBone('Shoulder_R', 'Chest', 0.08, 0.78, 0, 0.24, 0.78, 0);
      addBone('UpperArm_R', 'Shoulder_R', 0.24, 0.78, 0, 0.55, 0.76, 0);
      addBone('ForeArm_R', 'UpperArm_R', 0.55, 0.76, 0, 0.82, 0.75, 0);
      addBone('Hand_R', 'ForeArm_R', 0.82, 0.75, 0, 0.96, 0.75, 0);

      // Left Leg
      addBone('UpLeg_L', 'Hips', -0.18, 0.48, 0, -0.19, 0.26, 0);
      addBone('Leg_L', 'UpLeg_L', -0.19, 0.26, 0, -0.19, 0.05, 0);
      addBone('Foot_L', 'Leg_L', -0.19, 0.05, 0, -0.19, 0.01, 0.25);

      // Right Leg
      addBone('UpLeg_R', 'Hips', 0.18, 0.48, 0, 0.19, 0.26, 0);
      addBone('Leg_R', 'UpLeg_R', 0.19, 0.26, 0, 0.19, 0.05, 0);
      addBone('Foot_R', 'Leg_R', 0.19, 0.05, 0, 0.19, 0.01, 0.25);
    } else if (preset === 'chibi') {
      // 20-Bone Chibi / Cartoon / Stylized Biped (Large Head, Low Shoulder/Arm Axis, Short Legs)
      // Perfectly proportioned for Mario, mascot figures, dwarfs & stylized heroes
      addBone('Root', null, 0, 0.0, 0, 0, 0.36, 0);
      addBone('Hips', 'Root', 0, 0.36, 0, 0, 0.44, 0);
      addBone('Spine', 'Hips', 0, 0.44, 0, 0, 0.52, 0);
      addBone('Chest', 'Spine', 0, 0.52, 0, 0, 0.59, 0);
      addBone('Neck', 'Chest', 0, 0.59, 0, 0, 0.65, 0);
      addBone('Head', 'Neck', 0, 0.65, 0, 0, 0.99, 0);

      // Left Arm (horizontal line through sleeves at ~0.58-0.59; Left at -X for +Z facing)
      addBone('Shoulder_L', 'Chest', -0.08, 0.59, 0, -0.22, 0.58, 0);
      addBone('UpperArm_L', 'Shoulder_L', -0.22, 0.58, 0, -0.52, 0.58, 0);
      addBone('ForeArm_L', 'UpperArm_L', -0.52, 0.58, 0, -0.78, 0.57, 0);
      addBone('Hand_L', 'ForeArm_L', -0.78, 0.57, 0, -0.95, 0.57, 0);

      // Right Arm
      addBone('Shoulder_R', 'Chest', 0.08, 0.59, 0, 0.22, 0.58, 0);
      addBone('UpperArm_R', 'Shoulder_R', 0.22, 0.58, 0, 0.52, 0.58, 0);
      addBone('ForeArm_R', 'UpperArm_R', 0.52, 0.58, 0, 0.78, 0.57, 0);
      addBone('Hand_R', 'ForeArm_R', 0.78, 0.57, 0, 0.95, 0.57, 0);

      // Left Leg
      addBone('UpLeg_L', 'Hips', -0.18, 0.36, 0, -0.19, 0.20, 0);
      addBone('Leg_L', 'UpLeg_L', -0.19, 0.20, 0, -0.19, 0.05, 0);
      addBone('Foot_L', 'Leg_L', -0.19, 0.05, 0, -0.19, 0.01, 0.25);

      // Right Leg
      addBone('UpLeg_R', 'Hips', 0.18, 0.36, 0, 0.19, 0.20, 0);
      addBone('Leg_R', 'UpLeg_R', 0.19, 0.20, 0, 0.19, 0.05, 0);
      addBone('Foot_R', 'Leg_R', 0.19, 0.05, 0, 0.19, 0.01, 0.25);
    } else if (preset === 'mixamo_65') {
      // Exact 65-Bone Mixamo Standard Humanoid Rig (1:1 compatible with Mixamo animations & retargeting)
      // Automatically fits to the mesh contour when Contour-Fit Bones is enabled (supports both realistic & chibi proportions!)
      const contour = (options?.useContourFit ?? this.useContourFit) ? analyzeMeshContour(targets) : null;
      const hipsY = contour ? contour.hipRatio : 0.48;
      const chestY = contour ? contour.chestRatio : 0.71;
      const neckY = contour ? contour.neckRatio : 0.79;
      const shoulderY = contour ? contour.shoulderRatio : 0.77;
      const elbowY = contour ? contour.elbowRatio : 0.75;
      const wristY = contour ? contour.wristRatio : 0.74;
      const shoulderX = contour ? contour.shoulderXRatio : 0.22;
      const elbowX = contour ? contour.elbowXRatio : 0.52;
      const wristX = contour ? contour.wristXRatio : 0.78;
      const kneeY = contour ? contour.kneeRatio : 0.26;
      const ankleY = contour ? contour.ankleRatio : 0.06;
      const legX = contour ? contour.legXRatio : 0.17;
      const az = contour ? contour.armZOffset : 0;
      const hz = contour ? contour.headCenterZ : 0;
      const spineY = hipsY + (chestY - hipsY) * 0.35;
      const spine1Y = hipsY + (chestY - hipsY) * 0.7;
      const headY = neckY + (1.0 - neckY) * 0.28;
      const handMidX = Math.min(0.92, wristX + (1.0 - wristX) * 0.35);

      // Spine & Head (7 bones)
      addBone('mixamorig:Hips', null, 0, hipsY, 0, 0, spineY, 0);
      addBone('mixamorig:Spine', 'mixamorig:Hips', 0, spineY, 0, 0, spine1Y, 0);
      addBone('mixamorig:Spine1', 'mixamorig:Spine', 0, spine1Y, 0, 0, chestY, 0);
      addBone('mixamorig:Spine2', 'mixamorig:Spine1', 0, chestY, 0, 0, neckY, hz * 0.5);
      addBone('mixamorig:Neck', 'mixamorig:Spine2', 0, neckY, hz * 0.5, 0, headY, hz);
      addBone('mixamorig:Head', 'mixamorig:Neck', 0, headY, hz, 0, 0.96, hz);
      addBone('mixamorig:HeadTop_End', 'mixamorig:Head', 0, 0.96, hz, 0, 1.0, hz);

      // Arms & Full 5-Finger Hands (2 * (4 arm + 20 finger) = 48 bones)
      const addMixamoArmAndHand = (side: 'Left' | 'Right', sgn: number) => {
        const p = `mixamorig:${side}`;
        addBone(`${p}Shoulder`, 'mixamorig:Spine2', sgn * 0.08, shoulderY, az * 0.5, sgn * shoulderX, shoulderY, az);
        addBone(`${p}Arm`, `${p}Shoulder`, sgn * shoulderX, shoulderY, az, sgn * elbowX, elbowY, az);
        addBone(`${p}ForeArm`, `${p}Arm`, sgn * elbowX, elbowY, az, sgn * wristX, wristY, az);
        addBone(`${p}Hand`, `${p}ForeArm`, sgn * wristX, wristY, az, sgn * handMidX, wristY, az);

        const fSpan = Math.max(0.06, 0.98 - handMidX);
        const f1 = handMidX;
        const f2 = handMidX + fSpan * 0.3;
        const f3 = handMidX + fSpan * 0.6;
        const f4 = handMidX + fSpan * 0.85;
        const fTip = Math.min(0.99, handMidX + fSpan);

        const fingers: Array<{ name: string; zOff: number; yOff: number }> = [
          { name: 'Thumb', zOff: 0.05, yOff: -0.02 },
          { name: 'Index', zOff: 0.035, yOff: 0.0 },
          { name: 'Middle', zOff: 0.01, yOff: 0.005 },
          { name: 'Ring', zOff: -0.015, yOff: 0.0 },
          { name: 'Pinky', zOff: -0.04, yOff: -0.005 },
        ];
        for (const f of fingers) {
          addBone(`${p}Hand${f.name}1`, `${p}Hand`, sgn * f1, wristY + f.yOff, az + f.zOff, sgn * f2, wristY + f.yOff, az + f.zOff);
          addBone(`${p}Hand${f.name}2`, `${p}Hand${f.name}1`, sgn * f2, wristY + f.yOff, az + f.zOff, sgn * f3, wristY + f.yOff, az + f.zOff);
          addBone(`${p}Hand${f.name}3`, `${p}Hand${f.name}2`, sgn * f3, wristY + f.yOff, az + f.zOff, sgn * f4, wristY + f.yOff, az + f.zOff);
          addBone(`${p}Hand${f.name}4`, `${p}Hand${f.name}3`, sgn * f4, wristY + f.yOff, az + f.zOff, sgn * fTip, wristY + f.yOff, az + f.zOff);
        }
      };
      // Babylon.js left-handed: character facing +Z has Left at -X and Right at +X
      addMixamoArmAndHand('Left', -1);
      addMixamoArmAndHand('Right', 1);

      // Legs & Feet (2 * 5 = 10 bones -> total 7 + 48 + 10 = 65 bones)
      const addMixamoLeg = (side: 'Left' | 'Right', sgn: number) => {
        const p = `mixamorig:${side}`;
        addBone(`${p}UpLeg`, 'mixamorig:Hips', sgn * legX, hipsY, 0, sgn * legX, kneeY, 0);
        addBone(`${p}Leg`, `${p}UpLeg`, sgn * legX, kneeY, 0, sgn * legX, ankleY, 0);
        addBone(`${p}Foot`, `${p}Leg`, sgn * legX, ankleY, 0, sgn * legX, 0.02, 0.14);
        addBone(`${p}ToeBase`, `${p}Foot`, sgn * legX, 0.02, 0.14, sgn * legX, 0.01, 0.24);
        addBone(`${p}Toe_End`, `${p}ToeBase`, sgn * legX, 0.01, 0.24, sgn * legX, 0.01, 0.30);
      };
      addMixamoLeg('Left', -1);
      addMixamoLeg('Right', 1);
    } else if (preset === 'quadruped') {
      addBone('Root', null, 0, 0.0, 0, 0, 0.55, -0.4);
      addBone('Pelvis', 'Root', 0, 0.55, -0.4, 0, 0.58, -0.1);
      addBone('Spine1', 'Pelvis', 0, 0.58, -0.1, 0, 0.60, 0.25);
      addBone('Chest', 'Spine1', 0, 0.60, 0.25, 0, 0.64, 0.55);
      addBone('Neck', 'Chest', 0, 0.64, 0.55, 0, 0.78, 0.75);
      addBone('Head', 'Neck', 0, 0.78, 0.75, 0, 0.82, 0.96);
      addBone('Tail', 'Pelvis', 0, 0.55, -0.4, 0, 0.45, -0.95);

      // Front & Back Legs (facing +Z: Left at -X, Right at +X)
      addBone('FrontLeg_L', 'Chest', -0.35, 0.55, 0.45, -0.35, 0.02, 0.48);
      addBone('FrontLeg_R', 'Chest', 0.35, 0.55, 0.45, 0.35, 0.02, 0.48);
      addBone('BackLeg_L', 'Pelvis', -0.35, 0.55, -0.40, -0.35, 0.02, -0.42);
      addBone('BackLeg_R', 'Pelvis', 0.35, 0.55, -0.40, 0.35, 0.02, -0.42);
    } else {
      // 5-Bone Articulated Spine / Prop Chain
      addBone('Root', null, 0, 0.0, 0, 0, 0.2, 0);
      addBone('Segment_1', 'Root', 0, 0.2, 0, 0, 0.45, 0);
      addBone('Segment_2', 'Segment_1', 0, 0.45, 0, 0, 0.7, 0);
      addBone('Segment_3', 'Segment_2', 0, 0.7, 0, 0, 0.9, 0);
      addBone('Tip', 'Segment_3', 0, 0.9, 0, 0, 1.0, 0);
    }

    const skeleton = new Skeleton(`${mesh.name}_Skeleton`, `${mesh.name}_skel_id`, this.scene);
    const createdBones: Bone[] = [];
    const createdNodes: TransformNode[] = [];

    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i];
      const parentBone = spec.parentIndex >= 0 ? createdBones[spec.parentIndex] : null;
      const parentNode =
        spec.parentIndex >= 0 ? createdNodes[spec.parentIndex] : rootParent;
      const worldDelta =
        spec.parentIndex >= 0
          ? spec.headWorldPos.subtract(specs[spec.parentIndex].headWorldPos)
          : null;
      const localOffset =
        worldDelta !== null
          ? invParentMat
            ? Vector3.TransformNormal(worldDelta, invParentMat)
            : worldDelta
          : invParentMat
          ? Vector3.TransformCoordinates(spec.headWorldPos, invParentMat)
          : spec.headWorldPos.clone();
      const localMat = Matrix.Translation(localOffset.x, localOffset.y, localOffset.z);
      const bone = new Bone(spec.name, skeleton, parentBone, localMat, localMat.clone());

      const tNode = new TransformNode(spec.name, this.scene);
      if (parentNode) {
        tNode.parent = parentNode;
      }
      tNode.position.copyFrom(localOffset);
      tNode.metadata = { isBoneNode: true, skeletonId: skeleton.id };
      bone.linkTransformNode(tNode);

      createdBones.push(bone);
      createdNodes.push(tNode);
    }

    const serializedSpecs = specs.map((s) => ({
      name: s.name,
      parentIndex: s.parentIndex,
      head: [s.headWorldPos.x, s.headWorldPos.y, s.headWorldPos.z],
      tail: [s.tailWorldPos.x, s.tailWorldPos.y, s.tailWorldPos.z],
      rotationDeg: [0, 0, 0],
    }));

    for (const t of targets) {
      t.skeleton = skeleton;
      if (!t.metadata) t.metadata = {};
      t.metadata.rigBoneSpecs = serializedSpecs;
      const rawPos = t.getVerticesData(VertexBuffer.PositionKind);
      if (rawPos) {
        t.metadata.bindPosePositions = Array.from(rawPos);
      }
      const rawNorm = t.getVerticesData(VertexBuffer.NormalKind);
      if (rawNorm) {
        t.metadata.bindPoseNormals = Array.from(rawNorm);
      }
    }

    this.service.runWithoutRecording(() => {
      this.autoBindSkinWeights(mesh, skeleton);
    });
    this.activeBoneIndex = Math.min(1, specs.length - 1);
    const nextActiveBoneIndex = this.activeBoneIndex;

    const nextTargetStates = bakePlans.map(({ mesh: t, needsBake }) => ({
      mesh: t,
      baked: needsBake,
      bakedPositions:
        needsBake && t.getVerticesData(VertexBuffer.PositionKind)
          ? Array.from(t.getVerticesData(VertexBuffer.PositionKind)!)
          : null,
      bakedNormals:
        needsBake && t.getVerticesData(VertexBuffer.NormalKind)
          ? Array.from(t.getVerticesData(VertexBuffer.NormalKind)!)
          : null,
      bakedIndices: needsBake && t.getIndices() ? Array.from(t.getIndices()!) : null,
      rigBoneSpecs: JSON.parse(JSON.stringify(serializedSpecs)),
      bindPosePositions: Array.isArray(t.metadata?.bindPosePositions) ? [...t.metadata.bindPosePositions] : undefined,
      bindPoseNormals: Array.isArray(t.metadata?.bindPoseNormals) ? [...t.metadata.bindPoseNormals] : undefined,
      indices: t.getVerticesData(VertexBuffer.MatricesIndicesKind)
        ? Array.from(t.getVerticesData(VertexBuffer.MatricesIndicesKind)!)
        : null,
      weights: t.getVerticesData(VertexBuffer.MatricesWeightsKind)
        ? Array.from(t.getVerticesData(VertexBuffer.MatricesWeightsKind)!)
        : null,
    }));

    this.service.recordAction({
      name: `Create Auto-Rig (${preset})`,
      undo: () => {
        for (const node of createdNodes) {
          if (!node.isDisposed()) node.setEnabled(false);
        }
        for (const st of prevTargetStates) {
          if (st.mesh.isDisposed()) continue;
          if (st.baked) {
            if (st.origPositions) st.mesh.setVerticesData(VertexBuffer.PositionKind, [...st.origPositions], true);
            if (st.origNormals) st.mesh.setVerticesData(VertexBuffer.NormalKind, [...st.origNormals], true);
            if (st.origIndices) st.mesh.setIndices([...st.origIndices]);
            st.mesh.parent = st.origParent;
            st.mesh.position.copyFrom(st.origPosition);
            st.mesh.rotation.copyFrom(st.origRotation);
            st.mesh.rotationQuaternion = st.origRotationQuaternion ? st.origRotationQuaternion.clone() : null;
            st.mesh.scaling.copyFrom(st.origScaling);
            st.mesh.computeWorldMatrix(true);
            st.mesh.refreshBoundingInfo();
          }
          st.mesh.skeleton = st.skeleton;
          if (!st.mesh.metadata) st.mesh.metadata = {};
          if (st.rigBoneSpecs !== undefined) st.mesh.metadata.rigBoneSpecs = JSON.parse(JSON.stringify(st.rigBoneSpecs));
          else delete st.mesh.metadata.rigBoneSpecs;
          if (st.bindPosePositions !== undefined) st.mesh.metadata.bindPosePositions = [...st.bindPosePositions];
          else delete st.mesh.metadata.bindPosePositions;
          if (st.bindPoseNormals !== undefined) st.mesh.metadata.bindPoseNormals = [...st.bindPoseNormals];
          else delete st.mesh.metadata.bindPoseNormals;
          if (st.indices) this.setMeshMatrixIndices(st.mesh, st.indices);
          else st.mesh.removeVerticesData(VertexBuffer.MatricesIndicesKind);
          if (st.weights) st.mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, [...st.weights], true);
          else st.mesh.removeVerticesData(VertexBuffer.MatricesWeightsKind);
        }
        this.activeBoneIndex = prevActiveBoneIndex;
        if (this.isActive) {
          for (const t of targets) {
            if (!t.isDisposed() && this.showHeatmap && t.skeleton) this.updateWeightHeatmap(t);
          }
          if (this.showBoneOverlay) {
            if (mesh.skeleton) this.refreshBoneOverlay(mesh);
            else this.clearBoneOverlay();
          }
        }
        this.onWeightsModified?.(mesh, this.analyzeWeights(mesh));
      },
      redo: () => {
        for (const node of createdNodes) {
          if (!node.isDisposed()) node.setEnabled(true);
        }
        for (const st of nextTargetStates) {
          if (st.mesh.isDisposed()) continue;
          if (st.baked) {
            if (st.bakedPositions) st.mesh.setVerticesData(VertexBuffer.PositionKind, [...st.bakedPositions], true);
            if (st.bakedNormals) st.mesh.setVerticesData(VertexBuffer.NormalKind, [...st.bakedNormals], true);
            if (st.bakedIndices) st.mesh.setIndices([...st.bakedIndices]);
            st.mesh.parent = rootParent;
            st.mesh.position.set(0, 0, 0);
            st.mesh.rotation.set(0, 0, 0);
            st.mesh.rotationQuaternion = null;
            st.mesh.scaling.set(1, 1, 1);
            st.mesh.computeWorldMatrix(true);
            st.mesh.refreshBoundingInfo();
          }
          st.mesh.skeleton = skeleton;
          if (!st.mesh.metadata) st.mesh.metadata = {};
          st.mesh.metadata.rigBoneSpecs = JSON.parse(JSON.stringify(st.rigBoneSpecs));
          if (st.bindPosePositions !== undefined) st.mesh.metadata.bindPosePositions = [...st.bindPosePositions];
          if (st.bindPoseNormals !== undefined) st.mesh.metadata.bindPoseNormals = [...st.bindPoseNormals];
          if (st.indices) this.setMeshMatrixIndices(st.mesh, st.indices);
          if (st.weights) st.mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, [...st.weights], true);
        }
        this.activeBoneIndex = nextActiveBoneIndex;
        if (this.isActive) {
          for (const t of targets) {
            if (!t.isDisposed() && this.showHeatmap) this.updateWeightHeatmap(t);
          }
          if (this.showBoneOverlay) this.refreshBoneOverlay(mesh);
        }
        this.onWeightsModified?.(mesh, this.analyzeWeights(mesh));
      },
    });

    if (this.isActive) {
      for (const t of targets) {
        if (this.showHeatmap) this.updateWeightHeatmap(t);
      }
      if (this.showBoneOverlay) this.refreshBoneOverlay(mesh);
    }

    this.onWeightsModified?.(mesh, this.analyzeWeights(mesh));
    return skeleton;
  }

  /**
   * Uses the configured Vision AI provider to analyze Front & Side character views,
   * contour measurements, and mesh parts to estimate precise anatomical joint landmarks
   * and semantic rigid/soft skinning rules, then binds geodesic heat skin weights.
   */
  public async createAISmartRig(
    mesh: Mesh,
    fallbackPreset: AutoRigPreset = 'humanoid',
    signal?: AbortSignal
  ): Promise<{ skeleton: Skeleton; plan: AISmartRigPlan }> {
    const plan = await analyzeMeshWithAISmartRig(this.service, mesh, fallbackPreset, signal);
    const skeleton = this.createAutoRig(mesh, plan.preset, {
      useContourFit: true,
      landmarks: plan.landmarks,
      partRules: plan.partRules,
      smoothingIterations: plan.smoothingIterations,
      weightMethod: 'geodesic',
      autoRigidParts: true,
    });
    return { skeleton, plan };
  }

  /**
   * Computes automatic smooth envelope skin weights (4 influences per vertex, normalized to 1.0)
   * across all target meshes sharing `mesh`'s character skeleton.
   */
  public autoBindSkinWeights(mesh: Mesh, skeleton?: Nullable<Skeleton>): void {
    const targets = this.getTargetMeshes(mesh);
    const skel = skeleton || mesh.skeleton;
    const before = targets.map((t) => ({
      mesh: t,
      indices: t.getVerticesData(VertexBuffer.MatricesIndicesKind)
        ? Array.from(t.getVerticesData(VertexBuffer.MatricesIndicesKind)!)
        : null,
      weights: t.getVerticesData(VertexBuffer.MatricesWeightsKind)
        ? Array.from(t.getVerticesData(VertexBuffer.MatricesWeightsKind)!)
        : null,
    }));

    for (const t of targets) {
      this.bindSingleMeshSkinWeights(t, t.skeleton || skel);
    }

    const after = targets.map((t) => ({
      mesh: t,
      indices: t.getVerticesData(VertexBuffer.MatricesIndicesKind)
        ? Array.from(t.getVerticesData(VertexBuffer.MatricesIndicesKind)!)
        : null,
      weights: t.getVerticesData(VertexBuffer.MatricesWeightsKind)
        ? Array.from(t.getVerticesData(VertexBuffer.MatricesWeightsKind)!)
        : null,
    }));

    const applySkin = (states: typeof before) => {
      for (const st of states) {
        if (st.mesh.isDisposed()) continue;
        if (st.indices) this.setMeshMatrixIndices(st.mesh, st.indices);
        else st.mesh.removeVerticesData(VertexBuffer.MatricesIndicesKind);
        if (st.weights) st.mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, [...st.weights], true);
        else st.mesh.removeVerticesData(VertexBuffer.MatricesWeightsKind);
        if (this.isActive && this.showHeatmap) this.updateSingleMeshHeatmap(st.mesh, this.activeBoneIndex);
      }
      this.onWeightsModified?.(mesh, this.analyzeWeights(mesh));
    };

    this.service.recordAction({
      name: `Auto-Bind Skin Weights (${mesh.name})`,
      undo: () => applySkin(before),
      redo: () => applySkin(after),
    });
  }

  /**
   * Binds skin weights to an individual mesh using either topology-aware geodesic heat diffusion
   * (with left/right side gating and optional rigid part rules) or fast Euclidean capsule envelopes.
   */
  public bindSingleMeshSkinWeights(mesh: Mesh, skeleton?: Nullable<Skeleton>): void {
    const skel = skeleton || mesh.skeleton;
    if (!skel) return;

    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions) return;

    const specs = this.getBoneSegments(mesh, skel);
    if (specs.length === 0) return;

    if (this.weightMethod === 'geodesic') {
      const geodesic = computeGeodesicSkinWeights(mesh, specs, {
        method: 'geodesic',
        smoothingIterations: this.smoothingIterations,
        autoRigidParts: this.autoRigidParts,
        partRules: this.activePartRules,
      });
      if (geodesic) {
        this.setMeshMatrixIndices(mesh, geodesic.indices);
        mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, geodesic.weights, true);
        if (this.isActive && this.showHeatmap) {
          this.updateWeightHeatmap(mesh);
        }
        return;
      }
    }

    mesh.computeWorldMatrix(true);
    const worldMat = mesh.getWorldMatrix();

    const numVerts = Math.floor(positions.length / 3);
    const matrixIndices = new Float32Array(numVerts * 4);
    const matrixWeights = new Float32Array(numVerts * 4);

    const vLocal = new Vector3();
    const vPos = new Vector3();
    for (let i = 0; i < numVerts; i++) {
      vLocal.set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
      Vector3.TransformCoordinatesToRef(vLocal, worldMat, vPos);

      // Calculate inverse-distance-fourth weights to all bones
      const influences: Array<{ boneIdx: number; weight: number }> = [];
      for (let b = 0; b < specs.length; b++) {
        const seg = specs[b];
        const dist = this.distancePointToSegment(vPos, seg.headWorldPos, seg.tailWorldPos);
        const w = 1.0 / Math.pow(dist + 0.04, 3.2);
        influences.push({ boneIdx: b, weight: w });
      }

      // Sort descending and pick top 4 bone influences
      influences.sort((a, b) => b.weight - a.weight);
      const top4 = influences.slice(0, 4);
      while (top4.length < 4) {
        top4.push({ boneIdx: 0, weight: 0 });
      }

      const sum = top4[0].weight + top4[1].weight + top4[2].weight + top4[3].weight || 1;
      for (let k = 0; k < 4; k++) {
        matrixIndices[i * 4 + k] = top4[k].boneIdx;
        matrixWeights[i * 4 + k] = top4[k].weight / sum;
      }
    }

    this.setMeshMatrixIndices(mesh, matrixIndices);
    mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, matrixWeights, true);

    if (this.isActive && this.showHeatmap) {
      this.updateWeightHeatmap(mesh);
    }
  }

  public getBoneSegments(mesh: Mesh, skeleton?: Nullable<Skeleton>): BoneNodeSpec[] {
    const skel = skeleton || mesh.skeleton;
    if (!skel) return [];

    if (Array.isArray(mesh.metadata?.rigBoneSpecs) && mesh.metadata.rigBoneSpecs.length === skel.bones.length) {
      return mesh.metadata.rigBoneSpecs.map((s: any) => ({
        name: s.name,
        parentIndex: s.parentIndex,
        headWorldPos: new Vector3(s.head[0], s.head[1], s.head[2]),
        tailWorldPos: new Vector3(s.tail[0], s.tail[1], s.tail[2]),
      }));
    }

    // Check if any sibling mesh sharing this skeleton has stored rigBoneSpecs
    const scene = mesh.getScene() || this.scene;
    const siblingWithSpecs = scene.meshes.find(
      (m): m is Mesh =>
        m instanceof Mesh &&
        m.skeleton === skel &&
        Array.isArray(m.metadata?.rigBoneSpecs) &&
        m.metadata.rigBoneSpecs.length === skel.bones.length
    );
    if (siblingWithSpecs) {
      return siblingWithSpecs.metadata.rigBoneSpecs.map((s: any) => ({
        name: s.name,
        parentIndex: s.parentIndex,
        headWorldPos: new Vector3(s.head[0], s.head[1], s.head[2]),
        tailWorldPos: new Vector3(s.tail[0], s.tail[1], s.tail[2]),
      }));
    }

    // Fallback for imported GLTF skeletons
    const bones = skel.bones;
    const specs: BoneNodeSpec[] = [];
    for (let i = 0; i < bones.length; i++) {
      const b = bones[i];
      const pIdx = b.getParent() ? bones.indexOf(b.getParent()!) : -1;
      const tNode = b.getTransformNode();
      const pos = tNode ? tNode.getAbsolutePosition().clone() : b.getAbsolutePosition();
      const child = bones.find((c) => c.getParent() === b);
      const childTNode = child?.getTransformNode();
      const tail = childTNode
        ? childTNode.getAbsolutePosition().clone()
        : child
        ? child.getAbsolutePosition()
        : pos.add(new Vector3(0, 0.15, 0));
      specs.push({
        name: b.name || `Bone_${i}`,
        parentIndex: pIdx,
        headWorldPos: pos.clone(),
        tailWorldPos: tail.clone(),
      });
    }
    return specs;
  }

  private distancePointToSegment(p: Vector3, a: Vector3, b: Vector3): number {
    const ab = b.subtract(a);
    const lenSq = ab.lengthSquared();
    if (lenSq < 1e-10) return Vector3.Distance(p, a);
    const t = Math.max(0, Math.min(1, Vector3.Dot(p.subtract(a), ab) / lenSq));
    const proj = a.add(ab.scale(t));
    return Vector3.Distance(p, proj);
  }

  /**
   * Returns the effective weight [0, 1] of `boneIndex` at vertex `vertexIndex`.
   */
  public getVertexBoneWeight(
    indicesData: FloatArray,
    weightsData: FloatArray,
    vertexIndex: number,
    boneIndex: number
  ): number {
    let total = 0;
    const base = vertexIndex * 4;
    for (let k = 0; k < 4; k++) {
      if (Math.round(indicesData[base + k]) === boneIndex) {
        total += weightsData[base + k];
      }
    }
    return Math.max(0, Math.min(1, total));
  }

  /**
   * Sets the weight of `boneIndex` on vertex `vertexIndex` to `newWeight` and automatically
   * normalizes all 4 bone weights on that vertex so their sum equals 1.0.
   */
  public setVertexBoneWeightNormalized(
    indicesData: Float32Array | number[],
    weightsData: Float32Array | number[],
    vertexIndex: number,
    boneIndex: number,
    newWeight: number
  ): void {
    const clampedTarget = Math.max(0, Math.min(1, newWeight));
    const base = vertexIndex * 4;

    // Collect existing 4 slots
    const slots: Array<{ bone: number; weight: number }> = [];
    let targetSlotIdx = -1;

    for (let k = 0; k < 4; k++) {
      const b = Math.round(indicesData[base + k]);
      const w = Math.max(0, weightsData[base + k]);
      if (b === boneIndex && targetSlotIdx === -1) {
        targetSlotIdx = k;
      }
      slots.push({ bone: b, weight: w });
    }

    if (targetSlotIdx === -1) {
      // Replace the slot with the smallest weight
      let minIdx = 0;
      for (let k = 1; k < 4; k++) {
        if (slots[k].weight < slots[minIdx].weight) {
          minIdx = k;
        }
      }
      targetSlotIdx = minIdx;
      slots[targetSlotIdx].bone = boneIndex;
    }

    slots[targetSlotIdx].weight = clampedTarget;

    // Normalize the remaining 3 slots so total sum = 1.0
    let otherSum = 0;
    for (let k = 0; k < 4; k++) {
      if (k !== targetSlotIdx) otherSum += slots[k].weight;
    }

    const remainder = Math.max(0, 1.0 - clampedTarget);
    if (otherSum > 1e-6) {
      const scale = remainder / otherSum;
      for (let k = 0; k < 4; k++) {
        if (k !== targetSlotIdx) {
          slots[k].weight *= scale;
        }
      }
    } else if (remainder > 1e-6) {
      // Assign remaining weight to root bone (0) or another slot
      const fallbackSlot = targetSlotIdx === 0 ? 1 : 0;
      if (slots[fallbackSlot].bone === boneIndex) {
        slots[fallbackSlot].bone = boneIndex === 0 ? 1 : 0;
      }
      slots[fallbackSlot].weight = remainder;
    }

    for (let k = 0; k < 4; k++) {
      indicesData[base + k] = slots[k].bone;
      weightsData[base + k] = slots[k].weight;
    }
  }

  /**
   * Applies a 3D Weight Paint brush stroke (Add, Subtract, Smooth, or Replace) at `worldHitPoint`.
   * Automatically targets all parts of the character sharing the skeleton so painting seamlessly
   * deforms vertices across mesh seams without borders.
   */
  public applyWeightBrushStroke(
    mesh: Mesh,
    worldHitPoint: Vector3,
    boneIndex: number = this.activeBoneIndex
  ): number {
    const targets = this.getTargetMeshes(mesh);
    const recordStandalone = !this.isPainting;
    const before = recordStandalone
      ? targets.map((t) => ({
          mesh: t,
          indices: t.getVerticesData(VertexBuffer.MatricesIndicesKind)
            ? Array.from(t.getVerticesData(VertexBuffer.MatricesIndicesKind)!)
            : null,
          weights: t.getVerticesData(VertexBuffer.MatricesWeightsKind)
            ? Array.from(t.getVerticesData(VertexBuffer.MatricesWeightsKind)!)
            : null,
        }))
      : null;

    let totalModified = 0;

    for (const target of targets) {
      totalModified += this.paintSingleMesh(target, worldHitPoint, boneIndex);
    }

    if (this.showHeatmap) {
      for (const target of targets) {
        this.updateSingleMeshHeatmap(target, boneIndex);
      }
    }

    if (recordStandalone && before && totalModified > 0) {
      const after = targets.map((t) => ({
        mesh: t,
        indices: t.getVerticesData(VertexBuffer.MatricesIndicesKind)
          ? Array.from(t.getVerticesData(VertexBuffer.MatricesIndicesKind)!)
          : null,
        weights: t.getVerticesData(VertexBuffer.MatricesWeightsKind)
          ? Array.from(t.getVerticesData(VertexBuffer.MatricesWeightsKind)!)
          : null,
      }));
      const applySkin = (states: typeof before) => {
        for (const st of states) {
          if (st.mesh.isDisposed()) continue;
          if (st.indices) this.setMeshMatrixIndices(st.mesh, st.indices);
          if (st.weights) st.mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, [...st.weights], true);
          if (this.showHeatmap) this.updateSingleMeshHeatmap(st.mesh, boneIndex);
        }
        this.onWeightsModified?.(mesh, this.analyzeWeights(mesh));
      };
      this.service.recordAction({
        name: `Weight Paint (${this.brushMode})`,
        undo: () => applySkin(before),
        redo: () => applySkin(after),
      });
    }

    this.onWeightsModified?.(mesh, this.analyzeWeights(mesh));
    return totalModified;
  }

  private paintSingleMesh(
    mesh: Mesh,
    worldHitPoint: Vector3,
    boneIndex: number
  ): number {
    if (!mesh.skeleton) {
      const skel = this.getActiveTargetMesh()?.skeleton;
      if (skel) mesh.skeleton = skel;
      else this.createAutoRig(mesh, 'humanoid');
    }

    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    let mIndices = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind);
    let mWeights = mesh.getVerticesData(VertexBuffer.MatricesWeightsKind);
    if (!positions) return 0;

    if (!mIndices || !mWeights) {
      this.bindSingleMeshSkinWeights(mesh, mesh.skeleton);
      mIndices = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind);
      mWeights = mesh.getVerticesData(VertexBuffer.MatricesWeightsKind);
    }
    if (!mIndices || !mWeights) return 0;

    const indicesArr = new Float32Array(mIndices);
    const weightsArr = new Float32Array(mWeights);

    mesh.computeWorldMatrix(true);
    const invWorld = mesh.getWorldMatrix().clone().invert();
    const localHit = Vector3.TransformCoordinates(worldHitPoint, invWorld);

    const row0 = mesh.getWorldMatrix().getRow(0);
    const worldScale = row0 ? Math.max(0.001, Math.sqrt(row0.x * row0.x + row0.y * row0.y + row0.z * row0.z)) : 1.0;
    const localRadius = this.radius / worldScale;
    const localRadiusSq = localRadius * localRadius;

    // Quick bounding box check: if localHit is far outside this mesh's bounding box, skip it
    const bbox = mesh.getBoundingInfo().boundingBox;
    if (
      localHit.x < bbox.minimum.x - localRadius ||
      localHit.x > bbox.maximum.x + localRadius ||
      localHit.y < bbox.minimum.y - localRadius ||
      localHit.y > bbox.maximum.y + localRadius ||
      localHit.z < bbox.minimum.z - localRadius ||
      localHit.z > bbox.maximum.z + localRadius
    ) {
      return 0;
    }

    // Identify mirrored bone index if symmetryX is enabled
    // Supports _L/_R, .L/.R, .l/.r, and Mixamo Left/Right naming conventions
    let mirrorBoneIndex = boneIndex;
    if (this.symmetryX && mesh.skeleton) {
      const activeBoneName = mesh.skeleton.bones[boneIndex]?.name || '';
      let mirrorName = '';
      if (activeBoneName.endsWith('_L')) {
        mirrorName = activeBoneName.slice(0, -2) + '_R';
      } else if (activeBoneName.endsWith('_R')) {
        mirrorName = activeBoneName.slice(0, -2) + '_L';
      } else if (activeBoneName.endsWith('.L')) {
        mirrorName = activeBoneName.slice(0, -2) + '.R';
      } else if (activeBoneName.endsWith('.R')) {
        mirrorName = activeBoneName.slice(0, -2) + '.L';
      } else if (activeBoneName.endsWith('.l')) {
        mirrorName = activeBoneName.slice(0, -2) + '.r';
      } else if (activeBoneName.endsWith('.r')) {
        mirrorName = activeBoneName.slice(0, -2) + '.l';
      } else if (/(^|[:._-])Left(?=[A-Z]|$)/.test(activeBoneName)) {
        mirrorName = activeBoneName.replace(/(^|[:._-])Left(?=[A-Z]|$)/, '$1Right');
      } else if (/(^|[:._-])Right(?=[A-Z]|$)/.test(activeBoneName)) {
        mirrorName = activeBoneName.replace(/(^|[:._-])Right(?=[A-Z]|$)/, '$1Left');
      }
      if (mirrorName) {
        const foundIdx = mesh.skeleton.bones.findIndex((b) => b.name === mirrorName);
        if (foundIdx !== -1) mirrorBoneIndex = foundIdx;
      }
    }

    const numVerts = Math.floor(positions.length / 3);
    let modifiedCount = 0;

    const paintAroundLocalPoint = (center: Vector3, targetBone: number) => {
      // Precompute average weight in brush radius if mode === 'smooth'
      let avgBrushWeight = 0;
      let inRadiusCount = 0;

      if (this.brushMode === 'smooth') {
        for (let i = 0; i < numVerts; i++) {
          const dx = positions[i * 3] - center.x;
          const dy = positions[i * 3 + 1] - center.y;
          const dz = positions[i * 3 + 2] - center.z;
          if (dx * dx + dy * dy + dz * dz <= localRadiusSq) {
            avgBrushWeight += this.getVertexBoneWeight(indicesArr, weightsArr, i, targetBone);
            inRadiusCount++;
          }
        }
        if (inRadiusCount > 0) avgBrushWeight /= inRadiusCount;
      }

      for (let i = 0; i < numVerts; i++) {
        const dx = positions[i * 3] - center.x;
        const dy = positions[i * 3 + 1] - center.y;
        const dz = positions[i * 3 + 2] - center.z;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq > localRadiusSq) continue;

        const dist = Math.sqrt(distSq);
        const falloff = 0.5 * (1.0 + Math.cos((dist / localRadius) * Math.PI));
        const currW = this.getVertexBoneWeight(indicesArr, weightsArr, i, targetBone);

        let nextW = currW;
        const delta = Math.min(1.0, this.strength * falloff * 0.8);

        if (this.brushMode === 'add') {
          nextW = Math.min(1.0, currW + delta);
        } else if (this.brushMode === 'subtract') {
          nextW = Math.max(0.0, currW - delta);
        } else if (this.brushMode === 'replace') {
          nextW = currW + (this.targetWeight - currW) * Math.min(1.0, this.strength * falloff);
        } else if (this.brushMode === 'smooth') {
          nextW = currW + (avgBrushWeight - currW) * Math.min(1.0, this.strength * falloff * 0.75);
        }

        this.setVertexBoneWeightNormalized(indicesArr, weightsArr, i, targetBone, nextW);
        modifiedCount++;
      }
    };

    paintAroundLocalPoint(localHit, boneIndex);

    if (this.symmetryX && Math.abs(localHit.x) > 0.02) {
      const symLocalHit = new Vector3(-localHit.x, localHit.y, localHit.z);
      paintAroundLocalPoint(symLocalHit, mirrorBoneIndex);
    }

    if (modifiedCount > 0) {
      this.setMeshMatrixIndices(mesh, indicesArr);
      mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, weightsArr, true);
    }

    return modifiedCount;
  }

  public getOrCreateHeatmapMaterial(targetScene: Scene = this.scene): StandardMaterial {
    if (targetScene !== this.scene) {
      const mat = new StandardMaterial('editor_weight_heatmap_mat', targetScene);
      mat.disableLighting = true;
      mat.emissiveColor = new Color3(1, 1, 1);
      mat.diffuseColor = new Color3(1, 1, 1);
      mat.backFaceCulling = false;
      return mat;
    }
    if (!this.heatmapMaterial || (this.heatmapMaterial as any)._isDisposed) {
      this.heatmapMaterial = new StandardMaterial('editor_weight_heatmap_mat', this.scene);
      this.heatmapMaterial.disableLighting = true;
      this.heatmapMaterial.emissiveColor = new Color3(1, 1, 1);
      this.heatmapMaterial.diffuseColor = new Color3(1, 1, 1);
      this.heatmapMaterial.backFaceCulling = false;
    }
    return this.heatmapMaterial;
  }

  /**
   * Updates the real-time Vertex Color Weight Heatmap (Blue 0.0 -> Cyan -> Green -> Yellow -> Red 1.0)
   * on all target meshes for `activeBoneIndex`.
   */
  public updateWeightHeatmap(mesh?: Mesh, boneIndex: number = this.activeBoneIndex): void {
    const targets = this.getTargetMeshes(mesh);
    for (const t of targets) {
      this.updateSingleMeshHeatmap(t, boneIndex);
    }
  }

  private updateSingleMeshHeatmap(mesh: Mesh, boneIndex: number): void {
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    const mIndices = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind);
    const mWeights = mesh.getVerticesData(VertexBuffer.MatricesWeightsKind);
    if (!positions) return;

    if (!this.originalColorsMap.has(mesh)) {
      const existingColors = mesh.getVerticesData(VertexBuffer.ColorKind);
      this.originalColorsMap.set(mesh, existingColors ? Array.from(existingColors) : null);
      this.originalVertexColorFlag.set(mesh, mesh.useVertexColors);
    }

    if (!this.originalMaterialMap.has(mesh) && mesh.material) {
      this.originalMaterialMap.set(mesh, mesh.material);
    }

    // Switch to pure unlit vertex color heatmap material so dark textures never turn black
    mesh.material = this.getOrCreateHeatmapMaterial(mesh.getScene() || this.scene);

    // Remove selection highlight glow so it does not drown out the heatmap colors with bright blue
    if (this.service.highlightLayer) {
      this.service.highlightLayer.removeMesh(mesh);
    }

    const numVerts = Math.floor(positions.length / 3);
    const colors = new Float32Array(numVerts * 4);

    for (let i = 0; i < numVerts; i++) {
      const w =
        mIndices && mWeights
          ? this.getVertexBoneWeight(mIndices, mWeights, i, boneIndex)
          : 0;
      const [r, g, b] = this.weightToHeatmapRGB(w);
      colors[i * 4] = r;
      colors[i * 4 + 1] = g;
      colors[i * 4 + 2] = b;
      colors[i * 4 + 3] = 1.0;
    }

    mesh.setVerticesData(VertexBuffer.ColorKind, colors, true);
    mesh.useVertexColors = true;
  }

  public restoreOriginalVertexColors(mesh?: Mesh): void {
    const targets = mesh ? this.getTargetMeshes(mesh) : Array.from(this.originalMaterialMap.keys());
    for (const t of targets) {
      this.restoreSingleMeshVertexColors(t);
    }
  }

  private restoreSingleMeshVertexColors(mesh: Mesh): void {
    if (this.originalMaterialMap.has(mesh)) {
      mesh.material = this.originalMaterialMap.get(mesh);
      this.originalMaterialMap.delete(mesh);
    }

    if (this.originalColorsMap.has(mesh)) {
      const orig = this.originalColorsMap.get(mesh);
      const origFlag = this.originalVertexColorFlag.get(mesh) ?? false;
      if (orig) {
        mesh.setVerticesData(VertexBuffer.ColorKind, orig, true);
      } else {
        mesh.removeVerticesData(VertexBuffer.ColorKind);
      }
      mesh.useVertexColors = origFlag;
      this.originalColorsMap.delete(mesh);
      this.originalVertexColorFlag.delete(mesh);
    }

    if (this.service.selectedMesh === mesh && this.service.highlightLayer && !this.isActive) {
      this.service.highlightLayer.addMesh(mesh, this.service.getMeshSelectionColor3());
    }
  }

  private weightToHeatmapRGB(w: number): [number, number, number] {
    const t = Math.max(0, Math.min(1, w));
    if (t < 0.25) {
      const k = t / 0.25;
      return [0.08 * (1 - k) + 0.05 * k, 0.20 * (1 - k) + 0.78 * k, 0.85 * (1 - k) + 0.92 * k];
    } else if (t < 0.5) {
      const k = (t - 0.25) / 0.25;
      return [0.05 * (1 - k) + 0.15 * k, 0.78 * (1 - k) + 0.88 * k, 0.92 * (1 - k) + 0.20 * k];
    } else if (t < 0.75) {
      const k = (t - 0.5) / 0.25;
      return [0.15 * (1 - k) + 0.96 * k, 0.88 * (1 - k) + 0.86 * k, 0.20 * (1 - k) + 0.08 * k];
    } else {
      const k = (t - 0.75) / 0.25;
      return [0.96 * (1 - k) + 0.96 * k, 0.86 * (1 - k) + 0.14 * k, 0.08 * (1 - k) + 0.10 * k];
    }
  }

  /**
   * Rotates the active bone (and its descendant bone chain) by `(pitchDeg, yawDeg, rollDeg)` and
   * deforms all target character meshes using Linear Blend Skinning (LBS) so the artist can test joint deformation!
   */
  public poseActiveBone(
    mesh: Mesh,
    pitchDeg: number,
    yawDeg: number = 0,
    rollDeg: number = 0
  ): void {
    const targets = this.getTargetMeshes(mesh);
    const before = targets.map((t) => ({
      mesh: t,
      pos: t.getVerticesData(VertexBuffer.PositionKind)
        ? Array.from(t.getVerticesData(VertexBuffer.PositionKind)!)
        : null,
      norm: t.getVerticesData(VertexBuffer.NormalKind)
        ? Array.from(t.getVerticesData(VertexBuffer.NormalKind)!)
        : null,
    }));

    for (const t of targets) {
      this.poseSingleMeshActiveBone(t, pitchDeg, yawDeg, rollDeg);
    }

    const after = targets.map((t) => ({
      mesh: t,
      pos: t.getVerticesData(VertexBuffer.PositionKind)
        ? Array.from(t.getVerticesData(VertexBuffer.PositionKind)!)
        : null,
      norm: t.getVerticesData(VertexBuffer.NormalKind)
        ? Array.from(t.getVerticesData(VertexBuffer.NormalKind)!)
        : null,
    }));

    const applyPose = (states: typeof before) => {
      for (const st of states) {
        if (st.mesh.isDisposed()) continue;
        if (st.pos) st.mesh.setVerticesData(VertexBuffer.PositionKind, [...st.pos], true);
        if (st.norm) st.mesh.setVerticesData(VertexBuffer.NormalKind, [...st.norm], true);
        st.mesh.refreshBoundingInfo();
      }
    };

    this.service.recordAction({
      name: `Pose Bone #${this.activeBoneIndex}`,
      undo: () => applyPose(before),
      redo: () => applyPose(after),
    });
  }

  private poseSingleMeshActiveBone(
    mesh: Mesh,
    pitchDeg: number,
    yawDeg: number = 0,
    rollDeg: number = 0
  ): void {
    if (!mesh.skeleton) return;
    const specs = this.getBoneSegments(mesh, mesh.skeleton);
    if (specs.length === 0 || this.activeBoneIndex >= specs.length) return;

    const rawPos = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!rawPos) return;
    if (!mesh.metadata) mesh.metadata = {};
    if (!mesh.metadata.bindPosePositions || mesh.metadata.bindPosePositions.length !== rawPos.length) {
      mesh.metadata.bindPosePositions = Array.from(rawPos);
    }
    const rawNorm = mesh.getVerticesData(VertexBuffer.NormalKind);
    if (
      rawNorm &&
      rawNorm.length === rawPos.length &&
      (!mesh.metadata.bindPoseNormals || mesh.metadata.bindPoseNormals.length !== rawNorm.length)
    ) {
      mesh.metadata.bindPoseNormals = Array.from(rawNorm);
    }

    const bindPos: number[] = mesh.metadata.bindPosePositions;
    const bindNorm: number[] | undefined =
      Array.isArray(mesh.metadata.bindPoseNormals) && mesh.metadata.bindPoseNormals.length === bindPos.length
        ? mesh.metadata.bindPoseNormals
        : undefined;
    const mIndices = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind);
    const mWeights = mesh.getVerticesData(VertexBuffer.MatricesWeightsKind);
    if (!mIndices || !mWeights) return;

    // Find all descendant bones of activeBoneIndex (including activeBoneIndex itself)
    const affectedBones = new Set<number>([this.activeBoneIndex]);
    let added = true;
    while (added) {
      added = false;
      for (let i = 0; i < specs.length; i++) {
        if (!affectedBones.has(i) && specs[i].parentIndex >= 0 && affectedBones.has(specs[i].parentIndex)) {
          affectedBones.add(i);
          added = true;
        }
      }
    }

    mesh.computeWorldMatrix(true);
    const invWorld = mesh.getWorldMatrix().clone().invert();
    const pivot = Vector3.TransformCoordinates(specs[this.activeBoneIndex].headWorldPos, invWorld);

    const quat = Quaternion.FromEulerAngles(
      (pitchDeg * Math.PI) / 180,
      (yawDeg * Math.PI) / 180,
      (rollDeg * Math.PI) / 180
    );
    const rotMat = new Matrix();
    quat.toRotationMatrix(rotMat);

    const numVerts = Math.floor(bindPos.length / 3);
    const deformed = new Float32Array(bindPos.length);
    const deformedNorms = bindNorm ? new Float32Array(bindNorm.length) : null;
    const pOrig = new Vector3();
    const pRot = new Vector3();
    const nOrig = new Vector3();
    const nRot = new Vector3();

    for (let i = 0; i < numVerts; i++) {
      pOrig.set(bindPos[i * 3], bindPos[i * 3 + 1], bindPos[i * 3 + 2]);

      let affectedWeight = 0;
      const base = i * 4;
      for (let k = 0; k < 4; k++) {
        const bIdx = Math.round(mIndices[base + k]);
        if (affectedBones.has(bIdx)) {
          affectedWeight += mWeights[base + k];
        }
      }

      if (affectedWeight <= 1e-5) {
        deformed[i * 3] = pOrig.x;
        deformed[i * 3 + 1] = pOrig.y;
        deformed[i * 3 + 2] = pOrig.z;
        if (deformedNorms && bindNorm) {
          deformedNorms[i * 3] = bindNorm[i * 3];
          deformedNorms[i * 3 + 1] = bindNorm[i * 3 + 1];
          deformedNorms[i * 3 + 2] = bindNorm[i * 3 + 2];
        }
      } else {
        const w = Math.min(1, affectedWeight);
        const rel = pOrig.subtract(pivot);
        Vector3.TransformCoordinatesToRef(rel, rotMat, pRot);
        pRot.addInPlace(pivot);
        const blended = Vector3.Lerp(pOrig, pRot, w);
        deformed[i * 3] = blended.x;
        deformed[i * 3 + 1] = blended.y;
        deformed[i * 3 + 2] = blended.z;

        if (deformedNorms && bindNorm) {
          nOrig.set(bindNorm[i * 3], bindNorm[i * 3 + 1], bindNorm[i * 3 + 2]);
          Vector3.TransformNormalToRef(nOrig, rotMat, nRot);
          const blendedNorm = Vector3.Lerp(nOrig, nRot, w);
          if (blendedNorm.lengthSquared() > 1e-10) {
            blendedNorm.normalize();
          } else {
            blendedNorm.copyFrom(nOrig);
          }
          deformedNorms[i * 3] = blendedNorm.x;
          deformedNorms[i * 3 + 1] = blendedNorm.y;
          deformedNorms[i * 3 + 2] = blendedNorm.z;
        }
      }
    }

    mesh.setVerticesData(VertexBuffer.PositionKind, deformed, true);
    if (deformedNorms) {
      mesh.setVerticesData(VertexBuffer.NormalKind, deformedNorms, true);
    } else {
      const indices = mesh.getIndices();
      if (indices) {
        const norms: number[] = [];
        VertexData.ComputeNormals(deformed, indices, norms, {
          useRightHandedSystem: this.shouldUseRightHandedNormals(mesh),
        });
        mesh.setVerticesData(VertexBuffer.NormalKind, norms, true);
      }
    }
    mesh.refreshBoundingInfo();
  }

  /**
   * Restores all target character meshes back to clean Bind Pose (T-Pose / rest pose).
   */
  public resetBindPose(mesh: Mesh): void {
    const targets = this.getTargetMeshes(mesh);
    const before = targets.map((t) => ({
      mesh: t,
      pos: t.getVerticesData(VertexBuffer.PositionKind)
        ? Array.from(t.getVerticesData(VertexBuffer.PositionKind)!)
        : null,
      norm: t.getVerticesData(VertexBuffer.NormalKind)
        ? Array.from(t.getVerticesData(VertexBuffer.NormalKind)!)
        : null,
    }));

    for (const t of targets) {
      this.resetSingleMeshBindPose(t);
    }

    const after = targets.map((t) => ({
      mesh: t,
      pos: t.getVerticesData(VertexBuffer.PositionKind)
        ? Array.from(t.getVerticesData(VertexBuffer.PositionKind)!)
        : null,
      norm: t.getVerticesData(VertexBuffer.NormalKind)
        ? Array.from(t.getVerticesData(VertexBuffer.NormalKind)!)
        : null,
    }));

    const applyPose = (states: typeof before) => {
      for (const st of states) {
        if (st.mesh.isDisposed()) continue;
        if (st.pos) st.mesh.setVerticesData(VertexBuffer.PositionKind, [...st.pos], true);
        if (st.norm) st.mesh.setVerticesData(VertexBuffer.NormalKind, [...st.norm], true);
        st.mesh.refreshBoundingInfo();
      }
    };

    this.service.recordAction({
      name: `Reset Bind Pose (${mesh.name})`,
      undo: () => applyPose(before),
      redo: () => applyPose(after),
    });
  }

  private shouldUseRightHandedNormals(mesh: Mesh): boolean {
    const sceneRH = Boolean(mesh.getScene()?.useRightHandedSystem);
    const negDet = mesh.computeWorldMatrix(true).determinant() < 0;
    return sceneRH !== negDet;
  }

  private resetSingleMeshBindPose(mesh: Mesh): void {
    const bindPos: number[] | undefined = mesh.metadata?.bindPosePositions;
    if (!bindPos) return;

    mesh.setVerticesData(VertexBuffer.PositionKind, bindPos.slice(), true);
    const bindNorm: number[] | undefined = mesh.metadata?.bindPoseNormals;
    if (Array.isArray(bindNorm) && bindNorm.length === bindPos.length) {
      mesh.setVerticesData(VertexBuffer.NormalKind, bindNorm.slice(), true);
    } else {
      const indices = mesh.getIndices();
      if (indices) {
        const norms: number[] = [];
        VertexData.ComputeNormals(bindPos, indices, norms, {
          useRightHandedSystem: this.shouldUseRightHandedNormals(mesh),
        });
        mesh.setVerticesData(VertexBuffer.NormalKind, norms, true);
      }
    }
    mesh.refreshBoundingInfo();
  }

  private cloneSpecs(specs: BoneNodeSpec[]): BoneNodeSpec[] {
    return specs.map((s) => ({
      name: s.name,
      parentIndex: s.parentIndex,
      headWorldPos: s.headWorldPos.clone(),
      tailWorldPos: s.tailWorldPos.clone(),
    }));
  }

  private captureRigSkinState(mesh: Mesh): {
    specs: BoneNodeSpec[];
    skin: Array<{ mesh: Mesh; indices: number[] | null; weights: number[] | null }>;
  } {
    const specs = mesh.skeleton ? this.cloneSpecs(this.getBoneSegments(mesh, mesh.skeleton)) : [];
    const targets = this.getTargetMeshes(mesh);
    const skin = targets.map((t) => ({
      mesh: t,
      indices: t.getVerticesData(VertexBuffer.MatricesIndicesKind)
        ? Array.from(t.getVerticesData(VertexBuffer.MatricesIndicesKind)!)
        : null,
      weights: t.getVerticesData(VertexBuffer.MatricesWeightsKind)
        ? Array.from(t.getVerticesData(VertexBuffer.MatricesWeightsKind)!)
        : null,
    }));
    return { specs, skin };
  }

  private restoreRigSkinState(
    mesh: Mesh,
    state: { specs: BoneNodeSpec[]; skin: Array<{ mesh: Mesh; indices: number[] | null; weights: number[] | null }> }
  ): void {
    if (mesh.isDisposed()) return;
    if (state.specs.length > 0 && mesh.skeleton) {
      this.syncBonesWithSpecs(mesh, this.cloneSpecs(state.specs));
    }
    for (const st of state.skin) {
      if (st.mesh.isDisposed()) continue;
      if (st.indices) this.setMeshMatrixIndices(st.mesh, st.indices);
      if (st.weights) st.mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, [...st.weights], true);
      if (this.showHeatmap && this.isActive) {
        this.updateSingleMeshHeatmap(st.mesh, this.activeBoneIndex);
      }
    }
    if (this.showBoneOverlay && mesh.skeleton) {
      this.refreshBoneOverlay(mesh);
    }
    this.onWeightsModified?.(mesh, this.analyzeWeights(mesh));
  }

  /**
   * Dynamically adjusts the heights of the arms/shoulders and hips/legs across the skeleton
   * and automatically re-binds envelope skin weights so the rig matches any stylized character!
   */
  public adjustBoneHeights(mesh: Mesh, armRatio: number, hipRatio: number): void {
    if (!mesh || !mesh.skeleton) return;
    const specs = this.getBoneSegments(mesh, mesh.skeleton);
    if (specs.length === 0) return;

    const beforeState = this.captureRigSkinState(mesh);
    const targets = this.getTargetMeshes(mesh);
    let minW = new Vector3(Infinity, Infinity, Infinity);
    let maxW = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const t of targets) {
      t.computeWorldMatrix(true);
      t.refreshBoundingInfo();
      const b = t.getBoundingInfo().boundingBox;
      minW = Vector3.Minimize(minW, b.minimumWorld);
      maxW = Vector3.Maximize(maxW, b.maximumWorld);
    }
    const height = Math.max(0.2, maxW.y - minW.y);
    const bottomY = minW.y;

    const armY = bottomY + armRatio * height;
    const hipY = bottomY + hipRatio * height;
    const chestY = bottomY + (hipRatio + (armRatio - hipRatio) * 0.75) * height;
    const neckY = bottomY + Math.min(0.95, armRatio + 0.06) * height;

    for (const s of specs) {
      if (s.name.includes('Arm') || s.name.includes('Shoulder') || s.name.includes('Hand')) {
        s.headWorldPos.y = armY;
        s.tailWorldPos.y = armY;
      } else if (s.name === 'Chest') {
        s.headWorldPos.y = chestY;
        s.tailWorldPos.y = armY;
      } else if (s.name === 'Neck') {
        s.headWorldPos.y = armY;
        s.tailWorldPos.y = neckY;
      } else if (s.name === 'Head') {
        s.headWorldPos.y = neckY;
      } else if (s.name === 'Hips') {
        s.headWorldPos.y = hipY;
        s.tailWorldPos.y = chestY;
      } else if (s.name === 'Root') {
        s.tailWorldPos.y = hipY;
      } else if (s.name.includes('UpLeg')) {
        s.headWorldPos.y = hipY;
        s.tailWorldPos.y = bottomY + hipRatio * 0.5 * height;
      } else if (s.name.includes('Leg_')) {
        s.headWorldPos.y = bottomY + hipRatio * 0.5 * height;
      }
    }

    this.syncBonesWithSpecs(mesh, specs);

    if (this.showBoneOverlay) {
      this.refreshBoneOverlay(mesh);
    }

    for (const t of targets) {
      this.bindSingleMeshSkinWeights(t, t.skeleton || mesh.skeleton);
      if (this.showHeatmap && this.isActive) {
        this.updateSingleMeshHeatmap(t, this.activeBoneIndex);
      }
    }

    const afterState = this.captureRigSkinState(mesh);
    this.service.recordAction({
      name: `Adjust Rig Proportions (${mesh.name})`,
      undo: () => this.restoreRigSkinState(mesh, beforeState),
      redo: () => this.restoreRigSkinState(mesh, afterState),
    });

    this.onWeightsModified?.(mesh, this.analyzeWeights(mesh));
  }

  /**
   * Nudges the active joint/bone position by a world delta vector and recalculates weights.
   */
  public nudgeActiveBone(mesh: Mesh, delta: Vector3): void {
    if (!mesh || !mesh.skeleton) return;
    const specs = this.getBoneSegments(mesh, mesh.skeleton);
    const idx = Math.min(this.activeBoneIndex, specs.length - 1);
    if (!specs[idx]) return;

    const beforeState = this.captureRigSkinState(mesh);
    specs[idx].headWorldPos.addInPlace(delta);
    specs[idx].tailWorldPos.addInPlace(delta);

    this.syncBonesWithSpecs(mesh, specs);

    if (this.showBoneOverlay) {
      this.refreshBoneOverlay(mesh);
    }

    const targets = this.getTargetMeshes(mesh);
    for (const t of targets) {
      this.bindSingleMeshSkinWeights(t, t.skeleton || mesh.skeleton);
      if (this.showHeatmap && this.isActive) {
        this.updateSingleMeshHeatmap(t, this.activeBoneIndex);
      }
    }

    const afterState = this.captureRigSkinState(mesh);
    this.service.recordAction({
      name: `Nudge Bone "${specs[idx].name}"`,
      undo: () => this.restoreRigSkinState(mesh, beforeState),
      redo: () => this.restoreRigSkinState(mesh, afterState),
    });

    this.onWeightsModified?.(mesh, this.analyzeWeights(mesh));
  }

  /**
   * Synchronizes bone local matrices and linked TransformNodes with updated specs.
   */
  public syncBonesWithSpecs(mesh: Mesh, customSpecs?: BoneNodeSpec[]): void {
    if (!mesh || !mesh.skeleton) return;
    const specs = customSpecs || this.getBoneSegments(mesh, mesh.skeleton);
    const bones = mesh.skeleton.bones;
    const rootParent = mesh.parent as Nullable<Node>;
    let invParentMat: Nullable<Matrix> = null;
    if (rootParent && 'getWorldMatrix' in rootParent) {
      (rootParent as any).computeWorldMatrix(true);
      invParentMat = Matrix.Invert((rootParent as any).getWorldMatrix());
    }

    for (let i = 0; i < specs.length && i < bones.length; i++) {
      const spec = specs[i];
      const bone = bones[i];
      const pIdx = spec.parentIndex;
      const headPos = spec.headWorldPos;
      const parentHeadPos =
        pIdx >= 0 && specs[pIdx]
          ? specs[pIdx].headWorldPos
          : Vector3.Zero();
      const worldDelta = pIdx >= 0 ? headPos.subtract(parentHeadPos) : null;
      const localOffset =
        worldDelta !== null
          ? invParentMat
            ? Vector3.TransformNormal(worldDelta, invParentMat)
            : worldDelta
          : invParentMat
          ? Vector3.TransformCoordinates(headPos, invParentMat)
          : headPos.clone();
      const localMat = Matrix.Translation(localOffset.x, localOffset.y, localOffset.z);
      bone.updateMatrix(localMat);
      bone.getBaseMatrix().copyFrom(localMat);

      let tNode = bone.getTransformNode();
      if (!tNode) {
        const pBone = bone.getParent();
        const pNode = pBone ? pBone.getTransformNode() : rootParent;
        tNode = new TransformNode(spec.name, this.scene);
        if (pNode) tNode.parent = pNode;
        tNode.metadata = { isBoneNode: true, skeletonId: mesh.skeleton.id };
        bone.linkTransformNode(tNode);
      }
      tNode.position.copyFrom(localOffset);
    }

    const serializedSpecs = specs.map((s) => ({
      name: s.name,
      parentIndex: s.parentIndex,
      head: [s.headWorldPos.x, s.headWorldPos.y, s.headWorldPos.z],
      tail: [s.tailWorldPos.x, s.tailWorldPos.y, s.tailWorldPos.z],
      rotationDeg: [0, 0, 0],
    }));

    const targets = this.getTargetMeshes(mesh);
    for (const t of targets) {
      if (!t.metadata) t.metadata = {};
      t.metadata.rigBoneSpecs = serializedSpecs;
    }
  }

  /**
   * Ensures every bone in skeleton has a linked TransformNode so GLTF2Export writes out skins & joints.
   */
  public ensureSkeletonLinkedTransformNodes(skeleton: Skeleton, mesh: Mesh): void {
    for (const bone of skeleton.bones) {
      if (!bone.getTransformNode()) {
        const parentBone = bone.getParent();
        const parentNode = parentBone ? parentBone.getTransformNode() : (mesh.parent as Nullable<Node>);
        const tNode = new TransformNode(bone.name || 'Bone', this.scene);
        if (parentNode) {
          tNode.parent = parentNode;
        }
        tNode.metadata = { isBoneNode: true, skeletonId: skeleton.id };
        const localMat = bone.getLocalMatrix();
        const scaling = new Vector3();
        const rot = new Quaternion();
        const trans = new Vector3();
        localMat.decompose(scaling, rot, trans);
        tNode.position.copyFrom(trans);
        tNode.rotationQuaternion = rot;
        tNode.scaling.copyFrom(scaling);
        bone.linkTransformNode(tNode);
      }
    }
  }

  /**
   * Prepares all meshes in the scene for clean GLTF/GLB/OBJ export by restoring
   * original materials, removing temporary weight heatmap vertex colors,
   * resetting pose tests, and ensuring all bones have linked transform nodes.
   */
  public prepareMeshesForExport(): void {
    // 1. Reset any active pose bend test to bind pose (without mutating Undo history)
    for (const mesh of this.scene.meshes) {
      if (mesh instanceof Mesh && mesh.metadata?.bindPosePositions) {
        this.resetSingleMeshBindPose(mesh);
      }
    }

    // 2. Restore all original materials and vertex colors
    const meshesWithHeatmap = new Set<Mesh>([
      ...this.originalMaterialMap.keys(),
      ...this.originalColorsMap.keys(),
    ]);

    for (const mesh of meshesWithHeatmap) {
      if (mesh.isDisposed()) continue;
      this.restoreOriginalVertexColors(mesh);
    }

    // Double check any mesh that might still have heatmap material or temporary colors
    for (const mesh of this.scene.meshes) {
      if (mesh instanceof Mesh) {
        if (mesh.material && mesh.material.name === 'editor_weight_heatmap_mat') {
          if (this.originalMaterialMap.has(mesh)) {
            mesh.material = this.originalMaterialMap.get(mesh);
          } else {
            mesh.material = null;
          }
        }
      }
    }

    // 3. Ensure all skeletons on meshes have linked transform nodes so GLTF2Export writes skins & joints
    for (const mesh of this.scene.meshes) {
      if (mesh instanceof Mesh && mesh.skeleton) {
        this.ensureSkeletonLinkedTransformNodes(mesh.skeleton, mesh);
      }
    }

    // 4. Ensure joint matrices indices are stored as UNSIGNED_BYTE (or UNSIGNED_SHORT) vertex buffers
    // to prevent Babylon GLTF exporter from calculating mismatched byte offsets across submeshes
    for (const mesh of this.scene.meshes) {
      if (mesh instanceof Mesh && mesh.isVerticesDataPresent(VertexBuffer.MatricesIndicesKind)) {
        const vb = mesh.getVertexBuffer(VertexBuffer.MatricesIndicesKind);
        if (vb && vb.type === VertexBuffer.FLOAT) {
          const raw = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind);
          if (raw) {
            this.setMeshMatrixIndices(mesh, raw);
          }
        }
      }
    }
  }

  /**
   * Sets MatricesIndicesKind as an UNSIGNED_BYTE (or UNSIGNED_SHORT) vertex buffer.
   * Standard glTF requires integer types (UNSIGNED_BYTE / UNSIGNED_SHORT) for JOINTS_0.
   * If stored as floats in Babylon, the glTF serializer converts the buffer to bytes but
   * incorrectly computes submesh accessor byteOffsets using the float byteStride (16),
   * causing bufferView overflow and corrupt GLB files!
   */
  public setMeshMatrixIndices(mesh: Mesh, indices: ArrayLike<number>): void {
    const numIndices = indices.length;
    let maxIdx = 0;
    for (let i = 0; i < numIndices; i++) {
      if (indices[i] > maxIdx) maxIdx = indices[i];
    }

    if (maxIdx < 256) {
      const uint8Arr = indices instanceof Uint8Array ? indices : new Uint8Array(numIndices);
      if (!(indices instanceof Uint8Array)) {
        for (let i = 0; i < numIndices; i++) {
          uint8Arr[i] = Math.round(indices[i]);
        }
      }
      const vb = new VertexBuffer(
        mesh.getEngine(),
        uint8Arr,
        VertexBuffer.MatricesIndicesKind,
        false,
        false,
        4,
        false,
        0,
        4,
        VertexBuffer.UNSIGNED_BYTE
      );
      mesh.setVerticesBuffer(vb);
    } else {
      const uint16Arr = indices instanceof Uint16Array ? indices : new Uint16Array(numIndices);
      if (!(indices instanceof Uint16Array)) {
        for (let i = 0; i < numIndices; i++) {
          uint16Arr[i] = Math.round(indices[i]);
        }
      }
      const vb = new VertexBuffer(
        mesh.getEngine(),
        uint16Arr,
        VertexBuffer.MatricesIndicesKind,
        false,
        false,
        4,
        false,
        0,
        4,
        VertexBuffer.UNSIGNED_SHORT
      );
      mesh.setVerticesBuffer(vb);
    }
  }

  /**
   * Re-activates the weight heatmap and bone overlay after an export completes.
   */
  public restoreMeshesAfterExport(): void {
    const mesh = this.activeMesh || this.getActiveTargetMesh();
    if (this.isActive && mesh && !mesh.isDisposed()) {
      if (this.showHeatmap) {
        this.updateWeightHeatmap(mesh);
      }
      if (this.showBoneOverlay) {
        this.refreshBoneOverlay(mesh);
      }
    }
  }

  /**
   * Renders a 3D bone wireframe overlay and active joint sphere in the viewport.
   */
  public refreshBoneOverlay(mesh: Mesh): void {
    this.clearBoneOverlay();
    if (!mesh || mesh.isDisposed() || !mesh.skeleton) return;

    const specs = this.getBoneSegments(mesh, mesh.skeleton);
    if (specs.length === 0) return;

    const lines: Vector3[][] = [];
    for (let i = 0; i < specs.length; i++) {
      const s = specs[i];
      lines.push([s.headWorldPos.clone(), s.tailWorldPos.clone()]);
    }

    this.boneOverlayMesh = MeshBuilder.CreateLineSystem(
      'editor_rig_bone_helpers',
      { lines },
      this.scene
    );
    this.boneOverlayMesh.color = new Color3(0.25, 0.88, 0.98);
    this.boneOverlayMesh.isPickable = false;
    this.boneOverlayMesh.renderingGroupId = 2;

    const activeSpec = specs[Math.min(this.activeBoneIndex, specs.length - 1)];
    if (activeSpec) {
      this.activeBoneMarker = MeshBuilder.CreateSphere(
        'editor_rig_active_bone_marker',
        { diameter: 0.08, segments: 10 },
        this.scene
      );
      this.activeBoneMarker.position.copyFrom(activeSpec.headWorldPos);
      const mat = new StandardMaterial('editor_rig_active_marker_mat', this.scene);
      mat.emissiveColor = new Color3(1.0, 0.35, 0.1);
      mat.disableLighting = true;
      this.activeBoneMarker.material = mat;
      this.activeBoneMarker.isPickable = false;
      this.activeBoneMarker.renderingGroupId = 2;
    }
  }

  public clearBoneOverlay(): void {
    if (this.boneOverlayMesh) {
      this.boneOverlayMesh.dispose();
      this.boneOverlayMesh = null;
    }
    if (this.activeBoneMarker) {
      if (this.activeBoneMarker.material) this.activeBoneMarker.material.dispose();
      this.activeBoneMarker.dispose();
      this.activeBoneMarker = null;
    }
  }

  public analyzeWeights(primaryMesh?: Nullable<Mesh>): WeightStats {
    const root = primaryMesh || this.getActiveTargetMesh();
    if (!root || root.isDisposed() || !root.skeleton) {
      return {
        meshName: root?.name || 'None',
        hasSkeleton: false,
        boneCount: 0,
        activeBoneName: 'None',
        activeBoneIndex: 0,
        influencedVertexCount: 0,
        averageActiveWeight: 0,
      };
    }

    const targets = this.getTargetMeshes(root);
    const bones = root.skeleton.bones;
    const boneIdx = Math.min(this.activeBoneIndex, Math.max(0, bones.length - 1));
    const activeBoneName = bones[boneIdx]?.name || `Bone_${boneIdx}`;

    let influencedVertexCount = 0;
    let sumWeight = 0;

    for (const m of targets) {
      const mIndices = m.getVerticesData(VertexBuffer.MatricesIndicesKind);
      const mWeights = m.getVerticesData(VertexBuffer.MatricesWeightsKind);
      const numVerts = m.getTotalVertices();

      if (mIndices && mWeights && numVerts > 0) {
        for (let i = 0; i < numVerts; i++) {
          const w = this.getVertexBoneWeight(mIndices, mWeights, i, boneIdx);
          if (w > 0.01) {
            influencedVertexCount++;
            sumWeight += w;
          }
        }
      }
    }

    const meshDisplayName =
      targets.length > 1
        ? `${root.name} (+${targets.length - 1} parts)`
        : root.name;

    return {
      meshName: meshDisplayName,
      hasSkeleton: true,
      boneCount: bones.length,
      activeBoneName,
      activeBoneIndex: boneIdx,
      influencedVertexCount,
      averageActiveWeight:
        influencedVertexCount > 0 ? Math.round((sumWeight / influencedVertexCount) * 100) / 100 : 0,
    };
  }

  private initPointerHandling(): void {
    if (typeof window !== 'undefined') {
      window.addEventListener('pointerup', () => {
        if (this.isActive && this.isPainting) {
          this.endPaintStroke();
        }
      });
    }

    if (this.service.canvas) {
      this.pointerLeaveHandler = () => {
        if (this.isActive) this.hideBrushCursors();
      };
      this.service.canvas.addEventListener('pointerleave', this.pointerLeaveHandler);
    }

    this.scene.onPointerObservable.add((pointerInfo: PointerInfo) => {
      if (!this.isActive || this.service.isSceneInteractionLocked) return;
      const evt = pointerInfo.event as MouseEvent;
      const isLeft = evt ? evt.button === 0 : true;

      switch (pointerInfo.type) {
        case PointerEventTypes.POINTERDOWN:
          if (isLeft) this.handlePointerDown(pointerInfo);
          break;
        case PointerEventTypes.POINTERMOVE:
          this.handlePointerMove(pointerInfo);
          break;
        case PointerEventTypes.POINTERUP:
          if (isLeft && this.isPainting) this.endPaintStroke();
          break;
      }
    });
  }

  private pickPaintableMesh(
    existingPick?: Nullable<PointerInfo['pickInfo']>
  ): Nullable<{ mesh: Mesh; worldPos: Vector3; worldNormal: Vector3 }> {
    let pick = existingPick || null;
    const isValidPick = (p: typeof pick): boolean =>
      Boolean(
        p &&
          p.hit &&
          p.pickedPoint &&
          p.pickedMesh instanceof Mesh &&
          p.pickedMesh.isVisible &&
          !p.pickedMesh.isDisposed() &&
          !this.service.isGizmoMesh(p.pickedMesh) &&
          !this.service.isEditorHelper(p.pickedMesh) &&
          p.pickedMesh !== this.service.gridMesh
      );

    if (!isValidPick(pick)) {
      pick = this.scene.pick(
        this.scene.pointerX,
        this.scene.pointerY,
        (m) =>
          m instanceof Mesh &&
          m.isVisible &&
          !m.isDisposed() &&
          !this.service.isGizmoMesh(m) &&
          !this.service.isEditorHelper(m) &&
          m !== this.service.gridMesh
      );
    }

    if (!isValidPick(pick) || !pick || !pick.pickedPoint || !(pick.pickedMesh instanceof Mesh)) {
      return null;
    }

    const normal = pick.getNormal(true, true) || Vector3.Up();
    if (normal.lengthSquared() > 1e-6) {
      normal.normalize();
    } else {
      normal.set(0, 1, 0);
    }

    return {
      mesh: pick.pickedMesh,
      worldPos: pick.pickedPoint.clone(),
      worldNormal: normal,
    };
  }

  private alignRingToSurface(ring: Mesh, worldPos: Vector3, worldNormal: Vector3): void {
    ring.position.copyFrom(worldPos.add(worldNormal.scale(0.006)));
    const up = Vector3.Up();
    const dot = Vector3.Dot(up, worldNormal);
    if (dot > 0.999) {
      ring.rotationQuaternion = null;
      ring.rotation.set(0, 0, 0);
    } else if (dot < -0.999) {
      ring.rotationQuaternion = null;
      ring.rotation.set(Math.PI, 0, 0);
    } else {
      const axis = Vector3.Cross(up, worldNormal).normalize();
      const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
      ring.rotationQuaternion = Quaternion.RotationAxis(axis, angle);
    }
  }

  public updateBrushCursorVisual(
    hit: Nullable<{ mesh: Mesh; worldPos: Vector3; worldNormal: Vector3 }>
  ): void {
    this.initCursor();
    if (!hit || !this.isActive) {
      this.hideBrushCursors();
      return;
    }

    if (this.cursorRing && !this.cursorRing.isDisposed()) {
      this.alignRingToSurface(this.cursorRing, hit.worldPos, hit.worldNormal);
      this.cursorRing.isVisible = true;
    }

    if (this.cursorSphere && !this.cursorSphere.isDisposed()) {
      this.cursorSphere.position.copyFrom(hit.worldPos);
      this.cursorSphere.isVisible = true;
    }

    if (this.symCursorRing && !this.symCursorRing.isDisposed()) {
      if (this.symmetryX) {
        hit.mesh.computeWorldMatrix(true);
        const worldMat = hit.mesh.getWorldMatrix();
        const invWorld = worldMat.clone().invert();
        const localPos = Vector3.TransformCoordinates(hit.worldPos, invWorld);
        if (Math.abs(localPos.x) > 0.02) {
          const symLocalPos = new Vector3(-localPos.x, localPos.y, localPos.z);
          const symWorldPos = Vector3.TransformCoordinates(symLocalPos, worldMat);
          const localNorm = Vector3.TransformNormal(hit.worldNormal, invWorld);
          const symLocalNorm = new Vector3(-localNorm.x, localNorm.y, localNorm.z);
          const symWorldNorm = Vector3.TransformNormal(symLocalNorm, worldMat);
          if (symWorldNorm.lengthSquared() > 1e-6) {
            symWorldNorm.normalize();
          } else {
            symWorldNorm.set(0, 1, 0);
          }
          this.alignRingToSurface(this.symCursorRing, symWorldPos, symWorldNorm);
          this.symCursorRing.isVisible = true;
        } else {
          this.symCursorRing.isVisible = false;
        }
      } else {
        this.symCursorRing.isVisible = false;
      }
    }
  }

  private handlePointerDown(pointerInfo: PointerInfo): void {
    const hit = this.pickPaintableMesh(pointerInfo.pickInfo);
    this.updateBrushCursorVisual(hit);
    if (!hit) return;

    const mesh = hit.mesh;
    this.activeMesh = mesh;
    this.isPainting = true;

    if (this.scene.activeCamera) {
      this.scene.activeCamera.detachControl();
    }

    this.strokePreStates.clear();
    const targets = this.getTargetMeshes(mesh);
    for (const t of targets) {
      const preW = t.getVerticesData(VertexBuffer.MatricesWeightsKind);
      const preI = t.getVerticesData(VertexBuffer.MatricesIndicesKind);
      if (preW && preI) {
        this.strokePreStates.set(t, {
          weights: Array.from(preW),
          indices: Array.from(preI),
        });
      }
    }

    this.applyWeightBrushStroke(mesh, hit.worldPos, this.activeBoneIndex);
  }

  private handlePointerMove(pointerInfo: PointerInfo): void {
    const hit = this.pickPaintableMesh(pointerInfo.pickInfo);
    this.updateBrushCursorVisual(hit);
    if (hit && this.isPainting && this.activeMesh) {
      this.applyWeightBrushStroke(this.activeMesh, hit.worldPos, this.activeBoneIndex);
    }
  }

  private endPaintStroke(): void {
    this.isPainting = false;
    if (this.scene.activeCamera && this.service.canvas) {
      this.scene.activeCamera.attachControl(this.service.canvas, true);
    }

    const modifiedMeshes: Array<{
      mesh: Mesh;
      preW: number[];
      preI: number[];
      postW: number[];
      postI: number[];
    }> = [];

    for (const [m, pre] of this.strokePreStates.entries()) {
      if (m.isDisposed()) continue;
      const postW = Array.from(m.getVerticesData(VertexBuffer.MatricesWeightsKind) || []);
      const postI = Array.from(m.getVerticesData(VertexBuffer.MatricesIndicesKind) || []);
      let changed = false;
      if (postW.length !== pre.weights.length) {
        changed = true;
      } else {
        for (let i = 0; i < postW.length; i++) {
          if (Math.abs(postW[i] - pre.weights[i]) > 1e-4) {
            changed = true;
            break;
          }
        }
      }
      if (changed) {
        modifiedMeshes.push({ mesh: m, preW: pre.weights, preI: pre.indices, postW, postI });
      }
    }

    if (modifiedMeshes.length > 0) {
      this.service.recordAction({
        name: `Weight Paint (${modifiedMeshes.map((x) => x.mesh.name).join(', ')})`,
        undo: () => {
          for (const item of modifiedMeshes) {
            if (!item.mesh.isDisposed()) {
              this.setMeshMatrixIndices(item.mesh, item.preI);
              item.mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, item.preW, true);
              if (this.showHeatmap && this.isActive) this.updateWeightHeatmap(item.mesh);
            }
          }
          this.onWeightsModified?.(modifiedMeshes[0].mesh, this.analyzeWeights(modifiedMeshes[0].mesh));
        },
        redo: () => {
          for (const item of modifiedMeshes) {
            if (!item.mesh.isDisposed()) {
              this.setMeshMatrixIndices(item.mesh, item.postI);
              item.mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, item.postW, true);
              if (this.showHeatmap && this.isActive) this.updateWeightHeatmap(item.mesh);
            }
          }
          this.onWeightsModified?.(modifiedMeshes[0].mesh, this.analyzeWeights(modifiedMeshes[0].mesh));
        },
      });
    }

    this.strokePreStates.clear();
    this.activeMesh = null;
  }

  public dispose(): void {
    this.setActive(false);
    this.clearBoneOverlay();
    if (this.pointerLeaveHandler && this.service.canvas) {
      this.service.canvas.removeEventListener('pointerleave', this.pointerLeaveHandler);
      this.pointerLeaveHandler = null;
    }
    for (const m of [this.cursorRing, this.cursorSphere, this.symCursorRing]) {
      if (m && !m.isDisposed()) {
        if (m.material) m.material.dispose();
        m.dispose();
      }
    }
    this.cursorRing = null;
    this.cursorSphere = null;
    this.symCursorRing = null;
    this.cursorMat = null;
    this.cursorSphereMat = null;
  }
}
