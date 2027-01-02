import { PromptArea } from '../components/PromptArea';
import type { ToolInterface } from '../tools';
import type { MeshEditorAppHost } from './MeshEditorAppHost';
import { HELP_ASSISTANT_TOPICS, HELP_TOUR_STEPS, HelpTopicId } from './helpAssistantContent';
import { MESH_EDITOR_WORKFLOWS, WorkflowEntry } from './workflowsData';

export type HelpCoachModalId =
  | 'settings_ai'
  | 'settings_editing'
  | 'export'
  | 'optimize'
  | 'open_file'
  | 'import_file'
  | 'prompt_guide'
  | 'guided_tour';

export type HelpCoachActionType =
  | 'open_tool'
  | 'prefill_prompt'
  | 'open_modal'
  | 'highlight_ui'
  | 'jump_help_topic';

export interface HelpCoachAction {
  type: HelpCoachActionType;
  label: string;
  dialogId?: string;
  prompt?: string;
  secondaryText?: string;
  mode?: string;
  modalId?: HelpCoachModalId;
  selector?: string;
  topicId?: HelpTopicId;
  allowRun?: boolean;
}

export interface HelpCoachStep {
  title: string;
  detail: string;
  actions?: HelpCoachAction[];
  completed?: boolean;
}

export interface HelpCoachStructuredReply {
  summary: string;
  steps?: HelpCoachStep[];
  actions?: HelpCoachAction[];
  tips?: string[];
}

export interface HelpCoachMessage {
  id: string;
  role: 'user' | 'assistant';
  text?: string;
  reply?: HelpCoachStructuredReply;
  isOfflineFallback?: boolean;
  isError?: boolean;
  timestamp: number;
}

export interface HelpCoachPromptTarget {
  dialogId: string;
  toolName: string;
  label: string;
  inputId: string;
  secondaryInputId?: string;
  tabId?: string;
  expandDetailsSelector?: string;
  modeButtons?: Record<string, string>;
  runButtonId?: string;
  runLabel?: string;
  description: string;
}

export const HELP_COACH_PROMPT_TARGETS: readonly HelpCoachPromptTarget[] = [
  {
    dialogId: 'dialog-ai-agent',
    toolName: 'ai_agent',
    label: 'AI Mesh Agent',
    inputId: 'aiPromptInput',
    runButtonId: 'btnAIGenerate',
    runLabel: 'Insert & Generate',
    description:
      'Generate or modify 3D meshes, assemblies, and scenes from text prompts, reference images, or Circle-to-Edit annotations.',
  },
  {
    dialogId: 'dialog-parametric-generator',
    toolName: 'parametric_generator',
    label: 'AI Parametric Generator',
    tabId: 'parametricTabGenerate',
    inputId: 'parametricPromptInput',
    runButtonId: 'btnParametricGenerateAI',
    runLabel: 'Insert & Generate Blueprint',
    description:
      'Generate reusable parametric 3D blueprints with live custom sliders (dimensions, counts, colors, variations).',
  },
  {
    dialogId: 'dialog-ai-texture',
    toolName: 'ai_texture',
    label: 'AI Texture Generator',
    inputId: 'aiTexturePrompt',
    runButtonId: 'btnGenerateAITexture',
    runLabel: 'Insert & Generate Texture',
    description: 'Synthesize seamless PBR albedo textures and normal maps from a text description.',
  },
  {
    dialogId: 'dialog-material',
    toolName: 'material_editor',
    label: 'Material (AI Assist)',
    tabId: 'matTabAI',
    modeButtons: {
      create: 'btnAiMaterialModeCreate',
      edit: 'btnAiMaterialModeEdit',
    },
    inputId: 'aiMaterialPromptInput',
    runButtonId: 'btnAiMaterialGenerate',
    runLabel: 'Insert & Run Material AI',
    description:
      'Create new PBR materials or edit the selected mesh material via AI prompts (modes: "create" or "edit").',
  },
  {
    dialogId: 'dialog-asset-pack',
    toolName: 'asset_pack',
    label: 'AI Asset Pack',
    tabId: 'assetPackTabBrief',
    inputId: 'assetPackThemeInput',
    secondaryInputId: 'assetPackRequestedItemsInput',
    runButtonId: 'btnAssetPackPlan',
    runLabel: 'Insert & Plan Pack',
    description:
      'Plan and batch-generate a cohesive pack of game assets sharing one art style (prompt = theme/style, secondaryText = optional item list).',
  },
  {
    dialogId: 'dialog-shader-studio',
    toolName: 'shader_studio',
    label: 'AI Shader Studio',
    tabId: 'shaderTabChat',
    inputId: 'shaderStudioChatInput',
    runButtonId: 'btnShaderStudioSendAI',
    runLabel: 'Insert & Generate Shader',
    description:
      'Write or tweak custom GLSL shaders, live uniforms, baked textures, and multi-engine shader exports.',
  },
  {
    dialogId: 'dialog-keyframe-animator',
    toolName: 'keyframe_animator',
    label: 'Keyframe Animator',
    inputId: 'kfAIPromptInput',
    runButtonId: 'btnKfAIGenerate',
    runLabel: 'Insert & Animate',
    description:
      'Generate object/prop keyframe animation clips (doors, lids, hovering, spinning, mechanical motion) from a prompt.',
  },
  {
    dialogId: 'dialog-character-animation',
    toolName: 'character_animation',
    label: 'Character Animation',
    inputId: 'charAnimAIPrompt',
    runButtonId: 'btnCharAnimAIGenerate',
    runLabel: 'Insert & Generate Motion',
    description:
      'Generate skeletal character animations (walk, run, idle, attack, emote) for a rigged character from a prompt.',
  },
  {
    dialogId: 'dialog-game-readiness',
    toolName: 'game_readiness',
    label: 'AI Game-Readiness Review',
    expandDetailsSelector: '.gr-ai-options-details',
    inputId: 'gameReadinessNotesInput',
    runButtonId: 'btnGameReadinessAIReview',
    runLabel: 'Insert Goal & Run Review',
    description:
      'Audit polygon counts, UVs, pivots, materials, and run AI visual/technical critique tailored to a target engine/goal.',
  },
  {
    dialogId: 'dialog-text-mesh',
    toolName: 'text_mesh',
    label: '3D Text',
    inputId: 'textMeshInput',
    runButtonId: 'btnCreateTextMesh',
    runLabel: 'Insert & Create 3D Text',
    description: 'Create extruded 3D text geometry with customizable font, size, depth, and PBR finish.',
  },
];

const PROMPT_TARGET_BY_DIALOG_ID = new Map<string, HelpCoachPromptTarget>(
  HELP_COACH_PROMPT_TARGETS.map((t) => [t.dialogId, t])
);

const PROMPT_TARGET_BY_TOOL_NAME = new Map<string, HelpCoachPromptTarget>(
  HELP_COACH_PROMPT_TARGETS.map((t) => [t.toolName, t])
);

const VALID_MODAL_IDS: ReadonlySet<HelpCoachModalId> = new Set([
  'settings_ai',
  'settings_editing',
  'export',
  'optimize',
  'open_file',
  'import_file',
  'prompt_guide',
  'guided_tour',
]);

const SAFE_UI_SELECTORS: ReadonlyMap<string, string> = new Map([
  ['#renderCanvas', '3D Viewport'],
  ['#dropdownFile', 'File Menu'],
  ['#dropdownActions', 'Actions Menu'],
  ['#dropdownTools', 'Tools Menu'],
  ['#dropdownView', 'View Menu'],
  ['.gizmo-group', 'Transform Gizmos (Move / Rotate / Scale / Bounds)'],
  ['.history-group', 'Undo & Redo'],
  ['#toolbarDocTitle', 'Scene Name'],
  ['#dialog-outliner', 'Scene Objects (Outliner)'],
  ['#btnSettings', 'Settings'],
  ['#btnHelp', 'Help Assistant'],
  ['#dockToolBar', 'Tool Dock Bar'],
]);

const STARTER_QUESTIONS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: 'Build & rig a game character',
    prompt: 'How do I create a stylized game character, rig it, animate a walk cycle, and export it for Godot?',
  },
  {
    label: 'Parametric bridge with sliders',
    prompt: 'I want a reusable wooden bridge where I can tweak length, arch height, and plank count.',
  },
  {
    label: 'Compress heavy model for web',
    prompt: 'My imported GLB is too big for the web. What is the best workflow to optimize and compress it?',
  },
  {
    label: 'Glowing sci-fi hologram shader',
    prompt: 'How can I create an animated glowing blue sci-fi hologram material on my selected mesh?',
  },
  {
    label: 'Create a cohesive prop pack',
    prompt: 'How do I generate a matching set of medieval tavern props in one style?',
  },
];

export interface HelpCoachHostCallbacks {
  closeHelpModal: () => void;
  openHelpModal: (topicId?: HelpTopicId) => void;
  highlightElementBriefly: (selector: string, label?: string, dialogId?: string) => boolean;
}

export interface LiveSceneContextSummary {
  meshCount: number;
  totalTriangles: number;
  selectedMeshName: string | null;
  selectedTriangles: number;
  selectedHasSkeleton: boolean;
  selectedHasMaterial: boolean;
  animationCount: number;
  layoutMode: string;
  isAIConfigured: boolean;
  aiModelLabel: string;
  neural3DConfigured: boolean;
}

