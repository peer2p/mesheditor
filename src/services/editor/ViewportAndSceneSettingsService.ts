import {
  AbstractMesh,
  Color3,
  Color4,
  Layer,
  LinesMesh,
  Material,
  Matrix,
  Mesh,
  MeshBuilder,
  Observer,
  Quaternion,
  RawTexture,
  Scene,
  StandardMaterial,
  Texture,
  TransformNode,
  UniversalCamera,
  Vector3,
} from '@babylonjs/core';
import { isGaussianSplatMesh, isGaussianSplatProxyMesh } from '../../splatting';
import type {
  SceneBackgroundMode,
  ScreenshotCaptureResult,
  ScreenshotMode,
  ViewportShadingMode,
} from '../../types';
import { createZipArchive, ZipEntryInput } from '../../utils/zipBuilder';
import { DEFAULT_SCENE_NAME, type MeshEditorServiceHost } from './MeshEditorServiceHost';

/**
 * Domain service for camera focus/reset/auto-rotation, viewport shading modes
 * (textured, solid, wireframe, wireframe overlay), scene background/grid/lighting/snapping
 * settings, triangle stats, and screenshot capture.
 */
export class ViewportAndSceneSettingsService {
  private viewportRotationTarget: Vector3 = new Vector3(0, 1, 0);
  private viewportRotationLastTime: number | null = null;
  private viewportRotationSpeed: number = 0.35; // radians per second
  private lastNonWireframeShadingMode: ViewportShadingMode = 'textured';
  private viewportWireframeOverlayRenderPassId: number | null = null;
  private viewportShadingDirty: boolean = false;
  private viewportShadingLastMeshCount: number = -1;
  private viewportShadingNewMeshObserver: Observer<AbstractMesh> | null = null;
  private viewportShadingBeforeRenderObserver: Observer<Scene> | null = null;
  private viewportShadingAfterDrawObserver: Observer<Scene> | null = null;

  constructor(private readonly host: MeshEditorServiceHost) {}



  /* =========================================================================
     16. CAMERA & VIEW CONTROLS
     ========================================================================= */
  public focusOnSelected(): void {
    if (this.host.selectedNodes.length > 0) {
      this.focusOnTarget(this.host.selectedNodes[0]);
    } else if (this.host.selectedMesh) {
      this.focusOnTarget(this.host.selectedMesh);
    } else {
      this.focusOnAll();
    }
  }


  public focusOnAll(): void {
    const validMeshes = this.host.scene.meshes.filter(
      (m) => !this.host.isEditorHelper(m) && m !== this.host.gridMesh && m instanceof Mesh && m.getTotalVertices() > 0
    ) as Mesh[];

    if (validMeshes.length === 0) {
      this.resetCamera();
      return;
    }

    let min = new Vector3(Infinity, Infinity, Infinity);
    let max = new Vector3(-Infinity, -Infinity, -Infinity);
    let hasValidBounds = false;

    for (const m of validMeshes) {
      m.computeWorldMatrix(true);
      const b = m.getBoundingInfo()?.boundingBox;
      if (!b) continue;
      const minW = b.minimumWorld;
      const maxW = b.maximumWorld;
      if (isFinite(minW.x) && isFinite(minW.y) && isFinite(minW.z) && isFinite(maxW.x) && isFinite(maxW.y) && isFinite(maxW.z)) {
        min = Vector3.Minimize(min, minW);
        max = Vector3.Maximize(max, maxW);
        hasValidBounds = true;
      }
    }

    if (!hasValidBounds) {
      this.resetCamera();
      return;
    }

    const center = min.add(max).scale(0.5);
    const size = max.subtract(min);
    const radius = Math.max(Vector3.Distance(min, max) * 0.5, 0.5);

    // Calculate optimal distance using Camera Frustum FOV to maximize model in view
    const vFov = this.host.camera.fov || 0.8;
    const aspect = this.host.engine.getAspectRatio(this.host.camera) || this.host.canvas.width / this.host.canvas.height || 16 / 9;
    const hFov = 2 * Math.atan(Math.tan(vFov * 0.5) * aspect);

    // Elevation angle (20 degrees above horizontal for ideal 3D perspective)
    const elevationAngle = (20 * Math.PI) / 180;
    const projHeight = size.y * Math.cos(elevationAngle) + size.z * Math.sin(elevationAngle);
    const projWidth = size.x;

    const distV = (projHeight * 0.5) / Math.tan(vFov * 0.5);
    const distH = (projWidth * 0.5) / Math.tan(hFov * 0.5);
    const distRadius = radius / Math.sin(Math.min(vFov, hFov) * 0.5);

    // Optimal distance with a comfortable margin to maximize the mesh in view
    const optimalDistance = Math.max(distV, distH, distRadius * 0.75) * 1.15;

    // Adjust camera clipping planes to accommodate large models
    this.host.camera.minZ = Math.min(0.1, optimalDistance * 0.001);
    this.host.camera.maxZ = Math.max(50000, optimalDistance * 30);

    // Dynamic camera speed adapted to model scale
    this.host.camera.speed = Math.max(0.3, optimalDistance * 0.025);

    // Position camera FIRST, then set target so camera rotation calculates accurately!
    const camY = center.y + optimalDistance * Math.sin(elevationAngle);
    const horizontalDist = optimalDistance * Math.cos(elevationAngle);
    const camZ = center.z + horizontalDist;
    const camX = center.x;

    this.host.camera.rotationQuaternion = null;
    this.host.camera.position.set(camX, camY, camZ);
    this.host.camera.setTarget(center);
    this.host.touchOrbitTarget.copyFrom(center);
  }


