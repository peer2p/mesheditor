import { AbstractMesh, Material, Mesh, MultiMaterial, PBRMaterial, StandardMaterial, Texture, TransformNode } from '@babylonjs/core';
import { AbstractEditorTool } from './AbstractEditorTool';
import { PromptArea } from '../../components/PromptArea';
import type { SceneMaterialInfo } from '../../types';
import {
  AI_MATERIAL_QUICK_PROMPTS,
  AIMaterialMode,
  applyAIMaterialSpec,
  buildAIMaterialSystemPrompt,
  capturePbrMaterialSnapshot,
  convertStandardToPbrMaterial,
  hasProceduralMaterialRecipe,
  inspectMaterialForAI,
  parseAIMaterialResponse,
  rerollProceduralMaterialSeed,
  restorePbrMaterialSnapshot,
} from '../../materials/AIMaterialAssistant';

export type MaterialPanelTab = 'active' | 'library' | 'textures' | 'ai';

const MATERIAL_TAB_ORDER: MaterialPanelTab[] = ['active', 'library', 'textures', 'ai'];

/**
 * Material & Texture Tool.
 * Four-tab interface (Active, Library, Textures, AI Assist) for configuring PBR material
 * properties, active textures, UV projections, scene material management with independent-UV
 * cloning, embedded textures/atlases, and AI-assisted PBR material generation & editing.
 */
export class MaterialEditorTool extends AbstractEditorTool {
  public readonly name = 'material_uv';
  public readonly dialogId = 'dialog-material';
  public readonly triggerButtonId = 'btnToggleMaterialPanel';
  public readonly menuId = 'menuTools';
  public readonly menuLabel = 'Material';
  public readonly category = 'Materials';
  public readonly icon = 'palette';
  public readonly order = 10;
  public readonly defaultOpen = true;
  public readonly description =
    'Configure material properties, active textures, UV projections, scene material library with independent-UV cloning, embedded textures, and AI material generation.';

  public readonly helpText = `
<h4><i class="app-icon" data-lucide="info"></i> Overview</h4>
<p>The <strong>Material</strong> panel is organized into four focused tabs with a persistent selection bar at the top showing the currently selected mesh and active material:</p>
<ul>
  <li><strong>Active:</strong> Inspect and edit the selected mesh's active material, swap or clone materials, manage <strong>Active Textures</strong>, and tweak <strong>Material Properties</strong>, <strong>UV Mapping &amp; Texture</strong>, and <strong>Bump &amp; Normal Map</strong>.</li>
  <li><strong>Library:</strong> Browse all materials in the scene (including unused and AI-generated materials), assign them to selected meshes, <strong>Clone &amp; Apply</strong> for independent per-mesh UV scaling/tiling, duplicate, or delete materials.</li>
  <li><strong>Textures:</strong> Manage embedded image textures and Texture Atlases with full-height gallery browsing and Atlas Tile Picker.</li>
  <li><strong>AI Assist:</strong> Generate new materials (even without a mesh selected — saved directly to the <strong>Library</strong>) or modify the active material with natural-language prompts.</li>
</ul>
<p><em>Technical note:</em> All materials created in this editor use Physically Based Rendering (PBR) metallic-roughness workflows under the hood for realistic lighting, reflections, and seamless glTF/GLB export.</p>

<h4><i class="app-icon" data-lucide="copy"></i> Cloning Materials for Independent UVs</h4>
<ul>
  <li>In Babylon.js, texture tiling (<code>uScale</code>, <code>vScale</code>), offsets, and rotation are stored per material texture instance.</li>
  <li>When multiple meshes share a material, a <strong>Shared</strong> badge appears in the header bar. Click <strong>Clone</strong> in the <em>Active</em> tab or <strong>Clone &amp; Apply</strong> in the <em>Library</em> tab to create an independent copy with its own texture UV controls while reusing GPU image data.</li>
</ul>

<h4><i class="app-icon" data-lucide="sparkles"></i> AI Material Assistant</h4>
<ul>
  <li><strong>Create New (Mesh Optional):</strong> Prompt brand-new materials with optional procedural maps and weathering overlays. With a mesh selected, toggle <em>Assign to selected mesh</em> to assign immediately or uncheck to build a reusable palette in the <strong>Library</strong>.</li>
  <li><strong>Modify Current:</strong> Applies targeted edits to the selected mesh's active material while preserving unchanged properties and existing textures.</li>
  <li><strong>Variation:</strong> Instantly re-rolls the procedural pattern seed for materials created with procedural maps — no AI call required.</li>
  <li><strong>Undo / Redo:</strong> Every material creation, assignment, clone, deletion, AI edit, or seed variation supports <code>Ctrl/Cmd + Z</code>.</li>
</ul>
`.trim();

  private boundDialog: HTMLElement | null = null;
  private promptArea: PromptArea | null = null;
  private activeTab: MaterialPanelTab = 'active';
  private mode: AIMaterialMode = 'modify';
  private isGenerating = false;
  private abortController: AbortController | null = null;
  private libraryFilterQuery = '';
  private lastAssignSelectSignature = '';

  public onOpen(app: any): void {
    this.ensureBound(app);
    this.syncAllUI(app);
    app.renderActiveMaterialTextures?.();
    app.renderEmbeddedTextures?.();
  }

  public onMaximize(app: any): void {
    this.ensureBound(app);
    this.syncAllUI(app);
    app.renderActiveMaterialTextures?.();
    app.renderEmbeddedTextures?.();
  }

  public onUpdateUI(app: any): void {
    this.ensureBound(app);
    this.syncAllUI(app);
  }

  public onClose(app?: any): void {
    this.abortController?.abort();
    this.abortController = null;
    this.isGenerating = false;
    if (app) {
      this.setBusyState(app, false);
    }
  }