export class HelpCoachService {
  private messages: HelpCoachMessage[] = [];
  private isGenerating = false;
  private abortController: AbortController | null = null;
  private isFloatingOpen = false;
  private isFloatingCollapsed = false;
  private includeSceneContext = true;
  private hasInitializedUI = false;
  private coachAppEl: HTMLElement | null = null;
  private promptArea: PromptArea | null = null;
  private floatingDragCleanup: (() => void) | null = null;
  private resizeHandler: (() => void) | null = null;
  private hasCustomFloatingPos = false;
  private messageCounter = 0;

  constructor(
    private readonly app: MeshEditorAppHost,
    private readonly callbacks: HelpCoachHostCallbacks
  ) {}

  /* =========================================================================
     PUBLIC LIFECYCLE & MODE SWITCHING
     ========================================================================= */

  public init(): void {
    if (this.hasInitializedUI) return;
    const modalHost = this.queryEl<HTMLElement>('#helpCoachModalHost');
    if (!modalHost) return;
    this.hasInitializedUI = true;

    this.coachAppEl = this.createCoachAppElement();
    modalHost.innerHTML = '';
    modalHost.appendChild(this.coachAppEl);

    this.bindCoachAppEvents();
    this.initFloatingCoachChrome();
    this.renderStatusBar();
    this.renderMessages();
    this.app.refreshIcons(this.coachAppEl);
  }

  public isFloatingCoachOpen(): boolean {
    return this.isFloatingOpen;
  }

  public refreshContextUI(): void {
    if (!this.hasInitializedUI) return;
    this.renderStatusBar();
  }

  public focusInput(): void {
    const input = this.coachAppEl?.querySelector<HTMLTextAreaElement>('#helpCoachInput');
    input?.focus();
  }

  public openFloatingCoach(options: { initialQuestion?: string; autoSend?: boolean } = {}): void {
    this.init();
    const floatingDialog = this.getFloatingDialog();
    const floatingHost = this.queryEl<HTMLElement>('#helpCoachFloatingHost');
    if (!floatingDialog || !floatingHost || !this.coachAppEl) return;

    this.callbacks.closeHelpModal();

    if (this.coachAppEl.parentElement !== floatingHost) {
      floatingHost.innerHTML = '';
      floatingHost.appendChild(this.coachAppEl);
    }

    this.isFloatingOpen = true;
    this.setFloatingCollapsed(false);
    this.coachAppEl.classList.add('is-floating');
    this.syncPinButtons();

    this.showFloatingDialogElement(floatingDialog);
    if (!this.hasCustomFloatingPos) {
      this.positionFloatingCoachDefault(floatingDialog);
    } else {
      this.clampFloatingCoachToViewport(floatingDialog);
    }

    if (!this.resizeHandler && typeof window !== 'undefined') {
      this.resizeHandler = () => {
        if (this.isFloatingOpen) {
          const dlg = this.getFloatingDialog();
          if (dlg) this.clampFloatingCoachToViewport(dlg);
        }
      };
      window.addEventListener('resize', this.resizeHandler);
    }

    this.renderStatusBar();
    this.app.refreshIcons(floatingDialog);

    if (options.initialQuestion) {
      const input = this.coachAppEl.querySelector<HTMLTextAreaElement>('#helpCoachInput');
      if (input) {
        input.value = options.initialQuestion;
      }
      if (options.autoSend) {
        void this.sendQuestion(options.initialQuestion);
        return;
      }
    }

    this.focusInput();
  }

  public dockCoachInHelpModal(): void {
    this.init();
    const modalHost = this.queryEl<HTMLElement>('#helpCoachModalHost');
    const floatingDialog = this.getFloatingDialog();

    if (floatingDialog) {
      this.hideFloatingDialogElement(floatingDialog);
    }
    this.isFloatingOpen = false;

    if (modalHost && this.coachAppEl && this.coachAppEl.parentElement !== modalHost) {
      modalHost.innerHTML = '';
      modalHost.appendChild(this.coachAppEl);
    }

    if (this.coachAppEl) {
      this.coachAppEl.classList.remove('is-floating');
    }
    this.syncPinButtons();
    this.callbacks.openHelpModal('ask-ai');
    this.renderStatusBar();
    if (this.coachAppEl) {
      this.app.refreshIcons(this.coachAppEl);
    }
    this.focusInput();
  }

  public closeFloatingCoach(): void {
    const floatingDialog = this.getFloatingDialog();
    if (floatingDialog) {
      this.hideFloatingDialogElement(floatingDialog);
    }
    this.isFloatingOpen = false;

    const modalHost = this.queryEl<HTMLElement>('#helpCoachModalHost');
    if (modalHost && this.coachAppEl && this.coachAppEl.parentElement !== modalHost) {
      modalHost.innerHTML = '';
      modalHost.appendChild(this.coachAppEl);
      this.coachAppEl.classList.remove('is-floating');
    }
    this.syncPinButtons();
  }

  public ensureMountedInModal(): void {
    if (this.isFloatingOpen) return;
    this.init();
    const modalHost = this.queryEl<HTMLElement>('#helpCoachModalHost');
    if (modalHost && this.coachAppEl && this.coachAppEl.parentElement !== modalHost) {
      modalHost.innerHTML = '';
      modalHost.appendChild(this.coachAppEl);
      this.coachAppEl.classList.remove('is-floating');
    }
    this.syncPinButtons();
    this.renderStatusBar();
  }

  public clearConversation(): void {
    this.abortInFlight();
    this.messages = [];
    this.renderMessages();
  }

  public dispose(): void {
    this.abortInFlight();
    this.closeFloatingCoach();
    if (this.floatingDragCleanup) {
      this.floatingDragCleanup();
      this.floatingDragCleanup = null;
    }
    if (this.resizeHandler && typeof window !== 'undefined') {
      window.removeEventListener('resize', this.resizeHandler);
      this.resizeHandler = null;
    }
  }

  /* =========================================================================
     DYNAMIC KNOWLEDGE ENGINE & LIVE SCENE CONTEXT
     ========================================================================= */

  public getLiveSceneContext(): LiveSceneContextSummary {
    const service = this.app.service as any;
    const scene = service?.scene;
    const meshes: any[] = Array.isArray(scene?.meshes)
      ? scene.meshes.filter((m: any) => {
          if (!m) return false;
          if (typeof service?.isEditorHelper === 'function' && service.isEditorHelper(m)) return false;
          return typeof m.getTotalVertices === 'function' && m.getTotalVertices() > 0;
        })
      : [];

    let totalTriangles = 0;
    for (const m of meshes) {
      const idx = typeof m.getTotalIndices === 'function' ? m.getTotalIndices() : 0;
      totalTriangles += idx > 0 ? Math.floor(idx / 3) : Math.floor((m.getTotalVertices?.() || 0) / 3);
    }

    const selected = service?.selectedMesh || null;
    let selectedTriangles = 0;
    if (selected) {
      const idx = typeof selected.getTotalIndices === 'function' ? selected.getTotalIndices() : 0;
      selectedTriangles =
        idx > 0 ? Math.floor(idx / 3) : Math.floor((selected.getTotalVertices?.() || 0) / 3);
    }

    const aiAgent = service?.aiAgent;
    const isAIConfigured = Boolean(typeof aiAgent?.isAIConfigured === 'function' && aiAgent.isAIConfigured());
    const cfg = typeof aiAgent?.getConfig === 'function' ? aiAgent.getConfig() : null;
    const aiModelLabel = cfg?.model || cfg?.endpointUrl || 'Configured AI';
    const neural3DConfigured = Boolean(
      typeof aiAgent?.isNeural3DConfigured === 'function' && aiAgent.isNeural3DConfigured()
    );

    return {
      meshCount: meshes.length,
      totalTriangles,
      selectedMeshName: selected?.name || null,
      selectedTriangles,
      selectedHasSkeleton: Boolean(selected?.skeleton),
      selectedHasMaterial: Boolean(selected?.material),
      animationCount: Array.isArray(scene?.animationGroups) ? scene.animationGroups.length : 0,
      layoutMode: this.app.layoutMode || 'dock',
      isAIConfigured,
      aiModelLabel,
      neural3DConfigured,
    };
  }

