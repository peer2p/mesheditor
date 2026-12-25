/**
 * Mesh Editor — Workflows & Use Cases Data
 *
 * Edit this array to add, reorder, or update workflows rendered on workflows.html.
 *
 * Fields:
 *   id       : Unique URL-safe slug (enables deep-linking via workflows.html#<id>)
 *   category : One of the category labels listed in WORKFLOW_CATEGORIES below
 *   title    : Short, action-oriented workflow title
 *   summary  : One-line description of the goal / outcome
 *   steps    : Ordered array of concise steps (rendered as Step 1 -> Step 2 -> ...)
 *   tools    : Array of Mesh Editor tools / menus involved
 *   youtube  : Optional YouTube URL (watch, youtu.be, shorts, embed) or 11-char video ID.
 *              Leave empty ("") if no video is linked yet; the Watch Video button appears automatically once set.
 */

window.WORKFLOW_CATEGORIES = [
  'AI & MCP Pipelines',
  'Quick Edits & Cleanup',
  'Convert & Optimize',
  '3D Creation & Modeling',
  'UVs, Materials & Texturing',
  'Rigging & Animation',
  'Scan, Splat & 3D Print'
];

window.MESH_EDITOR_WORKFLOWS = [
  // =========================================================================
  // QUICK EDITS & CLEANUP
  // =========================================================================
  {
    id: 'modify-existing-mesh',
    category: 'Quick Edits & Cleanup',
    title: 'Modify an Existing 3D Model',
    summary: 'Delete, move, rotate, or scale individual parts of an imported asset.',
    steps: [
      'Load file (Drag & Drop or File → Open 3D Model)',
      'Select submeshes in the Viewport or Scene Objects',
      'Delete, move, rotate, or scale parts with the transform gizmos',
      'Export the updated file (File → Export)'
    ],
    tools: ['Scene Objects', 'Transform Gizmos', 'Export'],
    youtube: ''
  },
  {
    id: 'split-and-extract-parts',
    category: 'Quick Edits & Cleanup',
    title: 'Split a Combined Mesh into Separate Parts',
    summary: 'Break a single merged mesh into loose islands or submeshes for individual editing.',
    steps: [
      'Load the combined 3D model',
      'Select the target mesh in the Viewport or Scene Objects',
      'Run Actions → Extract Submeshes',
      'Edit, recolor, delete, or export individual pieces'
    ],
    tools: ['Actions → Extract Submeshes', 'Scene Objects'],
    youtube: ''
  },
  {
    id: 'combine-multiple-files',
    category: 'Quick Edits & Cleanup',
    title: 'Combine Multiple 3D Files into One Asset',
    summary: 'Kitbash or assemble several models into a single scene and optionally merge them.',
    steps: [
      'Load the base model (File → Open 3D Model)',
      'Append additional models via File → Import or Drag & Drop',
      'Position, rotate, and scale each part with the gizmos',
      'Select parts and run Actions → Merge Meshes (or Group) → Export'
    ],
    tools: ['Import', 'Transform Gizmos', 'Actions → Merge Meshes'],
    youtube: 'https://youtu.be/mTSdQSWnGXU'
  },
  {
    id: 'fix-pivot-scale-orientation',
    category: 'Quick Edits & Cleanup',
    title: 'Fix Pivot Point, Scale & Orientation',
    summary: 'Recenter off-axis pivots and normalize dimensions before importing into a game engine.',
    steps: [
      'Load the 3D file and select the mesh',
      'Run Actions → Center Pivot to align the origin',
      'Check and adjust exact dimensions or transforms in Mesh Properties',
      'Export the cleaned asset'
    ],
    tools: ['Actions → Center Pivot', 'Mesh Properties'],
    youtube: ''
  },
  {
    id: 'clean-up-mesh-faces',
    category: 'Quick Edits & Cleanup',
    title: 'Remove Unwanted Faces or Patch Geometry',
    summary: 'Select and delete stray polygons, extrude faces, or tweak vertices directly.',
    steps: [
      'Load the model and select the target mesh',
      'Open Facet & Vertex Editor',
      'Switch to Face, Edge, or Vertex mode to delete, extrude, or move elements',
      'Close the tool and export the repaired mesh'
    ],
    tools: ['Facet & Vertex Editor'],
    youtube: 'https://youtu.be/ccRAY3ZFfoE'
  },
  {
    id: 'inspect-and-preview-scene',
    category: 'Quick Edits & Cleanup',
    title: 'Inspect Lighting, Wireframe & Hierarchy',
    summary: 'Quickly audit mesh counts, triangle budgets, normals, and PBR response under different HDRIs.',
    steps: [
      'Drop any 3D file into the viewport',
      'Inspect hierarchy in Scene Objects and stats in Mesh Properties',
      'Switch lighting presets and skybox in Scene & Environment',
      'Use Bounds / Wireframe toggles to verify silhouette and scale'
    ],
    tools: ['Scene Objects', 'Mesh Properties', 'Scene & Environment'],
    youtube: ''
  },

  // =========================================================================
  // CONVERT & OPTIMIZE
  // =========================================================================
  {
    id: 'compress-for-web',
    category: 'Convert & Optimize',
    title: 'Compress a Heavy 3D Model for Web & Mobile',
    summary: 'Shrink file sizes dramatically using GLB export compression options.',
    steps: [
      'Load the source 3D file (GLB, GLTF, OBJ, FBX, STL, DAE)',
      'Optionally run Actions → Optimize Model to simplify geometry or textures',
      'Open File → Export and choose GLB with compression options enabled',
      'Download the lightweight web-ready GLB'
    ],
    tools: ['Actions → Optimize Model', 'File → Export'],
    youtube: 'https://youtu.be/ERM2Xw16Kts'
  },
  {
    id: 'convert-3d-formats',
    category: 'Convert & Optimize',
    title: 'Convert Between 3D File Formats',
    summary: 'Convert GLB, GLTF, OBJ, STL, PLY, 3MF, DAE, or Babylon files locally with zero uploads.',
    steps: [
      'Load your source file (Drag & Drop or File → Open 3D Model)',
      'Verify scale, orientation, and materials in the viewport',
      'Open File → Export and pick your target format',
      'Save the converted file directly to disk'
    ],
    tools: ['File → Open 3D Model', 'File → Export'],
    youtube: 'https://youtu.be/_pW24brfvq8'
  },
  {
    id: 'decimate-and-create-lods',
    category: 'Convert & Optimize',
    title: 'Decimate High-Poly Meshes for Game Engines',
    summary: 'Reduce polygon count while preserving silhouette and UVs for real-time rendering.',
    steps: [
      'Load the high-poly mesh',
      'Open Actions → Optimize Model (or Figure Sculpt & Retopo)',
      'Set target triangle budget / decimation ratio and apply',
      'Verify shading and export as GLB / OBJ'
    ],
    tools: ['Actions → Optimize Model', 'Figure Sculpt & Retopo'],
    youtube: 'https://youtu.be/zrlTwk98pmY'
  },
  {
    id: 'bake-normal-and-ao-maps',
    category: 'Convert & Optimize',
    title: 'Bake High-Poly Detail onto a Low-Poly Mesh',
    summary: 'Transfer fine surface detail and ambient occlusion into lightweight texture maps.',
    steps: [
      'Prepare both high-poly source and UV-unwrapped low-poly target meshes',
      'Open Normal & AO Baker',
      'Select source & target meshes, resolution, and map types (Normal, AO)',
      'Bake maps and apply them directly to the low-poly material'
    ],
    tools: ['UV Unwrap & Texel Density', 'Normal & AO Baker', 'Material & Texture'],
    youtube: ''
  },

  // =========================================================================
  // 3D CREATION & MODELING
  // =========================================================================
  {
    id: 'blockout-with-primitives',
    category: '3D Creation & Modeling',
    title: 'Block Out Props & Scenes with Primitives',
    summary: 'Build stylized props, furniture, or level greyboxes from parametric primitives.',
    steps: [
      'Open Create Mesh to spawn boxes, cylinders, spheres, cones, or toruses',
      'Arrange and duplicate parts with Transform Gizmos and Cmd/Ctrl+D',
      'Group or merge finished parts via Actions → Group / Merge Meshes',
      'Assign materials and export'
    ],
    tools: ['Create Mesh', 'Transform Gizmos', 'Material & Texture'],
    youtube: 'https://youtu.be/ZPav_XdDiZg'
  },
  {
    id: 'boolean-hard-surface-csg',
    category: '3D Creation & Modeling',
    title: 'Cut Holes & Combine Shapes with Booleans (CSG)',
    summary: 'Create mechanical cutouts, hollows, and hard-surface joints using Union, Subtract, and Intersect.',
    steps: [
      'Create or import two overlapping meshes (base + cutter)',
      'Position the cutter mesh with the transform gizmos',
      'Open Constructive Solid Geometry and select Union, Subtract, or Intersect',
      'Apply the boolean operation and clean up or export'
    ],
    tools: ['Create Mesh', 'Constructive Solid Geometry'],
    youtube: 'https://youtu.be/QE9ozbJYjSo'
  },
  {
    id: 'organic-sculpting',
    category: '3D Creation & Modeling',
    title: 'Sculpt Organic Figures, Creatures & Props',
    summary: 'Push, pull, inflate, crease, and smooth high-resolution clay meshes with symmetry.',
    steps: [
      'Start from a base primitive or imported base mesh',
      'Open Figure Sculpt & Retopo and enable symmetry if needed',
      'Use Draw, Grab, Inflate, Crease, and Smooth brushes to shape the form',
      'Retopologize / decimate if needed, then unwrap and texture'
    ],
    tools: ['Create Mesh', 'Figure Sculpt & Retopo'],
    youtube: 'https://youtu.be/6QzAmK46DgM'
  },
  {
    id: 'minicad-precision-parts',
    category: '3D Creation & Modeling',
    title: 'Design Precision Parts with MiniCAD Studio',
    summary: 'Sketch exact 2D profiles and extrude, revolve, or chamfer technical parts.',
    steps: [
      'Open MiniCAD Studio',
      'Draw a 2D sketch profile with exact dimensions or constraints',
      'Extrude or revolve the sketch into a 3D solid',
      'Refine with Constructive Solid Geometry and export as STL / 3MF / GLB'
    ],
    tools: ['MiniCAD Studio', 'Constructive Solid Geometry'],
    youtube: ''
  },
  {
    id: 'voxel-art-creation',
    category: '3D Creation & Modeling',
    title: 'Build Voxel Art & Blocky Game Assets',
    summary: 'Paint, carve, and recolor 3D voxel grids and convert them into clean meshes.',
    steps: [
      'Open Voxel Painter',
      'Pick palette colors and paint or erase voxels on the 3D grid',
      'Use symmetry and fill tools to speed up construction',
      'Bake/export the resulting optimized mesh as GLB or OBJ'
    ],
    tools: ['Voxel Painter', 'File → Export'],
    youtube: 'https://youtu.be/_9iHPJEV0CU'
  },
  {
    id: 'extrude-cables-pipes-paths',
    category: '3D Creation & Modeling',
    title: 'Create Cables, Pipes, Roads & Ribbons Along a Path',
    summary: 'Draw 3D spline curves and sweep custom cross-section profiles along them.',
    steps: [
      'Open Path Extrusion',
      'Place and adjust control points in the 3D viewport to shape the curve',
      'Choose a profile shape, radius, and segment resolution',
      'Generate the mesh and apply materials'
    ],
    tools: ['Path Extrusion', 'Material & Texture'],
    youtube: 'https://youtu.be/A95cUh8eQB4'
  },
  {
    id: 'create-3d-text-logos',
    category: '3D Creation & Modeling',
    title: 'Generate Extruded 3D Text & Signage',
    summary: 'Turn typography into beveled 3D meshes for logos, titles, or embossed prints.',
    steps: [
      'Open 3D Text',
      'Enter text, choose font, depth, and bevel settings',
      'Generate the 3D text mesh and style it in Material & Texture',
      'Optionally boolean-merge onto a base plate or export directly'
    ],
    tools: ['3D Text', 'Material & Texture'],
    youtube: 'https://youtu.be/xXRcBuHwxeI'
  },
  {
    id: 'generate-heightmap-terrain',
    category: '3D Creation & Modeling',
    title: 'Generate 3D Terrain from a Heightmap',
    summary: 'Turn grayscale elevation maps or procedural noise into sculpted landscape meshes.',
    steps: [
      'Open Heightmap Terrain',
      'Upload a grayscale heightmap or generate procedural terrain noise',
      'Tune width, height scale, and subdivision detail',
      'Create the terrain mesh and paint textures or decals on top'
    ],
    tools: ['Heightmap Terrain', '3D Texture Painter'],
    youtube: ''
  },
  {
    id: 'procedural-node-graph',
    category: '3D Creation & Modeling',
    title: 'Build Procedural Geometry & Materials with Node Graphs',
    summary: 'Wire up parametric Babylon.js Node Geometry (NGE) and Node Material (NME) graphs.',
    steps: [
      'Open Node Graph (NGE / NME)',
      'Start from a preset or connect geometry / shader nodes visually',
      'Tweak exposed parameters in real time',
      'Bake the generated mesh or material into the scene'
    ],
    tools: ['Node Graph (NGE / NME)'],
    youtube: ''
  },

  // =========================================================================
  // UVs, MATERIALS & TEXTURING
  // =========================================================================
  {
    id: 'auto-uv-unwrap',
    category: 'UVs, Materials & Texturing',
    title: 'Unwrap UVs & Check Texel Density',
    summary: 'Generate clean UV layouts before painting, baking, or applying tiled PBR textures.',
    steps: [
      'Select the mesh that lacks UVs or has stretched UVs',
      'Open UV Unwrap & Texel Density',
      'Preview the UV checker overlay and run auto-unwrap / packing',
      'Apply UVs and proceed to Texture Paint or Baking'
    ],
    tools: ['UV Unwrap & Texel Density'],
    youtube: ''
  },
  {
    id: 'edit-pbr-materials',
    category: 'UVs, Materials & Texturing',
    title: 'Swap & Tune PBR Materials and Textures',
    summary: 'Adjust albedo, metallic, roughness, emissive, normal maps, and alpha transparency.',
    steps: [
      'Select a mesh in the Viewport or Scene Objects',
      'Open Material & Texture',
      'Pick a preset or tweak color, metallic, roughness, and texture slots',
      'Preview under different lighting in Scene & Environment and export'
    ],
    tools: ['Material & Texture', 'Scene & Environment'],
    youtube: 'https://youtu.be/GPlbHbGn1FA'
  },
  {
    id: 'hand-paint-3d-textures',
    category: 'UVs, Materials & Texturing',
    title: 'Hand-Paint Directly on a 3D Model',
    summary: 'Brush color, wear, and stylized detail straight onto the mesh surface in 3D.',
    steps: [
      'Ensure the mesh has clean UVs (use UV Unwrap & Texel Density if needed)',
      'Open 3D Texture Painter',
      'Choose brush size, opacity, color, or symmetry and paint on the model',
      'Save/bake the painted texture into the material and export as GLB'
    ],
    tools: ['UV Unwrap & Texel Density', '3D Texture Painter'],
    youtube: 'https://youtu.be/4ScjJG_0a_E'
  },
  {
    id: 'project-decals-stickers',
    category: 'UVs, Materials & Texturing',
    title: 'Stamp Logos, Weathering & Stickers with Decals',
    summary: 'Project crisp PNG graphics, graffiti, or battle damage onto curved 3D surfaces.',
    steps: [
      'Load your target model and select it',
      'Open Decal Painter and upload or pick a decal image',
      'Adjust decal size, angle, and depth, then click on the mesh surface to stamp',
      'Export the scene with projected decals included'
    ],
    tools: ['Decal Painter'],
    youtube: ''
  },
  {
    id: 'ai-texture-generation',
    category: 'UVs, Materials & Texturing',
    title: 'Generate Seamless PBR Textures with AI',
    summary: 'Describe a material in plain English and apply generated PBR maps to any mesh.',
    steps: [
      'Select the target mesh in the viewport',
      'Open AI Texture Generator and describe the desired surface (e.g., mossy cobblestone)',
      'Generate seamless albedo and PBR maps',
      'Apply to the mesh and fine-tune tiling in Material & Texture'
    ],
    tools: ['AI Texture Generator', 'Material & Texture'],
    youtube: ''
  },
  {
    id: 'custom-glsl-shaders',
    category: 'UVs, Materials & Texturing',
    title: 'Author Custom Shaders in AI Shader Studio',
    summary: 'Create animated holographic, toon, water, or procedural GLSL shaders with AI assistance.',
    steps: [
      'Select a mesh and open AI Shader Studio',
      'Describe the shader effect or edit GLSL code directly',
      'Adjust live uniforms and preview animations in the viewport',
      'Apply the shader material to your scene'
    ],
    tools: ['AI Shader Studio'],
    youtube: 'https://www.youtube.com/watch?v=hiJO4Mv1r-A'
  },

  // =========================================================================
  // RIGGING & ANIMATION
  // =========================================================================
  {
    id: 'ai-rigged-character-and-animation',
    category: 'Rigging & Animation',
    title: 'Create & Animate a Rigged Character with AI',
    summary: 'Generate a rigged 3D character with AI, verify skin weights, apply CC0 presets, and add custom AI-generated animations.',
    steps: [
      'Open AI Mesh Agent and prompt a rigged 3D character (e.g., stylized football player)',
      'Open Rigging & Weight Paint to inspect the skeleton and verify skin weight heatmaps',
      'Open Character Animation and apply bundled CC0 motion presets (Idle, Walk, Run, Action)',
      'Describe a custom motion in the AI Motion Generator to add an AI-generated clip to the character'
    ],
    tools: ['AI Mesh Agent', 'Rigging & Weight Paint', 'Character Animation'],
    youtube: 'https://youtu.be/U5tv_YZKcRE'
  },
  {
    id: 'rig-static-character',
    category: 'Rigging & Animation',
    title: 'Rig a Static 3D Character for Animation',
    summary: 'Add a skeleton and skin weights to a static T-pose or A-pose mesh.',
    steps: [
      'Load or sculpt a character mesh in T-pose / A-pose',
      'Open Rigging & Weight Paint',
      'Place or auto-fit skeleton joints and compute skin weights',
      'Refine joint deformations with the Weight Paint brush and test poses'
    ],
    tools: ['Rigging & Weight Paint'],
    youtube: ''
  },
  {
    id: 'apply-cc0-character-animations',
    category: 'Rigging & Animation',
    title: 'Animate a Rigged Character with 120+ CC0 Clips',
    summary: 'Apply bundled Quaternius & KayKit idle, walk, run, and combat clips and tune motion live.',
    steps: [
      'Load a rigged character (or rig one first with Rigging & Weight Paint)',
      'Open Character Animation',
      'Browse and apply clips from the 120+ bundled CC0 animation library',
      'Tune speed/motion live and export a multi-clip GLB'
    ],
    tools: ['Character Animation', 'Animation Player', 'File → Export'],
    youtube: 'https://youtu.be/BUrafV482QQ'
  },
  {
    id: 'retarget-mixamo-bvh',
    category: 'Rigging & Animation',
    title: 'Retarget Mixamo, GLB, or BVH Motion Capture',
    summary: 'Transfer external skeletal animations onto your own custom rigged character.',
    steps: [
      'Load your rigged target character',
      'Open Character Animation and import a Mixamo, GLB, or BVH motion file',
      'Verify automatic bone mapping and preview the retargeted clip',
      'Bake into the character and export as GLB'
    ],
    tools: ['Character Animation', 'File → Export'],
    youtube: 'https://youtu.be/dsr4JDN3JCY'
  },
  {
    id: 'keyframe-object-animation',
    category: 'Rigging & Animation',
    title: 'Create Custom Keyframe & Turntable Animations',
    summary: 'Animate position, rotation, and scale on a timeline with 10 easing curves.',
    steps: [
      'Select any mesh, group, or bone in the scene',
      'Open Keyframe Animator to display the docked timeline',
      'Move the playhead, transform the object, and insert keyframes with easing curves',
      'Preview playback and export the animated GLB'
    ],
    tools: ['Keyframe Animator', 'Animation Player'],
    youtube: 'https://youtu.be/jw8xagpkQIE'
  },

  // =========================================================================
  // AI & MCP PIPELINES
  // =========================================================================
  {
    id: 'prompt-to-3d-ai-agent',
    category: 'AI & MCP Pipelines',
    title: 'Generate a 3D Model from Image or Text with the AI Agent',
    summary: 'Co-create props, structures, or stylized assets using your own local or cloud LLM.',
    steps: [
      'Open AI Mesh Agent and connect your preferred LLM provider',
      'Describe the 3D asset you want to build (or pick a quick prompt)',
      'Review the generated 3D result and ask for iterative refinements',
      'Polish manually with editor tools and export as GLB / OBJ / STL'
    ],
    tools: ['AI Mesh Agent', 'Material & Texture'],
    youtube: 'https://youtu.be/tTr5Pdzaz7w'
  },
  {
    id: 'generate-ai-asset-pack',
    category: 'AI & MCP Pipelines',
    title: 'Generate a Cohesive 3D Game Asset Pack in One Batch',
    summary: 'Plan a shared Style Bible and batch-generate N style-consistent PBR 3D assets on a non-overlapping shelf-packed grid, then export as combined GLB or individual ZIP.',
    steps: [
      'Open Tools → Creation → AI Asset Pack, describe your theme (or pick a preset), set asset count & max parallel calls, and optionally attach/paste (Ctrl/Cmd+V) global inspiration images',
      'Click Plan Asset Pack to generate a shared Style Bible and editable asset slots, then refine prompts or attach per-slot reference images',
      'Click Generate Pack to run hybrid-parallel one-shot Script-First builds with live progress, Pause/Resume/Cancel, and non-overlapping Row/Shelf-Packing under root TransformNodes',
      'Re-Roll individual slots if needed (or refine in AI Mesh Agent) and export as a combined .glb pack or a .zip of individual origin-centered .glb files + manifest.json'
    ],
    tools: ['AI Asset Pack', 'AI Mesh Agent'],
    youtube: ''
  },
  {
    id: 'ai-edit-existing-model',
    category: 'AI & MCP Pipelines',
    title: 'Inspect & Modify an Existing Scene via AI',
    summary: 'Load an existing asset and instruct the AI Agent to add accessories, recolor, or rearrange it.',
    steps: [
      'Load an existing 3D model into the viewport',
      'Open AI Mesh Agent',
      'Ask the agent to add details, adjust proportions, or restyle materials',
      'Undo/redo any step or export the upgraded model'
    ],
    tools: ['File → Open 3D Model', 'AI Mesh Agent'],
    youtube: ''
  },
  {
    id: 'live-mcp-external-agents',
    category: 'AI & MCP Pipelines',
    title: 'Drive the 3D Viewport Live via MCP (Cursor, Claude, Antigravity)',
    summary: 'Connect external AI coding agents to build, inspect, and export 3D assets directly in Mesh Editor.',
    steps: [
      'Start the Mesh Editor Live MCP Server and connect your MCP client',
      'Ask your external agent to create, edit, or inspect meshes in the live viewport',
      'Watch geometry update in real time and intervene manually at any point',
      'Export the final asset straight into your project repository'
    ],
    tools: ['Live MCP Server', 'AI Mesh Agent'],
    youtube: ''
  },

  // =========================================================================
  // SCAN, SPLAT & 3D PRINT
  // =========================================================================
  {
    id: 'photogrammetry-from-photos',
    category: 'Scan, Splat & 3D Print',
    title: 'Reconstruct a 3D Mesh from Multi-View Photos',
    summary: 'Turn a set of photos around a real-world object into a textured 3D mesh.',
    steps: [
      'Open Photogrammetry (Multi-View)',
      'Import overlapping photos taken around your object',
      'Run reconstruction to generate point cloud and textured mesh',
      'Clean up stray geometry with Facet & Vertex Editor and export'
    ],
    tools: ['Photogrammetry (Multi-View)', 'Facet & Vertex Editor'],
    youtube: ''
  },
  {
    id: 'gaussian-splat-inspect-edit',
    category: 'Scan, Splat & 3D Print',
    title: 'View, Crop & Composite Gaussian Splats',
    summary: 'Load .splat / .ply Gaussian Splatting captures and combine them with traditional 3D meshes.',
    steps: [
      'Open Gaussian Splatting and load a .splat or .ply file',
      'Adjust orientation, scale, and cropping bounds',
      'Optionally place standard 3D meshes in the same scene for reference',
      'Export or capture screenshots in Scene & Environment'
    ],
    tools: ['Gaussian Splatting', 'Scene & Environment'],
    youtube: ''
  },
  {
    id: 'prepare-for-3d-printing',
    category: 'Scan, Splat & 3D Print',
    title: 'Prepare & Export Models for 3D Printing',
    summary: 'Scale to exact millimeter dimensions, merge parts, and export watertight STL or 3MF files.',
    steps: [
      'Model with MiniCAD Studio / CSG / Sculpt or load an existing mesh',
      'Merge overlapping parts (Actions → Merge Meshes) and verify dimensions in Mesh Properties',
      'Check orientation so the base sits flat on the ground grid',
      'Export as STL or 3MF (File → Export) for your slicer'
    ],
    tools: ['MiniCAD Studio', 'Mesh Properties', 'File → Export'],
    youtube: ''
  }
];
