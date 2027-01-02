import { Mesh, TransformNode } from '@babylonjs/core';
import { sanitizeFileSlug } from '../assetPack/AssetPackTypes';
import { round3 } from '../assetPack/batchPipeline';
import {
  CrossSectionSlice,
  getArchetypePreset,
  HeroAssetDNA,
  HeroMaterialEntry,
  ModularGridPitch,
  ModularKitArchetype,
  ModularKitModuleType,
  ModularKitPlan,
  ModularKitSettings,
  ModularKitSlot,
  ModularMaterialMode,
  ModularSocketDirection,
  ModularSocketSpec,
} from './ModularKitTypes';
import { directionToNormal } from './ModularSocketUtils';

export interface ModularPartSemantics {
  role: string;
  architecturalFunction: string;
  connectivity: string;
  allowedRotationsYDeg: number[];
  snapRules: string[];
  placementHints: string;
}

export interface ModularManifestSocket {
  name: string;
  direction: ModularSocketDirection;
  outwardNormal: [number, number, number];
  localPositionMeters: [number, number, number];
  profile: string;
  compatibleProfiles: string[];
  widthMeters: number;
  heightMeters: number;
}

export interface ModularManifestModule {
  id: string;
  isHero: boolean;
  name: string;
  nodeName: string;
  file: string;
  moduleType: ModularKitModuleType | 'hero_straight';
  semantics: ModularPartSemantics;
  gridFootprint: [number, number];
  boundsMeters: [number, number, number];
  socketCount: number;
  sockets: ModularManifestSocket[];
  seamStatus: {
    ok: boolean;
    warnings: string[];
  };
  materialNames: string[];
  assemblyTransform: {
    positionMeters: [number, number, number];
    rotationYDeg: number;
  };
  triangles: number;
  meshCount: number;
  prompt?: string;
}

export interface ModularKitManifest {
  schemaVersion: '1.0';
  generator: 'Mesh Editor AI Modular Kit Expander';
  generatedAt: string;
  kitName: string;
  archetype: ModularKitArchetype;
  archetypeLabel: string;
  styleNotes: string;
  materialMode: ModularMaterialMode;
  coordinateSystem: {
    upAxis: '+Y';
    forwardAxis: '+Z';
    handedness: 'left-handed';
    units: 'meters';
    groundY: 0;
    pivotConvention: string;
  };
  grid: {
    pitchMeters: ModularGridPitch;
    primaryAxis: 'X' | 'Z';
    defaultSocketProfile: string;
  };
  heroAsset: {
    nodeName: string;
    displayName: string;
    boundsMeters: [number, number, number];
    triangles: number;
    meshCount: number;
    crossSections: CrossSectionSlice[];
  };
  sharedMaterials: Array<{
    index: number;
    name: string;
    role: 'primary' | 'secondary' | 'minor_detail';
    albedoHex: string;
    metallic: number;
    roughness: number;
    hasTextures: boolean;
    hasVertexColors: boolean;
    triangleSharePercent: number;
  }>;
  moduleCount: number;
  modules: ModularManifestModule[];
  assemblyRules: {
    socketConnectionFormula: string;
    rotationConvention: string;
    compatibilityRule: string;
    agentUsageGuide: string[];
  };
}

/**
 * Persisted Modular Kit project state stored inside `scene.metadata.meshEditor.tools.modularKit`.
 */
export interface ModularKitPersistedState {
  version: 1;
  savedAt: string;
  heroDNA: Omit<HeroAssetDNA, 'referenceSheetDataUrl'> | null;
  settings: ModularKitSettings;
  plan: ModularKitPlan;
  manifest: ModularKitManifest | null;
}

/**
 * Returns rich architectural & gameplay semantics for a modular piece so AI agents and level builders
 * understand how each part connects and where to place it.
 */
