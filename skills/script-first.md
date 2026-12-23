---
id: script-first
name: Script-First Modeler
description: Compact, high-speed PBR-only Babylon.js scripting cheatsheet for building complete 3D models in a single modeler_execute_babylon_code call with high-level PBR and geometry helpers.
enabled: true
---

# Script-First Babylon.js Modeling Guide (100% PBR)

Build the **entire 3D model in ONE single `modeler_execute_babylon_code` call** whenever possible. Keep scripts concise by using the built-in PBR and geometry helpers instead of verbose boilerplate.

## 1. Coordinate System, Orientation & Units Table

- **Left-handed Y-up, Front = `+Z`**: The default viewport camera sits at `(0, 2.5, +6)` looking toward the origin. Always orient characters, creatures, vehicles, and facades facing **`+Z`** (toward the camera). `+X` is the model's right side (viewer's left from front); `-X` is the model's left side (viewer's right from front).
- **Grounding & Overlap**: Ground standing assets at **`Y = 0`** with `groundMesh(mesh, 0)` or align parts with `placeRelative(mesh, target, { side, gap, alignX, alignY, alignZ })` (use negative `gap: -0.02` to overlap adjoining parts and prevent gaps).
- **Units, Extents & Angles Reference**:
  | API / Helper | Parameter | Meaning / Unit |
  |---|---|---|
  | `MeshBuilder.CreateSphere` / `CreateCylinder` / `CreateTorus` | `diameter` / `diameterTop` / `diameterBottom` | **Full diameter** (not radius; `radius` is auto-converted with a warning) |
  | `createSDFMesh` (`ellipsoid`, `box`) | `size: [w, h, d]` | **Full extents** (width, height, depth) |
  | `createSDFMesh` (`sphere`, `capsule`, `round_cone`, `cylinder`, `torus`) | `radius`, `endRadius`, `thickness` | **Radius** (half-width) |
  | `createTube` (`stations`), `createLoft` (`rings`), `createLathe` (`[r, y]`) | `rx`, `rz`, `r` | **Radius** (half-width) |
  | `paintVertexRegions` / `applyStandProud` | `radii` | **Half-axes** (`[rx, ry, rz]`) |
  | `createBeveledBox` | `radius` | **Edge bevel radius** (not box radius) |
  | `mesh.rotation.*`, `radialArray` (`startAngle`/`endAngle`), `createLoft` (`twist`/`tiltX`/`tiltZ`) | angles | **Radians** |
  | `createSDFMesh` (`rotationDegrees`), `createStairs` (`totalAngleDegrees`) | angles | **Degrees** |
- **Babylon.js Pitfalls (vs. Blender / Three.js)**:
  1. `MeshBuilder.CreateCylinder` and `CreateSphere` take **`diameter` / `diameterTop` / `diameterBottom`** — NOT `radius` (`CreateCapsule`, `CreateIcoSphere`, `CreateDisc` DO take `radius`).
  2. `PBRMaterial` uses **`albedoColor`** and **`metallic`** — NOT `color` or `metalness`. Always prefer `createPBRMaterial(...)` (never `StandardMaterial`).
  3. Never call raw `MeshBuilder.ExtrudePolygon` (it extrudes downward `-Y` in XZ) — always use `extrudeShape2D(name, pts2D, depth, { plane: 'xy' | 'xz' | 'yz', bevel })`.
  4. Never pass `sideOrientation: Mesh.DOUBLESIDE` on closed solids (`createPBRMaterial` already sets `backFaceCulling = false`, so `DOUBLESIDE` causes self-Z-fighting).
  5. When painting colored `paintVertexGradient`, pass `{ resetAlbedo: true }` (or use `paintVertexRegions`) so vertex colors are not double-darkened by a dark `albedoColor`.
  6. For glowing parts, prefer PBR `emissive` + `emissiveIntensity` (exported to GLB) and avoid `glowLayer.addIncludedOnlyMesh(...)` which disables depth occlusion by opaque meshes in raw Babylon.js.
  7. **`rotationQuaternion` overrides `.rotation`**: Once `mesh.rotationQuaternion` is set (e.g. by `scatterOnMesh(..., { alignToNormal: true })`), Babylon ignores `mesh.rotation` until `mesh.rotationQuaternion = null`.
- **Polygon Budget**: Keep small details & foliage low-poly (`tessellation: 6–8`, `createTree`, `createFoliageCluster`). Give primary forms 50–65%, secondary 25–35%, tertiary details < 10–15%.

