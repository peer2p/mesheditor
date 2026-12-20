import type { MeshEditorAppHost } from '../services/MeshEditorAppHost';
import {
  CharacterClipCategory,
  detectSkeletonRigKind,
  PROCEDURAL_CHARACTER_CLIPS,
} from './CharacterAnimationLibrary';
import {
  applyMotionPackToSkeleton,
  bvhToMotionPack,
  exportAnimationGroupToMotionPack,
  MotionPackClip,
  parseBVH,
  retargetFromGLBFile,
} from './AnimationRetargeter';
import { generateAICharacterMotionPlan } from './AIAnimationService';

/**
 * Wires the Character Animation floating panel (#dialog-character-animation):
 * Mixamo-style clip browser, live parameter tuning, applied clips stack with
 * smooth crossfading, external GLB/BVH/Motion Pack retargeting, and AI generation.
 */
export class CharacterAnimationUIService {
  private isWired = false;
  private activeCategory: 'All' | CharacterClipCategory = 'All';
  private searchQuery = '';
  private selectedClipId: string | null = 'idle';
  private isGeneratingAI = false;

  constructor(private readonly app: MeshEditorAppHost) {}

  public init(): void {
    if (this.isWired) return;
    this.isWired = true;

    this.wireControls();
    this.renderClipGrid();
    this.refreshUI();
  }

