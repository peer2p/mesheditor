import { MESH_EDITOR_WORKFLOWS } from './workflowsData';

export type HelpActionId =
  | 'start-tour'
  | 'open-floating-coach'
  | 'open-workflows-web'
  | 'open-create-mesh'
  | 'open-minicad'
  | 'open-voxel-painter'
  | 'open-path-extrusion'
  | 'open-text-mesh'
  | 'open-heightmap'
  | 'open-sculpt'
  | 'open-csg'
  | 'open-facet'
  | 'open-material'
  | 'open-texture-paint'
  | 'open-decal'
  | 'open-ai-settings'
  | 'open-ai-agent'
  | 'open-parametric-generator'
  | 'open-game-readiness'
  | 'open-ai-texture'
  | 'open-prompt-guide'
  | 'open-file'
  | 'import-file'
  | 'open-export'
  | 'open-compress'
  | 'open-texture-optimizer';

export type HelpTopicId =
  | 'welcome'
  | 'ask-ai'
  | 'workflows'
  | 'create'
  | 'modify'
  | 'setup-ai'
  | 'create-ai'
  | 'collaborate-ai'
  | 'convert'
  | 'compress'
  | 'controls';

export interface HelpActionButton {
  action: HelpActionId;
  label: string;
  icon: string;
  variant?: 'primary' | 'secondary';
  id?: string;
}

export interface HelpCardItem {
  title: string;
  badge?: string;
  icon?: string;
  descriptionHtml: string;
  tip?: string;
  actions?: HelpActionButton[];
}

export interface HelpSectionBlock {
  sectionId?: string;
  hiddenByDefault?: boolean;
  title: string;
  icon: string;
  layout?: 'grid' | 'stack' | 'steps';
  introHtml?: string;
  items?: HelpCardItem[];
  customHtml?: string;
}

export interface HelpTopicDefinition {
  id: HelpTopicId;
  navLabel: string;
  navSubtitle: string;
  icon: string;
  badge?: string;
  heroTitle: string;
  heroSummary: string;
  heroActions?: HelpActionButton[];
  keywords: string[];
  sections: HelpSectionBlock[];
}

export interface HelpTourStepPrepare {
  openSettingsTab?: 'editing' | 'ai';
  openExportDialog?: boolean;
  activateDialogId?: string;
  selectDockCategory?: string;
  scrollTargetIntoView?: boolean;
}

export interface HelpTourStep {
  id: string;
  title: string;
  badge: string;
  icon: string;
  targetSelector: string;
  fallbackSelector?: string;
  placement: 'bottom' | 'left' | 'right' | 'top' | 'center';
  description: string;
  tip: string;
  action?: HelpActionButton;
  prepare?: HelpTourStepPrepare;
}

export const HELP_ASSISTANT_STORAGE_KEY = 'mesheditor_help_assistant_seen';