## 2. PBR Material & Surface Helpers (PBR ONLY)

- **`createPBRMaterial(name, opts)`** — full PBR with automatic 4-map synthesis (Albedo + Normal + ORM + AO):
  - `preset` (30 presets): `'architectural_glass'`, `'clear_glass'`, `'frosted_glass'`, `'gemstone'`, `'polished_steel'`, `'brushed_steel'`, `'aluminium'`, `'copper'`, `'brass'`, `'gold'`, `'painted_metal'`, `'candy_coat'`, `'glossy_plastic'`, `'matte_plastic'`, `'rubber'`, `'unfinished_wood'`, `'varnished_wood'`, `'natural_stone'`, `'marble'`, `'glazed_ceramic'`, `'skin'`, `'hair'`, `'fur'`, `'fabric'`, `'velvet'`, `'silk_satin'`, `'leather'`, `'foliage'`, `'bone_horn'`, `'clay'`.
  - `pattern` (27 procedural 4-map patterns): `'stone'`, `'wood'`, `'metal'`, `'brick'`, `'tiles'`, `'marble'`, `'fabric'`, `'leather'`, `'velvet'`, `'fur'`, `'hair'`, `'skin'`, `'bark'`, `'foliage'`, `'grass'`, `'sand'`, `'rust'`, `'carbon'`, `'scales'`, `'ceramic'`, `'bone'`, `'painted_metal'`, `'candy_coat'`, `'checker'`, `'grid'`, `'noise'`, `'gradient'`.
  - Options: `color`, `secondaryColor`, `accentColor`, `palette`, `colorGradient`, `roughness`, `metallic`, `alpha`, `transmission`, `ior`, `clearcoat`, `clearcoatRoughness`, `sheen`, `sheenRoughness`, `sheenColor`, `anisotropy`, `anisotropyAngle`, `subsurface`, `subsurfaceTint`, `emissive`, `emissiveIntensity`, `scale`, `uScale`, `vScale`, `bumpLevel`, `aoStrength`, `seed`, `backFaceCulling`.
- **`createPBRFromCanvas(name, size, drawFn, opts)`** — custom 2D pattern in `drawFn(ctx, size)` with auto Albedo + Normal + ORM + AO (+ optional `emissiveDrawFn(ctx, size)`).
- **`createFacadeMaterial(name, { floors, bays, glassColor, frameColor, spandrelColor, litColor, litRatio, uScale, vScale })`** — 1-line architectural glass curtainwall with clearcoat glass, metallic mullions, and lit windows.
- **`createWaterMaterial(name, { color, deepColor, alpha, roughness, ior, rippleScale, rippleStrength })`** — 1-line PBR water.
- **`await generatePBRTexture(name, prompt, { style, preset, uScale, vScale, normalStrength })`** — AI/procedural 4-map PBR texture from a surface-only prompt (no object nouns).
- **`paintVertexGradient(mesh, { fromColor, toColor, axis: 'y'|'x'|'z'|'radial', aoBottom, noise, resetAlbedo })`** — grounding AO or tonal variation (`resetAlbedo: true` safely clones shared materials to white albedo).
- **`paintVertexRegions(mesh, regions, baseColor)`** — seamless 3D SDF vertex markings: `{ shape: 'sphere'|'ellipsoid'|'tapered_capsule'|'axis_band', color, center, radii, radius, start, end, r1, r2, axis, min, max, softness, mirrorX }`.
- **`autoUV(mesh, scale)`** (or `applyWorldUV(mesh, scale)`) — uniform world-space UVs so textures never stretch.

## 3. Geometry, Architecture, Organic & Layout Helpers (All Auto-Register)

