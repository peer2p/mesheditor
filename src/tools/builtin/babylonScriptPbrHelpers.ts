import {
  Color3,
  Material,
  Mesh,
  PBRMaterial,
  Texture,
  VertexBuffer,
} from '@babylonjs/core';
import {
  applyVertexPaintRegions,
  VertexPaintRegion,
} from '../../geometry/organicGeometry';
import {
  applyCanonicalPbrPreset,
  attachPbrTextureSetToMaterial,
  ColorGradientSpec,
  extractPbrMapsFromCanvas,
  generatePbrTextureSet,
  ProceduralTextureType,
  resolveCanonicalPreset,
} from '../textureUtils';
import { ToolExecutionContext } from '../ToolExecutionContext';
import {
  resolveScriptColorHex,
  ScriptWarningFn,
  validateOptions,
} from './babylonScriptValidation';

export interface ScriptPBRMaterialOptions {
  color?: string;
  secondaryColor?: string;
  accentColor?: string;
  palette?: string[];
  colorGradient?: ColorGradientSpec;
  roughness?: number;
  metallic?: number;
  emissive?: string;
  emissiveIntensity?: number;
  alpha?: number;
  transmission?: number;
  ior?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  sheen?: number;
  sheenRoughness?: number;
  sheenColor?: string;
  anisotropy?: number;
  anisotropyAngle?: number;
  subsurface?: number;
  subsurfaceTint?: string;
  pattern?: ProceduralTextureType;
  preset?: string;
  scale?: number;
  uScale?: number;
  vScale?: number;
  bumpLevel?: number;
  aoStrength?: number;
  size?: number;
  seed?: number;
  backFaceCulling?: boolean;
}

export interface ScriptCanvasPBROptions {
  roughness?: number;
  metallic?: number;
  roughnessVariation?: number;
  bumpLevel?: number;
  aoStrength?: number;
  uScale?: number;
  vScale?: number;
  scale?: number;
  delight?: boolean;
  ensureSeamless?: boolean;
  clearcoat?: number;
  clearcoatRoughness?: number;
  alpha?: number;
  emissiveIntensity?: number;
  emissiveDrawFn?: (ctx: CanvasRenderingContext2D, size: number) => void;
  backFaceCulling?: boolean;
}

export interface ScriptFacadeMaterialOptions {
  floors?: number;
  bays?: number;
  glassColor?: string;
  glassAltColor?: string;
  frameColor?: string;
  spandrelColor?: string;
  litColor?: string;
  litRatio?: number;
  mullionWidth?: number;
  spandrelHeight?: number;
  roughness?: number;
  metallic?: number;
  clearcoat?: number;
  uScale?: number;
  vScale?: number;
  size?: number;
  seed?: number;
}

export interface ScriptWaterMaterialOptions {
  color?: string;
  deepColor?: string;
  alpha?: number;
  roughness?: number;
  ior?: number;
  rippleScale?: number;
  rippleStrength?: number;
  transmission?: number;
}

export interface ScriptVertexGradientOptions {
  fromColor?: string;
  toColor?: string;
  bottomColor?: string;
  topColor?: string;
  axis?: 'y' | 'x' | 'z' | 'radial';
  min?: number;
  max?: number;
  noise?: number;
  aoBottom?: number;
  seed?: number;
  /**
   * When true, ensures the mesh's PBRMaterial uses a white albedoColor (cloning the material
   * if it is shared by other meshes) so vertex colors are not darkened by double multiplication.
   */
  resetAlbedo?: boolean;
}

function seededRand(seed: number): () => number {
  let s = (Math.floor(seed) || 1337) >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createSafe2DCanvas(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    return { canvas, ctx };
  } catch {
    return null;
  }
}

export interface ScriptPbrHelperOptions {
  warn?: ScriptWarningFn;
  materialsBefore?: Set<Material>;
}

const PBR_MATERIAL_ALLOWED_KEYS = [
  'color',
  'secondaryColor',
  'accentColor',
  'palette',
  'colorGradient',
  'roughness',
  'metallic',
  'emissive',
  'emissiveIntensity',
  'alpha',
  'transmission',
  'ior',
  'clearcoat',
  'clearcoatRoughness',
  'sheen',
  'sheenRoughness',
  'sheenColor',
  'anisotropy',
  'anisotropyAngle',
  'subsurface',
  'subsurfaceTint',
  'pattern',
  'preset',
  'scale',
  'uScale',
  'vScale',
  'bumpLevel',
  'aoStrength',
  'size',
  'seed',
  'backFaceCulling',
] as const;

