import { AbstractEditorTool } from './AbstractEditorTool';

/**
 * Character Animation Tool.
 * Mixamo-style skeletal animation library, live parameter tuning (Speed, Intensity,
 * Arm Space, Posture, Mirror, In-Place), multi-clip stack with smooth crossfading,
 * AI Pose/Motion generator, and Mixamo GLB / BVH / Motion Pack retargeting.
 */
export class CharacterAnimationEditorTool extends AbstractEditorTool {
  public readonly name = 'character_animation';
  public readonly dialogId = 'dialog-character-animation';
  public readonly triggerButtonId = 'btnToggleCharacterAnimation';
  public readonly menuId = 'menuTools';
  public readonly menuLabel = 'Character Animation';
  public readonly category = 'Characters';
  public readonly icon = 'person-standing';
  public readonly order = 16;
  public readonly defaultOpen = true;
  public readonly description =
    'Apply Mixamo-style skeletal animations, tune speed/arm space/posture live, retarget Mixamo GLB/BVH clips, or generate character motions with AI.';

  public readonly helpText = `
<h4><i class="app-icon" data-lucide="info"></i> Overview</h4>
<p>The <strong>Character Animation</strong> tool brings rigged characters (Humanoid, Quadruped, and Spine/Prop Chains) to life with instant previewable skeletal clips, Mixamo-style live tuning sliders, AI motion generation, and external BVH/GLB retargeting.</p>

<h4><i class="app-icon" data-lucide="play"></i> Mixamo-Style Workflow</h4>
<ul>
  <li><strong>1-Click Preview:</strong> Click any clip card (<em>Idle</em>, <em>Walk</em>, <em>Run</em>, <em>Jump</em>, <em>Sword Slash</em>, <em>Wave</em>, etc.) to preview it live on your rigged character.</li>
  <li><strong>Live Tuning:</strong> Adjust <em>Speed</em>, <em>Intensity</em>, <em>Arm Space</em> (prevents arm clipping on bulky characters), <em>Posture</em>, <em>Mirror L/R</em>, and <em>In-Place</em> in real time.</li>
  <li><strong>Add to Character Stack:</strong> Click <strong>+ Add Clip</strong> to bake the clip into a permanent <code>AnimationGroup</code>. Add multiple clips (e.g. Idle + Walk + Jump) for a single game-ready GLB export.</li>
  <li><strong>Crossfade Test:</strong> Click any applied clip in the stack to test smooth blended transitions.</li>
</ul>

<h4><i class="app-icon" data-lucide="upload"></i> Retarget Mixamo GLB / BVH / Motion Packs</h4>
<ul>
  <li>Import your own <strong>Mixamo (.glb/.gltf)</strong>, <strong>BVH mocap (.bvh)</strong>, or compact <strong>Motion Pack (.anim.json)</strong> files. Bone hierarchies are mapped automatically (with optional AI Bone Mapping fallback).</li>
</ul>

<h4><i class="app-icon" data-lucide="wand-2"></i> AI Motion Generator</h4>
<ul>
  <li>Describe custom character motions in English (e.g. <em>"Tired zombie walk"</em> or <em>"Excited victory jump"</em>) to synthesize keyframed skeletal poses directly onto your rig.</li>
</ul>
`.trim();

  public isActive(app: any): boolean {
    return Boolean(app?.service?.characterAnimationService?.hasActivePreview?.());
  }

  public onOpen(app: any): void {
    app.characterAnimationUI?.refreshUI();
  }

  public onMaximize(app: any): void {
    app.characterAnimationUI?.refreshUI();
  }

  public onMinimize(app: any): void {
    this.stopPreviewIfActive(app);
  }

  public onDeactivate(app: any): void {
    this.stopPreviewIfActive(app);
  }

  public onClose(app: any): void {
    this.stopPreviewIfActive(app);
  }

  public onUpdateUI(app: any): void {
    app.characterAnimationUI?.refreshUI();
  }

  private stopPreviewIfActive(app: any): void {
    app?.characterAnimationUI?.cancelPendingPreview?.();
    const charSvc = app?.service?.characterAnimationService;
    if (charSvc?.hasActivePreview?.()) {
      charSvc.stopPreview(true);
      app?.characterAnimationUI?.refreshUI?.();
    }
  }
}
