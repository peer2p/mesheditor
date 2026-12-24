import {
  AbstractMesh,
  Animation,
  AnimationGroup,
  Bone,
  Matrix,
  Quaternion,
  Skeleton,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import type { MeshEditorService } from '../MeshEditorService';
import type { AICharacterMotionPlan } from './AIAnimationService';
import {
  applyMotionPackToSkeleton,
  MotionPackClip,
  resolveCanonicalBoneKey,
} from './AnimationRetargeter';
import { MotionSetLibrary } from './MotionSetLibrary';

export type CharacterClipCategory =
  | 'Idle'
  | 'Locomotion'
  | 'Combat'
  | 'Emotes'
  | 'Creature'
  | 'Props';

export type CharacterRigKind = 'humanoid' | 'quadruped' | 'spine_chain';

export interface CharacterMotionParams {
  speed: number;
  intensity: number;
  armSpace: number;
  posture: number;
  mirror: boolean;
  inPlace: boolean;
}

export const DEFAULT_CHARACTER_MOTION_PARAMS: CharacterMotionParams = {
  speed: 1.0,
  intensity: 1.0,
  armSpace: 0,
  posture: 0,
  mirror: false,
  inPlace: true,
};

export interface ProceduralClipDefinition {
  id: string;
  name: string;
  category: CharacterClipCategory;
  rigKind: CharacterRigKind;
  icon: string;
  duration: number;
  loop: boolean;
  description: string;
  /** Evaluates bone Euler deltas in degrees + optional hips position offset at phase p in [0, 1] */
  evaluate: (
    p: number,
    params: CharacterMotionParams
  ) => {
    hipsOffset?: [number, number, number];
    bones: Record<string, [number, number, number]>;
  };
}

const DEG_TO_RAD = Math.PI / 180;
const TAU = Math.PI * 2;

function sin(p: number): number {
  return Math.sin(p * TAU);
}
function cos(p: number): number {
  return Math.cos(p * TAU);
}
function sin2(p: number): number {
  return Math.sin(p * TAU * 2);
}
function cos2(p: number): number {
  return Math.cos(p * TAU * 2);
}

/**
 * Built-in procedural motion library tailored to the editor's 20-bone Humanoid rig,
 * Quadruped rig, and Spine Chain rig. Zero external asset weight and 100% parametric.
 */
export const PROCEDURAL_CHARACTER_CLIPS: readonly ProceduralClipDefinition[] = [
  // ==================== IDLE ====================
  {
    id: 'idle',
    name: 'Idle',
    category: 'Idle',
    rigKind: 'humanoid',
    icon: 'user',
    duration: 2.6,
    loop: true,
    description: 'Relaxed breathing idle with subtle weight shift and head scan.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      const breath = sin(p);
      const sway = cos(p);
      return {
        bones: {
          Spine: [2.2 * breath * k, 1.5 * sway * k, 1.0 * sway * k],
          Chest: [2.8 * breath * k, -1.5 * sway * k, -0.8 * sway * k],
          Neck: [-1.5 * breath * k, 3 * sway * k, 0],
          Head: [-1 * breath * k, 4 * sway * k, 1.5 * sin(p + 0.15) * k],
          Shoulder_L: [0, 0, 2 * breath * k],
          Shoulder_R: [0, 0, -2 * breath * k],
          UpperArm_L: [0, -6 - 3 * breath * k, -46 + 2 * breath * k],
          ForeArm_L: [0, -14 - 4 * breath * k, 0],
          UpperArm_R: [0, 6 + 3 * breath * k, 46 - 2 * breath * k],
          ForeArm_R: [0, 14 + 4 * breath * k, 0],
        },
      };
    },
  },
  {
    id: 'idle_heroic',
    name: 'Combat Idle',
    category: 'Idle',
    rigKind: 'humanoid',
    icon: 'shield',
    duration: 1.8,
    loop: true,
    description: 'Ready battle stance with bouncy knees and guarded fists.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      const b = sin(p);
      return {
        hipsOffset: [0, -0.06 + 0.025 * b * k, 0],
        bones: {
          Hips: [6, -18, 0],
          Spine: [8 + 3 * b * k, 8, 0],
          Chest: [6 + 2 * b * k, 12, 0],
          Head: [-10 - 2 * b * k, -2, 0],
          UpperArm_L: [0, -34 - 5 * b * k, -38],
          ForeArm_L: [0, -64 - 6 * b * k, 0],
          UpperArm_R: [0, 42 + 5 * b * k, 38],
          ForeArm_R: [0, 72 + 6 * b * k, 0],
          UpLeg_L: [-22 - 4 * b * k, 6, 8],
          Leg_L: [34 + 6 * b * k, 0, 0],
          Foot_L: [-10, 0, 0],
          UpLeg_R: [14 + 4 * b * k, -10, -8],
          Leg_R: [24 + 5 * b * k, 0, 0],
          Foot_R: [-8, 0, 0],
        },
      };
    },
  },
  {
    id: 'crouch_idle',
    name: 'Crouch Idle',
    category: 'Idle',
    rigKind: 'humanoid',
    icon: 'arrow-down-circle',
    duration: 2.2,
    loop: true,
    description: 'Low stealth crouch with steady breathing.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      const b = sin(p);
      return {
        hipsOffset: [0, -0.18 + 0.015 * b * k, 0],
        bones: {
          Hips: [8, 0, 0],
          Spine: [10 + 2 * b * k, 0, 0],
          Chest: [8 + 2 * b * k, 0, 0],
          Head: [-18 - 2 * b * k, 4 * cos(p) * k, 0],
          UpperArm_L: [0, -24, -44],
          ForeArm_L: [0, -38, 0],
          UpperArm_R: [0, 24, 44],
          ForeArm_R: [0, 38, 0],
          UpLeg_L: [-48, 0, 8],
          Leg_L: [76, 0, 0],
          Foot_L: [-24, 0, 0],
          UpLeg_R: [-42, 0, -8],
          Leg_R: [68, 0, 0],
          Foot_R: [-22, 0, 0],
        },
      };
    },
  },

  // ==================== LOCOMOTION ====================
  {
    id: 'walk',
    name: 'Walk',
    category: 'Locomotion',
    rigKind: 'humanoid',
    icon: 'footprints',
    duration: 1.05,
    loop: true,
    description: 'Natural balanced bipedal walk cycle with counter-swinging arms.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      const s = sin(p);
      const c = cos(p);
      const bounce = Math.abs(sin(p));
      const legL = -28 * s * k;
      const legR = 28 * s * k;
      const kneeL = Math.max(0, -c) * 40 * k + 6;
      const kneeR = Math.max(0, c) * 40 * k + 6;
      const zRoot = prm.inPlace ? 0 : (p - 0.5) * 1.1 * k;
      return {
        hipsOffset: [0, -0.02 + 0.035 * bounce * k, zRoot],
        bones: {
          Hips: [3 * k, -8 * s * k, 4 * s * k],
          Spine: [3 * k, 6 * s * k, -3 * s * k],
          Chest: [2 * k, 8 * s * k, -2 * s * k],
          Head: [-3 * k, -5 * s * k, 0],
          UpperArm_L: [0, 28 * s * k, -46],
          ForeArm_L: [0, -16 - Math.max(0, -s) * 20 * k, 0],
          UpperArm_R: [0, 28 * s * k, 46],
          ForeArm_R: [0, 16 + Math.max(0, s) * 20 * k, 0],
          UpLeg_L: [legL, 0, 0],
          Leg_L: [kneeL, 0, 0],
          Foot_L: [-12 * c * k, 0, 0],
          UpLeg_R: [legR, 0, 0],
          Leg_R: [kneeR, 0, 0],
          Foot_R: [12 * c * k, 0, 0],
        },
      };
    },
  },
  {
    id: 'run',
    name: 'Run',
    category: 'Locomotion',
    rigKind: 'humanoid',
    icon: 'wind',
    duration: 0.72,
    loop: true,
    description: 'Energetic forward-leaning run cycle with bent elbows and high knees.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      const s = sin(p);
      const c = cos(p);
      const bounce = sin2(p);
      const zRoot = prm.inPlace ? 0 : (p - 0.5) * 2.1 * k;
      return {
        hipsOffset: [0, -0.03 + 0.065 * bounce * k, zRoot],
        bones: {
          Hips: [6 * k, -14 * s * k, 5 * s * k],
          Spine: [6 * k, 10 * s * k, -4 * s * k],
          Chest: [5 * k, 12 * s * k, -3 * s * k],
          Head: [-10 * k, -8 * s * k, 0],
          UpperArm_L: [0, 44 * s * k, -42],
          ForeArm_L: [0, -58 - 14 * Math.max(0, -s) * k, 0],
          UpperArm_R: [0, 44 * s * k, 42],
          ForeArm_R: [0, 58 + 14 * Math.max(0, s) * k, 0],
          UpLeg_L: [-46 * s * k, 0, 0],
          Leg_L: [12 + Math.max(0, -c) * 70 * k, 0, 0],
          Foot_L: [-18 * c * k, 0, 0],
          UpLeg_R: [46 * s * k, 0, 0],
          Leg_R: [12 + Math.max(0, c) * 70 * k, 0, 0],
          Foot_R: [18 * c * k, 0, 0],
        },
      };
    },
  },
  {
    id: 'sprint',
    name: 'Sprint',
    category: 'Locomotion',
    rigKind: 'humanoid',
    icon: 'zap',
    duration: 0.56,
    loop: true,
    description: 'High-speed athletic sprint with aggressive torso lean and stride.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      const s = sin(p);
      const c = cos(p);
      const zRoot = prm.inPlace ? 0 : (p - 0.5) * 2.8 * k;
      return {
        hipsOffset: [0, -0.04 + 0.08 * sin2(p) * k, zRoot],
        bones: {
          Hips: [10 * k, -18 * s * k, 6 * s * k],
          Spine: [8 * k, 14 * s * k, -5 * s * k],
          Chest: [8 * k, 16 * s * k, -4 * s * k],
          Head: [-16 * k, -10 * s * k, 0],
          UpperArm_L: [0, 56 * s * k, -40],
          ForeArm_L: [0, -72, 0],
          UpperArm_R: [0, 56 * s * k, 40],
          ForeArm_R: [0, 72, 0],
          UpLeg_L: [-58 * s * k, 0, 0],
          Leg_L: [14 + Math.max(0, -c) * 84 * k, 0, 0],
          Foot_L: [-22 * c * k, 0, 0],
          UpLeg_R: [58 * s * k, 0, 0],
          Leg_R: [14 + Math.max(0, c) * 84 * k, 0, 0],
          Foot_R: [22 * c * k, 0, 0],
        },
      };
    },
  },
  {
    id: 'jump',
    name: 'Jump',
    category: 'Locomotion',
    rigKind: 'humanoid',
    icon: 'arrow-up-circle',
    duration: 1.15,
    loop: true,
    description: 'Anticipation crouch, airborne tuck, and cushioned landing.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      // 0..0.22 crouch, 0.22..0.78 air arc, 0.78..1.0 land recover
      let y = 0;
      let crouch = 0;
      let air = 0;
      if (p < 0.22) {
        crouch = Math.sin((p / 0.22) * Math.PI);
        y = -0.16 * crouch * k;
      } else if (p < 0.78) {
        const u = (p - 0.22) / 0.56;
        air = Math.sin(u * Math.PI);
        y = 0.45 * air * k;
      } else {
        const u = (p - 0.78) / 0.22;
        crouch = Math.sin(u * Math.PI) * 0.85;
        y = -0.14 * crouch * k;
      }
      return {
        hipsOffset: [0, y, 0],
        bones: {
          Hips: [(14 * crouch - 8 * air) * k, 0, 0],
          Spine: [(18 * crouch - 10 * air) * k, 0, 0],
          Chest: [(12 * crouch - 8 * air) * k, 0, 0],
          Head: [(-16 * crouch + 8 * air) * k, 0, 0],
          UpperArm_L: [0, (24 * crouch - 35 * air) * k, -46 + 85 * air * k],
          ForeArm_L: [0, (-20 - 25 * air) * k, 0],
          UpperArm_R: [0, (-24 * crouch + 35 * air) * k, 46 - 85 * air * k],
          ForeArm_R: [0, (20 + 25 * air) * k, 0],
          UpLeg_L: [(-44 * crouch - 36 * air) * k, 0, 4],
          Leg_L: [(72 * crouch + 54 * air) * k, 0, 0],
          Foot_L: [(-22 * crouch + 20 * air) * k, 0, 0],
          UpLeg_R: [(-44 * crouch - 24 * air) * k, 0, -4],
          Leg_R: [(72 * crouch + 42 * air) * k, 0, 0],
          Foot_R: [(-22 * crouch + 20 * air) * k, 0, 0],
        },
      };
    },
  },

  // ==================== COMBAT ====================
  {
    id: 'punch',
    name: 'Cross Punch',
    category: 'Combat',
    rigKind: 'humanoid',
    icon: 'flame',
    duration: 0.85,
    loop: true,
    description: 'Fast wind-up and full-body right cross punch with hip twist.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      // 0..0.3 wind-up, 0.3..0.55 strike, 0.55..1.0 recover
      let strike = 0;
      let wind = 0;
      if (p < 0.3) {
        wind = Math.sin((p / 0.3) * (Math.PI / 2));
      } else if (p < 0.55) {
        const u = (p - 0.3) / 0.25;
        wind = 1 - u;
        strike = Math.sin(u * (Math.PI / 2));
      } else {
        const u = (p - 0.55) / 0.45;
        strike = Math.cos(u * (Math.PI / 2));
      }
      return {
        hipsOffset: [0, -0.04 * k, 0.08 * strike * k],
        bones: {
          Hips: [6, (24 * wind - 32 * strike) * k, 0],
          Spine: [8, (16 * wind - 24 * strike) * k, 0],
          Chest: [6, (14 * wind - 26 * strike) * k, 0],
          Head: [-8, (-18 * wind + 26 * strike) * k, 0],
          UpperArm_R: [0, (-25 * wind + 76 * strike) * k, 38 - 28 * strike * k],
          ForeArm_R: [0, 82 - 74 * strike * k, 0],
          UpperArm_L: [0, -32, -38],
          ForeArm_L: [0, -72, 0],
          UpLeg_L: [-20 - 10 * strike * k, 0, 6],
          Leg_L: [26 + 10 * strike * k, 0, 0],
          UpLeg_R: [16 + 10 * strike * k, 0, -6],
          Leg_R: [20, 0, 0],
        },
      };
    },
  },
  {
    id: 'sword_slash',
    name: 'Sword Slash',
    category: 'Combat',
    rigKind: 'humanoid',
    icon: 'swords',
    duration: 1.0,
    loop: true,
    description: 'Diagonal overhead weapon slash with follow-through.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      let raise = 0;
      let slash = 0;
      if (p < 0.35) {
        raise = Math.sin((p / 0.35) * (Math.PI / 2));
      } else if (p < 0.62) {
        const u = (p - 0.35) / 0.27;
        raise = 1 - u;
        slash = Math.sin(u * (Math.PI / 2));
      } else {
        const u = (p - 0.62) / 0.38;
        slash = Math.cos(u * (Math.PI / 2));
      }
      return {
        hipsOffset: [0, -0.05 * k, 0.07 * slash * k],
        bones: {
          Hips: [6 + 8 * slash * k, (25 * raise - 38 * slash) * k, 0],
          Spine: [(-8 * raise + 16 * slash) * k, (15 * raise - 25 * slash) * k, 0],
          Chest: [(-10 * raise + 14 * slash) * k, (15 * raise - 22 * slash) * k, 0],
          Head: [(10 * raise - 14 * slash) * k, (-18 * raise + 24 * slash) * k, 0],
          UpperArm_R: [0, (-15 * raise + 72 * slash) * k, -52 * raise + 48 * slash * k],
          ForeArm_R: [0, 35 - 20 * slash * k, 0],
          UpperArm_L: [0, -24, -40],
          ForeArm_L: [0, -52, 0],
          UpLeg_L: [-22 - 12 * slash * k, 0, 6],
          Leg_L: [28 + 12 * slash * k, 0, 0],
          UpLeg_R: [16 + 10 * slash * k, 0, -6],
          Leg_R: [18, 0, 0],
        },
      };
    },
  },
  {
    id: 'kick',
    name: 'Front Kick',
    category: 'Combat',
    rigKind: 'humanoid',
    icon: 'footprints',
    duration: 0.95,
    loop: true,
    description: 'High martial-arts front snap kick with leaning counterbalance.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      const kick = p > 0.15 && p < 0.75 ? Math.sin(((p - 0.15) / 0.6) * Math.PI) : 0;
      const snap = Math.pow(kick, 0.7);
      return {
        hipsOffset: [0, 0.02 * snap * k, 0],
        bones: {
          Hips: [-14 * snap * k, -18 * snap * k, -8 * snap * k],
          Spine: [-12 * snap * k, 12 * snap * k, 6 * snap * k],
          Chest: [-8 * snap * k, 10 * snap * k, 0],
          Head: [18 * snap * k, 0, 0],
          UpperArm_L: [0, -30, -36 - 10 * snap * k],
          ForeArm_L: [0, -58, 0],
          UpperArm_R: [0, 22 - 28 * snap * k, 36 + 12 * snap * k],
          ForeArm_R: [0, 54, 0],
          UpLeg_R: [-80 * snap * k, 0, 0],
          Leg_R: [10 + 48 * (kick - snap * 0.85) * k, 0, 0],
          Foot_R: [-20 * snap * k, 0, 0],
          UpLeg_L: [6 * snap * k, 0, 4],
          Leg_L: [12, 0, 0],
        },
      };
    },
  },
  {
    id: 'hit_react',
    name: 'Hit React',
    category: 'Combat',
    rigKind: 'humanoid',
    icon: 'alert-triangle',
    duration: 0.8,
    loop: false,
    description: 'Quick torso recoil and recovery after taking an impact.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      const impact = Math.sin(Math.min(1, p * 1.4) * Math.PI) * (1 - p * 0.45);
      return {
        hipsOffset: [0, -0.03 * impact * k, -0.14 * impact * k],
        bones: {
          Hips: [-12 * impact * k, 12 * impact * k, 0],
          Spine: [-22 * impact * k, 10 * impact * k, 6 * impact * k],
          Chest: [-18 * impact * k, 8 * impact * k, 0],
          Head: [-26 * impact * k, -12 * impact * k, 8 * impact * k],
          UpperArm_L: [0, 22 * impact * k, -42 + 34 * impact * k],
          ForeArm_L: [0, -32 * impact * k, 0],
          UpperArm_R: [0, -20 * impact * k, 42 - 34 * impact * k],
          ForeArm_R: [0, 28 * impact * k, 0],
          UpLeg_L: [-14 * impact * k, 0, 4],
          Leg_L: [22 * impact * k, 0, 0],
          UpLeg_R: [10 * impact * k, 0, -4],
          Leg_R: [16 * impact * k, 0, 0],
        },
      };
    },
  },

  // ==================== EMOTES ====================
  {
    id: 'wave',
    name: 'Friendly Wave',
    category: 'Emotes',
    rigKind: 'humanoid',
    icon: 'hand',
    duration: 1.8,
    loop: true,
    description: 'Cheerful raised-hand wave with friendly head tilt.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      const wag = sin2(p);
      const sway = sin(p);
      return {
        hipsOffset: [0, 0.01 * sway * k, 0],
        bones: {
          Hips: [0, 4 * sway * k, -3 * sway * k],
          Spine: [0, -3 * sway * k, 4 * sway * k],
          Chest: [-3, 0, 4 * sway * k],
          Head: [-4, 6 * sway * k, -8 + 4 * sway * k],
          UpperArm_R: [0, 12, -46 + 10 * wag * k],
          ForeArm_R: [0, 18, -32 + 22 * wag * k],
          Hand_R: [0, 0, 14 * wag * k],
          UpperArm_L: [0, -6, -46],
          ForeArm_L: [0, -14, 0],
          UpLeg_L: [0, 0, 3],
          UpLeg_R: [0, 0, -3],
        },
      };
    },
  },
  {
    id: 'cheer',
    name: 'Victory Cheer',
    category: 'Emotes',
    rigKind: 'humanoid',
    icon: 'trophy',
    duration: 1.4,
    loop: true,
    description: 'Celebratory fists-in-the-air bounce and pump.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      const pump = Math.abs(sin(p));
      const sway = sin(p);
      return {
        hipsOffset: [0, 0.08 * pump * k, 0],
        bones: {
          Hips: [-4 * pump * k, 6 * sway * k, 0],
          Spine: [-8 * pump * k, 0, 5 * sway * k],
          Chest: [-10 * pump * k, 0, 4 * sway * k],
          Head: [-14 * pump * k, 6 * sway * k, 0],
          UpperArm_L: [0, -14, 42 + 16 * pump * k],
          ForeArm_L: [0, -24 + 12 * pump * k, 0],
          UpperArm_R: [0, 14, -42 - 16 * pump * k],
          ForeArm_R: [0, 24 - 12 * pump * k, 0],
          UpLeg_L: [-12 * (1 - pump) * k, 0, 6],
          Leg_L: [22 * (1 - pump) * k, 0, 0],
          UpLeg_R: [-12 * (1 - pump) * k, 0, -6],
          Leg_R: [22 * (1 - pump) * k, 0, 0],
        },
      };
    },
  },
  {
    id: 'dance',
    name: 'Groove Dance',
    category: 'Emotes',
    rigKind: 'humanoid',
    icon: 'music',
    duration: 1.6,
    loop: true,
    description: 'Rhythmic hip-sway dance loop with alternating arm grooves.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      const s = sin(p);
      const b = Math.abs(sin2(p));
      return {
        hipsOffset: [0.05 * s * k, -0.04 + 0.05 * b * k, 0],
        bones: {
          Hips: [4, 18 * s * k, -10 * s * k],
          Spine: [6 * b * k, -12 * s * k, 8 * s * k],
          Chest: [-4, -14 * s * k, 8 * s * k],
          Head: [6 * b * k, 10 * s * k, -8 * s * k],
          UpperArm_L: [0, -26 + 24 * s * k, -34 + 22 * b * k],
          ForeArm_L: [0, -58 - 18 * s * k, 0],
          UpperArm_R: [0, 26 + 24 * s * k, 34 - 22 * b * k],
          ForeArm_R: [0, 58 - 18 * s * k, 0],
          UpLeg_L: [-14 - 14 * s * k, 0, 8],
          Leg_L: [24 + 14 * b * k, 0, 0],
          UpLeg_R: [-14 + 14 * s * k, 0, -8],
          Leg_R: [24 + 14 * b * k, 0, 0],
        },
      };
    },
  },
  {
    id: 'sit',
    name: 'Sit Relaxed',
    category: 'Emotes',
    rigKind: 'humanoid',
    icon: 'armchair',
    duration: 2.8,
    loop: true,
    description: 'Seated pose with gentle breathing and relaxed hands on lap.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      const b = sin(p);
      return {
        hipsOffset: [0, -0.32, 0],
        bones: {
          Hips: [-6, 0, 0],
          Spine: [6 + 2 * b * k, 0, 0],
          Chest: [4 + 2 * b * k, 0, 0],
          Head: [-4, 5 * cos(p) * k, 2 * b * k],
          UpperArm_L: [0, -28, -46],
          ForeArm_L: [0, -42, 0],
          UpperArm_R: [0, 28, 46],
          ForeArm_R: [0, 42, 0],
          UpLeg_L: [-82, 0, 6],
          Leg_L: [84, 0, 0],
          Foot_L: [-6, 0, 0],
          UpLeg_R: [-82, 0, -6],
          Leg_R: [84, 0, 0],
          Foot_R: [-6, 0, 0],
        },
      };
    },
  },

  // ==================== QUADRUPED / CREATURE ====================
  {
    id: 'quad_idle',
    name: 'Creature Idle',
    category: 'Creature',
    rigKind: 'quadruped',
    icon: 'paw-print',
    duration: 2.2,
    loop: true,
    description: 'Quadruped breathing idle with gentle tail wag and head look.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      const b = sin(p);
      const wag = sin2(p);
      return {
        hipsOffset: [0, 0.012 * b * k, 0],
        bones: {
          Pelvis: [1.5 * b * k, 0, 0],
          Spine: [2 * b * k, 0, 0],
          Spine1: [2 * b * k, 0, 0],
          Chest: [2 * b * k, 0, 0],
          Neck: [-3 * b * k, 6 * cos(p) * k, 0],
          Head: [2 * b * k, 8 * cos(p) * k, 0],
          Tail: [4, 22 * wag * k, 0],
          Tail_1: [4, 18 * wag * k, 0],
          Tail_2: [4, 24 * wag * k, 0],
        },
      };
    },
  },
  {
    id: 'quad_walk',
    name: 'Creature Walk',
    category: 'Creature',
    rigKind: 'quadruped',
    icon: 'footprints',
    duration: 1.0,
    loop: true,
    description: 'Four-legged diagonal gait walk cycle with tail sway.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      const s = sin(p);
      const c = cos(p);
      return {
        hipsOffset: [0, 0.025 * Math.abs(s) * k, 0],
        bones: {
          Hips: [3 * s * k, 5 * s * k, 0],
          Pelvis: [3 * s * k, 5 * s * k, 0],
          Spine: [-3 * s * k, -6 * s * k, 0],
          Spine1: [-3 * s * k, -6 * s * k, 0],
          Chest: [2 * s * k, 4 * s * k, 0],
          Neck: [-5 * s * k, 4 * s * k, 0],
          Head: [5 * s * k, -4 * s * k, 0],
          Tail: [6, 18 * s * k, 0],
          Tail_1: [6, 14 * s * k, 0],
          Tail_2: [6, 18 * c * k, 0],
          FrontLeg_L: [28 * s * k, 0, 0],
          FrontShin_L: [-Math.max(0, -c) * 38 * k, 0, 0],
          FrontLeg_R: [-28 * s * k, 0, 0],
          FrontShin_R: [-Math.max(0, c) * 38 * k, 0, 0],
          BackLeg_L: [-28 * s * k, 0, 0],
          BackShin_L: [-Math.max(0, c) * 36 * k, 0, 0],
          BackLeg_R: [28 * s * k, 0, 0],
          BackShin_R: [-Math.max(0, -c) * 36 * k, 0, 0],
        },
      };
    },
  },
  {
    id: 'quad_trot',
    name: 'Creature Trot',
    category: 'Creature',
    rigKind: 'quadruped',
    icon: 'wind',
    duration: 0.65,
    loop: true,
    description: 'Brisk four-legged trot/gallop with expressive spine flex.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      const s = sin(p);
      const c = cos(p);
      return {
        hipsOffset: [0, 0.055 * cos2(p) * k, 0],
        bones: {
          Hips: [8 * s * k, 0, 0],
          Pelvis: [8 * s * k, 0, 0],
          Spine: [-12 * s * k, 0, 0],
          Spine1: [-12 * s * k, 0, 0],
          Chest: [6 * s * k, 0, 0],
          Neck: [10 * s * k, 0, 0],
          Head: [-8 * s * k, 0, 0],
          Tail: [14 * c * k, 0, 0],
          Tail_1: [12 * c * k, 0, 0],
          Tail_2: [16 * s * k, 0, 0],
          FrontLeg_L: [46 * s * k, 0, 0],
          FrontShin_L: [-Math.max(0, -c) * 62 * k, 0, 0],
          FrontLeg_R: [46 * sin(p + 0.15) * k, 0, 0],
          FrontShin_R: [-Math.max(0, -cos(p + 0.15)) * 62 * k, 0, 0],
          BackLeg_L: [-46 * s * k, 0, 0],
          BackShin_L: [-Math.max(0, c) * 58 * k, 0, 0],
          BackLeg_R: [-46 * sin(p + 0.15) * k, 0, 0],
          BackShin_R: [-Math.max(0, cos(p + 0.15)) * 58 * k, 0, 0],
        },
      };
    },
  },

  // ==================== SPINE / PROP CHAIN ====================
  {
    id: 'spine_sway',
    name: 'Wind Sway',
    category: 'Props',
    rigKind: 'spine_chain',
    icon: 'wind',
    duration: 2.0,
    loop: true,
    description: 'Organic wave propagation along a spine, tail, banner, or tentacle chain.',
    evaluate: (p, prm) => {
      const k = prm.intensity;
      return {
        bones: {
          Segment_1: [10 * sin(p) * k, 0, 14 * sin(p) * k],
          Segment_2: [14 * sin(p - 0.18) * k, 0, 18 * sin(p - 0.18) * k],
          Segment_3: [18 * sin(p - 0.36) * k, 0, 24 * sin(p - 0.36) * k],
          Tip: [22 * sin(p - 0.54) * k, 0, 28 * sin(p - 0.54) * k],
          Chain_1: [8 * sin(p) * k, 0, 12 * sin(p) * k],
          Chain_2: [10 * sin(p - 0.15) * k, 0, 16 * sin(p - 0.15) * k],
          Chain_3: [12 * sin(p - 0.3) * k, 0, 20 * sin(p - 0.3) * k],
          Chain_4: [14 * sin(p - 0.45) * k, 0, 24 * sin(p - 0.45) * k],
          Chain_5: [16 * sin(p - 0.6) * k, 0, 26 * sin(p - 0.6) * k],
        },
      };
    },
  },
];

