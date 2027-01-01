import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Engine, GizmoAnchorPoint, MeshBuilder, NullEngine, Vector3 } from '@babylonjs/core';
import {
  evaluateNumericExpression,
  MeshVector3InputElement,
  registerVector3ControlElement,
  Vector3Control,
} from '../../src/components/Vector3Control';
import { MeshEditorApp } from '../../src/MeshEditorApp';
import { MeshEditorService } from '../../src/MeshEditorService';

describe('Vector3Control Component & Mesh Properties Pivot Integration', () => {
  describe('1. evaluateNumericExpression', () => {
    it('evaluates basic arithmetic, precedence, parentheses, constants, and percentages', () => {
      expect(evaluateNumericExpression('1.5 + 0.25')).toBeCloseTo(1.75);
      expect(evaluateNumericExpression('90 / 2')).toBeCloseTo(45);
      expect(evaluateNumericExpression('2 + 3 * 4')).toBeCloseTo(14);
      expect(evaluateNumericExpression('(2 + 3) * 4')).toBeCloseTo(20);
      expect(evaluateNumericExpression('-3.5 + 1.5')).toBeCloseTo(-2);
      expect(evaluateNumericExpression('2 ^ 3')).toBeCloseTo(8);
      expect(evaluateNumericExpression('50%')).toBeCloseTo(0.5);
      expect(evaluateNumericExpression('pi')).toBeCloseTo(Math.PI);
      expect(evaluateNumericExpression('tau / 2')).toBeCloseTo(Math.PI);
      expect(evaluateNumericExpression('1,25')).toBeCloseTo(1.25);
      expect(evaluateNumericExpression('45°')).toBeCloseTo(45);
    });

    it('evaluates relative shorthand expressions against the current value', () => {
      expect(evaluateNumericExpression('+=0.5', 2)).toBeCloseTo(2.5);
      expect(evaluateNumericExpression('-=1.25', 2)).toBeCloseTo(0.75);
      expect(evaluateNumericExpression('*=3', 1.5)).toBeCloseTo(4.5);
      expect(evaluateNumericExpression('/=2', 10)).toBeCloseTo(5);
    });

    it('rejects invalid expressions and division by zero', () => {
      expect(evaluateNumericExpression('')).toBeNull();
      expect(evaluateNumericExpression('abc')).toBeNull();
      expect(evaluateNumericExpression('10 / 0')).toBeNull();
      expect(evaluateNumericExpression('/=0', 5)).toBeNull();
      expect(evaluateNumericExpression('(1 + 2')).toBeNull();
    });
  });

  describe('2. Vector3Control standalone behavior', () => {
    let host: HTMLDivElement;

    beforeEach(() => {
      host = document.createElement('div');
      document.body.appendChild(host);
    });

    afterEach(() => {
      host.remove();
    });

    it('renders inputs, evaluates math expressions on Enter, and reverts on Escape', () => {
      const onChange = vi.fn();
      const onCommit = vi.fn();
      const ctrl = new Vector3Control({
        label: 'Position',
        value: { x: 1, y: 2, z: 3 },
        onChange,
        onCommit,
      });
      host.appendChild(ctrl.element);

      const inputX = ctrl.getInputElement('x');
      expect(inputX.value).toBe('1');

      inputX.focus();
      inputX.value = '1.5 + 2.5';
      inputX.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

      expect(ctrl.getValue()).toEqual({ x: 4, y: 2, z: 3 });
      expect(inputX.value).toBe('4');
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onCommit).toHaveBeenCalledTimes(1);

      // Typing garbage and hitting Escape restores prior value without committing
      inputX.value = '999';
      inputX.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(ctrl.getValue().x).toBe(4);
      expect(inputX.value).toBe('4');
      expect(onCommit).toHaveBeenCalledTimes(1);

      ctrl.destroy();
    });

    it('supports ArrowUp/ArrowDown stepping with Shift (fine) and Ctrl (coarse) modifiers', () => {
      const ctrl = new Vector3Control({
        value: { x: 0, y: 0, z: 0 },
        step: 1,
        fineStep: 0.1,
        coarseStep: 15,
        precision: 2,
      });
      host.appendChild(ctrl.element);

      const inputY = ctrl.getInputElement('y');
      inputY.focus();

      inputY.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      expect(ctrl.getValue().y).toBeCloseTo(1);

      inputY.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true, bubbles: true }));
      expect(ctrl.getValue().y).toBeCloseTo(1.1);

      inputY.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', ctrlKey: true, bubbles: true }));
      expect(ctrl.getValue().y).toBeCloseTo(-13.9);

      ctrl.destroy();
    });

    it('supports pointer scrubbing on axis badges, Escape cancel, and double-click axis reset', () => {
      const onCommit = vi.fn();
      const ctrl = new Vector3Control({
        value: { x: 2, y: 5, z: 0 },
        defaultValue: { x: 0, y: 0, z: 0 },
        step: 0.5,
        dragPixelsPerStep: 4,
        onCommit,
      });
      host.appendChild(ctrl.element);

      const handleX = ctrl.getHandleElement('x');
      handleX.dispatchEvent(new MouseEvent('pointerdown', { button: 0, clientX: 100, bubbles: true }));
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 116, bubbles: true }));
      // dx = 16px / 4px = 4 steps * 0.5 = +2 => 2 + 2 = 4
      expect(ctrl.getValue().x).toBeCloseTo(4);
      expect(ctrl.isDragging()).toBe(true);

      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 116, bubbles: true }));
      expect(ctrl.isDragging()).toBe(false);
      expect(onCommit).toHaveBeenCalledTimes(1);

      // Start another scrub and cancel with Escape
      handleX.dispatchEvent(new MouseEvent('pointerdown', { button: 0, clientX: 100, bubbles: true }));
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 120, bubbles: true }));
      expect(ctrl.getValue().x).toBeCloseTo(6.5);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(ctrl.getValue().x).toBeCloseTo(4);
      expect(ctrl.isDragging()).toBe(false);
      expect(onCommit).toHaveBeenCalledTimes(1);

      // Double-click X handle resets only X (leaves Y untouched)
      handleX.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      expect(ctrl.getValue()).toEqual({ x: 0, y: 5, z: 0 });
      expect(onCommit).toHaveBeenCalledTimes(2);

      // Reset button resets full vector
      const resetBtn = ctrl.element.querySelector('[data-vec3-reset]') as HTMLButtonElement;
      expect(resetBtn.disabled).toBe(false);
      resetBtn.click();
      expect(ctrl.getValue()).toEqual({ x: 0, y: 0, z: 0 });
      expect(resetBtn.disabled).toBe(true);

      ctrl.destroy();
    });

    it('supports proportional axis locking (for Scale) and equal axis locking', () => {
      const scaleCtrl = new Vector3Control({
        value: { x: 1, y: 2, z: 4 },
        defaultValue: { x: 1, y: 1, z: 1 },
        linkable: true,
        linked: true,
        linkMode: 'proportional',
      });
      host.appendChild(scaleCtrl.element);

      const inputX = scaleCtrl.getInputElement('x');
      inputX.focus();
      inputX.value = '2';
      inputX.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

      expect(scaleCtrl.getValue()).toEqual({ x: 2, y: 4, z: 8 });
      scaleCtrl.destroy();

      const equalCtrl = new Vector3Control({
        value: { x: 1, y: 2, z: 3 },
        linkable: true,
        linked: true,
        linkMode: 'equal',
      });
      host.appendChild(equalCtrl.element);
      const eqY = equalCtrl.getInputElement('y');
      eqY.focus();
      eqY.value = '5';
      eqY.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(equalCtrl.getValue()).toEqual({ x: 5, y: 5, z: 5 });
      equalCtrl.destroy();
    });

    it('works as the <mesh-vector3-input> custom element with input/change events', () => {
      registerVector3ControlElement();
      const el = document.createElement('mesh-vector3-input') as MeshVector3InputElement;
      el.setAttribute('label', 'Offset');
      el.setAttribute('value', '1, 2, 3');
      el.setAttribute('default-value', '0, 0, 0');
      host.appendChild(el);

      expect(el.vectorValue).toEqual({ x: 1, y: 2, z: 3 });

      const onInput = vi.fn();
      const onChange = vi.fn();
      el.addEventListener('input', onInput);
      el.addEventListener('change', onChange);

      const inputZ = el.controller!.getInputElement('z');
      inputZ.focus();
      inputZ.value = '7.5';
      inputZ.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

      expect(el.vectorValue).toEqual({ x: 1, y: 2, z: 7.5 });
      expect(el.value).toBe('1,2,7.5');
      expect(onInput).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledTimes(1);

      el.formResetCallback();
      expect(el.vectorValue).toEqual({ x: 0, y: 0, z: 0 });
    });
  });

  describe('3. Mesh Properties Integration & Pivot Point Editing', () => {
    let engine: Engine;
    let service: MeshEditorService;
    let app: MeshEditorApp;
    let container: HTMLDivElement;

    beforeEach(() => {
      engine = new NullEngine({
        renderWidth: 800,
        renderHeight: 600,
        textureSize: 256,
        deterministicLockstep: false,
        lockstepMaxSteps: 4,
      });

      container = document.createElement('div');
      container.id = 'test-container';
      document.body.appendChild(container);

      app = new MeshEditorApp({
        container,
        engine,
        layoutMode: 'floating',
      });
      service = app.service;
    });

    afterEach(() => {
      app.dispose();
      engine.dispose();
      container.remove();
    });

    it('renders Position, Rotation, Scale, and Pivot Vector3Controls in Mesh Properties and edits transforms with Undo/Redo', () => {
      const box = MeshBuilder.CreateBox('TestBox', { size: 2 }, service.scene);
      box.position.set(1, 2, 3);
      service.importedMeshes.push(box);
      service.selectMesh(box);

      const controls = app.inspectorGui.meshVectorControls!;
      expect(controls).not.toBeNull();
      expect(controls.position.getValue()).toEqual({ x: 1, y: 2, z: 3 });
      expect(controls.scale.getValue()).toEqual({ x: 1, y: 1, z: 1 });
      expect(controls.pivot.getValue()).toEqual({ x: 0, y: 0, z: 0 });

      // Edit Position X via input
      const posX = controls.position.getInputElement('x');
      posX.focus();
      posX.value = '4 + 1';
      posX.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(box.position.x).toBeCloseTo(5);

      service.undo();
      expect(box.position.x).toBeCloseTo(1);
      service.redo();
      expect(box.position.x).toBeCloseTo(5);

      // Link Scale axes and scale proportionally
      controls.scale.setLinked(true);
      const scaleX = controls.scale.getInputElement('x');
      scaleX.focus();
      scaleX.value = '2.5';
      scaleX.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(box.scaling.x).toBeCloseTo(2.5);
      expect(box.scaling.y).toBeCloseTo(2.5);
      expect(box.scaling.z).toBeCloseTo(2.5);
    });

    it('edits Pivot Point, preserves world vertex positions on rotated/scaled meshes, anchors gizmo at pivot, and supports Undo/Redo', () => {
      const box = MeshBuilder.CreateBox('PivotBox', { size: 2 }, service.scene);
      box.position.set(2, 1, 0);
      box.rotation.set(0, Math.PI / 4, 0);
      box.scaling.set(1.5, 2, 1);
      box.computeWorldMatrix(true);
      service.importedMeshes.push(box);
      service.selectMesh(box);

      // Gizmo should anchor at Pivot
      expect(service.gizmoManager.gizmos.positionGizmo?.anchorPoint).toBe(GizmoAnchorPoint.Pivot);

      // Capture world position of a corner vertex before changing pivot
      const localCorner = new Vector3(1, 1, 1);
      const cornerWorldBefore = Vector3.TransformCoordinates(localCorner, box.getWorldMatrix());

      // Edit Pivot Y to -1 via Mesh Properties Vector3Control
      const pivotControl = app.inspectorGui.meshVectorControls!.pivot;
      const pivotY = pivotControl.getInputElement('y');
      pivotY.focus();
      pivotY.value = '-1';
      pivotY.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

      expect(box.getPivotPoint().y).toBeCloseTo(-1);
      expect(app.inspectorGui.meshParams.pivotY).toBeCloseTo(-1);

      // World corner must remain stationary despite rotation & non-uniform scaling
      box.computeWorldMatrix(true);
      const cornerWorldAfter = Vector3.TransformCoordinates(localCorner, box.getWorldMatrix());
      expect(Vector3.Distance(cornerWorldBefore, cornerWorldAfter)).toBeLessThan(1e-4);

      // Undo restores both pivot and position
      service.undo();
      expect(box.getPivotPoint().y).toBeCloseTo(0);
      expect(box.position.x).toBeCloseTo(2);
      expect(box.position.y).toBeCloseTo(1);
      expect(box.position.z).toBeCloseTo(0);

      // Redo reapplies pivot cleanly
      service.redo();
      expect(box.getPivotPoint().y).toBeCloseTo(-1);
      const cornerWorldRedo = Vector3.TransformCoordinates(localCorner, box.getWorldMatrix());
      expect(Vector3.Distance(cornerWorldBefore, cornerWorldRedo)).toBeLessThan(1e-4);
    });

    it('supports Bottom-Center pivot quick action and Center Pivot reset with Undo/Redo', () => {
      const box = MeshBuilder.CreateBox('PropBox', { width: 2, height: 4, depth: 2 }, service.scene);
      box.position.set(0, 2, 0);
      box.computeWorldMatrix(true);
      service.importedMeshes.push(box);
      service.selectMesh(box);

      const bottomBtn = container.querySelector('#meshPropPivot [data-vec3-action="bottom-center"]') as HTMLButtonElement;
      expect(bottomBtn).not.toBeNull();
      bottomBtn.click();

      // Box height is 4 centered at local 0 => bottom-center local pivot is (0, -2, 0)
      expect(box.getPivotPoint().x).toBeCloseTo(0);
      expect(box.getPivotPoint().y).toBeCloseTo(-2);
      expect(box.getPivotPoint().z).toBeCloseTo(0);
      expect(app.inspectorGui.meshVectorControls!.pivot.getValue().y).toBeCloseTo(-2);

      // Center Pivot should clear non-zero pivot offset back to (0, 0, 0)
      service.centerSelectedPivot();
      expect(box.getPivotPoint().length()).toBeLessThan(1e-5);

      // Undo restores the (-2) pivot
      service.undo();
      expect(box.getPivotPoint().y).toBeCloseTo(-2);

      // Undo again restores original (0, 0, 0) pivot
      service.undo();
      expect(box.getPivotPoint().y).toBeCloseTo(0);
    });

    it('disables Mesh Properties Vector3Controls when no single object is selected', () => {
      const controls = app.inspectorGui.meshVectorControls!;
      service.selectNodes([]);
      app.inspectorGui.updateMeshGUI();

      expect(controls.position.isDisabled()).toBe(true);
      expect(controls.rotation.isDisabled()).toBe(true);
      expect(controls.scale.isDisabled()).toBe(true);
      expect(controls.pivot.isDisabled()).toBe(true);
    });

    it('renders Snap to Ground and Bake Transform in the Actions menu and triggers them', () => {
      const box = MeshBuilder.CreateBox('ActionBox', { size: 2 }, service.scene);
      box.position.set(2, 5, 0);
      box.computeWorldMatrix(true);
      service.importedMeshes.push(box);
      service.selectMesh(box);

      const btnSnap = container.querySelector('#btnSnapToGround') as HTMLButtonElement;
      const btnBake = container.querySelector('#btnBakeTransform') as HTMLButtonElement;
      expect(btnSnap).not.toBeNull();
      expect(btnBake).not.toBeNull();

      // Snap to Ground drops a 2-unit box so its bottom sits at Y = 0 (center at Y = 1)
      btnSnap.click();
      expect(box.position.y).toBeCloseTo(1);

      // Bake Transform bakes position (2, 1, 0) into vertices and resets transform to (0, 0, 0)
      btnBake.click();
      expect(box.position.x).toBeCloseTo(0);
      expect(box.position.y).toBeCloseTo(0);
      expect(box.position.z).toBeCloseTo(0);
    });
  });
});
