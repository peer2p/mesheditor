import {
  AbstractMesh,
  Animation,
  AnimationGroup,
  Quaternion,
  Vector3,
} from '@babylonjs/core';
import type { MeshEditorService } from '../MeshEditorService';
import { EasingType, evaluateEasing, isValidEasing } from './EasingFunctions';

export type KeyframeLoopMode = 'loop' | 'pingpong' | 'once';

export type MotionPresetId =
  | 'spin'
  | 'hover'
  | 'bounce'
  | 'pulse'
  | 'pendulum'
  | 'lid_open'
  | 'shake'
  | 'orbit_bob';

export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface TransformKeyframe {
  /** Timestamp in seconds (>= 0) */
  time: number;
  /** Local position */
  position: Vec3Tuple;
  /** Local Euler rotation in degrees */
  rotationDeg: Vec3Tuple;
  /** Local scaling */
  scaling: Vec3Tuple;
  /** Easing applied on the segment starting from this keyframe to the next */
  easing: EasingType;
}

export interface MeshAnimationTrack {
  meshName: string;
  keyframes: TransformKeyframe[];
}

export interface KeyframeClip {
  id: string;
  name: string;
  duration: number;
  fps: number;
  loopMode: KeyframeLoopMode;
  tracks: MeshAnimationTrack[];
}

export interface MotionPresetInfo {
  id: MotionPresetId;
  label: string;
  icon: string;
  description: string;
  defaultDuration: number;
}

export const MOTION_PRESETS: readonly MotionPresetInfo[] = [
  {
    id: 'spin',
    label: 'Turntable Spin',
    icon: 'rotate-cw',
    description: 'Smooth 360° Y-axis rotation loop.',
    defaultDuration: 2.5,
  },
  {
    id: 'hover',
    label: 'Floating Hover',
    icon: 'wind',
    description: 'Gentle vertical levitation with subtle tilt.',
    defaultDuration: 2.0,
  },
  {
    id: 'bounce',
    label: 'Bouncy Jump',
    icon: 'arrow-up-circle',
    description: 'Playful jump with squash-and-stretch and bounce landing.',
    defaultDuration: 1.4,
  },
  {
    id: 'pulse',
    label: 'Heartbeat Pulse',
    icon: 'activity',
    description: 'Rhythmic elastic scale pulse.',
    defaultDuration: 1.2,
  },
  {
    id: 'pendulum',
    label: 'Pendulum Swing',
    icon: 'move-horizontal',
    description: 'Smooth Z-axis swinging arc.',
    defaultDuration: 2.0,
  },
  {
    id: 'lid_open',
    label: 'Door / Lid Open',
    icon: 'door-open',
    description: 'Opens 100° with a slight overshoot and settles.',
    defaultDuration: 1.2,
  },
  {
    id: 'shake',
    label: 'Impact Shake',
    icon: 'zap',
    description: 'Quick energetic wobble and settle.',
    defaultDuration: 0.7,
  },
  {
    id: 'orbit_bob',
    label: 'Collectible Coin',
    icon: 'sparkles',
    description: 'Continuous spin combined with gentle floating bob.',
    defaultDuration: 2.4,
  },
];

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function getMeshRotationDeg(mesh: AbstractMesh): Vec3Tuple {
  if (mesh.rotationQuaternion) {
    const euler = mesh.rotationQuaternion.toEulerAngles();
    return {
      x: round3(euler.x * RAD_TO_DEG),
      y: round3(euler.y * RAD_TO_DEG),
      z: round3(euler.z * RAD_TO_DEG),
    };
  }
  return {
    x: round3(mesh.rotation.x * RAD_TO_DEG),
    y: round3(mesh.rotation.y * RAD_TO_DEG),
    z: round3(mesh.rotation.z * RAD_TO_DEG),
  };
}

