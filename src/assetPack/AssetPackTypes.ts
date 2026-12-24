/**
 * Core types and helpers for the AI Asset Pack Generator tool.
 * Strictly Script-First one-shot batch generation with Style Bible and Row/Shelf-Packing.
 */

export interface AssetPackImageRef {
  id: string;
  name: string;
  dataUrl: string;
}

export interface AssetPackStyleBible {
  styleName: string;
  summary: string;
  palette: string[];
  materialsGuidance: string;
  scaleGuidance: string;
  detailBudget: string;
}

export type AssetPackSlotStatus =
  | 'planned'
  | 'queued'
  | 'generating'
  | 'committing'
  | 'done'
  | 'error'
  | 'paused'
  | 'cancelled';

export interface AssetPackSlot {
  id: string;
  index: number;
  name: string;
  nodeName: string;
  category: string;
  targetSize: [number, number, number];
  prompt: string;
  refinementHint?: string;
  enabled: boolean;
  images: AssetPackImageRef[];
  status: AssetPackSlotStatus;
  error?: string;
  triangles?: number;
  meshCount?: number;
  boundsSize?: [number, number, number];
  placedPosition?: [number, number, number];
  lastScript?: string;
  rootNodeUniqueId?: number;
}

export interface AssetPackSettings {
  assetCount: number;
  concurrency: number;
  padding: number;
  maxRowWidth: number;
  clearSceneFirst: boolean;
  includeGlobalImagesInWorkers: boolean;
}

export interface AssetPackPlan {
  packName: string;
  styleBible: AssetPackStyleBible;
  slots: AssetPackSlot[];
}

export interface AssetPackThemePreset {
  id: string;
  label: string;
  themePrompt: string;
  requestedItems: string;
  assetCount: number;
}

export const ASSET_PACK_THEME_PRESETS: AssetPackThemePreset[] = [
  {
    id: 'medieval_dungeon',
    label: 'Medieval Dungeon Props',
    themePrompt:
      'Stylized dark-fantasy medieval dungeon prop pack with weathered oak wood, hammered dark iron, mossy carved limestone, and warm ember accents.',
    requestedItems:
      'iron-bound wooden barrel, reinforced supply crate, wall-mounted iron torch sconce, carved stone brazier, treasure chest, wooden potion shelf',
    assetCount: 6,
  },
  {
    id: 'cozy_bakery',
    label: 'Cozy Bakery & Cafe',
    themePrompt:
      'Warm stylized indie-game bakery prop pack with smooth beechwood, pastel ceramic glazes, brushed brass fittings, and baked golden pastry tones.',
    requestedItems:
      'wooden display counter, rustic bread basket with loaves, brass espresso machine, round bistro table, wooden cafe chair, chalk menu easel',
    assetCount: 6,
  },
  {
    id: 'scifi_corridor',
    label: 'Sci-Fi Modular Corridor',
    themePrompt:
      'Clean hard-surface sci-fi outpost asset pack with matte titanium plating, safety-orange industrial trims, dark rubber seals, and cyan emissive status strips.',
    requestedItems:
      'sealed cargo container, wall power conduit terminal, holographic map pedestal, pressurized locker cabinet, hazard floor bollard, cryo canister rack',
    assetCount: 6,
  },
  {
    id: 'enchanted_forest',
    label: 'Enchanted Forest Clearing',
    themePrompt:
      'Low-poly stylized fantasy forest prop pack with rich mossy bark, glowing turquoise rune stones, smooth river boulders, and clustered woodland foliage.',
    requestedItems:
      'ancient mossy oak tree, glowing rune obelisk, cluster of giant mushrooms, weathered wooden signpost, mossy stone lantern, fallen hollow log',
    assetCount: 6,
  },
];

export function createDefaultStyleBible(): AssetPackStyleBible {
  return {
    styleName: 'Stylized PBR Game Pack',
    summary: 'Cohesive stylized 3D game assets with clean silhouettes, readable bevels, and coordinated PBR materials.',
    palette: ['#8b5a2b', '#4a5568', '#c9a66b', '#3b6e5c', '#d97742'],
    materialsGuidance:
      'Use createPBRMaterial with consistent roughness differentiation: matte stone/wood (0.65-0.85), brushed metal accents (metallic 0.75-0.9, roughness 0.28-0.45), subtle bumpLevel (0.12-0.25).',
    scaleGuidance: 'Real-world game scale (1 unit = 1 meter), grounded at Y = 0, front facing +Z.',
    detailBudget: 'Clean low-to-mid poly silhouettes (~400-2,500 triangles per asset) with beveled edges and zero Z-fighting.',
  };
}

export function createDefaultSettings(): AssetPackSettings {
  return {
    assetCount: 6,
    concurrency: 3,
    padding: 0.8,
    maxRowWidth: 0,
    clearSceneFirst: false,
    includeGlobalImagesInWorkers: true,
  };
}

export function clampAssetCount(value: number): number {
  if (!Number.isFinite(value)) return 6;
  return Math.max(1, Math.min(30, Math.round(value)));
}

export function clampConcurrency(value: number): number {
  if (!Number.isFinite(value)) return 3;
  return Math.max(1, Math.min(8, Math.round(value)));
}

export function clampPadding(value: number): number {
  if (!Number.isFinite(value)) return 0.8;
  return Math.max(0.1, Math.min(20, Math.round(value * 100) / 100));
}

export function sanitizeFileSlug(input: string, fallback: string = 'asset_pack'): string {
  const slug = String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return slug || fallback;
}

export function sanitizeAssetNodeName(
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
  const base = `Pack_${idxPrefix}_${pascal || 'Asset'}`;
  if (!existingNames || !existingNames.has(base)) {
    return base;
  }
  let suffix = 2;
  while (existingNames.has(`${base}_${suffix}`)) {
    suffix += 1;
  }
  return `${base}_${suffix}`;
}

export function createAssetPackId(prefix: string = 'slot'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
