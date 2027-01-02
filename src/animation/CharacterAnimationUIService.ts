import { PromptArea } from '../components/PromptArea';
import type { MeshEditorAppHost } from '../services/MeshEditorAppHost';
import { detectSkeletonRigKind } from './CharacterAnimationLibrary';
import {
  bvhToMotionPack,
  exportAnimationGroupToMotionPack,
  extractMotionPacksFromGLBFile,
  MotionPackClip,
  parseBVH,
} from './AnimationRetargeter';
import { generateAICharacterMotionPlan } from './AIAnimationService';

/**
 * Wires the Character Animation floating panel (#dialog-character-animation):
 * Multi-Set Animation Library browser (CC0 sets, Built-in Procedural, and user-imported
 * Custom Sets from Mixamo GLB/BVH/Motion Packs), Mixamo-style Live Motion Tuning,
 * Applied Clips stack with smooth crossfading, and AI Motion Generator.
 */
export class CharacterAnimationUIService {
  private isWired = false;
  private activeSetId = 'quaternius_ual';
  private userSelectedSet = false;
  private searchQuery = '';
  private selectedClipId: string | null = 'idle_loop';
  private isGeneratingAI = false;
  private promptArea: PromptArea | null = null;
  private retuneTimer: ReturnType<typeof setTimeout> | null = null;
  private previewInteractionSeq = 0;

  constructor(private readonly app: MeshEditorAppHost) {}

  public cancelPendingPreview(): void {
    this.previewInteractionSeq++;
    if (this.retuneTimer) {
      clearTimeout(this.retuneTimer);
      this.retuneTimer = null;
    }
  }

  public init(): void {
    if (this.isWired) return;
    this.isWired = true;

    this.wireControls();
    this.renderSetDropdown();
    this.renderClipGrid();
    this.refreshUI();

    // Discover any CC0 motion sets from assets/animations/sets.json asynchronously
    const lib = this.app.service?.characterAnimationService?.motionLibrary;
    if (lib) {
      void lib.loadManifest().then(() => {
        const sets = lib.getSets();
        if (sets.length > 0 && !this.userSelectedSet) {
          const preferred = sets.find((s) => s.id === 'quaternius_ual') || sets[0];
          this.activeSetId = preferred.id;
          if (
            !this.selectedClipId ||
            !preferred.clips.some((c) => c.id === this.selectedClipId)
          ) {
            const defaultClip =
              preferred.clips.find((c) => c.id === 'idle_loop' || c.id === 'idle') ||
              preferred.clips[0] ||
              null;
            this.selectedClipId = defaultClip ? defaultClip.id : null;
          }
        } else if (sets.length > 0 && !sets.some((s) => s.id === this.activeSetId)) {
          this.activeSetId = sets[0].id;
        }
        this.renderSetDropdown();
        this.renderClipGrid();
      });
    }
  }

