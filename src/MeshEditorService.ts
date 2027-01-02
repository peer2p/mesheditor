import {
  AbstractMesh,
  AnimationGroup,
  Color3,
  Color4,
  CSG,
  CSG2,
  DirectionalLight,
  Engine,
  FilesInputStore,
  GizmoAnchorPoint,
  GizmoManager,
  HemisphericLight,
  HighlightLayer,
  InitializeCSG2Async,
  IsCSG2Ready,
  Layer,
  LinesMesh,
  Material,
  Matrix,
  Mesh,
  MeshBuilder,
  MultiMaterial,
  Nullable,
  Observer,
  PBRMaterial,
  Plane,
  PointerEventTypes,
  PointerInfo,
  Quaternion,
  RawTexture,
  Scene,
  SceneLoader,
  SceneSerializer,
  Skeleton,
  Space,
  StandardMaterial,
  SubMesh,
  Texture,
  TransformNode,
  UniversalCamera,
  Vector2,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import '@babylonjs/loaders';
import '@babylonjs/core/Rendering/boundingBoxRenderer';
import '@babylonjs/core/Culling/Octrees/octreeSceneComponent';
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
  isolateFacetVertices,
  MeshSurfaceSnapshot,
  rebuildMeshSubMeshes,
  remapFacetUVRect,
  restoreMeshSurfaceSnapshot,
  setFacetCornerUVs,
  transformFacetUVs,
} from './geometry/facetSurfaceUtils';
import { subdivideCatmullClarkMesh } from './geometry/organicGeometry';
import { normalizeWireframeFillModesForGltfExport } from './geometry/exportFillModeUtils';
import { ensureVertexAttributesMatchPositions } from './geometry/vertexAttributeUtils';
import {
  createMeshSkinningContext,
  getSkinnedVertexWorldPosition,
  worldToUnskinnedLocalPosition,
} from './geometry/vertexSkinningUtils';
import { KeyframeAnimationService } from './animation/KeyframeAnimationService';
import { MaterialAndTextureService } from './services/editor/MaterialAndTextureService';
import { FacetEditingService } from './services/editor/FacetEditingService';
import { MeshTopologyService } from './services/editor/MeshTopologyService';
import { SceneIOService } from './services/editor/SceneIOService';
import { ViewportAndSceneSettingsService } from './services/editor/ViewportAndSceneSettingsService';
import { CharacterAnimationService } from './animation/CharacterAnimationLibrary';
import { ColladaConverter } from './loaders/ColladaConverter';
import { createProceduralEnvironmentTexture } from './utils/proceduralEnvironment';
import { serializeJsonToBlob } from './utils/jsonBlobSerializer';
import { normalizeMeshesForMerge } from './geometry/vertexAttributeUtils';
import {
  pickSemanticSceneName,
  SemanticSceneNameCandidate,
} from './utils/sceneNameUtils';
import { GridMaterial, TerrainMaterial } from '@babylonjs/materials';
import { GLTF2Export, OBJExport, RegisterEXT_texture_webp, STLExport } from '@babylonjs/serializers';
import { DataWriter } from '@babylonjs/serializers/glTF/2.0/dataWriter';

// Ensure cross-realm typed arrays (e.g. jsdom testing / iframes) are compatible with DataWriter
if (DataWriter && DataWriter.prototype) {
  const origWriteTypedArray = DataWriter.prototype.writeTypedArray;
  DataWriter.prototype.writeTypedArray = function (this: any, value: any): void {
    try {
      origWriteTypedArray.call(this, value);
    } catch {
      this._checkGrowBuffer(value.byteLength);
      const typeName = value?.constructor?.name;
      const isLittleEndian = true;
      for (let i = 0; i < value.length; i++) {
        const v = value[i];
        switch (typeName) {
          case 'Uint8Array':
          case 'Uint8ClampedArray':
            this._dataView.setUint8(this._byteOffset, v);
            break;
          case 'Int8Array':
            this._dataView.setInt8(this._byteOffset, v);
            break;
          case 'Uint16Array':
            this._dataView.setUint16(this._byteOffset, v, isLittleEndian);
            break;
          case 'Int16Array':
            this._dataView.setInt16(this._byteOffset, v, isLittleEndian);
            break;
          case 'Uint32Array':
            this._dataView.setUint32(this._byteOffset, v, isLittleEndian);
            break;
          case 'Int32Array':
            this._dataView.setInt32(this._byteOffset, v, isLittleEndian);
            break;
          case 'Float32Array':
            this._dataView.setFloat32(this._byteOffset, v, isLittleEndian);
            break;
          case 'Float64Array':
            this._dataView.setFloat64(this._byteOffset, v, isLittleEndian);
            break;
        }
        this._byteOffset += value.BYTES_PER_ELEMENT;
      }
    }
  };
}
import { AIAgentService } from './AIAgentService';
import {
  TextureAtlasManager,
  TextureAtlasDefinition,
  VoxelPainterController,
  EmbeddedTextureInfo,
} from './voxel';
import { PathExtrusionController } from './pathExtrusion';
import { SculptController } from './sculpting/SculptController';
import { UVUnwrapController } from './uv/UVUnwrapController';
import { TextureBaker } from './baking/TextureBaker';
import { WeightPaintController } from './rigging/WeightPaintController';
import { AITextureGenerator } from './textures/AITextureGenerator';
import { TextMeshController } from './textMesh/TextMeshController';
import { DecalController } from './decals/DecalController';
import { TexturePaintController } from './painting/TexturePaintController';
import { HeightmapController } from './heightmap';
import {
  GaussianSplatController,
  isGaussianSplatMesh,
  isGaussianSplatProxyMesh,
} from './splatting';
import { MiniCadController } from './minicad/MiniCadController';
import {
  BevelModifierOptions,
  NonDestructiveCSGMetadata,
  captureMeshSnapshot,
  computeBeveledSnapshot,
  restoreMeshSnapshot,
} from './geometry/bevelModifier';
import { generateNormalMapFromCanvas } from './tools/textureUtils';
import {
  ModelCompressor,
  ModelCompressorOptions,
  ModelCompressorStats,
} from './compression/ModelCompressor';
import {
  ActionRecord,
  ActiveMaterialTexturesInfo,
  ActiveTextureSlotInfo,
  CSGOperationType,
  ExportOptions,
  MeshEditorProjectData,
  MeshEditorServiceEvents,
  PrimitiveConfig,
  SceneBackgroundMode,
  SceneMaterialInfo,
  ScreenshotCaptureResult,
  ScreenshotMode,
  TextureOptimizationInfo,
  TransformSnapshot,
  ViewportShadingMode,
} from './types';
import { createZipArchive, ZipEntryInput } from './utils/zipBuilder';

// Register WebP extension for GLTF serializer
RegisterEXT_texture_webp();

export class MeshEditorService {
  // Babylon Core
  public canvas: HTMLCanvasElement;
  public engine: Engine;
  private ownsEngine: boolean = false;
  public scene: Scene;
  public camera: UniversalCamera;
  public ambientLight: HemisphericLight;
  public sunLight: DirectionalLight;
  public gridMesh: Mesh;
  public gridMaterial: GridMaterial;
  public backgroundGradientLayer: Layer | null = null;
  public backgroundGradientTexture: RawTexture | null = null;
  public highlightLayer: HighlightLayer;
  public gizmoManager: GizmoManager;
  public aiAgent: AIAgentService;
  public shaderStudioStateProvider?: {
    exportState: () => any;
    restoreState: (state: any) => Promise<void> | void;
  };
  public parametricGeneratorStateProvider?: {
    exportState: () => any;
    restoreState: (state: any) => Promise<void> | void;
    resetState?: () => void;
  };
  public modularKitStateProvider?: {
    exportState: () => any;
    restoreState: (state: any) => Promise<void> | void;
    resetState?: () => void;
  };
  public textureAtlasManager: TextureAtlasManager;
  public readonly materialService: MaterialAndTextureService = new MaterialAndTextureService(this);
  public readonly facetEditingService: FacetEditingService = new FacetEditingService(this);
  public readonly topologyService: MeshTopologyService = new MeshTopologyService(this);
  public readonly sceneIOService: SceneIOService = new SceneIOService(this);
  public readonly viewportService: ViewportAndSceneSettingsService = new ViewportAndSceneSettingsService(this);
  public voxelPainter: VoxelPainterController;
  public pathExtrusion: PathExtrusionController;
  public sculptController: SculptController;
  public uvUnwrapController: UVUnwrapController;
  public textureBaker: TextureBaker;
  public weightPaintController: WeightPaintController;
  public keyframeAnimationService: KeyframeAnimationService;
  public characterAnimationService: CharacterAnimationService;
  public aiTextureGenerator: AITextureGenerator;
  public get externalImageGenerator() {
    return this.aiTextureGenerator?.externalImageGenerator;
  }
  public textMeshController: TextMeshController;
  public decalController: DecalController;
  public texturePaintController: TexturePaintController;
  public heightmapController: HeightmapController;
  public gaussianSplatController: GaussianSplatController;
  public miniCadController: MiniCadController;
  public get pathWays(): PathExtrusionController {
    return this.pathExtrusion;
  }

  // Model & Selection state
  public currentModelRoot: TransformNode | null = null;
  public importedMeshes: Mesh[] = [];
  public selectedNodes: TransformNode[] = [];
  public groups: TransformNode[] = [];
  /** @internal */
  public groupCounter: number = 0;
  private lastClickedNode: TransformNode | null = null;
  public selectionProxyNode: Nullable<TransformNode> = null;
  public selectionProxyActive: boolean = false;
  private selectionProxyMap: Map<TransformNode, Nullable<any>> = new Map();
  public clipboardNodes: TransformNode[] = [];
  public selectedMesh: Mesh | null = null;
  public selectedSubMeshId: number | null = null;
  public static readonly DEFAULT_SCENE_NAME: string = 'untitled_scene';
  public currentFilename: string = 'model.glb';
  /** @internal */
  public sceneName: string = MeshEditorService.DEFAULT_SCENE_NAME;
  /** @internal */
  public hasCustomSceneName: boolean = false;
  /** @internal */
  public isDocumentDirty: boolean = false;
  /** @internal */
  public savedUndoAction: ActionRecord | null | 'NEVER_MATCH' = null;
  public clipboardMesh: Mesh | null = null;
  public isPlaceModeActive: boolean = false;
  public lastPointerX: number = 0;
  public lastPointerY: number = 0;

  // In-memory files cache for drag-and-drop & blob tracking
  /** @internal */
  public inMemoryFiles: Map<string, File> = new Map();
  /** @internal */
  public objectUrls: Set<string> = new Set();

  // Undo / Redo History state
  public undoStack: ActionRecord[] = [];
  public redoStack: ActionRecord[] = [];
  private readonly maxHistorySteps: number = 100;
  /** @internal */
  public historySuppressionDepth: number = 0;
  /** @internal */
  public capturedActionBatches: ActionRecord[][] = [];
  private preDragSnapshots: Map<TransformNode, TransformSnapshot> = new Map();

  // CSG2 Boolean Sculpting state
  public csg2Initialized: boolean = false;

  // Animation state
  public animationGroups: AnimationGroup[] = [];
  public activeAnimationGroup: AnimationGroup | null = null;
  public isAnimPlaying: boolean = false;
  public animFrameCurrent: number = 0;

  // Facet & Vertex Editor state
  public facetEditorActive: boolean = false;
  public facetEditMode: 'face' | 'vertex' = 'face';
  public facetSingleTriangleMode: boolean = false;
  public selectedFaceId: number | null = null;
  public selectedFaceIsQuad: boolean = false;
  public facetHighlightMesh: Nullable<LinesMesh> = null;
  public selectedVertexIndex: number | null = null;
  public selectedVertexIndices: number[] = [];
  public selectedFaceVertexIndices: number[] = [];
  public createFaceSelectionActive: boolean = false;
  public vertexHandles: Mesh[] = [];
  public vertexHandleSizeMultiplier: number = 1;
  public activeVertexHandle: Mesh | null = null;
  public vertexGizmoNode: TransformNode | null = null;
  public isDraggingVertex: boolean = false;

  // Marquee selection state
  public isGizmoDragging: boolean = false;
  public isMarqueeCandidate: boolean = false;
  public isMarqueeActive: boolean = false;
  public marqueeStartPointer: { x: number; y: number } = { x: 0, y: 0 };
  public marqueeStartClient: { x: number; y: number } = { x: 0, y: 0 };
  private marqueeElement: HTMLElement | null = null;
  private onWindowPointerUpHandler: ((e: PointerEvent) => void) | null = null;
  private onWindowPointerCancelHandler: ((e: PointerEvent) => void) | null = null;
  private onWindowKeyDownHandler: ((e: KeyboardEvent) => void) | null = null;
  private onCanvasWheelHandler: ((e: WheelEvent) => void) | null = null;
  private onCanvasMouseDownHandler: ((e: MouseEvent) => void) | null = null;
  private onCanvasAuxClickHandler: ((e: MouseEvent) => void) | null = null;
  private lastMarqueeEscapeEvent: KeyboardEvent | null = null;

  // Touch camera & gesture state (separates single-tap selection from 1-finger orbit & 2-finger pinch/pan)
  public touchOrbitTarget: Vector3 = new Vector3(0, 1, 0);
  /** @internal */
  public viewportRotationActive: boolean = false;
  /** @internal */
  public cameraHasNativeAutoRotation: boolean = false;
  /** @internal */
  public viewportShadingMode: ViewportShadingMode = 'textured';
  /** @internal */
  public viewportSolidMaterial: StandardMaterial | null = null;
  /** @internal */
  public viewportWireframeOverlayMaterial: StandardMaterial | null = null;
  /** @internal */
  public viewportShadingAppliedMeshes: Set<Mesh> = new Set();
  /** @internal */
  public viewportShadingSuspendedForExport: boolean = false;
  public touchDragMode: 'orbit' | 'marquee' = 'orbit';
  public touchMultiSelectActive: boolean = false;
  public touchSnapActive: boolean = false;
  private activeTouchPointers: Map<number, { clientX: number; clientY: number }> = new Map();
  private touchOrbitActive: boolean = false;
  private touchTapEligible: boolean = false;
  private touchLastSingleClient: { x: number; y: number } | null = null;
  private touchLastPinchState: { midX: number; midY: number; dist: number } | null = null;

  public setTouchDragMode(mode: 'orbit' | 'marquee'): void {
    this.touchDragMode = mode;
    if (mode !== 'marquee') {
      this.isMarqueeCandidate = false;
      this.isMarqueeActive = false;
      this.hideMarqueeVisual();
    }
  }

  public setTouchMultiSelectActive(active: boolean): void {
    this.touchMultiSelectActive = active;
  }

  public setTouchSnapActive(active: boolean): void {
    this.touchSnapActive = active;
    this.setSnapModifierActive(active);
  }

  // Events listener
  public events: MeshEditorServiceEvents = {};

  // Parameters
  public sceneParams = {
    clearColor:
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
        ? '#141820'
        : '#e4e9f0',
    clearColorSecondary:
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
        ? '#263248'
        : '#cdd6e3',
    sceneBackgroundMode: 'solid' as SceneBackgroundMode,
    grid: true,
    gridSize: 20,
    gridLineColor: '#3299fd',
    gridFillColor: '#ffffff',
    gridFillTransparent: true,
    ambientLight: 1.0,
    sunLight: 1.2,
    cameraSpeed: 0.4,
    translateSnap: 0.1,
    rotateSnap: 5,
    meshSelectionColor: '#3399ff',
    faceSelectionColor: '#ffcc33',
    vertexColor: '#00d9ff',
    vertexSelectionColor: '#ffa61a',
    voxelToolColor: '#ffd91a',
    highPolyHighlightThreshold: 200000,
    idleRenderThrottling: false,
  };
  /** @internal */
  public boundingBoxHighlightedMeshes: Set<Mesh> = new Set();
  /** @internal */
  public cachedTotalScenePolys: number = 0;
  private lastRenderActivityTime: number = typeof performance !== 'undefined' ? performance.now() : Date.now();
  private lastIdleRenderTime: number = 0;
  private renderActivityCleanupFns: Array<() => void> = [];
  public isSnapModifierActive: boolean = false;
  public isSceneInteractionLocked: boolean = false;
  public gizmoMode: 'translate' | 'rotate' | 'scale' | 'bounds' = 'translate';
  public ensureGizmoDragEvents: () => void = () => {};

  public exportParams: ExportOptions = {
    format: 'glb',
    filename: MeshEditorService.DEFAULT_SCENE_NAME,
    selectedOnly: false,
  };

  public sanitizeSceneName(raw: string): string {
    const cleaned = (raw || '')
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned || MeshEditorService.DEFAULT_SCENE_NAME;
  }

  public getSceneName(): string {
    return this.sceneName;
  }

  public isDefaultSceneName(): boolean {
    const trimmed = (this.sceneName || '').trim().toLowerCase();
    return !trimmed || trimmed === MeshEditorService.DEFAULT_SCENE_NAME;
  }

  public suggestSceneNameIfDefault(
    candidates:
      | string
      | Array<string | SemanticSceneNameCandidate | null | undefined>,
    maxLength: number = 40
  ): string | null {
    if (!this.isDefaultSceneName()) return null;
    const list = Array.isArray(candidates) ? candidates : [candidates];
    const suggested = pickSemanticSceneName(list, maxLength);
    if (!suggested || suggested === MeshEditorService.DEFAULT_SCENE_NAME) {
      return null;
    }
    return this.setSceneName(suggested, { markCustom: true });
  }

  public isSceneDirty(): boolean {
    return this.isDocumentDirty;
  }