function applyMeshTransform(
  mesh: AbstractMesh,
  pos: Vec3Tuple,
  rotDeg: Vec3Tuple,
  scale: Vec3Tuple
): void {
  mesh.position.set(pos.x, pos.y, pos.z);
  const rx = rotDeg.x * DEG_TO_RAD;
  const ry = rotDeg.y * DEG_TO_RAD;
  const rz = rotDeg.z * DEG_TO_RAD;
  if (mesh.rotationQuaternion) {
    Quaternion.RotationYawPitchRollToRef(ry, rx, rz, mesh.rotationQuaternion);
  } else {
    mesh.rotation.set(rx, ry, rz);
  }
  mesh.scaling.set(scale.x, scale.y, scale.z);
}

/**
 * Evaluates a single track at a given time (seconds), applying per-segment easing.
 */
export function evaluateTrackAtTime(
  track: MeshAnimationTrack,
  timeSec: number
): { position: Vec3Tuple; rotationDeg: Vec3Tuple; scaling: Vec3Tuple } | null {
  const kfs = track.keyframes;
  if (kfs.length === 0) return null;
  if (kfs.length === 1 || timeSec <= kfs[0].time) {
    return {
      position: { ...kfs[0].position },
      rotationDeg: { ...kfs[0].rotationDeg },
      scaling: { ...kfs[0].scaling },
    };
  }
  const last = kfs[kfs.length - 1];
  if (timeSec >= last.time) {
    return {
      position: { ...last.position },
      rotationDeg: { ...last.rotationDeg },
      scaling: { ...last.scaling },
    };
  }

  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (timeSec >= a.time && timeSec <= b.time) {
      const span = Math.max(1e-6, b.time - a.time);
      const localT = (timeSec - a.time) / span;
      const easedT = evaluateEasing(a.easing || 'easeInOut', localT);
      return {
        position: {
          x: lerp(a.position.x, b.position.x, easedT),
          y: lerp(a.position.y, b.position.y, easedT),
          z: lerp(a.position.z, b.position.z, easedT),
        },
        rotationDeg: {
          x: lerp(a.rotationDeg.x, b.rotationDeg.x, easedT),
          y: lerp(a.rotationDeg.y, b.rotationDeg.y, easedT),
          z: lerp(a.rotationDeg.z, b.rotationDeg.z, easedT),
        },
        scaling: {
          x: lerp(a.scaling.x, b.scaling.x, easedT),
          y: lerp(a.scaling.y, b.scaling.y, easedT),
          z: lerp(a.scaling.z, b.scaling.z, easedT),
        },
      };
    }
  }

  return {
    position: { ...last.position },
    rotationDeg: { ...last.rotationDeg },
    scaling: { ...last.scaling },
  };
}

/**
 * Manages transform keyframe clips, real-time timeline scrubbing/playback,
 * motion presets, and baking to native Babylon.js AnimationGroups for GLB export.
 */
export class KeyframeAnimationService {
  public clips: KeyframeClip[] = [];
  public activeClipId: string | null = null;
  public currentTime = 0;
  public isPlaying = false;
  public autoKey = false;
  public selectedEasing: EasingType = 'easeInOut';
  public selectedKeyframeTime: number | null = null;
  public playbackSpeed = 1.0;

  private playbackObserver: any = null;
  private lastTickMs = 0;
  private pingPongDir = 1;
  private onChangeListeners: Array<() => void> = [];
  private onTickListeners: Array<() => void> = [];

  constructor(private readonly service: MeshEditorService) {
    this.ensureDefaultClip();
  }

  public onChange(listener: () => void): () => void {
    this.onChangeListeners.push(listener);
    return () => {
      const idx = this.onChangeListeners.indexOf(listener);
      if (idx !== -1) this.onChangeListeners.splice(idx, 1);
    };
  }

  /** Lightweight per-frame playhead listener (avoids DOM rebuilds during playback). */
  public onTick(listener: () => void): () => void {
    this.onTickListeners.push(listener);
    return () => {
      const idx = this.onTickListeners.indexOf(listener);
      if (idx !== -1) this.onTickListeners.splice(idx, 1);
    };
  }

  private emitTick(): void {
    for (const fn of this.onTickListeners) {
      try {
        fn();
      } catch {
        // Ignore listener errors
      }
    }
  }

  private emitChange(): void {
    for (const fn of this.onChangeListeners) {
      try {
        fn();
      } catch {
        // Ignore listener errors
      }
    }
  }

