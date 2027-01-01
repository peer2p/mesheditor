# Agent Guidelines: Language & Output Policy

## Strict English Language Requirement

**All code, GUI elements, user-facing text, tool labels, logs, prompts, comments, and documentation in this codebase MUST be strictly in English.**

### Rules:
1. **User Interface (GUI)**:
   - All labels, buttons, headers, tooltips, dialogs, quick prompts, badges, placeholders, and empty states MUST be written in English.
   - Never introduce German words (e.g., "Baue", "Schatztruhe", "Steinsäule", "Prompt eingeben", "Fehler", "Fertig", "Zahnrad", "Konto", "Speichern") into HTML templates, EJS templates, or DOM-manipulating code.

2. **System Prompts & AI Skills**:
   - All agent instructions, system prompts, skill descriptions, tool descriptions, and few-shot examples injected into LLMs must be authored in English.
   - When instructing models on what to output, ensure default fallback messages and confirmations are English (e.g., "Finished 3D mesh operations." instead of "Fertig.").

3. **Status Messages, Toasts & Errors**:
   - `events.onToast`, `events.onStatusChanged`, throw statements (`new Error(...)`), status badges, and console logs (`console.warn`, `console.error`, `console.log`) MUST be strictly in English.

4. **Code, Comments & Identifiers**:
   - Variable names, functions, classes, interfaces, comments, and commit messages MUST be in English.

5. **Conversational Communication**:
   - Even if the user communicates in German, code changes, UI additions, and runtime artifacts must remain strictly English.

## No Duplicate Implementations — Single Source of Truth & Delegation Policy

**Under NO circumstances may duplicate or parallel implementations of the same functionality be left behind in the codebase** (especially in core services such as `src/MeshEditorService.ts`, `src/MeshEditorApp.ts`, and `src/services/*`).

### Rules:
1. **Single Source of Truth**:
   - Whenever you introduce a newer, more general, or refactored implementation of an existing capability (e.g. pivot manipulation, transforms, selection, undo/redo recording, export, or UI controls), you MUST consolidate the logic into one canonical implementation.
2. **Delegate or Remove Legacy Code**:
   - Never keep an old copy of the logic side-by-side with the new implementation.
   - If older public methods or APIs must remain for backwards compatibility, replace their bodies with thin **delegation calls** to the new canonical implementation.
   - If an older helper is no longer needed, delete it immediately.
3. **Diff Check Before Finishing**:
   - Before completing any refactor or feature addition, audit your diff (`git diff`) to verify that replaced code was actually removed or delegated rather than duplicated.

## Top Toolbar Policy: No Quick-Toggle Buttons

- **Do NOT add "Quick Toggle" buttons or quick-access tool buttons to the top toolbar (`#top-toolbar`).**
- The top toolbar is strictly reserved for:
  1. App brand & logo
  2. Dropdown menu bar (File, Actions, Tools, View, Help)
  3. Undo / Redo buttons
  4. Standard 3D transform gizmo toggles (Move, Rotate, Scale, Bounds)
  5. Help modal shortcut button
- All 3D modeling and editor tools are accessed exclusively through the dynamically generated **Tools** dropdown menu (`#menuTools`). Never generate or restore `<!-- Quick Xy Toggle -->` buttons in the toolbar.

---

# Tool Architecture & Authoring Guide

The Mesh Editor employs a **Decentralized Modular Tools Architecture**. Every editor tool is completely self-contained with its TypeScript logic, metadata, in-app help guide, lifecycle hooks, and dedicated EJS view template.

## Dynamic Tools Menu

The **Tools** dropdown menu (`#menuTools`) is **built 100% dynamically** at runtime from registered `ToolInterface` instances via `MeshEditorApp.renderToolsMenu()`.
- **Do NOT edit `#menuTools` in `src/mesheditor.ejs`** when adding or changing editor tools.
- Simply register your tool class in `createBuiltinEditorTools()` in `src/tools/editor/index.ts`. The menu button, icon, label, ordering, and click toggling will be generated automatically.

## Tool Authoring Checklist

When adding or modifying an editor tool:

1. **File Locations**:
   - Class file: `src/tools/editor/<ToolName>EditorTool.ts`
   - EJS view template: `src/tools/editor/<ToolName>EditorTool.ejs`
   - Both files must reside side-by-side in `src/tools/editor/`.

2. **Inheritance & Abstraction**:
   - Extend `AbstractEditorTool` (`from './AbstractEditorTool'`).
   - `AbstractEditorTool` automatically resolves `getViewTemplate()` from the compiled `.ejs` template and provides `renderView(container?: HTMLElement)` for dynamic DOM mounting.