  public setSceneName(
    name: string,
    options?: { markCustom?: boolean; syncCurrentFilename?: boolean }
  ): string {
    const sanitized = this.sanitizeSceneName(name);
    this.sceneName = sanitized;
    this.exportParams.filename = sanitized;
    this.hasCustomSceneName =
      options?.markCustom !== undefined
        ? options.markCustom
        : sanitized !== MeshEditorService.DEFAULT_SCENE_NAME;

    if (options?.syncCurrentFilename !== false) {
      const extMatch = this.currentFilename.match(/(\.[^/.]+)$/);
      const ext = extMatch ? extMatch[1] : '.babylon';
      this.currentFilename = `${sanitized}${ext}`;
    }

    this.events.onDocumentStateChanged?.(this.sceneName, this.isDocumentDirty);
    return sanitized;
  }

  /** @internal */
  public setDocumentDirty(dirty: boolean): void {
    if (this.isDocumentDirty === dirty) return;
    this.isDocumentDirty = dirty;
    this.events.onDocumentStateChanged?.(this.sceneName, this.isDocumentDirty);
  }

  public markDocumentClean(): void {
    this.savedUndoAction = this.undoStack.length > 0 ? this.undoStack[this.undoStack.length - 1] : null;
    this.setDocumentDirty(false);
  }

  public markDocumentDirty(force: boolean = false): void {
    if (force) {
      this.savedUndoAction = 'NEVER_MATCH';
    }
    this.setDocumentDirty(true);
  }