/**
 * Mirrors a bone name between Left (_L) and Right (_R) conventions.
 */
function mirrorBoneName(name: string): string {
  if (name.endsWith('_L')) return `${name.slice(0, -2)}_R`;
  if (name.endsWith('_R')) return `${name.slice(0, -2)}_L`;
  if (name.endsWith('.L')) return `${name.slice(0, -2)}.R`;
  if (name.endsWith('.R')) return `${name.slice(0, -2)}.L`;
  if (name.includes('Left')) return name.replace('Left', 'Right');
  if (name.includes('Right')) return name.replace('Right', 'Left');
  return name;
}

/**
 * Detects whether a skeleton is Humanoid, Quadruped, or Spine Chain based on its bone names.
 */
export function detectSkeletonRigKind(skeleton: Skeleton): CharacterRigKind {
  const names = skeleton.bones.map((b) => b.name.toLowerCase());
  if (names.some((n) => n.includes('frontleg') || n.includes('backleg') || n.includes('tail_1'))) {
    return 'quadruped';
  }
  if (
    names.some(
      (n) =>
        n.includes('upperarm') ||
        n.includes('upleg') ||
        n.includes('hips') ||
        n.includes('mixamorig') ||
        resolveCanonicalBoneKey(n) !== null
    )
  ) {
    return 'humanoid';
  }
  return 'spine_chain';
}

