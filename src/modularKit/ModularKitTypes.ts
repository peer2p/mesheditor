/**
 * Core types, presets, and helpers for the AI Modular Kit Expander tool.
 * Turns a single Hero Asset in the 3D scene into a grid-compatible modular kit
 * with standardized connector sockets, flexible shared/style-matched materials,
 * 3D socket overlays, 1-click Live Snap Assembly, and GLB/ZIP + manifest export.
 */

export type ModularKitArchetype =
  | 'wall_dungeon'
  | 'bridge_walkway'
  | 'corridor_tunnel'
  | 'fence_railing'
  | 'floor_platform'
  | 'custom';

export type ModularMaterialMode =
  | 'shared_strict'
  | 'shared_with_accents'
  | 'style_match';

export type ModularSocketDirection = '+X' | '-X' | '+Z' | '-Z' | '+Y' | '-Y';

export type ModularLayoutMode = 'grid' | 'snap_test';

export type ModularKitModuleType =
  | 'corner_outer_90'
  | 'corner_inner_90'
  | 't_junction'
  | 'cross_junction'
  | 'doorway_arch'
  | 'window_section'
  | 'end_cap'
  | 'damaged_variant'
  | 'stairs_ramp'
  | 'straight_variant'
  | 'custom';

export type ModularKitSlotStatus =
  | 'planned'
  | 'queued'
  | 'generating'
  | 'committing'
  | 'done'
  | 'error'
  | 'paused'
  | 'cancelled';

export interface ModularSocketSpec {
  name: string;
  direction: ModularSocketDirection;
  /** Position local to module root (bottom-center Y = 0) in meters */
  position: [number, number, number];
  /** Profile tag used for socket compatibility matching (e.g. 'wall_end', 'bridge_deck') */
  profile: string;
  /** Expected cross-section width across the socket plane (meters) */
  width: number;
  /** Expected cross-section height across the socket plane (meters) */
  height: number;
}

export interface HeroMaterialEntry {
  index: number;
  name: string;
  uniqueId: number;
  albedoHex: string;
  metallic: number;
  roughness: number;
  hasTextures: boolean;
  hasVertexColors?: boolean;
  averageVertexColorHex?: string;
  uvScalePerMeter?: number;
  triangleCount: number;
  triangleSharePercent: number;
  meshNames: string[];
}

export interface CrossSectionBand {
  label: string;
  minY: number;
  maxY: number;
  crossSpan: number;
  centerOffset: number;
}

export interface CrossSectionSlice {
  endLabel: string;
  direction: ModularSocketDirection;
  minY: number;
  maxY: number;
  crossSpan: number;
  bands: CrossSectionBand[];
}

export interface ModularGridPitch {
  x: number;
  y: number;
  z: number;
  /** 0 = exact hero measurement, or snap increment (e.g. 0.25, 0.5, 1.0) */
  snapStep: number;
}

export interface HeroAssetDNA {
  rootNodeUniqueId: number;
  rootNodeName: string;
  displayName: string;
  triangles: number;
  meshCount: number;
  boundsSize: [number, number, number];
  gridPitch: ModularGridPitch;
  primaryAxis: 'X' | 'Z';
  archetype: ModularKitArchetype;
  defaultProfile: string;
  heroSockets: ModularSocketSpec[];
  crossSections: CrossSectionSlice[];
  materials: HeroMaterialEntry[];
  referenceSheetDataUrl?: string;
}

export interface ModularKitSlot {
  id: string;
  index: number;
  name: string;
  nodeName: string;
  moduleType: ModularKitModuleType;
  /** Footprint in grid cells [cellsX, cellsZ] */
  gridFootprint: [number, number];
  targetSize: [number, number, number];
  sockets: ModularSocketSpec[];
  prompt: string;
  refinementHint?: string;
  enabled: boolean;
  status: ModularKitSlotStatus;
  error?: string;
  triangles?: number;
  meshCount?: number;
  boundsSize?: [number, number, number];
  seamWarnings?: string[];
  placedPosition?: [number, number, number];
  placedRotationY?: number;
  lastScript?: string;
  rootNodeUniqueId?: number;
}