- **Hard-Surface & Props**:
  - `createBeveledBox(name, { width, height, depth, radius, segments, material, position })`
  - `bevelMesh(mesh, { width, segments, angleThresholdDeg })` — chamfer/fillet sharp edges on any solid mesh.
  - `extrudeShape2D(name, pts2D, depth, { plane: 'xz'|'xy'|'yz', center, holes, y, bevel, material, position })` — true 45° chamfered extrusion (`plane: 'xy'` centers along Z by default for side/front profiles; `'xz'` grounds at `y = 0`).
  - **2D Profile Helpers** (return CCW `[x, y]` arrays directly usable in `extrudeShape2D` / `holes`, `createLathe`, `createSweptProfile`):
    - `roundedRect(width, height, radius, segments = 4)` / `circle(radius, segments = 24, { center, rx, ry })` / `slot(length, width, segments = 8)` / `filletPolygon(points, radius, segments = 4)` (supports scalar or per-corner radius).
  - `createSweptProfile(name, profile2D, path3D, { smooth, closed, closedProfile, mitered, scaleStart, scaleEnd, cap, material, position })` — twist-free Parallel Transport sweep (`mitered: true` for crisp 90° frames/cornices).
  - `createLathe(name, profile2D, { tessellation, arc, smooth, cap, closed, material, position })` — revolved solid from `[radius, y]` pairs (`arc: 0.5` for 180° half-domes, wheel arches, hoods).
  - `await booleanOp(baseMesh, toolMeshOrArray, 'subtract'|'union'|'intersect', newName, { keepTool, bevelWidth, bevelSegments, nonDestructive })` — pass an array of cutters `[c1, c2, ...]` to carve multiple holes/vents in a single clean CSG pass with one final bevel.
  - `solidifyMesh(mesh, thickness = 0.08, flip = false)` — watertight wall thickness for hollow shells/bowls/helmets.
  - `facetExtrude(mesh, dir, dist)` / `facetInset(mesh, dir, inset, depth)` / `facetArc(mesh, dir, segs, height)` / `facetCutThrough(mesh, dir, depth)` / `subdivideMesh(mesh, iters)` — box-modeling edits (`dir`: `'top'|'bottom'|'front'|'back'|'left'|'right'`).
- **Parametric Architecture**:
  - `createWallWithOpenings(name, { width, height, thickness, openings: [{ type: 'rect'|'arch'|'round', x, y, width, height, archRise, frame }], plinthHeight, corniceHeight, material, position })` — manifold wall supporting multi-story stacked openings and frames.
  - `await createArch(name, { style: 'round'|'pointed'|'segmental'|'horseshoe'|'flat', span, pierHeight, pierWidth, rise, thickness, depth, keystone, impostCap, material, position })`
  - `await createColumn(name, { order: 'doric'|'tuscan'|'ionic'|'corinthian'|'modern', height, radius, taper, flutes, material, position })`
  - `await createStairs(name, { style: 'straight'|'spiral', steps, width, stepRise, stepRun, height, length, railing: 'none'|'left'|'right'|'both', innerRadius, totalAngleDegrees, material, position })`
  - `await createRoof(name, { style: 'gable'|'hip'|'pyramid'|'shed'|'dome', width, depth, height, overhang, thickness, ridgeCap, gableWall, material, position })`
  - `await createMolding(name, { path, profile: 'cornice'|'ogee'|'cove'|'torus'|'baseboard'|'cyma_recta'|'stepped'|'custom', profilePoints, width, height, closed, material, position })`
- **Characters, Creatures & Organic Geometry**:
  - `getHumanoidLandmarks({ height, style: 'realistic'|'stylized'|'chibi'|'heroic', heads, shoulderWidth, hipWidth, armPose: 'a_pose'|'relaxed'|'t_pose' })` — returns grounded (`Y = 0`), Front=`+Z` joint coordinates (`crown`, `headCenter`, `chin`, `neckBase`, `chest`, `waist`, `pelvis`, `crotch`, `shoulderL/R`, `elbowL/R`, `wristL/R`, `handTipL/R`, `hipL/R`, `kneeL/R`, `ankleL/R`, `footFrontL/R`, `eyeL/R`, `earL/R`) and `metrics.limbRadius` so SDF/Tube limbs connect consistently with zero guesswork.
  - `await createSDFMesh(name, parts, { symmetryX, resolution, smoothK, subdivide, smoothIterations, targetTriangles, materialPreset, color, vertexPaintRegions, rootTipGradient, standProud, material, position })` — smooth watertight organic clay (recommended organic defaults: `resolution: 48, smoothK: 0.05..0.08, subdivide: 1, smoothIterations: 3..4, symmetryX: true`; parts thinner than 1.5 voxels emit a warning — use `createTube`/`extrudeShape2D` for thin fins/straps). Each part: `{ shape: 'sphere'|'ellipsoid'|'box'|'capsule'|'round_cone'|'cylinder'|'torus'|'cone', op?: 'union'|'subtract'|'intersect', blend?, center?, size?, start?, end?, radius?, endRadius?, thickness?, height?, rounding?, rotationDegrees?, color?, mirrorX? }`.
  - `createTube(name, pathOrStations, { radius, radiusStart, radiusEnd, radii, ellipticalRatio, tessellation, tubularSegments, smooth, closed, cap, material, position })` — twist-free Parallel Transport sweep; pass `stations: [{ x, y, z, rx, rz?, twist? }]` with `rx: 0, rz: 0` at an end for clean single-vertex pointed tips (horns, tails, claws, limbs, hair locks).
  - `createLoft(name, rings, { sides, smooth, subdivisions, squareness, cap, material, position })` — lofting over `{ y, rx, rz?, offsetX?, offsetZ?, twist?, tiltX?, tiltZ?, squareness? }` (`smooth: true` Catmull-Rom between rings; `squareness: 4..6` for rounded-rect armor/hulls/boots).
  - `applyStandProud(mesh, { center, radii, clearance })` — pushes shell vertices (hair, helmets, armor) cleanly outside an inner anatomy ellipsoid.
  - `subdSmooth(mesh, iterations = 1)` — Catmull-Clark subdivision smoothing.
  - `deformMesh(mesh, (pos, normal, uv, idx) => void)` — vertex displacement with auto normal recomputation.
