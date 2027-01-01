import { renderEditorIcons } from '../utils/editorIcons';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export type Vector3Axis = 'x' | 'y' | 'z';

export type Vector3ChangeSource =
  | 'scrub'
  | 'input'
  | 'step'
  | 'wheel'
  | 'reset'
  | 'preset'
  | 'paste'
  | 'api';

export interface Vector3ChangeDetail {
  axis?: Vector3Axis;
  source: Vector3ChangeSource;
  previousValue: Vec3Like;
}

export interface Vector3ControlAction {
  id: string;
  icon: string;
  title: string;
  ariaLabel?: string;
  onClick: (control: Vector3Control) => void;
}

export interface Vector3ControlOptions {
  /** Optional element ID applied to the root element */
  id?: string;
  /** Visible section label (e.g. "Position", "Rotation", "Scale", "Pivot") */
  label?: string;
  /** Optional Lucide icon name shown before the label */
  icon?: string;
  /** Optional unit badge / suffix (e.g. "°", "m") */
  unit?: string;
  /** Initial vector value (default: { x: 0, y: 0, z: 0 }) */
  value?: Vec3Like;
  /** Default value used by Reset button and double-click axis reset (default: { x: 0, y: 0, z: 0 }) */
  defaultValue?: Vec3Like;
  /** Base increment for scrubbing, arrow keys, and wheel (default: 0.05) */
  step?: number;
  /** Fine increment when holding Shift (default: step * 0.1) */
  fineStep?: number;
  /** Coarse/snap increment when holding Ctrl/Meta (default: step * 10) */
  coarseStep?: number;
  /** Horizontal pointer pixels per step while scrubbing (default: 4) */
  dragPixelsPerStep?: number;
  /** Minimum value (uniform or per-axis) */
  min?: number | Partial<Vec3Like>;
  /** Maximum value (uniform or per-axis) */
  max?: number | Partial<Vec3Like>;
  /** Maximum decimal places when formatting values (default: 3) */
  precision?: number;
  /** Custom display labels for the 3 axes (default: ['X', 'Y', 'Z']) */
  axisLabels?: [string, string, string];
  /** Show an axis-link / uniform-lock toggle button in the header */
  linkable?: boolean;
  /** Initial linked state when linkable is true (default: false) */
  linked?: boolean;
  /** How linked axes update when one axis changes (default: 'proportional') */
  linkMode?: 'proportional' | 'equal';
  /** Show reset-to-default button in the header (default: true) */
  showReset?: boolean;
  /** Show copy-vector button in the header (default: false) */
  showCopy?: boolean;
  /** Disable all user interaction */
  disabled?: boolean;
  /** Prevent editing while keeping values readable/copyable */
  readOnly?: boolean;
  /** Use denser vertical spacing */
  compact?: boolean;
  /** Additional CSS class(es) on the root element */
  className?: string;
  /** Optional custom quick-action icon buttons rendered in the header */
  actions?: Vector3ControlAction[];
  /** Fired continuously on live edits (scrubbing, stepping, committing) */
  onChange?: (value: Vec3Like, detail: Vector3ChangeDetail) => void;
  /** Fired once when an edit gesture completes (pointerup, blur, Enter, step, reset) */
  onCommit?: (value: Vec3Like, detail: Vector3ChangeDetail) => void;
  /** Fired when pointer scrubbing starts or ends */
  onDragStateChange?: (dragging: boolean) => void;
}

const AXES: readonly Vector3Axis[] = ['x', 'y', 'z'];

let nextControlInstanceId = 1;

function cloneVec3(v: Vec3Like): Vec3Like {
  return { x: v.x, y: v.y, z: v.z };
}

function normalizeZero(n: number): number {
  return Object.is(n, -0) || Math.abs(n) < 1e-12 ? 0 : n;
}

/**
 * Safe recursive-descent math expression evaluator (no eval / Function).
 * Supports +, -, *, /, ^, %, parentheses, constants (pi, tau),
 * and relative prefix operators (+=, -=, *=, /=) against `currentValue`.
 */