  private wireControls(): void {
    // Search input
    const searchInput = document.getElementById('charAnimSearchInput') as HTMLInputElement | null;
    searchInput?.addEventListener('input', () => {
      this.searchQuery = searchInput.value.trim().toLowerCase();
      this.renderClipGrid();
    });

    // Category tabs
    document
      .querySelectorAll<HTMLButtonElement>('#charAnimCategoryTabs [data-cat]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          this.activeCategory = (btn.dataset.cat as any) || 'All';
          document
            .querySelectorAll<HTMLButtonElement>('#charAnimCategoryTabs [data-cat]')
            .forEach((b) => b.classList.toggle('active', b === btn));
          this.renderClipGrid();
        });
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
      this.replayPreviewIfActive();
    });

    const inPlaceCb = document.getElementById('charAnimInPlace') as HTMLInputElement | null;
    inPlaceCb?.addEventListener('change', () => {
      charSvc().params.inPlace = inPlaceCb.checked;
      this.replayPreviewIfActive();
    });

    // Reset bind pose
    document.getElementById('btnCharAnimResetPose')?.addEventListener('click', () => {
      for (const ag of this.app.service.scene.animationGroups) {
        ag.stop();
      }
      charSvc().stopPreview(true);
      this.app.service.events.onToast?.('Reset character to bind pose', 'info');
    });

    // Add Clip to Character Stack
    document.getElementById('btnCharAnimAddClip')?.addEventListener('click', () => {
      const clipId = this.selectedClipId || charSvc().activePreviewClipId;
      if (!clipId) {
        this.app.service.events.onToast?.('Select a motion clip first.', 'warning');
        return;
      }
      const nameInput = document.getElementById('charAnimClipNameInput') as HTMLInputElement | null;
      const customName = nameInput?.value.trim() || undefined;
      try {
        const group = charSvc().applyClipToCharacter(clipId, customName);
        this.app.service.events.onToast?.(
          `Added clip "${group.name}" to character (ready for GLB export)`,
          'success'
        );
        this.refreshUI();
      } catch (err) {
        this.app.service.events.onToast?.((err as Error).message, 'warning');
      }
    });

    // Retarget Import (.glb / .gltf / .bvh / .anim.json)
    const fileInput = document.getElementById('charAnimImportFile') as HTMLInputElement | null;
    document.getElementById('btnCharAnimImport')?.addEventListener('click', () => {
      fileInput?.click();
    });
    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      await this.handleRetargetImport(file);
    });

    // AI Character Motion Generator
    const btnAI = document.getElementById('btnCharAnimAIGenerate') as HTMLButtonElement | null;
    const aiPrompt = document.getElementById('charAnimAIPrompt') as HTMLTextAreaElement | null;
    btnAI?.addEventListener('click', async () => {
      if (this.isGeneratingAI) return;
      const prompt = (aiPrompt?.value || '').trim();
      if (!prompt) {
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

      const statusEl = document.getElementById('charAnimAIStatus');
      this.isGeneratingAI = true;
      btnAI.disabled = true;
      if (statusEl) statusEl.textContent = 'Generating skeletal poses with AI...';

      try {
        const boneNames = rigged.skeleton.bones.map((b) => b.name);
        const rigKind = detectSkeletonRigKind(rigged.skeleton);
        const plan = await generateAICharacterMotionPlan(
          this.app.service,
          prompt,
          boneNames,
          rigKind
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
        this.refreshUI();
      }
    });
  }

  private retuneTimer: ReturnType<typeof setTimeout> | null = null;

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
    // Live-retune active retargeted clip (Mixamo GLB / BVH / Motion Pack)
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

  private async handleRetargetImport(file: File): Promise<void> {
    const svc = this.app.service.characterAnimationService;
    const rigged = svc.getActiveRiggedMesh();
    const statusEl = document.getElementById('charAnimImportStatus');
    if (!rigged?.skeleton) {
      const msg = 'Select a rigged character first before importing animations.';
      if (statusEl) statusEl.textContent = msg;
      this.app.service.events.onToast?.(msg, 'warning');
      return;
    }

    const lower = file.name.toLowerCase();
    if (statusEl) statusEl.textContent = `Retargeting "${file.name}"...`;

    try {
      if (lower.endsWith('.bvh')) {
        const text = await file.text();
        const parsed = parseBVH(text);
        const clipName = file.name.replace(/\.bvh$/i, '');
        const pack = bvhToMotionPack(parsed, clipName, svc.params.inPlace);
        const res = await applyMotionPackToSkeleton(this.app.service, rigged.skeleton, pack, {
          clipName,
          useAIFallback: true,
          tuning: svc.params,
        });
        const msg = `Retargeted BVH "${res.animationGroup.name}" (${res.mappedBoneCount}/${res.sourceBoneCount} bones mapped).`;
        if (statusEl) statusEl.textContent = msg;
        this.app.service.events.onToast?.(msg, 'success');
      } else if (lower.endsWith('.json')) {
        const text = await file.text();
        const pack = JSON.parse(text) as MotionPackClip;
        if (pack?.format !== 'mesheditor-motion-v1' || !Array.isArray(pack.tracks)) {
          throw new Error('Invalid Motion Pack JSON (expected mesheditor-motion-v1 format).');
        }
        const res = await applyMotionPackToSkeleton(this.app.service, rigged.skeleton, pack, {
          useAIFallback: true,
          tuning: svc.params,
        });
        const msg = `Loaded Motion Pack "${res.animationGroup.name}" (${res.mappedBoneCount} bones).`;
        if (statusEl) statusEl.textContent = msg;
        this.app.service.events.onToast?.(msg, 'success');
      } else if (lower.endsWith('.glb') || lower.endsWith('.gltf')) {
        const results = await retargetFromGLBFile(this.app.service, rigged.skeleton, file, {
          inPlace: svc.params.inPlace,
          useAIFallback: true,
        });
        const total = results.length;
        const first = results[0];
        const msg =
          total > 0
            ? `Retargeted ${total} clip(s) from "${file.name}" (${first.mappedBoneCount} bones mapped).`
            : `No compatible tracks found in "${file.name}".`;
        if (statusEl) statusEl.textContent = msg;
        this.app.service.events.onToast?.(msg, total > 0 ? 'success' : 'warning');
      } else {
        throw new Error('Unsupported file format. Use .glb, .gltf, .bvh, or .anim.json.');
      }
      this.refreshUI();
    } catch (err) {
      const msg = (err as Error).message || 'Retargeting failed.';
      if (statusEl) statusEl.textContent = msg;
      this.app.service.events.onToast?.(msg, 'error');
    }
  }

  private renderClipGrid(): void {
    const grid = document.getElementById('charAnimClipGrid');
    if (!grid) return;

    const filtered = PROCEDURAL_CHARACTER_CLIPS.filter((clip) => {
      if (this.activeCategory !== 'All' && clip.category !== this.activeCategory) {
        return false;
      }
      if (
        this.searchQuery &&
        !clip.name.toLowerCase().includes(this.searchQuery) &&
        !clip.category.toLowerCase().includes(this.searchQuery) &&
        !clip.description.toLowerCase().includes(this.searchQuery)
      ) {
        return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      grid.innerHTML = '<div class="tool-sublabel" style="grid-column: 1 / -1; padding: 8px;">No matching motion clips.</div>';
      return;
    }

    grid.innerHTML = filtered
      .map(
        (clip) => `
      <button type="button" class="char-anim-card ${this.selectedClipId === clip.id ? 'active' : ''}" data-char-clip="${clip.id}" title="${clip.description}">
        <i class="app-icon" data-lucide="${clip.icon}"></i>
        <span class="char-anim-card-name">${clip.name}</span>
        <span class="char-anim-card-cat">${clip.category}</span>
      </button>`
      )
      .join('');

    grid.querySelectorAll<HTMLButtonElement>('[data-char-clip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const clipId = btn.dataset.charClip!;
        const clipDef = PROCEDURAL_CHARACTER_CLIPS.find((c) => c.id === clipId);
        this.selectedClipId = clipId;
        const nameInput = document.getElementById('charAnimClipNameInput') as HTMLInputElement | null;
        if (nameInput && clipDef) {
          nameInput.value = clipDef.name;
        }
        grid.querySelectorAll<HTMLButtonElement>('[data-char-clip]').forEach((b) =>
          b.classList.toggle('active', b.dataset.charClip === clipId)
        );
        try {
          this.app.service.characterAnimationService.previewClip(clipId);
        } catch (err) {
          this.app.service.events.onToast?.((err as Error).message, 'warning');
        }
      });
    });

    this.app.refreshIcons();
  }

  public refreshUI(): void {
    const svc = this.app.service?.characterAnimationService;
    if (!svc) return;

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

    this.app.refreshIcons();
  }
}