  private wireControls(): void {
    // Animation Set dropdown
    const setSelect = document.getElementById('charAnimSetSelect') as HTMLSelectElement | null;
    setSelect?.addEventListener('change', () => {
      this.activeSetId = setSelect.value;
      this.userSelectedSet = true;
      this.selectedClipId = null;
      this.renderClipGrid();
    });

    // Search input
    const searchInput = document.getElementById('charAnimSearchInput') as HTMLInputElement | null;
    searchInput?.addEventListener('input', () => {
      this.searchQuery = searchInput.value.trim().toLowerCase();
      this.renderClipGrid();
    });

    // Tuning sliders
    const bindSlider = (
      id: string,
      valId: string,
      onValue: (v: number) => void,
      format: (v: number) => string,
      speedOnly = false
    ) => {
      const input = document.getElementById(id) as HTMLInputElement | null;
      const valEl = document.getElementById(valId);
      input?.addEventListener('input', () => {
        const v = parseFloat(input.value);
        if (valEl) valEl.textContent = format(v);
        onValue(v);
        this.replayPreviewIfActive(speedOnly);
      });
    };

    const charSvc = () => this.app.service.characterAnimationService;

    bindSlider(
      'charAnimSpeed',
      'charAnimSpeedVal',
      (v) => (charSvc().params.speed = v),
      (v) => `${v.toFixed(2)}x`,
      true
    );
    bindSlider(
      'charAnimIntensity',
      'charAnimIntensityVal',
      (v) => (charSvc().params.intensity = v),
      (v) => `${Math.round(v * 100)}%`
    );
    bindSlider(
      'charAnimArmSpace',
      'charAnimArmSpaceVal',
      (v) => (charSvc().params.armSpace = v),
      (v) => `${Math.round(v)}°`
    );
    bindSlider(
      'charAnimPosture',
      'charAnimPostureVal',
      (v) => (charSvc().params.posture = v),
      (v) => `${Math.round(v)}°`
    );

    const mirrorCb = document.getElementById('charAnimMirror') as HTMLInputElement | null;
    mirrorCb?.addEventListener('change', () => {
      charSvc().params.mirror = mirrorCb.checked;
      this.replayPreviewIfActive(false);
    });

    const inPlaceCb = document.getElementById('charAnimInPlace') as HTMLInputElement | null;
    inPlaceCb?.addEventListener('change', () => {
      charSvc().params.inPlace = inPlaceCb.checked;
      this.replayPreviewIfActive(false);
    });

    // Reset bind pose
    document.getElementById('btnCharAnimResetPose')?.addEventListener('click', () => {
      this.cancelPendingPreview();
      for (const ag of this.app.service.scene.animationGroups) {
        ag.stop();
      }
      charSvc().stopPreview(true);
      this.app.service.events.onToast?.('Reset character to bind pose', 'info');
    });

    // Add Clip to Character Stack (works for Procedural, CC0 Manifest Sets, AND Custom Sets!)
    document.getElementById('btnCharAnimAddClip')?.addEventListener('click', async () => {
      const svc = charSvc();
      const setDef = svc.motionLibrary.getSetById(this.activeSetId);
      const nameInput = document.getElementById('charAnimClipNameInput') as HTMLInputElement | null;
      const customName = nameInput?.value.trim() || undefined;

      try {
        if (setDef && setDef.sourceKind === 'procedural') {
          const clipId = this.selectedClipId || svc.activePreviewClipId;
          if (!clipId) {
            this.app.service.events.onToast?.('Select a motion clip first.', 'warning');
            return;
          }
          const group = svc.applyClipToCharacter(clipId, customName);
          this.app.service.events.onToast?.(
            `Added clip "${group.name}" to character (ready for GLB export)`,
            'success'
          );
          this.refreshUI();
          return;
        }

        // Manifest or Custom Set clip
        const pack =
          (this.selectedClipId
            ? await svc.motionLibrary.resolveClipPack(this.activeSetId, this.selectedClipId)
            : null) || svc.activePreviewPack;

        if (!pack) {
          this.app.service.events.onToast?.('Select a motion clip first.', 'warning');
          return;
        }
        const group = await svc.applyMotionPackClip(pack, customName);
        this.app.service.events.onToast?.(
          `Added clip "${group.name}" to character (ready for GLB export)`,
          'success'
        );
        this.refreshUI();
      } catch (err) {
        this.app.service.events.onToast?.((err as Error).message, 'warning');
      }
    });

    // Import Custom Set (.glb / .gltf / .bvh / .anim.json)
    const fileInput = document.getElementById('charAnimImportFile') as HTMLInputElement | null;
    document.getElementById('btnCharAnimImportSetTop')?.addEventListener('click', () => {
      fileInput?.click();
    });

    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      await this.handleImportAsSet(file);
    });

    // AI Character Motion Generator
    const btnAI = document.getElementById('btnCharAnimAIGenerate') as HTMLButtonElement | null;
    this.promptArea = PromptArea.fromElement(document.getElementById('charAnimAIPromptArea'), {
      submitMode: 'mod-enter',
      autoRecordHistory: false,
      onSubmit: () => {
        btnAI?.click();
      },
      onToast: (msg, type) => this.app.service.events.onToast?.(msg, type),
    });
    const aiPrompt = document.getElementById('charAnimAIPrompt') as HTMLTextAreaElement | null;
    btnAI?.addEventListener('click', async () => {
      if (this.isGeneratingAI) return;
      this.promptArea?.stopVoiceRecording();
      const prompt = (aiPrompt?.value || '').trim();
      const referenceImages = this.promptArea?.getImages() ?? [];
      if (!prompt && referenceImages.length === 0) {
        this.app.service.events.onToast?.('Describe a character motion first.', 'warning');
        return;
      }
      const rigged = charSvc().getActiveRiggedMesh();
      if (!rigged?.skeleton) {
        this.app.service.events.onToast?.(
          'Select a rigged character first (use Rigging & Weight Paint).',
          'warning'
        );
        return;
      }

      void this.promptArea?.recordHistory(prompt, referenceImages);
      const statusEl = document.getElementById('charAnimAIStatus');
      const originalBtnHtml = btnAI.innerHTML;
      this.isGeneratingAI = true;
      btnAI.disabled = true;
      btnAI.classList.add('is-generating');
      btnAI.setAttribute('aria-busy', 'true');
      btnAI.innerHTML =
        '<span class="char-anim-btn-spinner" aria-hidden="true"></span> Generating Motion...';
      if (statusEl) statusEl.textContent = 'Generating smooth skeletal motion with AI...';

      try {
        const boneNames = rigged.skeleton.bones.map((b) => b.name);
        const rigKind = detectSkeletonRigKind(rigged.skeleton);
        const plan = await generateAICharacterMotionPlan(
          this.app.service,
          prompt || 'Generate character pose/motion matching the attached reference image(s).',
          boneNames,
          rigKind,
          undefined,
          referenceImages
        );
        charSvc().stopPreview(true);
        const group = charSvc().buildAICharacterAnimationGroup(
          rigged.skeleton,
          plan,
          charSvc().params
        );
        this.app.service.loadAnimationsFromScene();
        this.app.service.selectAnimationGroup(group.name);
        group.play(plan.loop);
        if (statusEl) statusEl.textContent = `${plan.name}: ${plan.reasoning}`;
        this.app.service.events.onToast?.(`AI generated clip "${group.name}"`, 'success');
      } catch (err) {
        const msg = (err as Error).message || 'AI motion generation failed.';
        if (statusEl) statusEl.textContent = msg;
        this.app.service.events.onToast?.(msg, 'error');
      } finally {
        this.isGeneratingAI = false;
        btnAI.disabled = false;
        btnAI.classList.remove('is-generating');
        btnAI.removeAttribute('aria-busy');
        btnAI.innerHTML = originalBtnHtml;
        this.refreshUI();
      }
    });
  }

  private replayPreviewIfActive(speedOnly = false): void {
    const svc = this.app.service?.characterAnimationService;
    if (!svc) return;

    if (svc.activePreviewClipId) {
      try {
        svc.previewClip(svc.activePreviewClipId);
      } catch {
        // Ignore if no rig selected
      }
      return;
    }

    if (svc.activePreviewPack) {
      const pack = svc.activePreviewPack;
      if (this.retuneTimer) clearTimeout(this.retuneTimer);
      this.retuneTimer = setTimeout(() => {
        this.retuneTimer = null;
        void svc.previewMotionPack(pack).catch(() => {});
      }, 45);
      return;
    }

    // Live-retune active applied retargeted clip
    if (speedOnly) {
      void svc.retuneActiveRetargetedClip(true);
      return;
    }
    if (this.retuneTimer) clearTimeout(this.retuneTimer);
    this.retuneTimer = setTimeout(() => {
      this.retuneTimer = null;
      void svc.retuneActiveRetargetedClip(false);
    }, 45);
  }

  /**
   * Imports a .glb, .gltf, .bvh, or .anim.json file as a browsable Custom Animation Set
   * in the Animation Set selector, switches to it, and previews the first clip live!
   */
  private async handleImportAsSet(file: File): Promise<void> {
    const svc = this.app.service.characterAnimationService;
    const statusEl = document.getElementById('charAnimImportStatus');
    const lower = file.name.toLowerCase();
    const interactionToken = ++this.previewInteractionSeq;
    if (statusEl) statusEl.textContent = `Loading animation set "${file.name}"...`;

    try {
      let packs: MotionPackClip[] = [];
      let label = 'Imported';

      if (lower.endsWith('.bvh')) {
        const text = await file.text();
        const parsed = parseBVH(text);
        const clipName = file.name.replace(/\.bvh$/i, '');
        packs = [bvhToMotionPack(parsed, clipName, svc.params.inPlace)];
        label = 'BVH';
      } else if (lower.endsWith('.json')) {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (parsed?.format === 'mesheditor-motion-v1' && Array.isArray(parsed.tracks)) {
          packs = [parsed as MotionPackClip];
          label = 'Motion Pack';
        } else if (Array.isArray(parsed?.clips)) {
          packs = parsed.clips.filter(
            (c: any) => c?.format === 'mesheditor-motion-v1' && Array.isArray(c.tracks)
          );
          label = 'Motion Set';
        } else {
          throw new Error('Invalid Motion Pack JSON (expected mesheditor-motion-v1 format).');
        }
      } else if (lower.endsWith('.glb') || lower.endsWith('.gltf')) {
        packs = await extractMotionPacksFromGLBFile(this.app.service, file, {
          inPlace: svc.params.inPlace,
        });
        label = 'GLB';
      } else {
        throw new Error('Unsupported format. Use .glb, .gltf, .bvh, or .anim.json.');
      }

      if (packs.length === 0) {
        throw new Error(`No compatible animation clips found in "${file.name}".`);
      }

      const newSet = svc.motionLibrary.registerCustomSet(file.name, packs, label);
      this.activeSetId = newSet.id;
      this.userSelectedSet = true;
      this.selectedClipId = newSet.clips[0]?.id || null;

      this.renderSetDropdown();
      this.renderClipGrid();

      const msg = `Loaded "${newSet.name}" (${packs.length} clip${packs.length === 1 ? '' : 's'}) — click any clip to preview or + Add Clip.`;
      if (statusEl) statusEl.textContent = msg;
      this.app.service.events.onToast?.(msg, 'success');

      // Auto-preview the first clip if a rigged character is selected and user stayed in Character Animation
      if (
        interactionToken === this.previewInteractionSeq &&
        newSet.clips[0] &&
        svc.getActiveRiggedMesh()?.skeleton
      ) {
        const nameInput = document.getElementById('charAnimClipNameInput') as HTMLInputElement | null;
        if (nameInput) nameInput.value = newSet.clips[0].name;
        await svc.previewMotionPack(packs[0]);
      }
      this.refreshUI();
    } catch (err) {
      const msg = (err as Error).message || 'Failed to load animation set.';
      if (statusEl) statusEl.textContent = msg;
      this.app.service.events.onToast?.(msg, 'error');
    }
  }

  private renderSetDropdown(): void {
    const setSelect = document.getElementById('charAnimSetSelect') as HTMLSelectElement | null;
    const lib = this.app.service?.characterAnimationService?.motionLibrary;
    if (!setSelect || !lib) return;

    const sets = lib.getSets();
    setSelect.innerHTML = sets
      .map(
        (s) =>
          `<option value="${s.id}" ${s.id === this.activeSetId ? 'selected' : ''}>${s.name} (${s.clips.length} clips)</option>`
      )
      .join('');
  }

  private renderClipGrid(): void {
    const grid = document.getElementById('charAnimClipGrid');
    const svc = this.app.service?.characterAnimationService;
    if (!grid || !svc) return;

    const setDef = svc.motionLibrary.getSetById(this.activeSetId) || svc.motionLibrary.getSets()[0];
    if (!setDef) return;

    const filtered = setDef.clips.filter((clip) => {
      if (
        this.searchQuery &&
        !clip.name.toLowerCase().includes(this.searchQuery) &&
        !clip.category.toLowerCase().includes(this.searchQuery) &&
        !(clip.description || '').toLowerCase().includes(this.searchQuery)
      ) {
        return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      grid.innerHTML =
        '<div class="tool-sublabel" style="grid-column: 1 / -1; padding: 8px;">No matching motion clips in this set.</div>';
      return;
    }

    grid.innerHTML = filtered
      .map(
        (clip) => `
      <button type="button" class="char-anim-card ${this.selectedClipId === clip.id ? 'active' : ''}" data-char-clip="${clip.id}">
        <i class="app-icon" data-lucide="${clip.icon}"></i>
        <span class="char-anim-card-name">${clip.name}</span>
        <span class="char-anim-card-cat">${clip.category}</span>
      </button>`
      )
      .join('');

    grid.querySelectorAll<HTMLButtonElement>('[data-char-clip]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const clipId = btn.dataset.charClip!;
        const clipItem = setDef.clips.find((c) => c.id === clipId);
        this.selectedClipId = clipId;
        const nameInput = document.getElementById('charAnimClipNameInput') as HTMLInputElement | null;
        if (nameInput && clipItem) {
          nameInput.value = clipItem.name;
        }
        grid.querySelectorAll<HTMLButtonElement>('[data-char-clip]').forEach((b) =>
          b.classList.toggle('active', b.dataset.charClip === clipId)
        );
        const interactionToken = ++this.previewInteractionSeq;
        try {
          if (setDef.sourceKind === 'procedural') {
            svc.previewClip(clipId);
          } else {
            const pack = await svc.motionLibrary.resolveClipPack(setDef.id, clipId);
            if (interactionToken !== this.previewInteractionSeq) return;
            if (!pack) throw new Error(`Could not load clip "${clipItem?.name || clipId}".`);
            await svc.previewMotionPack(pack);
          }
        } catch (err) {
          if (interactionToken !== this.previewInteractionSeq) return;
          this.app.service.events.onToast?.((err as Error).message, 'warning');
        }
      });
    });

    const dialog = this.app.getElement('dialog-character-animation');
    if (dialog) {
      this.app.refreshIcons(dialog);
    }
  }

  public refreshUI(): void {
    const svc = this.app.service?.characterAnimationService;
    if (!svc) return;
    const dialog = this.app.getElement('dialog-character-animation');
    if (dialog && (dialog.style.display === 'none' || dialog.classList.contains('minimized'))) return;

    const rigged = svc.getActiveRiggedMesh();
    const statusEl = document.getElementById('charAnimRigStatus');
    if (statusEl) {
      if (rigged?.skeleton) {
        const kind = detectSkeletonRigKind(rigged.skeleton);
        statusEl.textContent = `${rigged.name} (${rigged.skeleton.bones.length} bones · ${kind})`;
        statusEl.style.color = '#3fb950';
      } else {
        statusEl.textContent = 'No rigged character (auto-rig first)';
        statusEl.style.color = '#d29922';
      }
    }

    // Applied clips stack
    const listEl = document.getElementById('charAnimAppliedList');
    const countEl = document.getElementById('charAnimStackCount');
    const groups = this.app.service.scene.animationGroups || [];

    if (countEl) {
      countEl.textContent = `${groups.length} clip${groups.length === 1 ? '' : 's'}`;
    }

    if (listEl) {
      if (groups.length === 0) {
        listEl.innerHTML =
          '<div class="tool-sublabel" style="padding: 6px;">No clips applied yet. Preview a motion above and click <strong>+ Add Clip</strong>.</div>';
      } else {
        listEl.innerHTML = groups
          .map((ag) => {
            const playing = ag.isPlaying;
            return `
            <div class="char-anim-applied-row ${playing ? 'playing' : ''}">
              <button type="button" class="char-anim-applied-play" data-crossfade="${ag.name}" title="Crossfade play ${ag.name}">
                <i class="app-icon" data-lucide="${playing ? 'volume-2' : 'play'}"></i>
                <span>${ag.name}</span>
              </button>
              <div style="display: flex; gap: 3px;">
                <button type="button" class="tool-btn" style="padding: 2px 5px; height: 22px;" data-export-pack="${ag.name}" title="Export as compact .anim.json Motion Pack">
                  <i class="app-icon" data-lucide="download"></i>
                </button>
                <button type="button" class="tool-btn btn-danger" style="padding: 2px 5px; height: 22px;" data-remove-clip="${ag.name}" title="Remove clip">
                  <i class="app-icon" data-lucide="trash-2"></i>
                </button>
              </div>
            </div>`;
          })
          .join('');

        listEl.querySelectorAll<HTMLButtonElement>('[data-crossfade]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const name = btn.dataset.crossfade!;
            svc.crossfadeToClip(name, 0.35);
            this.refreshUI();
          });
        });

        listEl.querySelectorAll<HTMLButtonElement>('[data-export-pack]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const name = btn.dataset.exportPack!;
            const ag = this.app.service.scene.animationGroups.find((g) => g.name === name);
            if (!ag) return;
            const pack = exportAnimationGroupToMotionPack(ag);
            const blob = new Blob([JSON.stringify(pack)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${name.replace(/[^a-z0-9_-]/gi, '_')}.anim.json`;
            a.click();
            URL.revokeObjectURL(url);
            this.app.service.events.onToast?.(`Exported "${a.download}"`, 'success');
          });
        });

        listEl.querySelectorAll<HTMLButtonElement>('[data-remove-clip]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const name = btn.dataset.removeClip!;
            svc.removeClipFromScene(name);
            this.refreshUI();
          });
        });
      }
    }

    if (dialog) {
      this.app.refreshIcons(dialog);
    }
  }
}