- **Nature, Terrain, Text, Decals & Post-Processing**:
  - `createTree(name, { style: 'palm'|'pine'|'oak'|'cypress', height, bend, fronds, seed, trunkMat, foliageMat, position })` (~200–350 tris).
  - `createFoliageCluster(name, { radius, lobes, detail: 'low'|'medium', seed, material, position })` (~80–150 tris).
  - `createTerrainPatch(name, { width, depth, subdivisions, heightFn: (x, z) => y, material, position })`
  - `await createHeightmap(name, { preset: 'island'|'mountains'|'peak'|'volcano'|'canyon'|'dunes', width, depth, maxHeight, subdivisions, texture1, texture2, texture3, material })`
  - `await createTextMesh(text, { name, font: 'kenney_future'|'droid_sans_bold'|'droid_sans_regular', size, depth, color, material, position })`
  - `await placeDecal(targetMesh, { decalType, prompt, face, position, size, opacity, mergeIntoMesh })`
  - `await retopologizeMesh(mesh, { mode: 'decimate', targetTriangles, ratio })` / `await uvUnwrap(mesh)` / `await bakeTextures(lowMesh, highMesh)` / `await rigMesh(mesh, { preset: 'humanoid'|'chibi'|'mixamo_65'|'quadruped'|'spine_chain' })` / `separateMesh(mesh)`.
- **Composition, Alignment & Arrays**:
  - `mergeMeshes(meshes, name, { multiMaterial, disposeSource })` — **always prefer over raw `Mesh.MergeMeshes`**.
  - `mirrorMesh(mesh, 'x'|'y'|'z', newNameOrOpts)` — preserves mirrored pivot & crisp normals; pass `{ name, merge: true }` to fuse both halves.
  - `groundMesh(mesh, targetY = 0)` / `placeOnTop(upper, lower, gap = 0)` / `placeRelative(mesh, target, { side: 'top'|'bottom'|'left'|'right'|'front'|'back'|'center', gap, alignX, alignY, alignZ, offset })`.
  - `placeOnSurface(mesh, target, { side: 'front'|'back'|'left'|'right'|'top'|'bottom', at, from, direction, embed, alignToNormal, upAxis, offset })` — directional raycast placement onto curved/sloped surfaces (ideal for eyes, ears, buttons, rivets, badges, and horns with `embed: 0.01..0.02` so parts never float in front of cheeks or hulls).
  - `arrayAlongPath(mesh, points, { alignToTangent, keepOriginal, merge, name })` / `radialArray(mesh, count, radius, { center, startAngle, endAngle, faceOutward, keepOriginal, merge, name })` / `gridArray(mesh, { cols, rows, layers, spacingX, spacingZ, spacingY, center, keepOriginal, merge, name })`.
  - `scatterOnMesh(proto, target, count, { seed, minScale, maxScale, randomYaw, alignToNormal, minDistance, yOffset, margin, keepOriginal, merge, name })` — raycasts directly onto sloped/curved surfaces.
  - `getMesh(name)` / `getBounds(mesh)` / `getPolyCount(mesh?)`.

## 4. Gold-Standard Script Recipes

### Recipe A — Hard-Surface Prop / Mechanical Assembly

