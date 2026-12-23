import { AbstractMesh } from '@babylonjs/core';
import { AbstractTool } from '../AbstractTool';
import { ToolExecutionContext } from '../ToolExecutionContext';
import { EasingType, isValidEasing } from '../../animation/EasingFunctions';
import {
  KeyframeLoopMode,
  MOTION_PRESETS,
  MotionPresetId,
} from '../../animation/KeyframeAnimationService';
import {
  PROCEDURAL_CHARACTER_CLIPS,
} from '../../animation/CharacterAnimationLibrary';

/**
 * AI Agent Tool: Keyframe Transform Animation (Position, Rotation, Scale + Easing & Presets).
 */
export class KeyframeAnimateTool extends AbstractTool {
  public readonly name = 'modeler_keyframe_animate';
  public readonly description =
    'Creates a keyframe transform animation (position, rotationDeg, scaling with easing curves) or applies a 1-click motion preset (spin, hover, bounce, pulse, pendulum, lid_open, shake, orbit_bob) on one or more meshes, baking it into a GLB-exportable Babylon AnimationGroup.';

  public readonly parameters = {
    type: 'object',
    properties: {
      meshName: {
        type: 'string',
        description: 'Name or ID of the target mesh in the scene.',
      },
      clipName: {
        type: 'string',
        description: 'Name of the animation clip (e.g. "ChestOpen" or "CoinSpin").',
      },
      preset: {
        type: 'string',
        enum: MOTION_PRESETS.map((p) => p.id),
        description:
          'Optional 1-click motion preset. If omitted, provide explicit keyframes.',
      },
      duration: {
        type: 'number',
        description: 'Clip duration in seconds (default 2.0).',
      },
      loopMode: {
        type: 'string',
        enum: ['loop', 'pingpong', 'once'],
        description: 'Playback loop mode (default "loop").',
      },
      amplitude: {
        type: 'number',
        description: 'Optional intensity multiplier for presets (default 1.0).',
      },
      keyframes: {
        type: 'array',
        description:
          'Explicit transform keyframes when not using a preset. Each keyframe sets time (sec), optional position [x,y,z], rotationDeg [x,y,z], scaling [x,y,z], and easing.',
        items: {
          type: 'object',
          properties: {
            time: { type: 'number' },
            position: { type: 'array', items: { type: 'number' } },
            rotationDeg: { type: 'array', items: { type: 'number' } },
            scaling: { type: 'array', items: { type: 'number' } },
            easing: {
              type: 'string',
              enum: [
                'linear',
                'easeIn',
                'easeOut',
                'easeInOut',
                'easeInBack',
                'easeOutBack',
                'easeInOutBack',
                'easeOutBounce',
                'easeOutElastic',
                'step',
              ],
            },
          },
          required: ['time'],
        },
      },
      play: {
        type: 'boolean',
        description: 'Whether to start playing the animation immediately (default true).',
      },
    },
    required: ['meshName'],
  };

  public execute(args: any, context: ToolExecutionContext): string {
    const meshName = String(args.meshName || '').trim();
    const mesh = context.findMeshByNameOrId(meshName);
    if (!mesh) {
      throw new Error(`Mesh "${meshName}" not found in scene.`);
    }

    const svc = context.service.keyframeAnimationService;
    const loopMode: KeyframeLoopMode =
      args.loopMode === 'pingpong' || args.loopMode === 'once' ? args.loopMode : 'loop';

    if (args.preset) {
      const presetId = String(args.preset) as MotionPresetId;
      const clip = svc.applyMotionPreset(presetId, [mesh], {
        duration: typeof args.duration === 'number' ? args.duration : undefined,
        clipName: typeof args.clipName === 'string' ? args.clipName : undefined,
        amplitude: typeof args.amplitude === 'number' ? args.amplitude : undefined,
      });
      if (args.loopMode) {
        svc.updateActiveClipSettings({ loopMode });
        svc.bakeClipToAnimationGroup(clip, true);
      }
      if (args.play !== false) {
        svc.play();
      }
      return `Applied "${presetId}" keyframe motion preset to "${mesh.name}" as AnimationGroup "${clip.name}" (${clip.duration}s, ${clip.loopMode}).`;
    }

    if (!Array.isArray(args.keyframes) || args.keyframes.length < 2) {
      throw new Error('Provide either a "preset" or at least 2 "keyframes".');
    }

    const duration =
      typeof args.duration === 'number' && args.duration > 0
        ? args.duration
        : Math.max(...args.keyframes.map((k: any) => Number(k.time) || 0), 1.0);
    const clipName = String(args.clipName || `${mesh.name}_Motion`).trim();
    const clip = svc.createClip(clipName, duration, loopMode, 30);

    const basePos = { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z };
    const baseRot = {
      x: (mesh.rotation.x * 180) / Math.PI,
      y: (mesh.rotation.y * 180) / Math.PI,
      z: (mesh.rotation.z * 180) / Math.PI,
    };
    const baseScale = { x: mesh.scaling.x, y: mesh.scaling.y, z: mesh.scaling.z };

    for (const kf of args.keyframes) {
      const easing: EasingType = isValidEasing(kf.easing) ? kf.easing : 'easeInOut';
      svc.setMeshKeyframe(
        mesh.name,
        {
          time: Number(kf.time) || 0,
          position: Array.isArray(kf.position)
            ? { x: Number(kf.position[0]) || 0, y: Number(kf.position[1]) || 0, z: Number(kf.position[2]) || 0 }
            : basePos,
          rotationDeg: Array.isArray(kf.rotationDeg)
            ? {
                x: Number(kf.rotationDeg[0]) || 0,
                y: Number(kf.rotationDeg[1]) || 0,
                z: Number(kf.rotationDeg[2]) || 0,
              }
            : baseRot,
          scaling: Array.isArray(kf.scaling)
            ? { x: Number(kf.scaling[0]) || 1, y: Number(kf.scaling[1]) || 1, z: Number(kf.scaling[2]) || 1 }
            : baseScale,
          easing,
        },
        clip
      );
    }

    svc.bakeClipToAnimationGroup(clip, true);
    if (args.play !== false) {
      svc.play();
    }

    return `Created keyframe animation "${clip.name}" on "${mesh.name}" with ${args.keyframes.length} keyframes (${clip.duration}s, ${clip.loopMode}).`;
  }
}

