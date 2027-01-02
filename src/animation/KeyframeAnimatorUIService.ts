import { PromptArea } from '../components/PromptArea';
import type { MeshEditorAppHost } from '../services/MeshEditorAppHost';
import {
  EASING_LIST,
  EasingType,
  getEasingSvgPath,
} from './EasingFunctions';
import {
  KeyframeLoopMode,
  MOTION_PRESETS,
  MotionPresetId,
} from './KeyframeAnimationService';
import { generateAIKeyframeAnimation } from './AIAnimationService';

/**
 * Wires both the floating Keyframe Animator control panel (#dialog-keyframe-animator)
 * and the wide bottom-docked viewport timeline bar (#keyframeTimelineDock).
 */
export class KeyframeAnimatorUIService {
  private isWired = false;
  private isTimelineVisible = false;
  private isScrubbing = false;
  private unsubscribeService: (() => void) | null = null;
  private unsubscribeTick: (() => void) | null = null;
  private isGeneratingAI = false;
  private promptArea: PromptArea | null = null;

  constructor(private readonly app: MeshEditorAppHost) {}

  public init(): void {
    if (this.isWired) return;
    this.isWired = true;

    this.renderPresetButtons();
    this.renderEasingButtons();
    this.wirePanelControls();
    this.wireTimelineDockControls();

    const kfService = this.app.service?.keyframeAnimationService;
    if (kfService) {
      this.unsubscribeService = kfService.onChange(() => {
        this.refreshUI();
      });
      this.unsubscribeTick = kfService.onTick(() => {
        this.refreshTimelinePlayheadOnly();
      });
    }

    // Hook into gizmo drag end for Auto-Key support
    const gizmoMgr = this.app.service?.gizmoManager;
    if (gizmoMgr) {
      const hookGizmo = (gizmo: any) => {
        if (gizmo?.onDragEndObservable) {
          gizmo.onDragEndObservable.add(() => {
            const svc = this.app.service?.keyframeAnimationService;
            if (svc?.autoKey && this.isTimelineVisible) {
              svc.captureKeyframe();
            }
          });
        }
      };
      hookGizmo(gizmoMgr.gizmos?.positionGizmo);
      hookGizmo(gizmoMgr.gizmos?.rotationGizmo);
      hookGizmo(gizmoMgr.gizmos?.scaleGizmo);
    }

    this.refreshUI();
  }

  public dispose(): void {
    this.unsubscribeService?.();
    this.unsubscribeService = null;
    this.unsubscribeTick?.();
    this.unsubscribeTick = null;
  }

  public setTimelineVisible(visible: boolean): void {
    this.isTimelineVisible = visible;
    const dock = document.getElementById('keyframeTimelineDock');
    if (dock) {
      dock.style.display = visible ? 'flex' : 'none';
    }
    if (visible) {
      this.refreshUI();
      this.app.refreshIcons();
    }
  }

