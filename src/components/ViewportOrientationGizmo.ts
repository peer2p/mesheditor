import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { Scene } from '@babylonjs/core/scene';

export interface RelativePosition {
  rx: number;
  ry: number;
}

export interface ViewportOrientationGizmoOptions {
  /** Host container in which the gizmo is positioned (typically `#app-container`). */
  container: HTMLElement;
  /** Babylon.js scene used to subscribe to render updates and handedness. */
  scene: Scene;
  /** Returns the active Babylon.js camera to track and control. */
  getCamera: () => Camera | null | undefined;
  /** Returns the 3D orbit pivot point used when snapping or orbiting via the gizmo. */
  getOrbitTarget?: () => Vector3;
  /** Optional element reference for the right dock panel (used for default placement). */
  getDockPanelElement?: () => HTMLElement | null;
  /** Optional element reference for the top toolbar (used to keep gizmo below it). */
  getTopToolbarElement?: () => HTMLElement | null;
  /** Optional callback invoked when visibility changes. */
  onVisibilityChanged?: (visible: boolean) => void;
  /** localStorage key for relative position persistence. */
  positionStorageKey?: string;
  /** localStorage key for visibility persistence. */
  visibilityStorageKey?: string;
  /** Diameter of the circular canvas in CSS pixels. Defaults to 96. */
  size?: number;
  /** Default visibility when nothing is stored in localStorage. Defaults to true. */
  defaultVisible?: boolean;
}

interface AxisDef {
  id: 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';
  label: string;
  dir: Vector3;
  positive: boolean;
  color: string;
  negativeFill: string;
}

interface ProjectedAxis {
  axis: AxisDef;
  sx: number;
  sy: number;
  depth: number;
  radius: number;
}

const DEFAULT_POSITION_STORAGE_KEY = 'mesheditor_orientation_gizmo_pos';
const DEFAULT_VISIBILITY_STORAGE_KEY = 'mesheditor_orientation_gizmo_visible';
const MARGIN_PX = 12;
const DOCK_GAP_PX = 28; // Leaves clearance for the 16px dock drawer toggle tab
const SNAP_ANIMATION_MS = 220;
const ORBIT_DRAG_THRESHOLD_PX = 4;

const AXES: readonly AxisDef[] = [
  { id: 'px', label: 'X', dir: new Vector3(1, 0, 0), positive: true, color: '#e5484d', negativeFill: 'rgba(229, 72, 77, 0.28)' },
  { id: 'nx', label: '-X', dir: new Vector3(-1, 0, 0), positive: false, color: '#e5484d', negativeFill: 'rgba(229, 72, 77, 0.28)' },
  { id: 'py', label: 'Y', dir: new Vector3(0, 1, 0), positive: true, color: '#7cc42c', negativeFill: 'rgba(124, 196, 44, 0.28)' },
  { id: 'ny', label: '-Y', dir: new Vector3(0, -1, 0), positive: false, color: '#7cc42c', negativeFill: 'rgba(124, 196, 44, 0.28)' },
  { id: 'pz', label: 'Z', dir: new Vector3(0, 0, 1), positive: true, color: '#3b82f6', negativeFill: 'rgba(59, 130, 246, 0.28)' },
  { id: 'nz', label: '-Z', dir: new Vector3(0, 0, -1), positive: false, color: '#3b82f6', negativeFill: 'rgba(59, 130, 246, 0.28)' },
];

/**
 * Blender-style interactive 3D Viewport Orientation Gizmo component for Babylon.js.
 *
 * Features:
 * - Renders projected +/-X, +/-Y, +/-Z axes synced with the active Babylon.js camera.
 * - Click an axis circle to smoothly snap the camera to that orthographic direction
 *   (clicking an already aligned axis flips to the opposite side).
 * - Drag directly on the gizmo canvas to orbit the camera around the scene/selection pivot.
 * - Drag the top grip handle to reposition freely;
 *   double-click the grip handle to reset to the default position left of the dock panel.
 * - Persists relative position `(rx, ry)` and visibility in `localStorage`.
 */