  public setActiveTab(app: any, tab: MaterialPanelTab, focusTab = false): void {
    if (!MATERIAL_TAB_ORDER.includes(tab)) return;
    this.activeTab = tab;

    const tabIds: Record<MaterialPanelTab, string> = {
      active: 'matTabActive',
      library: 'matTabLibrary',
      textures: 'matTabTextures',
      ai: 'matTabAI',
    };
    const paneIds: Record<MaterialPanelTab, string> = {
      active: 'matPaneActive',
      library: 'matPaneLibrary',
      textures: 'matPaneTextures',
      ai: 'matPaneAI',
    };

    for (const key of MATERIAL_TAB_ORDER) {
      const btn = this.getEl<HTMLButtonElement>(app, tabIds[key]);
      const pane = this.getEl<HTMLElement>(app, paneIds[key]);
      const isSelected = key === tab;

      if (btn) {
        btn.setAttribute('aria-selected', String(isSelected));
        btn.tabIndex = isSelected ? 0 : -1;
        if (isSelected && focusTab) {
          btn.focus();
        }
      }
      if (pane) {
        pane.hidden = !isSelected;
      }
    }

    const body = this.getEl<HTMLElement>(app, 'materialDialogBody');
    if (body) {
      body.scrollTop = 0;
    }

    if (tab === 'library') {
      this.renderMaterialLibrary(app);
    } else if (tab === 'textures') {
      app.renderEmbeddedTextures?.();
    } else if (tab === 'active') {
      app.renderActiveMaterialTextures?.();
    } else if (tab === 'ai') {
      this.syncAIMaterialUI(app);
    }
  }

  private getTargetMeshes(app: any): Mesh[] {
    const service = app?.service;
    if (!service) return [];
    if (typeof service.getTargetMeshesForMaterial === 'function') {
      return service.getTargetMeshesForMaterial();
    }
    if (service.selectedMesh && !service.selectedMesh.isDisposed?.()) {
      return [service.selectedMesh as Mesh];
    }
    const nodes: TransformNode[] = Array.isArray(service.selectedNodes) ? service.selectedNodes : [];
    const meshes: Mesh[] = [];
    const seen = new Set<AbstractMesh>();
    for (const node of nodes) {
      if (!node || node.isDisposed?.()) continue;
      if (node instanceof Mesh && !seen.has(node)) {
        seen.add(node);
        meshes.push(node);
      } else if (typeof (node as any).getChildMeshes === 'function') {
        for (const child of (node as any).getChildMeshes(false)) {
          if (child instanceof Mesh && !child.isDisposed?.() && !seen.has(child)) {
            seen.add(child);
            meshes.push(child);
          }
        }
      }
    }
    return meshes;
  }

  private getEl<T extends HTMLElement = HTMLElement>(app: any, id: string): T | null {
    if (typeof app?.getElement === 'function') {
      const found = app.getElement(id) as T | null;
      if (found) return found;
    }
    if (typeof document !== 'undefined') {
      return document.getElementById(id) as T | null;
    }
    return null;
  }