  public buildSystemPrompt(userQuery: string): string {
    const toolLines = this.app.editorTools.map((tool) => {
      const promptTarget = tool.dialogId ? PROMPT_TARGET_BY_DIALOG_ID.get(tool.dialogId) : undefined;
      const promptTag = promptTarget
        ? ` [PROMPTABLE: input=${promptTarget.inputId}${promptTarget.secondaryInputId ? '+secondaryText' : ''}${
            promptTarget.modeButtons ? ` modes=${Object.keys(promptTarget.modeButtons).join('|')}` : ''
          }]`
        : '';
      return `- ${tool.menuLabel || tool.name} (dialogId: "${tool.dialogId || ''}", toolName: "${tool.name}", category: "${
        tool.category || 'Generic'
      }")${promptTag}: ${tool.description}`;
    });

    const relevantTools = this.findRelevantTools(userQuery, 3);
    const relevantWorkflows = this.findRelevantWorkflows(userQuery, 3);

    const detailedHelpSection =
      relevantTools.length > 0
        ? relevantTools
            .map((t) => {
              const plainHelp = this.stripHtml(t.helpText || t.description).slice(0, 650);
              return `### ${t.menuLabel || t.name} (${t.dialogId})\n${plainHelp}`;
            })
            .join('\n\n')
        : 'None needed.';

    const relevantWorkflowSection =
      relevantWorkflows.length > 0
        ? relevantWorkflows
            .map(
              (wf) =>
                `- **${wf.title}** (${wf.category}): ${wf.summary} | Tools: ${wf.tools.join(', ')} | Steps: ${wf.steps.join(
                  ' -> '
                )}`
            )
            .join('\n')
        : 'None matched directly.';

    const sceneCtx = this.includeSceneContext ? this.getLiveSceneContext() : null;
    const sceneSection = sceneCtx
      ? [
          `Meshes in scene: ${sceneCtx.meshCount} (~${sceneCtx.totalTriangles.toLocaleString()} tris)`,
          sceneCtx.selectedMeshName
            ? `Selected mesh: "${sceneCtx.selectedMeshName}" (~${sceneCtx.selectedTriangles.toLocaleString()} tris, material: ${
                sceneCtx.selectedHasMaterial ? 'yes' : 'no'
              }, skeleton/rig: ${sceneCtx.selectedHasSkeleton ? 'yes' : 'no'})`
            : 'Selected mesh: none',
          `Animation clips: ${sceneCtx.animationCount}`,
          `Layout mode: ${sceneCtx.layoutMode}`,
          `AI LLM configured: ${sceneCtx.isAIConfigured ? `yes (${sceneCtx.aiModelLabel})` : 'no'}`,
          `External Neural 3D configured: ${sceneCtx.neural3DConfigured ? 'yes' : 'no'}`,
        ].join('\n')
      : 'Live scene context disabled by user.';

    const modalCatalog = [
      '- settings_ai: Open AI Settings (LLM provider, API key, pipelines, polygon budgets, Neural 3D)',
      '- settings_editing: Open Editing Settings (grid, snapping, navigation, theme)',
      '- export: Open Export 3D Model dialog (GLB, glTF, OBJ, STL, Draco compression, WebP texture optimization)',
      '- optimize: Open Optimize Model dialog (polygon decimation, texture optimization)',
      '- open_file: Open / load a 3D file',
      '- import_file: Import / append a 3D file into current scene',
      '- prompt_guide: Open AI Prompt Guide & Examples modal',
      '- guided_tour: Start the interactive Guided Tour',
    ].join('\n');

    const spotlightCatalog = Array.from(SAFE_UI_SELECTORS.entries())
      .map(([sel, desc]) => `- "${sel}": ${desc}`)
      .join('\n');

    const topicIds = HELP_ASSISTANT_TOPICS.map((t) => t.id).join(', ');

    return `You are the Mesh Editor AI Help Coach — an expert, friendly, action-oriented guide embedded directly inside Mesh Editor (a Babylon.js 3D modeling, texturing, rigging, animation, optimization, and AI creation studio).

Your goal:
1. Clearly explain how the user can achieve their 3D goal in Mesh Editor.
2. When multiple tools are involved, propose a practical step-by-step workflow using the exact tools available in Mesh Editor.
3. Attach concrete interactive actions so the user can open tools, insert tailored prompts directly into the right tool (with optional 1-click "Insert & Run"), open dialogs/settings, or spotlight UI elements.

Language rules:
- Reply in the same language the user used (e.g., German if the user writes in German, English if in English).
- Keep exact Mesh Editor tool/menu names in English (e.g., "AI Mesh Agent", "Game-Readiness Review", "File -> Export").
- Write suggested tool prompts inside "prefill_prompt" actions in clear, effective English (unless the user specifically wants non-English 3D text for "dialog-text-mesh").

LIVE EDITOR & SCENE CONTEXT:
${sceneSection}

ALL REGISTERED EDITOR TOOLS:
${toolLines.join('\n')}

APP MODALS & ACTIONS (modalId):
${modalCatalog}

SPOTLIGHTABLE UI SELECTORS (for highlight_ui; you can also pass any tool's dialogId):
${spotlightCatalog}

HELP GUIDE TOPIC IDS (for jump_help_topic):
${topicIds}

RELEVANT DETAILED TOOL GUIDES FOR THIS QUESTION:
${detailedHelpSection}

RELEVANT CURATED WORKFLOWS:
${relevantWorkflowSection}

RESPONSE FORMAT (STRICT JSON):
Return ONLY a single valid JSON object (no extra text outside the JSON, or a single \`\`\`json block) with this exact schema:
{
  "summary": "Concise, helpful explanation answering the user's question (supports **bold** and \`inline code\`).",
  "steps": [
    {
      "title": "Short step title",
      "detail": "Clear instruction for this step.",
      "actions": [
        {
          "type": "prefill_prompt",
          "label": "Prompt for AI Mesh Agent",
          "dialogId": "dialog-ai-agent",
          "prompt": "Ready-to-use detailed prompt tailored to the user's request",
          "secondaryText": "Optional (only for dialog-asset-pack requested items list)",
          "mode": "Optional (only 'create' or 'edit' for dialog-material)",
          "allowRun": true
        }
      ]
    }
  ],
  "actions": [
    {
      "type": "open_tool | prefill_prompt | open_modal | highlight_ui | jump_help_topic",
      "label": "Short button label",
      "dialogId": "dialog-...",
      "modalId": "export | optimize | settings_ai | ...",
      "selector": "#dropdownFile",
      "topicId": "compress"
    }
  ],
  "tips": ["Short practical tip (optional)"]
}

Rules for actions:
- Only use dialogId values from ALL REGISTERED EDITOR TOOLS above.
- Only use prefill_prompt for tools marked [PROMPTABLE]. Make every prompt specific, detailed, and tailored to the user's request!
- Use "steps" when a workflow has 2+ steps; put each step's actions inside that step.
- Use "highlight_ui" when pointing out a toolbar menu, gizmo, or button the user might not know where to find.
- Keep responses concise, practical, and directly actionable.`;
  }

