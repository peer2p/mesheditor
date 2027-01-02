import { getPolygonBudgetPolicy } from '../ai/polygonBudgetPolicy';
import {
  extractBabylonScriptFromReply,
  getScriptFirstSkillGuide,
} from '../assetPack/AssetPackPrompts';
import { round3 } from '../assetPack/batchPipeline';
import { AIPolygonBudgetMode } from '../types';
import {
  createModularKitId,
  getArchetypePreset,
  getModuleCatalogEntry,
  HeroAssetDNA,
  ModularKitModuleType,
  ModularKitPlan,
  ModularKitSlot,
  ModularMaterialMode,
  ModularSocketDirection,
  ModularSocketSpec,
  sanitizeKitNodeName,
} from './ModularKitTypes';

export interface ModularKitPlannerInput {
  heroDNA: HeroAssetDNA;
  materialMode: ModularMaterialMode;
  selectedModuleTypes: ModularKitModuleType[];
  extraInstructions?: string;
  maxPolygons?: number;
  polygonBudgetMode?: AIPolygonBudgetMode;
}

/**
 * Computes exact grid-aligned default connector sockets and target dimensions for a module type
 * based on the Hero Asset's measured grid pitch and primary axis.
 */
export function computeDefaultModuleGeometrySpec(
  heroDNA: HeroAssetDNA,
  moduleType: ModularKitModuleType
): { targetSize: [number, number, number]; sockets: ModularSocketSpec[]; gridFootprint: [number, number] } {
  const { gridPitch, primaryAxis, defaultProfile } = heroDNA;
  const span = primaryAxis === 'X' ? gridPitch.x : gridPitch.z;
  const thick = primaryAxis === 'X' ? gridPitch.z : gridPitch.x;
  const height = gridPitch.y;
  const halfSpan = round3(span / 2);

  const makeSock = (
    name: string,
    direction: ModularSocketDirection,
    pos: [number, number, number],
    width: number = thick
  ): ModularSocketSpec => ({
    name,
    direction,
    position: [round3(pos[0]), round3(pos[1]), round3(pos[2])],
    profile: defaultProfile,
    width: round3(width),
    height: round3(height),
  });

  // L-Corner: West arm meets (-halfSpan, 0, 0) along Z=0; North arm meets (0, 0, +halfSpan) along X=0.
  // True occupied extent is X: [-halfSpan .. +thick/2], Z: [-thick/2 .. +halfSpan].
  if (moduleType === 'corner_outer_90' || moduleType === 'corner_inner_90') {
    const cornerSpan = round3(halfSpan + thick / 2);
    return {
      gridFootprint: [1, 1],
      targetSize: [cornerSpan, round3(height), cornerSpan],
      sockets: [
        makeSock('Socket_West', '-X', [-halfSpan, 0, 0]),
        makeSock('Socket_North', '+Z', [0, 0, halfSpan]),
      ],
    };
  }

  // T-Junction: Straight run X: [-halfSpan .. +halfSpan] along Z=0, plus North branch Z: [-thick/2 .. +halfSpan] along X=0.
  if (moduleType === 't_junction') {
    const tDepth = round3(halfSpan + thick / 2);
    return {
      gridFootprint: [1, 1],
      targetSize: [round3(span), round3(height), tDepth],
      sockets: [
        makeSock('Socket_West', '-X', [-halfSpan, 0, 0]),
        makeSock('Socket_East', '+X', [halfSpan, 0, 0]),
        makeSock('Socket_North', '+Z', [0, 0, halfSpan]),
      ],
    };
  }

  if (moduleType === 'cross_junction') {
    return {
      gridFootprint: [1, 1],
      targetSize: [round3(span), round3(height), round3(span)],
      sockets: [
        makeSock('Socket_West', '-X', [-halfSpan, 0, 0]),
        makeSock('Socket_East', '+X', [halfSpan, 0, 0]),
        makeSock('Socket_South', '-Z', [0, 0, -halfSpan]),
        makeSock('Socket_North', '+Z', [0, 0, halfSpan]),
      ],
    };
  }

  if (moduleType === 'end_cap') {
    const capLen = round3(Math.max(thick, span * 0.5));
    const halfCap = round3(capLen / 2);
    if (primaryAxis === 'X') {
      return {
        gridFootprint: [1, 1],
        targetSize: [capLen, round3(height), round3(thick)],
        sockets: [makeSock('Socket_West', '-X', [-halfCap, 0, 0])],
      };
    }
    return {
      gridFootprint: [1, 1],
      targetSize: [round3(thick), round3(height), capLen],
      sockets: [makeSock('Socket_South', '-Z', [0, 0, -halfCap])],
    };
  }

  // Straight-family modules: doorway_arch, window_section, damaged_variant, stairs_ramp, straight_variant, custom
  if (primaryAxis === 'X') {
    return {
      gridFootprint: [1, 1],
      targetSize: [round3(gridPitch.x), round3(height), round3(gridPitch.z)],
      sockets: [
        makeSock('Socket_West', '-X', [-round3(gridPitch.x / 2), 0, 0], gridPitch.z),
        makeSock('Socket_East', '+X', [round3(gridPitch.x / 2), 0, 0], gridPitch.z),
      ],
    };
  }

  return {
    gridFootprint: [1, 1],
    targetSize: [round3(gridPitch.x), round3(height), round3(gridPitch.z)],
    sockets: [
      makeSock('Socket_South', '-Z', [0, 0, -round3(gridPitch.z / 2)], gridPitch.x),
      makeSock('Socket_North', '+Z', [0, 0, round3(gridPitch.z / 2)], gridPitch.x),
    ],
  };
}