3. **Required Tool Properties**:
   - `name`: Unique snake_case string identifier (e.g. `'my_tool'`).
   - `dialogId`: Element ID of the floating dialog (e.g. `'dialog-my-tool'`).
   - `triggerButtonId`: Element ID of the trigger button in the dynamic menu (e.g. `'btnToggleMyTool'`).
   - `menuId`: Menu identifier (typically `'menuTools'`).
   - `menuLabel`: Human-readable label (strictly English, e.g. `'My Tool'`).
   - `category`: Tool category used to group tools into `#menuTools` submenus (`'Generic' | 'Materials' | 'Creation' | 'Optimization' | 'Characters'`, or a custom category string).
   - `icon`: Lucide icon name (e.g. `'brush'`, `'wand-2'`, `'route'`, `'shapes'`).
   - `order`: Numeric sort order within `#menuTools` (e.g. 1 to 20).
   - `description`: English summary / tooltip of what the tool does.
   - `helpText`: HTML markup explaining overview, mouse/keyboard controls, and tips. Rendered inside the in-app help modal opened by the `?` header button.
   - `isExclusive3DTool`: Set to `true` if this tool claims exclusive 3D viewport clicks (e.g. voxel drawing, curve editing). Multiple tool dialogs can remain open at the same time, but only the active tool edits 3D viewport state. Activating one exclusive tool deactivates 3D editing on other exclusive tools without closing their dialogs.

4. **Standard EJS View Structure**:
   - The `.ejs` template represents the floating dialog window:
   ```html
   <div id="dialog-my-tool" class="floating-dialog" style="top: 100px; left: 348px; width: 340px; display: none">
     <div class="dialog-header">
       <span class="dialog-title"><i class="app-icon" data-lucide="wand-2"></i> My Tool</span>
       <div class="dialog-actions">
         <button class="dialog-btn btn-help" title="Help & Tool Guide" aria-label="Help"><i class="app-icon" data-lucide="help-circle"></i></button>
         <button class="dialog-btn btn-min" title="Minimize"><i class="app-icon" data-lucide="minus"></i></button>
         <button class="dialog-btn btn-close" title="Close"><i class="app-icon" data-lucide="x"></i></button>
       </div>
     </div>
     <div class="dialog-body my-tool-body">
       <!-- Tool controls, swatches, inputs, actions -->
     </div>
   </div>
   ```

5. **Lifecycle Hooks**:
   - Implement lifecycle methods on the tool class as needed:
     - `onOpen(app)`: Called when the dialog is opened/displayed.
     - `onClose(app)`: Called when the dialog is closed or deactivated.
     - `onMinimize(app)`: Called when the dialog is collapsed.
     - `onMaximize(app)`: Called when the dialog is restored/expanded.
     - `onUpdateUI(app)`: Called when editor state or scene selection updates.
     - `isActive(app)`: Returns boolean indicating whether the tool is currently active.

6. **Registration & Template Synchronization**:
   - Add `<%- include('./tools/editor/<ToolName>EditorTool.ejs') %>` inside `#stackpanelRightSidebar` in `src/mesheditor.ejs`.
   - Register and instantiate the tool class in `createBuiltinEditorTools()` in `src/tools/editor/index.ts`.
   - Run `npm run sync:templates` (or `npm run build` / `npm test`), which automatically synchronizes `src/tools/editor/toolViews.ts` and `src/template.ts`.
   - If the dialog is not present in the DOM (e.g. custom container or dynamic plugin tool), `MeshEditorApp.toggleDialog` automatically mounts it via `tool.renderView()`.