  public focusOnTarget(target: TransformNode): void {
    if (!target || target.isDisposed()) return;
    target.computeWorldMatrix(true);

    let min = new Vector3(Infinity, Infinity, Infinity);
    let max = new Vector3(-Infinity, -Infinity, -Infinity);
    let hasBounds = false;

    if (target instanceof Mesh) {
      const b = target.getBoundingInfo()?.boundingBox;
      if (b && isFinite(b.minimumWorld.x) && isFinite(b.maximumWorld.x)) {
        min = b.minimumWorld.clone();
        max = b.maximumWorld.clone();
        hasBounds = true;
      }
    } else {
      for (const m of target.getChildMeshes()) {
        if (!m || m.isDisposed()) continue;
        m.computeWorldMatrix(true);
        const b = m.getBoundingInfo()?.boundingBox;
        if (b && isFinite(b.minimumWorld.x) && isFinite(b.maximumWorld.x)) {
          min = Vector3.Minimize(min, b.minimumWorld);
          max = Vector3.Maximize(max, b.maximumWorld);
          hasBounds = true;
        }
      }
    }

    if (!hasBounds) {
      this.resetCamera();
      return;
    }

    const center = min.add(max).scale(0.5);
    const size = max.subtract(min);
    const radius = Math.max(Vector3.Distance(min, max) * 0.5, 0.5);

    const vFov = this.host.camera.fov || 0.8;
    const aspect = this.host.engine.getAspectRatio(this.host.camera) || this.host.canvas.width / this.host.canvas.height || 16 / 9;
    const hFov = 2 * Math.atan(Math.tan(vFov * 0.5) * aspect);

    const elevationAngle = (20 * Math.PI) / 180;
    const projHeight = size.y * Math.cos(elevationAngle) + size.z * Math.sin(elevationAngle);
    const projWidth = size.x;

    const distV = (projHeight * 0.5) / Math.tan(vFov * 0.5);
    const distH = (projWidth * 0.5) / Math.tan(hFov * 0.5);
    const distRadius = radius / Math.sin(Math.min(vFov, hFov) * 0.5);

    const optimalDistance = Math.max(distV, distH, distRadius * 0.75) * 1.15;

    this.host.camera.minZ = Math.min(0.1, optimalDistance * 0.001);
    this.host.camera.maxZ = Math.max(50000, optimalDistance * 30);

    const camY = center.y + optimalDistance * Math.sin(elevationAngle);
    const horizontalDist = optimalDistance * Math.cos(elevationAngle);
    const camZ = center.z + horizontalDist;
    const camX = center.x;

    this.host.camera.rotationQuaternion = null;
    this.host.camera.position.set(camX, camY, camZ);
    this.host.camera.setTarget(center);
    this.host.touchOrbitTarget.copyFrom(center);
  }


  public resetCamera(): void {
    this.host.camera.minZ = 0.05;
    this.host.camera.maxZ = 50000;
    this.host.camera.speed = 0.4;
    this.host.camera.rotationQuaternion = null;
    this.host.camera.position.set(0, 2.5, 6);
    this.host.touchOrbitTarget.set(0, 1, 0);
    this.host.camera.setTarget(this.host.touchOrbitTarget);
  }


  public isViewportRotationActive(): boolean {
    if (this.host.cameraHasNativeAutoRotation && this.host.camera) {
      return Boolean((this.host.camera as any).useAutoRotationBehavior);
    }
    return this.host.viewportRotationActive;
  }


  public setViewportRotation(enabled: boolean): void {
    const next = Boolean(enabled);
    const current = this.isViewportRotationActive();
    if (current === next) return;

    this.host.viewportRotationActive = next;
    this.viewportRotationLastTime = null;

    if (this.host.cameraHasNativeAutoRotation && this.host.camera) {
      (this.host.camera as any).useAutoRotationBehavior = next;
    } else if (next) {
      this.viewportRotationTarget.copyFrom(this.resolveViewportRotationTarget());
      this.host.touchOrbitTarget.copyFrom(this.viewportRotationTarget);
    }

    this.host.events.onViewportRotationChanged?.(next);
  }


  public toggleViewportRotation(): boolean {
    const next = !this.isViewportRotationActive();
    this.setViewportRotation(next);
    return next;
  }


  public getViewportShadingMode(): ViewportShadingMode {
    return this.host.viewportShadingMode;
  }


  public getViewportShadingModeLabel(mode: ViewportShadingMode = this.host.viewportShadingMode): string {
    switch (mode) {
      case 'solid':
        return 'Solid';
      case 'wireframe':
        return 'Wireframe';
      case 'wireframe_overlay':
        return 'Textured + Wireframe';
      case 'textured':
      default:
        return 'Textured';
    }
  }


  public setViewportShadingMode(mode: ViewportShadingMode): ViewportShadingMode {
    const valid: ViewportShadingMode =
      mode === 'solid' || mode === 'wireframe' || mode === 'wireframe_overlay' ? mode : 'textured';
    if (valid !== 'wireframe') {
      this.lastNonWireframeShadingMode = valid;
    }
    const changed = this.host.viewportShadingMode !== valid;
    this.host.viewportShadingMode = valid;
    this.viewportShadingDirty = false;
    if (!this.host.viewportShadingSuspendedForExport) {
      this.syncViewportShadingToScene();
    }
    if (changed) {
      this.host.events.onViewportShadingModeChanged?.(valid);
    }
    return valid;
  }


  public toggleViewportWireframe(): ViewportShadingMode {
    if (this.host.viewportShadingMode === 'wireframe') {
      const restoreMode =
        this.lastNonWireframeShadingMode && this.lastNonWireframeShadingMode !== 'wireframe'
          ? this.lastNonWireframeShadingMode
          : 'textured';
      return this.setViewportShadingMode(restoreMode);
    }
    this.lastNonWireframeShadingMode = this.host.viewportShadingMode;
    return this.setViewportShadingMode('wireframe');
  }


