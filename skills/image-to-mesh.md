---
id: image-to-mesh
name: Image to 3D Mesh Vision Analyzer & Procedural Sculptor
description: Guidance for reconstructing clean, 360-degree 3D Babylon.js models from reference images, concept art, and screenshots.
enabled: true
---

# Image to 3D Mesh Vision & Procedural Sculpting Skill

Use this skill whenever a user provides a reference image (photograph, concept art, product render, 2D game sprite, or viewport screenshot) and requests creating, reconstructing, or updating a 3D model.

## Core Principles

1. **Build Efficiently (Batch or Script-First)**:
   - Prefer building the complete 3D model in **1–2 turns** using `modeler_execute_babylon_code` (or a single batched turn of `modeler_*` tool calls), rather than splitting every single part into separate round-trips.
2. **Orientation, Ground & Seam Overlap (No Floating Parts)**:
   - Ground standing objects at `Y = 0` (`Y` is up) and orient the front of the subject toward **`+Z`** (facing the default viewport camera).
   - Adjacent components must physically intersect by `0.02–0.05` units so there are no hairline gaps (use `placeRelative(..., { gap: -0.02 })` or `placeOnSurface(..., { embed: 0.015 })` in Script-First).
3. **Anti-Slab Rule (True 3D Volume)**:
   - Never produce a flat 2.5D cardboard cutout. Give meshes rounded cross-sections, bevels (`createBeveledBox` / `bevelMesh` / `modeler_create_rounded_box`), tapered sweeps (`createTube` / `modeler_create_tube`), rotational profiles (`createLathe` / `modeler_create_lathe`), or smooth organic SDF blends (`createSDFMesh` / `modeler_create_sdf_mesh`).
4. **True 3D Bilateral Symmetry (Do NOT Copy 2D Photo Perspective)**:
   - When reconstructing symmetric vehicles, props, furniture, or characters from a 3/4 photograph, **never** mistake perspective foreshortening for asymmetric placement.
   - Paired components (twin thrusters/exhausts, wheels, wings, handlebars, headlights, armrests, legs) MUST be placed **bilaterally symmetrically** across the centerline (`±Z` or `±X`) at the **same longitudinal coordinate** (using `for (const s of [-1, 1])` or `mirrorMesh`) and aligned **parallel to the main body axis** (never staggered on the same side or angled sideways toward the photo's camera!).
5. **Color Sampling & PBR Materials**:
   - Sample realistic desaturated median colors from the reference image (avoiding blown-out white `> 240` or crushed black `< 30` albedo).
   - Differentiate roughness and metallic values across functional parts (e.g. matte rubber/wood vs. brushed metal/glass).
   - Materials created via `createPBRMaterial` are already double-sided (`backFaceCulling = false`, `twoSidedLighting = true`); keep `Mesh.DEFAULTSIDE` on closed solids to avoid self-Z-fighting.
   - **Smooth Cartoon / Stylized Surfaces**: When the reference is a clean cartoon, mascot, or vinyl-toy character, keep surfaces silky smooth (`roughness: 0.35–0.55`) and **avoid** noisy procedural normal/bump relief (`bumpLevel: 0.05–0.12` in `createPBRMaterial`, or omit bump relief) so smooth heads, helmets, and suits never look like dented clay.
6. **Stylized Character & Organic Geometry Rules (No Bumps, No Stiff Pegs, No Broken Fins)**:
   - **Smooth Heads, Helmets & Bodies**: Prefer parametric spheres/lathes + `subdSmooth`, or `createSDFMesh` / `modeler_create_sdf_mesh` with canonical organic settings (`resolution: 48`, `smoothK: 0.05..0.08`, `subdivide: 1`, `smoothIterations: 3..4`, `symmetryX: true`) so curved shells and visor cutouts are clean and bump-free.
   - **Thin Fins, Crests, Visors & Straps**: NEVER build thin fins, helmet crests, or straps as thin SDF parts (they tear or vanish in the voxel grid) or single-sided planes. Build head fins/crests using `createTube` (elliptical `rx`/`rz` stations along a curved spine, tapering to a clean tip and embedded `>= 0.04m` into the helmet) or a thick `extrudeShape2D` + `subdSmooth`.
   - **Natural Articulated Limbs**: NEVER stick straight 2-point cylinders into a torso with visible gaps. Either blend torso + shoulders + arms + hips + legs in ONE unified SDF mesh (`round_cone` primitives with `blend: 0.04..0.08`, `symmetryX: true`, `resolution: 48`, `subdivide: 1`), OR use `createTube` with 4–5 curved anatomical stations (shoulder → deltoid → elbow/knee bend → forearm/shin → wrist/ankle, `smooth: true`) and `0.03–0.05m` overlap into torso, gloves, and boots.
7. **Pipeline Mapping (Script-First vs. Core Tools)**:
   - **In Script-First (`modeler_execute_babylon_code`)**: Call the in-script helpers directly — `createBeveledBox`, `extrudeShape2D` (+ `roundedRect`/`slot`/`filletPolygon`), `await booleanOp`, `createLathe`, `await createSDFMesh`, `createTube`, `createLoft`, `subdSmooth`, `placeOnSurface`, `getHumanoidLandmarks`, `createWallWithOpenings`, `await createArch/createColumn/createRoof/createStairs`, `createPBRMaterial` — do NOT attempt to invoke unavailable standalone `modeler_*` tools.
   - **In Core Tools / Full Studio**: Use the matching standalone tools (`modeler_create_rounded_box`, `modeler_boolean_operation`, `modeler_create_lathe`, `modeler_create_sdf_mesh`, `modeler_create_tube`, `modeler_subd_smooth`, `modeler_create_wall`, `modeler_create_arch`, `modeler_create_column`, `modeler_create_roof`, `modeler_create_stairs`) or `modeler_generate_neural_mesh` (when a Neural 3D provider is active).