const PBR_MATERIAL_ALIASES: Readonly<Record<string, string>> = {
  metalness: 'metallic',
  albedo: 'color',
  albedoColor: 'color',
  baseColor: 'color',
  diffuseColor: 'color',
  diffuse: 'color',
  emissiveColor: 'emissive',
  opacity: 'alpha',
  bumpStrength: 'bumpLevel',
  normalStrength: 'bumpLevel',
  repeat: 'scale',
  tiling: 'scale',
  uvScale: 'scale',
  materialPreset: 'preset',
  texture: 'pattern',
  proceduralTexture: 'pattern',
};

const CANVAS_PBR_ALLOWED_KEYS = [
  'roughness',
  'metallic',
  'roughnessVariation',
  'bumpLevel',
  'aoStrength',
  'uScale',
  'vScale',
  'scale',
  'delight',
  'ensureSeamless',
  'clearcoat',
  'clearcoatRoughness',
  'alpha',
  'emissiveIntensity',
  'emissiveDrawFn',
  'backFaceCulling',
] as const;

const CANVAS_PBR_ALIASES: Readonly<Record<string, string>> = {
  metalness: 'metallic',
  opacity: 'alpha',
  normalStrength: 'bumpLevel',
  bumpStrength: 'bumpLevel',
};

const FACADE_ALLOWED_KEYS = [
  'floors',
  'bays',
  'glassColor',
  'glassAltColor',
  'frameColor',
  'spandrelColor',
  'litColor',
  'litRatio',
  'mullionWidth',
  'spandrelHeight',
  'roughness',
  'metallic',
  'clearcoat',
  'uScale',
  'vScale',
  'size',
  'seed',
] as const;

const WATER_ALLOWED_KEYS = [
  'color',
  'deepColor',
  'alpha',
  'roughness',
  'ior',
  'rippleScale',
  'rippleStrength',
  'transmission',
] as const;

const WATER_ALIASES: Readonly<Record<string, string>> = {
  opacity: 'alpha',
  albedoColor: 'color',
};

const VERTEX_GRADIENT_ALLOWED_KEYS = [
  'fromColor',
  'toColor',
  'bottomColor',
  'topColor',
  'axis',
  'min',
  'max',
  'noise',
  'aoBottom',
  'seed',
  'resetAlbedo',
] as const;

const VERTEX_GRADIENT_ALIASES: Readonly<Record<string, string>> = {
  startColor: 'fromColor',
  endColor: 'toColor',
  colorA: 'fromColor',
  colorB: 'toColor',
  color1: 'fromColor',
  color2: 'toColor',
};

const GENERATE_PBR_ALLOWED_KEYS = [
  'style',
  'preset',
  'uScale',
  'vScale',
  'normalStrength',
  'applyToMesh',
] as const;

const GENERATE_PBR_ALIASES: Readonly<Record<string, string>> = {
  materialPreset: 'preset',
  scale: 'uScale',
  uvScale: 'uScale',
};