/**
 * AI Agent Tool: Character Skeletal Animation (Mixamo-style procedural clips & crossfading).
 */
export class CharacterAnimateTool extends AbstractTool {
  public readonly name = 'modeler_character_animate';
  public readonly description =
    'Applies one or more Mixamo-style skeletal animations (idle, idle_heroic, crouch_idle, walk, run, sprint, jump, punch, sword_slash, kick, hit_react, wave, cheer, dance, sit, quad_idle, quad_walk, quad_trot, spine_sway) onto a rigged character mesh, with optional speed, intensity, armSpace, posture, mirror, and inPlace tuning.';

  public readonly parameters = {
    type: 'object',
    properties: {
      meshName: {
        type: 'string',
        description: 'Optional name of the rigged mesh (defaults to active rigged character in scene).',
      },
      clipIds: {
        type: 'array',
        items: {
          type: 'string',
          enum: PROCEDURAL_CHARACTER_CLIPS.map((c) => c.id),
        },
        description:
          'List of character animation clip IDs to apply and bake onto the character (e.g. ["idle", "walk", "jump"]).',
      },
      speed: {
        type: 'number',
        description: 'Playback speed multiplier from 0.25 to 2.0 (default 1.0).',
      },
      intensity: {
        type: 'number',
        description: 'Motion amplitude multiplier from 0.2 to 1.8 (default 1.0).',
      },
      armSpace: {
        type: 'number',
        description: 'Arm abduction angle offset in degrees (-90 to 90, default 0).',
      },
      posture: {
        type: 'number',
        description: 'Spine forward/back lean offset in degrees (-25 to 35, default 0).',
      },
      mirror: {
        type: 'boolean',
        description: 'Mirror Left/Right animation (default false).',
      },
      inPlace: {
        type: 'boolean',
        description: 'Keep character in place without forward root translation (default true).',
      },
    },
    required: ['clipIds'],
  };

  public execute(args: any, context: ToolExecutionContext): string {
    const svc = context.service.characterAnimationService;
    let target: AbstractMesh | null = null;
    if (args.meshName) {
      target = context.findMeshByNameOrId(String(args.meshName).trim()) || null;
    }
    const rigged = svc.getActiveRiggedMesh(target);
    if (!rigged?.skeleton) {
      throw new Error(
        'No rigged character found in scene. Run modeler_rig_and_weight_paint with action "auto_rig" first.'
      );
    }

    if (typeof args.speed === 'number') svc.params.speed = Math.max(0.25, Math.min(2.0, args.speed));
    if (typeof args.intensity === 'number')
      svc.params.intensity = Math.max(0.2, Math.min(1.8, args.intensity));
    if (typeof args.armSpace === 'number')
      svc.params.armSpace = Math.max(-90, Math.min(90, args.armSpace));
    if (typeof args.posture === 'number')
      svc.params.posture = Math.max(-25, Math.min(35, args.posture));
    if (typeof args.mirror === 'boolean') svc.params.mirror = args.mirror;
    if (typeof args.inPlace === 'boolean') svc.params.inPlace = args.inPlace;

    const clipIds: string[] = Array.isArray(args.clipIds) ? args.clipIds : [];
    if (clipIds.length === 0) {
      throw new Error('Provide at least one clipId in "clipIds".');
    }

    const applied: string[] = [];
    for (const id of clipIds) {
      const ag = svc.applyClipToCharacter(String(id), undefined, rigged);
      applied.push(ag.name);
    }

    return `Applied ${applied.length} skeletal animation clip(s) to "${rigged.name}": ${applied.join(', ')}. Ready for playback and GLB export.`;
  }
}