  private getMainViewportRenderPassId(): number {
    return this.host.camera?.renderPassId ?? this.host.engine?.currentRenderPassId ?? 0;
  }


  private isViewportShadingTargetMesh(mesh: AbstractMesh | null | undefined): mesh is Mesh {
    if (!mesh || mesh.isDisposed()) return false;
    if (!(mesh instanceof Mesh)) return false;
    if (mesh instanceof LinesMesh) return false;
    const className = typeof mesh.getClassName === 'function' ? mesh.getClassName() : '';
    if (className === 'LinesMesh' || className === 'InstancedLinesMesh') return false;
    if (mesh === this.host.gridMesh || this.host.isEditorHelper(mesh)) return false;
    if (isGaussianSplatMesh(mesh) || isGaussianSplatProxyMesh(mesh)) return false;
    if (mesh.metadata?.isEditorHelper) return false;
    return true;
  }


  private getOrCreateViewportSolidMaterial(): StandardMaterial {
    if (this.host.viewportSolidMaterial && this.host.scene.materials.includes(this.host.viewportSolidMaterial)) {
      return this.host.viewportSolidMaterial;
    }
    const mat = new StandardMaterial('editor_viewport_solid_mat', this.host.scene);
    mat.diffuseColor = new Color3(0.72, 0.74, 0.78);
    mat.specularColor = new Color3(0.16, 0.16, 0.18);
    mat.specularPower = 24;
    mat.backFaceCulling = false;
    mat.twoSidedLighting = true;
    mat.doNotSerialize = true;
    mat.metadata = { isEditorHelper: true };
    this.host.viewportSolidMaterial = mat;
    return mat;
  }


  private getOrCreateViewportWireframeOverlayMaterial(): StandardMaterial {
    if (
      this.host.viewportWireframeOverlayMaterial &&
      this.host.scene.materials.includes(this.host.viewportWireframeOverlayMaterial)
    ) {
      return this.host.viewportWireframeOverlayMaterial;
    }
    const mat = new StandardMaterial('editor_viewport_wireframe_overlay_mat', this.host.scene);
    mat.wireframe = true;
    mat.disableLighting = true;
    mat.emissiveColor = new Color3(0.22, 0.72, 0.96);
    mat.alpha = 0.55;
    mat.zOffset = -2;
    mat.zOffsetUnits = -2;
    mat.disableDepthWrite = true;
    mat.backFaceCulling = false;
    mat.doNotSerialize = true;
    mat.metadata = { isEditorHelper: true };
    this.host.viewportWireframeOverlayMaterial = mat;
    return mat;
  }


  private ensureViewportWireframeOverlayRenderPassId(): number | null {
    if (this.viewportWireframeOverlayRenderPassId !== null) {
      return this.viewportWireframeOverlayRenderPassId;
    }
    if (this.host.engine && typeof this.host.engine.createRenderPassId === 'function') {
      this.viewportWireframeOverlayRenderPassId = this.host.engine.createRenderPassId('editor_viewport_wireframe_overlay');
      return this.viewportWireframeOverlayRenderPassId;
    }
    return null;
  }


  private clearViewportShadingFromMesh(mesh: Mesh): void {
    if (mesh.isDisposed()) return;
    const mainPassId = this.getMainViewportRenderPassId();
    mesh.overrideRenderingFillMode = null;
    if (typeof mesh.setMaterialForRenderPass === 'function') {
      mesh.setMaterialForRenderPass(mainPassId, undefined);
      if (this.viewportWireframeOverlayRenderPassId !== null) {
        mesh.setMaterialForRenderPass(this.viewportWireframeOverlayRenderPassId, undefined);
      }
    }
  }


  /** @internal */
  public applyViewportShadingToMesh(mesh: Mesh): void {
    if (!this.isViewportShadingTargetMesh(mesh)) {
      if (this.host.viewportShadingAppliedMeshes.has(mesh)) {
        this.clearViewportShadingFromMesh(mesh);
        this.host.viewportShadingAppliedMeshes.delete(mesh);
      }
      return;
    }

    const mainPassId = this.getMainViewportRenderPassId();
    const mode = this.host.viewportShadingMode;

    if (mode === 'textured') {
      this.clearViewportShadingFromMesh(mesh);
      this.host.viewportShadingAppliedMeshes.delete(mesh);
      return;
    }

    if (mode === 'solid') {
      mesh.overrideRenderingFillMode = null;
      const solidMat = this.getOrCreateViewportSolidMaterial();
      if (typeof mesh.setMaterialForRenderPass === 'function') {
        mesh.setMaterialForRenderPass(mainPassId, solidMat);
        if (this.viewportWireframeOverlayRenderPassId !== null) {
          mesh.setMaterialForRenderPass(this.viewportWireframeOverlayRenderPassId, undefined);
        }
      }
      this.host.viewportShadingAppliedMeshes.add(mesh);
      return;
    }

    if (mode === 'wireframe') {
      if (typeof mesh.setMaterialForRenderPass === 'function') {
        mesh.setMaterialForRenderPass(mainPassId, undefined);
        if (this.viewportWireframeOverlayRenderPassId !== null) {
          mesh.setMaterialForRenderPass(this.viewportWireframeOverlayRenderPassId, undefined);
        }
      }
      mesh.overrideRenderingFillMode = Material.WireFrameFillMode;
      this.host.viewportShadingAppliedMeshes.add(mesh);
      return;
    }

    // mode === 'wireframe_overlay'
    mesh.overrideRenderingFillMode = null;
    if (typeof mesh.setMaterialForRenderPass === 'function') {
      mesh.setMaterialForRenderPass(mainPassId, undefined);
      const overlayPassId = this.ensureViewportWireframeOverlayRenderPassId();
      if (overlayPassId !== null) {
        mesh.setMaterialForRenderPass(overlayPassId, this.getOrCreateViewportWireframeOverlayMaterial());
      }
    }
    this.host.viewportShadingAppliedMeshes.add(mesh);
  }


