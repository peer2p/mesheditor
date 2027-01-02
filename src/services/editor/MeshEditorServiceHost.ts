import type {
  AbstractMesh,
  AnimationGroup,
  Color3,
  DirectionalLight,
  Engine,
  GizmoManager,
  HemisphericLight,
  HighlightLayer,
  Layer,
  LinesMesh,
  Mesh,
  Nullable,
  Observer,
  RawTexture,
  Scene,
  StandardMaterial,
  Texture,
  TransformNode,
  UniversalCamera,
  Vector2,
  Vector3,
} from '@babylonjs/core';
import type { GridMaterial } from '@babylonjs/materials';
import type { AIAgentService } from '../../AIAgentService';
import type { KeyframeAnimationService } from '../../animation/KeyframeAnimationService';
import type { DecalController } from '../../decals/DecalController';
import type { MeshSurfaceSnapshot } from '../../geometry/facetSurfaceUtils';
import type { HeightmapController } from '../../heightmap/HeightmapController';
import type { PathExtrusionController } from '../../pathExtrusion/PathExtrusionController';
import type { TexturePaintController } from '../../painting/TexturePaintController';
import type { WeightPaintController } from '../../rigging/WeightPaintController';
import type { GaussianSplatController } from '../../splatting/GaussianSplatController';
import type { TextureAtlasManager, VoxelPainterController } from '../../voxel';
import type {
  ActionRecord,
  ExportOptions,
  MeshEditorServiceEvents,
  SceneBackgroundMode,
  ViewportShadingMode,
} from '../../types';

export const DEFAULT_SCENE_NAME = 'untitled_scene';

export interface ResolvedTargetFacet {
  faceIds: number[];
  isQuad: boolean;
  normal: Vector3;
  cornerPositions: Vector3[];
}

export interface QuadFaceInfo {
  faceIds: [number, number];
  quadIndices: [number, number, number, number];
  quadPositions: [Vector3, Vector3, Vector3, Vector3];
  quadUVs: [Vector2, Vector2, Vector2, Vector2];
  normal: Vector3;
  centroid: Vector3;
}

/**
 * Shared host contract exposed by `MeshEditorService` to its modular domain services.
 * Prevents circular runtime dependencies while preserving strict TypeScript typing.
 */
export interface MeshEditorServiceHost {
  // Babylon Core
  canvas: HTMLCanvasElement;
  engine: Engine;
  scene: Scene;
  camera: UniversalCamera;
  ambientLight: HemisphericLight;
  sunLight: DirectionalLight;
  gridMesh: Mesh;
  gridMaterial: GridMaterial;
  backgroundGradientLayer: Layer | null;
  backgroundGradientTexture: RawTexture | null;
  highlightLayer: HighlightLayer;
  gizmoManager: GizmoManager;

  // Sub-controllers & managers
  aiAgent: AIAgentService;
  textureAtlasManager: TextureAtlasManager;
  voxelPainter: VoxelPainterController;
  pathExtrusion: PathExtrusionController;
  weightPaintController: WeightPaintController;
  keyframeAnimationService: KeyframeAnimationService;
  decalController: DecalController;
  texturePaintController: TexturePaintController;
  heightmapController: HeightmapController;
  gaussianSplatController: GaussianSplatController;
  shaderStudioStateProvider?: {
    exportState: () => any;
    restoreState: (state: any) => Promise<void> | void;
  };
  parametricGeneratorStateProvider?: {
    exportState: () => any;
    restoreState: (state: any) => Promise<void> | void;
    resetState?: () => void;
  };
  modularKitStateProvider?: {
    exportState: () => any;
    restoreState: (state: any) => Promise<void> | void;
    resetState?: () => void;
  };

  // Model & selection state
  currentModelRoot: TransformNode | null;
  importedMeshes: Mesh[];
  selectedNodes: TransformNode[];
  clipboardNodes: TransformNode[];
  clipboardMesh: Mesh | null;
  groups: TransformNode[];
  /** @internal */
  groupCounter: number;
  undoStack: ActionRecord[];
  redoStack: ActionRecord[];
  /** @internal */
  historySuppressionDepth: number;
  /** @internal */
  capturedActionBatches: ActionRecord[][];
  /** @internal */
  savedUndoAction: ActionRecord | null | 'NEVER_MATCH';
  /** @internal */
  sceneName: string;
  /** @internal */
  hasCustomSceneName: boolean;
  /** @internal */
  isDocumentDirty: boolean;
  /** @internal */
  inMemoryFiles: Map<string, File>;
  /** @internal */
  loaderObserver: Nullable<Observer<any>>;
  /** @internal */
  boundingBoxHighlightedMeshes: Set<Mesh>;
  /** @internal */
  viewportShadingAppliedMeshes: Set<Mesh>;
  /** @internal */
  viewportRotationActive: boolean;
  /** @internal */
  cameraHasNativeAutoRotation: boolean;
  /** @internal */
  cachedTotalScenePolys: number;
  selectionProxyNode: Nullable<TransformNode>;
  selectionProxyActive: boolean;
  selectedMesh: Mesh | null;
  selectedSubMeshId: number | null;
  selectedFaceId: number | null;
  selectedFaceIsQuad: boolean;
  selectedFaceVertexIndices: number[];
  facetEditorActive: boolean;
  facetEditMode: 'face' | 'vertex';
  facetSingleTriangleMode: boolean;
  facetHighlightMesh: Nullable<LinesMesh>;
  selectedVertexIndex: number | null;
  selectedVertexIndices: number[];
  createFaceSelectionActive: boolean;
  vertexHandles: Mesh[];
  vertexHandleSizeMultiplier: number;
  activeVertexHandle: Mesh | null;
  vertexGizmoNode: TransformNode | null;
  isDraggingVertex: boolean;
  csg2Initialized: boolean;
  isPlaceModeActive: boolean;
  currentFilename: string;
  animationGroups: AnimationGroup[];
  activeAnimationGroup: AnimationGroup | null;
  isAnimPlaying: boolean;
  animFrameCurrent: number;
  isGizmoDragging: boolean;
  isSnapModifierActive: boolean;
  isSceneInteractionLocked: boolean;
  gizmoMode: 'translate' | 'rotate' | 'scale' | 'bounds';
  touchOrbitTarget: Vector3;
  events: MeshEditorServiceEvents;
  exportParams: ExportOptions;
  sceneParams: {
    clearColor: string;
    clearColorSecondary: string;
    sceneBackgroundMode: SceneBackgroundMode;
    grid: boolean;
    gridSize: number;
    gridLineColor: string;
    gridFillColor: string;
    gridFillTransparent: boolean;
    ambientLight: number;
    sunLight: number;
    cameraSpeed: number;
    translateSnap: number;
    rotateSnap: number;
    meshSelectionColor: string;
    faceSelectionColor: string;
    vertexColor: string;
    vertexSelectionColor: string;
    voxelToolColor: string;
    highPolyHighlightThreshold: number;
    idleRenderThrottling: boolean;
  };