/**
 * Extracts the orthonormal 3x3 basis matrix (columns normalized to unit length)
 * from a 4x4 world matrix. Works identically for proper rotations (det = +1)
 * and reflected glTF __root__ transforms (det = -1) without Euler/decompose ambiguity.
 */
export function extractOrthonormalBasis(m: Matrix): Matrix {
  const e = m.m;
  const c0 = new Vector3(e[0], e[1], e[2]);
  const c1 = new Vector3(e[4], e[5], e[6]);
  const c2 = new Vector3(e[8], e[9], e[10]);
  if (c0.lengthSquared() > 1e-10) c0.normalize();
  if (c1.lengthSquared() > 1e-10) c1.normalize();
  if (c2.lengthSquared() > 1e-10) c2.normalize();
  return Matrix.FromValues(
    c0.x, c0.y, c0.z, 0,
    c1.x, c1.y, c1.z, 0,
    c2.x, c2.y, c2.z, 0,
    0, 0, 0, 1
  );
}

/**
 * Conjugates a world-space delta quaternion into a bone's parent-local frame via
 * R_local = O * R_world * O^T (in Babylon row-vector convention where v_world = v_local * O),
 * guaranteeing det(R_local) = +1 for both proper and reflected (glTF __root__) parents.
 */
export function conjugateWorldQuatToParentLocal(
  worldDeltaQ: Quaternion,
  parentWorldBasis: Matrix
): Quaternion {
  const rWorld = Matrix.Identity();
  worldDeltaQ.toRotationMatrix(rWorld);
  const basisT = Matrix.Transpose(parentWorldBasis);
  // In Babylon row-vector convention:
  // v_world = v_local * O, v_world' = v_world * R_world = v_local * (O * R_world)
  // v_local' = v_world' * O^T = v_local * (O * R_world * O^T)
  const rLocal = parentWorldBasis.multiply(rWorld).multiply(basisT);
  return Quaternion.FromRotationMatrix(rLocal);
}