export const HELP_TOUR_STEPS: HelpTourStep[] = [
  {
    id: 'canvas',
    title: 'Welcome to Your 3D Workspace',
    badge: '1 of 23 • Viewport',
    icon: 'box',
    targetSelector: '#renderCanvas',
    placement: 'center',
    description:
      'This is your interactive 3D stage. Hold Right-Click and drag to orbit around your scene, scroll the wheel to zoom, and use W A S D keys to fly smoothly through the viewport.',
    tip: 'On touch devices, drag with 1 finger to orbit and pinch with 2 fingers to zoom.',
  },
  {
    id: 'menu-file',
    title: 'File Menu',
    badge: '2 of 23 • Top Bar',
    icon: 'folder',
    targetSelector: '#dropdownFile',
    fallbackSelector: '#top-toolbar',
    placement: 'bottom',
    description:
      'Start a New Scene, Open or Import 3D files (GLB, glTF, OBJ, STL, PLY, FBX, DAE, .babylon, Gaussian Splats), Save your full .babylon project, or open the Export 3D Model dialog.',
    tip: 'You can also drag and drop 3D files or reference textures directly onto the viewport.',
  },
  {
    id: 'menu-actions',
    title: 'Actions Menu',
    badge: '3 of 23 • Top Bar',
    icon: 'zap',
    targetSelector: '#dropdownActions',
    fallbackSelector: '#top-toolbar',
    placement: 'bottom',
    description:
      'Quick scene and mesh commands: Focus Selection (F), Center Pivot, Separate Loose Parts, Merge Meshes, Optimize Mesh & Textures, Group/Ungroup, Copy/Paste/Duplicate/Delete, Ground Grid, Auto-Rotate, and Capture Screenshot.',
    tip: 'Press F anytime to frame the selected mesh, or Del to delete it.',
  },
  {
    id: 'menu-tools',
    title: 'Tools Menu',
    badge: '4 of 23 • Top Bar',
    icon: 'wrench',
    targetSelector: '#dropdownTools',
    fallbackSelector: '#top-toolbar',
    placement: 'bottom',
    description:
      'Enable or hide any of the 27 specialized 3D studios, organized into Generic, Materials, Creation, Generators, Characters, and Animation submenus.',
    tip: 'You can toggle multiple tools in a row—the Tools menu stays open until you click outside or press Esc.',
  },
  {
    id: 'menu-view',
    title: 'View Menu & Tool Layouts',
    badge: '5 of 23 • Top Bar',
    icon: 'eye',
    targetSelector: '#dropdownView',
    fallbackSelector: '#top-toolbar',
    placement: 'bottom',
    description:
      'Choose how your tool panels are displayed: Float (free windows), Stack (vertical sidebar), or Dock (single active panel). Under Dock Navigation, toggle Categorized Dock vs. uncategorized drag-and-drop order, and switch between Labeled Dock Buttons and Round Dock Buttons.',
    tip: 'Uncategorized Dock lets you drag tool buttons into your own custom order—or drag a button out of the dock to disable it.',
  },
  {
    id: 'undo-gizmos',
    title: 'Undo, Redo & 3D Transform Gizmos',
    badge: '6 of 23 • Top Bar',
    icon: 'move',
    targetSelector: '.gizmo-group',
    fallbackSelector: '.history-group',
    placement: 'bottom',
    description:
      'Step backward or forward with Undo/Redo (Cmd/Ctrl+Z), and switch 3D handles between Move (M), Rotate (E), Scale (R), and Bounding Box (B) when an object is selected.',
    tip: 'Hold Cmd (Mac) or Ctrl (Windows/Linux) while dragging a gizmo to snap cleanly to grid steps or angles.',
  },
  {
    id: 'scene-name',
    title: 'Scene Name (Save & Export Filename)',
    badge: '7 of 23 • Top Bar',
    icon: 'file-box',
    targetSelector: '#toolbarDocTitle',
    fallbackSelector: '#btnSceneNameDisplay',
    placement: 'bottom',
    description:
      'Click the scene name to rename your project inline. This name is automatically used as the default filename whenever you save a .babylon project, export a 3D model, or capture a screenshot.',
    tip: 'A glowing dot next to the name reminds you when there are unsaved changes in your scene.',
  },
  {
    id: 'outliner',
    title: 'Scene Objects (Outliner)',
    badge: '8 of 23 • Left Sidebar',
    icon: 'list-tree',
    targetSelector: '#dialog-outliner',
    fallbackSelector: '#renderCanvas',
    placement: 'right',
    description:
      'Scene Objects lists every mesh, group, and rig in your scene like layers. Filter by name, click to select, toggle visibility, frame an object, or delete items cleanly.',
    tip: 'Hold Shift or Cmd/Ctrl to multi-select meshes for grouping, merging, or selective export.',
  },
  {
    id: 'settings-editing',
    title: 'Settings: Editing Tab',
    badge: '9 of 23 • Settings',
    icon: 'sliders-horizontal',
    targetSelector: '#settingsTabBtnEditing',
    fallbackSelector: '#settingsModal',
    placement: 'bottom',
    description:
      'The Editing tab lets you customize your Ground Grid, Navigation & Snapping (grid size, angle snap, camera fly speed), Selection & Highlight Colors, Default Scene Background, and UI Theme.',
    tip: 'You can open Settings anytime from the gear icon in the top-right corner.',
    prepare: {
      openSettingsTab: 'editing',
    },
  },
  {
    id: 'settings-ai-provider',
    title: 'Settings: AI Tab & LLM Provider',
    badge: '10 of 23 • AI Settings',
    icon: 'cpu',
    targetSelector: '#aiProviderPresetSelect',
    fallbackSelector: '#settingsTabBtnAI',
    placement: 'right',
    description:
      'Switch to the AI tab to connect an LLM provider. Pick a preset for local runtimes (Ollama, LM Studio, oMLX) or cloud APIs (Gemini, Claude, OpenAI, OpenRouter), then configure your endpoint URL, API key, model, and temperature.',
    tip: 'Local endpoints need no API key—use the Test button right beside the endpoint to verify your connection.',
    prepare: {
      openSettingsTab: 'ai',
      scrollTargetIntoView: true,
    },
  },
  {
    id: 'settings-ai-pipelines',
    title: 'AI Pipelines, Prompt Suffix & Budgets',
    badge: '11 of 23 • AI Settings',
    icon: 'wand-2',
    targetSelector: '#aiPipelineCards',
    fallbackSelector: '#aiPromptSuffixInput',
    placement: 'right',
    description:
      'Choose a 3D Pipeline preset (Script-First, Neural-First, or Hybrid), enable Agent Skills, set a Global Prompt Suffix to enforce a consistent art style across prompts, and tune Mesh Generation Budgets (max polygons, max iterations, auto textures, visual critique, and Z-fighting checks).',
    tip: 'A short Global Prompt Suffix like "clean stylized low-poly game asset" keeps all generated props cohesive.',
    prepare: {
      openSettingsTab: 'ai',
      scrollTargetIntoView: true,
    },
  },
  {
    id: 'settings-ai-external',
    title: 'External Neural 3D & Image Generators',
    badge: '12 of 23 • AI Settings',
    icon: 'boxes',
    targetSelector: '#aiNeural3DProvidersList',
    fallbackSelector: '#aiImageGenEnabled',
    placement: 'right',
    description:
      'Optionally connect External Neural 3D Generators (TRELLIS, Hunyuan3D, Hi3D) for direct image/text-to-3D mesh synthesis, plus an External Image Generator for AI-created PBR textures.',
    tip: 'External generators are 100% optional—Mesh Editor works great with an LLM alone or completely offline without AI.',
    prepare: {
      openSettingsTab: 'ai',
      scrollTargetIntoView: true,
    },
  },
  {
    id: 'ai-mesh-agent',
    title: 'AI Mesh Agent',
    badge: '13 of 23 • AI Studio',
    icon: 'bot',
    targetSelector: '#dialog-ai-agent',
    fallbackSelector: '#rightSidebarHost',
    placement: 'left',
    description:
      'Once your AI provider is configured in Settings, use AI Mesh Agent to build scenes from text prompts, attach reference images, click the Circle-to-Edit pencil icon to draw circles/boxes/arrows directly over 3D surfaces, or select an existing mesh and ask the AI to refine, re-proportion, or texture it.',
    tip: 'Use Up/Down arrow keys in the prompt box to recall previous prompts, paste reference images with Cmd/Ctrl+V, or configure Soft/Balanced/Strict polygon budgets in AI Settings.',
    prepare: {
      activateDialogId: 'dialog-ai-agent',
    },
  },
  {
    id: 'create-mesh',
    title: 'Create Mesh (Build Manually)',
    badge: '14 of 23 • First Mesh',
    icon: 'box',
    targetSelector: '#dialog-create-primitive',
    fallbackSelector: '#rightSidebarHost',
    placement: 'left',
    description:
      'Want to build your first 3D model yourself without AI? Create Mesh lets you spawn boxes, spheres, cylinders, cones, toruses, planes, and custom primitives with exact dimensions and subdivisions.',
    tip: 'Combine simple primitives with Move/Rotate/Scale gizmos and CSG booleans to block out complex assets in minutes.',
    prepare: {
      activateDialogId: 'dialog-create-primitive',
    },
  },
  {
    id: 'cat-creation',
    title: 'Category: Creation',
    badge: '15 of 23 • Tool Categories',
    icon: 'shapes',
    targetSelector: '.dock-category-tab[data-category="Creation"]',
    fallbackSelector: '#dockToolBar',
    placement: 'left',
    description:
      'Creation holds your core 3D modeling tools: AI Mesh Agent, AI Asset Pack, AI Modular Kit, AI Parametric Generator (Prompt-to-Sliders), Create Mesh, Facet & Vertex Editor, Figure Sculpt & Retopo, Constructive Solid Geometry (CSG), and Gaussian Splatting.',
    tip: 'Click any icon in the category strip at the top of the dock to browse that category without losing your open panel.',
    prepare: {
      selectDockCategory: 'Creation',
    },
  },
  {
    id: 'cat-generators',
    title: 'Category: Generators',
    badge: '16 of 23 • Tool Categories',
    icon: 'hammer',
    targetSelector: '.dock-category-tab[data-category="Generators"]',
    fallbackSelector: '#dockToolBar',
    placement: 'left',
    description:
      'Generators groups specialized geometry builders and capture tools: Voxel Painter, Heightmap Terrain, Path Extrusion, Node Graph (NGE / NME), MiniCAD Studio, 3D Text, and Photogrammetry (Multi-View).',
    tip: 'Try Voxel Painter for stylized block art, Path Extrusion for pipes/arches, or Heightmap Terrain for landscapes.',
    prepare: {
      selectDockCategory: 'Generators',
    },
  },
  {
    id: 'cat-materials',
    title: 'Category: Materials',
    badge: '17 of 23 • Tool Categories',
    icon: 'palette',
    targetSelector: '.dock-category-tab[data-category="Materials"]',
    fallbackSelector: '#dockToolBar',
    placement: 'left',
    description:
      'Materials covers surface lookdev and texturing: Material (with Active, Library, Textures & AI Assist tabs), UV Unwrap & Texel Density, Normal & AO Baker, 3D Texture Painter, Decal Painter, AI Texture Generator, and AI Shader Studio.',
    tip: 'Run UV Unwrap before 3D Texture Painting or Normal/AO Baking for crisp, distortion-free textures.',
    prepare: {
      selectDockCategory: 'Materials',
    },
  },
  {
    id: 'cat-animation',
    title: 'Category: Animation',
    badge: '18 of 23 • Tool Categories',
    icon: 'film',
    targetSelector: '.dock-category-tab[data-category="Animation"]',
    fallbackSelector: '#dockToolBar',
    placement: 'left',
    description:
      'Animation includes Animation Player (preview & inspect imported clips) and Keyframe Animator (timeline scrubbing, easing curves, 1-click motion presets, AI prompt-to-motion, and GLB clip baking).',
    tip: 'Bake your Keyframe Animator clip before exporting to GLB so animations play in any 3D engine.',
    prepare: {
      selectDockCategory: 'Animation',
    },
  },
  {
    id: 'cat-characters',
    title: 'Category: Characters',
    badge: '19 of 23 • Tool Categories',
    icon: 'user',
    targetSelector: '.dock-category-tab[data-category="Characters"]',
    fallbackSelector: '#dockToolBar',
    placement: 'left',
    description:
      'Characters brings together Rigging & Weight Paint (build skeletons and refine skin weights) and Character Animation (apply and tune walk, idle, and action clips on rigged characters).',
    tip: 'Rig your character mesh first, then switch directly to Character Animation to test poses and loops.',
    prepare: {
      selectDockCategory: 'Characters',
    },
  },
  {
    id: 'cat-generic',
    title: 'Category: Scene & Properties',
    badge: '20 of 23 • Tool Categories',
    icon: 'layers',
    targetSelector: '.dock-category-tab[data-category="Generic"]',
    fallbackSelector: '#dockToolBar',
    placement: 'left',
    description:
      'Generic contains Mesh Properties (exact numeric position, rotation, scale, pivot, and triangle stats), AI Game-Readiness Review (0–100 engine preflight scorecard, 1-click Auto-Fixes & AI Visual Critique), and Scene & Environment (lighting, skybox, shadows, and ambient reflections).',
    tip: 'Run AI Game-Readiness Review before exporting to Unity, Godot, WebGL, or VR to catch draw calls, missing UVs, ungrounded pivots, and oversized textures in seconds.',
    prepare: {
      selectDockCategory: 'Generic',
    },
  },
  {
    id: 'tool-help-button',
    title: 'Built-In Help on Every Tool (?)',
    badge: '21 of 23 • Tool Guides',
    icon: 'help-circle',
    targetSelector: '#dialog-create-primitive .dialog-btn.btn-help',
    fallbackSelector: '.dialog-btn.btn-help',
    placement: 'left',
    description:
      'Every single tool dialog has its own "?" help button right in its title bar. Click it anytime for a focused guide explaining that tool’s controls, mouse shortcuts, and workflow tips.',
    tip: 'You never have to guess how a specialized tool works—its built-in manual is always one click away.',
    prepare: {
      activateDialogId: 'dialog-create-primitive',
    },
  },
  {
    id: 'export-dialog',
    title: 'Export 3D Model Dialog',
    badge: '22 of 23 • Export',
    icon: 'download',
    targetSelector: '#exportModal .export-modal-content',
    fallbackSelector: '#exportModal',
    placement: 'right',
    description:
      'Export your work in one place: Filename (pre-filled from your Scene Name), Format (GLB recommended all-in-one binary, glTF JSON+bin, OBJ universal geometry, or STL for 3D printing), Scope (entire scene or selected objects only), and Optimization & Compression (weld/clean geometry, Draco compression, polygon decimation, and WebP texture optimization).',
    tip: 'For web and game engines, GLB + Draco Balanced + WebP 1024px often shrinks file size by 70–90% with virtually identical visuals.',
    prepare: {
      openExportDialog: true,
    },
  },
  {
    id: 'happy-modelling',
    title: 'Happy Modelling!',
    badge: '23 of 23 • Ready to Create',
    icon: 'sparkles',
    targetSelector: '#renderCanvas',
    placement: 'center',
    description:
      'You are all set! Model choice hints if you use AI: Cloud reasoning/coding LLMs (like Gemini Pro, Claude Sonnet, or GPT-4o/o3) deliver the cleanest multi-part 3D geometry. For free local AI (Ollama/LM Studio), prefer coding-focused 14B+ models (e.g. Qwen 2.5 Coder) with 32K+ context. Pair Script-First LLMs for hard-surface/architecture with External Neural 3D (TRELLIS/Hunyuan3D) for organic characters and sculptures.',
    tip: 'Click "?" in the top bar anytime to reopen the Help Assistant or replay this tour. Happy Modelling!',
    action: {
      action: 'open-ai-settings',
      label: 'Configure AI Settings',
      icon: 'settings',
      variant: 'secondary',
    },
  },
];