export function evaluateNumericExpression(rawInput: string, currentValue: number = 0): number | null {
  let expr = rawInput.trim();
  if (!expr) return null;

  // Allow European comma decimal separator when no comma-separated list is intended
  if (expr.includes(',') && !expr.includes('.')) {
    expr = expr.replace(/,/g, '.');
  }

  // Support relative shorthand like "+=0.5", "-=15", "*=2", "/=4"
  const relMatch = expr.match(/^([+\-*/])=\s*(.+)$/);
  if (relMatch) {
    const op = relMatch[1];
    const rhs = evaluateNumericExpression(relMatch[2], currentValue);
    if (rhs === null || !Number.isFinite(rhs)) return null;
    if (op === '+') return normalizeZero(currentValue + rhs);
    if (op === '-') return normalizeZero(currentValue - rhs);
    if (op === '*') return normalizeZero(currentValue * rhs);
    if (op === '/') return rhs === 0 ? null : normalizeZero(currentValue / rhs);
  }

  // Strip trailing unit symbols like ° or deg
  expr = expr.replace(/°/g, '').trim();

  // Tokenize
  type Token =
    | { type: 'num'; value: number }
    | { type: 'op'; value: string }
    | { type: 'lparen' }
    | { type: 'rparen' };

  const tokens: Token[] = [];
  let i = 0;
  const len = expr.length;

  while (i < len) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Number literal (including scientific notation like 1e-3)
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < len && expr[i + 1] >= '0' && expr[i + 1] <= '9')) {
      let start = i;
      while (i < len && ((expr[i] >= '0' && expr[i] <= '9') || expr[i] === '.')) i++;
      if (i < len && (expr[i] === 'e' || expr[i] === 'E')) {
        let expIdx = i + 1;
        if (expIdx < len && (expr[expIdx] === '+' || expr[expIdx] === '-')) expIdx++;
        if (expIdx < len && expr[expIdx] >= '0' && expr[expIdx] <= '9') {
          i = expIdx;
          while (i < len && expr[i] >= '0' && expr[i] <= '9') i++;
        }
      }
      const num = Number(expr.slice(start, i));
      if (!Number.isFinite(num)) return null;
      tokens.push({ type: 'num', value: num });
      continue;
    }

    // Identifiers (pi, tau)
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
      let start = i;
      while (i < len && ((expr[i] >= 'a' && expr[i] <= 'z') || (expr[i] >= 'A' && expr[i] <= 'Z'))) i++;
      const ident = expr.slice(start, i).toLowerCase();
      if (ident === 'pi') {
        tokens.push({ type: 'num', value: Math.PI });
      } else if (ident === 'tau') {
        tokens.push({ type: 'num', value: Math.PI * 2 });
      } else {
        return null;
      }
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^' || ch === '%') {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    return null;
  }

  if (tokens.length === 0) return null;

  let pos = 0;
  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token => tokens[pos++];

  const parseExpression = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (peek()?.type === 'op' && ((peek() as any).value === '+' || (peek() as any).value === '-')) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parsePower();
    if (left === null) return null;
    while (peek()?.type === 'op' && ((peek() as any).value === '*' || (peek() as any).value === '/')) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parsePower();
      if (right === null) return null;
      if (op === '/') {
        if (right === 0) return null;
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  };

  const parsePower = (): number | null => {
    let base = parseUnary();
    if (base === null) return null;
    if (peek()?.type === 'op' && (peek() as any).value === '^') {
      consume();
      const exp = parsePower();
      if (exp === null) return null;
      base = Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number | null => {
    const t = peek();
    if (t?.type === 'op' && (t.value === '+' || t.value === '-')) {
      consume();
      const val = parseUnary();
      if (val === null) return null;
      return t.value === '-' ? -val : val;
    }
    return parsePostfix();
  };

  const parsePostfix = (): number | null => {
    let val = parsePrimary();
    if (val === null) return null;
    while (peek()?.type === 'op' && (peek() as any).value === '%') {
      consume();
      val = val / 100;
    }
    return val;
  };

  const parsePrimary = (): number | null => {
    const t = peek();
    if (!t) return null;
    if (t.type === 'num') {
      consume();
      return t.value;
    }
    if (t.type === 'lparen') {
      consume();
      const val = parseExpression();
      if (val === null || peek()?.type !== 'rparen') return null;
      consume();
      return val;
    }
    return null;
  };

  const result = parseExpression();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) {
    return null;
  }
  return normalizeZero(result);
}

/**
 * Reusable, CAD-grade Vector3 (X, Y, Z) UI control component.
 *
 * Features:
 * - Color-coded X / Y / Z axis cells with pointer-captured horizontal scrubbing
 * - Precision (`Shift` = fine) & Snap/Coarse (`Ctrl` / `Cmd` = coarse) modifiers while scrubbing or stepping
 * - Inline safe math expression evaluation (`1.5 + 0.25`, `90 / 2`, `*=2`, `pi`)
 * - Double-click any axis badge to reset that single axis; Reset button to reset full vector
 * - Optional proportional or equal Axis Lock toggle (ideal for Uniform Scale)
 * - Optional custom quick-action buttons in the header (e.g. Center Pivot, Bottom Center)
 * - Keyboard accessible (`Tab`, `ArrowUp`/`ArrowDown`, `Enter`, `Escape`) and theme-token compliant
 */
export class Vector3Control {
  public readonly element: HTMLElement;

  private readonly instanceId: number;
  private readonly options: Required<
    Pick<
      Vector3ControlOptions,
      | 'step'
      | 'fineStep'
      | 'coarseStep'
      | 'dragPixelsPerStep'
      | 'precision'
      | 'axisLabels'
      | 'linkable'
      | 'linkMode'
      | 'showReset'
      | 'showCopy'
      | 'compact'
    >
  > &
    Vector3ControlOptions;

  private value: Vec3Like;
  private defaultValue: Vec3Like;
  private linked: boolean;
  private disabled: boolean;
  private readOnly: boolean;
  private isScrubbing: boolean = false;
  private activeScrubCleanup: (() => void) | null = null;
  private destroyed: boolean = false;

  private readonly inputs: Record<Vector3Axis, HTMLInputElement>;
  private readonly cells: Record<Vector3Axis, HTMLElement>;
  private readonly handles: Record<Vector3Axis, HTMLElement>;
  private linkBtn: HTMLButtonElement | null = null;
  private resetBtn: HTMLButtonElement | null = null;
  private copyBtn: HTMLButtonElement | null = null;
  private labelEl: HTMLElement | null = null;
  private customActionButtons: Map<string, HTMLButtonElement> = new Map();