/**
 * Ensures every bone in a skeleton has a linked TransformNode and records its rest pose
 * (including orthonormal parent world basis) in metadata so animations compose cleanly
 * on both Auto-Rigged skeletons and imported Mixamo/Unity/Unreal rigs.
 */
export function ensureBoneRestPoseMetadata(skeleton: Skeleton): void {
  for (const bone of skeleton.bones) {
    const tNode = bone.getTransformNode();
    if (!tNode) continue;
    if (!tNode.metadata) tNode.metadata = {};
    if (!tNode.metadata.restPosition) {
      tNode.metadata.restPosition = [tNode.position.x, tNode.position.y, tNode.position.z];
    }
    if (!tNode.metadata.restRotationQuat) {
      const q = tNode.rotationQuaternion
        ? tNode.rotationQuaternion.clone()
        : Quaternion.RotationYawPitchRoll(tNode.rotation.y, tNode.rotation.x, tNode.rotation.z);
      tNode.metadata.restRotationQuat = [q.x, q.y, q.z, q.w];
    }
    if (!tNode.rotationQuaternion) {
      const rq: number[] = tNode.metadata.restRotationQuat;
      tNode.rotationQuaternion = new Quaternion(rq[0], rq[1], rq[2], rq[3]);
    }
    if (!tNode.metadata.restParentWorldBasis) {
      const parent = tNode.parent as TransformNode | null;
      if (parent && typeof parent.computeWorldMatrix === 'function') {
        const pm = parent.computeWorldMatrix(true);
        const basis = extractOrthonormalBasis(pm);
        tNode.metadata.restParentWorldBasis = Array.from(basis.m);
      } else {
        tNode.metadata.restParentWorldBasis = Array.from(Matrix.Identity().m);
      }
    }
  }
}

export function resetSkeletonToBindPose(skeleton: Skeleton): void {
  for (const bone of skeleton.bones) {
    const tNode = bone.getTransformNode();
    if (!tNode) continue;
    const rp: number[] | undefined = tNode.metadata?.restPosition;
    const rq: number[] | undefined = tNode.metadata?.restRotationQuat;
    if (rp && rp.length === 3) {
      tNode.position.set(rp[0], rp[1], rp[2]);
    }
    if (rq && rq.length === 4) {
      if (tNode.rotationQuaternion) {
        tNode.rotationQuaternion.set(rq[0], rq[1], rq[2], rq[3]);
      } else {
        tNode.rotationQuaternion = new Quaternion(rq[0], rq[1], rq[2], rq[3]);
      }
    } else if (tNode.rotationQuaternion) {
      tNode.rotationQuaternion.set(0, 0, 0, 1);
    } else {
      tNode.rotation.set(0, 0, 0);
    }
    if (typeof tNode.computeWorldMatrix === 'function') {
      tNode.computeWorldMatrix(true);
    }
  }
  if (typeof skeleton.prepare === 'function') {
    skeleton.prepare(true);
  }
}

