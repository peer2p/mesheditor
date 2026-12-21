import {
  CharacterClipCategory,
  PROCEDURAL_CHARACTER_CLIPS,
} from './CharacterAnimationLibrary';
import type { MotionPackClip } from './AnimationRetargeter';

export type MotionSetSourceKind = 'procedural' | 'manifest' | 'custom';

export interface MotionSetClipItem {
  id: string;
  name: string;
  category: CharacterClipCategory;
  icon: string;
  description?: string;
  /** Relative URL path under the set's basePath when sourceKind === 'manifest' */
  file?: string;
  /** In-memory MotionPackClip when sourceKind === 'custom' */
  pack?: MotionPackClip;
}

export interface MotionSetDefinition {
  id: string;
  name: string;
  sourceKind: MotionSetSourceKind;
  license?: string;
  description?: string;
  baseUrl?: string;
  clips: MotionSetClipItem[];
}

export interface MotionSetsManifestFile {
  version: 1;
  sets: Array<{
    id: string;
    name: string;
    license?: string;
    description?: string;
    baseUrl?: string;
    clips: Array<{
      id: string;
      name: string;
      category?: CharacterClipCategory;
      icon?: string;
      description?: string;
      file: string;
    }>;
  }>;
}

/**
 * Classifies a clip name (e.g. "SwordSlash", "HappyIdle", "RunningJump") into a UI category & icon.
 */
export function inferClipCategoryAndIcon(clipName: string): {
  category: CharacterClipCategory;
  icon: string;
} {
  const n = (clipName || '').toLowerCase();
  if (/quad|dog|wolf|horse|beast|creature|tail/.test(n)) {
    return { category: 'Creature', icon: 'paw-print' };
  }
  if (/sway|banner|flag|chain|tentacle/.test(n)) {
    return { category: 'Props', icon: 'wind' };
  }
  if (/idle|stand|breath|wait|guard|warrior/.test(n)) {
    return { category: 'Idle', icon: n.includes('warrior') || n.includes('combat') ? 'shield' : 'user' };
  }
  if (/walk|run|sprint|jog|jump|fall|land|climb|swim|slide|crouch|roll|dodge/.test(n)) {
    if (/jump|climb|fall/.test(n)) return { category: 'Locomotion', icon: 'arrow-up-circle' };
    if (/run|sprint|slide/.test(n)) return { category: 'Locomotion', icon: 'wind' };
    return { category: 'Locomotion', icon: 'footprints' };
  }
  if (/punch|kick|slash|sword|attack|shoot|hit|block|cast|spell|throw|die|dying|death|fight|combat|capoeira/.test(n)) {
    if (/sword|slash/.test(n)) return { category: 'Combat', icon: 'swords' };
    if (/block|shield/.test(n)) return { category: 'Combat', icon: 'shield' };
    if (/hit|die|dying|death/.test(n)) return { category: 'Combat', icon: 'alert-triangle' };
    return { category: 'Combat', icon: 'flame' };
  }
  if (/wave|dance|samba|cheer|victory|point|shake|gesture|sit|talk|clap|bow|happy/.test(n)) {
    if (/dance|samba/.test(n)) return { category: 'Emotes', icon: 'music' };
    if (/victory|cheer/.test(n)) return { category: 'Emotes', icon: 'trophy' };
    if (/sit/.test(n)) return { category: 'Emotes', icon: 'armchair' };
    return { category: 'Emotes', icon: 'hand' };
  }
  return { category: 'Emotes', icon: 'sparkles' };
}

/**
 * Multi-Set Character Animation Library.
 * Manages Built-in Procedural motions, lazy-loaded CC0 Motion Sets (from assets/animations/sets.json),
 * and user-imported Custom Sets (GLB / BVH / .anim.json) in a single unified browsing interface.
 */
export class MotionSetLibrary {
  private sets: MotionSetDefinition[] = [];
  private packCache: Map<string, MotionPackClip> = new Map();
  private manifestLoaded = false;

  constructor() {
    this.sets.push({
      id: 'builtin_procedural',
      name: 'Built-in Procedural',
      sourceKind: 'procedural',
      license: 'Apache-2.0',
      description: 'Zero-download parametric motions with instant offline playback.',
      clips: PROCEDURAL_CHARACTER_CLIPS.map((c) => ({
        id: c.id,
        name: c.name,
        category: c.category,
        icon: c.icon,
        description: c.description,
      })),
    });
  }

  public getSets(): readonly MotionSetDefinition[] {
    return this.sets;
  }

  public getSetById(setId: string): MotionSetDefinition | undefined {
    return this.sets.find((s) => s.id === setId);
  }