export function describeModuleSemantics(
  moduleType: ModularKitModuleType | 'hero_straight',
  sockets: ModularSocketSpec[]
): ModularPartSemantics {
  const dirSummary = sockets.map((s) => `${s.name} (${s.direction})`).join(', ') || 'None';

  switch (moduleType) {
    case 'hero_straight':
      return {
        role: 'hero_straight_segment',
        architecturalFunction: 'Primary repeatable straight structural segment defining the kit cross-section, scale, and material baseline.',
        connectivity: `Linear pass-through with ${sockets.length} socket(s): ${dirSummary}.`,
        allowedRotationsYDeg: [0, 90, 180, 270],
        snapRules: [
          'Connect end-to-end with other straight segments, doorways, windows, or junctions sharing the same socket profile.',
        ],
        placementHints: 'Use as the main repeatable wall/bridge/corridor span between corners and feature pieces.',
      };
    case 'corner_outer_90':
      return {
        role: 'outer_corner_90',
        architecturalFunction: '90-degree L-turn forming exterior room/perimeter corners with mitered intersection.',
        connectivity: `2-way perpendicular corner (${dirSummary}).`,
        allowedRotationsYDeg: [0, 90, 180, 270],
        snapRules: [
          'Rotate in 90° Y increments so its two sockets weld flush onto adjacent perpendicular straight spans.',
        ],
        placementHints: 'Place at exterior bends of walls, rooms, courtyards, or walkways.',
      };
    case 'corner_inner_90':
      return {
        role: 'inner_corner_90',
        architecturalFunction: '90-degree concave interior turn for recessed alcoves or inner corridor bends.',
        connectivity: `2-way perpendicular interior corner (${dirSummary}).`,
        allowedRotationsYDeg: [0, 90, 180, 270],
        snapRules: [
          'Rotate in 90° Y increments to close concave interior corners flush.',
        ],
        placementHints: 'Use for L-shaped rooms, recessed niches, and interior corridor turns.',
      };
    case 't_junction':
      return {
        role: 'three_way_t_junction',
        architecturalFunction: '3-way T-intersection splitting a straight run into a perpendicular branch.',
        connectivity: `3-way junction (${dirSummary}).`,
        allowedRotationsYDeg: [0, 90, 180, 270],
        snapRules: [
          'Weld the collinear sockets along the main span and connect a side branch to the perpendicular socket.',
        ],
        placementHints: 'Ideal for branching corridors, dividing walls, or bridge forks.',
      };
    case 'cross_junction':
      return {
        role: 'four_way_cross_junction',
        architecturalFunction: '4-way symmetric hub connecting all four cardinal directions.',
        connectivity: `4-way hub (${dirSummary}).`,
        allowedRotationsYDeg: [0, 90, 180, 270],
        snapRules: [
          'Any cardinal socket can weld directly to straight segments, doorways, or end caps.',
        ],
        placementHints: 'Place at central intersections, multi-room hubs, or grid crossings.',
      };
    case 'doorway_arch':
      return {
        role: 'walkable_doorway_archway',
        architecturalFunction: 'Straight span containing a framed walkable archway/doorway opening connecting two spaces.',
        connectivity: `Linear pass-through along wall axis (${dirSummary}) + perpendicular walkable threshold.`,
        allowedRotationsYDeg: [0, 90, 180, 270],
        snapRules: [
          'Drop-in replacement for a straight Hero segment wherever a room entrance or gate is required.',
        ],
        placementHints: 'Use to connect rooms, courtyards, or interior chambers while keeping wall alignment intact.',
      };
    case 'window_section':
      return {
        role: 'window_or_embrasure_segment',
        architecturalFunction: 'Straight span featuring a recessed framed window, grate, or arrow slit for sightlines and lighting.',
        connectivity: `Linear pass-through (${dirSummary}).`,
        allowedRotationsYDeg: [0, 90, 180, 270],
        snapRules: [
          'Drop-in replacement for a straight Hero segment along exterior walls or lookout corridors.',
        ],
        placementHints: 'Alternate with straight Hero segments along long spans to break visual repetition and add light.',
      };
    case 'end_cap':
      return {
        role: 'terminal_end_cap_pillar',
        architecturalFunction: 'Closed terminal pillar, buttress, or end-post cleanly capping an open socket.',
        connectivity: `1-way terminal cap (${dirSummary}).`,
        allowedRotationsYDeg: [0, 90, 180, 270],
        snapRules: [
          'Weld its single socket onto any exposed open socket to finish a wall or railing cleanly.',
        ],
        placementHints: 'Use at freestanding wall ends, bridge entries, or gate flanking piers.',
      };
    case 'damaged_variant':
      return {
        role: 'damaged_ruined_segment',
        architecturalFunction: 'Battle-damaged, breached, or crumbling variant preserving intact end-cap sockets for seamless snapping.',
        connectivity: `Linear pass-through (${dirSummary}) with broken/breached center section.`,
        allowedRotationsYDeg: [0, 90, 180, 270],
        snapRules: [
          'Drop-in replacement for a straight segment to create ruined sections or alternate player traversal breaches.',
        ],
        placementHints: 'Sprinkle sparingly among intact walls/bridges for environmental storytelling and secret shortcuts.',
      };
    case 'stairs_ramp':
      return {
        role: 'vertical_stairs_or_ramp',
        architecturalFunction: 'Stepped or sloped transition segment connecting lower and upper elevation levels.',
        connectivity: `Linear transition (${dirSummary}).`,
        allowedRotationsYDeg: [0, 90, 180, 270],
        snapRules: [
          'Attach lower socket at ground level and continue upper level platforms/walkways from the elevated end.',
        ],
        placementHints: 'Use for elevation changes, battlements, bridge approaches, or sunken dungeon tiers.',
      };
    case 'straight_variant':
      return {
        role: 'straight_detail_variation',
        architecturalFunction: 'Alternate straight modular piece with secondary architectural accents to reduce tiling repetition.',
        connectivity: `Linear pass-through (${dirSummary}).`,
        allowedRotationsYDeg: [0, 90, 180, 270],
        snapRules: [
          'Interchangeable 1:1 with the Hero straight segment.',
        ],
        placementHints: 'Mix randomly with the Hero straight segment along long corridors or perimeter walls.',
      };
    default:
      return {
        role: 'custom_modular_piece',
        architecturalFunction: 'Custom modular architectural piece conforming to the kit grid pitch and socket profile.',
        connectivity: `${sockets.length} socket(s): ${dirSummary}.`,
        allowedRotationsYDeg: [0, 90, 180, 270],
        snapRules: ['Connect sockets with matching profile tags face-to-face with opposing outward normals.'],
        placementHints: 'Snap via Socket_* nodes on grid increments.',
      };
  }
}