export function createScriptPbrHelpers(
  context: ToolExecutionContext,
  helperOpts: ScriptPbrHelperOptions = {}
) {
  const warn = helperOpts.warn;
  const materialsBefore = helperOpts.materialsBefore;

  /**
   * Resolves a safe material name so a new script run never silently mutates
   * a material already owned by pre-existing scene meshes from an earlier run.
   */
  const resolveSafeMaterialName = (requestedName: string, caller: string): string => {
    const baseName = requestedName || 'Mat';
    if (!materialsBefore || materialsBefore.size === 0) return baseName;
    const lower = baseName.toLowerCase();
    const existingPreRun = Array.from(materialsBefore).find(
      (m) => m && m.name && m.name.toLowerCase() === lower
    );
    if (!existingPreRun) return baseName;

    let suffix = 2;
    const existingNames = new Set(
      context.scene.materials.map((m) => (m.name || '').toLowerCase())
    );
    let candidate = `${baseName}_${suffix}`;
    while (existingNames.has(candidate.toLowerCase())) {
      suffix++;
      candidate = `${baseName}_${suffix}`;
    }
    warn?.(
      `${caller}: material "${baseName}" already existed before this script; created "${candidate}" instead to avoid recoloring existing scene meshes.`
    );
    return candidate;
  };

  const createMaterial = (
    name: string,
    hexColor: any = '#58a6ff',
    roughness: number = 0.45,
    metallic: number = 0.1,
    emissiveHex?: any
  ): PBRMaterial => {
    const safeName = resolveSafeMaterialName(name, 'createMaterial');
    const resolvedHex = resolveScriptColorHex(hexColor, '#58a6ff', `createMaterial("${safeName}").color`, warn);
    const mat = context.getOrCreateMaterial(safeName, resolvedHex, roughness, metallic);
    if (emissiveHex !== undefined && emissiveHex !== null && emissiveHex !== '') {
      const emHex = resolveScriptColorHex(emissiveHex, '#000000', `createMaterial("${safeName}").emissive`, warn);
      mat.emissiveColor = Color3.FromHexString(emHex);
    }
    return mat;
  };

  const applyExtendedPbrProps = (mat: PBRMaterial, opts: ScriptPBRMaterialOptions) => {
    if (typeof opts.emissiveIntensity === 'number') {
      mat.emissiveIntensity = opts.emissiveIntensity;
    }
    if (typeof opts.alpha === 'number' && opts.alpha < 1) {
      mat.alpha = Math.max(0, Math.min(1, opts.alpha));
      mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
      mat.needDepthPrePass = true;
    }
    if (typeof opts.transmission === 'number' && opts.transmission > 0) {
      mat.subSurface.isRefractionEnabled = true;
      mat.subSurface.refractionIntensity = Math.max(0, Math.min(1, opts.transmission));
      mat.subSurface.indexOfRefraction = opts.ior ?? 1.5;
    } else if (typeof opts.ior === 'number') {
      mat.indexOfRefraction = opts.ior;
    }
    if (typeof opts.clearcoat === 'number' && opts.clearcoat > 0) {
      mat.clearCoat.isEnabled = true;
      mat.clearCoat.intensity = Math.max(0, Math.min(1, opts.clearcoat));
      if (typeof opts.clearcoatRoughness === 'number') {
        mat.clearCoat.roughness = Math.max(0, Math.min(1, opts.clearcoatRoughness));
      }
    }
    if (typeof opts.sheen === 'number' && opts.sheen > 0) {
      mat.sheen.isEnabled = true;
      mat.sheen.intensity = Math.max(0, Math.min(1, opts.sheen));
      if (typeof opts.sheenRoughness === 'number') {
        mat.sheen.roughness = Math.max(0, Math.min(1, opts.sheenRoughness));
      }
      if (opts.sheenColor) {
        const shHex = resolveScriptColorHex(opts.sheenColor, '#ffffff', `createPBRMaterial("${mat.name}").sheenColor`, warn);
        mat.sheen.color = Color3.FromHexString(shHex);
      }
    }
    if (typeof opts.anisotropy === 'number' && opts.anisotropy > 0) {
      mat.anisotropy.isEnabled = true;
      mat.anisotropy.intensity = Math.max(0, Math.min(1, opts.anisotropy));
      if (typeof opts.anisotropyAngle === 'number') {
        mat.anisotropy.angle = opts.anisotropyAngle;
      }
    }
    if (typeof opts.subsurface === 'number' && opts.subsurface > 0) {
      mat.subSurface.isTranslucencyEnabled = true;
      mat.subSurface.translucencyIntensity = Math.max(0, Math.min(1, opts.subsurface));
      if (opts.subsurfaceTint) {
        const tintHex = resolveScriptColorHex(
          opts.subsurfaceTint,
          '#ffffff',
          `createPBRMaterial("${mat.name}").subsurfaceTint`,
          warn
        );
        mat.subSurface.tintColor = Color3.FromHexString(tintHex);
      }
    }
    if (typeof opts.backFaceCulling === 'boolean') {
      mat.backFaceCulling = opts.backFaceCulling;
    }
  };

  const createPBRMaterial = (
    name: string,
    colorOrOpts: any = '#8c96a4',
    roughness?: number,
    metallic?: number,
    emissiveHex?: any
  ): PBRMaterial => {
    if (
      typeof colorOrOpts === 'string' ||
      typeof colorOrOpts === 'number' ||
      Array.isArray(colorOrOpts) ||
      colorOrOpts === undefined ||
      colorOrOpts === null ||
      (typeof colorOrOpts === 'object' && 'r' in colorOrOpts && 'g' in colorOrOpts && 'b' in colorOrOpts)
    ) {
      return createMaterial(
        name,
        colorOrOpts !== undefined && colorOrOpts !== null ? colorOrOpts : '#8c96a4',
        roughness ?? 0.45,
        metallic ?? 0.1,
        emissiveHex
      );
    }

    const opts = validateOptions(
      `createPBRMaterial("${name || 'Mat'}")`,
      colorOrOpts as ScriptPBRMaterialOptions,
      PBR_MATERIAL_ALLOWED_KEYS,
      PBR_MATERIAL_ALIASES,
      warn
    );

    const preset = opts.preset ? resolveCanonicalPreset(opts.preset) : null;
    const defaultCol = preset?.defaultColorHex || '#8c96a4';
    const resolvedColor =
      opts.color !== undefined
        ? resolveScriptColorHex(opts.color, defaultCol, `createPBRMaterial("${name || 'Mat'}").color`, warn)
        : defaultCol;
    const resolvedSecondaryColor =
      opts.secondaryColor !== undefined
        ? resolveScriptColorHex(opts.secondaryColor, resolvedColor, `createPBRMaterial("${name || 'Mat'}").secondaryColor`, warn)
        : undefined;
    const resolvedAccentColor =
      opts.accentColor !== undefined
        ? resolveScriptColorHex(opts.accentColor, resolvedColor, `createPBRMaterial("${name || 'Mat'}").accentColor`, warn)
        : undefined;
    const resolvedPalette = Array.isArray(opts.palette)
      ? opts.palette.map((c, idx) =>
          resolveScriptColorHex(c, resolvedColor, `createPBRMaterial("${name || 'Mat'}").palette[${idx}]`, warn)
        )
      : undefined;
    const resolvedRoughness = opts.roughness ?? preset?.roughness ?? 0.5;
    const resolvedMetallic = opts.metallic ?? preset?.metallic ?? 0.05;
    const mat = createMaterial(name, resolvedColor, resolvedRoughness, resolvedMetallic, opts.emissive);

    if (opts.preset) {
      applyCanonicalPbrPreset(mat, opts.preset, {
        baseColorHex: resolvedColor,
        roughness: opts.roughness,
        metallic: opts.metallic,
        clearcoat: opts.clearcoat,
        clearcoatRoughness: opts.clearcoatRoughness,
        sheen: opts.sheen,
        sheenColorHex: opts.sheenColor
          ? resolveScriptColorHex(opts.sheenColor, '#ffffff', `createPBRMaterial("${name || 'Mat'}").sheenColor`, warn)
          : undefined,
        sheenRoughness: opts.sheenRoughness,
        anisotropy: opts.anisotropy,
        subsurfaceTranslucency: opts.subsurface,
      });
    }

    applyExtendedPbrProps(mat, opts);

    const texturesEnabled = context.aiAgent?.config?.createTextures !== false;
    const normalMapsEnabled = context.aiAgent?.config?.createNormalMaps !== false && texturesEnabled;
    const pattern = opts.pattern || preset?.defaultTextureType;

    if (texturesEnabled && pattern) {
      const presetName = preset?.name || '';
      const isGlossySmooth =
        presetName === 'candy_coat' ||
        presetName === 'painted_metal' ||
        presetName === 'polished_steel' ||
        presetName === 'glossy_plastic' ||
        presetName === 'glazed_ceramic' ||
        presetName === 'clear_glass' ||
        presetName === 'architectural_glass' ||
        presetName === 'gemstone' ||
        (!presetName && (pattern === 'candy_coat' || pattern === 'painted_metal' || pattern === 'ceramic'));
      const isSatinFine =
        !isGlossySmooth &&
        (presetName === 'brushed_steel' ||
          presetName === 'aluminium' ||
          presetName === 'copper' ||
          presetName === 'brass' ||
          presetName === 'gold' ||
          presetName === 'matte_plastic' ||
          presetName === 'frosted_glass' ||
          presetName === 'rubber' ||
          presetName === 'skin' ||
          (!presetName && (pattern === 'metal' || pattern === 'skin' || pattern === 'noise')));

      const defaultNormalStrength = isGlossySmooth ? 0.12 : isSatinFine ? 0.35 : 1.0;
      const defaultBumpLevel = isGlossySmooth ? 0.08 : isSatinFine ? 0.18 : 0.6;
      const defaultAoStrength = isGlossySmooth ? 0.12 : isSatinFine ? 0.22 : 0.65;

      const resolvedNormalStrength = normalMapsEnabled ? (opts.bumpLevel ?? defaultNormalStrength) : 0;
      const resolvedBumpLevel = normalMapsEnabled ? (opts.bumpLevel ?? defaultBumpLevel) : 0;
      const resolvedAoStrength = opts.aoStrength ?? defaultAoStrength;

      try {
        const texSet = generatePbrTextureSet({
          type: pattern,
          primaryColor: resolvedColor,
          secondaryColor: resolvedSecondaryColor,
          accentColor: resolvedAccentColor,
          palette: resolvedPalette,
          colorGradient: opts.colorGradient,
          scale: 1.0,
          size: opts.size ?? 256,
          baseRoughness: resolvedRoughness,
          metallic: resolvedMetallic,
          normalStrength: resolvedNormalStrength,
          aoStrength: resolvedAoStrength,
          seed: opts.seed,
        });
        attachPbrTextureSetToMaterial(mat, texSet, mat.name, {
          uScale: opts.uScale ?? opts.scale ?? 1,
          vScale: opts.vScale ?? opts.scale ?? 1,
          bumpLevel: resolvedBumpLevel,
          aoStrength: resolvedAoStrength,
        });
        // Prevent double-multiplying mat.albedoColor * albedoTexture (pigment is already in albedoTexture)
        mat.albedoColor = Color3.White();
        if (!normalMapsEnabled && mat.bumpTexture) {
          mat.bumpTexture.dispose();
          mat.bumpTexture = null;
        }
      } catch (err) {
        console.warn(`[ExecuteBabylonCodeTool] Procedural PBR map synthesis skipped for "${name}":`, err);
      }
    }

    return mat;
  };

  const createPBRFromCanvas = (
    name: string,
    size: number = 512,
    drawFn?: (ctx: CanvasRenderingContext2D, size: number) => void,
    rawOpts: ScriptCanvasPBROptions = {}
  ): PBRMaterial => {
    const opts = validateOptions(
      `createPBRFromCanvas("${name || 'Canvas_PBR'}")`,
      rawOpts,
      CANVAS_PBR_ALLOWED_KEYS,
      CANVAS_PBR_ALIASES,
      warn
    );
    const texSize = Math.max(64, Math.min(1024, Math.round(size) || 512));
    const baseRoughness = opts.roughness ?? 0.4;
    const metallic = opts.metallic ?? 0.1;
    const mat = createMaterial(name, '#ffffff', baseRoughness, metallic);
    applyExtendedPbrProps(mat, opts);

    const texturesEnabled = context.aiAgent?.config?.createTextures !== false;
    const normalMapsEnabled = context.aiAgent?.config?.createNormalMaps !== false && texturesEnabled;

    const surface = createSafe2DCanvas(texSize);
    if (texturesEnabled && surface && typeof drawFn === 'function') {
      try {
        drawFn(surface.ctx, texSize);
        const texSet = extractPbrMapsFromCanvas(surface.canvas, {
          delight: opts.delight ?? false,
          ensureSeamless: opts.ensureSeamless ?? false,
          baseRoughness,
          roughnessVariation: opts.roughnessVariation ?? 0.2,
          metallic,
          normalStrength: normalMapsEnabled ? (opts.bumpLevel ?? 1.0) : 0,
          aoStrength: opts.aoStrength ?? 0.5,
        });
        attachPbrTextureSetToMaterial(mat, texSet, name, {
          uScale: opts.uScale ?? opts.scale ?? 1,
          vScale: opts.vScale ?? opts.scale ?? 1,
          bumpLevel: normalMapsEnabled ? (opts.bumpLevel ?? 0.6) : 0,
          aoStrength: opts.aoStrength ?? 0.5,
        });
        if (!normalMapsEnabled && mat.bumpTexture) {
          mat.bumpTexture.dispose();
          mat.bumpTexture = null;
        }
      } catch (err) {
        console.warn(`[ExecuteBabylonCodeTool] createPBRFromCanvas failed for "${name}":`, err);
      }
    }

    if (texturesEnabled && typeof opts.emissiveDrawFn === 'function') {
      const emSurface = createSafe2DCanvas(texSize);
      if (emSurface) {
        try {
          emSurface.ctx.fillStyle = '#000000';
          emSurface.ctx.fillRect(0, 0, texSize, texSize);
          opts.emissiveDrawFn(emSurface.ctx, texSize);
          const emUrl = emSurface.canvas.toDataURL('image/png');
          const emTex = new Texture(emUrl, context.scene, false, true);
          emTex.name = `${name}_emissive`;
          emTex.uScale = opts.uScale ?? opts.scale ?? 1;
          emTex.vScale = opts.vScale ?? opts.scale ?? 1;
          mat.emissiveTexture = emTex;
          mat.emissiveColor = Color3.White();
          mat.emissiveIntensity = opts.emissiveIntensity ?? 0.85;
        } catch {
          // Headless canvas fallback
        }
      }
    }

    return mat;
  };

  const createFacadeMaterial = (name: string, rawOpts: ScriptFacadeMaterialOptions = {}): PBRMaterial => {
    const opts = validateOptions(
      `createFacadeMaterial("${name || 'Facade_PBR'}")`,
      rawOpts,
      FACADE_ALLOWED_KEYS,
      {},
      warn
    );
    const floors = Math.max(1, Math.min(32, Math.round(opts.floors ?? 8)));
    const bays = Math.max(1, Math.min(32, Math.round(opts.bays ?? 6)));
    const glassColor = resolveScriptColorHex(opts.glassColor ?? '#264f78', '#264f78', `createFacadeMaterial("${name}").glassColor`, warn);
    const glassAltColor = resolveScriptColorHex(opts.glassAltColor ?? '#1c3b5c', '#1c3b5c', `createFacadeMaterial("${name}").glassAltColor`, warn);
    const frameColor = resolveScriptColorHex(opts.frameColor ?? '#8d99a8', '#8d99a8', `createFacadeMaterial("${name}").frameColor`, warn);
    const spandrelColor = resolveScriptColorHex(opts.spandrelColor ?? '#182b40', '#182b40', `createFacadeMaterial("${name}").spandrelColor`, warn);
    const litColor = resolveScriptColorHex(opts.litColor ?? '#ffe4b5', '#ffe4b5', `createFacadeMaterial("${name}").litColor`, warn);
    const litRatio = Math.max(0, Math.min(1, opts.litRatio ?? 0.18));
    const mullionFrac = Math.max(0.02, Math.min(0.25, opts.mullionWidth ?? 0.08));
    const spandrelFrac = Math.max(0.05, Math.min(0.45, opts.spandrelHeight ?? 0.22));
    const size = Math.max(128, Math.min(1024, Math.round(opts.size ?? 512)));
    const seed = opts.seed ?? 42;

    const litCells: boolean[] = [];
    const rng = seededRand(seed);
    for (let f = 0; f < floors; f++) {
      for (let b = 0; b < bays; b++) {
        litCells.push(rng() < litRatio);
      }
    }

    return createPBRFromCanvas(
      name || 'Facade_PBR',
      size,
      (ctx, s) => {
        const floorH = s / floors;
        const bayW = s / bays;
        const mW = Math.max(2, bayW * mullionFrac);
        const sH = Math.max(3, floorH * spandrelFrac);

        ctx.fillStyle = frameColor;
        ctx.fillRect(0, 0, s, s);

        let idx = 0;
        for (let f = 0; f < floors; f++) {
          const y0 = f * floorH;
          // Spandrel band at floor slab level
          ctx.fillStyle = spandrelColor;
          ctx.fillRect(0, y0, s, sH);

          for (let b = 0; b < bays; b++) {
            const x0 = b * bayW;
            const gx = x0 + mW * 0.5;
            const gy = y0 + sH;
            const gw = Math.max(2, bayW - mW);
            const gh = Math.max(2, floorH - sH - mW * 0.5);

            const grad = ctx.createLinearGradient(gx, gy, gx, gy + gh);
            if (litCells[idx]) {
              grad.addColorStop(0, glassColor);
              grad.addColorStop(0.4, litColor);
              grad.addColorStop(1, glassAltColor);
            } else {
              grad.addColorStop(0, glassColor);
              grad.addColorStop(1, glassAltColor);
            }
            ctx.fillStyle = grad;
            ctx.fillRect(gx, gy, gw, gh);

            // Subtle sky reflection diagonal streak
            ctx.fillStyle = 'rgba(255,255,255,0.08)';
            ctx.fillRect(gx + gw * 0.08, gy + gh * 0.06, gw * 0.22, gh * 0.85);
            idx++;
          }
        }
      },
      {
        roughness: opts.roughness ?? 0.14,
        metallic: opts.metallic ?? 0.35,
        clearcoat: opts.clearcoat ?? 0.85,
        clearcoatRoughness: 0.08,
        bumpLevel: 0.45,
        aoStrength: 0.4,
        uScale: opts.uScale ?? 1,
        vScale: opts.vScale ?? 1,
        emissiveIntensity: litRatio > 0 ? 0.55 : 0,
        emissiveDrawFn:
          litRatio > 0
            ? (ctx, s) => {
                const floorH = s / floors;
                const bayW = s / bays;
                const mW = Math.max(2, bayW * mullionFrac);
                const sH = Math.max(3, floorH * spandrelFrac);
                ctx.fillStyle = litColor;
                let idx = 0;
                for (let f = 0; f < floors; f++) {
                  for (let b = 0; b < bays; b++) {
                    if (litCells[idx]) {
                      ctx.fillRect(
                        b * bayW + mW * 0.5,
                        f * floorH + sH,
                        Math.max(2, bayW - mW),
                        Math.max(2, floorH - sH - mW * 0.5)
                      );
                    }
                    idx++;
                  }
                }
              }
            : undefined,
      }
    );
  };

  const createWaterMaterial = (name: string, rawOpts: ScriptWaterMaterialOptions = {}): PBRMaterial => {
    const opts = validateOptions(
      `createWaterMaterial("${name || 'Water_PBR'}")`,
      rawOpts,
      WATER_ALLOWED_KEYS,
      WATER_ALIASES,
      warn
    );
    const waterColor = resolveScriptColorHex(opts.color ?? '#2c8fa8', '#2c8fa8', `createWaterMaterial("${name}").color`, warn);
    const waterDeep = resolveScriptColorHex(opts.deepColor ?? '#165268', '#165268', `createWaterMaterial("${name}").deepColor`, warn);
    return createPBRMaterial(name || 'Water_PBR', {
      color: waterColor,
      secondaryColor: waterDeep,
      roughness: opts.roughness ?? 0.06,
      metallic: 0.05,
      alpha: opts.alpha ?? 0.82,
      ior: opts.ior ?? 1.333,
      transmission: opts.transmission ?? 0.35,
      clearcoat: 0.9,
      clearcoatRoughness: 0.04,
      subsurface: 0.35,
      subsurfaceTint: opts.color ? waterColor : '#45b8d4',
      pattern: 'noise',
      scale: opts.rippleScale ?? 3.0,
      bumpLevel: opts.rippleStrength ?? 0.16,
      aoStrength: 0.15,
    });
  };

  const generatePBRTexture = async (
    name: string,
    prompt: string,
    rawOpts: {
      style?: string;
      preset?: string;
      uScale?: number;
      vScale?: number;
      normalStrength?: number;
      applyToMesh?: string;
    } = {}
  ): Promise<PBRMaterial> => {
    const opts = validateOptions(
      `generatePBRTexture("${name || 'Tex_PBR'}")`,
      rawOpts,
      GENERATE_PBR_ALLOWED_KEYS,
      GENERATE_PBR_ALIASES,
      warn
    );
    const safeName = resolveSafeMaterialName(name, 'generatePBRTexture');
    const registry = context.aiAgent?.toolRegistry;
    if (registry) {
      try {
        const resStr = await registry.execute(
          'modeler_generate_texture',
          {
            prompt,
            materialName: safeName,
            style: opts.style,
            materialPreset: opts.preset,
            uvScale: opts.uScale ?? opts.vScale ?? 1.0,
            normalStrength: opts.normalStrength ?? 1.2,
            applyToMesh: opts.applyToMesh,
          },
          context
        );
        const parsed = JSON.parse(resStr);
        const matName = parsed?.materialName || safeName;
        const found = context.scene.getMaterialByName(matName);
        if (found && found instanceof PBRMaterial) {
          if (opts.uScale !== undefined && found.albedoTexture instanceof Texture) {
            found.albedoTexture.uScale = opts.uScale;
          }
          if (opts.vScale !== undefined && found.albedoTexture instanceof Texture) {
            found.albedoTexture.vScale = opts.vScale;
          }
          return found;
        }
      } catch (err) {
        console.warn(`[ExecuteBabylonCodeTool] generatePBRTexture fallback for "${name}":`, err);
      }
    }
    return createPBRMaterial(safeName, { preset: opts.preset || 'natural_stone', scale: opts.uScale ?? 1 });
  };

  const ensureWhiteAlbedoForVertexColors = (mesh: Mesh) => {
    if (!(mesh.material instanceof PBRMaterial)) return;
    const mat = mesh.material;
    const isShared = context.scene.meshes.some(
      (other) => other !== mesh && !other.isDisposed() && other.material === mat
    );
    if (isShared) {
      const cloned = mat.clone(`${mat.name}_${mesh.name}_vcol`);
      if (cloned) {
        cloned.albedoColor = Color3.White();
        mesh.material = cloned;
      }
    } else {
      mat.albedoColor = Color3.White();
    }
  };

  const paintVertexGradient = (mesh: Mesh, rawOpts: ScriptVertexGradientOptions = {}): Mesh => {
    if (!mesh || mesh.isDisposed()) {
      warn?.('paintVertexGradient() received a null or disposed mesh (no-op).');
      return mesh;
    }
    const opts = validateOptions(
      'paintVertexGradient',
      rawOpts,
      VERTEX_GRADIENT_ALLOWED_KEYS,
      VERTEX_GRADIENT_ALIASES,
      warn
    );
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions || positions.length === 0) return mesh;

    const axis = opts.axis || 'y';
    const fromHex = resolveScriptColorHex(
      opts.fromColor ?? opts.bottomColor ?? '#555555',
      '#555555',
      'paintVertexGradient.fromColor',
      warn
    );
    const toHex = resolveScriptColorHex(
      opts.toColor ?? opts.topColor ?? '#ffffff',
      '#ffffff',
      'paintVertexGradient.toColor',
      warn
    );
    const cFrom = Color3.FromHexString(fromHex);
    const cTo = Color3.FromHexString(toHex);
    const noiseAmp = Math.max(0, Math.min(0.4, opts.noise ?? 0));
    const aoBottom = Math.max(0, Math.min(0.85, opts.aoBottom ?? 0));
    const rng = seededRand(opts.seed ?? 101);

    const vertCount = positions.length / 3;
    let minVal = opts.min ?? Infinity;
    let maxVal = opts.max ?? -Infinity;

    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < vertCount; i++) {
        const x = positions[i * 3];
        const y = positions[i * 3 + 1];
        const z = positions[i * 3 + 2];
        const v = axis === 'x' ? x : axis === 'z' ? z : axis === 'radial' ? Math.hypot(x, z) : y;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (!Number.isFinite(minVal)) minVal = lo;
      if (!Number.isFinite(maxVal)) maxVal = hi;
    }

    const span = Math.max(1e-5, maxVal - minVal);
    const colors = new Float32Array(vertCount * 4);
    for (let i = 0; i < vertCount; i++) {
      const x = positions[i * 3];
      const y = positions[i * 3 + 1];
      const z = positions[i * 3 + 2];
      const v = axis === 'x' ? x : axis === 'z' ? z : axis === 'radial' ? Math.hypot(x, z) : y;
      let t = Math.max(0, Math.min(1, (v - minVal) / span));
      if (noiseAmp > 0) {
        t = Math.max(0, Math.min(1, t + (rng() - 0.5) * 2 * noiseAmp));
      }
      const aoFactor = aoBottom > 0 ? 1 - aoBottom * Math.pow(1 - t, 2) : 1;
      colors[i * 4] = Math.max(0, Math.min(1, (cFrom.r + (cTo.r - cFrom.r) * t) * aoFactor));
      colors[i * 4 + 1] = Math.max(0, Math.min(1, (cFrom.g + (cTo.g - cFrom.g) * t) * aoFactor));
      colors[i * 4 + 2] = Math.max(0, Math.min(1, (cFrom.b + (cTo.b - cFrom.b) * t) * aoFactor));
      colors[i * 4 + 3] = 1.0;
    }

    mesh.setVerticesData(VertexBuffer.ColorKind, colors, false);
    mesh.useVertexColors = true;
    if (opts.resetAlbedo === true) {
      ensureWhiteAlbedoForVertexColors(mesh);
    }
    return mesh;
  };

  const paintVertexRegions = (
    mesh: Mesh,
    regions: VertexPaintRegion[],
    baseColorOrOpts?: any
  ): Mesh => {
    if (!mesh || mesh.isDisposed()) {
      warn?.('paintVertexRegions() received a null or disposed mesh (no-op).');
      return mesh;
    }
    if (!Array.isArray(regions) || regions.length === 0) return mesh;
    const isOptsObj =
      typeof baseColorOrOpts === 'object' &&
      baseColorOrOpts !== null &&
      !Array.isArray(baseColorOrOpts) &&
      !('r' in baseColorOrOpts && 'g' in baseColorOrOpts && 'b' in baseColorOrOpts);
    const rawBaseColor = isOptsObj
      ? baseColorOrOpts.baseColor
      : baseColorOrOpts;
    const fallbackBase =
      (mesh.material instanceof PBRMaterial ? mesh.material.albedoColor?.toHexString?.() : undefined) ||
      '#d9b38c';
    const baseColor =
      rawBaseColor !== undefined
        ? resolveScriptColorHex(rawBaseColor, fallbackBase, 'paintVertexRegions.baseColor', warn)
        : fallbackBase;
    const resetAlbedo = isOptsObj ? baseColorOrOpts.resetAlbedo !== false : true;
    const normalizedRegions = regions.map((r, idx) => ({
      ...r,
      color: resolveScriptColorHex(r?.color ?? baseColor, baseColor, `paintVertexRegions[${idx}].color`, warn),
    }));
    applyVertexPaintRegions(mesh, normalizedRegions, baseColor);
    if (resetAlbedo) {
      ensureWhiteAlbedoForVertexColors(mesh);
    }
    return mesh;
  };

  const applyWorldUV = (mesh: Mesh, scale: number = 1.0): Mesh => {
    if (!mesh || mesh.isDisposed()) {
      warn?.('applyWorldUV() received a null or disposed mesh (no-op).');
      return mesh;
    }
    mesh.computeWorldMatrix(true);
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    const normals = mesh.getVerticesData(VertexBuffer.NormalKind);
    if (!positions || positions.length === 0) return mesh;

    const wm = mesh.getWorldMatrix();
    const m = wm.m;
    const vertCount = positions.length / 3;
    const uvs = new Float32Array(vertCount * 2);
    const s = Number.isFinite(scale) && scale !== 0 ? scale : 1.0;

    for (let i = 0; i < vertCount; i++) {
      const lx = positions[i * 3];
      const ly = positions[i * 3 + 1];
      const lz = positions[i * 3 + 2];
      const wx = lx * m[0] + ly * m[4] + lz * m[8] + m[12];
      const wy = lx * m[1] + ly * m[5] + lz * m[9] + m[13];
      const wz = lx * m[2] + ly * m[6] + lz * m[10] + m[14];

      const nx = normals ? Math.abs(normals[i * 3]) : 0;
      const ny = normals ? Math.abs(normals[i * 3 + 1]) : 1;
      const nz = normals ? Math.abs(normals[i * 3 + 2]) : 0;

      if (ny >= nx && ny >= nz) {
        uvs[i * 2] = wx * s;
        uvs[i * 2 + 1] = wz * s;
      } else if (nx >= nz) {
        uvs[i * 2] = wz * s;
        uvs[i * 2 + 1] = wy * s;
      } else {
        uvs[i * 2] = wx * s;
        uvs[i * 2 + 1] = wy * s;
      }
    }

    mesh.setVerticesData(VertexBuffer.UVKind, uvs, false);
    return mesh;
  };

  return {
    createMaterial,
    createPBRMaterial,
    createPBRFromCanvas,
    createFacadeMaterial,
    createWaterMaterial,
    generatePBRTexture,
    paintVertexGradient,
    paintVertexRegions,
    applyWorldUV,
  };
}