function findMatchingBone(skeleton: Skeleton, targetName: string): Bone | null {
  const lower = targetName.toLowerCase();
  // 1. Exact match
  for (const b of skeleton.bones) {
    if (b.name.toLowerCase() === lower) return b;
  }
  // 2. Canonical anatomical match (handles mixamorig:LeftArm, mixamorig6Hips, Unity/Unreal/BVH)
  const targetCanon = resolveCanonicalBoneKey(targetName);
  if (targetCanon) {
    for (const b of skeleton.bones) {
      if (resolveCanonicalBoneKey(b.name) === targetCanon) {
        return b;
      }
    }
  }
  // 3. Suffix match fallback
  for (const b of skeleton.bones) {
    const clean = b.name.toLowerCase().replace(/^.*[:._]/, '');
    if (clean === lower) return b;
  }
  return null;
}

/**
 * Character Animation Service: live preview, Mixamo-style parameter tuning,
 * clip stacking into Babylon.js AnimationGroups, crossfading, and AI motion baking.
 */
export class CharacterAnimationService {
  public readonly motionLibrary = new MotionSetLibrary();
  public params: CharacterMotionParams = { ...DEFAULT_CHARACTER_MOTION_PARAMS };
  public activePreviewClipId: string | null = null;
  public activePreviewPack: MotionPackClip | null = null;
  public activeRetargetedClipName: string | null = null;
  private retargetedPacks: Map<string, MotionPackClip> = new Map();
  private previewGroup: AnimationGroup | null = null;
  private previewSkeleton: Skeleton | null = null;
  private previewRequestSeq = 0;
  private pendingPreviewCount = 0;
  private crossfadeObserver: any = null;

  constructor(private readonly service: MeshEditorService) {}

  public registerRetargetedPack(clipName: string, pack: MotionPackClip): void {
    this.retargetedPacks.set(clipName, pack);
    this.activeRetargetedClipName = clipName;
  }

  public getRetargetedPack(clipName: string): MotionPackClip | undefined {
    return this.retargetedPacks.get(clipName);
  }

  /**
   * Live-retunes the currently active retargeted AnimationGroup with the latest
   * params (Arm Space, Speed, Intensity, Posture, Mirror L/R, In-Place).
   */
  public async retuneActiveRetargetedClip(speedOnly = false): Promise<boolean> {
    const clipName =
      this.activeRetargetedClipName || this.service.activeAnimationGroup?.name || null;
    if (!clipName) return false;

    const existing = this.service.scene.animationGroups.find((ag) => ag.name === clipName);
    if (speedOnly && existing) {
      existing.speedRatio = Math.max(0.1, Math.min(3.0, this.params.speed));
      return true;
    }

    const pack = this.retargetedPacks.get(clipName);
    const rigged = this.getActiveRiggedMesh();
    if (!pack || !rigged?.skeleton) return false;

    await applyMotionPackToSkeleton(this.service, rigged.skeleton, pack, {
      clipName,
      useAIFallback: false,
      tuning: this.params,
      autoPlay: true,
    });
    return true;
  }

  /**
   * Resolves a rigged mesh & skeleton from the current selection or scene.
   */
  public getActiveRiggedMesh(preferredMesh?: AbstractMesh | null): AbstractMesh | null {
    const candidates: Array<AbstractMesh | null | undefined> = [
      preferredMesh,
      this.service.weightPaintController?.getActiveTargetMesh?.(),
      this.service.selectedMesh,
    ];
    for (const node of this.service.selectedNodes || []) {
      if (!node || node.isDisposed()) continue;
      if (node instanceof AbstractMesh) {
        candidates.push(node);
      }
      if (typeof node.getChildMeshes === 'function') {
        candidates.push(...node.getChildMeshes(false));
      }
    }
    candidates.push(...this.service.scene.meshes);

    for (const m of candidates) {
      if (m && !m.isDisposed() && m.skeleton && m.skeleton.bones.length > 0) {
        return m;
      }
    }
    return null;
  }

  public hasActivePreview(): boolean {
    return Boolean(
      this.previewGroup ||
        this.activePreviewClipId ||
        this.activePreviewPack ||
        this.pendingPreviewCount > 0
    );
  }

  public stopPreview(resetPose = false): void {
    this.previewRequestSeq++;
    if (this.previewGroup) {
      this.previewGroup.stop();
      this.previewGroup.dispose();
      this.previewGroup = null;
    }
    const targetSkeleton =
      this.previewSkeleton &&
      (!Array.isArray(this.service.scene.skeletons) ||
        this.service.scene.skeletons.includes(this.previewSkeleton))
        ? this.previewSkeleton
        : null;
    this.previewSkeleton = null;
    this.activePreviewClipId = null;
    this.activePreviewPack = null;
    if (resetPose) {
      const skeleton = targetSkeleton || this.getActiveRiggedMesh()?.skeleton || null;
      if (skeleton) {
        resetSkeletonToBindPose(skeleton);
      }
    }
  }

  /**
   * Plays a live preview of a MotionPackClip (from a CC0 set or imported Custom Set)
   * without permanently adding it to the character's Applied Clips stack until "+ Add Clip".
   */
  public async previewMotionPack(
    pack: MotionPackClip,
    preferredMesh?: AbstractMesh | null
  ): Promise<AnimationGroup> {
    const rigged = this.getActiveRiggedMesh(preferredMesh);
    if (!rigged?.skeleton) {
      throw new Error('Select a rigged character first (use Rigging & Weight Paint to auto-rig).');
    }
    if (this.service.weightPaintController?.isActive) {
      this.service.weightPaintController.setActive(false);
    }
    for (const ag of this.service.scene.animationGroups) {
      ag.stop();
    }
    this.stopPreview(true);

    const requestToken = ++this.previewRequestSeq;
    this.pendingPreviewCount++;
    const previewName = `__char_preview_pack_${pack.name}`;
    let res: Awaited<ReturnType<typeof applyMotionPackToSkeleton>>;
    try {
      res = await applyMotionPackToSkeleton(this.service, rigged.skeleton, pack, {
        clipName: previewName,
        useAIFallback: false,
        tuning: this.params,
        autoPlay: true,
      });
    } finally {
      this.pendingPreviewCount = Math.max(0, this.pendingPreviewCount - 1);
    }
    const group = res.animationGroup;
    // Keep preview out of public scene.animationGroups until permanently added
    const idx = this.service.scene.animationGroups.indexOf(group);
    if (idx !== -1) {
      this.service.scene.animationGroups.splice(idx, 1);
    }
    this.retargetedPacks.delete(previewName);
    this.activeRetargetedClipName = null;
    this.service.loadAnimationsFromScene();

    if (requestToken !== this.previewRequestSeq) {
      group.stop();
      group.dispose();
      if (!this.previewGroup && rigged.skeleton) {
        resetSkeletonToBindPose(rigged.skeleton);
      }
      return group;
    }

    this.previewGroup = group;
    this.previewSkeleton = rigged.skeleton;
    this.activePreviewPack = pack;
    this.activePreviewClipId = null;
    return group;
  }

  /**
   * Permanently adds a MotionPackClip (from any CC0 or Custom Set) to the character's
   * Applied Clips stack with current Live Motion Tuning parameters.
   */
  public async applyMotionPackClip(
    pack: MotionPackClip,
    customName?: string,
    preferredMesh?: AbstractMesh | null
  ): Promise<AnimationGroup> {
    const rigged = this.getActiveRiggedMesh(preferredMesh);
    if (!rigged?.skeleton) {
      throw new Error('Select a rigged character first (use Rigging & Weight Paint to auto-rig).');
    }
    this.stopPreview(true);
    const finalName = (customName || pack.name).trim();
    const res = await applyMotionPackToSkeleton(this.service, rigged.skeleton, pack, {
      clipName: finalName,
      useAIFallback: true,
      tuning: this.params,
      autoPlay: true,
    });
    return res.animationGroup;
  }