  private ensureBound(app: any): void {
    const dialog = this.getEl<HTMLElement>(app, this.dialogId);
    if (!dialog || this.boundDialog === dialog) return;
    this.boundDialog = dialog;
    this.lastAssignSelectSignature = '';

    // 1. Tab bar click & keyboard navigation (selection follows focus per WAI-ARIA tabs)
    const tabsBar = this.getEl<HTMLElement>(app, 'materialTabsBar');
    if (tabsBar) {
      const tabButtons = Array.from(tabsBar.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
      for (const btn of tabButtons) {
        const tabKey = btn.dataset.matTab as MaterialPanelTab | undefined;
        if (!tabKey) continue;
        btn.addEventListener('click', () => {
          this.setActiveTab(app, tabKey, false);
        });
      }

      tabsBar.addEventListener('keydown', (e: KeyboardEvent) => {
        const currentIndex = MATERIAL_TAB_ORDER.indexOf(this.activeTab);
        let nextIndex = -1;
        if (e.key === 'ArrowRight') {
          nextIndex = (currentIndex + 1) % MATERIAL_TAB_ORDER.length;
        } else if (e.key === 'ArrowLeft') {
          nextIndex = (currentIndex - 1 + MATERIAL_TAB_ORDER.length) % MATERIAL_TAB_ORDER.length;
        } else if (e.key === 'Home') {
          nextIndex = 0;
        } else if (e.key === 'End') {
          nextIndex = MATERIAL_TAB_ORDER.length - 1;
        }
        if (nextIndex >= 0) {
          e.preventDefault();
          this.setActiveTab(app, MATERIAL_TAB_ORDER[nextIndex], true);
        }
      });
    }

    // 2. Empty-state & Active toolbar shortcuts
    this.getEl<HTMLButtonElement>(app, 'btnEmptyOpenLibrary')?.addEventListener('click', () => {
      this.setActiveTab(app, 'library');
    });
    this.getEl<HTMLButtonElement>(app, 'btnEmptyOpenAI')?.addEventListener('click', () => {
      this.setMode(app, 'create');
      this.setActiveTab(app, 'ai');
      this.getEl<HTMLTextAreaElement>(app, 'aiMaterialPromptInput')?.focus();
    });

    const assignSelect = this.getEl<HTMLSelectElement>(app, 'activeMaterialAssignSelect');
    assignSelect?.addEventListener('change', () => {
      const val = assignSelect.value;
      if (!val) return;
      const uniqueId = Number(val);
      const mat = app?.service?.getMaterialByUniqueId?.(uniqueId);
      if (mat) {
        app.service.assignMaterialToSelected?.(mat);
      }
    });

    this.getEl<HTMLButtonElement>(app, 'btnActiveMaterialClone')?.addEventListener('click', () => {
      const mat = app?.service?.getSelectedMaterial?.();
      if (!mat) {
        app?.showToast?.('Select a mesh with an active material to clone.', 'warning');
        return;
      }
      app.service.cloneMaterial?.(mat, { assignToSelected: true });
    });

    const createForSelected = () => {
      app?.service?.createNewMaterialForSelected?.();
    };
    this.getEl<HTMLButtonElement>(app, 'btnActiveMaterialNew')?.addEventListener('click', createForSelected);
    this.getEl<HTMLButtonElement>(app, 'btnNoMatCreatePbr')?.addEventListener('click', createForSelected);

    this.getEl<HTMLButtonElement>(app, 'btnActiveMaterialEditPbr')?.addEventListener('click', () => {
      const mat = app?.service?.getSelectedMaterial?.();
      if (!mat) {
        app?.showToast?.('Select a mesh with an active material to edit.', 'warning');
        return;
      }
      app.openMaterialEditorModal?.(mat, {
        title: `Edit PBR Material — ${mat.name}`,
        onApplied: () => {
          this.syncAllUI(app);
          app.renderActiveMaterialTextures?.();
        },
      });
    });

    this.getEl<HTMLButtonElement>(app, 'btnActiveMaterialOpenAI')?.addEventListener('click', () => {
      const mat = app?.service?.getSelectedMaterial?.();
      this.setMode(app, mat ? 'modify' : 'create');
      this.setActiveTab(app, 'ai');
      this.getEl<HTMLTextAreaElement>(app, 'aiMaterialPromptInput')?.focus();
    });
    this.getEl<HTMLButtonElement>(app, 'btnNoMatOpenAI')?.addEventListener('click', () => {
      this.setMode(app, 'create');
      this.setActiveTab(app, 'ai');
      this.getEl<HTMLTextAreaElement>(app, 'aiMaterialPromptInput')?.focus();
    });

    // 3. Library Tab controls
    this.getEl<HTMLButtonElement>(app, 'btnLibraryNewPbr')?.addEventListener('click', () => {
      app?.service?.createLibraryPbrMaterial?.(undefined, false);
    });
    this.getEl<HTMLButtonElement>(app, 'btnLibraryOpenAI')?.addEventListener('click', () => {
      this.setMode(app, 'create');
      this.setActiveTab(app, 'ai');
      this.getEl<HTMLTextAreaElement>(app, 'aiMaterialPromptInput')?.focus();
    });

    const searchInput = this.getEl<HTMLInputElement>(app, 'materialLibrarySearchInput');
    searchInput?.addEventListener('input', () => {
      this.libraryFilterQuery = (searchInput.value || '').trim().toLowerCase();
      this.renderMaterialLibrary(app);
    });

    // 4. AI Material Assistant controls
    const btnModify = this.getEl<HTMLButtonElement>(app, 'btnAiMaterialModeModify');
    const btnCreate = this.getEl<HTMLButtonElement>(app, 'btnAiMaterialModeCreate');
    this.promptArea = PromptArea.fromElement(this.getEl(app, 'aiMaterialPromptArea'), {
      submitMode: 'mod-enter',
      autoRecordHistory: false,
      onSubmit: () => {
        void this.handleGenerate(app);
      },
      onToast: (msg, type) => app.showToast?.(msg, type),
    });
    const promptInput = this.getEl<HTMLTextAreaElement>(app, 'aiMaterialPromptInput');
    const btnGenerate = this.getEl<HTMLButtonElement>(app, 'btnAiMaterialGenerate');
    const btnStop = this.getEl<HTMLButtonElement>(app, 'btnAiMaterialStop');
    const btnVariation = this.getEl<HTMLButtonElement>(app, 'btnAiMaterialVariation');
    const chipsContainer = this.getEl<HTMLElement>(app, 'aiMaterialQuickChips');
    const btnAiOpenLib = this.getEl<HTMLButtonElement>(app, 'btnAiOpenLibraryAfterCreate');

    btnModify?.addEventListener('click', () => {
      this.setMode(app, 'modify');
    });
    btnCreate?.addEventListener('click', () => {
      this.setMode(app, 'create');
    });

    btnGenerate?.addEventListener('click', () => {
      void this.handleGenerate(app);
    });

    btnStop?.addEventListener('click', () => {
      this.abortController?.abort();
      this.abortController = null;
      this.setBusyState(app, false);
      this.setFeedback(app, 'AI material request cancelled.', 'info');
    });

    btnVariation?.addEventListener('click', () => {
      this.handleVariationReroll(app);
    });

    btnAiOpenLib?.addEventListener('click', () => {
      this.setActiveTab(app, 'library');
    });

    this.getEl<HTMLInputElement>(app, 'aiMaterialAssignToSelected')?.addEventListener('change', () => {
      this.syncAIMaterialUI(app);
    });

    if (chipsContainer) {
      chipsContainer.innerHTML = '';
      for (const preset of AI_MATERIAL_QUICK_PROMPTS) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'ai-material-chip';
        chip.textContent = preset.label;
        chip.title = `${preset.mode === 'modify' ? 'Modify' : 'Create'}: ${preset.prompt}`;
        chip.addEventListener('click', () => {
          this.setMode(app, preset.mode);
          if (promptInput) {
            promptInput.value = preset.prompt;
            promptInput.focus();
          }
        });
        chipsContainer.appendChild(chip);
      }
    }

    this.setActiveTab(app, this.activeTab, false);
    app.refreshIcons?.(dialog);
  }

  private setMode(app: any, mode: AIMaterialMode): void {
    this.mode = mode;
    this.syncAIMaterialUI(app);
  }

  private syncAllUI(app: any): void {
    this.syncContextAndActiveTab(app);
    this.renderMaterialLibrary(app);
    this.syncAIMaterialUI(app);
  }