7. **Unified Tool GUI CSS, Theme Tokens & Layout Rules**:
   All floating dialogs, docked panels, and viewport HUDs live in `src/mesheditor.css` (compiled into `src/styles.ts` via `npm run build:lib:styles`). Follow these exact rules so new tools never break in Dock (`340px`), Stackpanel, Floating, Light/Dark, or custom Web Component themes:

   - **ALWAYS use CSS Design Tokens — NEVER hardcode hex/rgba surface or text colors**:
     Mesh Editor supports runtime UI theming (`--bg-primary`, `--text-primary`, `--accent-color`). Always style surfaces, borders, text, and semantic states using the derived variables defined in `:where(:root, :host, mesh-editor, #app-container)`:
     - Surfaces: `var(--bg-primary)`, `var(--bg-dark)`, `var(--bg-surface)`, `var(--bg-surface-hover)`, `var(--bg-well)`, `var(--bg-panel)`, `var(--bg-header)`, `var(--bg-hover)`
     - Borders & Text: `var(--border-color)`, `var(--text-primary)`, `var(--text-secondary)`, `var(--text-muted)`
     - Accents & Status: `var(--accent-color)`, `var(--accent-active)`, `var(--accent-hover)`, `var(--accent-text, var(--accent-text-derived))`, `var(--success-color)`, `var(--warning-color)`, `var(--danger-color)`
     - Tints: use `color-mix(in srgb, var(--accent-color) 14%, transparent)` instead of hardcoded `rgba(88, 166, 255, ...)` or `#21262d` / `#c9d1d9` / `#8b949e`.

   - **Dialog Body Padding & Flex Stack (CRITICAL)**:
     Base `.dialog-body` has `padding: 4px 0;` (zero horizontal padding — designed for `dat.GUI` rows) and `overflow-x: hidden !important;` in Dock mode.
     - **ALWAYS** add `.tool-dialog-body` (`display: flex; flex-direction: column; gap: 8px; padding: 10px 12px;`) to every custom HTML `.dialog-body` (e.g. `<div class="dialog-body tool-dialog-body my-tool-body">`). Never leave a custom HTML dialog body relying on base `.dialog-body` padding alone.
     - Keep top context bars (provider bar, tab bar) outside `.dialog-body` with `flex-shrink: 0;` so only `.dialog-body` scrolls vertically in Dock mode.

   - **Button Classes (Toolbar vs. In-Dialog Buttons — CRITICAL)**:
     - Bare `.tool-btn` is styled for the **top toolbar** (`background: rgba(255,255,255,0.04); border: 1px solid transparent; flex-shrink: 0;`). Inside dialogs, bare `.tool-btn` looks borderless/ghosted.
     - **Secondary in-dialog text/icon button**: use `class="tool-btn tool-btn-secondary"` (framed with `var(--bg-surface)` + `var(--border-color)` + `padding: 0 10px`).
     - **Compact inline button** (inside cards/rows): add `.tool-btn-sm` (`height: 24px; padding: 0 8px; font-size: 10.5px`).
     - **Icon-only square button** (e.g. refresh/stop/delete next to an input): use `.tool-action-btn` (`28px × 28px`, framed).
     - **Primary CTA button**: use `class="tool-btn tool-btn-primary"`. **Watch out:** `.tool-btn-primary` defaults to `width: 100%` globally! Inside `.tool-row` it resets to `width: auto`; inside any other horizontal flex row (like a viewport HUD) explicitly add `width: auto !important; flex: 0 0 auto;` or wrap in `.tool-row`.
     - **Equal-width side-by-side buttons in a `340px` sidebar**: add `.tool-btn-flex` (`flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis;`) or use a 2-column CSS grid (`grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 6px;`).

   - **Preventing Horizontal Clipping in the `340px` Dock/Stackpanel Sidebar**:
     - `.tool-row` is `{ display: flex; align-items: center; gap: 6px; min-width: 0; }` (it does **not** justify space-between by default — add `.tool-row-between` for label + value pairs).
     - Native `<select class="tool-select">` elements inside flex rows have an intrinsic `min-width: min-content` from their longest `<option>` text and will push sibling buttons off-screen unless styled with `flex: 1 1 0; min-width: 0;`!
     - Never put long non-wrapping text beside a title without `min-width: 0; overflow: hidden; text-overflow: ellipsis;` or stacking vertically.

   - **Shared Tabs (`<div class="tool-tabs">`)**:
     - Reuse `.tool-tabs`, `.tool-tab`, `.tool-tab-label`, and `.tool-tab-badge` (with `role="tablist"`, `role="tab"`, `aria-selected="true|false"`) instead of reinventing custom tab bars.
     - If a tab panel (`role="tabpanel"`) uses `display: flex`, **ALWAYS** add a `[hidden] { display: none !important; }` rule — otherwise author `display: flex` overrides the browser's `[hidden]` attribute!

   - **Inputs, Selects, Checkboxes, Sliders & `<details>`**:
     - **Selects**: Always use `.tool-select`.
     - **Text / Number Inputs & Textareas**: Use `.tool-input` / `.tool-number`. Because `* { user-select: none; }` is global, always ensure custom text inputs/textareas have `user-select: text;`.
     - **Labels & Callouts**: Use `.tool-control-group`, `.tool-label`, `.tool-sublabel`, and `.tool-help-box`.
     - **Collapsible `<details>`**: Wrap in a bordered `var(--bg-well)` card, set `list-style: none;` on `<summary>`, and hide `::-webkit-details-marker { display: none; }` so the native triangle does not collide with Lucide icons.
     - **Icons**: Only use Lucide icons already registered in `src/utils/editorIcons.ts` (or register new ones there). `.app-icon` is globally sized to `14px × 14px`.

   - **Viewport Overlay & HUD `z-index` Layering Scale**:
     - `#renderCanvas`: base layer
     - Viewport drawing/projection overlays (e.g. `#circleToEditOverlayCanvas`): `z-index: 46`
     - Floating dialogs (`.floating-dialog`): `z-index: 50` (`.active-focus`: `z-index: 60`)
     - Floating viewport HUD bars (e.g. `#circleToEditHud`): `z-index: 95` (MUST stay above `60` so Outliner and Right Sidebar never clip the HUD, and below modals!)
     - Modals & Popovers: `z-index: 1000+`

   - **Mandatory Style Build & Visual Check**:
     - After editing `src/mesheditor.css` or any `.ejs` view, ALWAYS run `npm run sync:templates && npm run build:lib:styles` (or `npm run build`).
     - Visually verify every new/modified dialog in Dock mode (`340px` width) for horizontal clipping, padding, button borders, tab switching, and contrast before finishing.