  private renderPresetButtons(): void {
    const grid = document.getElementById('kfPresetGrid');
    if (!grid) return;
    grid.innerHTML = MOTION_PRESETS.map(
      (p) => `
      <button type="button" class="anim-preset-btn" data-kf-preset="${p.id}" title="${p.description}">
        <i class="app-icon" data-lucide="${p.icon}"></i>
        <span>${p.label}</span>
      </button>`
    ).join('');

    grid.querySelectorAll<HTMLButtonElement>('[data-kf-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const presetId = btn.dataset.kfPreset as MotionPresetId;
        try {
          const svc = this.app.service.keyframeAnimationService;
          const clip = svc.applyMotionPreset(presetId);
          svc.play();
          this.app.service.events.onToast?.(`Applied "${presetId}" preset to "${clip.name}"`, 'success');
          this.refreshUI();
        } catch (err) {
          this.app.service.events.onToast?.((err as Error).message, 'warning');
        }
      });
    });
  }

  private renderEasingButtons(): void {
    const grid = document.getElementById('kfEasingGrid');
    if (!grid) return;
    grid.innerHTML = EASING_LIST.map((e) => {
      const d = getEasingSvgPath(e.id);
      return `
      <button type="button" class="anim-easing-btn" data-kf-easing="${e.id}" title="${e.label}">
        <svg viewBox="0 0 40 24" class="anim-easing-svg" aria-hidden="true">
          <path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
        </svg>
        <span>${e.shortLabel}</span>
      </button>`;
    }).join('');

    grid.querySelectorAll<HTMLButtonElement>('[data-kf-easing]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const easing = btn.dataset.kfEasing as EasingType;
        const svc = this.app.service.keyframeAnimationService;
        svc.selectedEasing = easing;
        if (svc.selectedKeyframeTime !== null) {
          svc.updateKeyframeEasing(svc.selectedKeyframeTime, easing);
        }
        this.refreshUI();
      });
    });
  }

  private wirePanelControls(): void {
    const clipSelect = document.getElementById('kfClipSelect') as HTMLSelectElement | null;
    const clipNameInput = document.getElementById('kfClipNameInput') as HTMLInputElement | null;
    const btnNew = document.getElementById('btnKfNewClip');
    const btnDel = document.getElementById('btnKfDeleteClip');
    const durationInput = document.getElementById('kfDurationInput') as HTMLInputElement | null;
    const loopSelect = document.getElementById('kfLoopModeSelect') as HTMLSelectElement | null;
    const btnBake = document.getElementById('btnKfBakeClip');
    const btnAI = document.getElementById('btnKfAIGenerate') as HTMLButtonElement | null;
    this.promptArea = PromptArea.fromElement(document.getElementById('kfAIPromptArea'), {
      submitMode: 'mod-enter',
      autoRecordHistory: false,
      onSubmit: () => {
        btnAI?.click();
      },
      onToast: (msg, type) => this.app.service.events.onToast?.(msg, type),
    });
    const aiPrompt = document.getElementById('kfAIPromptInput') as HTMLTextAreaElement | null;

    clipSelect?.addEventListener('change', () => {
      this.app.service.keyframeAnimationService.selectClip(clipSelect.value);
    });

    clipNameInput?.addEventListener('change', () => {
      const val = clipNameInput.value.trim();
      if (val) {
        const svc = this.app.service.keyframeAnimationService;
        svc.updateActiveClipSettings({ name: val });
        svc.bakeClipToAnimationGroup(undefined, false);
      }
    });

    btnNew?.addEventListener('click', () => {
      const svc = this.app.service.keyframeAnimationService;
      svc.createClip();
      this.app.service.events.onToast?.('Created new keyframe clip', 'info');
    });

    btnDel?.addEventListener('click', () => {
      const svc = this.app.service.keyframeAnimationService;
      const active = svc.getActiveClip();
      if (active) {
        svc.deleteClip(active.id);
        this.app.service.events.onToast?.(`Deleted clip "${active.name}"`, 'info');
      }
    });

    durationInput?.addEventListener('change', () => {
      const val = parseFloat(durationInput.value);
      if (Number.isFinite(val)) {
        const svc = this.app.service.keyframeAnimationService;
        svc.updateActiveClipSettings({ duration: val });
        svc.bakeClipToAnimationGroup(undefined, false);
      }
    });

    loopSelect?.addEventListener('change', () => {
      const svc = this.app.service.keyframeAnimationService;
      svc.updateActiveClipSettings({ loopMode: loopSelect.value as KeyframeLoopMode });
      svc.bakeClipToAnimationGroup(undefined, false);
    });

    btnBake?.addEventListener('click', () => {
      const svc = this.app.service.keyframeAnimationService;
      const ag = svc.bakeClipToAnimationGroup(undefined, true);
      if (ag) {
        this.app.service.events.onToast?.(
          `Baked "${ag.name}" into scene AnimationGroup (ready for GLB export)`,
          'success'
        );
      } else {
        this.app.service.events.onToast?.('Add at least one keyframe before baking.', 'warning');
      }
    });

    btnAI?.addEventListener('click', async () => {
      if (this.isGeneratingAI) return;
      this.promptArea?.stopVoiceRecording();
      const prompt = (aiPrompt?.value || '').trim();
      const referenceImages = this.promptArea?.getImages() ?? [];
      if (!prompt && referenceImages.length === 0) {
        this.app.service.events.onToast?.('Enter a motion description first.', 'warning');
        return;
      }
      void this.promptArea?.recordHistory(prompt, referenceImages);
      const statusEl = document.getElementById('kfAIStatus');
      const originalBtnHtml = btnAI.innerHTML;
      this.isGeneratingAI = true;
      btnAI.disabled = true;
      btnAI.classList.add('is-generating');
      btnAI.setAttribute('aria-busy', 'true');
      btnAI.innerHTML =
        '<span class="char-anim-btn-spinner" aria-hidden="true"></span> Generating Motion...';
      if (statusEl) statusEl.textContent = 'Generating keyframe animation with AI...';
      try {
        const clip = await generateAIKeyframeAnimation(
          this.app.service,
          prompt || 'Animate the scene based on the attached reference image(s).',
          undefined,
          undefined,
          referenceImages
        );
        this.app.service.keyframeAnimationService.play();
        if (statusEl) {
          statusEl.textContent = `Generated "${clip.name}" (${clip.tracks.length} track(s), ${clip.duration}s).`;
        }
        this.app.service.events.onToast?.(`AI generated animation "${clip.name}"`, 'success');
      } catch (err) {
        const msg = (err as Error).message || 'AI generation failed.';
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

  private wireTimelineDockControls(): void {
    const btnPlay = document.getElementById('btnKfDockPlay');
    const btnStop = document.getElementById('btnKfDockStop');
    const btnAddKey = document.getElementById('btnKfDockAddKey');
    const btnDelKey = document.getElementById('btnKfDockDelKey');
    const btnAutoKey = document.getElementById('btnKfDockAutoKey');
    const btnCloseDock = document.getElementById('btnKfDockClose');
    const speedSelect = document.getElementById('kfDockSpeedSelect') as HTMLSelectElement | null;
    const trackArea = document.getElementById('kfTimelineTrackArea');

    btnPlay?.addEventListener('click', () => {
      const svc = this.app.service.keyframeAnimationService;
      if (svc.isPlaying) {
        svc.pause();
      } else {
        svc.play();
      }
    });

    btnStop?.addEventListener('click', () => {
      this.app.service.keyframeAnimationService.stop();
    });

    btnAddKey?.addEventListener('click', () => {
      const svc = this.app.service.keyframeAnimationService;
      const count = svc.captureKeyframe();
      if (count > 0) {
        this.app.service.events.onToast?.(
          `Recorded keyframe at ${svc.currentTime.toFixed(2)}s for ${count} mesh(es)`,
          'success'
        );
      } else {
        this.app.service.events.onToast?.('Select a mesh in the viewport first.', 'warning');
      }
    });

    btnDelKey?.addEventListener('click', () => {
      const svc = this.app.service.keyframeAnimationService;
      const targetTime = svc.selectedKeyframeTime ?? svc.currentTime;
      if (svc.deleteKeyframeAt(targetTime)) {
        this.app.service.events.onToast?.(`Deleted keyframe at ${targetTime.toFixed(2)}s`, 'info');
      }
    });

    btnAutoKey?.addEventListener('click', () => {
      const svc = this.app.service.keyframeAnimationService;
      svc.autoKey = !svc.autoKey;
      this.refreshUI();
    });

    btnCloseDock?.addEventListener('click', () => {
      this.setTimelineVisible(false);
    });

    speedSelect?.addEventListener('change', () => {
      const val = parseFloat(speedSelect.value);
      if (Number.isFinite(val)) {
        this.app.service.keyframeAnimationService.playbackSpeed = val;
      }
    });

    const scrubFromPointer = (clientX: number) => {
      if (!trackArea) return;
      const rect = trackArea.getBoundingClientRect();
      const laneLeft = rect.left + 144;
      const laneWidth = Math.max(1, rect.width - 156);
      const frac = Math.max(0, Math.min(1, (clientX - laneLeft) / laneWidth));
      const svc = this.app.service.keyframeAnimationService;
      const clip = svc.getActiveClip();
      if (!clip) return;
      svc.pause();
      svc.evaluateAtTime(frac * clip.duration);
      this.refreshTimelinePlayheadOnly();
    };

    trackArea?.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement)?.closest('[data-kf-diamond], select, button')) return;
      this.isScrubbing = true;
      trackArea.setPointerCapture?.(e.pointerId);
      scrubFromPointer(e.clientX);
    });

    trackArea?.addEventListener('pointermove', (e) => {
      if (!this.isScrubbing) return;
      scrubFromPointer(e.clientX);
    });

    const endScrub = () => {
      this.isScrubbing = false;
    };
    trackArea?.addEventListener('pointerup', endScrub);
    trackArea?.addEventListener('pointercancel', endScrub);
  }

  private refreshTimelinePlayheadOnly(): void {
    const svc = this.app.service?.keyframeAnimationService;
    const clip = svc?.getActiveClip();
    if (!svc || !clip) return;

    const pct = clip.duration > 0 ? Math.max(0, Math.min(100, (svc.currentTime / clip.duration) * 100)) : 0;
    const playhead = document.getElementById('kfTimelinePlayhead');
    if (playhead) {
      playhead.style.left = `calc(144px + (100% - 156px) * ${(pct / 100).toFixed(5)})`;
    }
    const timeReadout = document.getElementById('kfDockTimeReadout');
    if (timeReadout) {
      timeReadout.textContent = `${svc.currentTime.toFixed(2)}s / ${clip.duration.toFixed(2)}s`;
    }
  }

  public refreshUI(): void {
    const svc = this.app.service?.keyframeAnimationService;
    if (!svc) return;
    const dialog = this.app.getElement('dialog-keyframe-animator');
    const dock = document.getElementById('kfTimelineDock');
    const dialogHidden = !dialog || dialog.style.display === 'none' || dialog.classList.contains('minimized');
    const dockHidden = !dock || dock.style.display === 'none';
    if (dialogHidden && dockHidden) return;
    const clip = svc.ensureDefaultClip();

    // Clip dropdown & name
    const clipSelect = document.getElementById('kfClipSelect') as HTMLSelectElement | null;
    if (clipSelect) {
      clipSelect.innerHTML = svc.clips
        .map(
          (c) =>
            `<option value="${c.id}" ${c.id === clip.id ? 'selected' : ''}>${c.name} (${c.tracks.length})</option>`
        )
        .join('');
    }
    const clipNameInput = document.getElementById('kfClipNameInput') as HTMLInputElement | null;
    if (clipNameInput && document.activeElement !== clipNameInput) {
      clipNameInput.value = clip.name;
    }

    const durationInput = document.getElementById('kfDurationInput') as HTMLInputElement | null;
    if (durationInput && document.activeElement !== durationInput) {
      durationInput.value = String(clip.duration);
    }

    const loopSelect = document.getElementById('kfLoopModeSelect') as HTMLSelectElement | null;
    if (loopSelect) {
      loopSelect.value = clip.loopMode;
    }

    // Target label
    const targetLabel = document.getElementById('kfTargetLabel');
    if (targetLabel) {
      const selectedFromNodes = (this.app.service.selectedNodes || []).filter(
        (n) => !n.isDisposed()
      );
      const sel =
        selectedFromNodes.length > 0
          ? selectedFromNodes
          : this.app.service.selectedMesh
            ? [this.app.service.selectedMesh]
            : [];
      targetLabel.textContent =
        sel.length === 0
          ? 'No mesh selected'
          : sel.length === 1
            ? sel[0].name
            : `${sel.length} meshes selected`;
    }

    // Active easing highlight
    const easingMeta = EASING_LIST.find((e) => e.id === svc.selectedEasing);
    const easingLabel = document.getElementById('kfEasingActiveLabel');
    if (easingLabel && easingMeta) {
      easingLabel.textContent = easingMeta.label;
    }
    document.querySelectorAll<HTMLButtonElement>('[data-kf-easing]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.kfEasing === svc.selectedEasing);
    });

    // Bottom timeline dock controls
    const btnPlay = document.getElementById('btnKfDockPlay');
    if (btnPlay) {
      btnPlay.innerHTML = svc.isPlaying
        ? '<i class="app-icon" data-lucide="pause"></i>'
        : '<i class="app-icon" data-lucide="play"></i>';
      btnPlay.title = svc.isPlaying ? 'Pause' : 'Play';
      btnPlay.classList.toggle('active', svc.isPlaying);
    }

    const btnAutoKey = document.getElementById('btnKfDockAutoKey');
    if (btnAutoKey) {
      btnAutoKey.classList.toggle('active', svc.autoKey);
    }

    const dockClipBadge = document.getElementById('kfDockClipBadge');
    if (dockClipBadge) {
      dockClipBadge.textContent = `${clip.name} · ${clip.tracks.length} track${clip.tracks.length === 1 ? '' : 's'}`;
    }

    this.refreshTimelinePlayheadOnly();
    this.renderTimelineTracks(clip);
    if (dialog && !dialogHidden) this.app.refreshIcons(dialog);
    if (dock && !dockHidden) this.app.refreshIcons(dock);
  }

  private renderTimelineTracks(clip: ReturnType<KeyframeAnimatorUIService['app']['service']['keyframeAnimationService']['ensureDefaultClip']>): void {
    const container = document.getElementById('kfTimelineRows');
    const ruler = document.getElementById('kfTimelineRuler');
    const svc = this.app.service.keyframeAnimationService;
    if (!container) return;

    // Render ruler ticks
    if (ruler) {
      const tickCount = 6;
      const ticks: string[] = [];
      for (let i = 0; i <= tickCount; i++) {
        const frac = i / tickCount;
        const sec = frac * clip.duration;
        ticks.push(
          `<span class="kf-ruler-tick" style="left: ${(frac * 100).toFixed(2)}%">${sec.toFixed(1)}s</span>`
        );
      }
      ruler.innerHTML = ticks.join('');
    }

    if (clip.tracks.length === 0) {
      container.innerHTML =
        '<div class="kf-timeline-empty">Select a mesh and click <strong>+ Key</strong> or pick a <strong>Motion Preset</strong> to start animating.</div>';
      return;
    }

    const sceneMeshes = this.app.service.scene.meshes
      .filter(
        (m) =>
          !m.isDisposed() &&
          !m.name.startsWith('__') &&
          m !== this.app.service.gridMesh &&
          !this.app.service.isEditorHelper(m) &&
          m.getTotalVertices() > 0
      )
      .map((m) => m.name);

    container.innerHTML = clip.tracks
      .map((tr, trackIdx) => {
        const diamonds = tr.keyframes
          .map((kf) => {
            const pct = clip.duration > 0 ? Math.max(0, Math.min(100, (kf.time / clip.duration) * 100)) : 0;
            const isSel =
              svc.selectedKeyframeTime !== null &&
              Math.abs(svc.selectedKeyframeTime - kf.time) < 0.015;
            return `<button type="button" class="kf-diamond ${isSel ? 'selected' : ''}" data-kf-diamond="${kf.time}" data-kf-mesh="${tr.meshName}" data-kf-easing="${kf.easing}" style="left: ${pct.toFixed(2)}%" title="${tr.meshName} @ ${kf.time.toFixed(2)}s (${kf.easing})"></button>`;
          })
          .join('');
        const options = Array.from(new Set([tr.meshName, ...sceneMeshes]))
          .map(
            (name) =>
              `<option value="${name.replace(/"/g, '&quot;')}" ${name === tr.meshName ? 'selected' : ''}>${name}</option>`
          )
          .join('');
        return `
        <div class="kf-track-row">
          <div class="kf-track-label" title="Assign mesh for this track">
            <select class="tool-select kf-track-mesh-select" data-kf-track-idx="${trackIdx}" aria-label="Target mesh for track ${trackIdx + 1}">
              ${options}
            </select>
          </div>
          <div class="kf-track-lane">${diamonds}</div>
        </div>`;
      })
      .join('');

    container.querySelectorAll<HTMLSelectElement>('.kf-track-mesh-select').forEach((sel) => {
      sel.addEventListener('change', () => {
        const idx = parseInt(sel.dataset.kfTrackIdx || '-1', 10);
        if (idx >= 0 && svc.reassignTrackMesh(idx, sel.value)) {
          this.app.service.events.onToast?.(`Assigned track to "${sel.value}"`, 'success');
        }
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-kf-diamond]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const t = parseFloat(btn.dataset.kfDiamond || '0');
        const ease = btn.dataset.kfEasing as EasingType;
        svc.pause();
        svc.selectedKeyframeTime = t;
        if (ease) svc.selectedEasing = ease;
        svc.evaluateAtTime(t);
        this.refreshUI();
      });
    });
  }
}