  private syncContextAndActiveTab(app: any): void {
    const service = app?.service;
    const targetMeshes = this.getTargetMeshes(app);
    const primaryMesh = targetMeshes[0] || null;
    const mat: Material | null = service?.getSelectedMaterial?.() || primaryMesh?.material || null;
    const sceneMaterials: SceneMaterialInfo[] = service?.getSceneMaterialsInfo?.() || [];

    // Context bar
    const meshNameEl = this.getEl<HTMLElement>(app, 'materialContextMeshName');
    const matNameEl = this.getEl<HTMLElement>(app, 'materialContextMatName');
    const swatchEl = this.getEl<HTMLElement>(app, 'materialContextMatSwatch');
    const sharedBadgeEl = this.getEl<HTMLElement>(app, 'materialContextSharedBadge');

    if (meshNameEl) {
      if (targetMeshes.length === 0) {
        meshNameEl.textContent = 'No mesh selected';
        meshNameEl.classList.add('is-muted');
      } else if (targetMeshes.length > 1) {
        meshNameEl.textContent = `${targetMeshes.length} meshes`;
        meshNameEl.classList.remove('is-muted');
      } else {
        meshNameEl.textContent = primaryMesh!.name || 'Selected mesh';
        meshNameEl.classList.remove('is-muted');
      }
    }

    const activeInfo = mat ? sceneMaterials.find((item) => item.uniqueId === mat.uniqueId) || null : null;

    if (matNameEl) {
      if (mat) {
        matNameEl.textContent = mat.name || 'Active material';
        matNameEl.title = `${mat.name} (${activeInfo?.type || 'Material'})`;
        matNameEl.classList.remove('is-muted');
      } else {
        matNameEl.textContent = 'No material';
        matNameEl.title = 'No material assigned';
        matNameEl.classList.add('is-muted');
      }
    }

    if (swatchEl) {
      if (activeInfo?.thumbnailUrl) {
        swatchEl.classList.remove('is-empty');
        swatchEl.style.backgroundImage = `url("${activeInfo.thumbnailUrl.replace(/"/g, '\\"')}")`;
        swatchEl.style.backgroundColor = activeInfo.colorHex;
      } else if (mat) {
        swatchEl.classList.remove('is-empty');
        swatchEl.style.backgroundImage = 'none';
        let colorHex = activeInfo?.colorHex || '#8b949e';
        if (!activeInfo) {
          if (mat instanceof PBRMaterial && mat.albedoColor) colorHex = mat.albedoColor.toHexString();
          else if (mat instanceof StandardMaterial && mat.diffuseColor) colorHex = mat.diffuseColor.toHexString();
        }
        swatchEl.style.backgroundColor = colorHex;
      } else {
        swatchEl.classList.add('is-empty');
        swatchEl.style.backgroundImage = 'none';
        swatchEl.style.backgroundColor = 'transparent';
      }
    }

    if (sharedBadgeEl) {
      const usageCount = activeInfo ? activeInfo.meshCount : mat ? (service?.getMaterialUsageMeshes?.(mat)?.length ?? 0) : 0;
      if (mat && usageCount > 1) {
        sharedBadgeEl.style.display = 'inline-flex';
        sharedBadgeEl.textContent = `Shared (${usageCount})`;
        sharedBadgeEl.title = `Shared across ${usageCount} meshes. Clone to edit UVs or properties independently.`;
      } else {
        sharedBadgeEl.style.display = 'none';
      }
    }

    // Active tab visibility
    const emptyState = this.getEl<HTMLElement>(app, 'materialActiveEmptyState');
    const activeContent = this.getEl<HTMLElement>(app, 'materialActiveContent');
    const noMatState = this.getEl<HTMLElement>(app, 'materialActiveNoMatState');
    const inspectorContent = this.getEl<HTMLElement>(app, 'materialActiveInspectorContent');
    const btnClone = this.getEl<HTMLButtonElement>(app, 'btnActiveMaterialClone');

    if (targetMeshes.length === 0) {
      if (emptyState) emptyState.style.display = '';
      if (activeContent) activeContent.style.display = 'none';
    } else {
      if (emptyState) emptyState.style.display = 'none';
      if (activeContent) activeContent.style.display = '';

      if (btnClone) {
        btnClone.disabled = !mat;
      }

      if (!mat) {
        if (noMatState) noMatState.style.display = '';
        if (inspectorContent) inspectorContent.style.display = 'none';
      } else {
        if (noMatState) noMatState.style.display = 'none';
        if (inspectorContent) inspectorContent.style.display = '';
      }

      // Sync material switcher dropdown without disrupting an actively focused select unless options changed
      const assignSelect = this.getEl<HTMLSelectElement>(app, 'activeMaterialAssignSelect');
      if (assignSelect) {
        const selectedVal = mat ? String(mat.uniqueId) : '';
        const signature =
          selectedVal + '|' + sceneMaterials.map((m) => `${m.uniqueId}:${m.name}:${m.meshCount}`).join(',');
        if (signature !== this.lastAssignSelectSignature) {
          this.lastAssignSelectSignature = signature;
          assignSelect.innerHTML = '';

          const placeholder = document.createElement('option');
          placeholder.value = '';
          placeholder.textContent = mat ? '-- Switch Material --' : '-- No material assigned --';
          assignSelect.appendChild(placeholder);

          for (const item of sceneMaterials) {
            const opt = document.createElement('option');
            opt.value = String(item.uniqueId);
            const usageSuffix = item.meshCount === 0 ? ' (Unused)' : item.meshCount > 1 ? ` (${item.meshCount} meshes)` : '';
            opt.textContent = `${item.name}${usageSuffix}`;
            assignSelect.appendChild(opt);
          }
          assignSelect.value = selectedVal;
        }
      }
    }
  }

  public renderMaterialLibrary(app: any): void {
    const service = app?.service;
    const listEl = this.getEl<HTMLElement>(app, 'materialLibraryList');
    const countHeaderEl = this.getEl<HTMLElement>(app, 'materialLibraryCount');
    const countTabEl = this.getEl<HTMLElement>(app, 'matTabLibraryCount');

    const allMaterials: SceneMaterialInfo[] = service?.getSceneMaterialsInfo?.() || [];
    if (countHeaderEl) countHeaderEl.textContent = String(allMaterials.length);
    if (countTabEl) countTabEl.textContent = String(allMaterials.length);

    if (!listEl) return;

    const query = this.libraryFilterQuery;
    const filtered = query
      ? allMaterials.filter(
          (item) =>
            item.name.toLowerCase().includes(query) ||
            item.type.toLowerCase().includes(query)
        )
      : allMaterials;

    const hasTargetMesh = this.getTargetMeshes(app).length > 0;
    listEl.innerHTML = '';

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'textures-empty-state';
      empty.textContent =
        allMaterials.length === 0
          ? 'No materials in scene yet. Create a material or generate one with AI Assist.'
          : 'No materials match your filter.';
      listEl.appendChild(empty);
      return;
    }