export interface ModularKitPlan {
  kitName: string;
  styleNotes: string;
  materialMode: ModularMaterialMode;
  slots: ModularKitSlot[];
}

export interface ModularKitSettings {
  archetype: ModularKitArchetype;
  materialMode: ModularMaterialMode;
  layoutMode: ModularLayoutMode;
  showSocketOverlays: boolean;
  autoFitToGrid: boolean;
  concurrency: number;
  galleryPadding: number;
  selectedModuleTypes: ModularKitModuleType[];
  extraInstructions: string;
}

export interface ModularArchetypePreset {
  id: ModularKitArchetype;
  label: string;
  defaultProfile: string;
  description: string;
  recommendedModules: ModularKitModuleType[];
}

export interface ModularModuleCatalogEntry {
  type: ModularKitModuleType;
  label: string;
  shortLabel: string;
  defaultFootprint: [number, number];
  description: string;
}

export const MODULAR_MODULE_CATALOG: ModularModuleCatalogEntry[] = [
  {
    type: 'corner_outer_90',
    label: '90° Outer Corner',
    shortLabel: 'Outer Corner',
    defaultFootprint: [1, 1],
    description: 'Clean 90-degree L-turn connecting two perpendicular straight modules.',
  },
  {
    type: 'corner_inner_90',
    label: '90° Inner Corner',
    shortLabel: 'Inner Corner',
    defaultFootprint: [1, 1],
    description: 'Interior 90-degree concave corner matching the hero profile.',
  },
  {
    type: 't_junction',
    label: 'T-Junction',
    shortLabel: 'T-Junction',
    defaultFootprint: [1, 1],
    description: '3-way intersection connecting straight path plus a perpendicular branch.',
  },
  {
    type: 'cross_junction',
    label: 'Cross Junction',
    shortLabel: '4-Way Cross',
    defaultFootprint: [1, 1],
    description: '4-way intersection with sockets on all four cardinal directions.',
  },
  {
    type: 'doorway_arch',
    label: 'Doorway / Archway',
    shortLabel: 'Doorway',
    defaultFootprint: [1, 1],
    description: 'Straight module with a framed walk-through archway or doorway opening.',
  },
  {
    type: 'window_section',
    label: 'Window / Embrasure',
    shortLabel: 'Window',
    defaultFootprint: [1, 1],
    description: 'Straight module featuring a recessed framed window, grate, or viewing slit.',
  },
  {
    type: 'end_cap',
    label: 'End Cap / Pillar',
    shortLabel: 'End Cap',
    defaultFootprint: [1, 1],
    description: 'Clean terminal post, buttress, or closed end piece with a single connector socket.',
  },
  {
    type: 'damaged_variant',
    label: 'Damaged / Ruined',
    shortLabel: 'Damaged',
    defaultFootprint: [1, 1],
    description: 'Broken, weathered, or battle-damaged variant that still connects cleanly at both ends.',
  },
  {
    type: 'stairs_ramp',
    label: 'Stairs / Ramp',
    shortLabel: 'Stairs/Ramp',
    defaultFootprint: [1, 1],
    description: 'Inclined transition or stepped ramp connecting lower and upper levels.',
  },
  {
    type: 'straight_variant',
    label: 'Straight Detail Variant',
    shortLabel: 'Straight Alt',
    defaultFootprint: [1, 1],
    description: 'Alternate straight piece (e.g. reinforcement ribs, alcove, or trim) to break repetition.',
  },
];