  // Internal shared state exposed to domain services
  /** @internal */
  objectUrls: Set<string>;
  /** @internal */
  viewportSolidMaterial: StandardMaterial | null;
  /** @internal */
  viewportWireframeOverlayMaterial: StandardMaterial | null;
  /** @internal */
  viewportShadingMode: ViewportShadingMode;
  /** @internal */
  viewportShadingSuspendedForExport: boolean;

  // Core host methods
  recordAction(action: ActionRecord): void;
  runWithoutRecording<T>(fn: () => T): T;
  runWithoutRecordingAsync<T>(fn: () => Promise<T>): Promise<T>;
  sanitizeSceneName(raw: string): string;
  setSceneName(
    name: string,
    options?: {
      markCustom?: boolean;
      syncExportFilename?: boolean;
      syncCurrentFilename?: boolean;
      emit?: boolean;
    }
  ): string;
  /** @internal */
  setDocumentDirty(dirty: boolean): void;
  getSuggestedExportFilename(selectedOnly?: boolean): string;
  setupSelectionProxy(): void;
  cancelPlacementMode(): void;
  setGizmoMode(mode: 'translate' | 'rotate' | 'scale' | 'bounds'): void;
  focusOnAll(): void;
  resetCamera(): void;
  isViewportRotationActive(): boolean;
  setViewportRotation(active: boolean): void;
  setViewportShadingMode(mode: ViewportShadingMode): void;
  /** @internal */
  suspendViewportShadingForExport(): () => void;
  updateGridForModel(radius: number): void;
  applyDroppedTextures(files: File[]): Promise<void>;
  convertTextureToWebP(
    texture: Texture,
    quality: number,
    maxResolution: number,
    options?: { preserveDataPrecision?: boolean }
  ): Promise<Texture | null>;
  replaceTextureInAllMaterials(oldTex: Texture, newTex: Texture): void;
  resolveTextureImageUrl(tex: Texture): string;
  scanSceneTextures(): Texture[];
  isEditorHelper(mesh: any): boolean;
  isInternalHelperMesh(mesh: AbstractMesh | TransformNode): boolean;
  isGroupNode(node: any): boolean;
  isMeshWireframe(mesh: Mesh): boolean;
  refreshVertexHandleColors(): void;
  /** @internal */
  applyGridAppearance(): void;
  /** @internal */
  normalizeHexColor(hex: string, fallback: string): string;
  /** @internal */
  updateGizmoSnapping(force?: boolean): void;
  pasteAtCursor(pointerX?: number, pointerY?: number): TransformNode[];
  /** @internal */
  applyViewportShadingToMesh(mesh: Mesh): void;
  isGizmoMesh(mesh: Nullable<AbstractMesh | TransformNode>): boolean;
  getFaceSelectionColor3(): Color3;
  /** @internal */
  getVertexHandleColor(indices: number[]): Color3;
  /** @internal */
  attachGizmoTarget(target: TransformNode | null): void;
  deactivateOtherInteractive3DTools(
    activeTool:
      | 'facet'
      | 'sculpt'
      | 'decal'
      | 'voxel'
      | 'path'
      | 'uv'
      | 'weight'
      | 'text_place'
      | 'texture_paint'
      | 'minicad'
      | 'none'
  ): void;
  selectNodes(nodes: TransformNode[], additive?: boolean, subMeshId?: number | null): void;
  selectMesh(mesh: Mesh | null, subMeshId?: number | null): void;
  applySelectionHighlights(): void;
  clearSelectionProxy(): void;
  refreshGizmoAttachment(): void;
  markRenderDirty(): void;
  markDocumentDirty(force?: boolean): void;
  markDocumentClean(): void;
  updateStats(): void;
  registerDroppedFiles(files: File[]): void;
  getQuadFaceInfo(mesh: Mesh, faceId: number): QuadFaceInfo | null;
  highlightFace(mesh: Mesh, faceId: number): void;
  /** @internal */
  resolveTargetFacet(mesh: Mesh, faceId: number): ResolvedTargetFacet | null;
  /** @internal */
  recordMeshSurfaceEdit(
    mesh: Mesh,
    actionName: string,
    beforeSnap: MeshSurfaceSnapshot,
    faceIdBefore: number | null,
    faceIdAfter: number | null
  ): void;
  getViewportShadingMode(): ViewportShadingMode;
}