  /**
   * Analyzes a skeleton's parent coordinate handedness (e.g. glTF __root__ with
   * scaling.z = -1 and 180° Y rotation), bind-pose arm slope (T-pose vs A-pose),
   * and hips height for proportional root motion.
   */
  private analyzeSkeletonFrame(skeleton: Skeleton): {
    sx: number;
    sy: number;
    sz: number;
    rxSign: number;
    rySign: number;
    rzSign: number;
    bindArmDropDeg: number;
    hipsHeightScale: number;
  } {
    let sx = 1;
    let sy = 1;
    let sz = 1;

    const rootNode = skeleton.bones[0]?.getTransformNode();
    const parentNode = rootNode?.parent as TransformNode | null;
    if (parentNode && typeof parentNode.computeWorldMatrix === 'function') {
      const pm = parentNode.computeWorldMatrix(true);
      const wx = Vector3.TransformNormal(Vector3.Right(), pm);
      const wy = Vector3.TransformNormal(Vector3.Up(), pm);
      const wz = Vector3.TransformNormal(Vector3.Forward(), pm);
      if (Math.abs(wx.x) > 1e-4) sx = wx.x < 0 ? -1 : 1;
      if (Math.abs(wy.y) > 1e-4) sy = wy.y < 0 ? -1 : 1;
      if (Math.abs(wz.z) > 1e-4) sz = wz.z < 0 ? -1 : 1;
    }

    // Measure bind-pose arm drop angle in WORLD space (0° = T-pose, ~35-45° = A-pose)
    let bindArmDropDeg = 0;
    const upperL = findMatchingBone(skeleton, 'UpperArm_L')?.getTransformNode();
    const foreL = findMatchingBone(skeleton, 'ForeArm_L')?.getTransformNode();
    if (upperL && foreL) {
      upperL.computeWorldMatrix(true);
      foreL.computeWorldMatrix(true);
      const uPos = upperL.getAbsolutePosition();
      const fPos = foreL.getAbsolutePosition();
      const dx = Math.abs(fPos.x - uPos.x);
      const dy = uPos.y - fPos.y; // positive when elbow is below shoulder in world Y
      if (dx > 1e-4 || Math.abs(dy) > 1e-4) {
        bindArmDropDeg = Math.max(0, Math.min(75, Math.atan2(dy, Math.max(1e-4, dx)) * (180 / Math.PI)));
      }
    }

    // Measure hips height in WORLD space to scale vertical/horizontal hips offsets proportionally
    let hipsHeightScale = 1.0;
    const hipsNode = findMatchingBone(skeleton, 'Hips')?.getTransformNode();
    const footNode = findMatchingBone(skeleton, 'Foot_L')?.getTransformNode();
    if (hipsNode) {
      hipsNode.computeWorldMatrix(true);
      const hipsY = hipsNode.getAbsolutePosition().y;
      const baseY = footNode ? (footNode.computeWorldMatrix(true), footNode.getAbsolutePosition().y) : 0;
      const hipsH = Math.abs(hipsY - baseY);
      if (hipsH > 0.05) {
        hipsHeightScale = Math.max(0.25, Math.min(1.5, hipsH / 0.9));
      }
    }

    return {
      sx,
      sy,
      sz,
      rxSign: sy * sz,
      rySign: sx * sz,
      rzSign: sx * sy,
      bindArmDropDeg,
      hipsHeightScale,
    };
  }

  /**
   * Builds a native Babylon.js AnimationGroup from a procedural clip definition.
   */
  public buildProceduralAnimationGroup(
    skeleton: Skeleton,
    clipDef: ProceduralClipDefinition,
    params: CharacterMotionParams,
    groupName: string,
    fps = 30
  ): AnimationGroup {
    ensureBoneRestPoseMetadata(skeleton);
    resetSkeletonToBindPose(skeleton);
    const frameInfo = this.analyzeSkeletonFrame(skeleton);
    const scene = this.service.scene;

    // Remove existing group with same name
    const existing = scene.animationGroups.find((ag) => ag.name === groupName);
    if (existing) {
      existing.stop();
      existing.dispose();
    }

    const effectiveDuration = Math.max(0.25, clipDef.duration / Math.max(0.2, params.speed));
    const totalFrames = Math.max(6, Math.round(effectiveDuration * fps));
    const group = new AnimationGroup(groupName, scene);

    // Pre-sample frames to collect which bones are animated
    const sampledFrames: Array<{
      frame: number;
      hipsOffset?: [number, number, number];
      bones: Record<string, [number, number, number]>;
    }> = [];
    const animatedBoneNames = new Set<string>();

    for (let f = 0; f <= totalFrames; f++) {
      const p = f / totalFrames;
      const sample = clipDef.evaluate(p, params);
      const adjustedBones: Record<string, [number, number, number]> = {};

      for (const [rawName, rawAngles] of Object.entries(sample.bones)) {
        const boneName = params.mirror ? mirrorBoneName(rawName) : rawName;
        let rx = rawAngles[0];
        let ry = params.mirror ? -rawAngles[1] : rawAngles[1];
        let rz = params.mirror ? -rawAngles[2] : rawAngles[2];

        // Compensate for A-pose bind arm slope + Mixamo-style Arm Space & Posture overrides
        const canonBone = resolveCanonicalBoneKey(boneName);
        if (canonBone === 'UpperArm_L') {
          rz += frameInfo.bindArmDropDeg + params.armSpace;
        } else if (canonBone === 'UpperArm_R') {
          rz -= frameInfo.bindArmDropDeg + params.armSpace;
        } else if (canonBone === 'Spine' || canonBone === 'Chest') {
          rx += params.posture * 0.5;
        }

        // Keep world-space Euler deltas; per-bone parent-world conjugation is applied below
        adjustedBones[boneName] = [rx, ry, rz];
        animatedBoneNames.add(boneName);
      }

      const hipsOffset = sample.hipsOffset
        ? ([
            (params.mirror ? -sample.hipsOffset[0] : sample.hipsOffset[0]) *
              frameInfo.hipsHeightScale,
            sample.hipsOffset[1] * frameInfo.hipsHeightScale,
            sample.hipsOffset[2] * frameInfo.hipsHeightScale,
          ] as [number, number, number])
        : undefined;

      sampledFrames.push({ frame: f, hipsOffset, bones: adjustedBones });
    }

    // Detect target skeleton's world-space LeftArm X sign and Forward Facing Z sign.
    // Built-in procedural clips are authored in source frame: LeftArm at +X, facing +Z.
    // Standard Babylon left-handed upright humanoid facing +Z has LeftArm at -X.
    let dstLeftArmSignX = -1;
    let dstLeftArmDetected = false;
    const upperLNode = findMatchingBone(skeleton, 'UpperArm_L')?.getTransformNode();
    const hipsNodeCheck = findMatchingBone(skeleton, 'Hips')?.getTransformNode();
    if (upperLNode && hipsNodeCheck) {
      upperLNode.computeWorldMatrix(true);
      hipsNodeCheck.computeWorldMatrix(true);
      const dx = upperLNode.getAbsolutePosition().x - hipsNodeCheck.getAbsolutePosition().x;
      if (Math.abs(dx) > 1e-4) {
        dstLeftArmSignX = dx < 0 ? -1 : 1;
        dstLeftArmDetected = true;
      }
    }

    let dstFacingSignZ = 0;
    const footLNode = findMatchingBone(skeleton, 'Foot_L')?.getTransformNode();
    const toeLNode = findMatchingBone(skeleton, 'Toe_L')?.getTransformNode();
    if (footLNode && toeLNode) {
      footLNode.computeWorldMatrix(true);
      toeLNode.computeWorldMatrix(true);
      const dz = toeLNode.getAbsolutePosition().z - footLNode.getAbsolutePosition().z;
      if (Math.abs(dz) > 1e-4) dstFacingSignZ = dz < 0 ? -1 : 1;
    }
    if (dstFacingSignZ === 0) {
      const footRNode = findMatchingBone(skeleton, 'Foot_R')?.getTransformNode();
      const toeRNode = findMatchingBone(skeleton, 'Toe_R')?.getTransformNode();
      if (footRNode && toeRNode) {
        footRNode.computeWorldMatrix(true);
        toeRNode.computeWorldMatrix(true);
        const dz = toeRNode.getAbsolutePosition().z - footRNode.getAbsolutePosition().z;
        if (Math.abs(dz) > 1e-4) dstFacingSignZ = dz < 0 ? -1 : 1;
      }
    }
    if (dstFacingSignZ === 0) {
      const headNode = findMatchingBone(skeleton, 'Head')?.getTransformNode();
      const faceNode = skeleton.bones
        .find((b) => /eye|nose|jaw/i.test(b.name))
        ?.getTransformNode();
      if (headNode && faceNode) {
        headNode.computeWorldMatrix(true);
        faceNode.computeWorldMatrix(true);
        const dz = faceNode.getAbsolutePosition().z - headNode.getAbsolutePosition().z;
        if (Math.abs(dz) > 1e-4) dstFacingSignZ = dz < 0 ? -1 : 1;
      }
    }
    if (dstFacingSignZ === 0) {
      // Standard Babylon left-handed upright humanoid: LeftArm at -X faces +Z, LeftArm at +X faces -Z
      dstFacingSignZ = dstLeftArmDetected ? -dstLeftArmSignX : 1;
    }

    // Exact 3D alignment from procedural source frame (+X left arm, +Z facing) to target (sX, sZ):
    // - (+1, +1) => Identity:        q' = (+qx, +qy, +qz, qw), pos' = (+dx, dy, +dz)
    // - (-1, +1) => YZ-plane mirror: q' = (+qx, -qy, -qz, qw), pos' = (-dx, dy, +dz)
    // - (+1, -1) => XY-plane mirror: q' = (-qx, -qy, +qz, qw), pos' = (+dx, dy, -dz)
    // - (-1, -1) => 180-deg Y rot:   q' = (-qx, +qy, -qz, qw), pos' = (-dx, dy, -dz)
    const sX = dstLeftArmSignX;
    const sZ = dstFacingSignZ;

    // Create Quaternion animations on each bone's linked TransformNode,
    // conjugating world-space delta rotations into each bone's exact parent-local frame
    // so both Auto-Rigged skeletons and imported Mixamo/Unity/Unreal rigs animate cleanly.
    for (const boneName of animatedBoneNames) {
      const bone = findMatchingBone(skeleton, boneName);
      const tNode: TransformNode | null = bone?.getTransformNode() || null;
      if (!tNode) continue;

      const rq: number[] = tNode.metadata?.restRotationQuat || [0, 0, 0, 1];
      const restQ = new Quaternion(rq[0], rq[1], rq[2], rq[3]);

      const basisArr: number[] | undefined = tNode.metadata?.restParentWorldBasis;
      const parentBasis =
        basisArr && basisArr.length === 16 ? Matrix.FromArray(basisArr) : Matrix.Identity();

      const rotAnim = new Animation(
        `${groupName}_${tNode.name}_rot`,
        'rotationQuaternion',
        fps,
        Animation.ANIMATIONTYPE_QUATERNION,
        Animation.ANIMATIONLOOPMODE_CYCLE
      );

      const keys: Array<{ frame: number; value: Quaternion }> = [];
      let prevQ: Quaternion | null = null;
      for (const sf of sampledFrames) {
        const deg = sf.bones[boneName] || [0, 0, 0];
        let worldDeltaQ = Quaternion.RotationYawPitchRoll(
          deg[1] * DEG_TO_RAD,
          deg[0] * DEG_TO_RAD,
          deg[2] * DEG_TO_RAD
        );
        if (sX !== 1 || sZ !== 1) {
          worldDeltaQ = new Quaternion(
            sZ * worldDeltaQ.x,
            sX * sZ * worldDeltaQ.y,
            sX * worldDeltaQ.z,
            worldDeltaQ.w
          );
        }
        const localDeltaQ = conjugateWorldQuatToParentLocal(worldDeltaQ, parentBasis);
        const finalQ = localDeltaQ.multiply(restQ);
        if (prevQ && Quaternion.Dot(prevQ, finalQ) < 0) {
          finalQ.scaleInPlace(-1);
        }
        prevQ = finalQ;
        keys.push({ frame: sf.frame, value: finalQ });
      }
      rotAnim.setKeys(keys);
      group.addTargetedAnimation(rotAnim, tNode);
    }

    // Animate Hips position offset converted into hipsNode.parent's local space
    // (automatically handles Mixamo's 0.01 cm-to-m parent scaling and glTF __root__ reflection)
    const hipsBone = findMatchingBone(skeleton, 'Hips') || skeleton.bones[0];
    const hipsNode = hipsBone?.getTransformNode() || null;
    if (hipsNode && sampledFrames.some((sf) => sf.hipsOffset)) {
      const rp: number[] = hipsNode.metadata?.restPosition || [
        hipsNode.position.x,
        hipsNode.position.y,
        hipsNode.position.z,
      ];
      const hipsParent = hipsNode.parent as TransformNode | null;
      const invHipsParentMat =
        hipsParent && typeof hipsParent.computeWorldMatrix === 'function'
          ? Matrix.Invert(hipsParent.computeWorldMatrix(true))
          : null;

      const posAnim = new Animation(
        `${groupName}_${hipsNode.name}_pos`,
        'position',
        fps,
        Animation.ANIMATIONTYPE_VECTOR3,
        Animation.ANIMATIONLOOPMODE_CYCLE
      );
      const posKeys: Array<{ frame: number; value: Vector3 }> = sampledFrames.map((sf) => {
        const off = sf.hipsOffset || [0, 0, 0];
        const worldOff = new Vector3(off[0] * sX, off[1], off[2] * sZ);
        const localOff = invHipsParentMat
          ? Vector3.TransformNormal(worldOff, invHipsParentMat)
          : worldOff;
        return {
          frame: sf.frame,
          value: new Vector3(rp[0] + localOff.x, rp[1] + localOff.y, rp[2] + localOff.z),
        };
      });
      posAnim.setKeys(posKeys);
      group.addTargetedAnimation(posAnim, hipsNode);
    }

    group.normalize(0, totalFrames);
    group.loopAnimation = clipDef.loop;
    return group;
  }