  constructor(options: Vector3ControlOptions = {}) {
    this.instanceId = nextControlInstanceId++;
    const step = typeof options.step === 'number' && options.step > 0 ? options.step : 0.05;

    this.options = {
      ...options,
      step,
      fineStep: typeof options.fineStep === 'number' && options.fineStep > 0 ? options.fineStep : step * 0.1,
      coarseStep: typeof options.coarseStep === 'number' && options.coarseStep > 0 ? options.coarseStep : step * 10,
      dragPixelsPerStep:
        typeof options.dragPixelsPerStep === 'number' && options.dragPixelsPerStep > 0
          ? options.dragPixelsPerStep
          : 4,
      precision: typeof options.precision === 'number' && options.precision >= 0 ? Math.min(8, Math.round(options.precision)) : 3,
      axisLabels: options.axisLabels ?? ['X', 'Y', 'Z'],
      linkable: Boolean(options.linkable),
      linkMode: options.linkMode ?? 'proportional',
      showReset: options.showReset !== false,
      showCopy: Boolean(options.showCopy),
      compact: Boolean(options.compact),
    };

    this.defaultValue = cloneVec3(options.defaultValue ?? { x: 0, y: 0, z: 0 });
    this.value = this.clampVector(cloneVec3(options.value ?? this.defaultValue));
    this.linked = Boolean(options.linked);
    this.disabled = Boolean(options.disabled);
    this.readOnly = Boolean(options.readOnly);

    this.element = document.createElement('div');
    this.element.className = this.buildRootClassName();
    if (options.id) {
      this.element.id = options.id;
    }
    this.element.setAttribute('role', 'group');
    if (options.label) {
      this.element.setAttribute('aria-label', options.label);
    }

    const hasHeader =
      Boolean(options.label) ||
      this.options.linkable ||
      this.options.showReset ||
      this.options.showCopy ||
      Boolean(options.actions && options.actions.length > 0);

    if (hasHeader) {
      this.element.appendChild(this.buildHeader());
    }

    const grid = document.createElement('div');
    grid.className = 'vec3-grid';

    const inputs = {} as Record<Vector3Axis, HTMLInputElement>;
    const cells = {} as Record<Vector3Axis, HTMLElement>;
    const handles = {} as Record<Vector3Axis, HTMLElement>;

    AXES.forEach((axis, idx) => {
      const { cell, handle, input } = this.buildAxisCell(axis, this.options.axisLabels[idx]);
      inputs[axis] = input;
      cells[axis] = cell;
      handles[axis] = handle;
      grid.appendChild(cell);
    });

    this.inputs = inputs;
    this.cells = cells;
    this.handles = handles;
    this.element.appendChild(grid);

    this.syncDisplay(true);
    this.syncInteractiveState();
    this.refreshIcons();
  }

  private buildRootClassName(): string {
    const classes = ['vec3-control'];
    if (this.options.compact) classes.push('is-compact');
    if (this.disabled) classes.push('is-disabled');
    if (this.readOnly) classes.push('is-readonly');
    if (this.linked) classes.push('is-linked');
    if (this.options.className) classes.push(this.options.className);
    return classes.join(' ');
  }