  private syncViewportShadingToScene(): void {
    for (const tracked of Array.from(this.host.viewportShadingAppliedMeshes)) {
      if (tracked.isDisposed()) {
        this.host.viewportShadingAppliedMeshes.delete(tracked);
        continue;
      }
      if (this.host.viewportShadingMode === 'textured' || !this.isViewportShadingTargetMesh(tracked)) {
        this.clearViewportShadingFromMesh(tracked);
        this.host.viewportShadingAppliedMeshes.delete(tracked);
      }
    }

    if (this.host.viewportShadingMode === 'textured') {
      return;
    }

    for (const mesh of this.host.scene.meshes) {
      if (this.isViewportShadingTargetMesh(mesh)) {
        this.applyViewportShadingToMesh(mesh);
      }
    }
    this.viewportShadingLastMeshCount = this.host.scene.meshes.length;
  }


  private renderViewportWireframeOverlayPass(): void {
    if (this.host.viewportShadingSuspendedForExport || this.host.viewportShadingMode !== 'wireframe_overlay') {
      return;
    }
    if (this.host.scene.activeCamera && this.host.camera && this.host.scene.activeCamera !== this.host.camera) {
      return;
    }
    const overlayPassId = this.ensureViewportWireframeOverlayRenderPassId();
    if (overlayPassId === null) return;
    const overlayMat = this.getOrCreateViewportWireframeOverlayMaterial();

    const prevPassId = this.host.engine.currentRenderPassId;
    this.host.engine.currentRenderPassId = overlayPassId;
    try {
      if (typeof this.host.engine.setDepthBuffer === 'function') {
        this.host.engine.setDepthBuffer(true);
      }
      for (const mesh of this.host.scene.meshes) {
        if (!this.isViewportShadingTargetMesh(mesh)) continue;
        if (!mesh.isEnabled() || !mesh.isVisible || mesh.visibility <= 0 || mesh.getTotalVertices() <= 0) {
          continue;
        }
        if (this.host.isMeshWireframe(mesh)) continue;
        if (!mesh.subMeshes || mesh.subMeshes.length === 0) continue;
        if (
          typeof mesh.getMaterialForRenderPass === 'function' &&
          mesh.getMaterialForRenderPass(overlayPassId) !== overlayMat
        ) {
          mesh.setMaterialForRenderPass(overlayPassId, overlayMat);
          this.host.viewportShadingAppliedMeshes.add(mesh);
        }
        for (const subMesh of mesh.subMeshes) {
          subMesh.render(true);
        }
      }
    } finally {
      this.host.engine.currentRenderPassId = prevPassId;
    }
  }


  /** @internal */
  public suspendViewportShadingForExport(): () => void {
    if (this.host.viewportShadingMode === 'textured' && this.host.viewportShadingAppliedMeshes.size === 0) {
      return () => {};
    }
    this.host.viewportShadingSuspendedForExport = true;
    for (const mesh of Array.from(this.host.viewportShadingAppliedMeshes)) {
      if (mesh.isDisposed()) {
        this.host.viewportShadingAppliedMeshes.delete(mesh);
      } else {
        this.clearViewportShadingFromMesh(mesh);
      }
    }
    return () => {
      this.host.viewportShadingSuspendedForExport = false;
      this.syncViewportShadingToScene();
    };
  }


  private syncViewportShadingIfDirty(): void {
    if (this.host.viewportShadingSuspendedForExport) return;
    const meshCountChanged =
      this.host.viewportShadingMode !== 'textured' &&
      this.host.scene.meshes.length !== this.viewportShadingLastMeshCount;
    if (this.viewportShadingDirty || meshCountChanged) {
      this.viewportShadingDirty = false;
      this.syncViewportShadingToScene();
    }
  }


  public initViewportShadingObservers(): void {
    this.viewportShadingNewMeshObserver = this.host.scene.onNewMeshAddedObservable.add(() => {
      if (this.host.viewportShadingSuspendedForExport || this.host.viewportShadingMode === 'textured') return;
      this.viewportShadingDirty = true;
    });

    this.viewportShadingBeforeRenderObserver = this.host.scene.onBeforeRenderObservable.add(() => {
      this.syncViewportShadingIfDirty();
    });

    this.viewportShadingAfterDrawObserver = this.host.scene.onAfterDrawPhaseObservable.add(() => {
      this.renderViewportWireframeOverlayPass();
    });
  }


  public disposeViewportShadingResources(): void {
    if (this.viewportShadingNewMeshObserver) {
      this.host.scene?.onNewMeshAddedObservable?.remove(this.viewportShadingNewMeshObserver);
      this.viewportShadingNewMeshObserver = null;
    }
    if (this.viewportShadingBeforeRenderObserver) {
      this.host.scene?.onBeforeRenderObservable?.remove(this.viewportShadingBeforeRenderObserver);
      this.viewportShadingBeforeRenderObserver = null;
    }
    if (this.viewportShadingAfterDrawObserver) {
      this.host.scene?.onAfterDrawPhaseObservable?.remove(this.viewportShadingAfterDrawObserver);
      this.viewportShadingAfterDrawObserver = null;
    }
    for (const mesh of Array.from(this.host.viewportShadingAppliedMeshes)) {
      if (!mesh.isDisposed()) {
        this.clearViewportShadingFromMesh(mesh);
      }
    }
    this.host.viewportShadingAppliedMeshes.clear();
    if (this.viewportWireframeOverlayRenderPassId !== null && this.host.engine?.releaseRenderPassId) {
      this.host.engine.releaseRenderPassId(this.viewportWireframeOverlayRenderPassId);
      this.viewportWireframeOverlayRenderPassId = null;
    }
    if (this.host.viewportSolidMaterial) {
      this.host.viewportSolidMaterial.dispose();
      this.host.viewportSolidMaterial = null;
    }
    if (this.host.viewportWireframeOverlayMaterial) {
      this.host.viewportWireframeOverlayMaterial.dispose();
      this.host.viewportWireframeOverlayMaterial = null;
    }
  }