  // Asset Resolution & Loader Interceptors
  /** @internal */
  public loaderObserver: Nullable<Observer<any>> = null;
  private resizeHandler: (() => void) | null = null;
  private resizeObserver: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement, events: MeshEditorServiceEvents = {}, customEngine?: Engine) {
    this.canvas = canvas;
    this.events = events;
    this.initBabylon(customEngine);
    this.initGizmosAndPicking();
    this.aiAgent = new AIAgentService(this);
    this.textureAtlasManager = new TextureAtlasManager(this.scene);
    this.voxelPainter = new VoxelPainterController(this, this.textureAtlasManager);
    this.pathExtrusion = new PathExtrusionController(this);
    this.sculptController = new SculptController(this);
    this.uvUnwrapController = new UVUnwrapController(this);
    this.textureBaker = new TextureBaker(this);
    this.weightPaintController = new WeightPaintController(this);
    this.keyframeAnimationService = new KeyframeAnimationService(this);
    this.characterAnimationService = new CharacterAnimationService(this);
    this.aiTextureGenerator = new AITextureGenerator(this);
    this.aiAgent.syncExternalImageGenerator();
    this.textMeshController = new TextMeshController(this);
    this.decalController = new DecalController(this);
    this.texturePaintController = new TexturePaintController(this);
    this.heightmapController = new HeightmapController(this);
    this.gaussianSplatController = new GaussianSplatController(this);
    this.miniCadController = new MiniCadController(this);
  }

  /* =========================================================================
     1. BABYLON INITIALIZATION
     ========================================================================= */
  private initBabylon(customEngine?: Engine): void {
    this.ownsEngine = !customEngine;
    this.engine =
      customEngine ||
      new Engine(
        this.canvas,
        true,
        {
          preserveDrawingBuffer: true,
          stencil: true,
          antialias: true,
        },
        true
      );
    if (this.ownsEngine) {
      this.syncHardwareScalingLevel();
    }

    // Custom Babylon.js Loading Screen Hook
    this.engine.loadingScreen = {
      displayLoadingUI: () => {
        this.events.onStatusChanged?.(
          this.engine.loadingScreen.loadingUIText || 'Initializing Babylon 3D Scene...',
          true
        );
      },
      hideLoadingUI: () => {
        this.events.onStatusChanged?.('Ready', false);
      },
      loadingUIBackgroundColor: '#0f1218',
      loadingUIText: 'Initializing Babylon 3D Scene...',
    };

    this.scene = new Scene(this.engine);
    this.scene.clearColor = Color4.FromHexString(this.sceneParams.clearColor + 'ff');
    // Avoid per-pointermove/down/up CPU ray-picking overhead on dense/skinned scenes during orbiting;
    // normal click selection performs fast ray-AABB + GPU/octree picking on pointerup,
    // while interactive brush/placement tools re-enable down/up picking dynamically when active.
    this.scene.skipPointerMovePicking = true;
    this.scene.skipPointerDownPicking = true;
    this.scene.skipPointerUpPicking = true;

    this.camera = new UniversalCamera('editorCamera', new Vector3(0, 2.5, 6), this.scene);
    this.camera.setTarget(new Vector3(0, 1, 0));
    this.camera.attachControl(this.canvas, true);

    // Expose Babylon-style useAutoRotationBehavior on the editor camera
    this.cameraHasNativeAutoRotation = 'useAutoRotationBehavior' in this.camera;
    if (!this.cameraHasNativeAutoRotation) {
      Object.defineProperty(this.camera, 'useAutoRotationBehavior', {
        configurable: true,
        enumerable: true,
        get: () => this.viewportRotationActive,
        set: (value: boolean) => {
          this.setViewportRotation(Boolean(value));
        },
      });
    }

    // Right click (button 2) and middle click (button 1) rotate camera at camera position on desktop;
    // touch uses custom orbit/pinch/pan
    if (this.camera.inputs?.attached?.mouse) {
      (this.camera.inputs.attached.mouse as any).buttons = [1, 2];
    }
    this.camera.inputs?.removeByType('FreeCameraTouchInput');

    // Configure navigation keys: Arrow keys + WASD
    this.camera.keysUp = [38, 87]; // Up Arrow & W
    this.camera.keysDown = [40, 83]; // Down Arrow & S
    this.camera.keysLeft = [37, 65]; // Left Arrow & A
    this.camera.keysRight = [39, 68]; // Right Arrow & D
    this.camera.speed = this.sceneParams.cameraSpeed;
    this.camera.angularSensibility = 2000;
    this.camera.minZ = 0.05;
    this.camera.maxZ = 50000;

    // Ensure canvas is focusable and captures keyboard events
    this.canvas.tabIndex = 0;
    this.canvas.addEventListener('pointerdown', () => {
      this.canvas.focus();
    });
    try {
      this.canvas.focus();
    } catch {
      // Ignore in headless/SSR environments
    }

    // Prevent default context menu on right click
    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.isPlaceModeActive) {
        this.cancelPlacementMode();
      }
    });

    // Prevent browser middle-click autoscroll so middle-drag cleanly orbits at camera position
    this.onCanvasMouseDownHandler = (e: MouseEvent) => {
      if (e.button === 1) {
        e.preventDefault();
      }
    };
    this.canvas.addEventListener('mousedown', this.onCanvasMouseDownHandler);

    this.onCanvasAuxClickHandler = (e: MouseEvent) => {
      if (e.button === 1) {
        e.preventDefault();
      }
    };
    this.canvas.addEventListener('auxclick', this.onCanvasAuxClickHandler);

    // Mouse wheel forward/backward moves camera forward (W) / backward (S)
    this.onCanvasWheelHandler = (e: WheelEvent) => {
      if (this.isSceneInteractionLocked || !this.camera) return;
      if (!Number.isFinite(e.deltaY) || e.deltaY === 0) return;

      e.preventDefault();
      if (this.isViewportRotationActive()) {
        this.setViewportRotation(false);
      }

      let deltaY = e.deltaY;
      if (e.deltaMode === 1) {
        // DOM_DELTA_LINE
        deltaY *= 33;
      } else if (e.deltaMode === 2) {
        // DOM_DELTA_PAGE
        deltaY *= 400;
      }
      const clampedDeltaY = Math.max(-600, Math.min(600, deltaY));
      // Wheel forward (deltaY < 0) moves camera forward (+1, like W);
      // wheel backward (deltaY > 0) moves camera backward (-1, like S).
      const notches = -clampedDeltaY / 100;
      const step = notches * Math.max(0.05, this.camera.speed) * 1.5;

      this.camera.computeWorldMatrix();
      const forward = this.camera.getDirection(Vector3.Forward());
      this.camera.position.addInPlace(forward.scale(step));
    };
    this.canvas.addEventListener('wheel', this.onCanvasWheelHandler, { passive: false });

    // Use traditional Maya/Blender orbit navigation with Alt or Right click
    this.ambientLight = new HemisphericLight('ambientLight', new Vector3(0, 1, 0), this.scene);
    this.ambientLight.intensity = this.sceneParams.ambientLight;
    this.ambientLight.groundColor = new Color3(0.2, 0.22, 0.25);

    this.sunLight = new DirectionalLight('sunLight', new Vector3(-1, -2, -1), this.scene);
    this.sunLight.intensity = this.sceneParams.sunLight;

    // Provide a procedural daytime IBL environment map so PBR glass, water, and metals show crisp reflections
    const hasGpuContext = Boolean((this.engine as any)?._gl || (this.engine as any)?._device);
    if (hasGpuContext) {
      try {
        this.scene.environmentTexture = createProceduralEnvironmentTexture(this.scene);
        this.scene.environmentIntensity = 1.35;
      } catch {
        // Ignore in headless environments without full texture support
      }
    }

    this.gridMaterial = new GridMaterial('gridMat', this.scene);
    this.gridMaterial.majorUnitFrequency = 5;
    this.gridMaterial.minorUnitVisibility = 0.45;
    this.gridMaterial.gridRatio = 1;
    this.gridMaterial.backFaceCulling = false;
    this.gridMaterial.doNotSerialize = true;

    this.gridMesh = MeshBuilder.CreateGround(
      'editor_ground_grid',
      { width: this.sceneParams.gridSize, height: this.sceneParams.gridSize },
      this.scene
    );
    this.gridMesh.material = this.gridMaterial;
    this.gridMesh.position.y = -0.001;
    this.gridMesh.isPickable = true;
    (this.gridMesh as any).metadata = { isEditorHelper: true };
    this.applyGridAppearance();

    this.highlightLayer = new HighlightLayer('editor_highlight', this.scene);
    this.highlightLayer.innerGlow = true;
    this.highlightLayer.outerGlow = true;

    // CSG2 Async Init
    InitializeCSG2Async()
      .then(() => {
        this.csg2Initialized = true;
      })
      .catch((err) => {
        console.warn('CSG2 WebAssembly initialization deferred:', err);
      });

    // Track user/camera activity for optional idle render throttling
    const onRenderActivity = () => this.markRenderDirty();
    if (this.canvas) {
      for (const evtName of ['pointerdown', 'pointermove', 'pointerup', 'wheel'] as const) {
        this.canvas.addEventListener(evtName, onRenderActivity, { passive: true });
        this.renderActivityCleanupFns.push(() => this.canvas?.removeEventListener(evtName, onRenderActivity));
      }
    }
    if (typeof window !== 'undefined') {
      for (const evtName of ['keydown', 'keyup', 'resize'] as const) {
        window.addEventListener(evtName, onRenderActivity, { passive: true });
        this.renderActivityCleanupFns.push(() => window.removeEventListener(evtName, onRenderActivity));
      }
    }
    const camViewObs = this.camera.onViewMatrixChangedObservable.add(onRenderActivity);
    if (camViewObs) {
      this.renderActivityCleanupFns.push(() => {
        this.camera?.onViewMatrixChangedObservable?.remove(camViewObs);
      });
    }

    // Render Loop
    this.engine.runRenderLoop(() => {
      this.syncPointerPickingFlags();
      this.updateLiveAnimationProgress();
      this.updateViewportRotation();

      if (this.sceneParams.idleRenderThrottling) {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const isActive =
          this.isAnimPlaying ||
          this.viewportRotationActive ||
          this.isAnyGizmoDragging() ||
          this.isMarqueeActive ||
          now - this.lastRenderActivityTime < 1500;
        if (!isActive && now - this.lastIdleRenderTime < 500) {
          return;
        }
        this.lastIdleRenderTime = now;
      }

      this.scene.render();
    });

    this.resizeHandler = () => {
      this.resize();
    };
    window.addEventListener('resize', this.resizeHandler);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.resize();
      });
      this.resizeObserver.observe(this.canvas);
    }

    if (typeof window !== 'undefined') {
      const cleanupTouchPointer = (e?: PointerEvent) => {
        if (e && e.pointerType === 'touch' && typeof e.pointerId === 'number') {
          this.activeTouchPointers.delete(e.pointerId);
          if (this.activeTouchPointers.size < 2) {
            this.touchLastPinchState = null;
          }
          if (this.activeTouchPointers.size === 0) {
            this.touchOrbitActive = false;
            this.touchLastSingleClient = null;
            this.touchTapEligible = false;
          }
        }
      };
      this.onWindowPointerUpHandler = (e: PointerEvent) => {
        cleanupTouchPointer(e);
        if (this.isMarqueeActive || this.isMarqueeCandidate) {
          this.isMarqueeActive = false;
          this.isMarqueeCandidate = false;
          this.hideMarqueeVisual();
        }
      };
      this.onWindowPointerCancelHandler = (e: PointerEvent) => {
        cleanupTouchPointer(e);
        if (this.isMarqueeActive || this.isMarqueeCandidate) {
          this.isMarqueeActive = false;
          this.isMarqueeCandidate = false;
          this.hideMarqueeVisual();
        }
      };
      this.onWindowKeyDownHandler = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && (this.isMarqueeActive || this.isMarqueeCandidate)) {
          this.isMarqueeActive = false;
          this.isMarqueeCandidate = false;
          this.hideMarqueeVisual();
          this.lastMarqueeEscapeEvent = e;
        }
      };
      window.addEventListener('pointerup', this.onWindowPointerUpHandler);
      window.addEventListener('pointercancel', this.onWindowPointerCancelHandler);
      window.addEventListener('keydown', this.onWindowKeyDownHandler);
    }

    this.setupLoaderInterceptors();
    this.initViewportShadingObservers();
  }

  private syncHardwareScalingLevel(): boolean {
    if (!this.engine || typeof this.engine.setHardwareScalingLevel !== 'function') return false;
    if (typeof window === 'undefined') return false;
    const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
    const targetLevel = 1 / dpr;
    const currentLevel =
      typeof this.engine.getHardwareScalingLevel === 'function'
        ? this.engine.getHardwareScalingLevel()
        : 1;
    if (Math.abs(currentLevel - targetLevel) > 0.001) {
      this.engine.setHardwareScalingLevel(targetLevel);
      return true;
    }
    return false;
  }

  public resize(): void {
    if (!this.engine) return;
    if (this.ownsEngine && this.syncHardwareScalingLevel()) {
      return;
    }
    this.engine.resize();
  }

  public dispose(): void {
    this.viewportRotationActive = false;
    this.clearSelectionBoundingBoxes();
    for (const cleanup of this.renderActivityCleanupFns) {
      cleanup();
    }
    this.renderActivityCleanupFns = [];
    this.disposeViewportShadingResources();
    if (this.resizeHandler) {
      window.removeEventListener('resize', this.resizeHandler);
      this.resizeHandler = null;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.onWindowPointerUpHandler && typeof window !== 'undefined') {
      window.removeEventListener('pointerup', this.onWindowPointerUpHandler);
      this.onWindowPointerUpHandler = null;
    }
    if (this.onWindowPointerCancelHandler && typeof window !== 'undefined') {
      window.removeEventListener('pointercancel', this.onWindowPointerCancelHandler);
      this.onWindowPointerCancelHandler = null;
    }
    if (this.onWindowKeyDownHandler && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onWindowKeyDownHandler);
      this.onWindowKeyDownHandler = null;
    }
    if (this.onCanvasWheelHandler && this.canvas) {
      this.canvas.removeEventListener('wheel', this.onCanvasWheelHandler);
      this.onCanvasWheelHandler = null;
    }
    if (this.onCanvasMouseDownHandler && this.canvas) {
      this.canvas.removeEventListener('mousedown', this.onCanvasMouseDownHandler);
      this.onCanvasMouseDownHandler = null;
    }
    if (this.onCanvasAuxClickHandler && this.canvas) {
      this.canvas.removeEventListener('auxclick', this.onCanvasAuxClickHandler);
      this.onCanvasAuxClickHandler = null;
    }
    if (this.loaderObserver) {
      SceneLoader.OnPluginActivatedObservable.remove(this.loaderObserver);
      this.loaderObserver = null;
    }
    this.voxelPainter?.dispose();
    this.sculptController?.dispose();
    this.uvUnwrapController?.dispose();
    this.textureBaker?.dispose();
    this.weightPaintController?.dispose();
    this.keyframeAnimationService?.dispose();
    this.characterAnimationService?.dispose();
    this.decalController?.setActive(false);
    this.texturePaintController?.dispose();
    this.textMeshController?.setSurfacePlacementActive(false);
    if (this.backgroundGradientLayer) {
      this.backgroundGradientLayer.dispose();
      this.backgroundGradientLayer = null;
    }
    if (this.backgroundGradientTexture) {
      this.backgroundGradientTexture.dispose();
      this.backgroundGradientTexture = null;
    }
    this.miniCadController?.dispose();
    if (this.engine) {
      this.engine.stopRenderLoop();
      this.engine.dispose();
    }
  }

  public getScene(): Scene {
    return this.scene;
  }

  public getEngine(): Engine {
    return this.engine;
  }

  public getCamera(): UniversalCamera {
    return this.camera;
  }

  public getGizmoManager(): GizmoManager {
    return this.gizmoManager;
  }

  /* =========================================================================
     2. GIZMOS & SELECTION
     ========================================================================= */
  private initGizmosAndPicking(): void {
    this.gizmoManager = new GizmoManager(this.scene);
    this.gizmoManager.positionGizmoEnabled = true;
    this.gizmoManager.rotationGizmoEnabled = false;
    this.gizmoManager.scaleGizmoEnabled = false;
    this.gizmoManager.boundingBoxGizmoEnabled = false;
    this.gizmoManager.usePointerToAttachGizmos = false;

    // Track pre-drag transform state for robust multi-selection undo/redo
    const capturePreDrag = () => {
      this.preDragSnapshots.clear();
      const nodesToRecord =
        this.selectionProxyActive && this.selectionProxyNode
          ? this.selectedNodes
          : this.selectedNodes.length > 0
          ? this.selectedNodes
          : this.selectedMesh
          ? [this.selectedMesh]
          : [];

      for (const node of nodesToRecord) {
        if (!node || node.isDisposed()) continue;
        this.preDragSnapshots.set(node, {
          position: node.position.clone(),
          rotation: node.rotation.clone(),
          rotationQuaternion: node.rotationQuaternion ? node.rotationQuaternion.clone() : null,
          scaling: node.scaling.clone(),
        });
      }
    };

    const commitPostDrag = (gizmoName: string) => {
      if (this.preDragSnapshots.size === 0) return;

      const entries: Array<{
        node: TransformNode;
        before: TransformSnapshot;
        after: TransformSnapshot;
      }> = [];

      for (const [node, before] of this.preDragSnapshots.entries()) {
        if (!node || node.isDisposed()) continue;
        const after: TransformSnapshot = {
          position: node.position.clone(),
          rotation: node.rotation.clone(),
          rotationQuaternion: node.rotationQuaternion ? node.rotationQuaternion.clone() : null,
          scaling: node.scaling.clone(),
        };

        const posChanged = Vector3.DistanceSquared(before.position, after.position) > 0.000001;
        const scaleChanged = Vector3.DistanceSquared(before.scaling, after.scaling) > 0.000001;
        let rotChanged = Vector3.DistanceSquared(before.rotation, after.rotation) > 0.000001;
        if (before.rotationQuaternion && after.rotationQuaternion) {
          rotChanged =
            Math.abs(Quaternion.Dot(before.rotationQuaternion, after.rotationQuaternion)) < 0.999999;
        }

        if (posChanged || rotChanged || scaleChanged) {
          entries.push({ node, before, after });
        }
      }

      if (entries.length > 0) {
        this.recordAction({
          name: `${gizmoName} ${entries.length} object(s)`,
          undo: () => {
            this.clearSelectionProxy();
            for (const item of entries) {
              if (item.node.isDisposed()) continue;
              item.node.position.copyFrom(item.before.position);
              item.node.scaling.copyFrom(item.before.scaling);
              if (item.before.rotationQuaternion) {
                if (!item.node.rotationQuaternion) item.node.rotationQuaternion = Quaternion.Identity();
                item.node.rotationQuaternion.copyFrom(item.before.rotationQuaternion);
              } else {
                item.node.rotation.copyFrom(item.before.rotation);
              }
            }
            this.selectNodes(this.selectedNodes);
          },
          redo: () => {
            this.clearSelectionProxy();
            for (const item of entries) {
              if (item.node.isDisposed()) continue;
              item.node.position.copyFrom(item.after.position);
              item.node.scaling.copyFrom(item.after.scaling);
              if (item.after.rotationQuaternion) {
                if (!item.node.rotationQuaternion) item.node.rotationQuaternion = Quaternion.Identity();
                item.node.rotationQuaternion.copyFrom(item.after.rotationQuaternion);
              } else {
                item.node.rotation.copyFrom(item.after.rotation);
              }
            }
            this.selectNodes(this.selectedNodes);
          },
        });
      }
      this.preDragSnapshots.clear();
      this.events.onSceneModified?.();
    };

    // Attach drag start/end hooks
    this.ensureGizmoDragEvents = () => {
      if (!this.gizmoManager || !this.gizmoManager.gizmos) return;
      const gizmoConfigs: Array<{ gizmo: any; name: string }> = [
        { gizmo: this.gizmoManager.gizmos.positionGizmo, name: 'Move' },
        { gizmo: this.gizmoManager.gizmos.rotationGizmo, name: 'Rotate' },
        { gizmo: this.gizmoManager.gizmos.scaleGizmo, name: 'Scale' },
        { gizmo: this.gizmoManager.gizmos.boundingBoxGizmo, name: 'Bounds' },
      ];

      for (const { gizmo, name } of gizmoConfigs) {
        if (!gizmo) continue;
        if (name === 'Bounds') {
          gizmo.includeChildPredicate = (m: AbstractMesh) => !this.isEditorHelper(m);
          if (!(gizmo as any)._editorBoundsDragHooked) {
            (gizmo as any)._editorBoundsDragHooked = true;
            const handleBoundsDragStart = () => {
              this.isGizmoDragging = true;
              this.updateGizmoSnapping();
              if (this.keyframeAnimationService?.isPlaying) {
                this.keyframeAnimationService.pause();
              }
              if (this.selectedMesh && this.scene.animationGroups.length > 0) {
                for (const ag of this.scene.animationGroups) {
                  if (
                    ag.isPlaying &&
                    ag.targetedAnimations.some((ta) => ta.target === this.selectedMesh)
                  ) {
                    ag.pause();
                    if (ag === this.activeAnimationGroup) {
                      this.isAnimPlaying = false;
                    }
                  }
                }
              }
              capturePreDrag();
            };
            const handleBoundsDragEnd = () => {
              this.isGizmoDragging = false;
              commitPostDrag('Bounds');
            };
            gizmo.onDragStartObservable?.add(handleBoundsDragStart);
            gizmo.onScaleBoxDragEndObservable?.add(handleBoundsDragEnd);
            gizmo.onRotationSphereDragEndObservable?.add(handleBoundsDragEnd);
            const bodyDrag = this.gizmoManager.boundingBoxDragBehavior;
            if (bodyDrag && !(bodyDrag as any)._editorDragHooked) {
              (bodyDrag as any)._editorDragHooked = true;
              bodyDrag.onDragStartObservable.add(handleBoundsDragStart);
              bodyDrag.onDragEndObservable.add(handleBoundsDragEnd);
            }
          }
          continue;
        }
        if ('anchorPoint' in gizmo) {
          gizmo.anchorPoint = GizmoAnchorPoint.Pivot;
        }
        ['xGizmo', 'yGizmo', 'zGizmo', 'uniformGizmo', 'planeGizmo', 'xPlaneGizmo', 'yPlaneGizmo', 'zPlaneGizmo'].forEach((partName) => {
          const part = (gizmo as any)[partName];
          if (part && part.dragBehavior && !(part.dragBehavior as any)._editorDragHooked) {
            (part.dragBehavior as any)._editorDragHooked = true;
            part.dragBehavior.onDragStartObservable.add(() => {
              this.isGizmoDragging = true;
              this.updateGizmoSnapping();
              // Pause active keyframe playback or transform AnimationGroups targeting the dragged mesh
              if (this.keyframeAnimationService?.isPlaying) {
                this.keyframeAnimationService.pause();
              }
              if (this.selectedMesh && this.scene.animationGroups.length > 0) {
                for (const ag of this.scene.animationGroups) {
                  if (
                    ag.isPlaying &&
                    ag.targetedAnimations.some((ta) => ta.target === this.selectedMesh)
                  ) {
                    ag.pause();
                    if (ag === this.activeAnimationGroup) {
                      this.isAnimPlaying = false;
                    }
                  }
                }
              }
              if (
                name === 'Move' &&
                this.facetEditorActive &&
                this.facetEditMode === 'vertex' &&
                this.selectedVertexIndex !== null &&
                this.vertexGizmoNode
              ) {
                this.onVertexDragStart();
              } else {
                capturePreDrag();
              }
            });
            if (name === 'Move') {
              part.dragBehavior.onDragObservable.add(() => {
                if (
                  this.facetEditorActive &&
                  this.facetEditMode === 'vertex' &&
                  this.selectedVertexIndex !== null &&
                  this.vertexGizmoNode
                ) {
                  this.handleVertexGizmoDrag();
                }
              });
            }
            part.dragBehavior.onDragEndObservable.add(() => {
              this.isGizmoDragging = false;
              if (
                name === 'Move' &&
                this.facetEditorActive &&
                this.facetEditMode === 'vertex' &&
                this.selectedVertexIndex !== null
              ) {
                this.onVertexDragEnd();
              } else {
                commitPostDrag(name);
              }
            });
          }
        });
      }
    };

    this.ensureGizmoDragEvents();

    // Pointer Picking for Mesh Selection & Facet Editing
    let pointerDownPos = { x: 0, y: 0 };
    let touchDownClient = { x: 0, y: 0 };
    const getTouchCanvasPoint = (evt: PointerEvent): { x: number; y: number } => {
      if (this.scene.pointerX !== 0 || this.scene.pointerY !== 0) {
        return { x: this.scene.pointerX, y: this.scene.pointerY };
      }
      const rect = this.canvas?.getBoundingClientRect?.();
      if (rect && rect.width > 0) {
        return { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
      }
      return { x: evt.clientX ?? 0, y: evt.clientY ?? 0 };
    };
    const isMarqueeAllowed = (): boolean =>
      !this.isPlaceModeActive &&
      !this.facetEditorActive &&
      !this.voxelPainter?.isActive &&
      !this.pathExtrusion?.isActive &&
      !this.decalController?.isActive &&
      !this.textMeshController?.isSurfacePlacementActive &&
      !this.isSculptModeActive() &&
      !this.isWeightPaintModeActive() &&
      !this.isTexturePaintModeActive() &&
      !this.miniCadController?.isActive;

    this.scene.onPointerObservable.add((pointerInfo) => {
      if (this.isSceneInteractionLocked) {
        return;
      }
      const rawEvt = pointerInfo.event as PointerEvent | MouseEvent | undefined;
      const isTouch = (rawEvt as PointerEvent | undefined)?.pointerType === 'touch';

      if (pointerInfo.type === PointerEventTypes.POINTERDOWN) {
        pointerDownPos = { x: this.scene.pointerX, y: this.scene.pointerY };
        this.lastPointerX = this.scene.pointerX;
        this.lastPointerY = this.scene.pointerY;

        const evt = rawEvt as PointerEvent | undefined;
        if (evt) {
          const isSnapKey = this.touchSnapActive || !!(evt.metaKey || evt.ctrlKey);
          if (this.isSnapModifierActive !== isSnapKey) {
            this.setSnapModifierActive(isSnapKey);
          }
        }
        const isLeftButton = evt ? evt.button === 0 : true;
        const pick = pointerInfo.pickInfo;
        const isGizmoHit =
          this.isAnyGizmoDragging() ||
          this.isGizmoMesh(pick?.pickedMesh) ||
          (!pick && this.isPointerOverGizmo(this.scene.pointerX, this.scene.pointerY));

        if (isTouch && evt) {
          const pid = typeof evt.pointerId === 'number' ? evt.pointerId : 0;
          const cx = evt.clientX ?? this.scene.pointerX;
          const cy = evt.clientY ?? this.scene.pointerY;
          this.activeTouchPointers.set(pid, { clientX: cx, clientY: cy });

          if (this.activeTouchPointers.size > 1) {
            this.isMarqueeCandidate = false;
            this.isMarqueeActive = false;
            this.hideMarqueeVisual();
            this.touchTapEligible = false;
            this.touchOrbitActive = false;
            this.touchLastSingleClient = null;
            this.touchLastPinchState = this.getTouchPinchState();
          } else {
            touchDownClient = { x: cx, y: cy };
            this.touchTapEligible = !isGizmoHit;
            const useTouchMarquee = this.touchDragMode === 'marquee' && !isGizmoHit && isMarqueeAllowed();
            if (useTouchMarquee) {
              this.isMarqueeCandidate = true;
              this.isMarqueeActive = false;
              this.marqueeStartPointer = getTouchCanvasPoint(evt);
              this.marqueeStartClient = { x: cx, y: cy };
              this.touchOrbitActive = false;
            } else {
              this.isMarqueeCandidate = false;
              this.isMarqueeActive = false;
              this.hideMarqueeVisual();
              this.touchOrbitActive = !isGizmoHit && !this.voxelPainter?.isActive;
            }
            this.touchLastSingleClient = { x: cx, y: cy };
            this.touchLastPinchState = null;
          }
          return;
        }

        if (isLeftButton && !isGizmoHit && isMarqueeAllowed()) {
          this.isMarqueeCandidate = true;
          this.isMarqueeActive = false;
          this.marqueeStartPointer = { x: this.scene.pointerX, y: this.scene.pointerY };
          this.marqueeStartClient = {
            x: evt?.clientX ?? this.scene.pointerX,
            y: evt?.clientY ?? this.scene.pointerY,
          };
        } else {
          this.isMarqueeCandidate = false;
          this.isMarqueeActive = false;
        }
      } else if (pointerInfo.type === PointerEventTypes.POINTERMOVE) {
        this.lastPointerX = this.scene.pointerX;
        this.lastPointerY = this.scene.pointerY;

        const evt = rawEvt as PointerEvent | undefined;
        if (evt) {
          const isSnapKey = this.touchSnapActive || !!(evt.metaKey || evt.ctrlKey);
          if (this.isSnapModifierActive !== isSnapKey) {
            this.setSnapModifierActive(isSnapKey);
          }
        }

        if (isTouch && evt) {
          const pid = typeof evt.pointerId === 'number' ? evt.pointerId : 0;
          const cx = evt.clientX ?? this.scene.pointerX;
          const cy = evt.clientY ?? this.scene.pointerY;
          if (this.activeTouchPointers.has(pid)) {
            this.activeTouchPointers.set(pid, { clientX: cx, clientY: cy });
          }

          if (this.activeTouchPointers.size >= 2) {
            this.isMarqueeCandidate = false;
            this.isMarqueeActive = false;
            this.hideMarqueeVisual();
            this.touchTapEligible = false;
            if (!this.isAnyGizmoDragging()) {
              const nextPinch = this.getTouchPinchState();
              if (nextPinch && this.touchLastPinchState) {
                this.zoomAndPanTouchCamera(
                  nextPinch.dist - this.touchLastPinchState.dist,
                  nextPinch.midX - this.touchLastPinchState.midX,
                  nextPinch.midY - this.touchLastPinchState.midY
                );
              }
              this.touchLastPinchState = nextPinch;
            }
          } else if (this.activeTouchPointers.size === 1) {
            const touchDist = Math.hypot(cx - touchDownClient.x, cy - touchDownClient.y);
            if (touchDist > 10) {
              this.touchTapEligible = false;
            }
            if (
              this.isMarqueeCandidate &&
              this.touchDragMode === 'marquee' &&
              !this.isAnyGizmoDragging() &&
              !this.isSculptModeActive() &&
              !this.isWeightPaintModeActive() &&
              !this.isTexturePaintModeActive()
            ) {
              if (touchDist > 8) {
                this.isMarqueeActive = true;
                this.updateMarqueeVisual(
                  this.marqueeStartClient.x,
                  this.marqueeStartClient.y,
                  cx,
                  cy
                );
              }
            } else if (
              this.touchOrbitActive &&
              this.touchLastSingleClient &&
              !this.isAnyGizmoDragging() &&
              !this.voxelPainter?.isActive &&
              !this.sculptController?.isStrokeActive &&
              !this.weightPaintController?.isStrokeActive &&
              !this.texturePaintController?.isStrokeActive
            ) {
              this.orbitTouchCamera(
                cx - this.touchLastSingleClient.x,
                cy - this.touchLastSingleClient.y
              );
            }
            this.touchLastSingleClient = { x: cx, y: cy };
          }
          return;
        }

        this.updateHoveredFaceHighlight(pointerInfo);
        this.updateHoveredVertexHandles(pointerInfo);

        if (
          this.isMarqueeCandidate &&
          !this.isAnyGizmoDragging() &&
          !this.isSculptModeActive() &&
          !this.isWeightPaintModeActive() &&
          !this.isTexturePaintModeActive()
        ) {
          const dist = Math.hypot(
            this.scene.pointerX - this.marqueeStartPointer.x,
            this.scene.pointerY - this.marqueeStartPointer.y
          );
          if (dist > 6) {
            this.isMarqueeActive = true;
            this.updateMarqueeVisual(
              this.marqueeStartClient.x,
              this.marqueeStartClient.y,
              evt?.clientX ?? this.scene.pointerX,
              evt?.clientY ?? this.scene.pointerY
            );
          }
        }
      } else if (pointerInfo.type === PointerEventTypes.POINTERUP) {
        this.lastPointerX = this.scene.pointerX;
        this.lastPointerY = this.scene.pointerY;

        const evt = rawEvt as PointerEvent | undefined;
        if (evt) {
          const isSnapKey = this.touchSnapActive || !!(evt.metaKey || evt.ctrlKey);
          if (this.isSnapModifierActive !== isSnapKey) {
            this.setSnapModifierActive(isSnapKey);
          }
        }

        const wasMarquee = this.isMarqueeActive;
        const startPointer = { ...this.marqueeStartPointer };
        this.isMarqueeCandidate = false;
        this.isMarqueeActive = false;
        this.hideMarqueeVisual();

        let dist = Math.hypot(
          this.scene.pointerX - pointerDownPos.x,
          this.scene.pointerY - pointerDownPos.y
        );

        let touchEndPoint: { x: number; y: number } | null = null;
        if (isTouch && evt) {
          const pid = typeof evt.pointerId === 'number' ? evt.pointerId : 0;
          const cx = evt.clientX ?? this.scene.pointerX;
          const cy = evt.clientY ?? this.scene.pointerY;
          dist = Math.hypot(cx - touchDownClient.x, cy - touchDownClient.y);
          touchEndPoint = getTouchCanvasPoint(evt);
          this.activeTouchPointers.delete(pid);
          if (this.activeTouchPointers.size < 2) {
            this.touchLastPinchState = null;
          }
          const allowTouchTap = this.touchTapEligible && dist <= 10;
          const allowTouchMarquee = wasMarquee && this.touchDragMode === 'marquee' && dist > 8;
          if (this.activeTouchPointers.size === 0) {
            this.touchOrbitActive = false;
            this.touchLastSingleClient = null;
            this.touchTapEligible = false;
          }
          if (!allowTouchTap && !allowTouchMarquee) {
            return;
          }
        }

        // If placement mode is active
        if (this.isPlaceModeActive) {
          this.handlePlacementPointer(pointerInfo);
          return;
        }

        // If facet editor is active
        if (this.facetEditorActive) {
          this.handleFacetPointer(pointerInfo);
          return;
        }

        // If voxel painter, path extrusion, decal painter, text surface placement, sculpt tool or weight paint is active, ignore default mesh selection
        if (
          this.voxelPainter?.isActive ||
          this.pathExtrusion?.isActive ||
          this.decalController?.isActive ||
          this.textMeshController?.isSurfacePlacementActive ||
          this.isSculptModeActive() ||
          this.isWeightPaintModeActive() ||
          this.isTexturePaintModeActive() ||
          this.miniCadController?.isActive
        ) {
          return;
        }

        const isAdditive =
          !!(evt && (evt.shiftKey || evt.metaKey || evt.ctrlKey)) ||
          (isTouch && this.touchMultiSelectActive);

        // If a marquee selection rectangle was dragged (> 6px desktop or > 8px touch marquee mode)
        if (wasMarquee && ((isTouch && dist > 8) || (!isTouch && dist > 6))) {
          const endPt = touchEndPoint ?? { x: this.scene.pointerX, y: this.scene.pointerY };
          const minX = Math.min(startPointer.x, endPt.x);
          const maxX = Math.max(startPointer.x, endPt.x);
          const minY = Math.min(startPointer.y, endPt.y);
          const maxY = Math.max(startPointer.y, endPt.y);

          this.selectMeshesInScreenRect(minX, minY, maxX, maxY, isAdditive);
          return;
        }

        if (!isTouch && evt && evt.button === 1) return; // Middle click orbits camera, never selects/deselects
        if (!isTouch && dist > 6) return; // Camera orbit or drag, ignore click

        const pick = pointerInfo.pickInfo;
        if (pick) {
          this.applyPickedMeshSelection(
            pick.hit ? (pick.pickedMesh as Mesh | null) : null,
            isAdditive,
            pick.subMeshId
          );
        } else {
          this.performFastSelectionPick(this.scene.pointerX, this.scene.pointerY, isAdditive);
        }
      }
    });
  }

  private getTouchPinchState(): { midX: number; midY: number; dist: number } | null {
    if (this.activeTouchPointers.size < 2) return null;
    const pts = Array.from(this.activeTouchPointers.values());
    const p1 = pts[0];
    const p2 = pts[1];
    return {
      midX: (p1.clientX + p2.clientX) * 0.5,
      midY: (p1.clientY + p2.clientY) * 0.5,
      dist: Math.hypot(p2.clientX - p1.clientX, p2.clientY - p1.clientY),
    };
  }

  private orbitTouchCamera(dx: number, dy: number): void {
    if (!this.camera || (dx === 0 && dy === 0)) return;
    const offset = this.camera.position.subtract(this.touchOrbitTarget);
    const radius = Math.max(0.1, offset.length());

    const rotSpeed = 0.0055;
    let theta = Math.atan2(offset.x, offset.z) + dx * rotSpeed;
    let phi = Math.acos(Math.max(-1, Math.min(1, offset.y / radius))) - dy * rotSpeed;
    phi = Math.max(0.05, Math.min(Math.PI - 0.05, phi));

    const sinPhi = Math.sin(phi);
    this.camera.position.set(
      this.touchOrbitTarget.x + radius * sinPhi * Math.sin(theta),
      this.touchOrbitTarget.y + radius * Math.cos(phi),
      this.touchOrbitTarget.z + radius * sinPhi * Math.cos(theta)
    );
    this.camera.rotationQuaternion = null;
    this.camera.setTarget(this.touchOrbitTarget);
  }

  private zoomAndPanTouchCamera(dPinch: number, dMidX: number, dMidY: number): void {
    if (!this.camera) return;

    if (dMidX !== 0 || dMidY !== 0) {
      this.camera.computeWorldMatrix();
      const worldMat = this.camera.getWorldMatrix();
      const right = Vector3.TransformNormal(Vector3.Right(), worldMat).normalize();
      const up = Vector3.TransformNormal(Vector3.Up(), worldMat).normalize();
      const dist = Math.max(0.5, Vector3.Distance(this.camera.position, this.touchOrbitTarget));
      const panScale = dist * 0.0018;
      const panDelta = right.scale(-dMidX * panScale).addInPlace(up.scale(dMidY * panScale));
      this.camera.position.addInPlace(panDelta);
      this.touchOrbitTarget.addInPlace(panDelta);
    }

    if (dPinch !== 0) {
      const toCam = this.camera.position.subtract(this.touchOrbitTarget);
      const currentDist = Math.max(0.1, toCam.length());
      const zoomFactor = Math.max(0.5, Math.min(2.0, 1 - dPinch * 0.005));
      const nextDist = Math.max(0.15, Math.min(5000, currentDist * zoomFactor));
      toCam.normalize().scaleInPlace(nextDist);
      this.camera.position.copyFrom(this.touchOrbitTarget).addInPlace(toCam);
    }

    this.camera.rotationQuaternion = null;
    this.camera.setTarget(this.touchOrbitTarget);
  }

  public isGroupNode(node: any): boolean {
    if (!node) return false;
    if (this.groups.includes(node)) return true;
    return !!(node.metadata && node.metadata.isEditorGroup);
  }

  public getNodeLogicalParent(node: TransformNode | AbstractMesh): TransformNode | AbstractMesh | null {
    if (this.selectionProxyActive && node.parent === this.selectionProxyNode) {
      return this.selectionProxyMap.get(node as any) || null;
    }
    return (node.parent as any) || null;
  }

  public isEditorHelper(mesh: any): boolean {
    if (!mesh) return false;
    if (mesh.metadata?.isBoneNode) return false;
    if (
      mesh === this.gridMesh ||
      mesh === this.facetHighlightMesh ||
      mesh === this.camera ||
      mesh === this.ambientLight ||
      mesh === this.sunLight ||
      mesh === this.selectionProxyNode ||
      mesh === this.vertexGizmoNode
    ) {
      return true;
    }
    const name = mesh.name || '';
    if (
      name.startsWith('editor_') ||
      name.startsWith('gizmo') ||
      name.startsWith('Lines') ||
      name === 'editorCamera' ||
      name === 'ambientLight' ||
      name === 'sunLight' ||
      name === 'decal_projector_box' ||
      name === 'decal_preview_mesh' ||
      (name.startsWith('__') && name !== '__root__')
    ) {
      return true;
    }
    return !!(mesh.metadata && mesh.metadata.isEditorHelper);
  }

  public isInternalHelperMesh(mesh: AbstractMesh | TransformNode): boolean {
    return this.isEditorHelper(mesh);
  }

  public isAnyGizmoDragging(): boolean {
    if (this.isGizmoDragging) return true;
    const gm = this.gizmoManager;
    if (!gm || !gm.gizmos) return false;
    const gizmoList = [gm.gizmos.positionGizmo, gm.gizmos.rotationGizmo, gm.gizmos.scaleGizmo, gm.gizmos.boundingBoxGizmo];
    for (const g of gizmoList) {
      if (!g) continue;
      for (const partName of ['xGizmo', 'yGizmo', 'zGizmo', 'uniformGizmo', 'planeGizmo']) {
        const part = (g as any)[partName];
        if (part?.dragBehavior?.dragging) return true;
      }
    }
    return false;
  }

  public deactivateOtherInteractive3DTools(
    activeTool: 'facet' | 'sculpt' | 'decal' | 'voxel' | 'path' | 'uv' | 'weight' | 'text_place' | 'texture_paint' | 'minicad' | 'none'
  ): void {
    if (activeTool !== 'facet' && this.facetEditorActive) {
      this.toggleFacetEditor(false);
    }
    if (activeTool !== 'sculpt' && this.sculptController?.isActive) {
      this.sculptController.setActive(false);
    }
    if (activeTool !== 'decal' && this.decalController?.isActive) {
      this.decalController.setActive(false);
    }
    if (activeTool !== 'voxel' && this.voxelPainter?.isActive) {
      this.voxelPainter.setActive(false);
    }
    if (activeTool !== 'path' && this.pathExtrusion?.isActive) {
      this.pathExtrusion.setActive(false);
    }
    if (activeTool !== 'uv' && this.uvUnwrapController?.isActive) {
      this.uvUnwrapController.setActive(false);
    }
    if (activeTool !== 'weight' && this.weightPaintController?.isActive) {
      this.weightPaintController.setActive(false);
    }
    if (activeTool !== 'text_place' && this.textMeshController?.isSurfacePlacementActive) {
      this.textMeshController.setSurfacePlacementActive(false);
    }
    if (activeTool !== 'texture_paint' && this.texturePaintController?.isActive) {
      this.texturePaintController.setActive(false);
    }
    if (activeTool !== 'minicad' && this.miniCadController?.isActive) {
      this.miniCadController.setActive(false);
    }
  }

  public isSculptModeActive(): boolean {
    return Boolean(this.sculptController?.isActive) && !this.isSceneInteractionLocked;
  }

  public isWeightPaintModeActive(): boolean {
    return Boolean(this.weightPaintController?.isActive) && !this.isSceneInteractionLocked;
  }

  public isTexturePaintModeActive(): boolean {
    return Boolean(this.texturePaintController?.isActive) && !this.isSceneInteractionLocked;
  }

  public isGizmoMesh(mesh: Nullable<AbstractMesh | TransformNode>): boolean {
    if (!mesh) return false;
    if (mesh === this.gridMesh || mesh === this.facetHighlightMesh) return false;
    if (this.selectedNodes.includes(mesh as any)) return false;
    let curr: Nullable<any> = mesh;
    while (curr) {
      if (curr === this.selectionProxyNode) {
        return false;
      }
      const name = curr.name || '';
      if (
        name.toLowerCase().includes('gizmo') ||
        name.startsWith('Lines') ||
        curr.metadata?.isGizmo ||
        curr._isGizmo
      ) {
        return true;
      }
      curr = curr.parent;
    }
    return false;
  }

  public getMarqueeElement(): HTMLElement | null {
    if (!this.marqueeElement && typeof document !== 'undefined') {
      let el = document.getElementById('selectionMarquee');
      if (!el && this.canvas && this.canvas.parentElement) {
        el = document.createElement('div');
        el.id = 'selectionMarquee';
        el.className = 'selection-marquee';
        el.style.display = 'none';
        this.canvas.parentElement.appendChild(el);
      }
      this.marqueeElement = el;
    }
    return this.marqueeElement;
  }

  public updateMarqueeVisual(
    startX: number,
    startY: number,
    currentX: number,
    currentY: number
  ): void {
    const el = this.getMarqueeElement();
    if (!el || !this.canvas) return;

    const parent = this.canvas.parentElement || document.body;
    const parentRect = parent.getBoundingClientRect ? parent.getBoundingClientRect() : { left: 0, top: 0 };

    const x1 = startX - (parentRect.left || 0);
    const y1 = startY - (parentRect.top || 0);
    const x2 = currentX - (parentRect.left || 0);
    const y2 = currentY - (parentRect.top || 0);

    const left = Math.min(x1, x2);
    const top = Math.min(y1, y2);
    const width = Math.abs(x2 - x1);
    const height = Math.abs(y2 - y1);

    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.width = `${width}px`;
    el.style.height = `${height}px`;
    el.style.display = 'block';
  }

  public hideMarqueeVisual(): void {
    const el = this.getMarqueeElement();
    if (el) {
      el.style.display = 'none';
    }
  }

  public getMeshesInScreenRect(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number
  ): TransformNode[] {
    const foundNodes = new Set<TransformNode>();
    if (!this.scene || !this.camera) return [];

    const hwScale =
      typeof this.engine.getHardwareScalingLevel === 'function'
        ? this.engine.getHardwareScalingLevel()
        : 1;
    const vp = this.camera.viewport.toGlobal(
      this.engine.getRenderWidth() * hwScale,
      this.engine.getRenderHeight() * hwScale
    );
    const tm = this.scene.getTransformMatrix();
    const identity = Matrix.Identity();

    for (const mesh of this.scene.meshes) {
      if (!(mesh instanceof Mesh)) continue;
      if (mesh.isDisposed() || !mesh.isVisible || !mesh.isEnabled()) continue;
      if (this.isEditorHelper(mesh) || mesh === this.gridMesh || mesh === this.facetHighlightMesh) continue;
      if (mesh.getTotalVertices() === 0) continue;

      mesh.computeWorldMatrix(true);
      const bb = mesh.getBoundingInfo().boundingBox;

      let screenMinX = Infinity;
      let screenMaxX = -Infinity;
      let screenMinY = Infinity;
      let screenMaxY = -Infinity;
      let hasValidPoint = false;

      const points = [...bb.vectorsWorld, bb.centerWorld];
      for (const pt of points) {
        const proj = Vector3.Project(pt, identity, tm, vp);
        if (proj.z >= 0 && proj.z <= 1) {
          hasValidPoint = true;
          screenMinX = Math.min(screenMinX, proj.x);
          screenMaxX = Math.max(screenMaxX, proj.x);
          screenMinY = Math.min(screenMinY, proj.y);
          screenMaxY = Math.max(screenMaxY, proj.y);
        }
      }

      if (!hasValidPoint) continue;

      const overlaps = !(
        screenMaxX < minX ||
        screenMinX > maxX ||
        screenMaxY < minY ||
        screenMinY > maxY
      );

      if (overlaps) {
        let target: TransformNode = mesh;
        if (mesh.parent && this.isGroupNode(mesh.parent)) {
          target = mesh.parent as TransformNode;
        }
        foundNodes.add(target);
      }
    }

    return Array.from(foundNodes);
  }

  public selectMeshesInScreenRect(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    additive: boolean = false
  ): void {
    const nodesInRect = this.getMeshesInScreenRect(minX, minY, maxX, maxY);
    if (additive) {
      const merged = [...this.selectedNodes];
      for (const node of nodesInRect) {
        if (!merged.includes(node)) {
          merged.push(node);
        }
      }
      this.selectNodes(merged);
    } else {
      this.selectNodes(nodesInRect);
    }
  }

  public clearSelectionProxy(): void {
    if (!this.selectionProxyActive || !this.selectionProxyNode) return;
    this.selectionProxyNode.computeWorldMatrix(true);

    for (const [node, originalParent] of this.selectionProxyMap.entries()) {
      if (!node.isDisposed()) {
        node.setParent(originalParent ?? null);
      }
    }
    this.selectionProxyMap.clear();
    this.attachGizmoTarget(null);
    this.selectionProxyNode.dispose();
    this.selectionProxyNode = null;
    this.selectionProxyActive = false;
  }

  public setupSelectionProxy(): void {
    this.clearSelectionProxy();
    const validNodes = this.selectedNodes.filter((n) => !n.isDisposed());
    if (validNodes.length <= 1) return;

    let min = new Vector3(Infinity, Infinity, Infinity);
    let max = new Vector3(-Infinity, -Infinity, -Infinity);

    for (const node of validNodes) {
      if (node instanceof AbstractMesh) {
        node.computeWorldMatrix(true);
        const bb = node.getBoundingInfo().boundingBox;
        min = Vector3.Minimize(min, bb.minimumWorld);
        max = Vector3.Maximize(max, bb.maximumWorld);
      } else if (node instanceof TransformNode) {
        for (const childMesh of node.getChildMeshes()) {
          childMesh.computeWorldMatrix(true);
          const bb = childMesh.getBoundingInfo().boundingBox;
          min = Vector3.Minimize(min, bb.minimumWorld);
          max = Vector3.Maximize(max, bb.maximumWorld);
        }
      }
    }

    const center = min.x !== Infinity ? min.add(max).scale(0.5) : Vector3.Zero();

    const proxyMesh = new Mesh('editor_selection_proxy', this.scene);
    proxyMesh.isVisible = false;
    proxyMesh.isPickable = false;
    proxyMesh.metadata = { isEditorHelper: true };
    proxyMesh.position.copyFrom(center);
    proxyMesh.computeWorldMatrix(true);
    this.selectionProxyNode = proxyMesh;

    this.selectionProxyMap.clear();
    for (const node of validNodes) {
      this.selectionProxyMap.set(node, node.parent);
      node.setParent(this.selectionProxyNode);
    }

    this.selectionProxyActive = true;
    this.attachGizmoTarget(this.isSceneInteractionLocked ? null : this.selectionProxyNode);
  }

  public consumeMarqueeEscape(e: KeyboardEvent): boolean {
    if (this.lastMarqueeEscapeEvent === e) {
      this.lastMarqueeEscapeEvent = null;
      return true;
    }
    return false;
  }

  /** @internal */
  public normalizeHexColor(hex: string, fallback: string): string {
    if (typeof hex !== 'string') return fallback;
    const trimmed = hex.trim();
    const match6 = /^#?([0-9a-fA-F]{6})$/.exec(trimmed);
    if (match6) return `#${match6[1].toLowerCase()}`;
    const match3 = /^#?([0-9a-fA-F]{3})$/.exec(trimmed);
    if (match3) {
      const [r, g, b] = match3[1].split('');
      return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    return fallback;
  }

  public getGridLineColor3(): Color3 {
    return Color3.FromHexString(this.normalizeHexColor(this.sceneParams.gridLineColor, '#3299fd'));
  }

  public getGridFillColor3(): Color3 {
    return Color3.FromHexString(this.normalizeHexColor(this.sceneParams.gridFillColor, '#ffffff'));
  }

  /** @internal */
  public applyGridAppearance(): void {
    if (!this.gridMaterial) return;
    const lineColor = this.getGridLineColor3();
    const fillColor = this.getGridFillColor3();
    const transparentFill = !!this.sceneParams.gridFillTransparent;
    this.gridMaterial.lineColor = lineColor;
    this.gridMaterial.linesOnly = transparentFill;
    if (transparentFill) {
      // In linesOnly mode, GridMaterial still mixes mainColor with lineColor on minor lines (0.45)
      // and antialiased edges, so matching mainColor to lineColor keeps all grid lines pure.
      this.gridMaterial.mainColor = lineColor.clone();
      this.gridMaterial.opacity = 1.0;
    } else {
      this.gridMaterial.mainColor = fillColor;
      this.gridMaterial.opacity = 0.65;
    }
    if (this.gridMesh && !this.gridMesh.isDisposed()) {
      this.gridMesh.alphaIndex = transparentFill ? -10 : Number.MAX_VALUE;
    }
  }

  public getMeshSelectionColor3(): Color3 {
    return Color3.FromHexString(this.normalizeHexColor(this.sceneParams.meshSelectionColor, '#3399ff'));
  }

  public getFaceSelectionColor3(): Color3 {
    return Color3.FromHexString(this.normalizeHexColor(this.sceneParams.faceSelectionColor, '#ffcc33'));
  }

  public getVertexColor3(): Color3 {
    return Color3.FromHexString(this.normalizeHexColor(this.sceneParams.vertexColor, '#00d9ff'));
  }

  public getVertexSelectionColor3(): Color3 {
    return Color3.FromHexString(this.normalizeHexColor(this.sceneParams.vertexSelectionColor, '#ffa61a'));
  }

  public getVoxelToolColor3(): Color3 {
    return Color3.FromHexString(this.normalizeHexColor(this.sceneParams.voxelToolColor, '#ffd91a'));
  }

  private clearSelectionBoundingBoxes(): void {
    for (const mesh of this.boundingBoxHighlightedMeshes) {
      if (mesh && !mesh.isDisposed()) {
        mesh.showBoundingBox = false;
      }
    }
    this.boundingBoxHighlightedMeshes.clear();
  }

  public isUsingBoundingBoxHighlight(mesh: Mesh): boolean {
    return this.boundingBoxHighlightedMeshes.has(mesh);
  }

  public markRenderDirty(): void {
    this.lastRenderActivityTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  private isInteractivePointerPickToolActive(): boolean {
    return Boolean(
      this.isPlaceModeActive ||
        this.facetEditorActive ||
        this.voxelPainter?.isActive ||
        this.pathExtrusion?.isActive ||
        this.decalController?.isActive ||
        this.textMeshController?.isSurfacePlacementActive ||
        this.isSculptModeActive() ||
        this.isWeightPaintModeActive() ||
        this.isTexturePaintModeActive() ||
        this.miniCadController?.isActive ||
        (this.uvUnwrapController as any)?.isActive
    );
  }

  public syncPointerPickingFlags(): void {
    if (!this.scene) return;
    const needsAutoPick = this.isInteractivePointerPickToolActive();
    this.scene.skipPointerDownPicking = !needsAutoPick;
    this.scene.skipPointerUpPicking = !needsAutoPick;
  }

  private isPointerOverGizmo(px: number, py: number): boolean {
    const utilScene = this.gizmoManager?.utilityLayer?.utilityLayerScene;
    if (!utilScene || utilScene.meshes.length === 0) return false;
    try {
      const gizmoPick = utilScene.pick(px, py);
      return Boolean(gizmoPick?.hit && gizmoPick.pickedMesh);
    } catch {
      return false;
    }
  }

  private getTotalSceneTriangles(): number {
    if (this.cachedTotalScenePolys > 0) {
      return this.cachedTotalScenePolys;
    }
    let total = 0;
    const meshes = this.importedMeshes.length > 0 ? this.importedMeshes : this.scene.meshes;
    for (let i = 0; i < meshes.length; i++) {
      const m = meshes[i];
      if (!m || m.isDisposed() || this.isEditorHelper(m) || this.isGizmoMesh(m)) continue;
      total += this.getMeshTriangleCount(m);
    }
    return total;
  }

  private ensureSubmeshOctree(mesh: Mesh): void {
    if (!mesh || mesh.isDisposed()) return;
    const triCount = Math.floor((mesh.getTotalIndices ? mesh.getTotalIndices() : 0) / 3);
    if (triCount < 20000) return;
    const vertCount = mesh.getTotalVertices ? mesh.getTotalVertices() : 0;
    const meta = (mesh.metadata = mesh.metadata || {});
    if (meta.__submeshOctreeVertCount === vertCount && (mesh as any)._submeshesOctree) {
      return;
    }
    try {
      mesh.createOrUpdateSubmeshesOctree(32, 2);
      meta.__submeshOctreeVertCount = vertCount;
    } catch {
      // Non-fatal: continue without octree
    }
  }

  private rayIntersectsWorldAABB(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    min: Vector3,
    max: Vector3
  ): number | null {
    let tmin = -Infinity;
    let tmax = Infinity;

    if (Math.abs(dx) < 1e-12) {
      if (ox < min.x || ox > max.x) return null;
    } else {
      const invD = 1 / dx;
      let t1 = (min.x - ox) * invD;
      let t2 = (max.x - ox) * invD;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }

    if (Math.abs(dy) < 1e-12) {
      if (oy < min.y || oy > max.y) return null;
    } else {
      const invD = 1 / dy;
      let t1 = (min.y - oy) * invD;
      let t2 = (max.y - oy) * invD;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }

    if (Math.abs(dz) < 1e-12) {
      if (oz < min.z || oz > max.z) return null;
    } else {
      const invD = 1 / dz;
      let t1 = (min.z - oz) * invD;
      let t2 = (max.z - oz) * invD;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }

    if (tmax < 0) return null;
    return tmin >= 0 ? tmin : 0;
  }

  private applyPickedMeshSelection(
    mesh: Mesh | null | undefined,
    isAdditive: boolean,
    subMeshId?: number | null
  ): void {
    if (mesh && !mesh.isDisposed()) {
      if (this.isGizmoMesh(mesh)) {
        return;
      }
      if (this.isEditorHelper(mesh) || mesh === this.gridMesh) {
        if (!isAdditive) {
          this.selectNodes([]);
        }
        return;
      }

      let targetNode: TransformNode = mesh;
      if (mesh.parent && this.isGroupNode(mesh.parent)) {
        targetNode = mesh.parent as TransformNode;
      }

      if (isAdditive) {
        this.toggleNodeSelection(targetNode);
      } else {
        this.selectNodes([targetNode], false, subMeshId);
      }
    } else {
      if (!isAdditive) {
        this.selectNodes([]);
      }
    }
  }

  private performFastSelectionPick(px: number, py: number, isAdditive: boolean): void {
    if (!this.scene || !this.camera) return;
    if (this.isPointerOverGizmo(px, py)) return;

    const ray = this.scene.createPickingRay(px, py, Matrix.Identity(), this.camera);
    const ox = ray.origin.x;
    const oy = ray.origin.y;
    const oz = ray.origin.z;
    const dx = ray.direction.x;
    const dy = ray.direction.y;
    const dz = ray.direction.z;

    const candidates: Array<{ mesh: AbstractMesh; tNear: number }> = [];

    for (let i = 0; i < this.scene.meshes.length; i++) {
      const m = this.scene.meshes[i];
      if (
        !m ||
        m.isDisposed() ||
        !m.isPickable ||
        !m.isVisible ||
        !m.isEnabled() ||
        m === this.gridMesh ||
        this.isEditorHelper(m)
      ) {
        continue;
      }
      const bb = m.getBoundingInfo?.()?.boundingBox;
      if (!bb) continue;
      const tNear = this.rayIntersectsWorldAABB(
        ox,
        oy,
        oz,
        dx,
        dy,
        dz,
        bb.minimumWorld,
        bb.maximumWorld
      );
      if (tNear === null) continue;
      candidates.push({ mesh: m, tNear });
    }

    if (candidates.length === 0) {
      if (!isAdditive) {
        this.selectNodes([]);
      }
      return;
    }

    // Sort front-to-back by ray-AABB entry distance so we can early-out as soon as a closer triangle hit is found
    candidates.sort((a, b) => a.tNear - b.tNear);

    let bestMesh: Mesh | null = null;
    let bestSubMeshId: number | null = null;
    let bestDistance = Infinity;

    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (candidate.tNear >= bestDistance) {
        break;
      }
      if (candidate.mesh instanceof Mesh) {
        this.ensureSubmeshOctree(candidate.mesh);
      }
      const pick = this.scene.pick(
        px,
        py,
        (m) => m === candidate.mesh,
        false,
        this.camera
      );
      if (pick?.hit && pick.pickedMesh && pick.distance < bestDistance) {
        bestDistance = pick.distance;
        bestMesh = pick.pickedMesh as Mesh;
        bestSubMeshId = pick.subMeshId ?? null;
      }
    }

    this.applyPickedMeshSelection(bestMesh, isAdditive, bestSubMeshId);
  }

  /** @internal */
  public applySelectionHighlights(): void {
    this.highlightLayer.removeAllMeshes();
    this.clearSelectionBoundingBoxes();
    this.markRenderDirty();
    if (this.isWeightPaintModeActive()) {
      this.highlightLayer.isEnabled = false;
      return;
    }
    const meshColor = this.getMeshSelectionColor3();
    const childColor = new Color3(
      Math.min(1, meshColor.r + 0.2),
      Math.min(1, meshColor.g + 0.2),
      Math.min(1, meshColor.b + 0.2)
    );

    const targets: Array<{ mesh: Mesh; color: Color3; tris: number }> = [];
    const seen = new Set<Mesh>();
    let totalSelectedTris = 0;

    for (const node of this.selectedNodes) {
      if (node.isDisposed()) continue;
      if (node instanceof Mesh) {
        if (!this.isEditorHelper(node) && !isGaussianSplatMesh(node) && !seen.has(node)) {
          seen.add(node);
          const tris = Math.floor((node.getTotalIndices ? node.getTotalIndices() : 0) / 3);
          totalSelectedTris += tris;
          targets.push({ mesh: node, color: meshColor, tris });
        }
      } else if (node instanceof TransformNode) {
        for (const child of node.getChildMeshes()) {
          if (
            !this.isEditorHelper(child) &&
            child instanceof Mesh &&
            !isGaussianSplatMesh(child) &&
            !this.decalController?.isDecalMesh(child) &&
            !seen.has(child)
          ) {
            seen.add(child);
            const tris = Math.floor((child.getTotalIndices ? child.getTotalIndices() : 0) / 3);
            totalSelectedTris += tris;
            targets.push({ mesh: child, color: childColor, tris });
          }
        }
      }
    }

    const threshold = Math.max(0, this.sceneParams.highPolyHighlightThreshold || 0);
    const totalSceneTris = this.getTotalSceneTriangles();
    const useBoundingBoxForAll =
      threshold > 0 && (totalSceneTris >= threshold || totalSelectedTris >= threshold);

    const hasHighlightLayerTarget = targets.some(
      (item) =>
        !useBoundingBoxForAll &&
        !(threshold > 0 && item.tris >= threshold) &&
        !this.decalController?.isDecalMesh(item.mesh)
    );

    // Disable HighlightLayer completely in high-poly scenes so Babylon skips the full-scene glow RTT pass
    this.highlightLayer.isEnabled = hasHighlightLayerTarget;

    let bbRendererConfigured = false;
    for (const item of targets) {
      const isDecal = Boolean(this.decalController?.isDecalMesh(item.mesh));
      const useBoundingBox = isDecal || useBoundingBoxForAll || (threshold > 0 && item.tris >= threshold);
      if (useBoundingBox) {
        if (!bbRendererConfigured) {
          const bbRenderer = this.scene.getBoundingBoxRenderer?.();
          if (bbRenderer) {
            bbRenderer.frontColor = meshColor;
            bbRenderer.backColor = meshColor.scale(0.65);
            bbRenderer.showBackLines = true;
          }
          bbRendererConfigured = true;
        }
        item.mesh.showBoundingBox = true;
        this.boundingBoxHighlightedMeshes.add(item.mesh);
      } else {
        this.highlightLayer.addMesh(item.mesh, item.color);
      }
    }
  }

  public refreshVertexHandleColors(): void {
    for (const handle of this.vertexHandles) {
      if (handle.isDisposed() || !(handle.material instanceof StandardMaterial)) continue;
      const indices: number[] = (handle as any).metadata?.vertexIndices || [];
      handle.material.emissiveColor = this.getVertexHandleColor(indices);
    }
  }

  /** @internal */
  public getVertexHandleColor(indices: number[]): Color3 {
    const createFaceSelectionOrder = this.createFaceSelectionActive
      ? this.selectedFaceVertexIndices.findIndex((index) => indices.includes(index))
      : -1;
    const createFaceColors = ['#ff4d4d', '#ffd24d', '#53d769'];
    if (createFaceSelectionOrder >= 0 && createFaceSelectionOrder < createFaceColors.length) {
      return Color3.FromHexString(createFaceColors[createFaceSelectionOrder]);
    }

    const isSelected =
      (this.selectedVertexIndex !== null && indices.includes(this.selectedVertexIndex)) ||
      this.selectedFaceVertexIndices.some((index) => indices.includes(index));
    return (isSelected ? this.getVertexSelectionColor3() : this.getVertexColor3()).clone();
  }

  public selectNodes(nodes: TransformNode[], preserveSelection: boolean = false, subMeshId?: number | null): void {
    const previousSelectedMesh = this.selectedMesh;
    if (!preserveSelection) {
      this.clearSelectionProxy();
      this.highlightLayer.removeAllMeshes();
      this.clearSelectionBoundingBoxes();
      this.selectedNodes = [];
    }

    for (const node of nodes) {
      if (node && !node.isDisposed() && !this.selectedNodes.includes(node)) {
        this.selectedNodes.push(node);
      }
    }

    if (nodes.length > 0) {
      this.lastClickedNode = nodes[nodes.length - 1];
    }

    this.applySelectionHighlights();

    if (this.selectedNodes.length === 0) {
      this.selectedMesh = null;
      this.selectedSubMeshId = null;
      this.selectedFaceVertexIndices = [];
      this.attachGizmoTarget(null);
      if (this.facetEditorActive) {
        this.clearVertexSelection();
        this.disposeVertexHandles();
        if (this.facetHighlightMesh) {
          this.facetHighlightMesh.dispose();
          this.facetHighlightMesh = null;
        }
        this.selectedFaceId = null;
        this.events.onFaceSelected?.(null);
      }
    } else if (this.selectedNodes.length === 1) {
      const single = this.selectedNodes[0];
      if (single instanceof Mesh) {
        this.selectedMesh = single;
        this.selectedSubMeshId = subMeshId !== undefined ? subMeshId : null;
      } else {
        this.selectedMesh = null;
        this.selectedSubMeshId = null;
      }
      if (this.selectedMesh !== previousSelectedMesh) {
        // Face-creation vertex indices refer to the previous mesh's buffers.
        this.selectedFaceVertexIndices = [];
      }
      if (this.facetEditorActive && this.facetEditMode === 'vertex') {
        this.refreshVertexHandles();
        if (this.selectedVertexIndex !== null && !this.isSceneInteractionLocked) {
          this.attachVertexGizmo();
        } else {
          this.attachGizmoTarget(null);
        }
      } else {
        this.attachGizmoTarget(this.isSceneInteractionLocked ? null : single);
      }
    } else {
      this.selectedMesh = null;
      this.selectedSubMeshId = null;
      this.selectedFaceVertexIndices = [];
      this.setupSelectionProxy();
    }

    this.events.onSelectionChanged?.(this.selectedNodes, this.selectedMesh, this.selectedSubMeshId);
  }

  public selectMesh(mesh: Mesh | null, subMeshId?: number | null): void {
    if (mesh) {
      this.selectNodes([mesh], false, subMeshId);
    } else {
      this.selectNodes([]);
    }
  }

  public addMesh(mesh: Mesh): void {
    mesh.isPickable = true;
    if (mesh.material) {
      mesh.material.backFaceCulling = false;
    }
    if (!this.importedMeshes.includes(mesh)) {
      this.importedMeshes.push(mesh);
    }
    mesh.computeWorldMatrix(true);
    mesh.refreshBoundingInfo();
    this.selectMesh(mesh);
    this.updateStats();
    this.events.onSceneModified?.();
  }

  public toggleNodeSelection(node: TransformNode): void {
    const idx = this.selectedNodes.indexOf(node);
    if (idx !== -1) {
      const next = [...this.selectedNodes];
      next.splice(idx, 1);
      this.selectNodes(next);
    } else {
      this.selectNodes([...this.selectedNodes, node]);
    }
  }

  public rangeSelectNodes(node: TransformNode): void {
    if (!this.lastClickedNode || this.lastClickedNode === node) {
      this.selectNodes([node]);
      return;
    }
    const allVisible = this.getVisibleOutlinerNodes();
    const idxA = allVisible.indexOf(this.lastClickedNode);
    const idxB = allVisible.indexOf(node);
    if (idxA === -1 || idxB === -1) {
      this.selectNodes([node]);
      return;
    }
    const start = Math.min(idxA, idxB);
    const end = Math.max(idxA, idxB);
    const range = allVisible.slice(start, end + 1);
    this.selectNodes(range);
  }

  public getVisibleOutlinerNodes(): TransformNode[] {
    const list: TransformNode[] = [];
    for (const g of this.groups) {
      if (g.isDisposed()) continue;
      if (typeof g.isEnabled === 'function' && !g.isEnabled()) continue;
      list.push(g);
      for (const m of g.getChildren()) {
        if (m instanceof Mesh && !this.isEditorHelper(m) && (!m.isEnabled || m.isEnabled())) list.push(m);
      }
    }
    for (const m of this.importedMeshes) {
      if (!this.isEditorHelper(m) && !m.isDisposed() && (!m.isEnabled || m.isEnabled()) && (!m.parent || !this.isGroupNode(m.parent))) {
        list.push(m);
      }
    }
    return list;
  }

  public selectAllNodes(): TransformNode[] {
    const targets: TransformNode[] = [];
    const seen = new Set<TransformNode>();

    const isEnabledNode = (n: TransformNode): boolean =>
      !n.isDisposed() &&
      !this.isEditorHelper(n) &&
      (typeof n.isEnabled !== 'function' || n.isEnabled());

    const hasEnabledGroupAncestor = (n: TransformNode): boolean => {
      let parent = this.getNodeLogicalParent(n);
      const visited = new Set<any>();
      while (parent && !visited.has(parent)) {
        visited.add(parent);
        if (this.isGroupNode(parent) && isEnabledNode(parent as TransformNode)) {
          return true;
        }
        parent = this.getNodeLogicalParent(parent);
      }
      return false;
    };

    // 1. Top-level editor groups (not nested inside another enabled group)
    for (const g of this.groups) {
      if (!isEnabledNode(g)) continue;
      if (hasEnabledGroupAncestor(g)) continue;
      if (!seen.has(g)) {
        seen.add(g);
        targets.push(g);
      }
    }

    // 2. Top-level meshes not belonging to any enabled group
    for (const m of this.importedMeshes) {
      if (!isEnabledNode(m)) continue;
      if (hasEnabledGroupAncestor(m)) continue;
      if (!seen.has(m)) {
        seen.add(m);
        targets.push(m);
      }
    }

    if (targets.length === 0) {
      this.selectNodes([]);
      this.events.onToast?.('No objects in the scene to select.', 'info');
      return [];
    }

    this.selectNodes(targets);
    return targets;
  }

  /* =========================================================================
     3. UNDO / REDO HISTORY
     ========================================================================= */
  public isRecordingSuppressed(): boolean {
    return this.historySuppressionDepth > 0;
  }

  public runWithoutRecording<T>(fn: () => T): T {
    this.historySuppressionDepth++;
    try {
      return fn();
    } finally {
      this.historySuppressionDepth = Math.max(0, this.historySuppressionDepth - 1);
    }
  }

  public async runWithoutRecordingAsync<T>(fn: () => Promise<T>): Promise<T> {
    this.historySuppressionDepth++;
    try {
      return await fn();
    } finally {
      this.historySuppressionDepth = Math.max(0, this.historySuppressionDepth - 1);
    }
  }

  /**
   * Begins capturing any recorded actions into a temporary batch instead of
   * pushing them individually to the main undo stack.
   */
  public beginActionCapture(): void {
    this.capturedActionBatches.push([]);
  }

  /**
   * Ends the most recent action capture and returns all captured sub-actions.
   */
  public endActionCapture(): ActionRecord[] {
    return this.capturedActionBatches.pop() ?? [];
  }

  public recordAction(action: ActionRecord): void {
    if (this.historySuppressionDepth > 0) return;
    if (this.capturedActionBatches.length > 0) {
      this.capturedActionBatches[this.capturedActionBatches.length - 1].push(action);
      return;
    }
    this.undoStack.push(action);
    if (this.undoStack.length > this.maxHistorySteps) {
      const dropped = this.undoStack.shift();
      if (dropped && dropped === this.savedUndoAction) {
        this.savedUndoAction = 'NEVER_MATCH';
      }
    }
    this.redoStack = [];
    this.setDocumentDirty(true);
    this.events.onHistoryChanged?.(this.canUndo(), this.canRedo());
  }

  public undo(): void {
    if (this.undoStack.length === 0) return;
    const action = this.undoStack.pop()!;
    this.runWithoutRecording(() => {
      action.undo();
    });
    this.redoStack.push(action);
    const topAfterUndo = this.undoStack.length > 0 ? this.undoStack[this.undoStack.length - 1] : null;
    this.setDocumentDirty(
      this.savedUndoAction === 'NEVER_MATCH' ? true : topAfterUndo !== this.savedUndoAction
    );
    this.events.onHistoryChanged?.(this.canUndo(), this.canRedo());
    this.events.onToast?.(`Undo: ${action.name}`, 'info');
    this.updateStats();
    this.events.onSceneModified?.();
  }

  public redo(): void {
    if (this.redoStack.length === 0) return;
    const action = this.redoStack.pop()!;
    this.runWithoutRecording(() => {
      action.redo();
    });
    this.undoStack.push(action);
    const topAfterRedo = this.undoStack.length > 0 ? this.undoStack[this.undoStack.length - 1] : null;
    this.setDocumentDirty(
      this.savedUndoAction === 'NEVER_MATCH' ? true : topAfterRedo !== this.savedUndoAction
    );
    this.events.onHistoryChanged?.(this.canUndo(), this.canRedo());
    this.events.onToast?.(`Redo: ${action.name}`, 'info');
    this.updateStats();
    this.events.onSceneModified?.();
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /* =========================================================================
     4. GROUPING & HIERARCHY
     ========================================================================= */
  public groupSelected(): TransformNode | null {
    const validTargets = this.selectedNodes.filter((n) => !n.isDisposed());
    if (validTargets.length <= 1) {
      this.events.onToast?.('Select at least 2 meshes or groups to group them.', 'info');
      return null;
    }

    this.clearSelectionProxy();
    this.groupCounter++;
    const groupName = `Group_${this.groupCounter}`;
    const group = new TransformNode(groupName, this.scene);
    (group as any).metadata = { isEditorGroup: true };

    let min = new Vector3(Infinity, Infinity, Infinity);
    let max = new Vector3(-Infinity, -Infinity, -Infinity);

    for (const node of validTargets) {
      if (node instanceof AbstractMesh) {
        node.computeWorldMatrix(true);
        const bb = node.getBoundingInfo().boundingBox;
        min = Vector3.Minimize(min, bb.minimumWorld);
        max = Vector3.Maximize(max, bb.maximumWorld);
      } else if (node instanceof TransformNode) {
        for (const childMesh of node.getChildMeshes()) {
          childMesh.computeWorldMatrix(true);
          const bb = childMesh.getBoundingInfo().boundingBox;
          min = Vector3.Minimize(min, bb.minimumWorld);
          max = Vector3.Maximize(max, bb.maximumWorld);
        }
      }
    }

    const center = min.x !== Infinity ? min.add(max).scale(0.5) : Vector3.Zero();
    group.position.copyFrom(center);

    const oldParents = new Map<TransformNode, Nullable<any>>();
    for (const node of validTargets) {
      oldParents.set(node, node.parent);
      node.setParent(group);
    }

    this.groups.push(group);

    this.recordAction({
      name: `Create ${groupName}`,
      undo: () => {
        this.clearSelectionProxy();
        for (const [node, originalParent] of oldParents.entries()) {
          node.setParent(originalParent ?? null);
        }
        const idx = this.groups.indexOf(group);
        if (idx !== -1) this.groups.splice(idx, 1);
        group.setEnabled(false);
        this.selectNodes(validTargets);
      },
      redo: () => {
        this.clearSelectionProxy();
        group.setEnabled(true);
        if (!this.groups.includes(group)) this.groups.push(group);
        for (const node of validTargets) {
          node.setParent(group);
        }
        this.selectNodes([group]);
      },
    });

    this.selectNodes([group]);
    this.updateStats();
    this.events.onSceneModified?.();
    this.events.onToast?.(`Grouped ${validTargets.length} objects into "${groupName}"!`, 'success');
    return group;
  }

  public ungroupSelected(): void {
    const groupsToUngroup = this.selectedNodes.filter((n) => this.isGroupNode(n)) as TransformNode[];
    if (groupsToUngroup.length === 0) {
      this.events.onToast?.('Please select a group to ungroup.', 'info');
      return;
    }

    this.clearSelectionProxy();
    const unpackedAll: TransformNode[] = [];

    for (const group of groupsToUngroup) {
      const childList = group.getChildren().filter((c): c is TransformNode => c instanceof TransformNode);
      const parent = group.parent;

      for (const child of childList) {
        (child as any).setParent(parent ?? null);
        unpackedAll.push(child);
      }

      const idx = this.groups.indexOf(group);
      if (idx !== -1) this.groups.splice(idx, 1);
      group.setEnabled(false);

      this.recordAction({
        name: `Ungroup ${group.name}`,
        undo: () => {
          this.clearSelectionProxy();
          group.setEnabled(true);
          if (!this.groups.includes(group)) this.groups.push(group);
          for (const child of childList) {
            (child as any).setParent(group);
          }
          this.selectNodes([group]);
        },
        redo: () => {
          this.clearSelectionProxy();
          for (const child of childList) {
            (child as any).setParent(parent ?? null);
          }
          const gIdx = this.groups.indexOf(group);
          if (gIdx !== -1) this.groups.splice(gIdx, 1);
          group.setEnabled(false);
          this.selectNodes(childList);
        },
      });
    }

    this.selectNodes(unpackedAll);
    this.updateStats();
    this.events.onSceneModified?.();
    this.events.onToast?.(`Ungrouped ${groupsToUngroup.length} group(s)!`, 'success');
  }

  public renameNode(node: TransformNode | null | undefined, newName: string): boolean {
    if (!node || node.isDisposed()) return false;
    const trimmed = (newName || '').trim();
    if (!trimmed || node.name === trimmed) return false;

    const prevName = node.name;
    node.name = trimmed;
    this.recordAction({
      name: `Rename "${prevName}" to "${trimmed}"`,
      undo: () => {
        if (!node.isDisposed()) {
          node.name = prevName;
        }
      },
      redo: () => {
        if (!node.isDisposed()) {
          node.name = trimmed;
        }
      },
    });
    this.events.onSceneModified?.();
    return true;
  }

  public getSelectedGroupForExport(): TransformNode | null {
    const activeSelected = this.selectedNodes.filter((n) => n && !n.isDisposed());
    if (activeSelected.length !== 1) return null;
    const only = activeSelected[0];
    if (this.isGroupNode(only)) {
      return only;
    }
    if (
      !(only instanceof AbstractMesh) &&
      only.getChildMeshes().length > 0 &&
      Boolean((only.name || '').trim()) &&
      only.name !== '__root__'
    ) {
      return only;
    }
    return null;
  }

  public getSuggestedExportFilename(selectedOnly?: boolean): string {
    const selectedGroup = this.getSelectedGroupForExport();
    if (selectedGroup && (selectedGroup.name || '').trim() && selectedOnly !== false) {
      return this.sanitizeSceneName(selectedGroup.name);
    }
    if (selectedOnly) {
      const activeSelected = this.selectedNodes.filter((n) => n && !n.isDisposed());
      if (activeSelected.length === 1 && (activeSelected[0].name || '').trim()) {
        return this.sanitizeSceneName(activeSelected[0].name);
      }
    }
    return this.getSceneName();
  }

  /* =========================================================================
     5. CLIPBOARD & DUPLICATE
     ========================================================================= */
  public copySelected(): void {
    const targets = this.selectedNodes.length > 0 ? this.selectedNodes : this.selectedMesh ? [this.selectedMesh] : [];
    if (targets.length === 0) {
      this.events.onToast?.('No mesh or group selected to copy.', 'info');
      return;
    }
    this.clipboardNodes = [...targets];
    const label = targets.length === 1 ? `"${targets[0].name}"` : `${targets.length} objects`;
    this.events.onToast?.(`Copied ${label} to clipboard (Cmd+V to paste at cursor)`, 'info');
  }

  public pasteAtCursor(pointerX?: number, pointerY?: number): TransformNode[] {
    if (this.clipboardNodes.length === 0) {
      if (this.clipboardMesh && !this.clipboardMesh.isDisposed()) {
        this.clipboardNodes = [this.clipboardMesh];
      } else {
        this.events.onToast?.('Clipboard is empty. Copy something first (Cmd+C).', 'warning');
        return [];
      }
    }

    this.clearSelectionProxy();

    const px = pointerX !== undefined ? pointerX : this.lastPointerX || this.scene.pointerX;
    const py = pointerY !== undefined ? pointerY : this.lastPointerY || this.scene.pointerY;

    const pick = this.scene.pick(px, py, (m) => m === this.gridMesh || (!this.isEditorHelper(m) && m.isPickable));

    let targetPos: Vector3;
    if (pick && pick.hit && pick.pickedPoint) {
      targetPos = pick.pickedPoint.clone();
    } else {
      const ray = this.scene.createPickingRay(px, py, Matrix.Identity(), this.camera);
      const groundPlane = Plane.FromPositionAndNormal(Vector3.Zero(), Vector3.Up());
      const dist = ray.intersectsPlane(groundPlane);
      if (dist !== null && dist > 0 && isFinite(dist)) {
        targetPos = ray.origin.add(ray.direction.scale(dist));
      } else {
        targetPos = new Vector3(1, 0, 1);
      }
    }

    // Compute center of clipboard items
    let min = new Vector3(Infinity, Infinity, Infinity);
    let max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const node of this.clipboardNodes) {
      if (node instanceof AbstractMesh) {
        node.computeWorldMatrix(true);
        const bb = node.getBoundingInfo().boundingBox;
        min = Vector3.Minimize(min, bb.minimumWorld);
        max = Vector3.Maximize(max, bb.maximumWorld);
      } else if (node instanceof TransformNode) {
        for (const cm of node.getChildMeshes()) {
          cm.computeWorldMatrix(true);
          const bb = cm.getBoundingInfo().boundingBox;
          min = Vector3.Minimize(min, bb.minimumWorld);
          max = Vector3.Maximize(max, bb.maximumWorld);
        }
      }
    }
    const clipCenter = min.x !== Infinity ? min.add(max).scale(0.5) : Vector3.Zero();
    const delta = targetPos.subtract(clipCenter);

    const pastedNodes: TransformNode[] = [];
    const pastedMeshes: Mesh[] = [];
    const pastedGroups: TransformNode[] = [];

    const makeMeshHierarchyGeometryUnique = (rootMesh: Mesh): void => {
      rootMesh.makeGeometryUnique();
      for (const childMesh of rootMesh.getChildMeshes()) {
        if (childMesh instanceof Mesh) {
          childMesh.makeGeometryUnique();
        }
      }
    };

    const cloneGroupForPaste = (
      sourceGroup: TransformNode,
      parentNode: Nullable<any>,
      worldDelta?: Vector3
    ): TransformNode => {
      const groupCloneName = `${sourceGroup.name}_copy_${Date.now().toString().slice(-4)}`;
      const groupClone = new TransformNode(groupCloneName, this.scene);
      (groupClone as any).metadata = { isEditorGroup: true };
      groupClone.parent = parentNode ?? null;
      groupClone.position.copyFrom(sourceGroup.position);
      if (sourceGroup.rotationQuaternion) {
        groupClone.rotationQuaternion = sourceGroup.rotationQuaternion.clone();
      } else {
        groupClone.rotation.copyFrom(sourceGroup.rotation);
      }
      groupClone.scaling.copyFrom(sourceGroup.scaling);

      if (worldDelta) {
        sourceGroup.computeWorldMatrix(true);
        groupClone.computeWorldMatrix(true);
        groupClone.setAbsolutePosition(sourceGroup.getAbsolutePosition().add(worldDelta));
      }

      for (const child of sourceGroup.getChildren()) {
        if (this.isGroupNode(child)) {
          const subClone = cloneGroupForPaste(child as TransformNode, groupClone);
          this.groups.push(subClone);
          pastedGroups.push(subClone);
        } else if (child instanceof Mesh) {
          const childClone = child.clone(`${child.name}_copy_${Date.now().toString().slice(-4)}`, groupClone);
          if (childClone) {
            makeMeshHierarchyGeometryUnique(childClone);
            this.importedMeshes.push(childClone);
            pastedMeshes.push(childClone);
          }
        }
      }
      return groupClone;
    };

    for (const item of this.clipboardNodes) {
      if (item.isDisposed()) continue;

      if (this.isGroupNode(item)) {
        const groupClone = cloneGroupForPaste(item, item.parent, delta);
        this.groups.push(groupClone);
        pastedGroups.push(groupClone);
        pastedNodes.push(groupClone);
      } else if (item instanceof Mesh) {
        const uniqueName = `${item.name}_copy_${Date.now().toString().slice(-4)}`;
        const isSplat = isGaussianSplatMesh(item);
        const cloned = isSplat ? (item.clone(uniqueName) as Mesh) : item.clone(uniqueName, item.parent);
        if (cloned) {
          if (isSplat) {
            cloned.parent = item.parent ?? null;
          } else {
            // Detach cloned geometry from the original mesh before centering pivot or editing vertices.
            makeMeshHierarchyGeometryUnique(cloned);
          }
          item.computeWorldMatrix(true);
          cloned.computeWorldMatrix(true);
          cloned.setAbsolutePosition(item.getAbsolutePosition().add(delta));
          this.importedMeshes.push(cloned);
          if (!isSplat) {
            this.centerMeshPivot(cloned);
          }
          pastedMeshes.push(cloned);
          pastedNodes.push(cloned);
        }
      }
    }

    if (pastedNodes.length === 0) {
      this.events.onToast?.('Could not paste items.', 'error');
      return [];
    }

    this.recordAction({
      name: `Paste ${pastedNodes.length} object(s)`,
      undo: () => {
        this.clearSelectionProxy();
        for (const m of pastedMeshes) {
          const idx = this.importedMeshes.indexOf(m);
          if (idx !== -1) this.importedMeshes.splice(idx, 1);
          m.setEnabled(false);
        }
        for (const g of pastedGroups) {
          const idx = this.groups.indexOf(g);
          if (idx !== -1) this.groups.splice(idx, 1);
          g.setEnabled(false);
        }
        this.selectNodes([]);
      },
      redo: () => {
        this.clearSelectionProxy();
        for (const m of pastedMeshes) {
          if (!this.importedMeshes.includes(m)) this.importedMeshes.push(m);
          m.setEnabled(true);
        }
        for (const g of pastedGroups) {
          if (!this.groups.includes(g)) this.groups.push(g);
          g.setEnabled(true);
        }
        this.selectNodes(pastedNodes);
      },
    });

    this.selectNodes(pastedNodes);
    this.updateStats();
    this.events.onSceneModified?.();
    this.events.onToast?.(`Pasted ${pastedNodes.length} object(s) at cursor!`, 'success');
    return pastedNodes;
  }

  // --- Delegated to MeshTopologyService ---
  public duplicateSelectedMesh(): void {
    this.topologyService.duplicateSelectedMesh();
  }

  public collectNodeAndDescendants(node: TransformNode | AbstractMesh): { meshes: Mesh[]; transformNodes: TransformNode[] } {
    return this.topologyService.collectNodeAndDescendants(node);
  }

  public deleteSelected(): void {
    this.topologyService.deleteSelected();
  }

  public snapSelectedToGround(): void {
    this.topologyService.snapSelectedToGround();
  }

  public centerSelectedToOrigin(): void {
    this.topologyService.centerSelectedToOrigin();
  }

  public centerMeshPivot(mesh: Mesh): void {
    this.topologyService.centerMeshPivot(mesh);
  }

  public centerNodePivot(node: TransformNode, recursive: boolean = true): { processedCount: number; movedCount: number } {
    return this.topologyService.centerNodePivot(node, recursive);
  }

  public centerSelectedPivot(): void {
    this.topologyService.centerSelectedPivot();
  }

  public centerAllMeshPivots(): void {
    this.topologyService.centerAllMeshPivots();
  }

  public getNodePivotPoint(node: TransformNode): Vector3 {
    return this.topologyService.getNodePivotPoint(node);
  }

  public setNodePivotPoint(node: TransformNode, pivot: Vector3, preserveVisualPosition: boolean = true): void {
    this.topologyService.setNodePivotPoint(node, pivot, preserveVisualPosition);
  }

  public setSelectedPivotToBottomCenter(): void {
    this.topologyService.setSelectedPivotToBottomCenter();
  }

  public bakeSelectedTransform(): void {
    this.topologyService.bakeSelectedTransform();
  }

  public isMeshWireframe(mesh: Mesh): boolean {
    return this.topologyService.isMeshWireframe(mesh);
  }

  public setMeshWireframe(mesh: Mesh, wireframe: boolean): void {
    this.topologyService.setMeshWireframe(mesh, wireframe);
  }

  public toggleMeshWireframe(mesh: Mesh): boolean {
    return this.topologyService.toggleMeshWireframe(mesh);
  }

  public toggleSelectedWireframe(): boolean {
    return this.topologyService.toggleSelectedWireframe();
  }

  public setMeshRotationDegrees(mesh: TransformNode, axis: 'x' | 'y' | 'z', degrees: number): void {
    this.topologyService.setMeshRotationDegrees(mesh, axis, degrees);
  }

  public getMeshRotationDegrees(mesh: TransformNode): Vector3 {
    return this.topologyService.getMeshRotationDegrees(mesh);
  }

  public separateMeshLooseParts(sourceMesh: Mesh): Mesh[] {
    return this.topologyService.separateMeshLooseParts(sourceMesh);
  }

  public separateSelectedLooseParts(): Mesh[] {
    return this.topologyService.separateSelectedLooseParts();
  }

  public mergeSelectedMeshes(): Mesh | null {
    return this.topologyService.mergeSelectedMeshes();
  }

  public separateSelectedSubMeshes(): Mesh[] {
    return this.topologyService.separateSelectedSubMeshes();
  }

  public splitAllSubMeshesOnSelected(): Mesh[] {
    return this.topologyService.splitAllSubMeshesOnSelected();
  }

  public extractSelectedSubMesh(subMeshIndex?: number, selectResult: boolean = true): Mesh | null {
    return this.topologyService.extractSelectedSubMesh(subMeshIndex, selectResult);
  }

  public deleteSelectedSubMesh(): void {
    this.topologyService.deleteSelectedSubMesh();
  }

  public createPrimitive(config: PrimitiveConfig): Mesh {
    return this.topologyService.createPrimitive(config);
  }

  public startPlacementMode(config?: PrimitiveConfig): void {
    this.topologyService.startPlacementMode(config);
  }

  public cancelPlacementMode(): void {
    this.topologyService.cancelPlacementMode();
  }

  public handlePlacementPointer(pointerInfo: PointerInfo): void {
    this.topologyService.handlePlacementPointer(pointerInfo);
  }

  public async initCSG2(): Promise<boolean> {
    return this.topologyService.initCSG2();
  }

  public addQuickCutter(shape: 'Box' | 'Cylinder' | 'Sphere', targetMeshName?: string): Mesh {
    return this.topologyService.addQuickCutter(shape, targetMeshName);
  }

  public ensureMeshHasCSGGeometry(mesh: Mesh | string | null | undefined): Mesh | null {
    return this.topologyService.ensureMeshHasCSGGeometry(mesh);
  }

  public async performCSGOperation(targetMesh: Mesh | string | Promise<Mesh | null>, toolMesh: Mesh | string | Promise<Mesh | null>, op: 'subtract' | 'union' | 'intersect', keepToolMesh: boolean = false, options?: {
      nonDestructive?: boolean;
      bevelWidth?: number;
      bevelSegments?: number;
      angleThresholdDeg?: number;
    }): Promise<Mesh | null> {
    return this.topologyService.performCSGOperation(targetMesh, toolMesh, op, keepToolMesh, options);
  }

  public async applyCSGOperation(op: CSGOperationType): Promise<Mesh | null> {
    return this.topologyService.applyCSGOperation(op);
  }

  public applyNonDestructiveBevel(mesh: Mesh, options: BevelModifierOptions): { mesh: Mesh; sharpEdgeCount: number } {
    return this.topologyService.applyNonDestructiveBevel(mesh, options);
  }

  public revertNonDestructiveMesh(mesh: Mesh, restorePreCSG: boolean = false): boolean {
    return this.topologyService.revertNonDestructiveMesh(mesh, restorePreCSG);
  }


  // --- Delegated to FacetEditingService ---
  public toggleFacetEditor(active?: boolean): boolean {
    return this.facetEditingService.toggleFacetEditor(active);
  }

  public setFacetEditMode(mode: 'face' | 'vertex'): void {
    this.facetEditingService.setFacetEditMode(mode);
  }

  public handleFacetPointer(pointerInfo: PointerInfo): void {
    this.facetEditingService.handleFacetPointer(pointerInfo);
  }

  private updateHoveredVertexHandles(pointerInfo: PointerInfo): void {
    this.facetEditingService.updateHoveredVertexHandles(pointerInfo);
  }

  private updateHoveredFaceHighlight(pointerInfo: PointerInfo): void {
    this.facetEditingService.updateHoveredFaceHighlight(pointerInfo);
  }

  public selectVertex(vertexIndex: number, additiveSelection: boolean = false): void {
    this.facetEditingService.selectVertex(vertexIndex, additiveSelection);
  }

  public selectClosestVertex(mesh: Mesh, worldPoint: Vector3, faceId?: number, additiveSelection: boolean = false): void {
    this.facetEditingService.selectClosestVertex(mesh, worldPoint, faceId, additiveSelection);
  }

  public clearVertexSelection(): void {
    this.facetEditingService.clearVertexSelection();
  }

  public beginCreateFaceSelection(): boolean {
    return this.facetEditingService.beginCreateFaceSelection();
  }

  public createFaceFromSelectedVertices(): boolean {
    return this.facetEditingService.createFaceFromSelectedVertices();
  }

  public setVertexHandleSizeMultiplier(multiplier: number): void {
    this.facetEditingService.setVertexHandleSizeMultiplier(multiplier);
  }

  public refreshVertexHandles(): void {
    this.facetEditingService.refreshVertexHandles();
  }

  public disposeVertexHandles(): void {
    this.facetEditingService.disposeVertexHandles();
  }

  public attachVertexGizmo(worldPos?: Vector3): void {
    this.facetEditingService.attachVertexGizmo(worldPos);
  }

  public detachVertexGizmo(): void {
    this.facetEditingService.detachVertexGizmo();
  }

  public onVertexDragStart(): void {
    this.facetEditingService.onVertexDragStart();
  }

  public handleVertexGizmoDrag(): void {
    this.facetEditingService.handleVertexGizmoDrag();
  }

  public onVertexDragEnd(): void {
    this.facetEditingService.onVertexDragEnd();
  }

  public setVertexPosition(x: number, y: number, z: number): void {
    this.facetEditingService.setVertexPosition(x, y, z);
  }

  public getSelectedVertexPosition(): Vector3 | null {
    return this.facetEditingService.getSelectedVertexPosition();
  }

  public getQuadFaceInfo(mesh: Mesh, faceId: number): {
    faceIds: [number, number];
    quadIndices: [number, number, number, number];
    quadPositions: [Vector3, Vector3, Vector3, Vector3];
    quadUVs: [Vector2, Vector2, Vector2, Vector2] | null;
    normal: Vector3;
    centroid: Vector3;
  } | null {
    return this.facetEditingService.getQuadFaceInfo(mesh, faceId);
  }

  public highlightFace(mesh: Mesh, faceId: number): void {
    this.facetEditingService.highlightFace(mesh, faceId);
  }

  public selectFace(mesh: Mesh, faceId: number): boolean {
    return this.facetEditingService.selectFace(mesh, faceId);
  }

  public setFacetSingleTriangleMode(enabled: boolean): void {
    this.facetEditingService.setFacetSingleTriangleMode(enabled);
  }

  public resolveTargetFacet(mesh: Mesh, faceId: number): {
    faceIds: number[];
    isQuad: boolean;
    normal: Vector3;
    cornerPositions: Vector3[];
  } | null {
    return this.facetEditingService.resolveTargetFacet(mesh, faceId);
  }

  public recordMeshSurfaceEdit(mesh: Mesh, actionName: string, beforeSnap: MeshSurfaceSnapshot, faceIdBefore: number | null, faceIdAfter: number | null): void {
    this.facetEditingService.recordMeshSurfaceEdit(mesh, actionName, beforeSnap, faceIdBefore, faceIdAfter);
  }

  public findFaceId(mesh: Mesh, query: {
      faceId?: number;
      direction?: string;
      normal?: { x: number; y: number; z: number } | [number, number, number];
      point?: { x: number; y: number; z: number } | [number, number, number];
    }): number | null {
    return this.facetEditingService.findFaceId(mesh, query);
  }

  public selectFaceByQuery(mesh: Mesh, query: {
      faceId?: number;
      direction?: string;
      normal?: { x: number; y: number; z: number } | [number, number, number];
      point?: { x: number; y: number; z: number } | [number, number, number];
    }): number | null {
    return this.facetEditingService.selectFaceByQuery(mesh, query);
  }

  public extrudeFacet(mesh: Mesh, faceQuery?: { faceId?: number; direction?: string; normal?: any; point?: any }, distance: number = 0.5): boolean {
    return this.facetEditingService.extrudeFacet(mesh, faceQuery, distance);
  }

  public insetFacet(mesh: Mesh, faceQuery?: { faceId?: number; direction?: string; normal?: any; point?: any }, insetAmount: number = 0.25, depth: number = 0.0): boolean {
    return this.facetEditingService.insetFacet(mesh, faceQuery, insetAmount, depth);
  }

  public arcFacet(mesh: Mesh, faceQuery?: { faceId?: number; direction?: string; normal?: any; point?: any }, segments: number = 4, height: number = 0.5): boolean {
    return this.facetEditingService.arcFacet(mesh, faceQuery, segments, height);
  }

  public cutThroughFacet(mesh: Mesh, faceQuery?: { faceId?: number; direction?: string; normal?: any; point?: any }, depth: number = 1.0): boolean {
    return this.facetEditingService.cutThroughFacet(mesh, faceQuery, depth);
  }

  public extrudeSelectedFacet(distance: number = 0.5): void {
    this.facetEditingService.extrudeSelectedFacet(distance);
  }

  public insetSelectedFacet(insetAmount: number = 0.25, depth: number = 0.0, actionLabel?: string): void {
    this.facetEditingService.insetSelectedFacet(insetAmount, depth, actionLabel);
  }

  public subdivideSelectedFacet(): void {
    this.facetEditingService.subdivideSelectedFacet();
  }

  public subdivideMesh(targetMesh?: Mesh): void {
    this.facetEditingService.subdivideMesh(targetMesh);
  }

  public subDSmoothMeshOrFacet(iterations: number = 1, targetMesh?: Mesh): void {
    this.facetEditingService.subDSmoothMeshOrFacet(iterations, targetMesh);
  }

  public solidifyMeshOrFacet(thickness: number = 0.2, selectedOnly: boolean = false, targetMesh?: Mesh): void {
    this.facetEditingService.solidifyMeshOrFacet(thickness, selectedOnly, targetMesh);
  }

  public bevelSelectedFacet(width: number = 0.15): void {
    this.facetEditingService.bevelSelectedFacet(width);
  }

  public arcSelectedFacet(segments: number = 4, height: number = 0.5): void {
    this.facetEditingService.arcSelectedFacet(segments, height);
  }

  public knifeSplitFacet(actionLabel?: string): void {
    this.facetEditingService.knifeSplitFacet(actionLabel);
  }

  public loopCutSelectedFacet(): void {
    this.facetEditingService.loopCutSelectedFacet();
  }

  public cutThroughSelectedFacet(depth: number = 1.0): void {
    this.facetEditingService.cutThroughSelectedFacet(depth);
  }

  public relaxSelectedFacet(): void {
    this.facetEditingService.relaxSelectedFacet();
  }

  public arraySelectedFacetOrMesh(count: number = 3, offsetX: number = 1.0, offsetY: number = 0.0, offsetZ: number = 0.0): void {
    this.facetEditingService.arraySelectedFacetOrMesh(count, offsetX, offsetY, offsetZ);
  }

  public deleteSelectedFacet(): void {
    this.facetEditingService.deleteSelectedFacet();
  }

  public flipSelectedFacetNormal(): void {
    this.facetEditingService.flipSelectedFacetNormal();
  }


  // --- Delegated to MaterialAndTextureService ---
  public getSceneEditableMaterials(): Material[] {
    return this.materialService.getSceneEditableMaterials();
  }

  public getSelectedFacetUVInfo(): FacetUVInfo | null {
    return this.materialService.getSelectedFacetUVInfo();
  }

  public getSelectedFacetMaterialInfo(): FacetMaterialInfo | null {
    return this.materialService.getSelectedFacetMaterialInfo();
  }

  public projectSelectedFacetUVs(mode: 'fit' | 'planar', options: FacetUVProjectionOptions = {}): boolean {
    return this.materialService.projectSelectedFacetUVs(mode, options);
  }

  public setSelectedFacetUVRect(uMin: number, uMax: number, vMin: number, vMax: number): boolean {
    return this.materialService.setSelectedFacetUVRect(uMin, uMax, vMin, vMax);
  }

  public transformSelectedFacetUVs(options: FacetUVTransformOptions): boolean {
    return this.materialService.transformSelectedFacetUVs(options);
  }

  public setSelectedFacetCornerUVs(cornerUVs: Array<{ u: number; v: number }>): boolean {
    return this.materialService.setSelectedFacetCornerUVs(cornerUVs);
  }

  public assignMaterialToSelectedFacet(materialOrId: Material | string): boolean {
    return this.materialService.assignMaterialToSelectedFacet(materialOrId);
  }

  public assignNewColorMaterialToSelectedFacet(hexColor: string, name?: string): Material | null {
    return this.materialService.assignNewColorMaterialToSelectedFacet(hexColor, name);
  }

  public assignTextureToSelectedFacet(fileOrUrl: File | string, name?: string): boolean {
    return this.materialService.assignTextureToSelectedFacet(fileOrUrl, name);
  }

  public assignAtlasTileToSelectedFacet(atlasId: string, frameId: string, assignAtlasMaterial: boolean = true): boolean {
    return this.materialService.assignAtlasTileToSelectedFacet(atlasId, frameId, assignAtlasMaterial);
  }

  public getSelectedMaterial(): Material | null {
    return this.materialService.getSelectedMaterial();
  }

  public getTargetMeshesForMaterial(): Mesh[] {
    return this.materialService.getTargetMeshesForMaterial();
  }

  public isEditorHelperMaterial(mat: Material | null | undefined): boolean {
    return this.materialService.isEditorHelperMaterial(mat);
  }

  public getSceneMaterials(): Material[] {
    return this.materialService.getSceneMaterials();
  }

  public getMaterialByUniqueId(uniqueId: number): Material | null {
    return this.materialService.getMaterialByUniqueId(uniqueId);
  }

  public getMaterialUsageMeshes(mat: Material): AbstractMesh[] {
    return this.materialService.getMaterialUsageMeshes(mat);
  }

  public getSceneMaterialsInfo(): SceneMaterialInfo[] {
    return this.materialService.getSceneMaterialsInfo();
  }

  public generateUniqueMaterialName(baseName: string): string {
    return this.materialService.generateUniqueMaterialName(baseName);
  }

  public createLibraryPbrMaterial(name?: string, assignToSelected = false): PBRMaterial {
    return this.materialService.createLibraryPbrMaterial(name, assignToSelected);
  }

  public assignMaterialToSelected(mat: Material): boolean {
    return this.materialService.assignMaterialToSelected(mat);
  }

  public cloneMaterial(sourceMat: Material, options?: { name?: string; assignToSelected?: boolean }): Material | null {
    return this.materialService.cloneMaterial(sourceMat, options);
  }

  public deleteSceneMaterial(mat: Material): boolean {
    return this.materialService.deleteSceneMaterial(mat);
  }

  public createNewMaterialForSelected(name?: string): Material | null {
    return this.materialService.createNewMaterialForSelected(name);
  }

  public getActiveMaterialTexture(): Texture | null {
    return this.materialService.getActiveMaterialTexture();
  }

  public getActiveMaterialTexturesInfo(): ActiveMaterialTexturesInfo {
    return this.materialService.getActiveMaterialTexturesInfo();
  }

  public isTextureAssignedToMaterial(mat: Material | null, texInfo: Pick<EmbeddedTextureInfo, 'id' | 'name' | 'url' | 'width' | 'height' | 'isAtlas' | 'atlasId'>): { isAlbedo: boolean; isBump: boolean; isOther: boolean } {
    return this.materialService.isTextureAssignedToMaterial(mat, texInfo);
  }

  public applyTextureToSelectedMaterial(url: string, name?: string): boolean {
    return this.materialService.applyTextureToSelectedMaterial(url, name);
  }

  public removeTextureFromSelectedMaterial(): boolean {
    return this.materialService.removeTextureFromSelectedMaterial();
  }

  public applyBumpTextureToSelectedMaterial(fileOrUrl: File | string, name?: string): boolean {
    return this.materialService.applyBumpTextureToSelectedMaterial(fileOrUrl, name);
  }

  public applyNormalMapToSelectedMaterial(fileOrUrl: File | string, name?: string): boolean {
    return this.materialService.applyNormalMapToSelectedMaterial(fileOrUrl, name);
  }

  public removeBumpTextureFromSelectedMaterial(): boolean {
    return this.materialService.removeBumpTextureFromSelectedMaterial();
  }

  public setBumpLevel(level: number): void {
    this.materialService.setBumpLevel(level);
  }

  public setInvertNormalMapX(invert: boolean): void {
    this.materialService.setInvertNormalMapX(invert);
  }

  public setInvertNormalMapY(invert: boolean): void {
    this.materialService.setInvertNormalMapY(invert);
  }

  public setUseParallax(enabled: boolean): void {
    this.materialService.setUseParallax(enabled);
  }

  public setUseParallaxOcclusion(enabled: boolean): void {
    this.materialService.setUseParallaxOcclusion(enabled);
  }

  public setParallaxScaleBias(scale: number): void {
    this.materialService.setParallaxScaleBias(scale);
  }

  public generateNormalMapFromActiveTexture(strength: number = 2.0): boolean {
    return this.materialService.generateNormalMapFromActiveTexture(strength);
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
    return this.materialService.getMaterialBumpInfo();
  }

  public setTextureAlpha(enabled: boolean): void {
    this.materialService.setTextureAlpha(enabled);
  }

  public setMaterialTransparencyMode(mode: number): void {
    this.materialService.setMaterialTransparencyMode(mode);
  }

  public setMaterialTwoSided(twoSided: boolean): void {
    this.materialService.setMaterialTwoSided(twoSided);
  }

  public setMaterialAlphaCutOff(cutoff: number): void {
    this.materialService.setMaterialAlphaCutOff(cutoff);
  }

  public getMaterialTransparencyInfo(): {
    hasAlpha: boolean;
    mode: number;
    twoSided: boolean;
    alphaCutOff: number;
  } {
    return this.materialService.getMaterialTransparencyInfo();
  }

  public applyTriplanarUVs(scaleOrUScale: number = 1.0, vScaleParam?: number): void {
    this.materialService.applyTriplanarUVs(scaleOrUScale, vScaleParam);
  }

  public applyPlanarUVs(direction: 'top' | 'front' | 'side' = 'top', scaleOrUScale: number = 1.0, vScaleParam?: number): void {
    this.materialService.applyPlanarUVs(direction, scaleOrUScale, vScaleParam);
  }

  public applyCylindricalUVs(scaleOrUScale: number = 1.0, vScaleParam?: number): void {
    this.materialService.applyCylindricalUVs(scaleOrUScale, vScaleParam);
  }

  public scaleMeshUVs(scaleOrUScale: number = 1.0, vScaleParam?: number, uOffset: number = 0, vOffset: number = 0): void {
    this.materialService.scaleMeshUVs(scaleOrUScale, vScaleParam, uOffset, vOffset);
  }

  public async replaceSelectedTexture(file: File): Promise<void> {
    return this.materialService.replaceSelectedTexture(file);
  }

  public async applyDroppedTextures(files: File[]): Promise<void> {
    return this.materialService.applyDroppedTextures(files);
  }

  public resolveTextureImageUrl(tex: Texture): string {
    return this.materialService.resolveTextureImageUrl(tex);
  }

  public scanSceneTextures(): Texture[] {
    return this.materialService.scanSceneTextures();
  }

  public getEmbeddedTexturesInfo(): EmbeddedTextureInfo[] {
    return this.materialService.getEmbeddedTexturesInfo();
  }

  public async downloadEmbeddedTexture(texOrIdentifier: Pick<EmbeddedTextureInfo, 'name' | 'url' | 'isAtlas' | 'atlasId'> | string): Promise<boolean> {
    return this.materialService.downloadEmbeddedTexture(texOrIdentifier);
  }

  public deleteEmbeddedTexture(identifier:
      | Pick<EmbeddedTextureInfo, 'id' | 'name' | 'url' | 'width' | 'height' | 'isAtlas' | 'atlasId'>
      | string): boolean {
    return this.materialService.deleteEmbeddedTexture(identifier);
  }

  public addTextureFromDataUrl(name: string, dataUrl: string): Texture {
    return this.materialService.addTextureFromDataUrl(name, dataUrl);
  }

  public async addTextureFromFile(file: File): Promise<Texture> {
    return this.materialService.addTextureFromFile(file);
  }

  public async loadTextureAtlasFromFile(imageFile: File, columns: number = 4, rows: number = 4, jsonFile?: File): Promise<TextureAtlasDefinition> {
    return this.materialService.loadTextureAtlasFromFile(imageFile, columns, rows, jsonFile);
  }

  public async importAtlasFiles(files: FileList | File[]): Promise<TextureAtlasDefinition> {
    return this.materialService.importAtlasFiles(files);
  }

  public applyAtlasFrameToSelectedMaterial(atlasId: string, frameId: string): boolean {
    return this.materialService.applyAtlasFrameToSelectedMaterial(atlasId, frameId);
  }

  public useAtlasFrameInVoxelPainter(atlasId: string, frameId: string): void {
    this.materialService.useAtlasFrameInVoxelPainter(atlasId, frameId);
  }

  public isPBRDataTexture(texture: Texture): boolean {
    return this.materialService.isPBRDataTexture(texture);
  }

  public async optimizeAllTexturesToWebP(quality: number = 0.85, maxResolution: number = 1024): Promise<number> {
    return this.materialService.optimizeAllTexturesToWebP(quality, maxResolution);
  }

  public async convertTextureToWebP(texture: Texture, quality: number, maxResolution: number, options?: { preserveDataPrecision?: boolean }): Promise<Texture | null> {
    return this.materialService.convertTextureToWebP(texture, quality, maxResolution, options);
  }

  public replaceTextureInAllMaterials(oldTex: Texture, newTex: Texture): void {
    this.materialService.replaceTextureInAllMaterials(oldTex, newTex);
  }

  // --- Delegated to SceneIOService ---
  public loadAnimationsFromScene(): void {
    this.sceneIOService.loadAnimationsFromScene();
  }

  public selectAnimationGroup(nameOrIndex: string | number): AnimationGroup | null {
    return this.sceneIOService.selectAnimationGroup(nameOrIndex);
  }

  public playAnimation(loop?: boolean, speed?: number): void {
    this.sceneIOService.playAnimation(loop, speed);
  }

  public pauseAnimation(): void {
    this.sceneIOService.pauseAnimation();
  }

  public stopAnimation(): void {
    this.sceneIOService.stopAnimation();
  }

  public setAnimationLoop(loop: boolean): void {
    this.sceneIOService.setAnimationLoop(loop);
  }

  public setAnimationSpeed(speed: number): void {
    this.sceneIOService.setAnimationSpeed(speed);
  }

  public setAnimFrame(frame: number): void {
    this.sceneIOService.setAnimFrame(frame);
  }

  public getCurrentAnimFrame(): number {
    return this.sceneIOService.getCurrentAnimFrame();
  }

  private updateLiveAnimationProgress(): void {
    this.sceneIOService.updateLiveAnimationProgress();
  }

  public isNodeSelectedForExport(node: any, selectedNodes: any[]): boolean {
    return this.sceneIOService.isNodeSelectedForExport(node, selectedNodes);
  }

  public shouldExportNode(node: any, selectedOnly: boolean = false): boolean {
    return this.sceneIOService.shouldExportNode(node, selectedOnly);
  }

  public async exportCurrentModel(options?: Partial<ExportOptions>): Promise<void> {
    return this.sceneIOService.exportCurrentModel(options);
  }

  public async exportToGLBBlob(filename: string = 'model'): Promise<Blob> {
    return this.sceneIOService.exportToGLBBlob(filename);
  }

  public async compressActiveModel(options?: Partial<ModelCompressorOptions>): Promise<ModelCompressorStats> {
    return this.sceneIOService.compressActiveModel(options);
  }

  public async exportCompressedActiveModel(options?: Partial<ModelCompressorOptions>, filename?: string): Promise<{ blob: Blob; filename: string; size: number }> {
    return this.sceneIOService.exportCompressedActiveModel(options, filename);
  }

  private setupLoaderInterceptors(): void {
    this.sceneIOService.setupLoaderInterceptors();
  }

  public registerDroppedFiles(files: File[]): void {
    this.sceneIOService.registerDroppedFiles(files);
  }

  public async loadFiles(files: File[]): Promise<void> {
    return this.sceneIOService.loadFiles(files);
  }

  public async importFiles(files: File[]): Promise<void> {
    return this.sceneIOService.importFiles(files);
  }

  public async loadFile(file: File): Promise<void> {
    return this.sceneIOService.loadFile(file);
  }

  public async importFile(file: File): Promise<void> {
    return this.sceneIOService.importFile(file);
  }

  public async loadFromUrl(url: string, name?: string): Promise<void> {
    return this.sceneIOService.loadFromUrl(url, name);
  }

  public async importFromUrl(url: string, name?: string): Promise<void> {
    return this.sceneIOService.importFromUrl(url, name);
  }

  public restoreProjectState(projectData: MeshEditorProjectData | any): void {
    this.sceneIOService.restoreProjectState(projectData);
  }

  public loadSampleModel(): void {
    this.sceneIOService.loadSampleModel();
  }

  public clearModel(options?: { silent?: boolean }): void {
    this.sceneIOService.clearModel(options);
  }

  public hasSceneWork(): boolean {
    return this.sceneIOService.hasSceneWork();
  }

  public newScene(): void {
    this.sceneIOService.newScene();
  }

  // --- Core Gizmo Mode & Attachment ---


  public updateGizmoSnapping(snappingActive?: boolean): void {
    const isSnap = snappingActive !== undefined ? snappingActive : this.isSnapModifierActive;
    if (this.gizmoManager?.gizmos?.positionGizmo) {
      this.gizmoManager.gizmos.positionGizmo.snapDistance = isSnap ? (this.sceneParams.translateSnap || 0.1) : 0;
    }
    if (this.gizmoManager?.gizmos?.rotationGizmo) {
      const snapDeg = this.sceneParams.rotateSnap || 5;
      this.gizmoManager.gizmos.rotationGizmo.snapDistance = isSnap ? ((snapDeg * Math.PI) / 180) : 0;
    }
  }


  public setGizmoMode(mode: 'translate' | 'rotate' | 'scale' | 'bounds'): void {
    this.gizmoMode = mode;
    this.gizmoManager.positionGizmoEnabled = mode === 'translate';
    this.gizmoManager.rotationGizmoEnabled = mode === 'rotate';
    this.gizmoManager.scaleGizmoEnabled = mode === 'scale';
    this.gizmoManager.boundingBoxGizmoEnabled = mode === 'bounds';

    this.ensureGizmoDragEvents();
    this.updateGizmoSnapping();
    this.refreshGizmoAttachment();
  }


  /** @internal */
  public attachGizmoTarget(target: TransformNode | null): void {
    if (!this.gizmoManager) return;
    if (!target || target.isDisposed?.()) {
      this.gizmoManager.attachToMesh(null);
      this.gizmoManager.attachToNode(null);
      return;
    }
    if (this.gizmoMode === 'bounds') {
      if (target instanceof AbstractMesh) {
        this.gizmoManager.attachToMesh(target);
        if (this.gizmoManager.gizmos.boundingBoxGizmo) {
          this.gizmoManager.gizmos.boundingBoxGizmo.includeChildPredicate = (m) => !this.isEditorHelper(m);
          this.gizmoManager.gizmos.boundingBoxGizmo.updateBoundingBox();
        }
      } else {
        // BoundingBoxGizmo requires an AbstractMesh (attachedMesh); plain TransformNodes cannot be attached safely
        this.gizmoManager.attachToMesh(null);
        this.gizmoManager.attachToNode(null);
      }
    } else {
      this.gizmoManager.attachToNode(target);
    }
  }


  public setSceneInteractionLocked(locked: boolean): void {
    this.isSceneInteractionLocked = locked;
    if (locked) {
      this.isMarqueeCandidate = false;
      this.isMarqueeActive = false;
      this.hideMarqueeVisual();
      this.attachGizmoTarget(null);
    } else {
      this.refreshGizmoAttachment();
    }
  }


  public refreshGizmoAttachment(): void {
    if (this.isSceneInteractionLocked) {
      this.attachGizmoTarget(null);
      return;
    }
    if (this.selectedNodes.length === 0) {
      this.attachGizmoTarget(null);
    } else if (this.selectedNodes.length === 1) {
      const single = this.selectedNodes[0];
      if (this.facetEditorActive && this.facetEditMode === 'vertex') {
        if (this.selectedVertexIndex !== null) {
          this.attachVertexGizmo();
        } else {
          this.attachGizmoTarget(null);
        }
      } else {
        this.attachGizmoTarget(single);
      }
    } else {
      if (!this.selectionProxyActive || !this.selectionProxyNode || this.selectionProxyNode.isDisposed()) {
        this.setupSelectionProxy();
      } else {
        this.attachGizmoTarget(this.selectionProxyNode);
      }
    }
  }

  // --- Delegated to ViewportAndSceneSettingsService ---
  public focusOnSelected(): void {
    this.viewportService.focusOnSelected();
  }

  public focusOnAll(): void {
    this.viewportService.focusOnAll();
  }

  public focusOnTarget(target: TransformNode): void {
    this.viewportService.focusOnTarget(target);
  }

  public resetCamera(): void {
    this.viewportService.resetCamera();
  }

  public isViewportRotationActive(): boolean {
    return this.viewportService.isViewportRotationActive();
  }

  public setViewportRotation(enabled: boolean): void {
    this.viewportService.setViewportRotation(enabled);
  }

  public toggleViewportRotation(): boolean {
    return this.viewportService.toggleViewportRotation();
  }

  public getViewportShadingMode(): ViewportShadingMode {
    return this.viewportService.getViewportShadingMode();
  }

  public getViewportShadingModeLabel(mode: ViewportShadingMode = this.viewportShadingMode): string {
    return this.viewportService.getViewportShadingModeLabel(mode);
  }

  public setViewportShadingMode(mode: ViewportShadingMode): ViewportShadingMode {
    return this.viewportService.setViewportShadingMode(mode);
  }

  public toggleViewportWireframe(): ViewportShadingMode {
    return this.viewportService.toggleViewportWireframe();
  }

  public applyViewportShadingToMesh(mesh: Mesh): void {
    this.viewportService.applyViewportShadingToMesh(mesh);
  }

  public suspendViewportShadingForExport(): () => void {
    return this.viewportService.suspendViewportShadingForExport();
  }

  private initViewportShadingObservers(): void {
    this.viewportService.initViewportShadingObservers();
  }

  private disposeViewportShadingResources(): void {
    this.viewportService.disposeViewportShadingResources();
  }

  public getOrbitPivotTarget(): Vector3 {
    return this.viewportService.getOrbitPivotTarget();
  }

  public updateViewportRotation(nowMs?: number): void {
    this.viewportService.updateViewportRotation(nowMs);
  }

  public setClearColor(hex: string): void {
    this.viewportService.setClearColor(hex);
  }

  public setClearColorSecondary(hex: string): void {
    this.viewportService.setClearColorSecondary(hex);
  }

  public setSceneBackgroundMode(mode: SceneBackgroundMode): void {
    this.viewportService.setSceneBackgroundMode(mode);
  }

  public applySceneBackground(): void {
    this.viewportService.applySceneBackground();
  }

  public setGridVisible(visible: boolean): void {
    this.viewportService.setGridVisible(visible);
  }

  public setGridSize(size: number): void {
    this.viewportService.setGridSize(size);
  }

  public setGridLineColor(hex: string): void {
    this.viewportService.setGridLineColor(hex);
  }

  public setGridFillColor(hex: string): void {
    this.viewportService.setGridFillColor(hex);
  }

  public setGridFillTransparent(transparent: boolean): void {
    this.viewportService.setGridFillTransparent(transparent);
  }

  public setAmbientIntensity(val: number): void {
    this.viewportService.setAmbientIntensity(val);
  }

  public setSunIntensity(val: number): void {
    this.viewportService.setSunIntensity(val);
  }

  public setCameraSpeed(val: number): void {
    this.viewportService.setCameraSpeed(val);
  }

  public setTranslateSnap(val: number): void {
    this.viewportService.setTranslateSnap(val);
  }

  public setRotateSnap(val: number): void {
    this.viewportService.setRotateSnap(val);
  }

  public setMeshSelectionColor(hex: string): void {
    this.viewportService.setMeshSelectionColor(hex);
  }

  public setFaceSelectionColor(hex: string): void {
    this.viewportService.setFaceSelectionColor(hex);
  }

  public setVertexColor(hex: string): void {
    this.viewportService.setVertexColor(hex);
  }

  public setVertexSelectionColor(hex: string): void {
    this.viewportService.setVertexSelectionColor(hex);
  }

  public setVoxelToolColor(hex: string): void {
    this.viewportService.setVoxelToolColor(hex);
  }

  public setHighPolyHighlightThreshold(tris: number): void {
    this.viewportService.setHighPolyHighlightThreshold(tris);
  }

  public setIdleRenderThrottling(enabled: boolean): void {
    this.viewportService.setIdleRenderThrottling(enabled);
  }

  public setSnapModifierActive(active: boolean): void {
    this.viewportService.setSnapModifierActive(active);
  }

  public updateGridForModel(radius: number): void {
    this.viewportService.updateGridForModel(radius);
  }

  public getMeshTriangleCount(mesh: AbstractMesh | null | undefined): number {
    return this.viewportService.getMeshTriangleCount(mesh);
  }

  public updateStats(): void {
    this.viewportService.updateStats();
  }

  public getSuggestedScreenshotName(): string {
    return this.viewportService.getSuggestedScreenshotName();
  }

  public captureScreenshots(mode: ScreenshotMode, baseFilename?: string): ScreenshotCaptureResult {
    return this.viewportService.captureScreenshots(mode, baseFilename);
  }
}
