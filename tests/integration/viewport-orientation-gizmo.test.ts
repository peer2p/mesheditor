import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NullEngine, Scene, UniversalCamera, Vector3 } from '@babylonjs/core';
import { ViewportOrientationGizmo } from '../../src/components/ViewportOrientationGizmo';

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

describe('ViewportOrientationGizmo', () => {
  let engine: NullEngine;
  let scene: Scene;
  let camera: UniversalCamera;
  let container: HTMLDivElement;
  let toolbar: HTMLDivElement;
  let dockPanel: HTMLDivElement;
  let gizmo: ViewportOrientationGizmo | null = null;

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';

    container = document.createElement('div');
    container.id = 'app-container';
    container.className = 'layout-dock';
    container.getBoundingClientRect = () => makeRect(0, 0, 1280, 800);

    toolbar = document.createElement('div');
    toolbar.id = 'top-toolbar';
    toolbar.getBoundingClientRect = () => makeRect(0, 0, 1280, 48);

    dockPanel = document.createElement('div');
    dockPanel.id = 'rightSidebarHost';
    dockPanel.getBoundingClientRect = () => makeRect(928, 56, 340, 732);

    container.appendChild(toolbar);
    container.appendChild(dockPanel);
    document.body.appendChild(container);

    engine = new NullEngine();
    scene = new Scene(engine);
    camera = new UniversalCamera('testCam', new Vector3(0, 2.5, 6), scene);
    camera.setTarget(Vector3.Zero());
  });

  afterEach(() => {
    gizmo?.dispose();
    gizmo = null;
    scene.dispose();
    engine.dispose();
    document.body.innerHTML = '';
    localStorage.clear();
  });

  it('defaults to top-left next to the dock panel when no position is saved', () => {
    gizmo = new ViewportOrientationGizmo({
      container,
      scene,
      getCamera: () => camera,
      getOrbitTarget: () => Vector3.Zero(),
      getDockPanelElement: () => dockPanel,
      getTopToolbarElement: () => toolbar,
    });

    const el = container.querySelector<HTMLElement>('#viewportOrientationGizmo')!;
    expect(el).toBeTruthy();
    expect(gizmo.isVisible()).toBe(true);
    expect(el.style.display).toBe('flex');

    const left = parseInt(el.style.left, 10);
    const top = parseInt(el.style.top, 10);
    // Dock starts at x=928; gizmo width ~104 + gap 28 => left ~796
    expect(left).toBeLessThan(928);
    expect(left).toBeGreaterThan(750);
    expect(top).toBe(56); // toolbar bottom 48 + 8px gap
  });

  it('persists visibility toggle in localStorage and invokes callback', () => {
    const changes: boolean[] = [];
    gizmo = new ViewportOrientationGizmo({
      container,
      scene,
      getCamera: () => camera,
      getDockPanelElement: () => dockPanel,
      getTopToolbarElement: () => toolbar,
      onVisibilityChanged: (visible) => changes.push(visible),
    });

    expect(gizmo.toggleVisible()).toBe(false);
    expect(localStorage.getItem('mesheditor_orientation_gizmo_visible')).toBe('false');
    expect(changes).toEqual([false]);

    gizmo.dispose();

    // Recreating should restore hidden state
    gizmo = new ViewportOrientationGizmo({
      container,
      scene,
      getCamera: () => camera,
      getDockPanelElement: () => dockPanel,
      getTopToolbarElement: () => toolbar,
    });
    expect(gizmo.isVisible()).toBe(false);
    const el = container.querySelector<HTMLElement>('#viewportOrientationGizmo')!;
    expect(el.style.display).toBe('none');
  });

  it('restores relative position proportionally across container resizes', () => {
    localStorage.setItem(
      'mesheditor_orientation_gizmo_pos',
      JSON.stringify({ rx: 0.5, ry: 0.25 })
    );

    gizmo = new ViewportOrientationGizmo({
      container,
      scene,
      getCamera: () => camera,
      getDockPanelElement: () => dockPanel,
      getTopToolbarElement: () => toolbar,
    });

    const el = container.querySelector<HTMLElement>('#viewportOrientationGizmo')!;
    const leftWide = parseInt(el.style.left, 10);
    const topWide = parseInt(el.style.top, 10);

    // Shrink container to half width & smaller height
    container.getBoundingClientRect = () => makeRect(0, 0, 640, 400);
    gizmo.updatePosition();

    const leftNarrow = parseInt(el.style.left, 10);
    const topNarrow = parseInt(el.style.top, 10);

    expect(leftNarrow).toBeLessThan(leftWide);
    expect(topNarrow).toBeLessThan(topWide);
    expect(gizmo.getRelativePosition()).toEqual({ rx: 0.5, ry: 0.25 });
  });

  it('resets saved position on resetPosition()', () => {
    localStorage.setItem(
      'mesheditor_orientation_gizmo_pos',
      JSON.stringify({ rx: 0.0, ry: 1.0 })
    );

    gizmo = new ViewportOrientationGizmo({
      container,
      scene,
      getCamera: () => camera,
      getDockPanelElement: () => dockPanel,
      getTopToolbarElement: () => toolbar,
    });

    expect(gizmo.getRelativePosition()).toEqual({ rx: 0, ry: 1 });
    gizmo.resetPosition();
    expect(gizmo.getRelativePosition()).toBeNull();
    expect(localStorage.getItem('mesheditor_orientation_gizmo_pos')).toBeNull();
  });
});