  public getOrbitPivotTarget(): Vector3 {
    return this.resolveViewportRotationTarget();
  }


  private resolveViewportRotationTarget(): Vector3 {
    const collectTargetMeshes = (): AbstractMesh[] => {
      const result: AbstractMesh[] = [];
      const seen = new Set<AbstractMesh>();
      const addMesh = (mesh: AbstractMesh | null | undefined) => {
        if (!mesh || mesh.isDisposed() || !mesh.isEnabled() || seen.has(mesh)) return;
        seen.add(mesh);
        result.push(mesh);
      };

      const selectedSources: TransformNode[] =
        this.host.selectedNodes.length > 0
          ? this.host.selectedNodes
          : this.host.selectedMesh
            ? [this.host.selectedMesh]
            : [];

      for (const node of selectedSources) {
        if (!node || node.isDisposed()) continue;
        if (node instanceof AbstractMesh) {
          addMesh(node);
        }
        for (const child of node.getChildMeshes()) {
          addMesh(child);
        }
      }

      if (result.length > 0) return result;

      for (const mesh of this.host.scene.meshes) {
        if (!this.host.isEditorHelper(mesh) && mesh !== this.host.gridMesh && mesh instanceof Mesh && mesh.getTotalVertices() > 0) {
          addMesh(mesh);
        }
      }
      return result;
    };

    const targetMeshes = collectTargetMeshes();
    let min = new Vector3(Infinity, Infinity, Infinity);
    let max = new Vector3(-Infinity, -Infinity, -Infinity);
    let hasBounds = false;

    for (const mesh of targetMeshes) {
      mesh.computeWorldMatrix(true);
      const b = mesh.getBoundingInfo()?.boundingBox;
      if (!b) continue;
      const minW = b.minimumWorld;
      const maxW = b.maximumWorld;
      if (
        isFinite(minW.x) &&
        isFinite(minW.y) &&
        isFinite(minW.z) &&
        isFinite(maxW.x) &&
        isFinite(maxW.y) &&
        isFinite(maxW.z)
      ) {
        min = Vector3.Minimize(min, minW);
        max = Vector3.Maximize(max, maxW);
        hasBounds = true;
      }
    }

    if (hasBounds) {
      return min.add(max).scale(0.5);
    }

    return this.host.touchOrbitTarget.clone();
  }


  public updateViewportRotation(nowMs?: number): void {
    if (!this.host.viewportRotationActive || this.host.cameraHasNativeAutoRotation || !this.host.camera) {
      return;
    }

    const now = typeof nowMs === 'number' ? nowMs : typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (this.viewportRotationLastTime === null) {
      this.viewportRotationLastTime = now;
      this.host.camera.rotationQuaternion = null;
      this.host.camera.setTarget(this.viewportRotationTarget);
      return;
    }

    const dt = Math.min(Math.max((now - this.viewportRotationLastTime) / 1000, 0), 0.1);
    this.viewportRotationLastTime = now;
    if (dt <= 0) return;

    const offset = this.host.camera.position.subtract(this.viewportRotationTarget);
    const horizontalRadius = Math.hypot(offset.x, offset.z);
    if (horizontalRadius < 0.01) {
      return;
    }

    const deltaAngle = this.viewportRotationSpeed * dt;
    const cosA = Math.cos(deltaAngle);
    const sinA = Math.sin(deltaAngle);
    const nextX = offset.x * cosA - offset.z * sinA;
    const nextZ = offset.x * sinA + offset.z * cosA;

    this.host.camera.position.set(
      this.viewportRotationTarget.x + nextX,
      this.viewportRotationTarget.y + offset.y,
      this.viewportRotationTarget.z + nextZ
    );
    this.host.camera.rotationQuaternion = null;
    this.host.camera.setTarget(this.viewportRotationTarget);
  }


  public setClearColor(hex: string): void {
    this.host.sceneParams.clearColor = this.host.normalizeHexColor(hex, '#141820');
    this.applySceneBackground();
  }


  public setClearColorSecondary(hex: string): void {
    this.host.sceneParams.clearColorSecondary = this.host.normalizeHexColor(hex, '#263248');
    this.applySceneBackground();
  }


  public setSceneBackgroundMode(mode: SceneBackgroundMode): void {
    const valid: SceneBackgroundMode =
      mode === 'linear' || mode === 'radial' || mode === 'solid' ? mode : 'solid';
    this.host.sceneParams.sceneBackgroundMode = valid;
    this.applySceneBackground();
  }