```js
const steel = createPBRMaterial("Steel_PBR", {
  preset: "brushed_steel",
  pattern: "metal",
  scale: 2,
});
const trim = createPBRMaterial("Trim_PBR", {
  preset: "painted_metal",
  color: "#c44536",
  clearcoat: 0.5,
});
const body = createBeveledBox("Chassis", {
  width: 1.4,
  height: 0.5,
  depth: 0.8,
  radius: 0.05,
  material: steel,
});
const ventCut = createBeveledBox("VentCut", {
  width: 0.4,
  height: 0.2,
  depth: 1.0,
  position: [0, 0.05, 0],
});
const chassis = await booleanOp(body, ventCut, "subtract", "Chassis_Carved", {
  bevelWidth: 0.015,
  bevelSegments: 1,
});
const finL = extrudeShape2D(
  "Fin_L",
  [
    [0, 0],
    [0.45, 0],
    [0.3, 0.35],
    [0, 0.25],
  ],
  0.06,
  { plane: "xy", bevel: 0.01, material: trim },
);
placeRelative(finL, chassis, {
  side: "top",
  gap: -0.02,
  alignX: "min",
  alignZ: "min",
  offset: [0.1, 0, 0.08],
});
const finR = mirrorMesh(finL, "z", "Fin_R");
const assembly = mergeMeshes([chassis, finL, finR], "Prop_Assembly");
groundMesh(assembly, 0);
return "Built beveled hard-surface assembly grounded at Y=0";
```

### Recipe B — Stylized Character / Organic Creature

```js
const skin = createPBRMaterial("Creature_Skin", {
  preset: "skin",
  color: "#6fa874",
  roughness: 0.45,
  bumpLevel: 0.08,
});
const hornMat = createPBRMaterial("Horn_PBR", {
  preset: "bone_horn",
  color: "#e6dcc5",
});
const body = await createSDFMesh(
  "Creature_Body",
  [
    {
      shape: "ellipsoid",
      center: [0, 0.65, 0],
      size: [0.46, 0.58, 0.4],
      blend: 0.06,
    },
    {
      shape: "ellipsoid",
      center: [0, 1.18, 0.05],
      size: [0.42, 0.38, 0.4],
      blend: 0.05,
    },
    {
      shape: "round_cone",
      start: [0.16, 0.42, 0],
      end: [0.18, 0.06, 0.04],
      radius: 0.11,
      endRadius: 0.08,
      blend: 0.04,
    },
    {
      shape: "round_cone",
      start: [0.22, 0.85, 0],
      end: [0.46, 0.62, 0.1],
      radius: 0.09,
      endRadius: 0.06,
      blend: 0.04,
    },
  ],
  { symmetryX: true, resolution: 48, subdivide: 1, material: skin },
);
paintVertexRegions(
  body,
  [
    {
      shape: "ellipsoid",
      center: [0, 0.62, 0.18],
      radii: [0.18, 0.24, 0.12],
      color: "#d8e3b8",
    },
  ],
  "#6fa874",
);
const hornL = createTube(
  "Horn_L",
  [
    { x: 0.14, y: 1.32, z: -0.02, rx: 0.06, rz: 0.05 },
    { x: 0.24, y: 1.48, z: -0.1, rx: 0.035, rz: 0.03 },
    { x: 0.3, y: 1.62, z: -0.18, rx: 0, rz: 0 },
  ],
  { smooth: true, tessellation: 10, material: hornMat },
);
const hornR = mirrorMesh(hornL, "x", "Horn_R");
groundMesh(body, 0);
return "Built organic creature with SDF body, vertex markings, and tapered horns";
```

## 5. Clean Output & Scope

- **Babylon classes in scope** (no imports): `scene`, `service`, `BABYLON`, `MeshBuilder`, `Mesh`, `TransformNode`, `Vector2`, `Vector3`, `Color3`, `Color4`, `Quaternion`, `Matrix`, `Curve3`, `Path3D`, `Axis`, `Space`, `Angle`, `Tools`, `PolygonMeshBuilder`, `GlowLayer`, `PBRMaterial`, `MultiMaterial`, `Texture`, `DynamicTexture`, `VertexData`, `VertexBuffer`, `CSG`, `CSG2`, `earcut`.
- **Group parts by material** via `mergeMeshes(...)` into ~4–14 logical named meshes and reuse shared `PBRMaterial` instances.
- **Automatic rollback**: Any thrown error rolls back all newly created meshes/materials and reports the failing line number.
- Return a concise summary string (e.g. `return "Built 6 PBR meshes grounded at Y=0";`).