export class ViewportOrientationGizmo {
  private readonly container: HTMLElement;
  private readonly scene: Scene;
  private readonly getCamera: () => Camera | null | undefined;
  private readonly getOrbitTarget: () => Vector3;
  private readonly getDockPanelElement?: () => HTMLElement | null;
  private readonly getTopToolbarElement?: () => HTMLElement | null;
  private readonly onVisibilityChanged?: (visible: boolean) => void;
  private readonly positionStorageKey: string;
  private readonly visibilityStorageKey: string;
  private readonly size: number;

  private rootEl: HTMLDivElement;
  private dragHandleEl: HTMLDivElement;
  private canvasEl: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;

  private visible: boolean = true;
  private savedRelativePos: RelativePosition | null = null;
  private projectedAxes: ProjectedAxis[] = [];
  private hoveredAxisId: AxisDef['id'] | null = null;
  private isCanvasHovered: boolean = false;

  // Orbit drag state (dragging on the canvas)
  private isOrbitPointerDown: boolean = false;
  private isOrbitDragging: boolean = false;
  private orbitPointerId: number | null = null;
  private orbitStartX: number = 0;
  private orbitStartY: number = 0;
  private orbitLastX: number = 0;
  private orbitLastY: number = 0;
  private orbitPivot: Vector3 = Vector3.Zero();

  // Widget reposition drag state (dragging the grip handle or Alt+drag)
  private isMovingWidget: boolean = false;
  private movePointerId: number | null = null;
  private moveOffsetX: number = 0;
  private moveOffsetY: number = 0;
  private currentLeftPx: number = 0;
  private currentTopPx: number = 0;

  // Smooth camera snap animation
  private snapRafId: number | null = null;

  // Render subscription & observers
  private afterRenderObserver: any = null;
  private resizeObserver: ResizeObserver | null = null;
  private isDisposed: boolean = false;
  private readonly lastViewRot = new Float32Array(9);
  private hasLastViewRot: boolean = false;
  private lastHoveredAxisId: AxisDef['id'] | null = null;
  private lastCanvasHovered: boolean = false;
  private readonly tmpVec = new Vector3();
  private readonly fontPositive: string;
  private readonly fontNegative: string;
  private activeDragBounds: ReturnType<ViewportOrientationGizmo['getMovementBounds']> | null = null;
  private windowDragListenersAttached: boolean = false;

