/**
 * Shared validation, tolerant color parsing, option-key checking ("did you mean"),
 * and dialect compatibility helpers for the Script-First Babylon.js pipeline.
 */

export type ScriptWarningFn = (message: string) => void;

export interface ParsedColorResult {
  hex: string;
  valid: boolean;
}

/**
 * Standard CSS Color Module Level 4 named colors (lowercase -> #rrggbb).
 * Deterministic across browsers and headless jsdom/NullEngine runs.
 */
const CSS_NAMED_COLORS: Readonly<Record<string, string>> = {
  aliceblue: '#f0f8ff',
  antiquewhite: '#faebd7',
  aqua: '#00ffff',
  aquamarine: '#7fffd4',
  azure: '#f0ffff',
  beige: '#f5f5dc',
  bisque: '#ffe4c4',
  black: '#000000',
  blanchedalmond: '#ffebcd',
  blue: '#0000ff',
  blueviolet: '#8a2be2',
  brown: '#a52a2a',
  burlywood: '#deb887',
  cadetblue: '#5f9ea0',
  chartreuse: '#7fff00',
  chocolate: '#d2691e',
  coral: '#ff7f50',
  cornflowerblue: '#6495ed',
  cornsilk: '#fff8dc',
  crimson: '#dc143c',
  cyan: '#00ffff',
  darkblue: '#00008b',
  darkcyan: '#008b8b',
  darkgoldenrod: '#b8860b',
  darkgray: '#a9a9a9',
  darkgreen: '#006400',
  darkgrey: '#a9a9a9',
  darkkhaki: '#bdb76b',
  darkmagenta: '#8b008b',
  darkolivegreen: '#556b2f',
  darkorange: '#ff8c00',
  darkorchid: '#9932cc',
  darkred: '#8b0000',
  darksalmon: '#e9967a',
  darkseagreen: '#8fbc8f',
  darkslateblue: '#483d8b',
  darkslategray: '#2f4f4f',
  darkslategrey: '#2f4f4f',
  darkturquoise: '#00ced1',
  darkviolet: '#9400d3',
  deeppink: '#ff1493',
  deepskyblue: '#00bfff',
  dimgray: '#696969',
  dimgrey: '#696969',
  dodgerblue: '#1e90ff',
  firebrick: '#b22222',
  floralwhite: '#fffaf0',
  forestgreen: '#228b22',
  fuchsia: '#ff00ff',
  gainsboro: '#dcdcdc',
  ghostwhite: '#f8f8ff',
  gold: '#ffd700',
  goldenrod: '#daa520',
  gray: '#808080',
  green: '#008000',
  greenyellow: '#adff2f',
  grey: '#808080',
  honeydew: '#f0fff0',
  hotpink: '#ff69b4',
  indianred: '#cd5c5c',
  indigo: '#4b0082',
  ivory: '#fffff0',
  khaki: '#f0e68c',
  lavender: '#e6e6fa',
  lavenderblush: '#fff0f5',
  lawngreen: '#7cfc00',
  lemonchiffon: '#fffacd',
  lightblue: '#add8e6',
  lightcoral: '#f08080',
  lightcyan: '#e0ffff',
  lightgoldenrodyellow: '#fafad2',
  lightgray: '#d3d3d3',
  lightgreen: '#90ee90',
  lightgrey: '#d3d3d3',
  lightpink: '#ffb6c1',
  lightsalmon: '#ffa07a',
  lightseagreen: '#20b2aa',
  lightskyblue: '#87cefa',
  lightslategray: '#778899',
  lightslategrey: '#778899',
  lightsteelblue: '#b0c4de',
  lightyellow: '#ffffe0',
  lime: '#00ff00',
  limegreen: '#32cd32',
  linen: '#faf0e6',
  magenta: '#ff00ff',
  maroon: '#800000',
  mediumaquamarine: '#66cdaa',
  mediumblue: '#0000cd',
  mediumorchid: '#ba55d3',
  mediumpurple: '#9370db',
  mediumseagreen: '#3cb371',
  mediumslateblue: '#7b68ee',
  mediumspringgreen: '#00fa9a',
  mediumturquoise: '#48d1cc',
  mediumvioletred: '#c71585',
  midnightblue: '#191970',
  mintcream: '#f5fffa',
  mistyrose: '#ffe4e1',
  moccasin: '#ffe4b5',
  navajowhite: '#ffdead',
  navy: '#000080',
  oldlace: '#fdf5e6',
  olive: '#808000',
  olivedrab: '#6b8e23',
  orange: '#ffa500',
  orangered: '#ff4500',
  orchid: '#da70d6',
  palegoldenrod: '#eee8aa',
  palegreen: '#98fb98',
  paleturquoise: '#afeeee',
  palevioletred: '#db7093',
  papayawhip: '#ffefd5',
  peachpuff: '#ffdab9',
  peru: '#cd853f',
  pink: '#ffc0cb',
  plum: '#dda0dd',
  powderblue: '#b0e0e6',
  purple: '#800080',
  rebeccapurple: '#663399',
  red: '#ff0000',
  rosybrown: '#bc8f8f',
  royalblue: '#4169e1',
  saddlebrown: '#8b4513',
  salmon: '#fa8072',
  sandybrown: '#f4a460',
  seagreen: '#2e8b57',
  seashell: '#fff5ee',
  sienna: '#a0522d',
  silver: '#c0c0c0',
  skyblue: '#87ceeb',
  slateblue: '#6a5acd',
  slategray: '#708090',
  slategrey: '#708090',
  snow: '#fffafa',
  springgreen: '#00ff7f',
  steelblue: '#4682b4',
  tan: '#d2b48c',
  teal: '#008080',
  thistle: '#d8bfd8',
  tomato: '#ff6347',
  turquoise: '#40e0d0',
  violet: '#ee82ee',
  wheat: '#f5deb3',
  white: '#ffffff',
  whitesmoke: '#f5f5f5',
  yellow: '#ffff00',
  yellowgreen: '#9acd32',
};

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbBytesToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hslToHex(hDeg: number, sPct: number, lPct: number): string {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const s = Math.max(0, Math.min(1, sPct / 100));
  const l = Math.max(0, Math.min(1, lPct / 100));
  if (s === 0) {
    const v = l * 255;
    return rgbBytesToHex(v, v, v);
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return rgbBytesToHex(hue2rgb(h + 1 / 3) * 255, hue2rgb(h) * 255, hue2rgb(h - 1 / 3) * 255);
}

/**
 * Tolerant color parser accepting #rgb, #rrggbb, #rrggbbaa, bare hex, CSS named colors,
 * rgb()/rgba(), hsl()/hsla(), Color3/Color4 objects ({ r, g, b }), and [r, g, b] arrays.
 * Returns { hex, valid }. Never silently swallows invalid non-empty inputs without setting valid=false.
 */
export function parseColorToHex(value: any, fallback: string = '#888888'): ParsedColorResult {
  if (value === undefined || value === null || value === '') {
    return { hex: fallback, valid: true };
  }

  // Numeric [r, g, b] / [r, g, b, a] arrays (0..1 or 0..255)
  if (Array.isArray(value) && value.length >= 3) {
    const r = Number(value[0]);
    const g = Number(value[1]);
    const b = Number(value[2]);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      const scale = Math.max(r, g, b) > 1 ? 1 : 255;
      return { hex: rgbBytesToHex(r * scale, g * scale, b * scale), valid: true };
    }
    return { hex: fallback, valid: false };
  }

  // Color3 / Color4 / { r, g, b } objects
  if (typeof value === 'object') {
    const r = Number(value.r);
    const g = Number(value.g);
    const b = Number(value.b);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      const scale = Math.max(r, g, b) > 1 ? 1 : 255;
      return { hex: rgbBytesToHex(r * scale, g * scale, b * scale), valid: true };
    }
    if (typeof value.toHexString === 'function') {
      return parseColorToHex(value.toHexString(), fallback);
    }
    return { hex: fallback, valid: false };
  }

  // Numeric 0xRRGGBB integer (Three.js convention)
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 0xffffff) {
    const n = Math.floor(value);
    return { hex: `#${n.toString(16).padStart(6, '0')}`, valid: true };
  }

  if (typeof value !== 'string') {
    return { hex: fallback, valid: false };
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return { hex: fallback, valid: true };
  }

  // CSS named color (case-insensitive, allowing spaces/underscores like "dark red" or "sky_blue")
  const namedKey = trimmed.toLowerCase().replace(/[\s_-]+/g, '');
  if (namedKey in CSS_NAMED_COLORS) {
    return { hex: CSS_NAMED_COLORS[namedKey], valid: true };
  }

  // 0xRRGGBB string
  const oxMatch = trimmed.match(/^0x([0-9a-fA-F]{6})$/i);
  if (oxMatch) {
    return { hex: `#${oxMatch[1].toLowerCase()}`, valid: true };
  }

  // Hex: #rgb, #rgba, #rrggbb, #rrggbbaa or bare rgb / rrggbb
  const cleanHex = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if (/^[0-9a-fA-F]{3}$/.test(cleanHex)) {
    const expanded = cleanHex
      .split('')
      .map((c) => c + c)
      .join('');
    return { hex: `#${expanded.toLowerCase()}`, valid: true };
  }
  if (/^[0-9a-fA-F]{4}$/.test(cleanHex)) {
    const expanded = cleanHex
      .slice(0, 3)
      .split('')
      .map((c) => c + c)
      .join('');
    return { hex: `#${expanded.toLowerCase()}`, valid: true };
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleanHex)) {
    return { hex: `#${cleanHex.toLowerCase()}`, valid: true };
  }
  if (/^[0-9a-fA-F]{8}$/.test(cleanHex)) {
    return { hex: `#${cleanHex.slice(0, 6).toLowerCase()}`, valid: true };
  }

  // rgb(...) / rgba(...) — comma or CSS4 space syntax, optional % channels
  const rgbMatch = trimmed.match(
    /^rgba?\(\s*([+-]?\d*\.?\d+%?)\s*[,\s]\s*([+-]?\d*\.?\d+%?)\s*[,\s]\s*([+-]?\d*\.?\d+%?)(?:\s*[,/]\s*[+-]?\d*\.?\d+%?)?\s*\)$/i
  );
  if (rgbMatch) {
    const parseChannel = (token: string): number => {
      if (token.endsWith('%')) {
        return (parseFloat(token) / 100) * 255;
      }
      return parseFloat(token);
    };
    const r = parseChannel(rgbMatch[1]);
    const g = parseChannel(rgbMatch[2]);
    const b = parseChannel(rgbMatch[3]);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return { hex: rgbBytesToHex(r, g, b), valid: true };
    }
  }

  // hsl(...) / hsla(...)
  const hslMatch = trimmed.match(
    /^hsla?\(\s*([+-]?\d*\.?\d+)(?:deg)?\s*[,\s]\s*([+-]?\d*\.?\d+)%\s*[,\s]\s*([+-]?\d*\.?\d+)%(?:\s*[,/]\s*[+-]?\d*\.?\d+%?)?\s*\)$/i
  );
  if (hslMatch) {
    const h = parseFloat(hslMatch[1]);
    const s = parseFloat(hslMatch[2]);
    const l = parseFloat(hslMatch[3]);
    if (Number.isFinite(h) && Number.isFinite(s) && Number.isFinite(l)) {
      return { hex: hslToHex(h, s, l), valid: true };
    }
  }

  return { hex: fallback, valid: false };
}

