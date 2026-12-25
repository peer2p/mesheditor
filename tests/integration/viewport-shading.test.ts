import { Material, MeshBuilder, NullEngine, StandardMaterial, Vector3 } from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MeshEditorApp } from '../../src/MeshEditorApp';

describe('Viewport Shading Modes & Hotkey (Shift+Z)', () => {
  let container: HTMLDivElement;
  let engine: NullEngine;
  let app: MeshEditorApp;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement('div');
    container.id = 'test-host-viewport-shading';
    document.body.appendChild(container);
    engine = new NullEngine();
    app = new MeshEditorApp({
      container,
      engine,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    app.dispose();
    container.remove();
  });

  it('renders all 4 Viewport Shading options in the View menu with Shift+Z shortcut tag', () => {
    const btnTextured = app.getElement<HTMLButtonElement>('btnShadingTextured');
    const btnSolid = app.getElement<HTMLButtonElement>('btnShadingSolid');
    const btnWireframe = app.getElement<HTMLButtonElement>('btnShadingWireframe');
    const btnOverlay = app.getElement<HTMLButtonElement>('btnShadingWireframeOverlay');

    expect(btnTextured?.closest('#menuView')).toBeTruthy();
    expect(btnSolid?.closest('#menuView')).toBeTruthy();
    expect(btnWireframe?.closest('#menuView')).toBeTruthy();
    expect(btnOverlay?.closest('#menuView')).toBeTruthy();

    expect(btnTextured?.querySelector('.btn-label')?.textContent?.trim()).toBe('Textured');
    expect(btnSolid?.querySelector('.btn-label')?.textContent?.trim()).toBe('Solid');
    expect(btnWireframe?.querySelector('.btn-label')?.textContent?.trim()).toBe('Wireframe');
    expect(btnWireframe?.querySelector('.shortcut-tag')?.textContent?.trim()).toBe('⇧Z');
    expect(btnOverlay?.querySelector('.btn-label')?.textContent?.trim()).toBe('Textured + Wireframe');

    expect(app.service.getViewportShadingMode()).toBe('textured');
    expect(btnTextured?.classList.contains('active')).toBe(true);
    expect(btnSolid?.classList.contains('active')).toBe(false);
    expect(btnWireframe?.classList.contains('active')).toBe(false);
    expect(btnOverlay?.classList.contains('active')).toBe(false);
  });

  it('applies non-destructive shading overrides across all 4 modes while preserving per-mesh materials and wireframe flags', () => {
    const box = app.service.createPrimitive({ shape: 'Box', name: 'TestBox' });
    const sphere = app.service.createPrimitive({ shape: 'Sphere', name: 'TestSphere' });
    const origBoxMat = box.material;
    const origSphereMat = sphere.material;

    // Enable individual wireframe on sphere only
    app.service.setMeshWireframe(sphere, true);
    expect(app.service.isMeshWireframe(box)).toBe(false);
    expect(app.service.isMeshWireframe(sphere)).toBe(true);

    const undoCountBefore = app.service.undoStack.length;
    app.service.markDocumentClean();

    // 1. Switch to Wireframe via View menu
    app.getElement<HTMLButtonElement>('btnShadingWireframe')!.click();
    expect(app.service.getViewportShadingMode()).toBe('wireframe');
    expect(box.overrideRenderingFillMode).toBe(Material.WireFrameFillMode);
    expect(sphere.overrideRenderingFillMode).toBe(Material.WireFrameFillMode);
    // Editor helper (ground grid) is untouched
    expect(app.service.gridMesh.overrideRenderingFillMode).toBeNull();
    // Original materials & per-mesh wireframe flags are untouched
    expect(box.material).toBe(origBoxMat);
    expect(sphere.material).toBe(origSphereMat);
    expect(app.service.isMeshWireframe(box)).toBe(false);
    expect(app.service.isMeshWireframe(sphere)).toBe(true);
    // Non-destructive: no Undo action, scene stays clean
    expect(app.service.undoStack.length).toBe(undoCountBefore);
    expect(app.service.isSceneDirty()).toBe(false);

    // 2. Switch to Solid via View menu
    app.getElement<HTMLButtonElement>('btnShadingSolid')!.click();
    expect(app.service.getViewportShadingMode()).toBe('solid');
    const mainPassId = app.service.camera.renderPassId;
    const solidMat = box.getMaterialForRenderPass(mainPassId);
    expect(solidMat).toBeInstanceOf(StandardMaterial);
    expect(solidMat?.name).toBe('editor_viewport_solid_mat');
    expect(solidMat?.doNotSerialize).toBe(true);
    expect(sphere.getMaterialForRenderPass(mainPassId)).toBe(solidMat);
    expect(app.service.gridMesh.getMaterialForRenderPass(mainPassId)).toBeUndefined();
    expect(box.overrideRenderingFillMode).toBeNull();
    // mesh.material itself is untouched
    expect(box.material).toBe(origBoxMat);
    expect(sphere.material).toBe(origSphereMat);

    // 3. Switch to Textured + Wireframe (Overlay) via View menu
    app.getElement<HTMLButtonElement>('btnShadingWireframeOverlay')!.click();
    expect(app.service.getViewportShadingMode()).toBe('wireframe_overlay');
    expect(box.overrideRenderingFillMode).toBeNull();
    expect(box.getMaterialForRenderPass(mainPassId)).toBeUndefined();
    // Rendering a frame runs the overlay pass cleanly and restores camera renderPassId
    expect(() => app.service.scene.render()).not.toThrow();
    expect(app.service.engine.currentRenderPassId).toBe(mainPassId);

    // 4. Switch back to Textured via View menu
    app.getElement<HTMLButtonElement>('btnShadingTextured')!.click();
    expect(app.service.getViewportShadingMode()).toBe('textured');
    expect(box.overrideRenderingFillMode).toBeNull();
    expect(sphere.overrideRenderingFillMode).toBeNull();
    expect(box.getMaterialForRenderPass(mainPassId)).toBeUndefined();
    expect(sphere.getMaterialForRenderPass(mainPassId)).toBeUndefined();
    // Individual wireframe flag on sphere is still intact
    expect(app.service.isMeshWireframe(box)).toBe(false);
    expect(app.service.isMeshWireframe(sphere)).toBe(true);
    expect(app.service.undoStack.length).toBe(undoCountBefore);
    expect(app.service.isSceneDirty()).toBe(false);
  });

  it('automatically applies active shading to newly created meshes while excluding helpers and LinesMesh', () => {
    app.setViewportShadingMode('wireframe', { silent: true });

    const newMesh = app.service.createPrimitive({ shape: 'Cylinder', name: 'NewCyl' });
    expect(newMesh.overrideRenderingFillMode).toBe(Material.WireFrameFillMode);

    // LinesMesh should never get wireframe override
    const lines = MeshBuilder.CreateLines('test_lines', { points: [Vector3.Zero(), Vector3.Up()] }, app.service.scene);
    expect(lines.overrideRenderingFillMode).toBeNull();

    // Raw Babylon mesh added outside createPrimitive gets shading on next render frame
    const rawMesh = MeshBuilder.CreateBox('raw_added_mesh', { size: 1 }, app.service.scene);

    // Helper mesh tagged right after creation should stay excluded on next render frame
    const helper = MeshBuilder.CreateBox('custom_gizmo_helper', { size: 0.2 }, app.service.scene);
    helper.metadata = { isEditorHelper: true };
    app.service.scene.render();
    expect(rawMesh.overrideRenderingFillMode).toBe(Material.WireFrameFillMode);
    expect(helper.overrideRenderingFillMode).toBeNull();
  });

  it('toggles between Wireframe and the previous non-wireframe shading mode via Shift+Z without colliding with Cmd+Shift+Z', () => {
    const btnWireframe = app.getElement<HTMLButtonElement>('btnShadingWireframe')!;
    const btnSolid = app.getElement<HTMLButtonElement>('btnShadingSolid')!;

    // Default Textured -> Shift+Z -> Wireframe -> Shift+Z -> Textured
    const shiftZ1 = new KeyboardEvent('keydown', { key: 'Z', shiftKey: true, cancelable: true, bubbles: true });
    window.dispatchEvent(shiftZ1);
    expect(shiftZ1.defaultPrevented).toBe(true);
    expect(app.service.getViewportShadingMode()).toBe('wireframe');
    expect(btnWireframe.classList.contains('active')).toBe(true);

    const shiftZ2 = new KeyboardEvent('keydown', { key: 'Z', shiftKey: true, cancelable: true, bubbles: true });
    window.dispatchEvent(shiftZ2);
    expect(app.service.getViewportShadingMode()).toBe('textured');
    expect(btnWireframe.classList.contains('active')).toBe(false);

    // Solid -> Shift+Z -> Wireframe -> Shift+Z -> restores Solid
    btnSolid.click();
    expect(app.service.getViewportShadingMode()).toBe('solid');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Z', shiftKey: true, cancelable: true, bubbles: true }));
    expect(app.service.getViewportShadingMode()).toBe('wireframe');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Z', shiftKey: true, cancelable: true, bubbles: true }));
    expect(app.service.getViewportShadingMode()).toBe('solid');

    // Cmd+Shift+Z should trigger Redo, NOT toggle wireframe
    const redoSpy = vi.spyOn(app.service, 'redo');
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Z', shiftKey: true, metaKey: true, cancelable: true, bubbles: true })
    );
    expect(redoSpy).toHaveBeenCalledTimes(1);
    expect(app.service.getViewportShadingMode()).toBe('solid');
  });

  it('does not stop auto-rotate camera when toggling wireframe with Shift+Z', () => {
    (app.service.camera as any).useAutoRotationBehavior = true;
    expect(app.service.isViewportRotationActive()).toBe(true);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Z', shiftKey: true, cancelable: true, bubbles: true }));
    expect(app.service.getViewportShadingMode()).toBe('wireframe');
    expect(app.service.isViewportRotationActive()).toBe(true);
  });

  it('emits onViewportShadingModeChanged event and suspends/restores overrides cleanly around GLB export', async () => {
    const observed: string[] = [];
    app.service.events.onViewportShadingModeChanged = (mode) => observed.push(mode);

    const mesh = app.service.createPrimitive({ shape: 'Box', name: 'ExportBox' });
    app.setViewportShadingMode('solid', { silent: true });
    expect(observed).toEqual(['solid']);

    const mainPassId = app.service.camera.renderPassId;
    expect(mesh.getMaterialForRenderPass(mainPassId)).toBeDefined();

    // Verify GLB export succeeds and restores solid shading afterwards
    const blob = await app.service.exportToGLBBlob('test_shading_export');
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.size).toBeGreaterThan(0);
    expect(app.service.getViewportShadingMode()).toBe('solid');
    expect(mesh.getMaterialForRenderPass(mainPassId)?.name).toBe('editor_viewport_solid_mat');
  });
});