  constructor(options: ViewportOrientationGizmoOptions) {
    this.container = options.container;
    this.scene = options.scene;
    this.getCamera = options.getCamera;
    this.getOrbitTarget = options.getOrbitTarget || (() => Vector3.Zero());
    this.getDockPanelElement = options.getDockPanelElement;
    this.getTopToolbarElement = options.getTopToolbarElement;
    this.onVisibilityChanged = options.onVisibilityChanged;
    this.positionStorageKey = options.positionStorageKey || DEFAULT_POSITION_STORAGE_KEY;
    this.visibilityStorageKey = options.visibilityStorageKey || DEFAULT_VISIBILITY_STORAGE_KEY;
    this.size = Math.max(64, Math.round(options.size ?? 96));
    this.fontPositive = `700 ${Math.round(this.size * 0.125)}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    this.fontNegative = `700 ${Math.round(this.size * 0.105)}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    this.projectedAxes = AXES.map((axis) => ({
      axis,
      sx: 0,
      sy: 0,
      depth: 0,
      radius: 0,
    }));

    this.visible = this.loadVisibility(options.defaultVisible ?? true);
    this.savedRelativePos = this.loadRelativePosition();

    // Build DOM
    this.rootEl = document.createElement('div');
    this.rootEl.id = 'viewportOrientationGizmo';
    this.rootEl.className = 'viewport-orientation-gizmo';
    this.rootEl.setAttribute('role', 'region');
    this.rootEl.setAttribute('aria-label', 'Viewport Orientation Gizmo');

    this.dragHandleEl = document.createElement('div');
    this.dragHandleEl.className = 'viewport-gizmo-drag-handle';
    this.dragHandleEl.title = 'Drag to reposition orientation gizmo (double-click to reset)';
    this.dragHandleEl.setAttribute('aria-label', 'Drag to reposition orientation gizmo');
    this.dragHandleEl.innerHTML =
      '<span class="viewport-gizmo-grip-dots" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span><span></span></span>';

    this.canvasEl = document.createElement('canvas');
    this.canvasEl.className = 'viewport-gizmo-canvas';
    this.canvasEl.width = this.size;
    this.canvasEl.height = this.size;
    this.canvasEl.style.width = `${this.size}px`;
    this.canvasEl.style.height = `${this.size}px`;
    this.canvasEl.title = 'Click an axis to align view, drag to orbit';
    this.ctx = this.canvasEl.getContext('2d');

    this.rootEl.appendChild(this.dragHandleEl);
    this.rootEl.appendChild(this.canvasEl);
    this.container.appendChild(this.rootEl);

    this.configureCanvasDpi();
    this.bindEvents();
    this.applyVisibilityState(false);
    this.updatePosition();
    this.render(true);

    // Subscribe to Babylon after-render loop so we read the already-computed view matrix with zero extra work
    if (this.scene?.onAfterRenderObservable) {
      this.afterRenderObserver = this.scene.onAfterRenderObservable.add(() => {
        if (!this.isDisposed && this.visible) {
          this.render(false);
        }
      });
    }

    // Reposition smoothly on container or window resize
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (!this.isDisposed) {
          this.updatePosition();
        }
      });
      this.resizeObserver.observe(this.container);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.handleWindowResize);
    }
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public setVisible(visible: boolean, save: boolean = true): void {
    const next = Boolean(visible);
    if (this.visible === next && !save) return;
    this.visible = next;
    if (save) {
      this.saveVisibility(this.visible);
    }
    this.applyVisibilityState(true);
    if (this.visible) {
      this.updatePosition();
      this.render(true);
    }
  }

  public toggleVisible(): boolean {
    this.setVisible(!this.visible, true);
    return this.visible;
  }

  public resetPosition(): void {
    this.savedRelativePos = null;
    try {
      localStorage.removeItem(this.positionStorageKey);
    } catch {
      // Ignore storage access errors
    }
    this.updatePosition();
  }

  public getRelativePosition(): RelativePosition | null {
    return this.savedRelativePos ? { ...this.savedRelativePos } : null;
  }

  /**
   * Recomputes and applies the widget's pixel coordinates inside the container.
   * Uses the saved relative `(rx, ry)` position if present, otherwise places the
   * widget at the default top position immediately left of the right dock panel.
   */
  public updatePosition(): void {
    if (this.isDisposed) return;

    const bounds = this.getMovementBounds();
    let left: number;
    let top: number;

    if (this.savedRelativePos) {
      left = bounds.minX + this.savedRelativePos.rx * (bounds.maxX - bounds.minX);
      top = bounds.minY + this.savedRelativePos.ry * (bounds.maxY - bounds.minY);
    } else {
      const def = this.computeDefaultPosition(bounds);
      left = def.left;
      top = def.top;
    }

    this.applyPixelPosition(left, top, bounds);
  }

  public dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;

    this.cancelSnapAnimation();

    if (this.afterRenderObserver && this.scene?.onAfterRenderObservable) {
      this.scene.onAfterRenderObservable.remove(this.afterRenderObserver);
      this.afterRenderObserver = null;
    }

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    this.detachWindowDragListeners();
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.handleWindowResize);
    }

    this.rootEl.removeEventListener('contextmenu', this.handleContextMenu);
    this.dragHandleEl.removeEventListener('pointerdown', this.handleMovePointerDown);
    this.dragHandleEl.removeEventListener('dblclick', this.handleResetDoubleClick);
    this.canvasEl.removeEventListener('pointerdown', this.handleCanvasPointerDown);
    this.canvasEl.removeEventListener('pointermove', this.handleCanvasPointerMove);
    this.canvasEl.removeEventListener('pointerleave', this.handleCanvasPointerLeave);

    this.rootEl.remove();
  }

  private applyVisibilityState(notify: boolean): void {
    this.rootEl.style.display = this.visible ? 'flex' : 'none';
    this.rootEl.setAttribute('aria-hidden', String(!this.visible));
    if (notify) {
      this.onVisibilityChanged?.(this.visible);
    }
  }

  private configureCanvasDpi(): void {
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    this.canvasEl.width = Math.round(this.size * dpr);
    this.canvasEl.height = Math.round(this.size * dpr);
    if (this.ctx) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  private getWidgetDimensions(): { width: number; height: number } {
    const rect = this.rootEl.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : this.size + 8;
    const height = rect.height > 0 ? rect.height : this.size + 22;
    return { width, height };
  }

  private getMovementBounds(): {
    containerRect: DOMRect;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    widgetWidth: number;
    widgetHeight: number;
  } {
    const containerRect = this.container.getBoundingClientRect();
    const containerW = containerRect.width || (typeof window !== 'undefined' ? window.innerWidth : 1024);
    const containerH = containerRect.height || (typeof window !== 'undefined' ? window.innerHeight : 768);
    const { width: widgetWidth, height: widgetHeight } = this.getWidgetDimensions();

    let topInset = 56;
    const toolbar = this.getTopToolbarElement?.();
    if (toolbar) {
      const tbRect = toolbar.getBoundingClientRect();
      if (tbRect.height > 0) {
        topInset = Math.max(0, tbRect.bottom - containerRect.top);
      }
    }

    const minX = MARGIN_PX;
    const maxX = Math.max(minX, containerW - widgetWidth - MARGIN_PX);
    const minY = topInset + 8;
    const maxY = Math.max(minY, containerH - widgetHeight - MARGIN_PX);

    return { containerRect, minX, maxX, minY, maxY, widgetWidth, widgetHeight };
  }

  private computeDefaultPosition(bounds: ReturnType<ViewportOrientationGizmo['getMovementBounds']>): {
    left: number;
    top: number;
  } {
    const top = bounds.minY;
    const dockEl = this.getDockPanelElement?.();

    if (dockEl && typeof window !== 'undefined') {
      const isCollapsed =
        this.container.classList.contains('stackpanel-drawer-collapsed') ||
        document.body.classList.contains('stackpanel-drawer-collapsed');
      const isFloatingLayout =
        this.container.classList.contains('layout-floating') ||
        document.body.classList.contains('layout-floating');

      if (!isCollapsed && !isFloatingLayout) {
        const style = window.getComputedStyle(dockEl);
        const dockRect = dockEl.getBoundingClientRect();
        const isDockVisible = style.display !== 'none' && style.visibility !== 'hidden' && dockRect.width > 40;
        if (isDockVisible) {
          const dockLeftInContainer = dockRect.left - bounds.containerRect.left;
          const preferredLeft = dockLeftInContainer - bounds.widgetWidth - DOCK_GAP_PX;
          return { left: preferredLeft, top };
        }
      }
    }

    // Fallback when dock is collapsed or in floating layout: top-right corner
    return { left: bounds.maxX, top };
  }

  private applyPixelPosition(
    left: number,
    top: number,
    bounds: ReturnType<ViewportOrientationGizmo['getMovementBounds']>
  ): void {
    const clampedLeft = Math.round(Math.min(Math.max(left, bounds.minX), bounds.maxX));
    const clampedTop = Math.round(Math.min(Math.max(top, bounds.minY), bounds.maxY));
    this.currentLeftPx = clampedLeft;
    this.currentTopPx = clampedTop;
    this.rootEl.style.left = `${clampedLeft}px`;
    this.rootEl.style.top = `${clampedTop}px`;
  }

  private saveCurrentRelativePosition(): void {
    const bounds = this.getMovementBounds();
    const spanX = bounds.maxX - bounds.minX;
    const spanY = bounds.maxY - bounds.minY;
    const rx = spanX > 0 ? Math.min(1, Math.max(0, (this.currentLeftPx - bounds.minX) / spanX)) : 0;
    const ry = spanY > 0 ? Math.min(1, Math.max(0, (this.currentTopPx - bounds.minY) / spanY)) : 0;

    this.savedRelativePos = {
      rx: Math.round(rx * 10000) / 10000,
      ry: Math.round(ry * 10000) / 10000,
    };

    try {
      localStorage.setItem(this.positionStorageKey, JSON.stringify(this.savedRelativePos));
    } catch {
      // Ignore storage errors
    }
  }

  private loadRelativePosition(): RelativePosition | null {
    try {
      const raw = localStorage.getItem(this.positionStorageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed.rx === 'number' &&
        typeof parsed.ry === 'number' &&
        Number.isFinite(parsed.rx) &&
        Number.isFinite(parsed.ry)
      ) {
        return {
          rx: Math.min(1, Math.max(0, parsed.rx)),
          ry: Math.min(1, Math.max(0, parsed.ry)),
        };
      }
    } catch {
      // Ignore malformed or restricted storage
    }
    return null;
  }

  private loadVisibility(fallback: boolean): boolean {
    try {
      const raw = localStorage.getItem(this.visibilityStorageKey);
      if (raw === 'false') return false;
      if (raw === 'true') return true;
    } catch {
      // Ignore storage errors
    }
    return fallback;
  }

  private saveVisibility(visible: boolean): void {
    try {
      localStorage.setItem(this.visibilityStorageKey, String(visible));
    } catch {
      // Ignore storage errors
    }
  }

  private bindEvents(): void {
    this.rootEl.addEventListener('contextmenu', this.handleContextMenu);
    this.dragHandleEl.addEventListener('pointerdown', this.handleMovePointerDown);
    this.dragHandleEl.addEventListener('dblclick', this.handleResetDoubleClick);
    this.canvasEl.addEventListener('pointerdown', this.handleCanvasPointerDown);
    this.canvasEl.addEventListener('pointermove', this.handleCanvasPointerMove);
    this.canvasEl.addEventListener('pointerleave', this.handleCanvasPointerLeave);
  }

  private attachWindowDragListeners(): void {
    if (this.windowDragListenersAttached || typeof window === 'undefined') return;
    this.windowDragListenersAttached = true;
    window.addEventListener('pointermove', this.handleWindowPointerMove);
    window.addEventListener('pointerup', this.handleWindowPointerUp);
    window.addEventListener('pointercancel', this.handleWindowPointerUp);
  }

  private detachWindowDragListeners(): void {
    if (!this.windowDragListenersAttached || typeof window === 'undefined') return;
    this.windowDragListenersAttached = false;
    window.removeEventListener('pointermove', this.handleWindowPointerMove);
    window.removeEventListener('pointerup', this.handleWindowPointerUp);
    window.removeEventListener('pointercancel', this.handleWindowPointerUp);
  }

  private readonly handleWindowResize = (): void => {
    this.configureCanvasDpi();
    this.updatePosition();
    this.render(true);
  };

  private readonly handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
  };

  private readonly handleResetDoubleClick = (e: MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.resetPosition();
  };

  private readonly handleMovePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    this.startWidgetMove(e);
  };

  private startWidgetMove(e: PointerEvent): void {
    const rootRect = this.rootEl.getBoundingClientRect();
    this.activeDragBounds = this.getMovementBounds();
    this.isMovingWidget = true;
    this.movePointerId = e.pointerId;
    this.moveOffsetX = e.clientX - rootRect.left;
    this.moveOffsetY = e.clientY - rootRect.top;
    this.rootEl.classList.add('is-dragging-position');
    this.attachWindowDragListeners();
  }

  private readonly handleCanvasPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    this.cancelSnapAnimation();
    this.isOrbitPointerDown = true;
    this.isOrbitDragging = false;
    this.orbitPointerId = e.pointerId;
    this.orbitStartX = e.clientX;
    this.orbitStartY = e.clientY;
    this.orbitLastX = e.clientX;
    this.orbitLastY = e.clientY;
    this.orbitPivot = this.getOrbitTarget().clone();
    this.updateHoveredAxisFromEvent(e);
    this.attachWindowDragListeners();
  };

  private readonly handleCanvasPointerMove = (e: PointerEvent): void => {
    this.isCanvasHovered = true;
    if (!this.isOrbitDragging && !this.isMovingWidget) {
      const prev = this.hoveredAxisId;
      this.updateHoveredAxisFromEvent(e);
      if (prev !== this.hoveredAxisId) {
        this.render(true);
      }
    }
  };

  private readonly handleCanvasPointerLeave = (): void => {
    this.isCanvasHovered = false;
    if (this.hoveredAxisId !== null) {
      this.hoveredAxisId = null;
      this.render(true);
    }
  };

  private readonly handleWindowPointerMove = (e: PointerEvent): void => {
    if (this.isMovingWidget && e.pointerId === this.movePointerId) {
      const bounds = this.activeDragBounds || this.getMovementBounds();
      const nextLeft = e.clientX - bounds.containerRect.left - this.moveOffsetX;
      const nextTop = e.clientY - bounds.containerRect.top - this.moveOffsetY;
      this.applyPixelPosition(nextLeft, nextTop, bounds);
      return;
    }

    if (this.isOrbitPointerDown && e.pointerId === this.orbitPointerId) {
      const totalDist = Math.hypot(e.clientX - this.orbitStartX, e.clientY - this.orbitStartY);
      if (!this.isOrbitDragging && totalDist >= ORBIT_DRAG_THRESHOLD_PX) {
        this.isOrbitDragging = true;
        this.rootEl.classList.add('is-orbiting');
      }
      if (this.isOrbitDragging) {
        const dx = e.clientX - this.orbitLastX;
        const dy = e.clientY - this.orbitLastY;
        this.orbitLastX = e.clientX;
        this.orbitLastY = e.clientY;
        this.orbitCameraByDelta(dx, dy);
      }
    }
  };

  private readonly handleWindowPointerUp = (e: PointerEvent): void => {
    if (this.isMovingWidget && e.pointerId === this.movePointerId) {
      this.isMovingWidget = false;
      this.movePointerId = null;
      this.activeDragBounds = null;
      this.rootEl.classList.remove('is-dragging-position');
      this.detachWindowDragListeners();
      this.saveCurrentRelativePosition();
      return;
    }

    if (this.isOrbitPointerDown && e.pointerId === this.orbitPointerId) {
      const wasDragging = this.isOrbitDragging;
      this.isOrbitPointerDown = false;
      this.isOrbitDragging = false;
      this.orbitPointerId = null;
      this.rootEl.classList.remove('is-orbiting');
      this.detachWindowDragListeners();

      if (!wasDragging) {
        this.updateHoveredAxisFromEvent(e);
        if (this.hoveredAxisId) {
          const hit = AXES.find((a) => a.id === this.hoveredAxisId);
          if (hit) {
            this.snapCameraToAxis(hit);
          }
        }
      }
    }
  };

  private updateHoveredAxisFromEvent(e: PointerEvent): void {
    const rect = this.canvasEl.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    // Iterate top-most (front) first
    let found: AxisDef['id'] | null = null;
    for (let i = this.projectedAxes.length - 1; i >= 0; i--) {
      const item = this.projectedAxes[i];
      const dist = Math.hypot(x - item.sx, y - item.sy);
      if (dist <= item.radius + 3) {
        found = item.axis.id;
        break;
      }
    }
    this.hoveredAxisId = found;
    this.canvasEl.style.cursor = found ? 'pointer' : 'grab';
  }

  private orbitCameraByDelta(dx: number, dy: number): void {
    const camera = this.getCamera() as any;
    if (!camera || !camera.position) return;

    const pivot = this.orbitPivot;
    const offset = camera.position.subtract(pivot);
    const radius = Math.max(offset.length(), 0.25);

    const sensitivity = 0.011;
    let theta = Math.atan2(offset.x, offset.z);
    let phi = Math.acos(Math.min(1, Math.max(-1, offset.y / radius)));

    const handednessSign = this.scene?.useRightHandedSystem ? -1 : 1;
    theta += dx * sensitivity * handednessSign;
    phi = Math.min(Math.PI - 0.03, Math.max(0.03, phi - dy * sensitivity));

    const sinPhi = Math.sin(phi);
    const nextPos = new Vector3(
      pivot.x + radius * sinPhi * Math.sin(theta),
      pivot.y + radius * Math.cos(phi),
      pivot.z + radius * sinPhi * Math.cos(theta)
    );

    camera.position.copyFrom(nextPos);
    if ('rotationQuaternion' in camera) {
      camera.rotationQuaternion = null;
    }
    if (typeof camera.setTarget === 'function') {
      camera.setTarget(pivot);
    }
  }

  private snapCameraToAxis(axis: AxisDef): void {
    const camera = this.getCamera() as any;
    if (!camera || !camera.position) return;

    const pivot = this.getOrbitTarget().clone();
    const startOffset = camera.position.subtract(pivot);
    const radius = Math.max(startOffset.length(), 2.0);
    const startDir = startOffset.length() > 0.0001 ? startOffset.normalize() : new Vector3(0, 0, 1);

    // If camera is already aligned with the clicked axis, flip to the opposite side (Blender behavior)
    let targetDir = axis.dir.clone();
    if (Vector3.Dot(startDir, targetDir) > 0.992) {
      targetDir = targetDir.scale(-1);
    }

    // Avoid gimbal lock when looking straight down +Y or up -Y
    if (Math.abs(targetDir.y) > 0.999) {
      targetDir = new Vector3(0, targetDir.y, 0.0015).normalize();
    }

    this.cancelSnapAnimation();

    const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const step = (now: number) => {
      if (this.isDisposed) return;
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / SNAP_ANIMATION_MS);
      const eased = 1 - Math.pow(1 - t, 3);

      // Interpolate direction on unit sphere for smooth orbit arc
      let dir = Vector3.Lerp(startDir, targetDir, eased);
      if (dir.lengthSquared() < 1e-6) {
        // 180-degree opposite flip: detour through a perpendicular axis
        const perp = Math.abs(startDir.y) < 0.9 ? Vector3.Up() : Vector3.Right();
        const mid = Vector3.Cross(startDir, perp).normalize();
        dir = eased < 0.5 ? Vector3.Lerp(startDir, mid, eased * 2) : Vector3.Lerp(mid, targetDir, (eased - 0.5) * 2);
      }
      dir.normalize();

      const nextPos = pivot.add(dir.scale(radius));
      camera.position.copyFrom(nextPos);
      if ('rotationQuaternion' in camera) {
        camera.rotationQuaternion = null;
      }
      if (typeof camera.setTarget === 'function') {
        camera.setTarget(pivot);
      }

      this.render(true);

      if (t < 1 && typeof requestAnimationFrame === 'function') {
        this.snapRafId = requestAnimationFrame(step);
      } else {
        this.snapRafId = null;
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      this.snapRafId = requestAnimationFrame(step);
    } else {
      const nextPos = pivot.add(targetDir.scale(radius));
      camera.position.copyFrom(nextPos);
      if ('rotationQuaternion' in camera) {
        camera.rotationQuaternion = null;
      }
      if (typeof camera.setTarget === 'function') {
        camera.setTarget(pivot);
      }
      this.render(true);
    }
  }

  private cancelSnapAnimation(): void {
    if (this.snapRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.snapRafId);
      this.snapRafId = null;
    }
  }

  private render(force: boolean): void {
    const ctx = this.ctx;
    const camera = this.getCamera();
    if (!ctx || !camera) return;

    const viewMatrix = camera.getViewMatrix();
    const m = viewMatrix.m;

    // Zero-allocation dirty check against cached 3x3 view rotation & hover state
    if (
      !force &&
      this.hasLastViewRot &&
      this.lastHoveredAxisId === this.hoveredAxisId &&
      this.lastCanvasHovered === this.isCanvasHovered &&
      Math.abs(this.lastViewRot[0] - m[0]) < 1e-4 &&
      Math.abs(this.lastViewRot[1] - m[1]) < 1e-4 &&
      Math.abs(this.lastViewRot[2] - m[2]) < 1e-4 &&
      Math.abs(this.lastViewRot[3] - m[4]) < 1e-4 &&
      Math.abs(this.lastViewRot[4] - m[5]) < 1e-4 &&
      Math.abs(this.lastViewRot[5] - m[6]) < 1e-4 &&
      Math.abs(this.lastViewRot[6] - m[8]) < 1e-4 &&
      Math.abs(this.lastViewRot[7] - m[9]) < 1e-4 &&
      Math.abs(this.lastViewRot[8] - m[10]) < 1e-4
    ) {
      return;
    }

    this.lastViewRot[0] = m[0];
    this.lastViewRot[1] = m[1];
    this.lastViewRot[2] = m[2];
    this.lastViewRot[3] = m[4];
    this.lastViewRot[4] = m[5];
    this.lastViewRot[5] = m[6];
    this.lastViewRot[6] = m[8];
    this.lastViewRot[7] = m[9];
    this.lastViewRot[8] = m[10];
    this.hasLastViewRot = true;
    this.lastHoveredAxisId = this.hoveredAxisId;
    this.lastCanvasHovered = this.isCanvasHovered;

    const size = this.size;
    const cx = size * 0.5;
    const cy = size * 0.5;
    const armRadius = size * 0.32;
    const posBaseRadius = size * 0.115;
    const negBaseRadius = size * 0.095;
    const rightHanded = Boolean(this.scene?.useRightHandedSystem);
    const tmp = this.tmpVec;

    // Update pre-allocated projected axis slots without heap allocations
    for (let i = 0; i < AXES.length; i++) {
      const slot = this.projectedAxes[i];
      const axis = AXES[i];
      Vector3.TransformNormalToRef(axis.dir, viewMatrix, tmp);
      const depth = rightHanded ? tmp.z : -tmp.z;
      slot.axis = axis;
      slot.sx = cx + tmp.x * armRadius;
      slot.sy = cy - tmp.y * armRadius;
      slot.depth = depth;
      slot.radius = (axis.positive ? posBaseRadius : negBaseRadius) + depth * 0.9;
    }

    // Back-to-front painter's sort (in-place on 6-element array)
    this.projectedAxes.sort((a, b) => a.depth - b.depth);

    ctx.clearRect(0, 0, size, size);

    // Subtle Blender-like circular hover backdrop
    if (this.isCanvasHovered || this.isOrbitDragging) {
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.46, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fill();
    }

    ctx.lineCap = 'round';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < this.projectedAxes.length; i++) {
      const item = this.projectedAxes[i];
      const { axis, sx, sy, depth, radius } = item;
      const isHovered = this.hoveredAxisId === axis.id;
      const depthAlpha = depth < -0.15 ? 0.65 : 1.0;

      // Connecting axis arm line from center to circle
      ctx.globalAlpha = isHovered ? 1 : axis.positive ? depthAlpha : depthAlpha * 0.85;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(sx, sy);
      ctx.strokeStyle = axis.color;
      ctx.lineWidth = axis.positive ? 2.4 : 1.9;
      ctx.stroke();

      // Axis endpoint circle
      ctx.globalAlpha = isHovered ? 1 : depthAlpha;
      ctx.beginPath();
      ctx.arc(sx, sy, isHovered ? radius + 1.2 : radius, 0, Math.PI * 2);

      if (axis.positive) {
        ctx.fillStyle = axis.color;
        ctx.fill();
        if (isHovered) {
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
        }
      } else {
        ctx.fillStyle = isHovered ? axis.color : axis.negativeFill;
        ctx.fill();
        ctx.lineWidth = isHovered ? 1.8 : 1.6;
        ctx.strokeStyle = isHovered ? '#ffffff' : axis.color;
        ctx.stroke();
      }

      // Label inside circle (always on positive axes, on hover for negative axes)
      if (axis.positive || isHovered) {
        ctx.fillStyle = '#0d1117';
        ctx.font = axis.positive ? this.fontPositive : this.fontNegative;
        ctx.fillText(axis.label, sx, sy + 0.5);
      }
    }

    ctx.globalAlpha = 1;
  }
}