  private buildHeader(): HTMLElement {
    const header = document.createElement('div');
    header.className = 'vec3-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'vec3-title-wrap';

    if (this.options.icon) {
      const iconEl = document.createElement('i');
      iconEl.className = 'app-icon vec3-title-icon';
      iconEl.setAttribute('data-lucide', this.options.icon);
      iconEl.setAttribute('aria-hidden', 'true');
      titleWrap.appendChild(iconEl);
    }

    if (this.options.label) {
      const labelEl = document.createElement('span');
      labelEl.className = 'vec3-label';
      labelEl.textContent = this.options.label;
      this.labelEl = labelEl;
      if (this.options.unit) {
        labelEl.textContent += (' ' + this.options.unit);
      }
      titleWrap.appendChild(labelEl);
    }

    header.appendChild(titleWrap);

    const tools = document.createElement('div');
    tools.className = 'vec3-actions';

    if (this.options.actions && this.options.actions.length > 0) {
      for (const action of this.options.actions) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'vec3-icon-btn';
        btn.dataset.vec3Action = action.id;
        btn.title = action.title;
        btn.setAttribute('aria-label', action.ariaLabel ?? action.title);
        btn.innerHTML = `<i class="app-icon" data-lucide="${action.icon}"></i>`;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.disabled) return;
          action.onClick(this);
        });
        this.customActionButtons.set(action.id, btn);
        tools.appendChild(btn);
      }
    }

    if (this.options.linkable) {
      const linkBtn = document.createElement('button');
      linkBtn.type = 'button';
      linkBtn.className = 'vec3-icon-btn vec3-link-btn';
      linkBtn.dataset.vec3Link = 'true';
      linkBtn.setAttribute('aria-pressed', String(this.linked));
      linkBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.disabled || this.readOnly) return;
        this.setLinked(!this.linked);
      });
      this.linkBtn = linkBtn;
      this.updateLinkButtonUI();
      tools.appendChild(linkBtn);
    }

    if (this.options.showCopy) {
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'vec3-icon-btn';
      copyBtn.dataset.vec3Copy = 'true';
      copyBtn.title = `Copy ${this.options.label || 'Vector3'} as x, y, z`;
      copyBtn.setAttribute('aria-label', copyBtn.title);
      copyBtn.innerHTML = '<i class="app-icon" data-lucide="copy"></i>';
      copyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const text = `${this.formatNumber(this.value.x)}, ${this.formatNumber(this.value.y)}, ${this.formatNumber(this.value.z)}`;
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(text).catch(() => {});
        }
      });
      this.copyBtn = copyBtn;
      tools.appendChild(copyBtn);
    }

    if (this.options.showReset) {
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'vec3-icon-btn vec3-reset-btn';
      resetBtn.dataset.vec3Reset = 'true';
      const defLabel = `${this.formatNumber(this.defaultValue.x)}, ${this.formatNumber(this.defaultValue.y)}, ${this.formatNumber(this.defaultValue.z)}`;
      resetBtn.title = `Reset ${this.options.label || 'vector'} to (${defLabel})`;
      resetBtn.setAttribute('aria-label', resetBtn.title);
      resetBtn.innerHTML = '<i class="app-icon" data-lucide="rotate-ccw"></i>';
      resetBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.disabled || this.readOnly) return;
        this.reset();
      });
      this.resetBtn = resetBtn;
      tools.appendChild(resetBtn);
    }

    if (tools.childElementCount > 0) {
      header.appendChild(tools);
    }

    return header;
  }

  private buildAxisCell(
    axis: Vector3Axis,
    axisLabel: string
  ): { cell: HTMLElement; handle: HTMLElement; input: HTMLInputElement } {
    const inputId = `vec3-${this.instanceId}-${axis}`;
    const cell = document.createElement('div');
    cell.className = `vec3-cell axis-${axis}`;
    cell.dataset.axis = axis;

    const handle = document.createElement('label');
    handle.className = `vec3-axis-handle axis-${axis}`;
    handle.setAttribute('for', inputId);
    handle.textContent = axisLabel;
    handle.title = `Drag to scrub ${axisLabel} (Shift: fine, Ctrl: snap) · Double-click to reset`;

    const input = document.createElement('input');
    input.type = 'text';
    input.id = inputId;
    input.className = 'vec3-input';
    input.dataset.axis = axis;
    input.setAttribute('inputmode', 'decimal');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('autocapitalize', 'none');
    input.spellcheck = false;
    input.setAttribute('enterkeyhint', axis === 'z' ? 'done' : 'next');
    input.setAttribute(
      'aria-label',
      this.options.label ? `${this.options.label} ${axisLabel}` : axisLabel
    );

    this.attachHandleEvents(axis, handle, input);
    this.attachInputEvents(axis, input);

    cell.appendChild(handle);
    cell.appendChild(input);

    return { cell, handle, input };
  }

  private attachHandleEvents(axis: Vector3Axis, handle: HTMLElement, input: HTMLInputElement): void {
    // Double-click axis badge resets ONLY that axis to defaultValue[axis]
    handle.addEventListener('dblclick', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.disabled || this.readOnly) return;
      const prev = cloneVec3(this.value);
      const next = this.applyAxisChange(prev, axis, this.defaultValue[axis], prev);
      if (!this.vectorsEqual(prev, next)) {
        this.value = next;
        this.syncDisplay(true);
        this.emitChange(axis, 'reset', prev);
        this.emitCommit(axis, 'reset', prev);
      }
    });

    handle.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0 || this.disabled || this.readOnly) return;
      e.preventDefault();

      const startX = e.clientX;
      const startValue = cloneVec3(this.value);
      const pointerId = e.pointerId;
      let hasMoved = false;

      const onPointerMove = (moveEvt: PointerEvent) => {
        const dx = moveEvt.clientX - startX;
        if (!hasMoved && Math.abs(dx) < 2) return;

        if (!hasMoved) {
          hasMoved = true;
          this.setScrubbingState(true, axis);
        }

        const effectiveStep = this.resolveStep(moveEvt.shiftKey, moveEvt.ctrlKey || moveEvt.metaKey);
        const steps = dx / this.options.dragPixelsPerStep;
        let rawTarget = startValue[axis] + steps * effectiveStep;

        if (moveEvt.ctrlKey || moveEvt.metaKey) {
          rawTarget = Math.round(rawTarget / effectiveStep) * effectiveStep;
        }

        const prev = cloneVec3(this.value);
        const next = this.applyAxisChange(startValue, axis, rawTarget, startValue);
        if (!this.vectorsEqual(prev, next)) {
          this.value = next;
          this.syncDisplay(true);
          this.emitChange(axis, 'scrub', startValue);
        }
      };

      const finishScrub = (cancelled: boolean) => {
        cleanup();
        if (hasMoved) {
          if (cancelled) {
            this.value = cloneVec3(startValue);
            this.syncDisplay(true);
            this.emitChange(axis, 'scrub', startValue);
          } else if (!this.vectorsEqual(startValue, this.value)) {
            this.emitCommit(axis, 'scrub', startValue);
          }
          this.setScrubbingState(false, axis);
        } else {
          // Simple click on axis label focuses and selects its input
          input.focus();
          input.select();
        }
      };

      const onPointerUp = () => finishScrub(false);
      const onPointerCancel = () => finishScrub(true);
      const onKeyDown = (keyEvt: KeyboardEvent) => {
        if (keyEvt.key === 'Escape') {
          keyEvt.preventDefault();
          finishScrub(true);
        }
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        window.removeEventListener('keydown', onKeyDown, true);
        if (typeof handle.releasePointerCapture === 'function') {
          try {
            if (handle.hasPointerCapture?.(pointerId)) {
              handle.releasePointerCapture(pointerId);
            }
          } catch {
            // Ignore pointer capture release errors in synthetic environments
          }
        }
        if (this.activeScrubCleanup === cleanup) {
          this.activeScrubCleanup = null;
        }
      };

      this.activeScrubCleanup = cleanup;
      if (typeof handle.setPointerCapture === 'function') {
        try {
          handle.setPointerCapture(pointerId);
        } catch {
          // Ignore if synthetic PointerEvent has no active pointer
        }
      }
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
      window.addEventListener('keydown', onKeyDown, true);
    });
  }

  private attachInputEvents(axis: Vector3Axis, input: HTMLInputElement): void {
    let focusStartValue: Vec3Like | null = null;
    let skipBlurCommit = false;

    input.addEventListener('focus', () => {
      focusStartValue = cloneVec3(this.value);
      skipBlurCommit = false;
      this.cells[axis].classList.add('is-focused');
      // Select text for instant numeric overwrite
      requestAnimationFrame(() => {
        if (document.activeElement === input) {
          input.select();
        }
      });
    });

    input.addEventListener('blur', () => {
      this.cells[axis].classList.remove('is-focused');
      if (skipBlurCommit) {
        skipBlurCommit = false;
        focusStartValue = null;
        return;
      }
      this.commitTextInput(axis, input, focusStartValue ?? cloneVec3(this.value));
      focusStartValue = null;
    });

    input.addEventListener('input', () => {
      input.removeAttribute('aria-invalid');
      this.cells[axis].classList.remove('is-invalid');
    });

    input.addEventListener('keydown', (e: KeyboardEvent) => {
      if (this.disabled || this.readOnly) return;

      // IME-safe Enter check
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        const prev = focusStartValue ?? cloneVec3(this.value);
        const committed = this.commitTextInput(axis, input, prev);
        if (committed) {
          focusStartValue = cloneVec3(this.value);
          input.select();
        }
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        skipBlurCommit = true;
        if (focusStartValue) {
          this.value = cloneVec3(focusStartValue);
        }
        input.removeAttribute('aria-invalid');
        this.cells[axis].classList.remove('is-invalid');
        this.syncDisplay(true);
        input.blur();
        return;
      }

      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const dir = e.key === 'ArrowUp' ? 1 : -1;
        const delta = dir * this.resolveStep(e.shiftKey, e.ctrlKey || e.metaKey);
        const prev = cloneVec3(this.value);
        const parsedCurrent = evaluateNumericExpression(input.value, this.value[axis]);
        const baseAxisVal = parsedCurrent !== null ? parsedCurrent : this.value[axis];
        const next = this.applyAxisChange(prev, axis, baseAxisVal + delta, prev);
        if (!this.vectorsEqual(prev, next)) {
          this.value = next;
          focusStartValue = cloneVec3(next);
          this.syncDisplay(true);
          this.emitChange(axis, 'step', prev);
          this.emitCommit(axis, 'step', prev);
        }
        input.select();
      }
    });

    // Support pasting "x, y, z" or "x y z" directly into any axis field
    input.addEventListener('paste', (e: ClipboardEvent) => {
      if (this.disabled || this.readOnly) return;
      const text = e.clipboardData?.getData('text')?.trim();
      if (!text) return;
      const parsedVec = this.parseVectorPaste(text);
      if (parsedVec) {
        e.preventDefault();
        const prev = cloneVec3(this.value);
        const next = this.clampVector(parsedVec);
        if (!this.vectorsEqual(prev, next)) {
          this.value = next;
          focusStartValue = cloneVec3(next);
          this.syncDisplay(true);
          this.emitChange(undefined, 'paste', prev);
          this.emitCommit(undefined, 'paste', prev);
        }
      }
    });

    // Mouse wheel nudging ONLY while the input is explicitly focused
    input.addEventListener(
      'wheel',
      (e: WheelEvent) => {
        if (this.disabled || this.readOnly || document.activeElement !== input) return;
        e.preventDefault();
        const dir = e.deltaY < 0 ? 1 : -1;
        const delta = dir * this.resolveStep(e.shiftKey, e.ctrlKey || e.metaKey);
        const prev = cloneVec3(this.value);
        const next = this.applyAxisChange(prev, axis, prev[axis] + delta, prev);
        if (!this.vectorsEqual(prev, next)) {
          this.value = next;
          focusStartValue = cloneVec3(next);
          this.syncDisplay(true);
          this.emitChange(axis, 'wheel', prev);
          this.emitCommit(axis, 'wheel', prev);
        }
      },
      { passive: false }
    );
  }

  private parseVectorPaste(text: string): Vec3Like | null {
    const cleaned = text.replace(/^[(\[{]\s*|\s*[)\]}]$/g, '').trim();
    const parts = cleaned.includes(',') ? cleaned.split(',') : cleaned.split(/\s+/);
    if (parts.length !== 3) return null;
    const nums = parts.map((p) => Number(p.trim()));
    if (nums.some((n) => !Number.isFinite(n))) return null;
    return { x: nums[0], y: nums[1], z: nums[2] };
  }

  private commitTextInput(axis: Vector3Axis, input: HTMLInputElement, previousValue: Vec3Like): boolean {
    if (this.disabled || this.readOnly) {
      this.syncDisplay(true);
      return false;
    }

    const parsed = evaluateNumericExpression(input.value, this.value[axis]);
    if (parsed === null) {
      input.setAttribute('aria-invalid', 'true');
      this.cells[axis].classList.add('is-invalid');
      // Restore formatted valid number after brief visual cue on blur
      if (document.activeElement !== input) {
        input.removeAttribute('aria-invalid');
        this.cells[axis].classList.remove('is-invalid');
        this.syncDisplay(true);
      }
      return false;
    }

    input.removeAttribute('aria-invalid');
    this.cells[axis].classList.remove('is-invalid');

    const next = this.applyAxisChange(previousValue, axis, parsed, previousValue);
    this.value = next;
    this.syncDisplay(true);

    if (!this.vectorsEqual(previousValue, next)) {
      this.emitChange(axis, 'input', previousValue);
      this.emitCommit(axis, 'input', previousValue);
    }
    return true;
  }

  private applyAxisChange(
    base: Vec3Like,
    axis: Vector3Axis,
    rawAxisValue: number,
    reference: Vec3Like
  ): Vec3Like {
    const nextAxisVal = this.clampAxis(axis, this.roundForPrecision(rawAxisValue));

    if (!this.linked) {
      return {
        ...base,
        [axis]: nextAxisVal,
      };
    }

    if (this.options.linkMode === 'equal') {
      return this.clampVector({
        x: this.roundForPrecision(nextAxisVal),
        y: this.roundForPrecision(nextAxisVal),
        z: this.roundForPrecision(nextAxisVal),
      });
    }

    // Proportional linking (ideal for Scale)
    const refAxisVal = reference[axis];
    if (Math.abs(refAxisVal) > 1e-6) {
      const ratio = nextAxisVal / refAxisVal;
      return this.clampVector({
        x: axis === 'x' ? nextAxisVal : this.roundForPrecision(reference.x * ratio),
        y: axis === 'y' ? nextAxisVal : this.roundForPrecision(reference.y * ratio),
        z: axis === 'z' ? nextAxisVal : this.roundForPrecision(reference.z * ratio),
      });
    }

    // Fallback when reference axis was 0: apply uniform delta
    const delta = nextAxisVal - refAxisVal;
    return this.clampVector({
      x: axis === 'x' ? nextAxisVal : this.roundForPrecision(reference.x + delta),
      y: axis === 'y' ? nextAxisVal : this.roundForPrecision(reference.y + delta),
      z: axis === 'z' ? nextAxisVal : this.roundForPrecision(reference.z + delta),
    });
  }

  private resolveStep(fine: boolean, coarse: boolean): number {
    if (fine) return this.options.fineStep;
    if (coarse) return this.options.coarseStep;
    return this.options.step;
  }

  private getAxisMin(axis: Vector3Axis): number {
    const min = this.options.min;
    if (typeof min === 'number') return min;
    if (min && typeof min[axis] === 'number') return min[axis]!;
    return -Infinity;
  }

  private getAxisMax(axis: Vector3Axis): number {
    const max = this.options.max;
    if (typeof max === 'number') return max;
    if (max && typeof max[axis] === 'number') return max[axis]!;
    return Infinity;
  }

  private clampAxis(axis: Vector3Axis, val: number): number {
    if (!Number.isFinite(val)) return this.defaultValue[axis];
    const min = this.getAxisMin(axis);
    const max = this.getAxisMax(axis);
    return normalizeZero(Math.min(max, Math.max(min, val)));
  }

  private clampVector(v: Vec3Like): Vec3Like {
    return {
      x: this.clampAxis('x', v.x),
      y: this.clampAxis('y', v.y),
      z: this.clampAxis('z', v.z),
    };
  }

  private roundForPrecision(val: number): number {
    const factor = Math.pow(10, this.options.precision);
    return normalizeZero(Math.round(val * factor) / factor);
  }

  private formatNumber(val: number): string {
    const clean = this.roundForPrecision(val);
    if (this.options.precision === 0) return String(Math.round(clean));
    // Show concise decimals (trim trailing zeros while keeping clean readability)
    return String(Number(clean.toFixed(this.options.precision)));
  }

  private vectorsEqual(a: Vec3Like, b: Vec3Like): boolean {
    const eps = 1e-9;
    return Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps && Math.abs(a.z - b.z) <= eps;
  }

  private isAtDefault(): boolean {
    return this.vectorsEqual(this.value, this.defaultValue);
  }

  private setScrubbingState(dragging: boolean, axis: Vector3Axis): void {
    if (this.isScrubbing === dragging) return;
    this.isScrubbing = dragging;
    this.element.classList.toggle('is-scrubbing', dragging);
    this.cells[axis].classList.toggle('is-scrubbing', dragging);
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.toggle('vec3-body-scrubbing', dragging);
    }
    this.options.onDragStateChange?.(dragging);
  }

  private emitChange(axis: Vector3Axis | undefined, source: Vector3ChangeSource, previousValue: Vec3Like): void {
    const snapshot = cloneVec3(this.value);
    const detail: Vector3ChangeDetail = { axis, source, previousValue: cloneVec3(previousValue) };
    this.options.onChange?.(snapshot, detail);
    this.element.dispatchEvent(
      new CustomEvent('vec3-change', {
        bubbles: true,
        detail: { value: snapshot, ...detail },
      })
    );
  }

  private emitCommit(axis: Vector3Axis | undefined, source: Vector3ChangeSource, previousValue: Vec3Like): void {
    const snapshot = cloneVec3(this.value);
    const detail: Vector3ChangeDetail = { axis, source, previousValue: cloneVec3(previousValue) };
    this.options.onCommit?.(snapshot, detail);
    this.element.dispatchEvent(
      new CustomEvent('vec3-commit', {
        bubbles: true,
        detail: { value: snapshot, ...detail },
      })
    );
  }

  private syncDisplay(forceActiveInput: boolean = false): void {
    for (const axis of AXES) {
      const input = this.inputs[axis];
      if (!forceActiveInput && document.activeElement === input) continue;
      const formatted = this.formatNumber(this.value[axis]);
      if (input.value !== formatted) {
        input.value = formatted;
      }
    }
    this.updateResetButtonState();
  }

  private updateResetButtonState(): void {
    if (!this.resetBtn) return;
    const atDefault = this.isAtDefault();
    this.resetBtn.classList.toggle('is-modified', !atDefault);
    this.resetBtn.disabled = this.disabled || this.readOnly || atDefault;
  }

  private updateLinkButtonUI(): void {
    if (!this.linkBtn) return;
    this.linkBtn.classList.toggle('is-active', this.linked);
    this.linkBtn.setAttribute('aria-pressed', String(this.linked));
    const title = this.linked
      ? 'Axes locked (proportional uniform edit) — click to unlock'
      : 'Unlock/lock axes for proportional uniform edit';
    this.linkBtn.title = title;
    this.linkBtn.setAttribute('aria-label', title);
    this.linkBtn.innerHTML = `<i class="app-icon" data-lucide="${this.linked ? 'lock' : 'lock-open'}"></i>`;
    this.element.classList.toggle('is-linked', this.linked);
    this.refreshIcons();
  }

  private syncInteractiveState(): void {
    this.element.classList.toggle('is-disabled', this.disabled);
    this.element.classList.toggle('is-readonly', this.readOnly);
    for (const axis of AXES) {
      this.inputs[axis].disabled = this.disabled;
      this.inputs[axis].readOnly = this.readOnly;
    }
    if (this.linkBtn) this.linkBtn.disabled = this.disabled || this.readOnly;
    if (this.copyBtn) this.copyBtn.disabled = this.disabled;
    for (const btn of this.customActionButtons.values()) {
      btn.disabled = this.disabled;
    }
    this.updateResetButtonState();
  }

  private refreshIcons(): void {
    try {
      renderEditorIcons(this.element);
    } catch {
      // Ignore in headless/non-SVG environments
    }
  }

  /* =========================================================================
     PUBLIC API
     ========================================================================= */

  public getValue(): Vec3Like {
    return cloneVec3(this.value);
  }

  /**
   * Programmatically updates the displayed value without firing user change callbacks
   * unless `emit` is explicitly set to true.
   */
  public setValue(next: Vec3Like, opts: { emit?: boolean; forceActiveInput?: boolean } = {}): void {
    const prev = cloneVec3(this.value);
    const clamped = this.clampVector({
      x: Number.isFinite(next.x) ? next.x : this.value.x,
      y: Number.isFinite(next.y) ? next.y : this.value.y,
      z: Number.isFinite(next.z) ? next.z : this.value.z,
    });
    this.value = clamped;
    this.syncDisplay(Boolean(opts.forceActiveInput));
    if (opts.emit && !this.vectorsEqual(prev, clamped)) {
      this.emitChange(undefined, 'api', prev);
      this.emitCommit(undefined, 'api', prev);
    }
  }

  public setAxisValue(axis: Vector3Axis, val: number, opts: { emit?: boolean } = {}): void {
    if (!Number.isFinite(val)) return;
    const prev = cloneVec3(this.value);
    const next = this.clampVector({ ...this.value, [axis]: val });
    this.value = next;
    this.syncDisplay(false);
    if (opts.emit && !this.vectorsEqual(prev, next)) {
      this.emitChange(axis, 'api', prev);
      this.emitCommit(axis, 'api', prev);
    }
  }

  public setDefaultValue(nextDefault: Vec3Like): void {
    this.defaultValue = cloneVec3(nextDefault);
    this.updateResetButtonState();
  }

  public reset(): void {
    const prev = cloneVec3(this.value);
    const next = this.clampVector(cloneVec3(this.defaultValue));
    if (this.vectorsEqual(prev, next)) return;
    this.value = next;
    this.syncDisplay(true);
    this.emitChange(undefined, 'reset', prev);
    this.emitCommit(undefined, 'reset', prev);
  }

  public isLinked(): boolean {
    return this.linked;
  }

  public setLinked(linked: boolean): void {
    if (this.linked === linked) return;
    this.linked = linked;
    this.updateLinkButtonUI();
  }

  public isDisabled(): boolean {
    return this.disabled;
  }

  public setDisabled(disabled: boolean): void {
    if (this.disabled === disabled) return;
    this.disabled = disabled;
    if (disabled && this.activeScrubCleanup) {
      this.activeScrubCleanup();
      this.setScrubbingState(false, 'x');
    }
    this.syncInteractiveState();
  }

  public setReadOnly(readOnly: boolean): void {
    if (this.readOnly === readOnly) return;
    this.readOnly = readOnly;
    this.syncInteractiveState();
  }

  public setLabel(label: string): void {
    this.options.label = label;
    if (this.labelEl) this.labelEl.textContent = label;
    this.element.setAttribute('aria-label', label);
    AXES.forEach((axis, idx) => {
      this.inputs[axis].setAttribute('aria-label', `${label} ${this.options.axisLabels[idx]}`);
    });
  }

  public isDragging(): boolean {
    return this.isScrubbing;
  }

  public isAnyInputFocused(): boolean {
    const active = document.activeElement;
    return active === this.inputs.x || active === this.inputs.y || active === this.inputs.z;
  }

  public getInputElement(axis: Vector3Axis): HTMLInputElement {
    return this.inputs[axis];
  }

  public getHandleElement(axis: Vector3Axis): HTMLElement {
    return this.handles[axis];
  }

  public focusAxis(axis: Vector3Axis = 'x'): void {
    this.inputs[axis]?.focus();
    this.inputs[axis]?.select();
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.activeScrubCleanup) {
      this.activeScrubCleanup();
      this.activeScrubCleanup = null;
    }
    if (this.isScrubbing && typeof document !== 'undefined' && document.body) {
      document.body.classList.remove('vec3-body-scrubbing');
    }
    this.isScrubbing = false;
    this.element.remove();
  }
}