function toManifestSockets(sockets: ModularSocketSpec[]): ModularManifestSocket[] {
  return sockets.map((s) => {
    const n = directionToNormal(s.direction);
    return {
      name: s.name,
      direction: s.direction,
      outwardNormal: [round3(n.x), round3(n.y), round3(n.z)],
      localPositionMeters: [round3(s.position[0]), round3(s.position[1]), round3(s.position[2])],
      profile: s.profile,
      compatibleProfiles: [s.profile],
      widthMeters: round3(s.width),
      heightMeters: round3(s.height),
    };
  });
}

function collectNodeMaterialNames(rootNode: TransformNode | Mesh | null): string[] {
  if (!rootNode || rootNode.isDisposed()) return [];
  const names = new Set<string>();
  const inspect = (m: any) => {
    if (m && !m.isDisposed?.() && m.material?.name) {
      names.add(m.material.name);
    }
  };
  if (rootNode instanceof Mesh) inspect(rootNode);
  for (const child of rootNode.getChildMeshes(false)) inspect(child);
  return Array.from(names);
}

export interface BuildManifestInput {
  heroDNA: HeroAssetDNA;
  plan: ModularKitPlan;
  settings: ModularKitSettings;
  heroRoot: TransformNode | Mesh | null;
  findSlotRoot: (slot: ModularKitSlot) => TransformNode | null;
  /** Optional map of slot.id (or 'hero') -> exported GLB filename */
  fileOverrides?: Map<string, string>;
}

/**
 * Single Source of Truth builder for the Agent-ready `kit-manifest.json`.
 * Used on every generation, persisted into `scene.metadata.meshEditor.tools.modularKit.manifest`,
 * copyable/downloadable directly from Tab 3, and bundled into the `.zip` export.
 */