    for (const item of filtered) {
      const card = document.createElement('div');
      card.className = item.isActive ? 'material-library-card is-active' : 'material-library-card';
      card.dataset.materialId = String(item.uniqueId);

      // Top row: Swatch + Meta + Utility icons
      const topRow = document.createElement('div');
      topRow.className = 'material-library-card-top';

      const swatch = document.createElement('div');
      swatch.className = 'material-library-swatch';
      swatch.style.backgroundColor = item.colorHex;
      if (item.thumbnailUrl) {
        const img = document.createElement('img');
        img.src = item.thumbnailUrl;
        img.alt = item.name;
        img.onerror = () => {
          img.remove();
        };
        swatch.appendChild(img);
      }

      const info = document.createElement('div');
      info.className = 'material-library-info';

      const nameRow = document.createElement('div');
      nameRow.className = 'material-library-name-row';

      const nameEl = document.createElement('span');
      nameEl.className = 'material-library-name';
      nameEl.textContent = item.name;
      nameEl.title = item.name;
      nameRow.appendChild(nameEl);

      if (item.type !== 'PBR') {
        const typeBadge = document.createElement('span');
        typeBadge.className = 'material-library-pill';
        typeBadge.textContent = item.type;
        nameRow.appendChild(typeBadge);
      }

      if (item.isProceduralAI) {
        const aiBadge = document.createElement('span');
        aiBadge.className = 'material-library-pill is-ai';
        aiBadge.textContent = 'AI';
        aiBadge.title = 'Procedural AI material';
        nameRow.appendChild(aiBadge);
      }

      const metaRow = document.createElement('div');
      metaRow.className = 'material-library-meta-row';

      const usageEl = document.createElement('span');
      if (item.isActive) {
        usageEl.className = 'material-library-usage is-active';
        usageEl.textContent = item.meshCount > 1 ? `Active · Shared (${item.meshCount})` : 'Active';
      } else if (item.meshCount === 0) {
        usageEl.className = 'material-library-usage is-unused';
        usageEl.textContent = 'Unused';
      } else if (item.meshCount === 1) {
        usageEl.className = 'material-library-usage';
        usageEl.textContent = '1 mesh';
      } else {
        usageEl.className = 'material-library-usage is-shared';
        usageEl.textContent = `Shared (${item.meshCount})`;
      }
      if (item.meshNames.length > 0) {
        usageEl.title = `Used by: ${item.meshNames.join(', ')}`;
      }
      metaRow.appendChild(usageEl);

      if (item.roughness !== null && item.metallic !== null) {
        const pbrStats = document.createElement('span');
        pbrStats.className = 'material-library-pbr-stats';
        pbrStats.textContent = `R ${item.roughness.toFixed(2)} · M ${item.metallic.toFixed(2)}`;
        metaRow.appendChild(pbrStats);
      }

      info.appendChild(nameRow);
      info.appendChild(metaRow);

      topRow.appendChild(swatch);
      topRow.appendChild(info);

      // Actions row: Apply, Clone & Apply (or Clone), Duplicate icon, Delete icon
      const actionsRow = document.createElement('div');
      actionsRow.className = 'material-library-actions';

      const btnApply = document.createElement('button');
      btnApply.type = 'button';
      btnApply.className = item.isActive
        ? 'tool-btn-xs material-library-btn-apply is-active'
        : 'tool-btn-xs tool-btn-primary material-library-btn-apply';
      btnApply.disabled = !hasTargetMesh;
      btnApply.title = !hasTargetMesh
        ? 'Select a mesh first to assign this material'
        : item.isActive
          ? 'Currently assigned to the selected mesh'
          : `Assign "${item.name}" to the selected mesh`;
      btnApply.innerHTML = item.isActive
        ? '<i class="app-icon" data-lucide="check"></i> Active'
        : '<i class="app-icon" data-lucide="check"></i> Apply';
      btnApply.addEventListener('click', () => {
        const mat = service?.getMaterialByUniqueId?.(item.uniqueId);
        if (mat) {
          service.assignMaterialToSelected?.(mat);
        }
      });

      const btnCloneAction = document.createElement('button');
      btnCloneAction.type = 'button';
      btnCloneAction.className = 'tool-btn-xs material-library-btn-clone';
      if (hasTargetMesh) {
        btnCloneAction.title = `Clone "${item.name}" with independent texture UVs and assign to the selected mesh`;
        btnCloneAction.innerHTML = '<i class="app-icon" data-lucide="copy-plus"></i> Clone &amp; Apply';
        btnCloneAction.addEventListener('click', () => {
          const mat = service?.getMaterialByUniqueId?.(item.uniqueId);
          if (mat) {
            service.cloneMaterial?.(mat, { assignToSelected: true });
          }
        });
      } else {
        btnCloneAction.title = `Duplicate "${item.name}" in the Material Library with independent texture UVs`;
        btnCloneAction.innerHTML = '<i class="app-icon" data-lucide="copy"></i> Clone';
        btnCloneAction.addEventListener('click', () => {
          const mat = service?.getMaterialByUniqueId?.(item.uniqueId);
          if (mat) {
            service.cloneMaterial?.(mat, { assignToSelected: false });
          }
        });
      }

      const utilGroup = document.createElement('div');
      utilGroup.className = 'material-library-util-actions';

      const btnEditMat = document.createElement('button');
      btnEditMat.type = 'button';
      btnEditMat.className = 'tool-btn-xs material-library-btn-icon';
      btnEditMat.title = `Edit PBR properties & textures of "${item.name}"`;
      btnEditMat.setAttribute('aria-label', `Edit ${item.name}`);
      btnEditMat.innerHTML = '<i class="app-icon" data-lucide="pencil"></i>';
      btnEditMat.addEventListener('click', () => {
        const mat = service?.getMaterialByUniqueId?.(item.uniqueId);
        if (mat) {
          app.openMaterialEditorModal?.(mat, {
            title: `Edit PBR Material — ${mat.name}`,
            onApplied: () => {
              this.syncAllUI(app);
              app.renderActiveMaterialTextures?.();
            },
          });
        }
      });
      utilGroup.appendChild(btnEditMat);

      if (hasTargetMesh) {
        const btnDupOnly = document.createElement('button');
        btnDupOnly.type = 'button';
        btnDupOnly.className = 'tool-btn-xs material-library-btn-icon';
        btnDupOnly.title = `Duplicate "${item.name}" into Library without changing current mesh assignment`;
        btnDupOnly.setAttribute('aria-label', `Duplicate ${item.name}`);
        btnDupOnly.innerHTML = '<i class="app-icon" data-lucide="copy"></i>';
        btnDupOnly.addEventListener('click', () => {
          const mat = service?.getMaterialByUniqueId?.(item.uniqueId);
          if (mat) {
            service.cloneMaterial?.(mat, { assignToSelected: false });
          }
        });
        utilGroup.appendChild(btnDupOnly);
      }

      const btnDelete = document.createElement('button');
      btnDelete.type = 'button';
      btnDelete.className = 'tool-btn-xs material-library-btn-icon danger';
      btnDelete.title =
        item.meshCount > 0
          ? `Delete "${item.name}" and unassign from ${item.meshCount} mesh(es) (Undoable)`
          : `Delete unused material "${item.name}" (Undoable)`;
      btnDelete.setAttribute('aria-label', `Delete ${item.name}`);
      btnDelete.innerHTML = '<i class="app-icon" data-lucide="trash-2"></i>';
      btnDelete.addEventListener('click', () => {
        const mat = service?.getMaterialByUniqueId?.(item.uniqueId);
        if (mat) {
          service.deleteSceneMaterial?.(mat);
        }
      });
      utilGroup.appendChild(btnDelete);

      actionsRow.appendChild(btnApply);
      actionsRow.appendChild(btnCloneAction);
      actionsRow.appendChild(utilGroup);

      card.appendChild(topRow);
      card.appendChild(actionsRow);
      listEl.appendChild(card);
    }