/**
 * Convenience wrapper for Script-First helpers that parses any color representation
 * to #rrggbb and emits a runtime warning when falling back on unparseable values.
 */
export function resolveScriptColorHex(
  value: any,
  fallback: string,
  contextLabel: string,
  warn?: ScriptWarningFn
): string {
  const parsed = parseColorToHex(value, fallback);
  if (!parsed.valid) {
    warn?.(
      `${contextLabel}: invalid color value "${typeof value === 'object' ? JSON.stringify(value) : String(value)}"; fell back to ${fallback}.`
    );
  }
  return parsed.hex;
}

/**
 * Computes Levenshtein edit distance between two strings (used for "did you mean?" suggestions).
 */
export function levenshteinDistance(a: string, b: string): number {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  if (s === t) return 0;
  if (s.length === 0) return t.length;
  if (t.length === 0) return s.length;

  let prev = new Array<number>(t.length + 1);
  let curr = new Array<number>(t.length + 1);
  for (let j = 0; j <= t.length; j++) prev[j] = j;

  for (let i = 1; i <= s.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[t.length];
}

export function findClosestKey(key: string, allowedKeys: readonly string[]): string | null {
  const lower = key.toLowerCase();
  // Exact case-insensitive match first
  for (const candidate of allowedKeys) {
    if (candidate.toLowerCase() === lower) {
      return candidate;
    }
  }
  let bestKey: string | null = null;
  let bestDist = Infinity;
  const maxAllowedDist = Math.max(2, Math.min(4, Math.floor(key.length / 2)));
  for (const candidate of allowedKeys) {
    const d = levenshteinDistance(lower, candidate);
    if (d < bestDist && d <= maxAllowedDist) {
      bestDist = d;
      bestKey = candidate;
    }
  }
  return bestKey;
}

/**
 * Validates an options object against known keys and optional dialect aliases.
 * - Known aliases are mapped to their canonical key (when not already set) and emit a warning.
 * - Unknown keys emit a warning with a "did you mean?" suggestion when close to a valid key.
 */
export function validateOptions<T extends Record<string, any>>(
  fnName: string,
  opts: T | undefined | null,
  allowedKeys: readonly string[],
  aliases: Readonly<Record<string, string>> = {},
  warn?: ScriptWarningFn
): T {
  if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
    return ({} as T);
  }
  const allowedSet = new Set(allowedKeys);
  const normalized: Record<string, any> = { ...opts };

  for (const key of Object.keys(opts)) {
    if (opts[key] === undefined) continue;
    if (allowedSet.has(key)) continue;

    if (key in aliases) {
      const canonical = aliases[key];
      if (normalized[canonical] === undefined) {
        normalized[canonical] = opts[key];
        warn?.(`${fnName}: option "${key}" was mapped to "${canonical}" (use "${canonical}" directly).`);
      } else {
        warn?.(`${fnName}: option "${key}" ignored because "${canonical}" is already set.`);
      }
      continue;
    }

    const suggestion = findClosestKey(key, allowedKeys);
    warn?.(
      `${fnName}: unknown option "${key}"${suggestion ? ` — did you mean "${suggestion}"?` : ''}`
    );
  }

  return normalized as T;
}

/**
 * Welds (averages and re-normalizes) vertex normals across coincident UV-seam vertex pairs
 * so revolved/lofted/swept smooth surfaces do not exhibit a visible normal crease along u=0 / u=1.
 */
export function weldNormalPair(normals: number[], idxA: number, idxB: number): void {
  const a3 = idxA * 3;
  const b3 = idxB * 3;
  if (a3 + 2 >= normals.length || b3 + 2 >= normals.length) return;
  const nx = normals[a3] + normals[b3];
  const ny = normals[a3 + 1] + normals[b3 + 1];
  const nz = normals[a3 + 2] + normals[b3 + 2];
  const len = Math.hypot(nx, ny, nz);
  if (len > 1e-8) {
    const ux = nx / len;
    const uy = ny / len;
    const uz = nz / len;
    normals[a3] = ux;
    normals[a3 + 1] = uy;
    normals[a3 + 2] = uz;
    normals[b3] = ux;
    normals[b3 + 1] = uy;
    normals[b3 + 2] = uz;
  }
}