export function buildModularKitManifest(input: BuildManifestInput): ModularKitManifest {
  const { heroDNA, plan, settings, heroRoot, findSlotRoot, fileOverrides } = input;
  const preset = getArchetypePreset(heroDNA.archetype);
  const modules: ModularManifestModule[] = [];

  const heroPos = heroRoot && !heroRoot.isDisposed() ? heroRoot.position : null;
  const heroRotY = heroRoot && !heroRoot.isDisposed() ? heroRoot.rotation.y : 0;
  const heroSlug = sanitizeFileSlug(`00_hero_${heroDNA.displayName}`, '00_hero_asset');

  modules.push({
    id: 'hero',
    isHero: true,
    name: heroDNA.displayName,
    nodeName: heroDNA.rootNodeName,
    file: fileOverrides?.get('hero') || `${heroSlug}.glb`,
    moduleType: 'hero_straight',
    semantics: describeModuleSemantics('hero_straight', heroDNA.heroSockets),
    gridFootprint: [1, 1],
    boundsMeters: [...heroDNA.boundsSize] as [number, number, number],
    socketCount: heroDNA.heroSockets.length,
    sockets: toManifestSockets(heroDNA.heroSockets),
    seamStatus: { ok: true, warnings: [] },
    materialNames: collectNodeMaterialNames(heroRoot).length > 0
      ? collectNodeMaterialNames(heroRoot)
      : heroDNA.materials.map((m) => m.name),
    assemblyTransform: {
      positionMeters: heroPos ? [round3(heroPos.x), round3(heroPos.y), round3(heroPos.z)] : [0, 0, 0],
      rotationYDeg: Math.round(((heroRotY * 180) / Math.PI) * 10) / 10,
    },
    triangles: heroDNA.triangles,
    meshCount: heroDNA.meshCount,
  });

  for (const slot of plan.slots) {
    const rootNode = findSlotRoot(slot);
    if (!rootNode && slot.status !== 'done') continue;

    const slug = sanitizeFileSlug(slot.nodeName || slot.name, `kit_${slot.index + 1}`);
    const pos = rootNode && !rootNode.isDisposed() ? rootNode.position : null;
    const rotY = rootNode && !rootNode.isDisposed() ? rootNode.rotation.y : slot.placedRotationY || 0;
    const warnings = slot.seamWarnings || [];

    modules.push({
      id: slot.id,
      isHero: false,
      name: slot.name,
      nodeName: slot.nodeName,
      file: fileOverrides?.get(slot.id) || `${slug}.glb`,
      moduleType: slot.moduleType,
      semantics: describeModuleSemantics(slot.moduleType, slot.sockets),
      gridFootprint: [...slot.gridFootprint] as [number, number],
      boundsMeters: [...(slot.boundsSize || slot.targetSize)] as [number, number, number],
      socketCount: slot.sockets.length,
      sockets: toManifestSockets(slot.sockets),
      seamStatus: {
        ok: warnings.length === 0,
        warnings: [...warnings],
      },
      materialNames: collectNodeMaterialNames(rootNode),
      assemblyTransform: {
        positionMeters: pos
          ? [round3(pos.x), round3(pos.y), round3(pos.z)]
          : slot.placedPosition || [0, 0, 0],
        rotationYDeg: Math.round(((rotY * 180) / Math.PI) * 10) / 10,
      },
      triangles: slot.triangles || 0,
      meshCount: slot.meshCount || 0,
      prompt: slot.prompt,
    });
  }

  return {
    schemaVersion: '1.0',
    generator: 'Mesh Editor AI Modular Kit Expander',
    generatedAt: new Date().toISOString(),
    kitName: plan.kitName,
    archetype: heroDNA.archetype,
    archetypeLabel: preset.label,
    styleNotes: plan.styleNotes,
    materialMode: settings.materialMode,
    coordinateSystem: {
      upAxis: '+Y',
      forwardAxis: '+Z',
      handedness: 'left-handed',
      units: 'meters',
      groundY: 0,
      pivotConvention:
        'Bottom-grounded at Y = 0. Straight/cross pieces are centered at (0,0,0); corners and T-junctions pivot at their grid intersection (0,0,0).',
    },
    grid: {
      pitchMeters: { ...heroDNA.gridPitch },
      primaryAxis: heroDNA.primaryAxis,
      defaultSocketProfile: heroDNA.defaultProfile,
    },
    heroAsset: {
      nodeName: heroDNA.rootNodeName,
      displayName: heroDNA.displayName,
      boundsMeters: [...heroDNA.boundsSize] as [number, number, number],
      triangles: heroDNA.triangles,
      meshCount: heroDNA.meshCount,
      crossSections: heroDNA.crossSections,
    },
    sharedMaterials: heroDNA.materials.map((m: HeroMaterialEntry) => ({
      index: m.index,
      name: m.name,
      role: m.index === 0 ? 'primary' : m.triangleSharePercent < 3 ? 'minor_detail' : 'secondary',
      albedoHex: m.albedoHex,
      metallic: m.metallic,
      roughness: m.roughness,
      hasTextures: m.hasTextures,
      hasVertexColors: Boolean(m.hasVertexColors),
      triangleSharePercent: m.triangleSharePercent,
    })),
    moduleCount: modules.length,
    modules,
    assemblyRules: {
      socketConnectionFormula:
        'To snap Module B (socket B_s) onto Module A (socket A_s): rotate Module B around +Y by q * 90 deg so worldNormal(B_s) == -worldNormal(A_s), then set B.position = worldPos(A_s) - rotateY(B_s.localPositionMeters, q * 90 deg).',
      rotationConvention:
        'Left-handed Babylon.js Y-up: +90 deg (+PI/2) around +Y rotates +Z -> +X -> -Z -> -X; rotateY([x, y, z], +90 deg) = [z, y, -x].',
      compatibilityRule:
        'Two sockets connect when their `profile` strings match (or appear in `compatibleProfiles`) and their world outward normals are opposite.',
      agentUsageGuide: [
        'Each module root node contains child `Socket_*` TransformNodes whose local +Z points outward along the connector normal.',
        'Clone or instantiate any module by `nodeName` (in combined scene/GLB) or load its standalone `file` (in ZIP export).',
        'Keep Y = 0 for all flat-level pieces; check 2D XZ bounding box overlap before committing a branch so walls never intersect.',
        'Use `doorway_arch` and `window_section` as 1:1 drop-in replacements for `hero_straight` along wall spans, and `end_cap` to close open ends.',
      ],
    },
  };
}