  /**
   * Builds a Babylon.js AnimationGroup from an AI-generated pose-to-pose motion plan
   * using C1-continuous Fritsch-Carlson cubic Hermite splines (zero stop-and-go stutter,
   * zero overshoot, seamless loop tangents, and automatic missing-bone interpolation).
   */
  public buildAICharacterAnimationGroup(
    skeleton: Skeleton,
    plan: AICharacterMotionPlan,
    params: CharacterMotionParams,
    groupName?: string,
    fps = 30
  ): AnimationGroup {
    // 1. Sort & deduplicate keyframes by normalized time t in [0, 1]
    const rawSorted = [...plan.keyframes].sort((a, b) => a.t - b.t);
    const kfs: typeof rawSorted = [];
    for (const kf of rawSorted) {
      if (kfs.length > 0 && Math.abs(kf.t - kfs[kfs.length - 1].t) < 1e-4) {
        kfs[kfs.length - 1] = kf;
      } else {
        kfs.push(kf);
      }
    }
    if (kfs.length === 0) {
      kfs.push({ t: 0, bones: {} }, { t: 1, bones: {} });
    }
    if (kfs[0].t > 1e-4) {
      kfs.unshift({
        t: 0,
        hipsOffset: kfs[0].hipsOffset ? { ...kfs[0].hipsOffset } : undefined,
        bones: { ...kfs[0].bones },
      });
    } else {
      kfs[0] = { ...kfs[0], t: 0 };
    }
    if (kfs[kfs.length - 1].t < 1 - 1e-4) {
      const endSrc = plan.loop ? kfs[0] : kfs[kfs.length - 1];
      kfs.push({
        t: 1,
        hipsOffset: endSrc.hipsOffset ? { ...endSrc.hipsOffset } : undefined,
        bones: { ...endSrc.bones },
      });
    } else {
      kfs[kfs.length - 1] = { ...kfs[kfs.length - 1], t: 1 };
    }

    const n = kfs.length;
    const times = kfs.map((k) => k.t);

    // 2. Collect all animated bone names and fill missing per-keyframe entries smoothly
    const allBoneNames = new Set<string>();
    for (const kf of kfs) {
      for (const bn of Object.keys(kf.bones)) {
        allBoneNames.add(bn);
      }
    }

    const boneSeries = new Map<string, [number[], number[], number[]]>();
    for (const bn of allBoneNames) {
      const presentIdx: number[] = [];
      for (let i = 0; i < n; i++) {
        if (kfs[i].bones[bn]) presentIdx.push(i);
      }
      const xs = new Array<number>(n);
      const ys = new Array<number>(n);
      const zs = new Array<number>(n);
      for (let i = 0; i < n; i++) {
        const direct = kfs[i].bones[bn];
        if (direct) {
          xs[i] = direct[0];
          ys[i] = direct[1];
          zs[i] = direct[2];
        } else {
          // Interpolate from nearest surrounding keyframes that specify this bone
          let prev = -1;
          let next = -1;
          for (const pi of presentIdx) {
            if (pi < i) prev = pi;
            if (pi > i && next === -1) next = pi;
          }
          if (prev !== -1 && next !== -1) {
            const alpha = (times[i] - times[prev]) / Math.max(1e-5, times[next] - times[prev]);
            const vp = kfs[prev].bones[bn]!;
            const vn = kfs[next].bones[bn]!;
            xs[i] = vp[0] + (vn[0] - vp[0]) * alpha;
            ys[i] = vp[1] + (vn[1] - vp[1]) * alpha;
            zs[i] = vp[2] + (vn[2] - vp[2]) * alpha;
          } else {
            const fallback = kfs[prev !== -1 ? prev : next !== -1 ? next : 0].bones[bn] || [0, 0, 0];
            xs[i] = fallback[0];
            ys[i] = fallback[1];
            zs[i] = fallback[2];
          }
        }
      }
      boneSeries.set(bn, [xs, ys, zs]);
    }

    const hipsX = kfs.map((k) => k.hipsOffset?.x || 0);
    const hipsY = kfs.map((k) => k.hipsOffset?.y || 0);
    const hipsZ = kfs.map((k) => k.hipsOffset?.z || 0);

    // 3. Precompute Fritsch-Carlson monotone cubic Hermite tangents for smooth C1 motion
    const computeTangents = (vals: number[], loop: boolean): number[] => {
      const m = new Array<number>(n).fill(0);
      if (n < 2) return m;
      const d = new Array<number>(n - 1);
      for (let i = 0; i < n - 1; i++) {
        d[i] = (vals[i + 1] - vals[i]) / Math.max(1e-5, times[i + 1] - times[i]);
      }
      for (let i = 1; i < n - 1; i++) {
        if (d[i - 1] * d[i] > 0) {
          m[i] = (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]);
        } else {
          m[i] = 0;
        }
      }
      if (loop && n >= 3) {
        const dPrev = d[n - 2];
        const dNext = d[0];
        const seam = dPrev * dNext > 0 ? (2 * dPrev * dNext) / (dPrev + dNext) : 0;
        m[0] = seam;
        m[n - 1] = seam;
      }
      return m;
    };

