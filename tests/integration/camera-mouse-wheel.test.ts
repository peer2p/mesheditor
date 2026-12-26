import { NullEngine, Vector3 } from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MeshEditorApp } from '../../src/MeshEditorApp';

describe('Camera Mouse Wheel Navigation & Middle-Click Orbit', () => {
  let container: HTMLDivElement;
  let engine: NullEngine;
  let app: MeshEditorApp;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement('div');
    container.id = 'test-host-camera-wheel';
    document.body.appendChild(container);
    engine = new NullEngine();
    app = new MeshEditorApp({
      container,
      engine,
    });
  });

  afterEach(() => {
    app.dispose();
    container.remove();
  });

  it('moves camera forward on wheel forward (deltaY < 0) and backward on wheel backward (deltaY > 0)', () => {
    const cam = app.service.camera;
    cam.computeWorldMatrix();
    const forward = cam.getDirection(Vector3.Forward()).normalize();
    const startPos = cam.position.clone();

    const wheelForward = new WheelEvent('wheel', {
      deltaY: -100,
      cancelable: true,
      bubbles: true,
    });
    app.service.canvas.dispatchEvent(wheelForward);

    expect(wheelForward.defaultPrevented).toBe(true);
    const afterForward = cam.position.clone();
    const forwardDelta = afterForward.subtract(startPos);
    expect(Vector3.Dot(forwardDelta, forward)).toBeGreaterThan(0.1);

    const wheelBackward = new WheelEvent('wheel', {
      deltaY: 100,
      cancelable: true,
      bubbles: true,
    });
    app.service.canvas.dispatchEvent(wheelBackward);

    expect(wheelBackward.defaultPrevented).toBe(true);
    expect(cam.position.x).toBeCloseTo(startPos.x, 4);
    expect(cam.position.y).toBeCloseTo(startPos.y, 4);
    expect(cam.position.z).toBeCloseTo(startPos.z, 4);
  });

  it('ignores wheel navigation when scene interaction is locked', () => {
    const cam = app.service.camera;
    const startPos = cam.position.clone();
    app.service.isSceneInteractionLocked = true;

    const wheelEvent = new WheelEvent('wheel', {
      deltaY: -100,
      cancelable: true,
      bubbles: true,
    });
    app.service.canvas.dispatchEvent(wheelEvent);

    expect(cam.position.x).toBeCloseTo(startPos.x, 5);
    expect(cam.position.y).toBeCloseTo(startPos.y, 5);
    expect(cam.position.z).toBeCloseTo(startPos.z, 5);
  });

  it('enables middle-click (button 1) and right-click (button 2) for camera-position orbit and prevents middle-click autoscroll', () => {
    const mouseInput = app.service.camera.inputs?.attached?.mouse as any;
    expect(mouseInput).toBeTruthy();
    expect(mouseInput.buttons).toEqual([1, 2]);

    const middleDown = new MouseEvent('mousedown', {
      button: 1,
      cancelable: true,
      bubbles: true,
    });
    app.service.canvas.dispatchEvent(middleDown);
    expect(middleDown.defaultPrevented).toBe(true);

    const middleAuxClick = new MouseEvent('auxclick', {
      button: 1,
      cancelable: true,
      bubbles: true,
    });
    app.service.canvas.dispatchEvent(middleAuxClick);
    expect(middleAuxClick.defaultPrevented).toBe(true);

    // Left click mousedown should not be prevented by the middle-click guard
    const leftDown = new MouseEvent('mousedown', {
      button: 0,
      cancelable: true,
      bubbles: true,
    });
    app.service.canvas.dispatchEvent(leftDown);
    expect(leftDown.defaultPrevented).toBe(false);
  });

  it('stops listening to canvas wheel events after dispose()', () => {
    const cam = app.service.camera;
    const canvas = app.service.canvas;
    const posBeforeDispose = cam.position.clone();

    app.service.dispose();

    const wheelEvent = new WheelEvent('wheel', {
      deltaY: -100,
      cancelable: true,
      bubbles: true,
    });
    canvas.dispatchEvent(wheelEvent);

    expect(wheelEvent.defaultPrevented).toBe(false);
    expect(cam.position.z).toBeCloseTo(posBeforeDispose.z, 5);
  });
});