function formatHeroDnaSummary(heroDNA: HeroAssetDNA): string {
  const lines: string[] = [
    `Hero Asset Name: "${heroDNA.displayName}"`,
    `Archetype: ${getArchetypePreset(heroDNA.archetype).label} (Socket Profile: "${heroDNA.defaultProfile}")`,
    `Measured Hero Bounds (W x H x D): ${heroDNA.boundsSize[0]}m x ${heroDNA.boundsSize[1]}m x ${heroDNA.boundsSize[2]}m`,
    `Locked Modular Grid Pitch (X x Y x Z): ${heroDNA.gridPitch.x}m x ${heroDNA.gridPitch.y}m x ${heroDNA.gridPitch.z}m (Primary Axis: ${heroDNA.primaryAxis})`,
    `Hero Complexity: ${heroDNA.triangles.toLocaleString()} tris across ${heroDNA.meshCount} mesh(es)`,
  ];

  if (heroDNA.crossSections.length > 0) {
    lines.push('End-Cap Cross-Section Profile (MUST match at every connector socket plane):');
    for (const slice of heroDNA.crossSections) {
      lines.push(
        `  - ${slice.endLabel} (${slice.direction}): total height ${slice.minY}m..${slice.maxY}m, span ${slice.crossSpan}m`
      );
      for (const b of slice.bands) {
        lines.push(
          `      * ${b.label} (Y ${b.minY}m..${b.maxY}m): cross-thickness ${b.crossSpan}m, offset ${b.centerOffset}m`
        );
      }
    }
  }

  if (heroDNA.materials.length > 0) {
    lines.push('Hero Asset Material Inventory (sorted by surface coverage; index 0 is the PRIMARY structural material, available via `getHeroMaterial(nameOrIndex)`):');
    for (const m of heroDNA.materials) {
      const roleTag = m.index === 0 ? ' [PRIMARY SURFACE]' : m.triangleSharePercent < 3 ? ' [MINOR DETAIL / MORTAR ONLY]' : '';
      const texTag = m.hasTextures ? ` | textured${m.uvScalePerMeter ? ` (~${m.uvScalePerMeter} UV/m)` : ''}` : '';
      const vcTag = m.hasVertexColors ? ` | vertex-colored (${m.averageVertexColorHex || m.albedoHex})` : '';
      lines.push(
        `  - [${m.index}] "${m.name}" (${m.triangleSharePercent}% of hero)${roleTag} | albedo ${m.albedoHex} | metallic ${m.metallic} | roughness ${m.roughness}${texTag}${vcTag} | used on: ${m.meshNames.slice(0, 4).join(', ')}`
      );
    }
  } else {
    lines.push('Hero Asset Material Inventory: None detected (use clean PBR materials).');
  }

  return lines.join('\n');
}