    const evalHermite = (vals: number[], tangents: number[], segIdx: number, u: number, h: number): number => {
      const u2 = u * u;
      const u3 = u2 * u;
      const h00 = 2 * u3 - 3 * u2 + 1;
      const h10 = u3 - 2 * u2 + u;
      const h01 = -2 * u3 + 3 * u2;
      const h11 = u3 - u2;
      return h00 * vals[segIdx] + h10 * h * tangents[segIdx] + h01 * vals[segIdx + 1] + h11 * h * tangents[segIdx + 1];
    };

    const boneTangents = new Map<string, [number[], number[], number[]]>();
    for (const [bn, [xs, ys, zs]] of boneSeries.entries()) {
      boneTangents.set(bn, [
        computeTangents(xs, plan.loop),
        computeTangents(ys, plan.loop),
        computeTangents(zs, plan.loop),
      ]);
    }
    const hipsTanX = computeTangents(hipsX, plan.loop);
    const hipsTanY = computeTangents(hipsY, plan.loop);
    const hipsTanZ = computeTangents(hipsZ, plan.loop);

    const def: ProceduralClipDefinition = {
      id: `ai_${Date.now()}`,
      name: groupName || plan.name,
      category: 'Emotes',
      rigKind: detectSkeletonRigKind(skeleton),
      icon: 'sparkles',
      duration: plan.duration,
      loop: plan.loop,
      description: plan.reasoning,
      evaluate: (p, prm) => {
        const clampedP = Math.max(0, Math.min(1, p));
        let segIdx = n - 2;
        for (let i = 0; i < n - 1; i++) {
          if (clampedP >= times[i] && clampedP <= times[i + 1]) {
            segIdx = i;
            break;
          }
        }
        const h = Math.max(1e-5, times[segIdx + 1] - times[segIdx]);
        const u = Math.max(0, Math.min(1, (clampedP - times[segIdx]) / h));

        const bones: Record<string, [number, number, number]> = {};
        for (const [bn, [xs, ys, zs]] of boneSeries.entries()) {
          const [tx, ty, tz] = boneTangents.get(bn)!;
          bones[bn] = [
            evalHermite(xs, tx, segIdx, u, h) * prm.intensity,
            evalHermite(ys, ty, segIdx, u, h) * prm.intensity,
            evalHermite(zs, tz, segIdx, u, h) * prm.intensity,
          ];
        }

        const hipsOffset: [number, number, number] = [
          evalHermite(hipsX, hipsTanX, segIdx, u, h) * prm.intensity,
          evalHermite(hipsY, hipsTanY, segIdx, u, h) * prm.intensity,
          evalHermite(hipsZ, hipsTanZ, segIdx, u, h) * prm.intensity,
        ];

        return { hipsOffset, bones };
      },
    };

    return this.buildProceduralAnimationGroup(
      skeleton,
      def,
      params,
      groupName || plan.name,
      fps
    );
  }

  /**
   * Plays a live preview of a library clip without permanently adding it to the scene stack.
   */
  public previewClip(
    clipId: string,
    preferredMesh?: AbstractMesh | null
  ): AnimationGroup | null {
    const rigged = this.getActiveRiggedMesh(preferredMesh);
    if (!rigged?.skeleton) {
      throw new Error('Select a rigged character first (use Rigging & Weight Paint to auto-rig).');
    }
    const clipDef = PROCEDURAL_CHARACTER_CLIPS.find((c) => c.id === clipId);
    if (!clipDef) {
      throw new Error(`Unknown character animation clip "${clipId}".`);
    }

    // Turn off Weight Paint heatmap overlay so user sees real character textures while previewing
    if (this.service.weightPaintController?.isActive) {
      this.service.weightPaintController.setActive(false);
    }

    // Stop any existing scene animations
    for (const ag of this.service.scene.animationGroups) {
      ag.stop();
    }
    this.stopPreview(true);

    const previewName = `__char_preview_${clipDef.id}`;
    const group = this.buildProceduralAnimationGroup(
      rigged.skeleton,
      clipDef,
      this.params,
      previewName
    );
    // Remove preview from public scene list so it doesn't pollute exports until applied
    const idx = this.service.scene.animationGroups.indexOf(group);
    if (idx !== -1) {
      this.service.scene.animationGroups.splice(idx, 1);
    }

    this.previewGroup = group;
    this.previewSkeleton = rigged.skeleton;
    this.activePreviewClipId = clipId;
    this.activePreviewPack = null;
    group.play(clipDef.loop);
    return group;
  }

  /**
   * Permanently adds (bakes) a library clip as a named AnimationGroup on the character.
   */
  public applyClipToCharacter(
    clipId: string,
    customName?: string,
    preferredMesh?: AbstractMesh | null
  ): AnimationGroup {
    const rigged = this.getActiveRiggedMesh(preferredMesh);
    if (!rigged?.skeleton) {
      throw new Error('Select a rigged character first (use Rigging & Weight Paint to auto-rig).');
    }
    const clipDef = PROCEDURAL_CHARACTER_CLIPS.find((c) => c.id === clipId);
    if (!clipDef) {
      throw new Error(`Unknown character animation clip "${clipId}".`);
    }

    this.stopPreview(true);
    const finalName = (customName || clipDef.name).trim();
    const group = this.buildProceduralAnimationGroup(
      rigged.skeleton,
      clipDef,
      this.params,
      finalName
    );

    this.service.loadAnimationsFromScene();
    this.service.selectAnimationGroup(group.name);
    group.play(clipDef.loop);
    return group;
  }

  /**
   * Smoothly crossfades from any currently playing AnimationGroup to the target clip name.
   */
  public crossfadeToClip(targetName: string, blendSeconds = 0.35): boolean {
    const scene = this.service.scene;
    const target = scene.animationGroups.find((ag) => ag.name === targetName);
    if (!target) return false;

    this.stopPreview(false);
    if (this.crossfadeObserver) {
      scene.onBeforeRenderObservable.remove(this.crossfadeObserver);
      this.crossfadeObserver = null;
    }

    const fromGroups = scene.animationGroups.filter((ag) => ag !== target && ag.isPlaying);
    target.setWeightForAllAnimatables(fromGroups.length > 0 ? 0.0 : 1.0);
    target.play(target.loopAnimation ?? true);
    this.service.activeAnimationGroup = target;
    if (this.retargetedPacks.has(targetName)) {
      this.activeRetargetedClipName = targetName;
    }

    if (fromGroups.length === 0 || blendSeconds <= 0.02) {
      return true;
    }

    const startMs = performance.now();
    this.crossfadeObserver = scene.onBeforeRenderObservable.add(() => {
      const elapsed = (performance.now() - startMs) / 1000;
      const t = Math.min(1, elapsed / blendSeconds);
      target.setWeightForAllAnimatables(t);
      for (const fg of fromGroups) {
        fg.setWeightForAllAnimatables(1 - t);
      }
      if (t >= 1) {
        for (const fg of fromGroups) {
          fg.stop();
          fg.setWeightForAllAnimatables(1);
        }
        if (this.crossfadeObserver) {
          scene.onBeforeRenderObservable.remove(this.crossfadeObserver);
          this.crossfadeObserver = null;
        }
      }
    });

    return true;
  }

  public removeClipFromScene(clipName: string): boolean {
    const ag = this.service.scene.animationGroups.find((g) => g.name === clipName);
    if (!ag) return false;
    ag.stop();
    ag.dispose();
    this.retargetedPacks.delete(clipName);
    if (this.activeRetargetedClipName === clipName) {
      this.activeRetargetedClipName = null;
    }
    this.service.loadAnimationsFromScene();
    return true;
  }

  public dispose(): void {
    this.stopPreview(false);
    if (this.crossfadeObserver) {
      this.service.scene.onBeforeRenderObservable.remove(this.crossfadeObserver);
      this.crossfadeObserver = null;
    }
  }
}