  public applySceneBackground(): void {
    const primaryHex = this.host.normalizeHexColor(this.host.sceneParams.clearColor, '#141820');
    const secondaryHex = this.host.normalizeHexColor(this.host.sceneParams.clearColorSecondary, '#263248');
    this.host.sceneParams.clearColor = primaryHex;
    this.host.sceneParams.clearColorSecondary = secondaryHex;
    this.host.scene.clearColor = Color4.FromHexString(primaryHex + 'ff');

    const mode = this.host.sceneParams.sceneBackgroundMode;
    if (mode === 'solid') {
      if (this.host.backgroundGradientLayer) {
        this.host.backgroundGradientLayer.dispose();
        this.host.backgroundGradientLayer = null;
      }
      if (this.host.backgroundGradientTexture) {
        this.host.backgroundGradientTexture.dispose();
        this.host.backgroundGradientTexture = null;
      }
      return;
    }

    const c1 = Color3.FromHexString(primaryHex);
    const c2 = Color3.FromHexString(secondaryHex);
    const r1 = Math.round(c1.r * 255);
    const g1 = Math.round(c1.g * 255);
    const b1 = Math.round(c1.b * 255);
    const r2 = Math.round(c2.r * 255);
    const g2 = Math.round(c2.g * 255);
    const b2 = Math.round(c2.b * 255);

    let width = 1;
    let height = 256;
    let pixels: Uint8Array;

    if (mode === 'linear') {
      pixels = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) {
        // invertY=false: y=0 is bottom (v=0), y=height-1 is top (v=1); primary at top, secondary at bottom
        const t = 1 - y / (height - 1);
        const offset = y * 4;
        pixels[offset] = Math.round(r1 + (r2 - r1) * t);
        pixels[offset + 1] = Math.round(g1 + (g2 - g1) * t);
        pixels[offset + 2] = Math.round(b1 + (b2 - b1) * t);
        pixels[offset + 3] = 255;
      }
    } else {
      width = 128;
      height = 128;
      pixels = new Uint8Array(width * height * 4);
      const maxDist = Math.SQRT1_2;
      for (let y = 0; y < height; y++) {
        const dy = y / (height - 1) - 0.5;
        for (let x = 0; x < width; x++) {
          const dx = x / (width - 1) - 0.5;
          const dist = Math.min(1, Math.hypot(dx, dy) / maxDist);
          const t = dist * dist * (3 - 2 * dist);
          const offset = (y * width + x) * 4;
          pixels[offset] = Math.round(r1 + (r2 - r1) * t);
          pixels[offset + 1] = Math.round(g1 + (g2 - g1) * t);
          pixels[offset + 2] = Math.round(b1 + (b2 - b1) * t);
          pixels[offset + 3] = 255;
        }
      }
    }

    if (this.host.backgroundGradientTexture) {
      this.host.backgroundGradientTexture.dispose();
    }
    const tex = RawTexture.CreateRGBATexture(
      pixels,
      width,
      height,
      this.host.scene,
      false,
      false,
      Texture.BILINEAR_SAMPLINGMODE
    );
    tex.name = 'editor_background_gradient_tex';
    tex.wrapU = Texture.CLAMP_ADDRESSMODE;
    tex.wrapV = Texture.CLAMP_ADDRESSMODE;
    this.host.backgroundGradientTexture = tex;