/**
 * Convenience helper to mount a `Vector3Control` into a container element.
 */
export function mountVector3Control(
  container: HTMLElement,
  options: Vector3ControlOptions = {}
): Vector3Control {
  const control = new Vector3Control(options);
  container.appendChild(control.element);
  return control;
}

/**
 * Form-Associated Custom Element wrapper `<mesh-vector3-input>` so declarative HTML/EJS UIs
 * can embed `Vector3Control` directly with native `<form>` integration and standard
 * `input` / `change` events.
 *
 * Example:
 * ```html
 * <mesh-vector3-input
 *   name="position"
 *   label="Position"
 *   icon="move"
 *   step="0.05"
 *   value="0, 1, 0"
 * ></mesh-vector3-input>
 * ```
 */
export class MeshVector3InputElement extends HTMLElement {
  public static readonly formAssociated = true;

  public static get observedAttributes(): string[] {
    return [
      'label',
      'icon',
      'unit',
      'value',
      'default-value',
      'step',
      'fine-step',
      'coarse-step',
      'min',
      'max',
      'precision',
      'linkable',
      'linked',
      'link-mode',
      'show-reset',
      'show-copy',
      'disabled',
      'readonly',
      'compact',
    ];
  }

  private internals: ElementInternals | null = null;
  private control: Vector3Control | null = null;