export const HELP_ASSISTANT_TOPICS: HelpTopicDefinition[] = [
  {
    id: 'welcome',
    navLabel: 'Welcome & Quick Tour',
    navSubtitle: 'Start here in 60 seconds',
    icon: 'rocket',
    badge: 'Start Here',
    heroTitle: 'Welcome to Mesh Editor',
    heroSummary:
      'New to 3D modeling or AI? No problem. Pick what you want to accomplish below, or take a 60-second visual tour of the workspace.',
    heroActions: [
      {
        action: 'start-tour',
        label: 'Start 60-Second Guided Tour',
        icon: 'play',
        variant: 'primary',
      },
      {
        action: 'open-create-mesh',
        label: 'Spawn Your First 3D Shape',
        icon: 'box',
        variant: 'secondary',
      },
    ],
    keywords: ['start', 'welcome', 'beginner', 'tour', 'overview', 'intro', 'first time', 'how it works'],
    sections: [
      {
        title: 'How Mesh Editor Works (3 Simple Ideas)',
        icon: 'lightbulb',
        layout: 'steps',
        items: [
          {
            title: '1. The 3D Stage',
            badge: 'Center',
            icon: 'box',
            descriptionHtml:
              'Everything happens in the center 3D view. <strong>Right-drag</strong> to orbit around your model, <strong>scroll</strong> to zoom, and <strong>Left-click</strong> an object to grab its move/rotate arrows.',
          },
          {
            title: '2. Scene Layers on the Left',
            badge: 'Outliner',
            icon: 'list-tree',
            descriptionHtml:
              'The <strong>Scene Objects</strong> window lists every part in your project—just like layers in a photo app. Click a name to select it even if it is tucked inside another part.',
          },
          {
            title: '3. Workshops on Demand',
            badge: 'Tools Menu',
            icon: 'wrench',
            descriptionHtml:
              'Open the top <strong>Tools</strong> menu whenever you want to sculpt, paint colors, shrink file sizes, or ask the optional <strong>AI Mesh Agent</strong> to build or edit parts with you.',
          },
        ],
      },
      {
        title: 'What Do You Want to Do Today?',
        icon: 'compass',
        customHtml: `
          <div class="help-goal-grid">
            <button type="button" class="help-goal-card help-goal-card-ai" data-jump-topic="ask-ai">
              <span class="help-goal-icon"><i class="app-icon" data-lucide="sparkles"></i></span>
              <span class="help-goal-body">
                <strong>Ask AI Help Coach</strong>
                <span>Get step-by-step tool flows, spotlight UI controls, or insert ready-to-run prompts</span>
              </span>
              <i class="app-icon help-goal-arrow" data-lucide="arrow-right"></i>
            </button>
            <button type="button" class="help-goal-card" data-jump-topic="workflows">
              <span class="help-goal-icon"><i class="app-icon" data-lucide="route"></i></span>
              <span class="help-goal-body">
                <strong>Browse 3D workflows &amp; recipes</strong>
                <span>Step-by-step tool chains with video guides for everyday 3D tasks</span>
              </span>
              <i class="app-icon help-goal-arrow" data-lucide="arrow-right"></i>
            </button>
            <button type="button" class="help-goal-card" data-jump-topic="create">
              <span class="help-goal-icon"><i class="app-icon" data-lucide="shapes"></i></span>
              <span class="help-goal-body">
                <strong>Create new models</strong>
                <span>Start from shapes, blocks, 3D text, paths, terrain, or sculpting</span>
              </span>
              <i class="app-icon help-goal-arrow" data-lucide="arrow-right"></i>
            </button>
            <button type="button" class="help-goal-card" data-jump-topic="modify">
              <span class="help-goal-icon"><i class="app-icon" data-lucide="sliders"></i></span>
              <span class="help-goal-body">
                <strong>Modify existing models</strong>
                <span>Move, resize, split parts, paint colors, or cut holes</span>
              </span>
              <i class="app-icon help-goal-arrow" data-lucide="arrow-right"></i>
            </button>
            <button type="button" class="help-goal-card" data-jump-topic="setup-ai">
              <span class="help-goal-icon"><i class="app-icon" data-lucide="cpu"></i></span>
              <span class="help-goal-body">
                <strong>How to setup AI</strong>
                <span>Connect free local AI or your Claude / Gemini / OpenAI key</span>
              </span>
              <i class="app-icon help-goal-arrow" data-lucide="arrow-right"></i>
            </button>
            <button type="button" class="help-goal-card" data-jump-topic="create-ai">
              <span class="help-goal-icon"><i class="app-icon" data-lucide="sparkles"></i></span>
              <span class="help-goal-body">
                <strong>Create models with AI</strong>
                <span>Describe an object in plain words or upload a photo/sketch</span>
              </span>
              <i class="app-icon help-goal-arrow" data-lucide="arrow-right"></i>
            </button>
            <button type="button" class="help-goal-card" data-jump-topic="collaborate-ai">
              <span class="help-goal-icon"><i class="app-icon" data-lucide="bot"></i></span>
              <span class="help-goal-body">
                <strong>Collaborate on models with AI</strong>
                <span>Select any part and refine, recolor, or expand it together</span>
              </span>
              <i class="app-icon help-goal-arrow" data-lucide="arrow-right"></i>
            </button>
            <button type="button" class="help-goal-card" data-jump-topic="convert">
              <span class="help-goal-icon"><i class="app-icon" data-lucide="arrow-left-right"></i></span>
              <span class="help-goal-body">
                <strong>Convert models</strong>
                <span>Open GLB, OBJ, STL, DAE, PLY, FBX and export to any format</span>
              </span>
              <i class="app-icon help-goal-arrow" data-lucide="arrow-right"></i>
            </button>
            <button type="button" class="help-goal-card" data-jump-topic="compress">
              <span class="help-goal-icon"><i class="app-icon" data-lucide="file-archive"></i></span>
              <span class="help-goal-body">
                <strong>Compress models</strong>
                <span>Shrink huge 3D files by 70–85% in your browser</span>
              </span>
              <i class="app-icon help-goal-arrow" data-lucide="arrow-right"></i>
            </button>
            <button type="button" class="help-goal-card" data-jump-topic="controls">
              <span class="help-goal-icon"><i class="app-icon" data-lucide="keyboard"></i></span>
              <span class="help-goal-body">
                <strong>Controls &amp; shortcuts</strong>
                <span>Mouse, touch gestures, snapping, and keyboard cheat sheet</span>
              </span>
              <i class="app-icon help-goal-arrow" data-lucide="arrow-right"></i>
            </button>
          </div>
        `,
      },
    ],
  },
  {
    id: 'ask-ai',
    navLabel: 'Ask AI Coach',
    navSubtitle: 'Interactive flows & prompts',
    icon: 'sparkles',
    badge: 'AI',
    heroTitle: 'AI Help Coach — Your Interactive Mesh Editor Guide',
    heroSummary:
      'Describe what you want to achieve and get a tailored tool flow. Open tools in one click, spotlight UI controls, insert prompts directly into the right tool, or float the coach next to your 3D viewport while you work.',
    heroActions: [
      {
        action: 'open-floating-coach',
        label: 'Pop Out Floating Coach',
        icon: 'pin',
        variant: 'primary',
      },
      {
        action: 'open-ai-settings',
        label: 'AI Provider Settings',
        icon: 'settings',
        variant: 'secondary',
      },
    ],
    keywords: [
      'ask ai',
      'coach',
      'assistant',
      'help agent',
      'chat',
      'workflow',
      'flow',
      'prompt',
      'insert',
      'run',
      'how to',
      'explain',
      'guide',
    ],
    sections: [
      {
        title: 'Interactive AI Help Coach',
        icon: 'bot',
        customHtml: '<div id="helpCoachModalHost" class="help-coach-modal-host"></div>',
      },
    ],
  },
  {
    id: 'workflows',
    navLabel: 'Workflows & Use Cases',
    navSubtitle: 'Step-by-step 3D recipes',
    icon: 'route',
    badge: `${MESH_EDITOR_WORKFLOWS.length} Flows`,
    heroTitle: '3D Workflows & Use Cases',
    heroSummary:
      'Fast, repeatable recipes for everyday 3D tasks in Mesh Editor — which tools to pick, in what order, and straight to export.',
    heroActions: [
      {
        action: 'open-workflows-web',
        label: 'Open Workflows on Web',
        icon: 'external-link',
        variant: 'secondary',
      },
    ],
    keywords: [
      'workflow',
      'workflows',
      'recipe',
      'recipes',
      'use case',
      'use cases',
      'video',
      'youtube',
      'tutorial',
      'step by step',
      'pipeline',
      'rig',
      'animation',
      'uv',
      'bake',
      'shader',
      'glsl',
      'splat',
      'photogrammetry',
      '3d print',
      'mcp',
    ],
    sections: [
      {
        title: 'Interactive Workflow Library',
        icon: 'list-tree',
        customHtml: `
          <div id="helpWorkflowsRoot" class="help-wf-root">
            <div class="help-wf-toolbar" role="search" aria-label="Filter workflows">
              <div class="help-wf-search-row">
                <div class="help-wf-search-box">
                  <i class="app-icon help-wf-search-icon" data-lucide="search"></i>
                  <input
                    type="search"
                    id="helpWorkflowSearchInput"
                    class="tool-input help-wf-search-input"
                    placeholder="Filter workflows, tools, or formats (e.g. compress, rig, GLB, sculpt, MCP)..."
                    autocomplete="off"
                    spellcheck="false"
                    aria-label="Filter workflows"
                  />
                </div>
                <div id="helpWorkflowCount" class="help-wf-count" aria-live="polite"></div>
              </div>
              <div id="helpWorkflowCategoryPills" class="help-wf-category-pills" role="group" aria-label="Filter workflows by category"></div>
            </div>
            <div id="helpWorkflowList" class="help-wf-list"></div>
            <div id="helpWorkflowEmpty" class="help-wf-empty" hidden>
              <p>No workflows match your current filter.</p>
              <button type="button" id="btnHelpWorkflowReset" class="tool-btn">Reset Filters</button>
            </div>
          </div>
        `,
      },
    ],
  },
  {
    id: 'create',
    navLabel: 'Create New Models',
    navSubtitle: 'Shapes, voxels, terrain, sculpt',
    icon: 'shapes',
    heroTitle: 'Create New 3D Models from Scratch',
    heroSummary:
      'You do not need to be a 3D artist to build models here. Pick the building style that matches your idea—from simple blocks to organic clay.',
    heroActions: [
      {
        action: 'open-create-mesh',
        label: 'Open Create Mesh',
        icon: 'box',
        variant: 'primary',
      },
      {
        action: 'open-voxel-painter',
        label: 'Open Voxel Painter',
        icon: 'grid-3x3',
        variant: 'secondary',
      },
    ],
    keywords: ['create', 'new', 'primitive', 'box', 'sphere', 'voxel', 'text', 'terrain', 'sculpt', 'path', 'extrude', 'build', 'minicad', 'cad', '3d print', 'woodwork', 'bracket', 'enclosure', 'holes', 'cut list', 'mm'],
    sections: [
      {
        title: '7 Easy Ways to Build Anything',
        icon: 'layers',
        layout: 'grid',
        items: [
          {
            title: '1. Building Blocks (Create Mesh)',
            badge: 'Easiest',
            icon: 'box',
            descriptionHtml:
              'Start with cubes, spheres, cylinders, cones, rings, or tubes. Click <strong>Spawn at Origin</strong> to drop one in the center, or <strong>Pick &amp; Place in 3D</strong> to click anywhere on another object to attach it.',
            tip: 'Great for furniture, architecture, props, and quick mockups.',
            actions: [{ action: 'open-create-mesh', label: 'Try Create Mesh', icon: 'box' }],
          },
          {
            title: '2. Precision Parts & Woodworking (MiniCAD Studio)',
            badge: 'Precision CAD',
            icon: 'ruler',
            descriptionHtml:
              'Beginner-friendly millimeter CAD without complex sketch constraints! Choose <strong>3D Print</strong>, <strong>Woodwork</strong>, or <strong>Mechanics</strong>, click any face to build or punch hardware holes (M2–M6, countersunk, 2×2 corners), drag faces with <strong>Push/Pull</strong>, snap with Figma-style smart guides, check printability / cut lists, and export <strong>1:1 STL (mm)</strong>.',
            tip: 'Use Starter Assemblies (Enclosure, Bracket, Shelf Unit, Spacer) to start with ready-made parametric parts.',
            actions: [{ action: 'open-minicad', label: 'Try MiniCAD Studio', icon: 'ruler' }],
          },
          {
            title: '3. Pixel Blocks (Voxel Painter)',
            badge: 'Block Art',
            icon: 'grid-3x3',
            descriptionHtml:
              'Build like digital LEGO or Minecraft! Pick a color or texture tile, then click in the 3D grid to stack blocks or erase them.',
            tip: 'Super intuitive if you prefer clicking blocks into place over moving vertices.',
            actions: [{ action: 'open-voxel-painter', label: 'Try Voxel Painter', icon: 'grid-3x3' }],
          },
          {
            title: '4. Draw a Path (Path Extrusion)',
            badge: 'Walls & Pipes',
            icon: 'route',
            descriptionHtml:
              'Click points on the floor to draw a curve or floor plan. Mesh Editor automatically turns that line into a 3D wall, road, railing, or pipe.',
            actions: [{ action: 'open-path-extrusion', label: 'Try Path Extrusion', icon: 'route' }],
          },
          {
            title: '5. 3D Letters & Logos (3D Text)',
            badge: 'Signage',
            icon: 'type',
            descriptionHtml:
              'Type any word or title, pick a font and thickness, and click to place solid 3D lettering right into your scene.',
            actions: [{ action: 'open-text-mesh', label: 'Try 3D Text', icon: 'type' }],
          },
          {
            title: '6. Mountains & Landscapes (Heightmap Terrain)',
            badge: 'Environments',
            icon: 'mountain',
            descriptionHtml:
              'Use an easy 2D brush (or pick a preset like Island, Volcano, or Canyon) to raise hills and paint grass, rock, snow, and sand paths.',
            actions: [{ action: 'open-heightmap', label: 'Try Heightmap Terrain', icon: 'mountain' }],
          },
          {
            title: '7. Digital Clay (Figure Sculpt & Retopo)',
            badge: 'Characters',
            icon: 'smile',
            descriptionHtml:
              'Spawn a ready-made human, animal, or head base mesh, then push, smooth, pinch, and inflate it like soft clay.',
            actions: [{ action: 'open-sculpt', label: 'Try Figure Sculpt', icon: 'smile' }],
          },
        ],
      },
    ],
  },
  {
    id: 'modify',
    navLabel: 'Modify Existing Models',
    navSubtitle: 'Move, split, color, cut holes',
    icon: 'sliders',
    heroTitle: 'Modify & Improve Existing Models',
    heroSummary:
      'Already have a 3D model (or just created one)? Here is how to move parts, fix messy imports, change colors, and combine or carve shapes.',
    heroActions: [
      {
        action: 'open-file',
        label: 'Open a 3D File',
        icon: 'folder-open',
        variant: 'primary',
      },
      {
        action: 'open-material',
        label: 'Open Material',
        icon: 'palette',
        variant: 'secondary',
      },
    ],
    keywords: ['modify', 'edit', 'move', 'rotate', 'scale', 'separate', 'merge', 'group', 'color', 'paint', 'material', 'csg', 'hole', 'cut', 'decal', 'facet'],
    sections: [
      {
        title: 'Essential Editing Steps',
        icon: 'wrench',
        layout: 'grid',
        items: [
          {
            title: 'Move, Rotate & Resize',
            badge: 'Keys: M E R B',
            icon: 'move',
            descriptionHtml:
              'Click an object to select it. Drag the <strong>Red, Green, or Blue handles</strong> to move (<kbd>M</kbd>), rotate (<kbd>E</kbd>), or scale (<kbd>R</kbd>). Use <strong>Bounds (<kbd>B</kbd>)</strong> to resize by dragging the outer box corners.',
            tip: 'Hold Cmd / Ctrl while dragging for clean grid snapping. Made a mistake? Press Cmd+Z / Ctrl+Z to Undo.',
          },
          {
            title: 'Split or Combine Objects',
            badge: 'Actions Menu',
            icon: 'scissors',
            descriptionHtml:
              'Downloaded models often arrive glued together as one piece. Open <strong>Actions → Separate Loose Parts</strong> to split them apart! To join pieces back together, multi-select with <strong>Shift+Click</strong> and choose <strong>Merge Meshes</strong> or <strong>Group Meshes</strong>.',
            tip: 'If the arrows appear far away from an object, click Actions → Center Pivot.',
          },
          {
            title: 'Change Colors, Shine & Surfaces (or Use AI Assist)',
            badge: 'Materials',
            icon: 'palette',
            descriptionHtml:
              'Open <strong>Material</strong> to inspect the active surface, browse the <strong>Library</strong> tab, upload textures, or switch to <strong>AI Assist</strong> to create weathered PBR materials from text (even in an empty scene) and refine existing materials non-destructively. Use <strong>Clone &amp; Apply</strong> when multiple meshes share a material and need independent UV tiling.',
            actions: [{ action: 'open-material', label: 'Open Materials', icon: 'palette' }],
          },
          {
            title: 'Paint & Stamp Stickers Directly',
            badge: '3D Paint & Decals',
            icon: 'paintbrush',
            descriptionHtml:
              'Use <strong>3D Texture Painter</strong> to brush colors straight onto the 3D surface, or <strong>Decal Painter</strong> to project logos, cracks, or posters onto any angle.',
            actions: [
              { action: 'open-texture-paint', label: '3D Texture Painter', icon: 'paintbrush' },
              { action: 'open-decal', label: 'Decal Painter', icon: 'stamp' },
            ],
          },
          {
            title: 'Cut Holes & Fuse Shapes (CSG)',
            badge: 'Cookie Cutter',
            icon: 'combine',
            descriptionHtml:
              'Want to drill a hole or merge two overlapping objects cleanly? Open <strong>Constructive Solid Geometry</strong>, pick a Target mesh and a Cutter mesh, then click <strong>Subtract</strong> (cut out) or <strong>Union</strong> (fuse).',
            actions: [{ action: 'open-csg', label: 'Open CSG Tool', icon: 'combine' }],
          },
          {
            title: 'Precision Resize, Shells & Holes (MiniCAD)',
            badge: 'Non-Destructive CAD',
            icon: 'ruler',
            descriptionHtml:
              'In <strong>MiniCAD Studio</strong>, drag any face with <strong>Push/Pull</strong>, type exact <code>W / H / D</code> values in millimeters in the viewport HUD, hollow out boxes with <strong>Shell</strong>, punch non-destructive M2–M6 or countersunk holes, and align parts with exact gaps.',
            actions: [{ action: 'open-minicad', label: 'Open MiniCAD Studio', icon: 'ruler' }],
          },
          {
            title: 'Push or Inset Flat Faces',
            badge: 'Facet Editor',
            icon: 'triangle',
            descriptionHtml:
              'In <strong>Facet &amp; Vertex Editor</strong>, click a single face on your model to extrude it outward, inset a recessed panel, or slice through.',
            actions: [{ action: 'open-facet', label: 'Open Facet Editor', icon: 'triangle' }],
          },
        ],
      },
    ],
  },
  {
    id: 'setup-ai',
    navLabel: 'How to Setup AI',
    navSubtitle: 'Free local or cloud API key',
    icon: 'cpu',
    heroTitle: 'How to Setup AI (2-Minute Guide)',
    heroSummary:
      'Mesh Editor lets you "Bring Your Own AI"—no extra subscription required. Connect a free local AI on your computer or plug in a cloud API key from Claude, Gemini, or OpenAI.',
    heroActions: [
      {
        action: 'open-ai-settings',
        label: 'Open AI Settings Now',
        icon: 'settings',
        variant: 'primary',
      },
      {
        action: 'open-ai-agent',
        label: 'Open AI Mesh Agent',
        icon: 'bot',
        variant: 'secondary',
      },
    ],
    keywords: ['setup', 'ai', 'api key', 'ollama', 'lm studio', 'claude', 'anthropic', 'gemini', 'openai', 'chatgpt', 'antigravity', 'bridge', 'local', 'free', 'settings', 'test connection', 'mcp', 'cursor', 'claude desktop', 'vscode', 'codex', 'node geometry', 'node material'],
    sections: [
      {
        title: 'Two Ways to Interact with AI',
        icon: 'workflow',
        layout: 'grid',
        introHtml:
          'You can either prompt <strong>inside Mesh Editor</strong> or let an <strong>external AI coding/chat agent</strong> drive your open 3D viewport live via MCP.',
        items: [
          {
            title: '1. Mesh Editor → (Bridge) → LLM',
            badge: 'In-App AI Mesh Agent',
            icon: 'bot',
            descriptionHtml:
              'Prompt directly inside Mesh Editor’s <strong>AI Mesh Agent</strong> panel. Connect directly to Cloud APIs (Claude, Gemini, OpenAI), local Ollama/LM Studio, or local CLI accounts (GitHub Copilot, Antigravity, Claude Code, Codex, Gemini CLI) through the <strong>Local Bridge</strong>. Desktop builds start this bridge automatically on <code>localhost:8787</code>.',
            tip: 'Best when you want everything in one window—including Quick Prompts, voice input, and automatic visual critique.',
          },
          {
            title: '2. External Agent → LLM → Mesh Editor',
            badge: 'Live MCP Server',
            icon: 'plug',
            descriptionHtml:
              'Register Mesh Editor as an <strong>MCP Server</strong> in <strong>Antigravity, Claude Desktop, Cursor, VS Code, Claude Code, or Codex</strong>. Prompt from your IDE or chat client and watch every 3D mesh, Node Geometry (NGE), and Node Material (NME) build live in the open Mesh Editor viewport—complete with live viewport screenshots.',
            tip: 'In Desktop builds and local dev builds, copy a ready-to-paste MCP config for your editor right at the bottom of this page.',
          },
        ],
      },
      {
        title: 'Step-by-Step: Connect Your AI in 4 Clicks',
        icon: 'check-circle-2',
        layout: 'steps',
        items: [
          {
            title: 'Step 1 — Open Settings → AI',
            badge: 'Top Right Gear',
            icon: 'settings',
            descriptionHtml:
              'Click the <strong>Gear icon</strong> in the top-right toolbar (or click <em>Open AI Settings Now</em> above) and switch to the <strong>AI</strong> tab.',
          },
          {
            title: 'Step 2 — Pick a Quick Preset',
            badge: '1-Click Fill',
            icon: 'zap',
            descriptionHtml:
              'Click one of the preset buttons at the top—like <strong>Antigravity</strong>, <strong>Codex</strong>, <strong>Claude</strong>, <strong>Gemini Native</strong>, <strong>OpenAI</strong>, or <strong>Ollama Native</strong>. This fills in the server address and recommended model for you.',
          },
          {
            title: 'Step 3 — Paste API Key (Cloud Only)',
            badge: 'Private in Browser',
            icon: 'shield-check',
            descriptionHtml:
              'If you picked a cloud AI (Claude, Gemini, OpenAI, OpenRouter), paste your personal API key. <em>Your key is stored only in your browser&apos;s local storage and sent directly to your chosen provider.</em> Local options need no key!',
          },
          {
            title: 'Step 4 — Click "Test Connection"',
            badge: 'Verify',
            icon: 'activity',
            descriptionHtml:
              'Hit <strong>Test Connection</strong> at the top of the AI section. As soon as you see a green success message, you are ready to build with AI!',
          },
        ],
      },
      {
        title: 'Which AI Option Should You Choose?',
        icon: 'compass',
        layout: 'grid',
        items: [
          {
            title: 'Cloud AI (Best Quality & Easiest)',
            badge: 'Claude / Gemini / OpenAI',
            icon: 'sparkles',
            descriptionHtml:
              'Best if you want complex multi-part 3D models and image-to-3D right away without installing anything. Pick <strong>Claude</strong> (Anthropic), <strong>Gemini Native</strong> (Google AI Studio), or <strong>OpenAI</strong>.',
            tip: 'Models with vision (like Claude Sonnet, Gemini Flash/Pro, or GPT-4o) let you attach photos and use "+ 3D View" visual checks!',
          },
          {
            title: 'Free Local AI on Your Computer',
            badge: 'No Cloud / No Cost',
            icon: 'terminal',
            descriptionHtml:
              'Run AI privately offline with <strong>Ollama</strong> or <strong>LM Studio</strong>. When using Ollama, select the <strong>Ollama Native</strong> preset—it automatically sets a <code>32,768</code> token context window so the model does not forget the 3D tools.',
            tip: 'Using Antigravity or OpenAI Codex locally? Run <code>npm run ai:bridge</code> (already automatic with <code>npm run dev</code>) and pick the <strong>Antigravity</strong> or <strong>Codex</strong> preset—no API key needed with local CLI login.',
          },
          {
            title: 'Optional: AI Image & Neural 3D Backends',
            badge: 'Textures & Statues',
            icon: 'boxes',
            descriptionHtml:
              'Scroll down in <strong>Settings → AI</strong> to optionally enable <strong>External Image Generator</strong> (e.g. <em>Pollinations (Free)</em> works with zero key!) for custom AI textures, or connect <strong>TRELLIS 2 / Hunyuan3D / Hi3D</strong> for organic 3D sculptures.',
          },
        ],
      },
      {
        sectionId: 'helpMcpConfigSection',
        hiddenByDefault: true,
        title: 'Connect External AI Editors (MCP Server)',
        icon: 'plug',
        introHtml:
          'This local/desktop build includes the live <strong>Mesh Editor MCP Server</strong>. Copy a ready-to-paste configuration below to drive this 3D viewport directly from Antigravity, Claude Desktop, Cursor, VS Code, Claude Code, or Codex.',
        customHtml: `
          <div class="help-card" style="display: flex; flex-direction: column; gap: 10px;">
            <div class="tool-row" style="flex-wrap: wrap; gap: 8px;">
              <div style="display: flex; align-items: center; gap: 8px; flex: 1; min-width: 200px;">
                <label class="tool-label" for="helpMcpEditorSelect" style="margin: 0; white-space: nowrap;">Target Editor</label>
                <select id="helpMcpEditorSelect" class="tool-select" style="flex: 1;">
                  <option value="antigravity">Antigravity (mcp_config.json)</option>
                  <option value="claude-desktop">Claude Desktop (claude_desktop_config.json)</option>
                  <option value="cursor">Cursor (mcp.json)</option>
                  <option value="vscode">VS Code / GitHub Copilot (.vscode/mcp.json)</option>
                  <option value="claude-code">Claude Code CLI (Terminal Command)</option>
                  <option value="codex">OpenAI Codex CLI (config.toml)</option>
                </select>
              </div>
              <button type="button" id="btnCopyHelpMcpConfig" class="tool-btn tool-btn-primary" style="height: 30px; padding: 0 12px; font-size: 12px;">
                <i class="app-icon" data-lucide="copy"></i> Copy Config
              </button>
            </div>
            <div class="tool-row" style="justify-content: space-between; gap: 8px; flex-wrap: wrap;">
              <span id="helpMcpConfigPathHint" class="tool-sublabel">Config file: ~/.gemini/config/mcp_config.json</span>
              <span id="helpMcpBridgeBadge" class="tool-sublabel" style="color: #3fb950;">MCP Bridge: Online</span>
            </div>
            <pre id="helpMcpConfigCode" style="margin: 0; padding: 10px 12px; border-radius: 6px; background: rgba(13, 17, 23, 0.85); border: 1px solid rgba(255, 255, 255, 0.12); color: #e6edf3; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; line-height: 1.45; overflow-x: auto; white-space: pre;"></pre>
          </div>
        `,
      },
    ],
  },
  {
    id: 'create-ai',
    navLabel: 'Create Models with AI',
    navSubtitle: 'Text, photos, voice & quick prompts',
    icon: 'sparkles',
    heroTitle: 'Create 3D Models with AI',
    heroSummary:
      'Think of the AI Mesh Agent like a helpful 3D carpenter: describe what you want in everyday words, show it a photo, or speak into your microphone.',
    heroActions: [
      {
        action: 'open-ai-agent',
        label: 'Open AI Mesh Agent',
        icon: 'bot',
        variant: 'primary',
      },
      {
        action: 'open-prompt-guide',
        label: 'Open AI Prompting & Tools Directory',
        icon: 'book-open',
        variant: 'secondary',
        id: 'btnOpenPromptHelpFromGeneralHelp',
      },
    ],
    keywords: ['ai', 'generate', 'text to 3d', 'image to 3d', 'prompt', 'photo', 'voice', 'mic', 'examples', 'quick prompts', 'visual check', 'parametric', 'sliders', 'blueprint', 'asset pack', 'polygon budget'],
    sections: [
      {
        title: '4 Simple Ways to Create with AI',
        icon: 'wand-2',
        layout: 'grid',
        items: [
          {
            title: 'Type in Plain Everyday English',
            badge: 'Text-to-3D',
            icon: 'bot',
            descriptionHtml:
              'Open <strong>Tools → Creation → AI Mesh Agent</strong> and type what you imagine, e.g. <em>"Build a wooden treasure chest with iron straps and a gold lock"</em>. Not sure what to write? Pick an example from <strong>Quick Prompts (Examples)...</strong>.',
          },
          {
            title: 'Drop a Photo or Sketch',
            badge: 'Image-to-3D',
            icon: 'image',
            descriptionHtml:
              'Often a picture works even better than text! Click the <strong>Image icon</strong>, paste with <kbd>Cmd+V</kbd>, or drag &amp; drop a reference photo straight into the chat box, then say <em>"Build this in 3D"</em>.',
          },
          {
            title: 'Prompt-to-Sliders (AI Parametric Generator)',
            badge: 'Zero-Token Variations',
            icon: 'sliders-horizontal',
            descriptionHtml:
              'Want a reusable generator instead of a one-off mesh? Open <strong>Tools → Creation → AI Parametric Generator</strong> to try 4 offline starters (Watchtower, Sci-Fi Crate, Pine Tree, Sword) or prompt a custom blueprint with live sliders, toggles, colors, and Material Library slots. Drag sliders in real time with zero extra LLM calls, click <strong>Stamp Variant</strong> for modular sets, or export <code>.parametric.json</code>.',
            actions: [{ action: 'open-parametric-generator', label: 'Open AI Parametric Generator', icon: 'sliders-horizontal' }],
          },
          {
            title: 'Batch-Generate an Entire Asset Pack',
            badge: 'AI Asset Pack',
            icon: 'boxes',
            descriptionHtml:
              'Need a full set of matching props for a level? Open <strong>Tools → Creation → AI Asset Pack</strong> to plan a shared <strong>Style Bible</strong>, paste global or per-slot inspiration images (<kbd>Cmd/Ctrl+V</kbd>), generate <em>N</em> assets in parallel on a non-overlapping shelf grid, re-roll individual pieces, and export one combined <code>.glb</code> or a <code>.zip</code> of individual origin-centered <code>.glb</code> files.',
          },
          {
            title: 'Expand 1 Hero Asset Into a Snap-Compatible Modular Kit',
            badge: 'AI Modular Kit',
            icon: 'grid-2x2',
            descriptionHtml:
              'Already have a straight wall, wooden bridge, or sci-fi corridor in your scene? Open <strong>Tools → Creation → AI Modular Kit</strong>, click <strong>Pick Selected</strong> to extract its locked grid pitch, end-cap profile, and shared Hero PBR materials, then batch-generate corners, T-junctions, doorways, windows, stairs, end caps, and ruined variants. Inspect flush seams with <strong>3D Socket Overlays</strong> &amp; 1-click <strong>Live Snap Test</strong>, save state + Agent-ready <code>kit-manifest.json</code> inside scene metadata, or drive it via MCP with <code>mesheditor_generate_modular_kit</code>.',
          },
        ],
      },
      {
        title: '4 Easy Tips for Amazing Results',
        icon: 'lightbulb',
        layout: 'grid',
        items: [
          {
            title: 'Mention Materials & Colors',
            descriptionHtml:
              'Say things like <em>"warm oak wood"</em>, <em>"brushed steel"</em>, <em>"matte stone"</em>, or <em>"glossy ceramic"</em>. Keep <strong>Textures</strong> and <strong>Normal Maps</strong> checked for rich surface detail.',
          },
          {
            title: 'Describe the Main Parts',
            descriptionHtml:
              'Instead of just <em>"a lamp"</em>, try <em>"a desk lamp with a round brass base, an angled neck, and a green dome shade"</em>. Clear parts help the AI build clean geometry.',
          },
          {
            title: 'Use "Visual Check" for Self-Correction',
            descriptionHtml:
              'Check <strong>Visual Check</strong> in the AI panel and the AI will automatically inspect a 4-angle snapshot of its creation and fix floating or misaligned parts.',
          },
          {
            title: 'Start Fresh or Add to Scene',
            descriptionHtml:
              'Use the top dropdown in the AI panel: choose <strong>Replace Scene (Clear First)</strong> for a brand-new object, or <strong>Create / Update in Scene</strong> to add beside your current models.',
          },
        ],
      },
    ],
  },
  {
    id: 'collaborate-ai',
    navLabel: 'Collaborate on Models with AI',
    navSubtitle: 'Select, show 3D view & refine together',
    icon: 'bot',
    heroTitle: 'Collaborate Side-by-Side with AI',
    heroSummary:
      'You do not have to accept the first result—and you do not have to choose between manual editing and AI. Combine both seamlessly!',
    heroActions: [
      {
        action: 'open-ai-agent',
        label: 'Open AI Mesh Agent',
        icon: 'bot',
        variant: 'primary',
      },
      {
        action: 'open-ai-texture',
        label: 'Open AI Texture Generator',
        icon: 'image',
        variant: 'secondary',
      },
    ],
    keywords: ['collaborate', 'update', 'refine', 'iterate', 'select', '3d view', 'camera', 'screenshot', 'undo', 'ai texture', 'ai material', 'material library', 'weathering', 'modify with ai', 'circle to edit', 'annotate', 'draw', 'arrow'],
    sections: [
      {
        title: 'The Co-Creation Workflow',
        icon: 'sparkles',
        layout: 'steps',
        items: [
          {
            title: '1. Keep "Create / Update in Scene" Active',
            badge: 'Non-Destructive',
            icon: 'layers',
            descriptionHtml:
              'Make sure the mode dropdown at the top of <strong>AI Mesh Agent</strong> is set to <strong>Create / Update in Scene</strong> so the AI edits or adds to your existing work instead of clearing it.',
          },
          {
            title: '2. Circle-to-Edit Directly on the 3D Viewport',
            badge: '3D Spatial Sketching',
            icon: 'pencil',
            descriptionHtml:
              'Click the <strong>Pencil icon</strong> in <strong>AI Mesh Agent</strong> to draw freehand circles, boxes, or pointer arrows directly over any 3D surface. Mesh Editor raycasts your annotations into 3D world space (exact mesh names, coordinates, and surface normals) and sends the annotated screenshot + spatial context straight to the AI!',
          },
          {
            title: '3. Select Parts or Show Your Camera Angle (+ 3D View)',
            badge: 'Targeted Edits',
            icon: 'camera',
            descriptionHtml:
              'Select a mesh in the viewport or tick <strong>+ 3D View</strong> (or click the <strong>Camera</strong> / <strong>Microphone</strong> icons) so the AI sees your exact angle when you say <em>"Make the selected roof taller with dark slate tiles"</em>.',
          },
          {
            title: '4. Mix Manual Tweaks + Undo Anytime',
            badge: 'Full Control',
            icon: 'undo-2',
            descriptionHtml:
              'Move, sculpt, or recolor parts by hand between AI turns. If an AI edit is not what you wanted, just press <strong>Undo (<kbd>Cmd+Z</kbd> / <kbd>Ctrl+Z</kbd>)</strong> to step cleanly back.',
          },
        ],
      },
      {
        title: 'AI Materials & Surface Textures Without Changing Shape',
        icon: 'palette',
        layout: 'grid',
        items: [
          {
            title: 'AI Material Assistant (Material → AI Assist)',
            badge: 'Create & Edit PBR',
            icon: 'sparkles',
            descriptionHtml:
              'Open <strong>Material → AI Assist</strong> to describe a brand-new PBR material (works even without a mesh selected — saved straight to the <strong>Library</strong> tab) or choose <strong>Modify Current</strong> to tweak an existing material (e.g. <em>"make it wet and glossy"</em> or <em>"add oxidized rust"</em>). Includes offline procedural maps, 7 weathering overlays, 1-click seed <strong>Variation</strong>, and full Undo/Redo.',
            actions: [{ action: 'open-material', label: 'Open Material & AI Assist', icon: 'sparkles' }],
          },
          {
            title: 'AI Texture Generator',
            badge: 'Materials Menu',
            icon: 'image',
            descriptionHtml:
              'Happy with your 3D shape and only want new image-based surface art (like mossy bark, worn leather, or sci-fi metal panels)? Open <strong>Tools → Materials → AI Texture Generator</strong> to create seamless PBR textures and apply them with one click.',
            actions: [{ action: 'open-ai-texture', label: 'Open AI Texture Generator', icon: 'image' }],
          },
          {
            title: 'Co-Design Precision Parts in MiniCAD Studio',
            badge: 'Human + AI CAD',
            icon: 'ruler',
            descriptionHtml:
              'Build rough enclosures, brackets, or shelves in <strong>MiniCAD Studio</strong>, then ask the AI Mesh Agent to <em>"Hollow this box with 2.5 mm walls, add M3 countersunk corner holes, and run a printability check"</em> or <em>"Generate a woodwork cut list"</em>. Everything stays editable in your Feature Stack.',
            actions: [{ action: 'open-minicad', label: 'Open MiniCAD Studio', icon: 'ruler' }],
          },
        ],
      },
    ],
  },
  {
    id: 'convert',
    navLabel: 'Convert Models',
    navSubtitle: 'GLB, glTF, OBJ, STL, DAE, PLY, FBX',
    icon: 'arrow-left-right',
    heroTitle: 'Convert Between 3D File Formats',
    heroSummary:
      'Need to turn a downloaded model into a 3D-printable STL, a web-ready GLB, or an OBJ for another app? Convert any supported format right in your browser.',
    heroActions: [
      {
        action: 'open-file',
        label: 'Open 3D Model',
        icon: 'folder-open',
        variant: 'primary',
      },
      {
        action: 'open-export',
        label: 'Open Export Dialog',
        icon: 'download',
        variant: 'secondary',
      },
    ],
    keywords: ['convert', 'format', 'export', 'import', 'open', 'glb', 'gltf', 'obj', 'stl', 'dae', 'collada', 'ply', 'fbx', 'babylon', '3d print'],
    sections: [
      {
        title: 'How to Convert a Model in 3 Steps',
        icon: 'refresh-cw',
        layout: 'steps',
        items: [
          {
            title: '1. Drop or Open Your Input File',
            badge: 'GLB, glTF, OBJ, STL, PLY, FBX, DAE',
            icon: 'upload-cloud',
            descriptionHtml:
              'Drag &amp; drop your 3D file onto the viewport (or click <strong>File → Open...</strong>).<br/><em>Tip for .OBJ or .DAE models:</em> If your model comes with separate <code>.png</code> or <code>.jpg</code> texture files, select and drop them together in one batch!',
          },
          {
            title: '2. Inspect (and Optional Quick Fix)',
            badge: 'Preview',
            icon: 'eye',
            descriptionHtml:
              'Spin around your model to check textures, orientation, and size. Want to export only one piece? Select that piece before exporting.',
          },
          {
            title: '3. Export to Your Target Format',
            badge: 'Cmd+E / Ctrl+E',
            icon: 'download',
            descriptionHtml:
              'Open <strong>File → Export...</strong> (or press <kbd>Cmd+E</kbd> / <kbd>Ctrl+E</kbd>), type a filename, pick <strong>GLB</strong>, <strong>glTF</strong>, <strong>OBJ</strong>, or <strong>STL</strong>, and click <strong>Export</strong>.',
          },
        ],
      },
      {
        title: 'Which Format Should I Pick? (Plain-English Guide)',
        icon: 'file-check',
        customHtml: `
          <div class="help-format-grid">
            <div class="help-format-card">
              <div class="help-format-head">
                <strong>.GLB</strong>
                <span class="help-pill recommended">Recommended</span>
              </div>
              <p>Packs the 3D shape, colors, and textures into <strong>one single file</strong>. Best for websites, games, AR/VR, and sharing with others.</p>
            </div>
            <div class="help-format-card">
              <div class="help-format-head">
                <strong>.glTF</strong>
                <span class="help-pill">Developer</span>
              </div>
              <p>Same modern standard as GLB, saved as readable JSON scene data—handy when inspecting or post-processing assets.</p>
            </div>
            <div class="help-format-card">
              <div class="help-format-head">
                <strong>.OBJ</strong>
                <span class="help-pill">Universal</span>
              </div>
              <p>Classic geometry format opened by nearly every 3D program (Blender, Maya, Cinema 4D, CAD viewers).</p>
            </div>
            <div class="help-format-card">
              <div class="help-format-head">
                <strong>.STL</strong>
                <span class="help-pill">3D Printing</span>
              </div>
              <p>Pure surface triangle mesh with no colors—the standard format for 3D printer slicers (Bambu Studio, PrusaSlicer, Cura).</p>
            </div>
          </div>
          <div class="help-callout">
            <i class="app-icon" data-lucide="save"></i>
            <div><strong>Want to save your whole Mesh Editor project?</strong> Use <strong>File → Save Scene</strong> (<code>.babylon</code>) to preserve lights, background, and editor state for later.</div>
          </div>
        `,
      },
    ],
  },
  {
    id: 'compress',
    navLabel: 'Compress Models',
    navSubtitle: 'Draco, decimation & WebP textures',
    icon: 'file-archive',
    heroTitle: 'Compress & Optimize 3D Models',
    heroSummary:
      'Make oversized 3D models load dramatically faster without uploading anything to the cloud. Everything compresses locally right inside your browser.',
    heroActions: [
      {
        action: 'open-compress',
        label: 'Export with Compression',
        icon: 'download',
        variant: 'primary',
      },
      {
        action: 'open-texture-optimizer',
        label: 'Optimize Scene Mesh & Textures',
        icon: 'file-archive',
        variant: 'secondary',
      },
      {
        action: 'open-game-readiness',
        label: 'AI Game-Readiness Review',
        icon: 'shield-check',
        variant: 'secondary',
      },
    ],
    keywords: ['compress', 'optimize', 'size', 'smaller', 'draco', 'decimate', 'reduce', 'polygons', 'webp', 'vram', 'memory', 'fast', 'game readiness', 'audit', 'preflight', 'draw calls', 'unity', 'godot', 'vr'],
    sections: [
      {
        title: 'Why Are 3D Files So Big (and How to Optimize Them)?',
        icon: 'bar-chart-2',
        layout: 'grid',
        items: [
          {
            title: '0. Run AI Game-Readiness Review (Preflight & Auto-Fix)',
            badge: '0–100 Score • 5 Profiles',
            icon: 'shield-check',
            descriptionHtml:
              'Open <strong>Tools → Generic → AI Game-Readiness Review</strong> to benchmark triangles, draw calls, GPU VRAM, missing UVs, ungrounded pivots, negative scaling, and Z-fighting against Mobile/WebGL, Unity/Godot, PC/Console, VR/Quest, or UGC profiles. Apply 1-click Auto-Fixes or run a 4-angle + wireframe <strong>AI Visual Review</strong>.',
            actions: [{ action: 'open-game-readiness', label: 'Open Game-Readiness Review', icon: 'shield-check' }],
          },
          {
            title: '1. Clean & Draco-Compress on Export',
            badge: 'Up to 70–85% Smaller',
            icon: 'download',
            descriptionHtml:
              'Open <strong>File → Export...</strong> and choose a preset under <strong>Optimization &amp; Compression</strong>. Pick <strong>Draco Compression (High)</strong> for GLB/glTF to shrink file sizes non-destructively without altering your working scene.',
            actions: [{ action: 'open-compress', label: 'Open Export Dialog', icon: 'download' }],
          },
          {
            title: '2. Simplify Ultra-Dense Meshes',
            badge: 'Decimation',
            icon: 'triangle',
            descriptionHtml:
              '3D scans and some AI meshes have hundreds of thousands of tiny triangles. Use <strong>Balanced Decimation (50%)</strong> on export, or run <strong>Actions → Optimize Mesh &amp; Textures...</strong> to simplify meshes directly in your scene with full Undo support.',
          },
          {
            title: '3. Shrink Heavy Textures to WebP',
            badge: 'WebP & Resize',
            icon: 'zap',
            descriptionHtml:
              'Often the hidden culprit behind a 50 MB model is giant PNG/JPG images! Enable <strong>Optimize textures to WebP</strong> in the Export dialog (with Max Resolution &amp; Quality), or convert scene textures in-place via <strong>Actions → Optimize Mesh &amp; Textures...</strong>.',
            actions: [{ action: 'open-texture-optimizer', label: 'Optimize Mesh & Textures', icon: 'file-archive' }],
          },
          {
            title: '4. Non-Destructive Export vs. Scene Action',
            badge: 'Flexible Workflow',
            icon: 'check-circle-2',
            descriptionHtml:
              '<strong>File → Export...</strong> applies compression and WebP conversion non-destructively to the exported file only. <strong>Actions → Optimize Mesh &amp; Textures...</strong> optimizes the active scene in-place (with full <kbd>Cmd+Z</kbd> Undo).',
          },
        ],
      },
    ],
  },
  {
    id: 'controls',
    navLabel: 'Controls & Shortcuts',
    navSubtitle: 'Mouse, touch & keyboard keys',
    icon: 'keyboard',
    heroTitle: 'Controls, Touch & Keyboard Shortcuts',
    heroSummary:
      'Quick reference for moving the camera, selecting multiple objects, snapping cleanly, and using Mesh Editor on desktop or touch screens.',
    heroActions: [
      {
        action: 'start-tour',
        label: 'Take Interactive Tour',
        icon: 'play',
        variant: 'secondary',
      },
    ],
    keywords: ['controls', 'shortcuts', 'keyboard', 'mouse', 'touch', 'mobile', 'ipad', 'select', 'marquee', 'snap', 'camera', 'orbit', 'wasd', 'undo', 'redo', 'copy', 'paste'],
    sections: [
      {
        title: 'Mouse Controls & Selection',
        icon: 'mouse',
        customHtml: `
          <table class="help-table">
            <tr>
              <td>Left Click</td>
              <td>Select mesh or facet &amp; drag transform gizmos</td>
            </tr>
            <tr>
              <td>Shift+Click / Cmd+Click</td>
              <td>Toggle selection / multi-select individual meshes</td>
            </tr>
            <tr>
              <td>Click &amp; Drag (Viewport)</td>
              <td>Marquee / rectangle box select multiple meshes (Shift/Cmd for additive)</td>
            </tr>
            <tr>
              <td>Click on Ground / Empty Space</td>
              <td>Clear selection (unless Shift or Cmd is held)</td>
            </tr>
            <tr>
              <td>Mouse Wheel (Forward / Backward)</td>
              <td>Move camera forward (like W) or backward (like S)</td>
            </tr>
            <tr>
              <td>Right Click or Middle Click (Hold &amp; Drag)</td>
              <td>Orbit &amp; rotate camera at camera position</td>
            </tr>
          </table>
        `,
      },
      {
        title: 'Touch & Mobile Controls',
        icon: 'smartphone',
        customHtml: `
          <table class="help-table">
            <tr>
              <td>Tap (1 Finger)</td>
              <td>Select mesh, facet, or drag 3D transform gizmo handles</td>
            </tr>
            <tr>
              <td>Drag (1 Finger)</td>
              <td>Orbit camera around the scene (or drag selection box in <em>Box Select</em> mode)</td>
            </tr>
            <tr>
              <td>Pinch &amp; Drag (2 Fingers)</td>
              <td>Zoom in/out and pan camera smoothly</td>
            </tr>
            <tr>
              <td>Touch Bar (Bottom Left)</td>
              <td>Switch <em>Orbit / Box Select</em>, toggle <em>+Select</em> (multi-select), <em>Snap</em>, and <em>Focus</em> without a keyboard</td>
            </tr>
          </table>
        `,
      },
      {
        title: 'Keyboard Shortcuts & Snapping',
        icon: 'keyboard',
        customHtml: `
          <table class="help-table">
            <tr>
              <td><span class="shortcut-tag">W, A, S, D</span> / <span class="shortcut-tag">Arrows</span></td>
              <td>Fly camera through the 3D scene (no gizmo conflict)</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">M</span></td>
              <td>Activate Move (Translate) gizmo</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">E</span></td>
              <td>Activate Rotate gizmo</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">R</span></td>
              <td>Activate Scale gizmo</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">B</span></td>
              <td>Activate Bounds (Bounding Box) gizmo</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Cmd / Ctrl</span> (Hold while dragging)</td>
              <td>Snap movement to Move Grid (default: 0.1) or rotation to angle steps (default: 5°)</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">F</span></td>
              <td>Focus camera on selected object(s)</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Cmd+Z / Ctrl+Z</span></td>
              <td>Undo last action</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Cmd+Shift+Z / Ctrl+Y</span></td>
              <td>Redo action</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Cmd+A / Ctrl+A</span></td>
              <td>Select all objects in the scene</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">F2</span></td>
              <td>Rename selected group or object in Scene Objects</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Cmd+G / Ctrl+G</span></td>
              <td>Group selected meshes (<span class="shortcut-tag">Shift+Cmd+G / Ctrl+Shift+G</span> to ungroup)</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Cmd+C / Ctrl+C</span></td>
              <td>Copy selected mesh(es)</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Cmd+V / Ctrl+V</span></td>
              <td>Paste copied mesh(es) at 3D cursor position</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Cmd+D / Ctrl+D</span></td>
              <td>Duplicate selected mesh(es)</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Option+Cmd+N / Ctrl+Alt+N</span></td>
              <td>Discard current work and start a new empty scene</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Cmd+O / Ctrl+O</span></td>
              <td>Open 3D model or scene file (replaces current scene)</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Cmd+I / Ctrl+I</span></td>
              <td>Import / append 3D model into current scene</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Cmd+S / Ctrl+S</span></td>
              <td>Save full scene and editor state (<code>.babylon</code>) &mdash; <span class="shortcut-tag">Shift+Cmd+S / Ctrl+Shift+S</span> for Save As</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Cmd+E / Ctrl+E</span></td>
              <td>Open Export 3D Model dialog</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Cmd+P / Ctrl+P</span></td>
              <td>Capture Screenshot (Current / 4 / 8 Directions)</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Cmd+K / Ctrl+K</span></td>
              <td>Toggle Auto-Rotate Camera</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Shift+Z</span></td>
              <td>Toggle Viewport Wireframe Shading</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Del / Backspace</span></td>
              <td>Delete selected mesh(es) or facet</td>
            </tr>
            <tr>
              <td><span class="shortcut-tag">Escape</span></td>
              <td>Cancel active tool / deselect / close dialogs</td>
            </tr>
          </table>
        `,
      },
      {
        title: 'Multi-Selection & Scene Tree',
        icon: 'layers',
        customHtml: `
          <p class="help-prose">
            • <strong>Unified Multi-Transform:</strong> When multiple meshes are selected, a bounding proxy gizmo moves, rotates, and scales all items together with undo/redo support.<br />
            • <strong>Outliner Tree Selection:</strong> Click any mesh in the Scene Outliner to select it. Use <span class="shortcut-tag" style="font-size:10px">Cmd/Ctrl+Click</span> to toggle multi-selection or <span class="shortcut-tag" style="font-size:10px">Shift+Click</span> for range selection.<br />
            • <strong>Gizmo Switching:</strong> Switch gizmos (Move, Rotate, Scale, Bounds) at any time without losing your current selection.
          </p>
        `,
      },
    ],
  },
];
