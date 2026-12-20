import { AbstractEditorTool } from './AbstractEditorTool';

/**
 * Keyframe Animator Tool.
 * Create transform animations (Position, Rotation, Scale) with easing curves,
 * 1-click motion presets, a bottom viewport timeline dock, and AI Prompt-to-Motion.
 */
export class KeyframeAnimatorEditorTool extends AbstractEditorTool {
  public readonly name = 'keyframe_animator';
  public readonly dialogId = 'dialog-keyframe-animator';
  public readonly triggerButtonId = 'btnToggleKeyframeAnimator';
  public readonly menuId = 'menuTools';
  public readonly menuLabel = 'Keyframe Animator';
  public readonly category = 'Animation';
  public readonly icon = 'sliders-horizontal';
  public readonly order = 15;
  public readonly defaultOpen = false;
  public readonly description =
    'Animate mesh position, rotation, and scale with keyframes, easing curves, 1-click presets, a bottom timeline bar, and AI prompt-to-motion.';

  public readonly helpText = `
<h4><i class="app-icon" data-lucide="info"></i> Overview</h4>
<p>The <strong>Keyframe Animator</strong> lets you animate any mesh or group of meshes using <strong>Position</strong>, <strong>Rotation</strong>, and <strong>Scale</strong> keyframes paired with expressive easing curves. All clips are baked into native Babylon.js <code>AnimationGroup</code> tracks ready for GLB/GLTF export.</p>

<h4><i class="app-icon" data-lucide="sparkles"></i> Quick Motion Presets</h4>
<ul>
  <li><strong>1-Click Presets:</strong> Select a mesh and click <em>Turntable Spin</em>, <em>Floating Hover</em>, <em>Bouncy Jump</em>, <em>Heartbeat Pulse</em>, <em>Pendulum Swing</em>, <em>Door / Lid Open</em>, <em>Impact Shake</em>, or <em>Collectible Coin</em>.</li>
  <li>All presets generate editable keyframes on the bottom timeline so you can tweak timing, easing, or poses afterward.</li>
</ul>

<h4><i class="app-icon" data-lucide="clock"></i> Bottom Viewport Timeline</h4>
<ul>
  <li><strong>Scrubbing:</strong> Drag the playhead along the bottom timeline bar to jump to any timestamp.</li>
  <li><strong>+ Keyframe / Auto-Key:</strong> Move, rotate, or scale your mesh with the 3D gizmos and click <strong>+ Key</strong> (or toggle <strong>Auto-Key</strong>) to record a keyframe at the current time.</li>
  <li><strong>Easing Curve Picker:</strong> Choose <em>Linear</em>, <em>Ease In/Out</em>, <em>Overshoot (Back)</em>, <em>Bounce</em>, or <em>Elastic</em> for the active keyframe segment.</li>
</ul>

<h4><i class="app-icon" data-lucide="wand-2"></i> AI Prompt-to-Motion</h4>
<ul>
  <li>Describe multi-mesh choreography in plain English (e.g. <em>"Open the lid smoothly in 0.8s with overshoot, then float the gem up and spin continuously"</em>).</li>
</ul>
`.trim();

  public onOpen(app: any): void {
    app.keyframeAnimatorUI?.setTimelineVisible(true);
    app.keyframeAnimatorUI?.refreshUI();
  }

  public onClose(app: any): void {
    app.service?.keyframeAnimationService?.pause();
    app.keyframeAnimatorUI?.setTimelineVisible(false);
  }

  public onMinimize(app: any): void {
    app.keyframeAnimatorUI?.setTimelineVisible(false);
  }

  public onMaximize(app: any): void {
    app.keyframeAnimatorUI?.setTimelineVisible(true);
    app.keyframeAnimatorUI?.refreshUI();
  }

  public onUpdateUI(app: any): void {
    app.keyframeAnimatorUI?.refreshUI();
  }
}