  constructor() {
    super();
    if (typeof this.attachInternals === 'function') {
      try {
        this.internals = this.attachInternals();
        if (this.internals) {
          this.internals.role = 'group';
        }
      } catch {
        this.internals = null;
      }
    }
  }

  private parseVec3Attr(raw: string | null, fallback: Vec3Like): Vec3Like {
    if (!raw) return cloneVec3(fallback);
    const parts = raw.split(/[,\s]+/).filter(Boolean).map(Number);
    if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
      return { x: parts[0], y: parts[1], z: parts[2] };
    }
    return cloneVec3(fallback);
  }

  private parseNumAttr(name: string): number | undefined {
    const raw = this.getAttribute(name);
    if (raw === null || raw.trim() === '') return undefined;
    const n = Number(raw);
    return Number.isFinite(n) ? n : undefined;
  }

  private syncFormValue(): void {
    if (!this.control || !this.internals || typeof this.internals.setFormValue !== 'function') return;
    const v = this.control.getValue();
    this.internals.setFormValue(`${v.x},${v.y},${v.z}`);
  }

  public connectedCallback(): void {
    if (this.control) return;
    const defaultValue = this.parseVec3Attr(this.getAttribute('default-value'), { x: 0, y: 0, z: 0 });
    const value = this.parseVec3Attr(this.getAttribute('value'), defaultValue);

    this.control = new Vector3Control({
      label: this.getAttribute('label') ?? undefined,
      icon: this.getAttribute('icon') ?? undefined,
      unit: this.getAttribute('unit') ?? undefined,
      value,
      defaultValue,
      step: this.parseNumAttr('step'),
      fineStep: this.parseNumAttr('fine-step'),
      coarseStep: this.parseNumAttr('coarse-step'),
      min: this.parseNumAttr('min'),
      max: this.parseNumAttr('max'),
      precision: this.parseNumAttr('precision'),
      linkable: this.hasAttribute('linkable'),
      linked: this.hasAttribute('linked'),
      linkMode: this.getAttribute('link-mode') === 'equal' ? 'equal' : 'proportional',
      showReset: this.getAttribute('show-reset') !== 'false',
      showCopy: this.hasAttribute('show-copy'),
      disabled: this.hasAttribute('disabled'),
      readOnly: this.hasAttribute('readonly'),
      compact: this.hasAttribute('compact'),
      onChange: () => {
        this.syncFormValue();
        const InputEvt = typeof InputEvent !== 'undefined' ? InputEvent : Event;
        this.dispatchEvent(new InputEvt('input', { bubbles: true, composed: true }));
      },
      onCommit: () => {
        this.syncFormValue();
        this.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      },
    });

    this.appendChild(this.control.element);
    this.syncFormValue();
  }

  public disconnectedCallback(): void {
    this.control?.destroy();
    this.control = null;
  }

  public attributeChangedCallback(name: string, _oldVal: string | null, newVal: string | null): void {
    if (!this.control) return;
    switch (name) {
      case 'value':
        this.control.setValue(this.parseVec3Attr(newVal, this.control.getValue()));
        this.syncFormValue();
        break;
      case 'default-value':
        this.control.setDefaultValue(this.parseVec3Attr(newVal, { x: 0, y: 0, z: 0 }));
        break;
      case 'label':
        if (newVal !== null) this.control.setLabel(newVal);
        break;
      case 'linked':
        this.control.setLinked(newVal !== null);
        break;
      case 'disabled':
        this.control.setDisabled(newVal !== null);
        break;
      case 'readonly':
        this.control.setReadOnly(newVal !== null);
        break;
      default:
        break;
    }
  }

  public formResetCallback(): void {
    this.control?.reset();
    this.syncFormValue();
  }

  public formDisabledCallback(disabled: boolean): void {
    this.control?.setDisabled(disabled);
  }

  public formStateRestoreCallback(state: string | File | FormData | null): void {
    if (typeof state === 'string' && this.control) {
      this.control.setValue(this.parseVec3Attr(state, this.control.getValue()));
      this.syncFormValue();
    }
  }

  public get vectorValue(): Vec3Like {
    return this.control?.getValue() ?? { x: 0, y: 0, z: 0 };
  }

  public set vectorValue(val: Vec3Like) {
    this.control?.setValue(val);
    this.syncFormValue();
  }

  public get value(): string {
    const v = this.vectorValue;
    return `${v.x},${v.y},${v.z}`;
  }

  public set value(raw: string) {
    if (!this.control) {
      this.setAttribute('value', raw);
      return;
    }
    this.control.setValue(this.parseVec3Attr(raw, this.control.getValue()));
    this.syncFormValue();
  }

  public get controller(): Vector3Control | null {
    return this.control;
  }
}

export function registerVector3ControlElement(tagName: string = 'mesh-vector3-input'): void {
  if (typeof window === 'undefined' || typeof customElements === 'undefined') return;
  if (!customElements.get(tagName)) {
    customElements.define(tagName, MeshVector3InputElement);
  }
}