    if (!this.host.backgroundGradientLayer) {
      this.host.backgroundGradientLayer = new Layer('editor_background_gradient', null, this.host.scene, true);
    }
    this.host.backgroundGradientLayer.texture = tex;
  }


  public setGridVisible(visible: boolean): void {
    this.host.sceneParams.grid = visible;
    if (this.host.gridMesh) this.host.gridMesh.setEnabled(visible);
  }


  public setGridSize(size: number): void {
    this.host.sceneParams.gridSize = size;
    if (this.host.gridMesh && !this.host.gridMesh.isDisposed()) {
      this.host.gridMesh.dispose();
    }
    this.host.gridMesh = MeshBuilder.CreateGround('editor_ground_grid', { width: size, height: size }, this.host.scene);
    this.host.gridMesh.material = this.host.gridMaterial;
    this.host.gridMesh.position.y = -0.001;
    this.host.gridMesh.isPickable = true;
    this.host.gridMesh.alphaIndex = this.host.sceneParams.gridFillTransparent ? -10 : Number.MAX_VALUE;
    this.host.gridMesh.setEnabled(this.host.sceneParams.grid);
    (this.host.gridMesh as any).metadata = { isEditorHelper: true };
  }


  public setGridLineColor(hex: string): void {
    this.host.sceneParams.gridLineColor = this.host.normalizeHexColor(hex, '#3299fd');
    this.host.applyGridAppearance();
  }


  public setGridFillColor(hex: string): void {
    this.host.sceneParams.gridFillColor = this.host.normalizeHexColor(hex, '#ffffff');
    this.host.applyGridAppearance();
  }


  public setGridFillTransparent(transparent: boolean): void {
    this.host.sceneParams.gridFillTransparent = !!transparent;
    this.host.applyGridAppearance();
  }


  public setAmbientIntensity(val: number): void {
    this.host.sceneParams.ambientLight = val;
    this.host.ambientLight.intensity = val;
  }


  public setSunIntensity(val: number): void {
    this.host.sceneParams.sunLight = val;
    this.host.sunLight.intensity = val;
  }


  public setCameraSpeed(val: number): void {
    this.host.sceneParams.cameraSpeed = val;
    this.host.camera.speed = val;
  }


  public setTranslateSnap(val: number): void {
    this.host.sceneParams.translateSnap = Math.max(0.001, Number(val) || 0.1);
    if (this.host.isSnapModifierActive) {
      this.host.updateGizmoSnapping(true);
    }
  }


  public setRotateSnap(val: number): void {
    this.host.sceneParams.rotateSnap = Math.max(0.1, Number(val) || 5);
    if (this.host.isSnapModifierActive) {
      this.host.updateGizmoSnapping(true);
    }
  }


  public setMeshSelectionColor(hex: string): void {
    this.host.sceneParams.meshSelectionColor = this.host.normalizeHexColor(hex, '#3399ff');
    this.host.applySelectionHighlights();
  }


  public setFaceSelectionColor(hex: string): void {
    this.host.sceneParams.faceSelectionColor = this.host.normalizeHexColor(hex, '#ffcc33');
    if (this.host.facetHighlightMesh && !this.host.facetHighlightMesh.isDisposed()) {
      this.host.facetHighlightMesh.color = this.host.getFaceSelectionColor3();
    }
  }


  public setVertexColor(hex: string): void {
    this.host.sceneParams.vertexColor = this.host.normalizeHexColor(hex, '#00d9ff');
    this.host.refreshVertexHandleColors();
  }


  public setVertexSelectionColor(hex: string): void {
    this.host.sceneParams.vertexSelectionColor = this.host.normalizeHexColor(hex, '#ffa61a');
    this.host.refreshVertexHandleColors();
  }


  public setVoxelToolColor(hex: string): void {
    this.host.sceneParams.voxelToolColor = this.host.normalizeHexColor(hex, '#ffd91a');
    this.host.voxelPainter?.refreshHighlightColor();
  }


  public setHighPolyHighlightThreshold(tris: number): void {
    const clamped = Math.max(0, Math.min(10000000, Math.round(Number.isFinite(tris) ? tris : 200000)));
    this.host.sceneParams.highPolyHighlightThreshold = clamped;
    this.host.applySelectionHighlights();
  }


  public setIdleRenderThrottling(enabled: boolean): void {
    this.host.sceneParams.idleRenderThrottling = Boolean(enabled);
    this.host.markRenderDirty();
  }


  public setSnapModifierActive(active: boolean): void {
    if (this.host.isSnapModifierActive === active) return;
    this.host.isSnapModifierActive = active;
    this.host.updateGizmoSnapping(active);
  }


  public updateGridForModel(radius: number): void {
    const desiredSize = Math.max(20, Math.ceil((radius * 3) / 20) * 20);
    if (desiredSize !== this.host.sceneParams.gridSize) {
      this.setGridSize(desiredSize);
    }
  }


  public getMeshTriangleCount(mesh: AbstractMesh | null | undefined): number {
    if (!mesh || mesh.isDisposed?.()) return 0;
    if (isGaussianSplatMesh(mesh)) return 0;
    if (mesh instanceof LinesMesh) return 0;
    const className = typeof mesh.getClassName === 'function' ? mesh.getClassName() : '';
    if (className === 'LinesMesh' || className === 'DashedLinesMesh') return 0;

    const idxCount = typeof mesh.getTotalIndices === 'function' ? mesh.getTotalIndices() : 0;
    const vertCount = typeof mesh.getTotalVertices === 'function' ? mesh.getTotalVertices() : 0;
    const baseTris = idxCount > 0 ? Math.floor(idxCount / 3) : Math.floor(vertCount / 3);
    if (baseTris <= 0) return 0;

    const thinCount =
      typeof (mesh as any).thinInstanceCount === 'number' ? (mesh as any).thinInstanceCount : 0;
    return thinCount > 0 ? baseTris * thinCount : baseTris;
  }


  public updateStats(): void {
    const counted = new Set<AbstractMesh>();
    let count = 0;
    let totalPolys = 0;

    for (const m of this.host.importedMeshes) {
      if (!m || m.isDisposed?.() || counted.has(m)) continue;
      counted.add(m);
      count++;
      totalPolys += this.getMeshTriangleCount(m);
    }

    // Also include live, enabled user meshes in the scene that were not pushed into
    // importedMeshes (such as InstancedMesh instances created by procedural scripts).
    if (this.host.scene && Array.isArray(this.host.scene.meshes)) {
      for (const m of this.host.scene.meshes) {
        if (
          !m ||
          counted.has(m) ||
          m.isDisposed?.() ||
          !m.isEnabled?.() ||
          this.host.isEditorHelper(m) ||
          this.host.isGizmoMesh(m)
        ) {
          continue;
        }
        const tris = this.getMeshTriangleCount(m);
        if (tris > 0 || isGaussianSplatMesh(m)) {
          counted.add(m);
          count++;
          totalPolys += tris;
        }
      }
    }

    this.host.cachedTotalScenePolys = totalPolys;
    this.host.events.onStatsUpdated?.(count, totalPolys);
  }


  /* =========================================================================
     17. SCREENSHOT CAPTURE
     ========================================================================= */

  /**
   * Returns a suggested base filename (without extension) if a model or named object is active,
   * or an empty string when no meaningful name is available.
   */
  public getSuggestedScreenshotName(): string {
    const hasSceneContent =
      this.host.importedMeshes.length > 0 ||
      this.host.groups.length > 0 ||
      (this.host.voxelPainter && this.host.voxelPainter.blocks.size > 0) ||
      (this.host.pathExtrusion && this.host.pathExtrusion.paths.length > 0);

    if (hasSceneContent) {
      const currentBase = (this.host.currentFilename || '').replace(/\.[^/.]+$/, '').trim();
      const exportName = (this.host.exportParams?.filename || '').trim();

      if (
        exportName &&
        exportName !== DEFAULT_SCENE_NAME &&
        exportName !== 'model_edited'
      ) {
        return exportName;
      }
      if (this.host.hasCustomSceneName && this.host.sceneName && this.host.sceneName !== DEFAULT_SCENE_NAME) {
        return this.host.sceneName;
      }
      if (this.host.currentFilename && this.host.currentFilename !== 'model.glb' && currentBase) {
        return currentBase;
      }
    }

    if (this.host.selectedNodes.length === 1) {
      const name = (this.host.selectedNodes[0]?.name || '').trim();
      if (name && name !== '__root__') return name;
    }

    if (this.host.selectedMesh?.name) {
      const name = this.host.selectedMesh.name.trim();
      if (name && name !== '__root__') return name;
    }

    if (this.host.currentModelRoot?.name) {
      const name = this.host.currentModelRoot.name.trim();
      if (name && name !== '__root__') return name;
    }

    if (this.host.groups.length === 1 && this.host.groups[0]?.name) {
      const name = this.host.groups[0].name.trim();
      if (name && name !== '__root__') return name;
    }

    if (this.host.importedMeshes.length === 1 && this.host.importedMeshes[0]?.name) {
      const name = this.host.importedMeshes[0].name.trim();
      if (name && name !== '__root__') return name;
    }

    return '';
  }


  private sanitizeScreenshotBaseName(rawName?: string): string {
    const stripped = (rawName || '')
      .trim()
      .replace(/\.(jpe?g|png|zip)$/i, '')
      .replace(/[\\/?%*:|"<>]/g, '_')
      .trim();
    return stripped || 'screenshot';
  }


  private computeScreenshotOrbitPivot(cam: UniversalCamera): Vector3 {
    const validMeshes = this.host.scene.meshes.filter(
      (m) =>
        !this.host.isEditorHelper(m) &&
        m !== this.host.gridMesh &&
        m instanceof Mesh &&
        m.getTotalVertices() > 0 &&
        m.isVisible &&
        m.isEnabled()
    ) as Mesh[];

    let min = new Vector3(Infinity, Infinity, Infinity);
    let max = new Vector3(-Infinity, -Infinity, -Infinity);
    let hasBounds = false;

    for (const m of validMeshes) {
      m.computeWorldMatrix(true);
      const b = m.getBoundingInfo()?.boundingBox;
      if (!b) continue;
      const minW = b.minimumWorld;
      const maxW = b.maximumWorld;
      if (
        isFinite(minW.x) &&
        isFinite(minW.y) &&
        isFinite(minW.z) &&
        isFinite(maxW.x) &&
        isFinite(maxW.y) &&
        isFinite(maxW.z)
      ) {
        min = Vector3.Minimize(min, minW);
        max = Vector3.Maximize(max, maxW);
        hasBounds = true;
      }
    }

    cam.computeWorldMatrix();
    const forward = cam.getDirection(Vector3.Forward()).normalize();

    if (hasBounds) {
      const center = min.add(max).scale(0.5);
      const toCenter = center.subtract(cam.position);
      if (Vector3.Dot(toCenter, forward) > 0.01) {
        return center;
      }
      const fallbackDist = Math.max(toCenter.length(), 4);
      return cam.position.add(forward.scale(fallbackDist));
    }

    const defaultTarget = new Vector3(0, 1, 0);
    if (Vector3.Dot(defaultTarget.subtract(cam.position), forward) > 0.01) {
      return defaultTarget;
    }
    return cam.position.add(forward.scale(6));
  }


  private decodeDataUrlToBytes(dataUrl: string): Uint8Array {
    const commaIdx = dataUrl.indexOf(',');
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }


  private captureCanvasJpegBytes(quality = 0.92): Uint8Array {
    this.host.scene.render();
    const dataUrl =
      this.host.canvas && typeof this.host.canvas.toDataURL === 'function'
        ? this.host.canvas.toDataURL('image/jpeg', quality)
        : '';
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      throw new Error('Could not capture JPEG image from the 3D viewport canvas.');
    }
    return this.decodeDataUrlToBytes(dataUrl);
  }


  /**
   * Captures one JPEG ('current') or a turntable ZIP archive ('4-directions' / '8-directions')
   * of JPEG images with the ground grid temporarily hidden.
   */
  public captureScreenshots(mode: ScreenshotMode, baseFilename?: string): ScreenshotCaptureResult {
    const baseName = this.sanitizeScreenshotBaseName(baseFilename);
    const cam = this.host.camera;

    const wasGridEnabled = this.host.gridMesh ? this.host.gridMesh.isEnabled() : this.host.sceneParams.grid;
    if (this.host.gridMesh) {
      this.host.gridMesh.setEnabled(false);
    }

    const savedPos = cam ? cam.position.clone() : Vector3.Zero();
    const savedRot = cam ? cam.rotation.clone() : Vector3.Zero();
    const savedQuat = cam && cam.rotationQuaternion ? cam.rotationQuaternion.clone() : null;

    try {
      if (mode === 'current') {
        const bytes = this.captureCanvasJpegBytes(0.92);
        const blob = new Blob([bytes as unknown as BlobPart], { type: 'image/jpeg' });
        return {
          blob,
          filename: `${baseName}.jpg`,
          count: 1,
          mode,
        };
      }

      const directionCount = mode === '8-directions' ? 8 : 4;
      const stepDeg = 360 / directionCount;
      const entries: ZipEntryInput[] = [];

      this.host.scene.render();
      const pivot = cam ? this.computeScreenshotOrbitPivot(cam) : Vector3.Zero();
      const offset = savedPos.subtract(pivot);

      for (let i = 0; i < directionCount; i++) {
        const deg = i * stepDeg;
        const angleRad = (deg * Math.PI) / 180;

        if (cam && i > 0) {
          const rotMat = Matrix.RotationY(angleRad);
          const rotatedOffset = Vector3.TransformCoordinates(offset, rotMat);
          cam.position.copyFrom(pivot.add(rotatedOffset));

          if (savedQuat) {
            cam.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), angleRad).multiply(savedQuat);
          } else {
            cam.rotationQuaternion = null;
            cam.rotation.set(savedRot.x, savedRot.y + angleRad, savedRot.z);
          }
        }

        const bytes = this.captureCanvasJpegBytes(0.92);
        const indexLabel = String(i + 1).padStart(2, '0');
        const degLabel = String(deg).padStart(3, '0');
        entries.push({
          name: `${baseName}_${indexLabel}_${degLabel}deg.jpg`,
          data: bytes,
        });
      }

      const zipBytes = createZipArchive(entries);
      const blob = new Blob([zipBytes as unknown as BlobPart], { type: 'application/zip' });
      return {
        blob,
        filename: `${baseName}.zip`,
        count: directionCount,
        mode,
      };
    } finally {
      if (cam) {
        cam.position.copyFrom(savedPos);
        cam.rotation.copyFrom(savedRot);
        cam.rotationQuaternion = savedQuat ? savedQuat.clone() : null;
      }
      if (this.host.gridMesh) {
        this.host.gridMesh.setEnabled(wasGridEnabled);
      }
      try {
        this.host.scene.render();
      } catch {
        // Ignore in headless/disposed environments
      }
    }
  }
}