  /**
   * Loads external CC0 motion sets listed in assets/animations/sets.json (idempotent).
   */
  public async loadManifest(manifestUrl = 'assets/animations/sets.json'): Promise<number> {
    if (this.manifestLoaded) return this.sets.length;
    this.manifestLoaded = true;

    if (typeof fetch !== 'function') return this.sets.length;

    try {
      const resp = await fetch(manifestUrl);
      if (!resp.ok) return this.sets.length;
      const manifest = (await resp.json()) as MotionSetsManifestFile;
      if (!manifest || !Array.isArray(manifest.sets)) return this.sets.length;

      const baseDir = manifestUrl.includes('/')
        ? manifestUrl.slice(0, manifestUrl.lastIndexOf('/') + 1)
        : '';

      let insertIdx = 0;
      for (const s of manifest.sets) {
        if (!s || !s.id || !Array.isArray(s.clips) || s.clips.length === 0) continue;
        if (this.sets.some((existing) => existing.id === s.id)) continue;
        const setBaseUrl = s.baseUrl || `${baseDir}${s.id}/`;
        const def: MotionSetDefinition = {
          id: s.id,
          name: s.name || s.id,
          sourceKind: 'manifest',
          license: s.license || 'CC0',
          description: s.description,
          baseUrl: setBaseUrl,
          clips: s.clips.map((c) => {
            const inferred = inferClipCategoryAndIcon(c.name);
            return {
              id: c.id,
              name: c.name,
              category: c.category || inferred.category,
              icon: c.icon || inferred.icon,
              description: c.description,
              file: c.file,
            };
          }),
        };
        // Insert CC0 motion sets before Built-in Procedural so real mocap/keyed sets appear first
        this.sets.splice(insertIdx++, 0, def);
      }
    } catch {
      // Gracefully ignore missing manifest in offline/custom-host setups
    }
    return this.sets.length;
  }

  /**
   * Registers an imported array of MotionPackClips (from a user GLB, BVH, or .anim.json)
   * as a browsable Custom Set in the Animation Set dropdown.
   */
  public registerCustomSet(
    setName: string,
    packs: MotionPackClip[],
    sourceLabel = 'Imported'
  ): MotionSetDefinition {
    const cleanName = setName.replace(/\.(glb|gltf|bvh|anim\.json|json)$/i, '').trim() || 'Custom';
    const baseId = `custom_${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    let id = baseId;
    let suffix = 2;
    while (this.sets.some((s) => s.id === id)) {
      id = `${baseId}_${suffix++}`;
    }

    const clips: MotionSetClipItem[] = packs.map((pack, idx) => {
      const inferred = inferClipCategoryAndIcon(pack.name);
      const clipId = `${id}__${idx}_${pack.name.replace(/[^a-z0-9_-]/gi, '_')}`;
      this.packCache.set(`${id}:${clipId}`, pack);
      return {
        id: clipId,
        name: pack.name,
        category: inferred.category,
        icon: inferred.icon,
        description: `${sourceLabel} · ${pack.frameCount} frames @ ${pack.fps}fps (${pack.tracks.length} tracks)`,
        pack,
      };
    });

    const def: MotionSetDefinition = {
      id,
      name: `Custom: ${cleanName}`,
      sourceKind: 'custom',
      license: sourceLabel,
      description: `User-imported animation set from ${setName}.`,
      clips,
    };

    this.sets.push(def);
    return def;
  }

  /**
   * Lazy-loads (or retrieves from cache) the MotionPackClip for a manifest or custom clip.
   */
  public async resolveClipPack(
    setId: string,
    clipId: string
  ): Promise<MotionPackClip | null> {
    const cacheKey = `${setId}:${clipId}`;
    const cached = this.packCache.get(cacheKey);
    if (cached) return cached;

    const setDef = this.getSetById(setId);
    if (!setDef || setDef.sourceKind === 'procedural') return null;

    const item = setDef.clips.find((c) => c.id === clipId);
    if (!item) return null;
    if (item.pack) {
      this.packCache.set(cacheKey, item.pack);
      return item.pack;
    }

    if (setDef.sourceKind === 'manifest' && item.file) {
      const url = `${setDef.baseUrl || ''}${item.file}`;
      const resp = await fetch(url);
      if (!resp.ok) {
        throw new Error(`Failed to fetch motion clip "${item.name}" from ${url}`);
      }
      const pack = (await resp.json()) as MotionPackClip;
      if (pack?.format !== 'mesheditor-motion-v1' || !Array.isArray(pack.tracks)) {
        throw new Error(`Invalid Motion Pack format in ${url}`);
      }
      this.packCache.set(cacheKey, pack);
      return pack;
    }

    return null;
  }
}