  public ensureDefaultClip(): KeyframeClip {
    if (this.clips.length === 0) {
      const clip: KeyframeClip = {
        id: `kf_${Date.now()}`,
        name: 'MeshMotion_1',
        duration: 2.0,
        fps: 30,
        loopMode: 'loop',
        tracks: [],
      };
      this.clips.push(clip);
      this.activeClipId = clip.id;
      return clip;
    }
    if (!this.activeClipId || !this.clips.some((c) => c.id === this.activeClipId)) {
      this.activeClipId = this.clips[0].id;
    }
    return this.getActiveClip()!;
  }

  public getActiveClip(): KeyframeClip | null {
    if (!this.activeClipId) return this.clips[0] || null;
    return this.clips.find((c) => c.id === this.activeClipId) || this.clips[0] || null;
  }

  public createClip(
    name?: string,
    duration = 2.0,
    loopMode: KeyframeLoopMode = 'loop',
    fps = 30
  ): KeyframeClip {
    const baseName = (name || `MeshMotion_${this.clips.length + 1}`).trim();
    const clip: KeyframeClip = {
      id: `kf_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      name: baseName,
      duration: Math.max(0.2, Math.min(60, duration)),
      fps: Math.max(10, Math.min(60, Math.round(fps))),
      loopMode,
      tracks: [],
    };
    this.clips.push(clip);
    this.activeClipId = clip.id;
    this.currentTime = 0;
    this.selectedKeyframeTime = null;
    this.emitChange();
    return clip;
  }

  public selectClip(clipId: string): KeyframeClip | null {
    const found = this.clips.find((c) => c.id === clipId) || null;
    if (!found) return null;
    this.stop();
    this.activeClipId = found.id;
    this.currentTime = 0;
    this.selectedKeyframeTime = null;
    this.evaluateAtTime(0);
    this.emitChange();
    return found;
  }

  public deleteClip(clipId: string): boolean {
    const idx = this.clips.findIndex((c) => c.id === clipId);
    if (idx === -1) return false;
    const removed = this.clips[idx];
    this.stop();
    // Dispose matching scene AnimationGroup if any
    const existingGroup = this.service.scene.animationGroups.find(
      (ag) => ag.name === removed.name
    );
    if (existingGroup) {
      existingGroup.dispose();
      this.service.loadAnimationsFromScene();
    }
    this.clips.splice(idx, 1);
    this.ensureDefaultClip();
    this.currentTime = 0;
    this.emitChange();
    return true;
  }

  public updateActiveClipSettings(settings: {
    name?: string;
    duration?: number;
    loopMode?: KeyframeLoopMode;
    fps?: number;
  }): void {
    const clip = this.getActiveClip();
    if (!clip) return;
    if (typeof settings.name === 'string' && settings.name.trim()) {
      clip.name = settings.name.trim();
    }
    if (typeof settings.duration === 'number' && Number.isFinite(settings.duration)) {
      clip.duration = Math.max(0.2, Math.min(60, round3(settings.duration)));
      if (this.currentTime > clip.duration) {
        this.currentTime = clip.duration;
      }
    }
    if (settings.loopMode) {
      clip.loopMode = settings.loopMode;
    }
    if (typeof settings.fps === 'number' && Number.isFinite(settings.fps)) {
      clip.fps = Math.max(10, Math.min(60, Math.round(settings.fps)));
    }
    this.emitChange();
  }

  /**
   * Captures the current transform of a mesh (or currently selected meshes) at timeSec.
   */
  public captureKeyframe(
    meshes?: AbstractMesh[],
    timeSec?: number,
    easing?: EasingType
  ): number {
    const clip = this.ensureDefaultClip();
    const selectedFromNodes = (this.service.selectedNodes || []).filter(
      (n): n is AbstractMesh => n instanceof AbstractMesh && !n.isDisposed()
    );
    const targets =
      meshes && meshes.length > 0
        ? meshes
        : selectedFromNodes.length > 0
          ? selectedFromNodes
          : this.service.selectedMesh
            ? [this.service.selectedMesh]
            : [];

    if (targets.length === 0) return 0;

    const t = round3(Math.max(0, Math.min(clip.duration, timeSec ?? this.currentTime)));
    const ease: EasingType = easing && isValidEasing(easing) ? easing : this.selectedEasing;
    let capturedCount = 0;

    for (const mesh of targets) {
      if (!mesh || mesh.isDisposed()) continue;
      let track = clip.tracks.find((tr) => tr.meshName === mesh.name);
      if (!track) {
        track = { meshName: mesh.name, keyframes: [] };
        clip.tracks.push(track);
      }

      const kf: TransformKeyframe = {
        time: t,
        position: {
          x: round3(mesh.position.x),
          y: round3(mesh.position.y),
          z: round3(mesh.position.z),
        },
        rotationDeg: getMeshRotationDeg(mesh),
        scaling: {
          x: round3(mesh.scaling.x),
          y: round3(mesh.scaling.y),
          z: round3(mesh.scaling.z),
        },
        easing: ease,
      };

      const existingIdx = track.keyframes.findIndex((k) => Math.abs(k.time - t) < 0.015);
      if (existingIdx !== -1) {
        track.keyframes[existingIdx] = kf;
      } else {
        track.keyframes.push(kf);
        track.keyframes.sort((a, b) => a.time - b.time);
      }
      capturedCount++;
    }

    this.selectedKeyframeTime = t;
    this.bakeClipToAnimationGroup(clip, false);
    this.emitChange();
    return capturedCount;
  }

  /**
   * Sets an explicit keyframe for a named mesh (used by presets, AI, and programmatic tools).
   */
  public setMeshKeyframe(
    meshName: string,
    kf: TransformKeyframe,
    clipOverride?: KeyframeClip
  ): void {
    const clip = clipOverride || this.ensureDefaultClip();
    let track = clip.tracks.find((tr) => tr.meshName === meshName);
    if (!track) {
      track = { meshName, keyframes: [] };
      clip.tracks.push(track);
    }

    const clean: TransformKeyframe = {
      time: round3(Math.max(0, kf.time)),
      position: {
        x: round3(kf.position.x),
        y: round3(kf.position.y),
        z: round3(kf.position.z),
      },
      rotationDeg: {
        x: round3(kf.rotationDeg.x),
        y: round3(kf.rotationDeg.y),
        z: round3(kf.rotationDeg.z),
      },
      scaling: {
        x: round3(kf.scaling.x),
        y: round3(kf.scaling.y),
        z: round3(kf.scaling.z),
      },
      easing: isValidEasing(kf.easing) ? kf.easing : 'easeInOut',
    };

    if (clean.time > clip.duration) {
      clip.duration = clean.time;
    }

    const existingIdx = track.keyframes.findIndex((k) => Math.abs(k.time - clean.time) < 0.015);
    if (existingIdx !== -1) {
      track.keyframes[existingIdx] = clean;
    } else {
      track.keyframes.push(clean);
      track.keyframes.sort((a, b) => a.time - b.time);
    }
  }

  public deleteKeyframeAt(timeSec: number, meshName?: string): boolean {
    const clip = this.getActiveClip();
    if (!clip) return false;
    let removedAny = false;

    for (const track of clip.tracks) {
      if (meshName && track.meshName !== meshName) continue;
      const before = track.keyframes.length;
      track.keyframes = track.keyframes.filter((k) => Math.abs(k.time - timeSec) >= 0.015);
      if (track.keyframes.length !== before) removedAny = true;
    }
    clip.tracks = clip.tracks.filter((tr) => tr.keyframes.length > 0);

    if (removedAny) {
      this.selectedKeyframeTime = null;
      this.bakeClipToAnimationGroup(clip, false);
      this.emitChange();
    }
    return removedAny;
  }

  public updateKeyframeEasing(timeSec: number, easing: EasingType, meshName?: string): boolean {
    const clip = this.getActiveClip();
    if (!clip || !isValidEasing(easing)) return false;
    let changed = false;

    for (const track of clip.tracks) {
      if (meshName && track.meshName !== meshName) continue;
      for (const kf of track.keyframes) {
        if (Math.abs(kf.time - timeSec) < 0.015) {
          kf.easing = easing;
          changed = true;
        }
      }
    }

    if (changed) {
      this.selectedEasing = easing;
      this.bakeClipToAnimationGroup(clip, false);
      this.emitChange();
    }
    return changed;
  }

  public clearActiveClipTracks(): void {
    const clip = this.getActiveClip();
    if (!clip) return;
    this.stop();
    clip.tracks = [];
    this.selectedKeyframeTime = null;
    this.emitChange();
  }

  /**
   * Generates a ready-to-play 1-click motion preset on the target mesh(es).
   */
  public applyMotionPreset(
    presetId: MotionPresetId,
    meshes?: AbstractMesh[],
    options?: { duration?: number; clipName?: string; amplitude?: number }
  ): KeyframeClip {
    const selectedFromNodes = (this.service.selectedNodes || []).filter(
      (n): n is AbstractMesh => n instanceof AbstractMesh && !n.isDisposed()
    );
    const targets =
      meshes && meshes.length > 0
        ? meshes
        : selectedFromNodes.length > 0
          ? selectedFromNodes
          : this.service.selectedMesh
            ? [this.service.selectedMesh]
            : [];

    if (targets.length === 0) {
      throw new Error('Select at least one mesh before applying a motion preset.');
    }

    const presetInfo = MOTION_PRESETS.find((p) => p.id === presetId) || MOTION_PRESETS[0];
    const duration = Math.max(0.2, options?.duration ?? presetInfo.defaultDuration);
    const amp = options?.amplitude ?? 1.0;

    const clip = this.ensureDefaultClip();
    if (options?.clipName) {
      clip.name = options.clipName;
    } else if (clip.tracks.length === 0) {
      clip.name = `${targets[0].name}_${presetInfo.id}`;
    }
    clip.duration = duration;
    clip.loopMode = presetId === 'lid_open' ? 'pingpong' : 'loop';

    for (const mesh of targets) {
      if (!mesh || mesh.isDisposed()) continue;
      // Remove previous track for this mesh in current clip
      clip.tracks = clip.tracks.filter((tr) => tr.meshName !== mesh.name);

      const basePos: Vec3Tuple = {
        x: round3(mesh.position.x),
        y: round3(mesh.position.y),
        z: round3(mesh.position.z),
      };
      const baseRot = getMeshRotationDeg(mesh);
      const baseScale: Vec3Tuple = {
        x: round3(mesh.scaling.x),
        y: round3(mesh.scaling.y),
        z: round3(mesh.scaling.z),
      };

      mesh.computeWorldMatrix(true);
      const bb = mesh.getBoundingInfo().boundingBox;
      const height = Math.max(0.2, bb.maximumWorld.y - bb.minimumWorld.y);

      const addKf = (
        frac: number,
        dPos: Partial<Vec3Tuple>,
        dRot: Partial<Vec3Tuple>,
        sMul: Partial<Vec3Tuple>,
        easing: EasingType
      ) => {
        this.setMeshKeyframe(
          mesh.name,
          {
            time: round3(frac * duration),
            position: {
              x: basePos.x + (dPos.x || 0),
              y: basePos.y + (dPos.y || 0),
              z: basePos.z + (dPos.z || 0),
            },
            rotationDeg: {
              x: baseRot.x + (dRot.x || 0),
              y: baseRot.y + (dRot.y || 0),
              z: baseRot.z + (dRot.z || 0),
            },
            scaling: {
              x: baseScale.x * (sMul.x ?? 1),
              y: baseScale.y * (sMul.y ?? 1),
              z: baseScale.z * (sMul.z ?? 1),
            },
            easing,
          },
          clip
        );
      };

      switch (presetId) {
        case 'spin':
          addKf(0.0, {}, { y: 0 }, {}, 'linear');
          addKf(0.5, {}, { y: 180 }, {}, 'linear');
          addKf(1.0, {}, { y: 360 }, {}, 'linear');
          break;

        case 'hover': {
          const lift = Math.min(0.6, height * 0.25) * amp;
          addKf(0.0, { y: 0 }, { z: -2 * amp }, {}, 'easeInOut');
          addKf(0.5, { y: lift }, { z: 2 * amp }, {}, 'easeInOut');
          addKf(1.0, { y: 0 }, { z: -2 * amp }, {}, 'easeInOut');
          break;
        }

        case 'bounce': {
          const jumpH = Math.min(1.5, Math.max(0.4, height * 0.6)) * amp;
          addKf(0.0, { y: 0 }, {}, { x: 1, y: 1, z: 1 }, 'easeIn');
          addKf(0.15, { y: 0 }, {}, { x: 1.12, y: 0.84, z: 1.12 }, 'easeOut');
          addKf(0.48, { y: jumpH }, {}, { x: 0.92, y: 1.1, z: 0.92 }, 'easeOutBounce');
          addKf(0.88, { y: 0 }, {}, { x: 1.06, y: 0.92, z: 1.06 }, 'easeOut');
          addKf(1.0, { y: 0 }, {}, { x: 1, y: 1, z: 1 }, 'linear');
          break;
        }

        case 'pulse': {
          const s = 1 + 0.18 * amp;
          addKf(0.0, {}, {}, { x: 1, y: 1, z: 1 }, 'easeOutBack');
          addKf(0.28, {}, {}, { x: s, y: s, z: s }, 'easeInOut');
          addKf(0.52, {}, {}, { x: 0.96, y: 0.96, z: 0.96 }, 'easeOutElastic');
          addKf(1.0, {}, {}, { x: 1, y: 1, z: 1 }, 'linear');
          break;
        }

        case 'pendulum': {
          const angle = 32 * amp;
          addKf(0.0, {}, { z: -angle }, {}, 'easeInOut');
          addKf(0.5, {}, { z: angle }, {}, 'easeInOut');
          addKf(1.0, {}, { z: -angle }, {}, 'easeInOut');
          break;
        }

        case 'lid_open': {
          const openDeg = -100 * amp;
          addKf(0.0, {}, { x: 0 }, {}, 'easeOutBack');
          addKf(0.75, {}, { x: openDeg }, {}, 'easeInOut');
          addKf(1.0, {}, { x: openDeg }, {}, 'linear');
          break;
        }

        case 'shake': {
          const a = 12 * amp;
          const dx = Math.min(0.12, height * 0.06) * amp;
          addKf(0.0, {}, {}, {}, 'easeOut');
          addKf(0.16, { x: dx }, { z: a }, {}, 'easeInOut');
          addKf(0.32, { x: -dx }, { z: -a }, {}, 'easeInOut');
          addKf(0.5, { x: dx * 0.6 }, { z: a * 0.6 }, {}, 'easeInOut');
          addKf(0.68, { x: -dx * 0.3 }, { z: -a * 0.3 }, {}, 'easeOut');
          addKf(1.0, {}, {}, {}, 'linear');
          break;
        }

        case 'orbit_bob': {
          const bob = Math.min(0.45, height * 0.22) * amp;
          addKf(0.0, { y: 0 }, { y: 0 }, {}, 'easeInOut');
          addKf(0.5, { y: bob }, { y: 180 }, {}, 'easeInOut');
          addKf(1.0, { y: 0 }, { y: 360 }, {}, 'easeInOut');
          break;
        }
      }
    }

    this.currentTime = 0;
    this.bakeClipToAnimationGroup(clip, true);
    this.emitChange();
    return clip;
  }

  /**
   * Evaluates the active clip at timeSec and updates all tracked meshes in the viewport.
   */
  public evaluateAtTime(timeSec: number): void {
    const clip = this.getActiveClip();
    if (!clip) return;
    this.currentTime = Math.max(0, Math.min(clip.duration, timeSec));

    for (const track of clip.tracks) {
      const mesh = this.service.scene.getMeshByName(track.meshName);
      if (!mesh || mesh.isDisposed()) continue;
      const sample = evaluateTrackAtTime(track, this.currentTime);
      if (sample) {
        applyMeshTransform(mesh, sample.position, sample.rotationDeg, sample.scaling);
      }
    }
  }

  private stopConflictingSceneAnimationGroups(): void {
    const scene = this.service?.scene;
    if (!scene?.animationGroups) return;
    for (const ag of scene.animationGroups) {
      if (ag.isPlaying) {
        ag.stop();
      }
    }
    if (this.service) {
      this.service.isAnimPlaying = false;
    }
  }

  public play(): void {
    const clip = this.getActiveClip();
    if (!clip || clip.tracks.length === 0) return;
    if (this.isPlaying) return;

    // Prevent any baked Babylon AnimationGroup from fighting Keyframe Animator playback
    this.stopConflictingSceneAnimationGroups();

    this.isPlaying = true;
    this.lastTickMs = performance.now();
    this.pingPongDir = 1;

    this.playbackObserver = this.service.scene.onBeforeRenderObservable.add(() => {
      if (!this.isPlaying) return;
      const active = this.getActiveClip();
      if (!active || active.duration <= 0) {
        this.stop();
        return;
      }

      const now = performance.now();
      const dt = Math.min(0.1, (now - this.lastTickMs) / 1000) * this.playbackSpeed;
      this.lastTickMs = now;

      let nextTime = this.currentTime + dt * this.pingPongDir;

      if (active.loopMode === 'loop') {
        if (nextTime >= active.duration) {
          nextTime = nextTime % active.duration;
        }
      } else if (active.loopMode === 'pingpong') {
        if (nextTime >= active.duration) {
          nextTime = active.duration;
          this.pingPongDir = -1;
        } else if (nextTime <= 0) {
          nextTime = 0;
          this.pingPongDir = 1;
        }
      } else {
        if (nextTime >= active.duration) {
          nextTime = active.duration;
          this.evaluateAtTime(nextTime);
          this.pause();
          return;
        }
      }

      this.evaluateAtTime(nextTime);
      this.emitTick();
    });

    this.emitChange();
  }

  public pause(): void {
    this.isPlaying = false;
    if (this.playbackObserver) {
      this.service.scene.onBeforeRenderObservable.remove(this.playbackObserver);
      this.playbackObserver = null;
    }
    this.emitChange();
  }

  public stop(): void {
    this.pause();
    this.currentTime = 0;
    this.pingPongDir = 1;
    this.evaluateAtTime(0);
    this.emitChange();
  }

  /**
   * Bakes a KeyframeClip into a native Babylon.js AnimationGroup (resampled cleanly at clip.fps
   * so all custom easings — Back, Bounce, Elastic, Cubic — export 100% identically to GLB/GLTF).
   */
  public bakeClipToAnimationGroup(
    clip?: KeyframeClip,
    selectInPlayer = true
  ): AnimationGroup | null {
    const targetClip = clip || this.getActiveClip();
    if (!targetClip || targetClip.tracks.length === 0) return null;

    const scene = this.service.scene;
    const existing = scene.animationGroups.find((ag) => ag.name === targetClip.name);
    if (existing) {
      existing.stop();
      existing.dispose();
    }

    const fps = targetClip.fps || 30;
    const isPingPong = targetClip.loopMode === 'pingpong';
    const totalDuration = isPingPong ? targetClip.duration * 2 : targetClip.duration;
    const totalFrames = Math.max(2, Math.round(totalDuration * fps));

    const group = new AnimationGroup(targetClip.name, scene);

    for (const track of targetClip.tracks) {
      const mesh = scene.getMeshByName(track.meshName);
      if (!mesh || mesh.isDisposed() || track.keyframes.length === 0) continue;

      const posAnim = new Animation(
        `${targetClip.name}_${mesh.name}_pos`,
        'position',
        fps,
        Animation.ANIMATIONTYPE_VECTOR3,
        Animation.ANIMATIONLOOPMODE_CYCLE
      );
      const useQuat = Boolean(mesh.rotationQuaternion);
      const rotAnim = new Animation(
        `${targetClip.name}_${mesh.name}_rot`,
        useQuat ? 'rotationQuaternion' : 'rotation',
        fps,
        useQuat ? Animation.ANIMATIONTYPE_QUATERNION : Animation.ANIMATIONTYPE_VECTOR3,
        Animation.ANIMATIONLOOPMODE_CYCLE
      );
      const scaleAnim = new Animation(
        `${targetClip.name}_${mesh.name}_scale`,
        'scaling',
        fps,
        Animation.ANIMATIONTYPE_VECTOR3,
        Animation.ANIMATIONLOOPMODE_CYCLE
      );

      const posKeys: Array<{ frame: number; value: Vector3 }> = [];
      const rotKeys: Array<{ frame: number; value: Vector3 | Quaternion }> = [];
      const scaleKeys: Array<{ frame: number; value: Vector3 }> = [];

      for (let f = 0; f <= totalFrames; f++) {
        const rawT = (f / totalFrames) * totalDuration;
        const sampleT =
          isPingPong && rawT > targetClip.duration
            ? Math.max(0, targetClip.duration * 2 - rawT)
            : Math.min(targetClip.duration, rawT);
        const s = evaluateTrackAtTime(track, sampleT);
        if (!s) continue;

        posKeys.push({ frame: f, value: new Vector3(s.position.x, s.position.y, s.position.z) });
        const rx = s.rotationDeg.x * DEG_TO_RAD;
        const ry = s.rotationDeg.y * DEG_TO_RAD;
        const rz = s.rotationDeg.z * DEG_TO_RAD;
        if (useQuat) {
          rotKeys.push({ frame: f, value: Quaternion.RotationYawPitchRoll(ry, rx, rz) });
        } else {
          rotKeys.push({ frame: f, value: new Vector3(rx, ry, rz) });
        }
        scaleKeys.push({ frame: f, value: new Vector3(s.scaling.x, s.scaling.y, s.scaling.z) });
      }

      posAnim.setKeys(posKeys);
      rotAnim.setKeys(rotKeys);
      scaleAnim.setKeys(scaleKeys);

      group.addTargetedAnimation(posAnim, mesh);
      group.addTargetedAnimation(rotAnim, mesh);
      group.addTargetedAnimation(scaleAnim, mesh);
    }

    group.normalize(0, totalFrames);
    group.loopAnimation = targetClip.loopMode !== 'once';
    // Keep baked group stopped so manual keyframe editing and gizmo dragging stay unlocked
    group.stop();

    this.service.loadAnimationsFromScene();
    if (selectInPlayer) {
      this.service.selectAnimationGroup(group.name);
    }
    return group;
  }

  /**
   * Reassigns a track in the active clip to another scene mesh, shifting keyframe
   * positions relative to the target mesh's current position so the motion plays in place.
   */
  public reassignTrackMesh(trackIndex: number, newMeshName: string): boolean {
    const clip = this.getActiveClip();
    if (!clip || trackIndex < 0 || trackIndex >= clip.tracks.length) return false;
    const track = clip.tracks[trackIndex];
    if (!track || track.meshName === newMeshName) return false;

    const targetMesh = this.service.scene.getMeshByName(newMeshName);
    if (!targetMesh || targetMesh.isDisposed()) return false;

    this.pause();

    if (track.keyframes.length > 0) {
      const origin = track.keyframes[0].position;
      const dx = targetMesh.position.x - origin.x;
      const dy = targetMesh.position.y - origin.y;
      const dz = targetMesh.position.z - origin.z;
      for (const kf of track.keyframes) {
        kf.position = {
          x: round3(kf.position.x + dx),
          y: round3(kf.position.y + dy),
          z: round3(kf.position.z + dz),
        };
      }
    }

    track.meshName = newMeshName;
    this.bakeClipToAnimationGroup(clip, false);
    this.evaluateAtTime(this.currentTime);
    this.emitChange();
    return true;
  }

  public getUniqueKeyframeTimes(clip?: KeyframeClip): number[] {
    const target = clip || this.getActiveClip();
    if (!target) return [];
    const set = new Set<number>();
    for (const tr of target.tracks) {
      for (const kf of tr.keyframes) {
        set.add(round3(kf.time));
      }
    }
    return Array.from(set).sort((a, b) => a - b);
  }

  public dispose(): void {
    this.pause();
    this.onChangeListeners = [];
    this.onTickListeners = [];
  }
}