export const MODULAR_KIT_ARCHETYPES: ModularArchetypePreset[] = [
  {
    id: 'wall_dungeon',
    label: 'Wall / Dungeon Kit',
    defaultProfile: 'wall_end',
    description: 'Modular architectural walls, corners, arches, and ruined segments.',
    recommendedModules: ['corner_outer_90', 't_junction', 'doorway_arch', 'damaged_variant', 'end_cap'],
  },
  {
    id: 'bridge_walkway',
    label: 'Bridge / Walkway Kit',
    defaultProfile: 'bridge_deck',
    description: 'Elevated decks, turns, junctions, ramps, and broken spans.',
    recommendedModules: ['corner_outer_90', 't_junction', 'stairs_ramp', 'damaged_variant', 'end_cap'],
  },
  {
    id: 'corridor_tunnel',
    label: 'Corridor / Sci-Fi Tunnel',
    defaultProfile: 'corridor_open',
    description: 'Enclosed passages with corners, T-junctions, bulkheads, and viewing bays.',
    recommendedModules: ['corner_outer_90', 't_junction', 'cross_junction', 'doorway_arch', 'window_section'],
  },
  {
    id: 'fence_railing',
    label: 'Fence / Railing Kit',
    defaultProfile: 'rail_end',
    description: 'Perimeter fences, gates, corners, end posts, and broken sections.',
    recommendedModules: ['corner_outer_90', 'doorway_arch', 'end_cap', 'damaged_variant'],
  },
  {
    id: 'floor_platform',
    label: 'Floor / Platform Tiles',
    defaultProfile: 'tile_edge',
    description: '4-way modular floor tiles, edge trims, stairs, and cracked variants.',
    recommendedModules: ['straight_variant', 'corner_outer_90', 'stairs_ramp', 'damaged_variant'],
  },
  {
    id: 'custom',
    label: 'Custom Modular Kit',
    defaultProfile: 'kit_connector',
    description: 'Freeform modular kit with custom module types and grid dimensions.',
    recommendedModules: ['corner_outer_90', 't_junction', 'doorway_arch', 'damaged_variant'],
  },
];

export function createDefaultModularKitSettings(): ModularKitSettings {
  return {
    archetype: 'wall_dungeon',
    materialMode: 'shared_with_accents',
    layoutMode: 'grid',
    showSocketOverlays: true,
    autoFitToGrid: false,
    concurrency: 3,
    galleryPadding: 1.0,
    selectedModuleTypes: ['corner_outer_90', 't_junction', 'doorway_arch', 'damaged_variant'],
    extraInstructions: '',
  };
}

export function getArchetypePreset(id: ModularKitArchetype): ModularArchetypePreset {
  return MODULAR_KIT_ARCHETYPES.find((p) => p.id === id) || MODULAR_KIT_ARCHETYPES[0];
}

export function getModuleCatalogEntry(type: ModularKitModuleType): ModularModuleCatalogEntry {
  return (
    MODULAR_MODULE_CATALOG.find((m) => m.type === type) || {
      type: 'custom',
      label: 'Custom Module',
      shortLabel: 'Custom',
      defaultFootprint: [1, 1],
      description: 'Custom modular piece.',
    }
  );
}

export function snapDimensionToStep(value: number, step: number): number {
  const safe = Math.max(0.1, Number.isFinite(value) ? value : 1.0);
  if (!Number.isFinite(step) || step <= 0) {
    return Math.round(safe * 1000) / 1000;
  }
  const snapped = Math.max(step, Math.round(safe / step) * step);
  return Math.round(snapped * 1000) / 1000;
}

export function sanitizeKitNodeName(
  displayName: string,
  index: number,
  existingNames?: ReadonlySet<string>
): string {
  const pascal = String(displayName || '')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('')
    .slice(0, 36);
  const idxPrefix = String(Math.max(1, index + 1)).padStart(2, '0');
  const base = `Kit_${idxPrefix}_${pascal || 'Module'}`;
  if (!existingNames || !existingNames.has(base)) {
    return base;
  }
  let suffix = 2;
  while (existingNames.has(`${base}_${suffix}`)) {
    suffix += 1;
  }
  return `${base}_${suffix}`;
}

export function createModularKitId(prefix: string = 'mod'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