function describeMaterialModeContract(mode: ModularMaterialMode, heroDNA: HeroAssetDNA): string {
  const hasHeroMats = heroDNA.materials.length > 0;
  const primaryMat = heroDNA.materials[0];
  const primaryExample = primaryMat
    ? `\`getHeroMaterial("${primaryMat.name}")\` (or \`getHeroMaterial(0)\` — the primary ${primaryMat.triangleSharePercent}% hero surface)`
    : '`getHeroMaterial(0)`';
  const uvReminder = primaryMat?.hasTextures
    ? `- IMPORTANT: Hero materials have textures (~${primaryMat.uvScalePerMeter || 0.5} UV/m). Call \`applyWorldUV(mesh, ${primaryMat.uvScalePerMeter || 0.5})\` on every structural mesh you create so texture scale matches the Hero seamlessly.`
    : '';

  if (mode === 'shared_strict' && hasHeroMats) {
    return [
      'MATERIAL MODE: SHARED HERO MATERIALS (STRICT)',
      `- You MUST reuse the Hero Asset material instances exclusively by calling \`getHeroMaterial(nameOrIndex)\`. Use ${primaryExample} for main structural walls/blocks, and match trim/mortar/accent materials to their exact Hero roles (NEVER assign a minor mortar material to main stone blocks!).`,
      '- Do NOT call `createPBRMaterial`, `new BABYLON.PBRMaterial`, or `new BABYLON.StandardMaterial`.',
      '- Every mesh you create MUST have `.material = getHeroMaterial(...)` so the entire modular kit shares zero-duplication materials.',
      uvReminder,
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (mode === 'shared_with_accents' && hasHeroMats) {
    return [
      'MATERIAL MODE: SHARED HERO MATERIALS + ACCENTS',
      `- For ALL primary structural surfaces (walls, pillars, decks, frames, trims matching the Hero), you MUST call \`getHeroMaterial(nameOrIndex)\` — specifically ${primaryExample} for the main masonry/body — so they share the exact Hero material instances and identical brightness/texture.`,
      '- NEVER assign a minor recessed mortar material to main walls, and NEVER invent a darker replacement stone material when a Hero stone material exists.',
      '- You may call `createPBRMaterial(...)` ONLY for genuinely new secondary accent elements not present on the Hero (e.g. wooden door planks, iron portcullis grate, glowing torch crystal).',
      uvReminder,
    ]
      .filter(Boolean)
      .join('\n');
  }

  return [
    'MATERIAL MODE: MATCH STYLE (NEW PBR)',
    '- Create cohesive `createPBRMaterial(...)` materials matching the Hero Asset palette, brightness, roughness, metallic range, and visual weathering closely.',
    hasHeroMats
      ? `- You may also call ${primaryExample} if you want to reuse a Hero material directly.`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Phase 1: Modular Kit Planner System Prompt.
 */
export function buildModularKitPlannerSystemPrompt(): string {
  return [
    'You are a Senior Technical 3D Environment Artist specializing in modular game kits for Babylon.js (Script-First PBR modeling).',
    'You are given a measured Hero Asset (already in the scene) with exact grid pitch, end-cap cross-section bands, material inventory, and optional reference image.',
    'Your job is to output STRICT JSON only (no prose outside the JSON block) planning a set of snap-compatible modular kit pieces.',
    '',
    'JSON Schema:',
    '{',
    '  "kitName": "String (concise English kit name)",',
    '  "styleNotes": "String (1-2 sentences describing shared architectural silhouette, beveling, and seam alignment rules)",',
    '  "modules": [',
    '    {',
    '      "name": "String (e.g. 90-Degree Outer Corner)",',
    '      "moduleType": "corner_outer_90 | corner_inner_90 | t_junction | cross_junction | doorway_arch | window_section | end_cap | damaged_variant | stairs_ramp | straight_variant | custom",',
    '      "prompt": "Detailed 3D construction brief specifying exact sub-part coordinates, seam cross-section continuity at every socket, structural details, and which Hero materials to assign."',
    '    }',
    '  ]',
    '}',
    '',
    'Rules:',
    '- All output MUST be strictly in English.',
    '- Include EVERY requested module type in the `modules` array.',
    '- Every module prompt MUST explicitly specify how its open ends match the Hero end-cap cross-section heights and thickness so adjacent modules snap seamlessly with zero gaps or Z-fighting.',
    '- Return ONLY valid JSON.',
  ].join('\n');
}

export function buildModularKitPlannerUserPrompt(input: ModularKitPlannerInput): string {
  const lines: string[] = [
    `Plan a modular 3D kit expanding the following Hero Asset into ${input.selectedModuleTypes.length} snap-compatible module(s).`,
    '',
    formatHeroDnaSummary(input.heroDNA),
    '',
    describeMaterialModeContract(input.materialMode, input.heroDNA),
    '',
    'Requested Modules to Plan (generate one entry for each):',
  ];

  input.selectedModuleTypes.forEach((mType, idx) => {
    const cat = getModuleCatalogEntry(mType);
    const spec = computeDefaultModuleGeometrySpec(input.heroDNA, mType);
    const sockDesc = spec.sockets
      .map((s) => `${s.name} (${s.direction} at [${s.position.join(', ')}])`)
      .join(', ');
    lines.push(
      `  ${idx + 1}. [${mType}] ${cat.label} — target bounds [${spec.targetSize.join(' x ')}m], sockets: ${sockDesc}. (${cat.description})`
    );
  });

  if (input.extraInstructions?.trim()) {
    lines.push(`\nAdditional User Design Notes:\n${input.extraInstructions.trim()}`);
  }

  if (typeof input.maxPolygons === 'number' && Number.isFinite(input.maxPolygons)) {
    const maxPoly = Math.max(500, Math.round(input.maxPolygons));
    const policy = getPolygonBudgetPolicy(input.polygonBudgetMode);
    lines.push(
      `\nPer-Module Polygon Budget: up to ${maxPoly.toLocaleString()} triangles per module (Enforcement: ${policy.label}).`
    );
  }

  if (input.heroDNA.referenceSheetDataUrl) {
    lines.push(
      '\nA reference screenshot of the Hero Asset is attached. Match its architectural proportions, trim heights, material contrast, and weathering closely.'
    );
  }

  return lines.join('\n');
}

/**
 * Parses the LLM Phase 1 JSON response into a normalized ModularKitPlan with exact grid-locked sockets.
 */
export function parseModularKitPlanResponse(
  rawText: string,
  heroDNA: HeroAssetDNA,
  materialMode: ModularMaterialMode,
  requestedTypes: ModularKitModuleType[]
): ModularKitPlan {
  const jsonObj = extractJsonObject(rawText);
  if (!jsonObj || typeof jsonObj !== 'object') {
    throw new Error('Modular Kit Planner did not return valid JSON. Please try planning again.');
  }

  const kitName =
    String(jsonObj.kitName || jsonObj.kit_name || `${heroDNA.displayName} Modular Kit`).trim() ||
    `${heroDNA.displayName} Modular Kit`;
  const styleNotes =
    String(
      jsonObj.styleNotes ||
        jsonObj.style_notes ||
        `Grid-locked modular kit derived from ${heroDNA.displayName} (${heroDNA.gridPitch.x}m x ${heroDNA.gridPitch.y}m x ${heroDNA.gridPitch.z}m).`
    ).trim();

  const rawModules: any[] = Array.isArray(jsonObj.modules)
    ? jsonObj.modules
    : Array.isArray(jsonObj.assets)
    ? jsonObj.assets
    : [];

  const usedNodeNames = new Set<string>();
  const slots: ModularKitSlot[] = [];

  const count = Math.max(rawModules.length, requestedTypes.length);
  for (let i = 0; i < count; i += 1) {
    const raw = rawModules[i] || {};
    const fallbackType: ModularKitModuleType = requestedTypes[i] || 'custom';
    const rawType = String(raw.moduleType || raw.module_type || fallbackType).trim() as ModularKitModuleType;
    const cat = getModuleCatalogEntry(rawType);
    const resolvedType: ModularKitModuleType = cat.type === 'custom' && rawType !== 'custom' ? fallbackType : rawType;
    const resolvedCat = getModuleCatalogEntry(resolvedType);
    const geomSpec = computeDefaultModuleGeometrySpec(heroDNA, resolvedType);

    const name = String(raw.name || resolvedCat.label).trim() || resolvedCat.label;
    const nodeName = sanitizeKitNodeName(name, i, usedNodeNames);
    usedNodeNames.add(nodeName);

    const prompt =
      String(raw.prompt || '').trim() ||
      `Build a modular ${resolvedCat.label} matching "${heroDNA.displayName}" with exact bounds [${geomSpec.targetSize.join(' x ')}m] and flush seams at every socket.`;

    slots.push({
      id: createModularKitId('mod'),
      index: i,
      name,
      nodeName,
      moduleType: resolvedType,
      gridFootprint: geomSpec.gridFootprint,
      targetSize: geomSpec.targetSize,
      sockets: geomSpec.sockets,
      prompt,
      enabled: true,
      status: 'planned',
    });
  }

  return {
    kitName,
    styleNotes,
    materialMode,
    slots,
  };
}

/**
 * Phase 2: Script-First Worker System Prompt for generating a single snap-compatible modular piece.
 */
export function buildModularKitWorkerSystemPrompt(
  heroDNA: HeroAssetDNA,
  materialMode: ModularMaterialMode,
  maxPolygons?: number,
  polygonBudgetMode?: AIPolygonBudgetMode
): string {
  const skillGuide = getScriptFirstSkillGuide();
  const maxPoly = typeof maxPolygons === 'number' && Number.isFinite(maxPolygons) ? Math.max(500, Math.round(maxPolygons)) : 18000;
  const targetPoly = Math.round(maxPoly * 0.8);
  const policy = getPolygonBudgetPolicy(polygonBudgetMode);

  return [
    'You are an expert Babylon.js Procedural 3D Technical Artist generating ONE snap-compatible modular kit asset in a single executable JavaScript script.',
    '',
    'CRITICAL OUTPUT FORMAT:',
    '- Output ONLY a single fenced ```javascript code block (no prose before or after).',
    '- Build ONLY this single modular piece — do NOT clear the scene, do NOT modify existing Hero or sibling meshes, do NOT create cameras/lights/ground planes.',
    '- Do NOT create Socket_* TransformNodes yourself — the host attaches standardized Socket_* nodes automatically after commit.',
    '',
    'HARD MODULAR GEOMETRY CONTRACT (MUST OBEY):',
    '- Coordinate system: Y-up, grounded cleanly at Y = 0 (bottom at Y = 0, top at target height).',
    '- Grid Origin (0, 0, 0) is the intersection center of the modular cell — NEVER shift corners or T-junctions away from (0, 0, 0)!',
    '- For 90° corners with Socket_West (-X at [-halfSpan, 0, 0]) and Socket_North (+Z at [0, 0, +halfSpan]): build the West arm along Z = 0 from X = -halfSpan to X = +thick/2, and the North arm along X = 0 from Z = -thick/2 to Z = +halfSpan, joining cleanly at the (0, 0) corner pillar.',
    '- For T-junctions with Socket_West (-X), Socket_East (+X), and Socket_North (+Z): build the straight run along Z = 0 from X = -halfSpan to X = +halfSpan, and the North branch along X = 0 from Z = 0 to Z = +halfSpan.',
    '- At EVERY declared socket plane, the structural cross-section (base plinth, main wall/deck body, top trim/railing) MUST terminate FLUSH on that exact plane with the Hero Asset cross-section dimensions so neighboring modules snap together with ZERO gap and ZERO overlap.',
    '- Every created mesh MUST be registered via `registerMesh(mesh)`.',
    '',
    describeMaterialModeContract(materialMode, heroDNA),
    '',
    `POLYGON BUDGET: Stay under ${maxPoly.toLocaleString()} triangles (target ~${targetPoly.toLocaleString()} tris; ${policy.label}).`,
    '',
    skillGuide ? `--- SCRIPT-FIRST MODELING GUIDE ---\n${skillGuide}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildModularKitWorkerUserPrompt(
  plan: ModularKitPlan,
  heroDNA: HeroAssetDNA,
  slot: ModularKitSlot,
  refinementHint?: string
): string {
  const lines: string[] = [
    `Build Modular Kit Piece: "${slot.name}" (Type: ${slot.moduleType})`,
    `Kit Name: "${plan.kitName}"`,
    `Style Notes: ${plan.styleNotes}`,
    '',
    formatHeroDnaSummary(heroDNA),
    '',
    `TARGET MODULE DIMENSIONS (W x H x D): ${slot.targetSize[0]}m x ${slot.targetSize[1]}m x ${slot.targetSize[2]}m`,
    'REQUIRED CONNECTOR SOCKETS (geometry MUST meet these exact planes flush):',
    ...slot.sockets.map(
      (s) =>
        `  - ${s.name}: faces ${s.direction} at local (${s.position[0]}, ${s.position[1]}, ${s.position[2]}), seam profile "${s.profile}" (${s.width}m wide x ${s.height}m tall)`
    ),
    '',
    `CONSTRUCTION BRIEF:\n${slot.prompt}`,
  ];

  if (refinementHint?.trim()) {
    lines.push(`\nUSER REFINEMENT / FIX INSTRUCTION (HIGH PRIORITY):\n${refinementHint.trim()}`);
  }

  lines.push('\nReturn ONLY the executable ```javascript code block.');
  return lines.join('\n');
}

/**
 * Wraps a generated Babylon.js script with a safe `getHeroMaterial(nameOrIndex)` helper
 * that binds directly to the live Material instances of the Hero Asset in the scene.
 */
export function wrapScriptWithHeroMaterialHelper(scriptCode: string, heroDNA: HeroAssetDNA): string {
  const matRefs = heroDNA.materials.map((m) => ({
    index: m.index,
    name: m.name,
    uniqueId: m.uniqueId,
  }));

  const preamble = [
    '// --- Injected Hero Shared Material Resolver ---',
    `const __heroMatRefs = ${JSON.stringify(matRefs)};`,
    'const getHeroMaterial = (nameOrIndex) => {',
    '  const allMats = (scene && Array.isArray(scene.materials)) ? scene.materials : [];',
    '  const resolveRef = (ref) => {',
    '    if (!ref) return null;',
    '    return allMats.find((m) => m && m.uniqueId === ref.uniqueId) || allMats.find((m) => m && m.name === ref.name) || null;',
    '  };',
    '  if (typeof nameOrIndex === "number") {',
    '    const ref = __heroMatRefs[nameOrIndex] || __heroMatRefs[0];',
    '    const found = resolveRef(ref);',
    '    if (found) return found;',
    '  } else if (typeof nameOrIndex === "string") {',
    '    const q = nameOrIndex.trim().toLowerCase();',
    '    const exactRef = __heroMatRefs.find((r) => r.name.toLowerCase() === q) || __heroMatRefs.find((r) => r.name.toLowerCase().includes(q));',
    '    const found = resolveRef(exactRef);',
    '    if (found) return found;',
    '    const direct = allMats.find((m) => m && m.name && m.name.toLowerCase() === q);',
    '    if (direct) return direct;',
    '  }',
    '  if (__heroMatRefs.length > 0) {',
    '    const fallback = resolveRef(__heroMatRefs[0]);',
    '    if (fallback) return fallback;',
    '  }',
    '  return typeof createPBRMaterial === "function" ? createPBRMaterial("HeroFallbackMat", { color: "#8a8f98", roughness: 0.72 }) : null;',
    '};',
    '// --- End Hero Shared Material Resolver ---',
    '',
  ].join('\n');

  return `${preamble}${scriptCode}`;
}

export { extractBabylonScriptFromReply };

function extractJsonObject(rawText: string): Record<string, any> | null {
  if (!rawText) return null;
  const trimmed = rawText.trim();

  // Try direct JSON parse first
  try {
    return JSON.parse(trimmed);
  } catch {
    // Continue to fenced / brace extraction
  }

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // Continue
    }
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    } catch {
      return null;
    }
  }
  return null;
}