  public findRelevantTools(query: string, limit = 3): ToolInterface[] {
    const terms = this.tokenizeQuery(query);
    if (terms.length === 0) return [];

    const scored: Array<{ tool: ToolInterface; score: number }> = [];
    for (const tool of this.app.editorTools) {
      const label = (tool.menuLabel || tool.name || '').toLowerCase();
      const desc = (tool.description || '').toLowerCase();
      const help = this.stripHtml(tool.helpText || '').toLowerCase();
      const cat = (tool.category || '').toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (label.includes(term)) score += 6;
        if (cat.includes(term)) score += 3;
        if (desc.includes(term)) score += 4;
        if (help.includes(term)) score += 2;
      }
      if (score > 0) {
        scored.push({ tool, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((s) => s.tool);
  }

  public findRelevantWorkflows(query: string, limit = 3): WorkflowEntry[] {
    const terms = this.tokenizeQuery(query);
    if (terms.length === 0) return [];

    const scored: Array<{ wf: WorkflowEntry; score: number }> = [];
    for (const wf of MESH_EDITOR_WORKFLOWS) {
      const title = wf.title.toLowerCase();
      const summary = wf.summary.toLowerCase();
      const cat = wf.category.toLowerCase();
      const tools = wf.tools.join(' ').toLowerCase();
      const steps = wf.steps.join(' ').toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (title.includes(term)) score += 6;
        if (tools.includes(term)) score += 4;
        if (cat.includes(term)) score += 3;
        if (summary.includes(term)) score += 3;
        if (steps.includes(term)) score += 2;
      }
      if (score > 0) {
        scored.push({ wf, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((s) => s.wf);
  }

  /* =========================================================================
     SEND QUESTION & RESPONSE PARSING
     ========================================================================= */

  public async sendQuestion(rawQuestion?: string): Promise<void> {
    this.init();
    this.promptArea?.stopVoiceRecording();
    const input = this.coachAppEl?.querySelector<HTMLTextAreaElement>('#helpCoachInput');
    const question = (rawQuestion ?? input?.value ?? '').trim();
    const attachedImages = rawQuestion === undefined ? (this.promptArea?.getImages() ?? []) : [];
    if ((!question && attachedImages.length === 0) || this.isGenerating) return;

    const effectiveQuestion =
      question || 'Please inspect the attached screenshot and guide me on what to do next in Mesh Editor.';

    if (rawQuestion === undefined) {
      void this.promptArea?.recordHistory(question, attachedImages);
      if (input) input.value = '';
      this.promptArea?.clearImages();
    }

    const userMsg: HelpCoachMessage = {
      id: this.nextMessageId(),
      role: 'user',
      text: effectiveQuestion,
      timestamp: Date.now(),
    };
    this.messages.push(userMsg);
    this.renderMessages();

    const aiAgent = (this.app.service as any)?.aiAgent;
    const isAIConfigured = Boolean(typeof aiAgent?.isAIConfigured === 'function' && aiAgent.isAIConfigured());

    if (!isAIConfigured) {
      const offlineReply = this.buildOfflineFallbackReply(effectiveQuestion);
      this.messages.push({
        id: this.nextMessageId(),
        role: 'assistant',
        reply: offlineReply,
        isOfflineFallback: true,
        timestamp: Date.now(),
      });
      this.renderMessages();
      return;
    }

    this.setGeneratingState(true);
    this.abortController = new AbortController();

    try {
      const systemPrompt = this.buildSystemPrompt(effectiveQuestion);
      const historyMessages = this.buildChatHistoryForLLM(systemPrompt);
      const rawResponse =
        attachedImages.length > 0 && typeof aiAgent.sendVisionChat === 'function'
          ? await aiAgent.sendVisionChat(
              systemPrompt,
              historyMessages
                .filter((m) => m.role !== 'system')
                .map((m) => `${m.role.toUpperCase()}: ${m.content}`)
                .join('\n\n'),
              attachedImages,
              this.abortController.signal,
              'help_coach'
            )
          : await aiAgent.sendPlainChat(historyMessages, this.abortController.signal, 'help_coach');
      const parsedReply = this.parseStructuredReply(rawResponse, effectiveQuestion);

      this.messages.push({
        id: this.nextMessageId(),
        role: 'assistant',
        reply: parsedReply,
        timestamp: Date.now(),
      });
    } catch (err: any) {
      if (err?.name === 'AbortError' || this.abortController?.signal.aborted) {
        this.messages.push({
          id: this.nextMessageId(),
          role: 'assistant',
          reply: {
            summary: 'Request cancelled.',
          },
          timestamp: Date.now(),
        });
      } else {
        const errMsg = err instanceof Error ? err.message : String(err || 'Unknown AI error');
        const fallback = this.buildOfflineFallbackReply(question);
        const dedupedFallbackActions = (fallback.actions || []).filter(
          (a) => !(a.type === 'open_modal' && a.modalId === 'settings_ai')
        );
        this.messages.push({
          id: this.nextMessageId(),
          role: 'assistant',
          isError: true,
          reply: {
            summary: `Could not reach the AI provider (${errMsg}). Here are local tool & workflow suggestions instead:`,
            steps: fallback.steps,
            actions: [
              { type: 'open_modal', label: 'Open AI Settings', modalId: 'settings_ai' },
              ...dedupedFallbackActions,
            ],
            tips: fallback.tips,
          },
          timestamp: Date.now(),
        });
      }
    } finally {
      this.abortController = null;
      this.setGeneratingState(false);
      this.renderMessages();
      this.renderStatusBar();
    }
  }

  public abortInFlight(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.setGeneratingState(false);
  }

  public parseStructuredReply(rawText: string, originalQuestion: string): HelpCoachStructuredReply {
    const trimmed = (rawText || '').trim();
    if (!trimmed) {
      return { summary: 'The AI returned an empty response. Try rephrasing your question.' };
    }

    const jsonCandidate = this.extractJsonCandidate(trimmed);
    if (jsonCandidate) {
      try {
        const parsed = JSON.parse(jsonCandidate);
        if (parsed && typeof parsed === 'object') {
          const summary =
            typeof parsed.summary === 'string' && parsed.summary.trim()
              ? parsed.summary.trim()
              : typeof parsed.answer === 'string' && parsed.answer.trim()
              ? parsed.answer.trim()
              : 'Here is a suggested approach in Mesh Editor:';

          const steps: HelpCoachStep[] = Array.isArray(parsed.steps)
            ? parsed.steps
                .filter((s: any) => s && (typeof s.title === 'string' || typeof s.detail === 'string'))
                .map((s: any, idx: number) => ({
                  title: typeof s.title === 'string' && s.title.trim() ? s.title.trim() : `Step ${idx + 1}`,
                  detail: typeof s.detail === 'string' ? s.detail.trim() : '',
                  actions: this.sanitizeActions(s.actions),
                  completed: false,
                }))
            : [];

          const actions = this.sanitizeActions(parsed.actions);
          const tips = Array.isArray(parsed.tips)
            ? parsed.tips.filter((t: any) => typeof t === 'string' && t.trim()).map((t: string) => t.trim())
            : [];

          return {
            summary,
            steps: steps.length > 0 ? steps : undefined,
            actions: actions.length > 0 ? actions : undefined,
            tips: tips.length > 0 ? tips : undefined,
          };
        }
      } catch {
        // Fall through to plain text + local suggestions
      }
    }

    // Graceful fallback when a smaller/local LLM returns prose instead of strict JSON
    const matchedTools = this.findRelevantTools(originalQuestion, 2);
    const fallbackActions: HelpCoachAction[] = matchedTools
      .filter((t) => Boolean(t.dialogId))
      .map((t) => ({
        type: 'open_tool',
        label: `Open ${t.menuLabel || t.name}`,
        dialogId: t.dialogId,
      }));

    return {
      summary: trimmed,
      actions: fallbackActions.length > 0 ? fallbackActions : undefined,
    };
  }

  public buildOfflineFallbackReply(question: string): HelpCoachStructuredReply {
    const tools = this.findRelevantTools(question, 3);
    const workflows = this.findRelevantWorkflows(question, 2);

    const steps: HelpCoachStep[] = [];
    for (const wf of workflows) {
      const wfActions: HelpCoachAction[] = [];
      for (const toolName of wf.tools) {
        const matched = this.findToolByLabelOrName(toolName);
        if (matched?.dialogId) {
          wfActions.push({
            type: 'open_tool',
            label: `Open ${matched.menuLabel || matched.name}`,
            dialogId: matched.dialogId,
          });
        }
      }
      steps.push({
        title: wf.title,
        detail: `${wf.summary} Steps: ${wf.steps.join(' -> ')}`,
        actions: wfActions.slice(0, 2),
        completed: false,
      });
    }

    const actions: HelpCoachAction[] = [];
    for (const tool of tools) {
      if (tool.dialogId) {
        actions.push({
          type: 'open_tool',
          label: `Open ${tool.menuLabel || tool.name}`,
          dialogId: tool.dialogId,
        });
      }
    }

    if (steps.length === 0 && actions.length === 0) {
      return {
        summary:
          'No AI provider is configured yet, so I searched the local guides and found no exact keyword match. Configure an AI provider (Ollama, LM Studio, Gemini, OpenAI, or Claude) for full custom flows and prompt generation, or explore the Workflows library.',
        actions: [
          { type: 'open_modal', label: 'Configure AI Provider', modalId: 'settings_ai' },
          { type: 'jump_help_topic', label: 'Browse Workflows', topicId: 'workflows' },
          { type: 'open_modal', label: 'Start Guided Tour', modalId: 'guided_tour' },
        ],
      };
    }

    return {
      summary:
        'No AI provider is configured yet — showing instant local matches from Mesh Editor tools and workflows. Configure an AI provider in Settings to unlock tailored step-by-step coaching and 1-click prompt insertion.',
      steps: steps.length > 0 ? steps : undefined,
      actions: [
        ...actions,
        { type: 'open_modal', label: 'Configure AI Provider', modalId: 'settings_ai' },
      ],
    };
  }

  /* =========================================================================
     ACTION EXECUTION ENGINE (OPEN TOOLS, PREFILL / INSERT & RUN, SPOTLIGHT)
     ========================================================================= */

  public executeAction(action: HelpCoachAction, options: { autoRun?: boolean; keepCoachVisible?: boolean } = {}): boolean {
    const autoRun = Boolean(options.autoRun);

    // If user triggers an editor action from inside the modal tab, float the coach so they keep their workflow visible!
    const shouldFloatForWorkspaceAction =
      !this.isFloatingOpen &&
      options.keepCoachVisible !== false &&
      action.type !== 'jump_help_topic' &&
      action.modalId !== 'guided_tour';

    if (action.type === 'jump_help_topic') {
      if (this.isFloatingOpen) {
        this.dockCoachInHelpModal();
      }
      this.callbacks.openHelpModal(action.topicId || 'welcome');
      return true;
    }

    if (shouldFloatForWorkspaceAction) {
      this.openFloatingCoach();
    } else if (!this.isFloatingOpen && action.modalId === 'guided_tour') {
      this.callbacks.closeHelpModal();
    }

    switch (action.type) {
      case 'open_tool':
        return this.executeOpenTool(action.dialogId);

      case 'prefill_prompt':
        return this.executePrefillPrompt(action, autoRun);

      case 'open_modal':
        return this.executeOpenModal(action.modalId);

      case 'highlight_ui':
        return this.executeHighlightUI(action);

      default:
        return false;
    }
  }

  private executeOpenTool(dialogId?: string): boolean {
    const resolvedId = this.resolveValidDialogId(dialogId);
    if (!resolvedId) {
      this.app.showToast('Could not locate the requested tool dialog.', 'warning');
      return false;
    }

    this.ensureToolDialogVisible(resolvedId);
    const tool = this.app.getToolByDialogId(resolvedId);
    const label = tool?.menuLabel || tool?.name || resolvedId;
    this.app.showToast(`Opened ${label}.`, 'info');
    return true;
  }

  private executePrefillPrompt(action: HelpCoachAction, autoRun: boolean): boolean {
    const resolvedId = this.resolveValidDialogId(action.dialogId);
    if (!resolvedId) {
      this.app.showToast('Could not locate the target tool for prompt insertion.', 'warning');
      return false;
    }

    const target = PROMPT_TARGET_BY_DIALOG_ID.get(resolvedId);
    this.ensureToolDialogVisible(resolvedId);

    if (!target) {
      this.app.showToast(`Opened ${resolvedId}.`, 'info');
      return true;
    }

    // Activate sub-tab if required (e.g., Material AI tab, Shader Studio Chat tab, Asset Pack Brief tab)
    if (target.tabId) {
      const tabBtn = this.queryEl<HTMLButtonElement>(`#${target.tabId}`);
      tabBtn?.click();
    }

    // Expand collapsible details section if required (e.g. Game-Readiness AI Options)
    if (target.expandDetailsSelector) {
      const dialog = this.app.getElement(resolvedId);
      const details = dialog?.querySelector<HTMLDetailsElement>(target.expandDetailsSelector);
      if (details) {
        details.open = true;
      }
    }

    // Select optional mode button (e.g. Material AI create/edit)
    if (action.mode && target.modeButtons) {
      const modeBtnId = target.modeButtons[action.mode.toLowerCase()];
      if (modeBtnId) {
        const modeBtn = this.queryEl<HTMLButtonElement>(`#${modeBtnId}`);
        modeBtn?.click();
      }
    }

    const inputEl = this.queryEl<HTMLTextAreaElement | HTMLInputElement>(`#${target.inputId}`);
    if (!inputEl) {
      this.app.showToast(`Opened ${target.label}, but its prompt field was not found.`, 'warning');
      return false;
    }

    if (typeof action.prompt === 'string') {
      inputEl.value = action.prompt;
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      inputEl.dispatchEvent(new Event('change', { bubbles: true }));
    }

    if (target.secondaryInputId && typeof action.secondaryText === 'string' && action.secondaryText.trim()) {
      const secondaryEl = this.queryEl<HTMLTextAreaElement | HTMLInputElement>(`#${target.secondaryInputId}`);
      if (secondaryEl) {
        secondaryEl.value = action.secondaryText.trim();
        secondaryEl.dispatchEvent(new Event('input', { bubbles: true }));
        secondaryEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    inputEl.focus();
    this.pulseElementHighlight(inputEl);

    if (autoRun && target.runButtonId) {
      const runBtn = this.queryEl<HTMLButtonElement>(`#${target.runButtonId}`);
      if (runBtn && !runBtn.disabled) {
        runBtn.click();
        this.app.showToast(`Inserted prompt and started ${target.label}.`, 'success');
        return true;
      }
      this.app.showToast(`Inserted prompt into ${target.label}. Review and click Run when ready.`, 'info');
      return true;
    }

    this.app.showToast(`Inserted prompt into ${target.label}.`, 'success');
    return true;
  }

  private executeOpenModal(modalId?: HelpCoachModalId): boolean {
    if (!modalId || !VALID_MODAL_IDS.has(modalId)) return false;

    switch (modalId) {
      case 'settings_ai':
        this.app.openSettingsModal('ai');
        return true;
      case 'settings_editing':
        this.app.openSettingsModal('editing');
        return true;
      case 'export':
        this.app.openExportDialog();
        return true;
      case 'optimize':
        this.app.openOptimizeActionDialog();
        return true;
      case 'open_file':
        this.app.triggerOpenModel();
        return true;
      case 'import_file':
        this.app.triggerImportModel();
        return true;
      case 'prompt_guide':
        this.app.showPromptHelp('guide');
        return true;
      case 'guided_tour':
        this.closeFloatingCoach();
        this.app.startGuidedTour(0);
        return true;
      default:
        return false;
    }
  }

  private executeHighlightUI(action: HelpCoachAction): boolean {
    const resolvedDialogId = action.dialogId ? this.resolveValidDialogId(action.dialogId) : null;
    if (resolvedDialogId) {
      this.ensureToolDialogVisible(resolvedDialogId);
    }

    const selector =
      (action.selector && this.isSafeSpotlightSelector(action.selector) ? action.selector : null) ||
      (resolvedDialogId ? `#${resolvedDialogId}` : null);

    if (!selector) {
      this.app.showToast('Could not locate that UI element to highlight.', 'warning');
      return false;
    }

    const ok = this.callbacks.highlightElementBriefly(selector, action.label, resolvedDialogId || undefined);
    if (!ok) {
      this.app.showToast(`UI element "${action.label}" is not currently visible.`, 'warning');
    }
    return ok;
  }

  private ensureToolDialogVisible(dialogId: string): void {
    if (this.app.isStackpanelDrawerCollapsed) {
      this.app.toggleStackpanelDrawer(false);
    }
    this.app.toggleDialog(dialogId, true);
    const dlg = this.app.getElement(dialogId);
    if (dlg) {
      if (dlg.classList.contains('minimized')) {
        this.app.toggleDialogMinimize(dlg, false);
      }
      this.app.bringDialogToFront(dlg);
    }
  }

  private pulseElementHighlight(el: HTMLElement): void {
    el.classList.remove('help-coach-prefill-pulse');
    void el.offsetWidth;
    el.classList.add('help-coach-prefill-pulse');
    window.setTimeout(() => {
      el.classList.remove('help-coach-prefill-pulse');
    }, 1600);
  }

  /* =========================================================================
     UI CONSTRUCTION & RENDERING
     ========================================================================= */

  private createCoachAppElement(): HTMLElement {
    const root = document.createElement('div');
    root.id = 'helpCoachApp';
    root.className = 'help-coach-app';

    root.innerHTML = `
      <div class="help-coach-status-bar">
        <div class="help-coach-status-left">
          <span class="help-coach-status-dot" id="helpCoachProviderDot" aria-hidden="true"></span>
          <span class="help-coach-status-text" id="helpCoachProviderText">Checking AI provider...</span>
        </div>
        <div class="help-coach-status-right">
          <label class="help-coach-ctx-toggle" title="Share live scene summary (mesh count, selected object, rig & animation state) with the AI Help Coach">
            <input type="checkbox" id="chkHelpCoachSceneContext" checked />
            <span id="helpCoachSceneSummary">Scene context</span>
          </label>
          <button type="button" class="tool-btn tool-btn-secondary tool-btn-sm" id="btnHelpCoachOpenSettings" title="Configure AI Provider in Settings">
            <i class="app-icon" data-lucide="settings"></i>
            <span>AI Settings</span>
          </button>
          <button type="button" class="tool-btn tool-btn-secondary tool-btn-sm" id="btnHelpCoachPinFloating" title="Pop out as a floating Help Coach window so you can follow steps alongside the 3D viewport">
            <i class="app-icon" data-lucide="pin"></i>
            <span>Float Coach</span>
          </button>
          <button type="button" class="tool-action-btn" id="btnHelpCoachClear" title="Clear conversation" aria-label="Clear conversation">
            <i class="app-icon" data-lucide="trash-2"></i>
          </button>
        </div>
      </div>

      <div class="help-coach-messages" id="helpCoachMessages" role="log" aria-live="polite" aria-relevant="additions text" aria-label="AI Help Coach conversation"></div>

      <div class="help-coach-composer">
        <prompt-area
          id="helpCoachPromptArea"
          history-id="help-coach"
          textarea-id="helpCoachInput"
          rows="2"
          submit-mode="enter"
          aria-label="Ask the AI Help Coach"
          placeholder="Ask how to build, edit, texture, rig, animate, or export something in Mesh Editor... (Enter to send, Shift+Enter for newline)"
        >
          <div data-prompt-slot="actions-right">
            <button type="button" class="tool-btn tool-btn-secondary tool-btn-sm" id="btnHelpCoachStop" style="display: none;" title="Stop AI response">
              <i class="app-icon" data-lucide="square"></i>
              <span>Stop</span>
            </button>
            <button type="button" class="tool-btn tool-btn-primary tool-btn-sm help-coach-send-btn" id="btnHelpCoachSend" title="Send question (Enter)">
              <i class="app-icon" data-lucide="send"></i>
              <span>Ask Coach</span>
            </button>
          </div>
        </prompt-area>
        <div class="help-coach-composer-actions">
          <span class="help-coach-composer-hint">Understands all 30 tools, workflows &amp; live scene state</span>
        </div>
      </div>
    `;

    return root;
  }

  private bindCoachAppEvents(): void {
    if (!this.coachAppEl) return;

    this.promptArea = PromptArea.fromElement(
      this.coachAppEl.querySelector<HTMLElement>('#helpCoachPromptArea'),
      {
        submitMode: 'enter',
        autoRecordHistory: false,
        onSubmit: () => {
          void this.sendQuestion();
        },
        onToast: (msg, type) => this.app.showToast(msg, type),
      }
    );

    const sendBtn = this.coachAppEl.querySelector<HTMLButtonElement>('#btnHelpCoachSend');
    const stopBtn = this.coachAppEl.querySelector<HTMLButtonElement>('#btnHelpCoachStop');
    const clearBtn = this.coachAppEl.querySelector<HTMLButtonElement>('#btnHelpCoachClear');
    const pinBtn = this.coachAppEl.querySelector<HTMLButtonElement>('#btnHelpCoachPinFloating');
    const settingsBtn = this.coachAppEl.querySelector<HTMLButtonElement>('#btnHelpCoachOpenSettings');
    const ctxChk = this.coachAppEl.querySelector<HTMLInputElement>('#chkHelpCoachSceneContext');
    const messagesEl = this.coachAppEl.querySelector<HTMLElement>('#helpCoachMessages');

    sendBtn?.addEventListener('click', () => {
      void this.sendQuestion();
    });

    stopBtn?.addEventListener('click', () => {
      this.abortInFlight();
    });

    clearBtn?.addEventListener('click', () => {
      this.clearConversation();
    });

    pinBtn?.addEventListener('click', () => {
      if (this.isFloatingOpen) {
        this.dockCoachInHelpModal();
      } else {
        this.openFloatingCoach();
      }
    });

    settingsBtn?.addEventListener('click', () => {
      this.executeAction({ type: 'open_modal', label: 'AI Settings', modalId: 'settings_ai' });
    });

    ctxChk?.addEventListener('change', () => {
      this.includeSceneContext = ctxChk.checked;
      this.renderStatusBar();
    });

    // Event delegation for starter chips, step checkboxes, copy prompt, and interactive action buttons
    messagesEl?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;

      const starterBtn = target.closest<HTMLButtonElement>('[data-coach-starter]');
      if (starterBtn) {
        const idx = Number(starterBtn.getAttribute('data-coach-starter'));
        const item = STARTER_QUESTIONS[idx];
        if (item) {
          void this.sendQuestion(item.prompt);
        }
        return;
      }

      const stepCheckBtn = target.closest<HTMLButtonElement>('[data-coach-step-toggle]');
      if (stepCheckBtn) {
        const msgId = stepCheckBtn.getAttribute('data-msg-id');
        const stepIdx = Number(stepCheckBtn.getAttribute('data-step-idx'));
        this.toggleStepCompleted(msgId, stepIdx);
        return;
      }

      const copyBtn = target.closest<HTMLButtonElement>('[data-coach-copy-prompt]');
      if (copyBtn) {
        const action = this.resolveMessageAction(
          copyBtn.getAttribute('data-msg-id'),
          copyBtn.getAttribute('data-step-idx'),
          Number(copyBtn.getAttribute('data-action-idx'))
        );
        if (action?.prompt) {
          this.copyToClipboard(action.prompt);
        }
        return;
      }

      const actionBtn = target.closest<HTMLButtonElement>('[data-coach-action-exec]');
      if (actionBtn) {
        const msgId = actionBtn.getAttribute('data-msg-id');
        const stepIdxAttr = actionBtn.getAttribute('data-step-idx');
        const actionIdx = Number(actionBtn.getAttribute('data-action-idx'));
        const autoRun = actionBtn.getAttribute('data-coach-auto-run') === '1';
        const action = this.resolveMessageAction(msgId, stepIdxAttr, actionIdx);
        if (action) {
          const ok = this.executeAction(action, { autoRun });
          if (ok && stepIdxAttr !== null && stepIdxAttr !== '' && msgId) {
            this.markStepCompleted(msgId, Number(stepIdxAttr), true);
          }
        }
      }
    });
  }

  private initFloatingCoachChrome(): void {
    const dialog = this.getFloatingDialog();
    if (!dialog) return;

    const closeBtn = dialog.querySelector<HTMLButtonElement>('#btnCloseHelpCoach');
    const collapseBtn = dialog.querySelector<HTMLButtonElement>('#btnCollapseHelpCoach');
    const dockBtn = dialog.querySelector<HTMLButtonElement>('#btnDockHelpCoach');
    const header = dialog.querySelector<HTMLElement>('#helpCoachFloatingHeader');

    closeBtn?.addEventListener('click', () => {
      this.closeFloatingCoach();
    });

    collapseBtn?.addEventListener('click', () => {
      this.setFloatingCollapsed(!this.isFloatingCollapsed);
    });

    dockBtn?.addEventListener('click', () => {
      this.dockCoachInHelpModal();
    });

    if (header) {
      let dragging = false;
      let startX = 0;
      let startY = 0;
      let startLeft = 0;
      let startTop = 0;

      const onPointerDown = (e: PointerEvent) => {
        if ((e.target as HTMLElement).closest('button, input, textarea, a')) return;
        dragging = true;
        const rect = dialog.getBoundingClientRect();
        startX = e.clientX;
        startY = e.clientY;
        startLeft = rect.left;
        startTop = rect.top;
        dialog.style.right = 'auto';
        dialog.style.bottom = 'auto';
        dialog.style.left = `${Math.round(startLeft)}px`;
        dialog.style.top = `${Math.round(startTop)}px`;
        dialog.classList.add('is-dragging');
        this.hasCustomFloatingPos = true;
        e.preventDefault();
      };

      const onPointerMove = (e: PointerEvent) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        const vw = window.innerWidth || 1280;
        const vh = window.innerHeight || 800;
        const w = dialog.offsetWidth || 400;
        const h = dialog.offsetHeight || 80;
        const nextLeft = Math.max(8, Math.min(vw - Math.min(w, vw - 16) - 8, startLeft + dx));
        const nextTop = Math.max(48, Math.min(vh - Math.min(h, 80) - 8, startTop + dy));
        dialog.style.left = `${Math.round(nextLeft)}px`;
        dialog.style.top = `${Math.round(nextTop)}px`;
      };

      const onPointerUp = () => {
        if (!dragging) return;
        dragging = false;
        dialog.classList.remove('is-dragging');
      };

      header.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);

      this.floatingDragCleanup = () => {
        header.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
      };
    }
  }

  private setFloatingCollapsed(collapsed: boolean): void {
    this.isFloatingCollapsed = collapsed;
    const dialog = this.getFloatingDialog();
    if (!dialog) return;
    dialog.classList.toggle('is-collapsed', collapsed);
    const collapseBtn = dialog.querySelector<HTMLButtonElement>('#btnCollapseHelpCoach');
    if (collapseBtn) {
      collapseBtn.title = collapsed ? 'Expand Help Coach' : 'Minimize Help Coach';
      collapseBtn.setAttribute('aria-label', collapsed ? 'Expand Help Coach' : 'Minimize Help Coach');
      collapseBtn.innerHTML = `<i class="app-icon" data-lucide="${collapsed ? 'maximize-2' : 'minimize-2'}"></i>`;
      this.app.refreshIcons(collapseBtn);
    }
  }

  private syncPinButtons(): void {
    const pinBtn = this.coachAppEl?.querySelector<HTMLButtonElement>('#btnHelpCoachPinFloating');
    if (pinBtn) {
      pinBtn.style.display = this.isFloatingOpen ? 'none' : '';
    }
  }

  private renderStatusBar(): void {
    if (!this.coachAppEl) return;
    const ctx = this.getLiveSceneContext();

    const dot = this.coachAppEl.querySelector<HTMLElement>('#helpCoachProviderDot');
    const text = this.coachAppEl.querySelector<HTMLElement>('#helpCoachProviderText');
    const sceneSpan = this.coachAppEl.querySelector<HTMLElement>('#helpCoachSceneSummary');
    const settingsBtn = this.coachAppEl.querySelector<HTMLButtonElement>('#btnHelpCoachOpenSettings');

    if (dot) {
      dot.classList.toggle('is-ready', ctx.isAIConfigured);
      dot.classList.toggle('is-offline', !ctx.isAIConfigured);
    }
    if (text) {
      text.textContent = ctx.isAIConfigured
        ? `AI Coach Ready (${this.truncate(ctx.aiModelLabel, 28)})`
        : 'Offline Mode • Local Guide Search';
    }
    if (settingsBtn) {
      settingsBtn.style.display = ctx.isAIConfigured ? 'none' : '';
    }
    if (sceneSpan) {
      if (!this.includeSceneContext) {
        sceneSpan.textContent = 'Scene context off';
      } else if (ctx.selectedMeshName) {
        sceneSpan.textContent = `${ctx.meshCount} mesh${ctx.meshCount === 1 ? '' : 'es'} • Selected: ${this.truncate(
          ctx.selectedMeshName,
          18
        )}`;
      } else {
        sceneSpan.textContent = `Scene: ${ctx.meshCount} mesh${ctx.meshCount === 1 ? '' : 'es'}`;
      }
    }
  }

  private setGeneratingState(busy: boolean): void {
    this.isGenerating = busy;
    if (!this.coachAppEl) return;
    const sendBtn = this.coachAppEl.querySelector<HTMLButtonElement>('#btnHelpCoachSend');
    const stopBtn = this.coachAppEl.querySelector<HTMLButtonElement>('#btnHelpCoachStop');
    if (sendBtn) {
      sendBtn.disabled = busy;
      sendBtn.style.display = busy ? 'none' : '';
    }
    if (stopBtn) {
      stopBtn.style.display = busy ? '' : 'none';
    }
    this.renderMessages();
  }

  private renderMessages(): void {
    if (!this.coachAppEl) return;
    const container = this.coachAppEl.querySelector<HTMLElement>('#helpCoachMessages');
    if (!container) return;

    if (this.messages.length === 0 && !this.isGenerating) {
      const ctx = this.getLiveSceneContext();
      const offlineNote = !ctx.isAIConfigured
        ? `<div class="help-coach-offline-callout">
             <i class="app-icon" data-lucide="info"></i>
             <span>No AI provider is configured yet. You can still ask questions for instant local tool &amp; workflow matches, or configure an LLM in <strong>AI Settings</strong> for custom step-by-step flows and tailored prompts.</span>
           </div>`
        : '';

      container.innerHTML = `
        <div class="help-coach-empty">
          <div class="help-coach-empty-hero">
            <span class="help-coach-empty-icon"><i class="app-icon" data-lucide="sparkles"></i></span>
            <div>
              <h4>Ask the Mesh Editor AI Help Coach</h4>
              <p>Describe what you want to create, fix, texture, rig, animate, or optimize. I know all 30 tools, can build interactive multi-step flows, highlight UI controls, and insert ready-to-run prompts directly into the right tool.</p>
            </div>
          </div>
          ${offlineNote}
          <div class="help-coach-starters-label">Try asking:</div>
          <div class="help-coach-starters">
            ${STARTER_QUESTIONS.map(
              (item, idx) => `
              <button type="button" class="help-coach-starter-chip" data-coach-starter="${idx}">
                <i class="app-icon" data-lucide="arrow-right"></i>
                <span>${this.escapeHtml(item.label)}</span>
              </button>
            `
            ).join('')}
          </div>
        </div>
      `;
      this.app.refreshIcons(container);
      return;
    }

    const htmlParts = this.messages.map((msg) => this.renderMessageHtml(msg));
    if (this.isGenerating) {
      htmlParts.push(`
        <div class="help-coach-msg help-coach-msg-assistant help-coach-msg-thinking">
          <div class="help-coach-msg-head">
            <span class="help-coach-avatar"><i class="app-icon" data-lucide="bot"></i></span>
            <span>AI Help Coach</span>
          </div>
          <div class="help-coach-thinking-row">
            <i class="app-icon help-coach-spin" data-lucide="loader-2"></i>
            <span>Analyzing tools, workflows, and your scene to build an interactive plan...</span>
          </div>
        </div>
      `);
    }

    container.innerHTML = htmlParts.join('');
    this.app.refreshIcons(container);
    container.scrollTop = container.scrollHeight;
  }

  private renderMessageHtml(msg: HelpCoachMessage): string {
    if (msg.role === 'user') {
      return `
        <div class="help-coach-msg help-coach-msg-user">
          <div class="help-coach-user-bubble">${this.escapeHtml(msg.text || '')}</div>
        </div>
      `;
    }

    const reply = msg.reply || { summary: msg.text || '' };
    const badgeHtml = msg.isOfflineFallback
      ? '<span class="help-coach-mode-pill">Local Match</span>'
      : msg.isError
      ? '<span class="help-coach-mode-pill is-warn">Fallback</span>'
      : '';

    const stepsHtml =
      reply.steps && reply.steps.length > 0
        ? `
          <ol class="help-coach-steps">
            ${reply.steps
              .map((step, sIdx) => {
                const stepActionsHtml =
                  step.actions && step.actions.length > 0
                    ? this.renderActionsBlock(step.actions, msg.id, String(sIdx))
                    : '';
                return `
                  <li class="help-coach-step${step.completed ? ' is-done' : ''}">
                    <div class="help-coach-step-head">
                      <button
                        type="button"
                        class="help-coach-step-check"
                        data-coach-step-toggle="1"
                        data-msg-id="${this.escapeHtml(msg.id)}"
                        data-step-idx="${sIdx}"
                        aria-pressed="${step.completed ? 'true' : 'false'}"
                        title="${step.completed ? 'Mark step incomplete' : 'Mark step complete'}"
                      >
                        <i class="app-icon" data-lucide="${step.completed ? 'check-circle-2' : 'circle'}"></i>
                      </button>
                      <div class="help-coach-step-copy">
                        <div class="help-coach-step-title">${sIdx + 1}. ${this.escapeHtml(step.title)}</div>
                        ${
                          step.detail
                            ? `<div class="help-coach-step-detail">${this.formatInlineMarkdown(step.detail)}</div>`
                            : ''
                        }
                      </div>
                    </div>
                    ${stepActionsHtml}
                  </li>
                `;
              })
              .join('')}
          </ol>
        `
        : '';

    const standaloneActionsHtml =
      reply.actions && reply.actions.length > 0 ? this.renderActionsBlock(reply.actions, msg.id, '') : '';

    const tipsHtml =
      reply.tips && reply.tips.length > 0
        ? `
          <div class="help-coach-tips">
            ${reply.tips
              .map(
                (tip) => `
                <div class="help-coach-tip-item">
                  <i class="app-icon" data-lucide="lightbulb"></i>
                  <span>${this.formatInlineMarkdown(tip)}</span>
                </div>
              `
              )
              .join('')}
          </div>
        `
        : '';

    return `
      <div class="help-coach-msg help-coach-msg-assistant">
        <div class="help-coach-msg-head">
          <span class="help-coach-avatar"><i class="app-icon" data-lucide="sparkles"></i></span>
          <span>AI Help Coach</span>
          ${badgeHtml}
        </div>
        <div class="help-coach-summary">${this.formatInlineMarkdown(reply.summary)}</div>
        ${stepsHtml}
        ${standaloneActionsHtml}
        ${tipsHtml}
      </div>
    `;
  }

  private renderActionsBlock(actions: HelpCoachAction[], msgId: string, stepIdx: string): string {
    const promptCards: string[] = [];
    const buttonChips: string[] = [];

    actions.forEach((action, aIdx) => {
      if (action.type === 'prefill_prompt' && action.prompt) {
        const target = action.dialogId ? PROMPT_TARGET_BY_DIALOG_ID.get(action.dialogId) : undefined;
        const targetLabel = target?.label || action.label || 'Tool';
        const canRun = Boolean(action.allowRun !== false && target?.runButtonId);
        const runLabel = target?.runLabel || 'Insert & Run';
        const secondaryHtml = action.secondaryText
          ? `<div class="help-coach-prompt-secondary"><strong>Items:</strong> ${this.escapeHtml(
              action.secondaryText
            )}</div>`
          : '';

        promptCards.push(`
          <div class="help-coach-prompt-card">
            <div class="help-coach-prompt-head">
              <span class="help-coach-prompt-target">
                <i class="app-icon" data-lucide="wand-2"></i>
                <span>${this.escapeHtml(targetLabel)}</span>
              </span>
              <button
                type="button"
                class="tool-btn tool-btn-secondary tool-btn-sm"
                data-coach-copy-prompt="1"
                data-msg-id="${this.escapeHtml(msgId)}"
                data-step-idx="${this.escapeHtml(stepIdx)}"
                data-action-idx="${aIdx}"
                title="Copy prompt to clipboard"
              >
                <i class="app-icon" data-lucide="copy"></i>
                <span>Copy</span>
              </button>
            </div>
            <div class="help-coach-prompt-body">${this.escapeHtml(action.prompt)}</div>
            ${secondaryHtml}
            <div class="help-coach-prompt-actions">
              <button
                type="button"
                class="tool-btn tool-btn-secondary tool-btn-sm"
                data-coach-action-exec="1"
                data-coach-auto-run="0"
                data-msg-id="${this.escapeHtml(msgId)}"
                data-step-idx="${this.escapeHtml(stepIdx)}"
                data-action-idx="${aIdx}"
              >
                <i class="app-icon" data-lucide="clipboard-paste"></i>
                <span>Insert Prompt</span>
              </button>
              ${
                canRun
                  ? `
                <button
                  type="button"
                  class="tool-btn tool-btn-primary tool-btn-sm help-coach-run-btn"
                  data-coach-action-exec="1"
                  data-coach-auto-run="1"
                  data-msg-id="${this.escapeHtml(msgId)}"
                  data-step-idx="${this.escapeHtml(stepIdx)}"
                  data-action-idx="${aIdx}"
                >
                  <i class="app-icon" data-lucide="play"></i>
                  <span>${this.escapeHtml(runLabel)}</span>
                </button>
              `
                  : ''
              }
            </div>
          </div>
        `);
      } else {
        const icon =
          action.type === 'highlight_ui'
            ? 'crosshair'
            : action.type === 'open_modal'
            ? action.modalId === 'settings_ai' || action.modalId === 'settings_editing'
              ? 'settings'
              : action.modalId === 'export'
              ? 'download'
              : action.modalId === 'guided_tour'
              ? 'compass'
              : 'app-window'
            : action.type === 'jump_help_topic'
            ? 'book-open'
            : 'wrench';

        buttonChips.push(`
          <button
            type="button"
            class="tool-btn tool-btn-secondary tool-btn-sm help-coach-action-chip"
            data-coach-action-exec="1"
            data-coach-auto-run="0"
            data-msg-id="${this.escapeHtml(msgId)}"
            data-step-idx="${this.escapeHtml(stepIdx)}"
            data-action-idx="${aIdx}"
          >
            <i class="app-icon" data-lucide="${icon}"></i>
            <span>${this.escapeHtml(action.label)}</span>
          </button>
        `);
      }
    });

    return `
      <div class="help-coach-actions-wrap">
        ${promptCards.join('')}
        ${buttonChips.length > 0 ? `<div class="help-coach-action-chips">${buttonChips.join('')}</div>` : ''}
      </div>
    `;
  }

  /* =========================================================================
     HELPERS: SANITIZATION, FLOATING DIALOG, STEP STATE
     ========================================================================= */

  private buildChatHistoryForLLM(
    systemPrompt: string
  ): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> {
    const history: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: systemPrompt },
    ];

    // Include up to the last 8 messages so multi-turn follow-ups preserve full context
    const recent = this.messages.slice(-8);
    for (const msg of recent) {
      if (msg.role === 'user' && msg.text) {
        history.push({ role: 'user', content: msg.text });
      } else if (msg.role === 'assistant' && msg.reply) {
        history.push({
          role: 'assistant',
          content: JSON.stringify(msg.reply),
        });
      }
    }
    return history;
  }

  private sanitizeActions(raw: unknown): HelpCoachAction[] {
    if (!Array.isArray(raw)) return [];
    const results: HelpCoachAction[] = [];

    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, any>;
      const type = rec.type as HelpCoachActionType;
      const label = typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : '';

      if (type === 'open_tool') {
        const dialogId = this.resolveValidDialogId(rec.dialogId || rec.toolName || rec.tool);
        if (!dialogId) continue;
        const tool = this.app.getToolByDialogId(dialogId);
        results.push({
          type: 'open_tool',
          label: label || `Open ${tool?.menuLabel || tool?.name || dialogId}`,
          dialogId,
        });
      } else if (type === 'prefill_prompt') {
        const dialogId = this.resolveValidDialogId(rec.dialogId || rec.toolName || rec.tool);
        const prompt = typeof rec.prompt === 'string' ? rec.prompt.trim() : '';
        if (!dialogId || !prompt) continue;
        const target = PROMPT_TARGET_BY_DIALOG_ID.get(dialogId);
        if (!target) {
          // If tool isn't promptable, degrade cleanly to open_tool
          const tool = this.app.getToolByDialogId(dialogId);
          results.push({
            type: 'open_tool',
            label: label || `Open ${tool?.menuLabel || dialogId}`,
            dialogId,
          });
          continue;
        }
        results.push({
          type: 'prefill_prompt',
          label: label || target.label,
          dialogId,
          prompt,
          secondaryText: typeof rec.secondaryText === 'string' ? rec.secondaryText.trim() : undefined,
          mode: typeof rec.mode === 'string' ? rec.mode.trim().toLowerCase() : undefined,
          allowRun: rec.allowRun !== false,
        });
      } else if (type === 'open_modal') {
        const modalId = rec.modalId as HelpCoachModalId;
        if (!VALID_MODAL_IDS.has(modalId)) continue;
        results.push({
          type: 'open_modal',
          label: label || this.defaultModalLabel(modalId),
          modalId,
        });
      } else if (type === 'highlight_ui') {
        const dialogId = rec.dialogId ? this.resolveValidDialogId(rec.dialogId) || undefined : undefined;
        const rawSel = typeof rec.selector === 'string' ? rec.selector.trim() : '';
        const selector = this.isSafeSpotlightSelector(rawSel) ? rawSel : dialogId ? `#${dialogId}` : undefined;
        if (!selector) continue;
        results.push({
          type: 'highlight_ui',
          label: label || `Show ${SAFE_UI_SELECTORS.get(selector) || 'in UI'}`,
          selector,
          dialogId,
        });
      } else if (type === 'jump_help_topic') {
        const topicId = rec.topicId as HelpTopicId;
        if (!HELP_ASSISTANT_TOPICS.some((t) => t.id === topicId)) continue;
        results.push({
          type: 'jump_help_topic',
          label: label || 'Open Guide',
          topicId,
        });
      }
    }

    return results;
  }

  private resolveValidDialogId(raw?: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const cleaned = raw.trim().replace(/^#/, '');
    if (!cleaned) return null;

    const directTool = this.app.getToolByDialogId(cleaned);
    if (directTool?.dialogId) return directTool.dialogId;

    const byName = this.app.getToolByName(cleaned);
    if (byName?.dialogId) return byName.dialogId;

    const byPromptTarget = PROMPT_TARGET_BY_TOOL_NAME.get(cleaned) || PROMPT_TARGET_BY_DIALOG_ID.get(cleaned);
    if (byPromptTarget) return byPromptTarget.dialogId;

    const byLabel = this.findToolByLabelOrName(cleaned);
    return byLabel?.dialogId || null;
  }

  private findToolByLabelOrName(raw: string): ToolInterface | undefined {
    const q = raw.trim().toLowerCase();
    if (!q) return undefined;
    return this.app.editorTools.find((t) => {
      const label = (t.menuLabel || '').toLowerCase();
      const name = (t.name || '').toLowerCase();
      return label === q || name === q || label.includes(q) || q.includes(label);
    });
  }

  private isSafeSpotlightSelector(selector?: string): boolean {
    if (!selector) return false;
    const s = selector.trim();
    if (SAFE_UI_SELECTORS.has(s)) return true;
    if (HELP_TOUR_STEPS.some((step) => step.targetSelector === s || step.fallbackSelector === s)) return true;
    if (s.startsWith('#dialog-')) {
      return Boolean(this.resolveValidDialogId(s));
    }
    return false;
  }

  private defaultModalLabel(modalId: HelpCoachModalId): string {
    switch (modalId) {
      case 'settings_ai':
        return 'Open AI Settings';
      case 'settings_editing':
        return 'Open Editing Settings';
      case 'export':
        return 'Open Export Dialog';
      case 'optimize':
        return 'Open Optimize Model';
      case 'open_file':
        return 'Open 3D File';
      case 'import_file':
        return 'Import 3D File';
      case 'prompt_guide':
        return 'Open Prompt Guide';
      case 'guided_tour':
        return 'Start Guided Tour';
    }
  }

  private extractJsonCandidate(text: string): string | null {
    const fencedMatch = text.match(/```(?:json|help-coach-actions)?\s*([\s\S]*?)```/i);
    if (fencedMatch && fencedMatch[1]) {
      return fencedMatch[1].trim();
    }
    const firstBrace = text.indexOf('{');
    const lastBrace = text.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return text.slice(firstBrace, lastBrace + 1).trim();
    }
    return null;
  }

  private resolveMessageAction(
    msgId: string | null,
    stepIdxAttr: string | null,
    actionIdx: number
  ): HelpCoachAction | null {
    if (!msgId || !Number.isFinite(actionIdx)) return null;
    const msg = this.messages.find((m) => m.id === msgId);
    if (!msg?.reply) return null;
    if (stepIdxAttr !== null && stepIdxAttr !== '') {
      const step = msg.reply.steps?.[Number(stepIdxAttr)];
      return step?.actions?.[actionIdx] || null;
    }
    return msg.reply.actions?.[actionIdx] || null;
  }

  private toggleStepCompleted(msgId: string | null, stepIdx: number): void {
    if (!msgId || !Number.isFinite(stepIdx)) return;
    const msg = this.messages.find((m) => m.id === msgId);
    const step = msg?.reply?.steps?.[stepIdx];
    if (!step) return;
    step.completed = !step.completed;
    this.renderMessages();
  }

  private markStepCompleted(msgId: string, stepIdx: number, completed: boolean): void {
    const msg = this.messages.find((m) => m.id === msgId);
    const step = msg?.reply?.steps?.[stepIdx];
    if (!step || step.completed === completed) return;
    step.completed = completed;
    this.renderMessages();
  }

  private copyToClipboard(text: string): void {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => this.app.showToast('Copied prompt to clipboard.', 'success'))
        .catch(() => this.app.showToast('Could not copy to clipboard.', 'warning'));
    } else {
      this.app.showToast('Clipboard API is not available in this browser.', 'warning');
    }
  }

  private getFloatingDialog(): HTMLElement | null {
    return this.app.getElement('helpCoachDialog') || document.getElementById('helpCoachDialog');
  }

  private showFloatingDialogElement(dialog: HTMLElement): void {
    if (typeof (dialog as any).showPopover === 'function') {
      try {
        if (!dialog.matches(':popover-open')) {
          (dialog as any).showPopover();
        }
      } catch {
        dialog.classList.add('is-open');
        dialog.setAttribute('open', '');
      }
    } else {
      dialog.classList.add('is-open');
      dialog.setAttribute('open', '');
    }
  }

  private hideFloatingDialogElement(dialog: HTMLElement): void {
    if (typeof (dialog as any).hidePopover === 'function') {
      try {
        if (dialog.matches(':popover-open')) {
          (dialog as any).hidePopover();
        }
      } catch {
        // Ignore
      }
    }
    dialog.classList.remove('is-open');
    dialog.removeAttribute('open');
  }

  private positionFloatingCoachDefault(dialog: HTMLElement): void {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const width = Math.min(410, vw - 24);
    const height = Math.min(540, vh - 86);
    // Avoid overlapping the right 340px dock/stackpanel sidebar when there is room
    const rightReserve = vw >= 980 ? 372 : 16;
    const left = Math.max(16, vw - width - rightReserve);
    const top = Math.max(54, vh - height - 18);

    dialog.style.left = `${Math.round(left)}px`;
    dialog.style.top = `${Math.round(top)}px`;
    dialog.style.right = 'auto';
    dialog.style.bottom = 'auto';
  }

  private clampFloatingCoachToViewport(dialog: HTMLElement): void {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const rect = dialog.getBoundingClientRect();
    const w = rect.width || 400;
    const h = rect.height || 120;
    const left = Math.max(8, Math.min(vw - Math.min(w, vw - 16) - 8, rect.left));
    const top = Math.max(48, Math.min(vh - Math.min(h, 80) - 8, rect.top));
    dialog.style.left = `${Math.round(left)}px`;
    dialog.style.top = `${Math.round(top)}px`;
  }

  private queryEl<T extends HTMLElement = HTMLElement>(selector: string): T | null {
    return (
      (this.app.rootContainer?.querySelector<T>(selector) as T | null) ||
      (typeof document !== 'undefined' ? document.querySelector<T>(selector) : null)
    );
  }

  private tokenizeQuery(query: string): string[] {
    const stopwords = new Set([
      'the',
      'and',
      'for',
      'with',
      'how',
      'can',
      'what',
      'want',
      'this',
      'that',
      'from',
      'into',
      'your',
      'wie',
      'kann',
      'ich',
      'und',
      'mit',
      'der',
      'die',
      'das',
      'ein',
      'eine',
      'einen',
      'für',
      'oder',
      'auf',
      'mein',
      'meine',
    ]);
    return query
      .toLowerCase()
      .replace(/[^a-z0-9äöüß+#-]+/gi, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !stopwords.has(t));
  }

  private stripHtml(html: string): string {
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  private truncate(str: string, maxLen: number): string {
    return str.length > maxLen ? `${str.slice(0, maxLen - 1)}…` : str;
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private formatInlineMarkdown(raw: string): string {
    const escaped = this.escapeHtml(raw || '');
    return escaped
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code class="help-coach-inline-code">$1</code>')
      .replace(/\n/g, '<br>');
  }

  private nextMessageId(): string {
    this.messageCounter += 1;
    return `hc-msg-${this.messageCounter}`;
  }
}