    app.refreshIcons?.(listEl);
  }

  private syncAIMaterialUI(app: any): void {
    const targetMeshes = this.getTargetMeshes(app);
    const mesh = targetMeshes[0] || null;
    const mat: Material | null = app?.service?.getSelectedMaterial?.() || mesh?.material || null;
    const canModify = targetMeshes.length > 0 && !!mat;
    const effectiveMode: AIMaterialMode = this.mode === 'modify' && canModify ? 'modify' : 'create';

    const badge = this.getEl<HTMLElement>(app, 'aiMaterialTargetBadge');
    if (badge) {
      if (targetMeshes.length === 0) {
        badge.textContent = 'Library mode';
        badge.title = 'No mesh selected — new AI materials are created directly in the Material Library.';
      } else if (targetMeshes.length > 1) {
        badge.textContent = `${targetMeshes.length} meshes`;
        badge.title = `Selected target: ${targetMeshes.length} meshes`;
      } else if (mat) {
        badge.textContent = mat.name || 'Active material';
        badge.title = `Selected mesh: ${mesh!.name} | Material: ${mat.name}`;
      } else {
        badge.textContent = `${mesh!.name} (new)`;
        badge.title = `Selected mesh "${mesh!.name}" has no material yet — a new material will be created.`;
      }
    }

    const btnModify = this.getEl<HTMLButtonElement>(app, 'btnAiMaterialModeModify');
    const btnCreate = this.getEl<HTMLButtonElement>(app, 'btnAiMaterialModeCreate');
    const genLabel = this.getEl<HTMLElement>(app, 'aiMaterialGenerateLabel');
    const btnGenerate = this.getEl<HTMLButtonElement>(app, 'btnAiMaterialGenerate');
    const btnVariation = this.getEl<HTMLButtonElement>(app, 'btnAiMaterialVariation');
    const assignRow = this.getEl<HTMLElement>(app, 'aiMaterialAssignRow');
    const assignCheckbox = this.getEl<HTMLInputElement>(app, 'aiMaterialAssignToSelected');
    const assignLabel = this.getEl<HTMLElement>(app, 'aiMaterialAssignLabel');

    if (btnModify) {
      btnModify.disabled = !canModify;
      btnModify.classList.toggle('is-active', effectiveMode === 'modify');
      btnModify.setAttribute('aria-pressed', String(effectiveMode === 'modify'));
      btnModify.title = canModify
        ? "Modify the selected mesh's active material while preserving unchanged properties and existing textures"
        : 'Select a mesh with an active material to modify it';
    }
    if (btnCreate) {
      btnCreate.classList.toggle('is-active', effectiveMode === 'create');
      btnCreate.setAttribute('aria-pressed', String(effectiveMode === 'create'));
    }

    if (assignRow) {
      assignRow.style.display = effectiveMode === 'create' ? 'flex' : 'none';
    }
    if (assignCheckbox && assignLabel) {
      if (targetMeshes.length > 0) {
        assignCheckbox.disabled = false;
        assignLabel.textContent =
          targetMeshes.length > 1
            ? `Assign to ${targetMeshes.length} selected meshes`
            : 'Assign to selected mesh';
      } else {
        assignCheckbox.disabled = true;
        assignLabel.textContent = 'Save to Library (no mesh selected)';
      }
    }

    if (genLabel && !this.isGenerating) {
      if (effectiveMode === 'modify') {
        genLabel.textContent = 'Apply AI Edit';
      } else if (targetMeshes.length === 0 || (assignCheckbox && !assignCheckbox.checked)) {
        genLabel.textContent = 'Create in Library';
      } else {
        genLabel.textContent = 'Create Material';
      }
    }

    if (btnGenerate) {
      btnGenerate.disabled = this.isGenerating;
      if (!this.isGenerating) {
        btnGenerate.removeAttribute('disabled');
      }
    }
    if (btnVariation) {
      const canReroll = !this.isGenerating && mat instanceof PBRMaterial && hasProceduralMaterialRecipe(mat);
      btnVariation.disabled = !canReroll;
    }
  }

  private setBusyState(app: any, busy: boolean, label?: string): void {
    this.isGenerating = busy;
    const btnGenerate = this.getEl<HTMLButtonElement>(app, 'btnAiMaterialGenerate');
    const btnStop = this.getEl<HTMLButtonElement>(app, 'btnAiMaterialStop');
    const genLabel = this.getEl<HTMLElement>(app, 'aiMaterialGenerateLabel');
    const btnVariation = this.getEl<HTMLButtonElement>(app, 'btnAiMaterialVariation');

    if (btnGenerate) {
      btnGenerate.disabled = busy;
      if (!busy) {
        btnGenerate.removeAttribute('disabled');
      }
    }
    if (btnStop) btnStop.style.display = busy ? 'inline-flex' : 'none';
    if (btnVariation && busy) btnVariation.disabled = true;
    if (genLabel && busy) {
      genLabel.textContent = label || 'Generating...';
    }
    if (!busy) {
      this.syncAIMaterialUI(app);
    }
  }

  private setFeedback(
    app: any,
    message: string,
    tone: 'info' | 'success' | 'error' = 'info',
    showLibraryButton = false
  ): void {
    const el = this.getEl<HTMLElement>(app, 'aiMaterialFeedback');
    const postActions = this.getEl<HTMLElement>(app, 'aiMaterialPostActions');
    if (postActions) {
      postActions.style.display = showLibraryButton ? 'flex' : 'none';
    }
    if (!el) return;
    if (!message) {
      el.style.display = 'none';
      el.textContent = '';
      return;
    }
    el.style.display = 'block';
    el.className = `ai-material-feedback tone-${tone}`;
    el.textContent = message;
  }

  private assignMaterialToSelection(
    app: any,
    targetMeshes: Mesh[],
    newMat: Material
  ): {
    apply: (m: Material | null) => void;
    restorePrevious: () => void;
  } {
    const service = app.service;
    const primaryMesh = targetMeshes[0];
    const subMeshId: number | null =
      targetMeshes.length === 1 && service.selectedMesh === primaryMesh
        ? (service.selectedSubMeshId ?? null)
        : null;

    if (
      subMeshId !== null &&
      primaryMesh?.subMeshes?.[subMeshId] &&
      primaryMesh.material instanceof MultiMaterial
    ) {
      const multi = primaryMesh.material;
      const matIdx = primaryMesh.subMeshes[subMeshId].materialIndex;
      const prevSubMat = multi.subMaterials[matIdx] || null;
      const apply = (m: Material | null) => {
        if (primaryMesh.isDisposed()) return;
        multi.subMaterials[matIdx] = m;
        service.events.onTexturesChanged?.();
        service.events.onSceneModified?.();
      };
      apply(newMat);
      return { apply, restorePrevious: () => apply(prevSubMat) };
    }

    const prevMaterials = targetMeshes.map((m) => ({ mesh: m, mat: m.material || null }));
    const apply = (m: Material | null) => {
      for (const entry of prevMaterials) {
        if (!entry.mesh.isDisposed()) {
          entry.mesh.material = m;
        }
      }
      service.events.onTexturesChanged?.();
      service.events.onSceneModified?.();
    };
    const restorePrevious = () => {
      for (const entry of prevMaterials) {
        if (!entry.mesh.isDisposed()) {
          entry.mesh.material = entry.mat;
        }
      }
      service.events.onTexturesChanged?.();
      service.events.onSceneModified?.();
    };
    apply(newMat);
    return { apply, restorePrevious };
  }

  private handleVariationReroll(app: any): void {
    const service = app?.service;
    const mat = service?.getSelectedMaterial?.();
    if (!(mat instanceof PBRMaterial) || !hasProceduralMaterialRecipe(mat)) {
      app?.showToast?.('Select a mesh with a procedural AI material to generate a variation.', 'info');
      return;
    }

    const beforeSnap = capturePbrMaterialSnapshot(mat);
    const seed = rerollProceduralMaterialSeed(mat);
    if (seed === null) return;
    const afterSnap = capturePbrMaterialSnapshot(mat);

    service.recordAction({
      name: `Procedural Variation "${mat.name}" (seed ${seed})`,
      undo: () => {
        restorePbrMaterialSnapshot(mat, beforeSnap);
        service.events.onTexturesChanged?.();
        service.events.onSceneModified?.();
      },
      redo: () => {
        restorePbrMaterialSnapshot(mat, afterSnap);
        service.events.onTexturesChanged?.();
        service.events.onSceneModified?.();
      },
    });

    service.events.onTexturesChanged?.();
    service.events.onSceneModified?.();
    this.setFeedback(app, `Generated procedural variation (seed #${seed}). Press Ctrl/Cmd+Z to undo.`, 'success');
    app.showToast?.(`Updated procedural pattern variation for "${mat.name}".`, 'success');
  }

  private async handleGenerate(app: any): Promise<void> {
    if (this.isGenerating) return;

    this.promptArea?.stopVoiceRecording();
    const promptInput = this.getEl<HTMLTextAreaElement>(app, 'aiMaterialPromptInput');
    const promptText = (promptInput?.value || '').trim();
    const images = this.promptArea ? this.promptArea.getImages() : [];
    if (!promptText && images.length === 0) {
      app?.showToast?.('Enter a material description or attach a reference image first.', 'warning');
      promptInput?.focus();
      return;
    }

    void this.promptArea?.recordHistory(promptText, images);

    const service = app?.service;
    const targetMeshes = this.getTargetMeshes(app);
    const mesh = targetMeshes[0] || null;
    const currentMat: Material | null = mesh ? (service?.getSelectedMaterial?.() || mesh.material || null) : null;
    const effectiveMode: AIMaterialMode = this.mode === 'modify' && mesh && currentMat ? 'modify' : 'create';

    const aiAgent = service?.aiAgent;
    if (!aiAgent || typeof aiAgent.sendPlainChat !== 'function') {
      this.setFeedback(app, 'AI service is unavailable. Please configure an LLM provider in AI Settings.', 'error');
      app?.showToast?.('AI service is not available. Check AI Settings.', 'error');
      return;
    }

    const procCheckbox = this.getEl<HTMLInputElement>(app, 'aiMaterialProceduralMaps');
    const allowProceduralMaps = procCheckbox ? procCheckbox.checked : true;
    const assignCheckbox = this.getEl<HTMLInputElement>(app, 'aiMaterialAssignToSelected');
    const shouldAssignNew = targetMeshes.length > 0 && (assignCheckbox ? assignCheckbox.checked : true);

    const contextSnap = inspectMaterialForAI(
      effectiveMode === 'modify' ? currentMat : null,
      mesh?.name || 'LibraryMaterial'
    );

    const systemPrompt = buildAIMaterialSystemPrompt(effectiveMode, contextSnap, allowProceduralMaps);
    const effectivePrompt =
      promptText || 'Create a matching PBR material based on the attached reference image(s).';
    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: effectivePrompt },
    ];

    const controller = new AbortController();
    this.abortController = controller;
    const signal = controller.signal;
    this.setBusyState(app, true, 'Generating material...');
    this.setFeedback(app, 'Contacting AI model for material recipe...', 'info');

    try {
      const rawReply: string =
        images.length > 0 && typeof aiAgent.sendVisionChat === 'function'
          ? await aiAgent.sendVisionChat(systemPrompt, effectivePrompt, images, signal, 'material_ai')
          : await aiAgent.sendPlainChat(messages, signal, 'material_ai');
      if (signal.aborted) return;

      const parsed = parseAIMaterialResponse(rawReply);
      if (!parsed.spec) {
        this.setFeedback(app, parsed.explanation, 'error');
        app?.showToast?.('AI did not return a valid material recipe.', 'warning');
        return;
      }

      const scene = service.scene;

      if (effectiveMode === 'modify' && currentMat instanceof PBRMaterial) {
        const beforeSnap = capturePbrMaterialSnapshot(currentMat);
        applyAIMaterialSpec(currentMat, parsed.spec, {
          mode: 'modify',
          allowProceduralMaps,
          createNormalMaps: allowProceduralMaps,
        });
        const afterSnap = capturePbrMaterialSnapshot(currentMat);

        service.recordAction({
          name: `AI Edit Material "${currentMat.name}"`,
          undo: () => {
            restorePbrMaterialSnapshot(currentMat, beforeSnap);
            service.events.onTexturesChanged?.();
            service.events.onSceneModified?.();
          },
          redo: () => {
            restorePbrMaterialSnapshot(currentMat, afterSnap);
            service.events.onTexturesChanged?.();
            service.events.onSceneModified?.();
          },
        });

        service.events.onTexturesChanged?.();
        service.events.onSceneModified?.();
        this.syncAllUI(app);
        this.setFeedback(app, `${parsed.explanation} (Ctrl/Cmd+Z to undo)`, 'success');
        app?.showToast?.(`AI updated material "${currentMat.name}".`, 'success');
      } else if (effectiveMode === 'modify' && currentMat instanceof StandardMaterial) {
        const converted = convertStandardToPbrMaterial(currentMat, scene);
        applyAIMaterialSpec(converted, parsed.spec, {
          mode: 'modify',
          allowProceduralMaps,
          createNormalMaps: allowProceduralMaps,
        });
        aiAgent.materialRegistry?.set(converted.name, converted);
        const { apply, restorePrevious } = this.assignMaterialToSelection(app, targetMeshes, converted);

        service.recordAction({
          name: `AI Upgrade & Edit Material "${converted.name}"`,
          undo: () => {
            restorePrevious();
            scene.removeMaterial(converted);
            aiAgent.materialRegistry?.delete(converted.name);
            service.events.onTexturesChanged?.();
            service.events.onSceneModified?.();
          },
          redo: () => {
            if (!scene.materials.includes(converted)) scene.addMaterial(converted);
            aiAgent.materialRegistry?.set(converted.name, converted);
            apply(converted);
          },
        });

        this.syncAllUI(app);
        this.setFeedback(app, `${parsed.explanation} (Upgraded material; Ctrl/Cmd+Z to undo)`, 'success');
        app?.showToast?.(`Upgraded and applied AI edit to "${converted.name}".`, 'success');
      } else {
        const baseName =
          parsed.spec.materialName ||
          `AI_Mat_${mesh ? mesh.name : 'Lib'}_${Date.now().toString().slice(-4)}`;
        const uniqueName =
          typeof service.generateUniqueMaterialName === 'function'
            ? service.generateUniqueMaterialName(baseName)
            : scene.materials.some((m: Material) => m.name === baseName)
              ? `${baseName}_${Date.now().toString().slice(-3)}`
              : baseName;

        const newMat = new PBRMaterial(uniqueName, scene);
        applyAIMaterialSpec(newMat, parsed.spec, {
          mode: 'create',
          allowProceduralMaps,
          createNormalMaps: allowProceduralMaps,
        });
        aiAgent.materialRegistry?.set(newMat.name, newMat);

        if (shouldAssignNew && targetMeshes.length > 0) {
          const { apply, restorePrevious } = this.assignMaterialToSelection(app, targetMeshes, newMat);

          service.recordAction({
            name: `AI Create Material "${newMat.name}"`,
            undo: () => {
              restorePrevious();
              scene.removeMaterial(newMat);
              aiAgent.materialRegistry?.delete(newMat.name);
              service.events.onTexturesChanged?.();
              service.events.onSceneModified?.();
            },
            redo: () => {
              if (!scene.materials.includes(newMat)) scene.addMaterial(newMat);
              aiAgent.materialRegistry?.set(newMat.name, newMat);
              apply(newMat);
            },
          });

          this.syncAllUI(app);
          this.setFeedback(app, `${parsed.explanation} (Created & assigned "${newMat.name}")`, 'success', true);
          app?.showToast?.(`Created AI material "${newMat.name}".`, 'success');
        } else {
          service.recordAction({
            name: `AI Create Library Material "${newMat.name}"`,
            undo: () => {
              scene.removeMaterial(newMat);
              aiAgent.materialRegistry?.delete(newMat.name);
              service.events.onTexturesChanged?.();
              service.events.onSceneModified?.();
            },
            redo: () => {
              if (!scene.materials.includes(newMat)) scene.addMaterial(newMat);
              aiAgent.materialRegistry?.set(newMat.name, newMat);
              service.events.onTexturesChanged?.();
              service.events.onSceneModified?.();
            },
          });

          service.events.onTexturesChanged?.();
          service.events.onSceneModified?.();
          this.syncAllUI(app);
          this.setFeedback(
            app,
            `${parsed.explanation} (Saved "${newMat.name}" to Library — assign or clone it onto any mesh)`,
            'success',
            true
          );
          app?.showToast?.(`Created AI material "${newMat.name}" in Library.`, 'success');
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal.aborted) {
        return;
      }
      const msg = err?.message || String(err);
      this.setFeedback(app, `AI material request failed: ${msg}`, 'error');
      app?.showToast?.(`AI Material Assistant error: ${msg}`, 'error');
    } finally {
      if (this.abortController === controller || !this.abortController) {
        this.abortController = null;
        this.setBusyState(app, false);
      }
    }
  }
}
