import { TOOL_CATEGORIES } from '../tools';
import type { ToolInterface } from '../tools';
import type { AppLayoutMode as LayoutMode, MeshEditorAppHost } from './MeshEditorAppHost';

export type DockButtonStyle = 'labeled' | 'round';

const DOCK_CATEGORIZED_STORAGE_KEY = 'mesheditor_dock_categorized';
const DOCK_BUTTON_STYLE_STORAGE_KEY = 'mesheditor_dock_button_style';
const DOCK_MINIMIZED_STORAGE_KEY = 'mesheditor_dock_minimized';
const LEGACY_DOCK_VIEW_MODE_STORAGE_KEY = 'mesheditor_dock_view_mode';
const DOCK_CATEGORY_ORDER: readonly string[] = [
  'Creation',
  'Generic',
  'Materials',
  'Animation',
  'Characters',
  'Optimization',
  'Generators',
];

export class WindowLayoutService {
  private currentDraggedStackpanelDialog: HTMLElement | null = null;
  private justFinishedStackpanelDrag: boolean = false;
  private currentDraggedDockDialogId: string | null = null;
  private justFinishedDockDrag: boolean = false;
  private dockCategorized: boolean = true;
  private dockButtonStyle: DockButtonStyle = 'labeled';
  private dockToolbarMinimized: boolean = false;
  private activeDockCategory: string | null = null;
  private lastActiveDockDialogId: string = '';
  private hoveredDockDialogId: string | null = null;
  public onFullscreenChangeHandler: (() => void) | null = null;

  constructor(private readonly app: MeshEditorAppHost) {
    this.dockCategorized = this.loadDockCategorized();
    this.dockButtonStyle = this.loadDockButtonStyle();
    this.dockToolbarMinimized = this.loadDockToolbarMinimized();
  }

  private loadDockToolbarMinimized(): boolean {
    try {
      return localStorage.getItem(DOCK_MINIMIZED_STORAGE_KEY) === 'true';
    } catch {
      // Ignore storage access errors in restricted contexts
    }
    return false;
  }

  public isDockToolbarMinimized(): boolean {
    return this.dockToolbarMinimized;
  }

  public setDockToolbarMinimized(minimized: boolean, save: boolean = true): void {
    this.dockToolbarMinimized = Boolean(minimized);
    if (save) {
      try {
        localStorage.setItem(DOCK_MINIMIZED_STORAGE_KEY, String(this.dockToolbarMinimized));
      } catch {
        // Ignore storage errors
      }
    }
    this.app.tooltipManager?.hideAll(0);
    this.renderDockToolbar();
  }

  public toggleDockToolbarMinimized(): void {
    this.setDockToolbarMinimized(!this.dockToolbarMinimized);
  }

  private loadDockCategorized(): boolean {
    try {
      const saved = localStorage.getItem(DOCK_CATEGORIZED_STORAGE_KEY);
      if (saved === 'false') return false;
      if (saved === 'true') return true;
    } catch {
      // Ignore storage access errors in restricted contexts
    }
    return true;
  }

  private loadDockButtonStyle(): DockButtonStyle {
    try {
      const saved = localStorage.getItem(DOCK_BUTTON_STYLE_STORAGE_KEY);
      if (saved === 'round' || saved === 'labeled') {
        return saved;
      }
      const legacy = localStorage.getItem(LEGACY_DOCK_VIEW_MODE_STORAGE_KEY);
      if (legacy === 'icons') return 'round';
      if (legacy === 'categories') return 'labeled';
    } catch {
      // Ignore storage access errors in restricted contexts
    }
    return 'labeled';
  }

  public isDockCategorized(): boolean {
    return this.dockCategorized;
  }

  public setDockCategorized(categorized: boolean, save: boolean = true): void {
    this.dockCategorized = Boolean(categorized);
    this.hoveredDockDialogId = null;
    if (save) {
      try {
        localStorage.setItem(DOCK_CATEGORIZED_STORAGE_KEY, String(this.dockCategorized));
      } catch {
        // Ignore storage errors
      }
    }
    this.app.tooltipManager?.hideAll(0);
    this.updateDockMenuStates();
    this.renderDockToolbar();
  }

  public toggleDockCategorized(): void {
    this.setDockCategorized(!this.dockCategorized);
  }

  public getDockButtonStyle(): DockButtonStyle {
    return this.dockButtonStyle;
  }

  public setDockButtonStyle(style: DockButtonStyle, save: boolean = true): void {
    if (style !== 'labeled' && style !== 'round') return;
    this.dockButtonStyle = style;
    this.hoveredDockDialogId = null;
    if (save) {
      try {
        localStorage.setItem(DOCK_BUTTON_STYLE_STORAGE_KEY, style);
      } catch {
        // Ignore storage errors
      }
    }
    this.app.tooltipManager?.hideAll(0);
    this.updateDockMenuStates();
    this.renderDockToolbar();
  }

  public updateDockMenuStates(): void {
    const btnCat = this.app.getElement('btnDockCategorized');
    const btnLabeled = this.app.getElement('btnDockLabeledButtons');
    const btnRound = this.app.getElement('btnDockRoundButtons');

    if (btnCat) {
      btnCat.classList.toggle('active', this.dockCategorized);
      btnCat.setAttribute('aria-pressed', String(this.dockCategorized));
    }
    if (btnLabeled) {
      const isLabeled = this.dockButtonStyle === 'labeled';
      btnLabeled.classList.toggle('active', isLabeled);
      btnLabeled.setAttribute('aria-pressed', String(isLabeled));
    }
    if (btnRound) {
      const isRound = this.dockButtonStyle === 'round';
      btnRound.classList.toggle('active', isRound);
      btnRound.setAttribute('aria-pressed', String(isRound));
    }
  }

  public setActiveDockCategory(category: string): void {
    if (!category || this.activeDockCategory === category) return;
    this.activeDockCategory = category;
    this.renderDockToolbar();
    const dockBar = this.app.getElement('dockToolBar') || document.getElementById('dockToolBar');
    const selectedTab = dockBar?.querySelector<HTMLButtonElement>(
      `.dock-category-tab[data-category="${CSS.escape ? CSS.escape(category) : category}"]`
    );
    selectedTab?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  private getDialogCategory(dialog: HTMLElement): string {
    const tool = this.app.getToolByDialogId(dialog.id);
    return tool?.category ? String(tool.category) : 'Generic';
  }

  private getCategoryLabel(categoryId: string): string {
    const def = TOOL_CATEGORIES.find((c) => c.id === categoryId);
    return def?.label || categoryId;
  }

  private getCategoryIcon(categoryId: string): string {
    const def = TOOL_CATEGORIES.find((c) => c.id === categoryId);
    return def?.icon || 'folder';
  }

  private getOrderedDockCategories(
    openDialogs: HTMLElement[]
  ): Array<{ id: string; label: string; icon: string; count: number }> {
    const counts = new Map<string, number>();
    for (const dialog of openDialogs) {
      const cat = this.getDialogCategory(dialog);
      counts.set(cat, (counts.get(cat) || 0) + 1);
    }

    const orderedIds: string[] = [];
    for (const catId of DOCK_CATEGORY_ORDER) {
      if (counts.has(catId)) orderedIds.push(catId);
    }
    const customIds = Array.from(counts.keys())
      .filter((id) => !DOCK_CATEGORY_ORDER.includes(id))
      .sort((a, b) => a.localeCompare(b));
    orderedIds.push(...customIds);

    return orderedIds.map((id) => ({
      id,
      label: this.getCategoryLabel(id),
      icon: this.getCategoryIcon(id),
      count: counts.get(id) || 0,
    }));
  }

  private updateDockHoverInfo(
    dockBar: HTMLElement,
    targetDialogId: string | null,
    openDialogs: HTMLElement[],
    activeId: string
  ): void {
    const hoverInfo = dockBar.querySelector<HTMLElement>('.dock-hover-info');
    if (!hoverInfo) return;

    const resolvedId = targetDialogId || activeId || openDialogs[0]?.id || '';
    const dialog = openDialogs.find((d) => d.id === resolvedId) || openDialogs[0] || null;
    if (!dialog) return;

    const tool = this.app.getToolByDialogId(dialog.id);
    const categoryId = this.getDialogCategory(dialog);
    const categoryLabel = this.getCategoryLabel(categoryId);
    const label =
      tool?.menuLabel ||
      dialog.querySelector('.dialog-title')?.textContent?.trim() ||
      dialog.id;

    hoverInfo.dataset.toolCategory = categoryId;
    hoverInfo.classList.toggle('is-hovering', Boolean(targetDialogId && targetDialogId !== activeId));

    const catEl = hoverInfo.querySelector<HTMLElement>('.dock-hover-category');
    const labelEl = hoverInfo.querySelector<HTMLElement>('.dock-hover-label');
    if (catEl) catEl.textContent = categoryLabel;
    if (labelEl) labelEl.textContent = label;
  }

  public dispose(): void {
    if (this.onFullscreenChangeHandler && typeof document !== 'undefined') {
      document.removeEventListener('fullscreenchange', this.onFullscreenChangeHandler);
      document.removeEventListener('webkitfullscreenchange', this.onFullscreenChangeHandler);
      this.onFullscreenChangeHandler = null;
    }
  }

  public isDialogOpen(dialogId: string): boolean {
    const dialog = this.app.getElement(dialogId);
    if (!dialog) return false;
    return (
      dialog.style.display !== 'none' &&
      (dialog.style.display !== '' || window.getComputedStyle(dialog).display !== 'none')
    );
  }

  public isFullscreenActive(): boolean {
    if (typeof document === 'undefined') return false;
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
  }

  public async toggleFullscreen(): Promise<void> {
    if (typeof document === 'undefined') return;
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };

    try {
      if (this.isFullscreenActive()) {
        if (typeof doc.exitFullscreen === 'function') {
          await doc.exitFullscreen();
        } else if (typeof doc.webkitExitFullscreen === 'function') {
          await doc.webkitExitFullscreen();
        }
      } else {
        const isWebComponent = Boolean(this.app.rootContainer?.closest('mesh-editor'));
        const target = (isWebComponent ? this.app.rootContainer : document.documentElement) as HTMLElement & {
          webkitRequestFullscreen?: () => Promise<void> | void;
        };
        if (typeof target?.requestFullscreen === 'function') {
          await target.requestFullscreen();
        } else if (typeof target?.webkitRequestFullscreen === 'function') {
          await target.webkitRequestFullscreen();
        } else {
          this.app.showToast('Fullscreen mode is not supported in this browser.', 'warning');
          return;
        }
      }
      this.updateFullscreenButtonState();
      this.app.service.engine?.resize();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.app.showToast(`Failed to toggle fullscreen: ${msg}`, 'error');
    }
  }

  public updateFullscreenButtonState(): void {
    const btn = this.app.getElement('btnToggleFullscreen');
    if (!btn) return;
    const active = this.isFullscreenActive();
    btn.classList.toggle('active', active);
    btn.title = active ? 'Exit fullscreen mode' : 'Enter fullscreen mode';
    const prev = btn.dataset.fullscreen === 'true';
    const iconEl = btn.querySelector('.btn-icon');
    const labelEl = btn.querySelector('.btn-label');
    if (prev === active && iconEl?.querySelector('svg')) return;
    btn.dataset.fullscreen = String(active);
    if (iconEl) {
      iconEl.innerHTML = `<i class="app-icon" data-lucide="${active ? 'minimize' : 'maximize'}"></i>`;
    }
    if (labelEl) {
      labelEl.textContent = active ? 'Exit Fullscreen' : 'Fullscreen';
    }
    this.app.refreshIcons();
  }

  public isSidebarLayoutMode(): boolean {
    return (
      this.app.layoutMode === 'stackpanel' ||
      this.app.layoutMode === 'dock' ||
      document.body.classList.contains('layout-stackpanel') ||
      document.body.classList.contains('layout-dock')
    );
  }

  public setLayoutMode(mode: LayoutMode, save: boolean = true): void {
    this.app.layoutMode = mode;
    this.app.tooltipManager?.hideAll(0);
    if (save) {
      localStorage.setItem('mesheditor_layout_mode', mode);
    }
    const btnFloating = this.app.getElement('btnLayoutFloating');
    const btnStack = this.app.getElement('btnLayoutStack');
    const btnDock = this.app.getElement('btnLayoutDock');
    if (btnFloating) btnFloating.classList.toggle('active', mode === 'floating');
    if (btnStack) btnStack.classList.toggle('active', mode === 'stackpanel');
    if (btnDock) btnDock.classList.toggle('active', mode === 'dock');

    const isSidebar = mode === 'stackpanel' || mode === 'dock';
    document.body.classList.toggle('layout-stackpanel', mode === 'stackpanel');
    this.app.rootContainer?.classList.toggle('layout-stackpanel', mode === 'stackpanel');
    document.body.classList.toggle('layout-dock', mode === 'dock');
    this.app.rootContainer?.classList.toggle('layout-dock', mode === 'dock');

    const sidebarPanels = Array.from(
      (this.app.rootContainer || document).querySelectorAll('.stackpanel-sidebar .floating-dialog')
    ) as HTMLElement[];

    if (isSidebar) {
      this.restoreStackpanelOrder();
      sidebarPanels.forEach((p) => {
        const h = p.querySelector('.dialog-header');
        if (mode === 'stackpanel') {
          h?.setAttribute('draggable', 'true');
        } else {
          h?.removeAttribute('draggable');
        }
      });
      const openPanels = sidebarPanels.filter((d) => d.style.display !== 'none');
      if (openPanels.length > 0) {
        // Ensure every open panel has explicit inline display so Dock CSS hiding never confuses layout state
        openPanels.forEach((d) => {
          if (!d.style.display) d.style.display = 'flex';
        });
        // Find if one is already expanded, or take the first open one
        const expanded = openPanels.find((d) => !d.classList.contains('minimized')) || openPanels[0];
        const wasMinimized = expanded.classList.contains('minimized');
        expanded.classList.remove('minimized');
        const btnMin = expanded.querySelector('.btn-min') as HTMLElement | null;
        if (btnMin) {
          btnMin.innerHTML = '<i class="app-icon" data-lucide="minus"></i>';
          btnMin.title = 'Minimize';
        }
        this.accordionMinimizeOthers(expanded);
        if (wasMinimized) {
          const expandedTool = this.app.getToolByDialogId(expanded.id);
          if (this.app.isAIGenerating && expandedTool?.isExclusive3DTool) {
            expandedTool.onUpdateUI?.(this.app);
          } else if (expandedTool?.onMaximize) {
            expandedTool.onMaximize(this.app);
          } else {
            expandedTool?.onOpen?.(this.app);
          }
        }
      }
      if (save) {
        this.app.showToast(
          mode === 'dock' ? 'Switched to Dock layout' : 'Switched to Stackpanel sidebar layout',
          'info'
        );
      }
      const outliner = this.app.getElement('dialog-outliner');
      if (outliner) {
        if (outliner.classList.contains('minimized')) {
          outliner.style.bottom = 'auto';
          outliner.style.height = 'auto';
        } else {
          outliner.style.bottom = '';
          outliner.style.height = '';
        }
      }
    } else {
      sidebarPanels.forEach((p) => {
        const h = p.querySelector('.dialog-header');
        h?.removeAttribute('draggable');
      });
      this.restoreDialogLayout();
      if (save) {
        this.app.showToast('Switched to Floating windows layout', 'info');
      }
    }
    this.renderDockToolbar();
    this.updateStackpanelDrawerUI();
    this.app.updatePanelButtonStates();
  }

  public renderDockToolbar(): void {
    const dockSlot = this.app.getElement('dockToolBarSlot') || document.getElementById('dockToolBarSlot');
    const dockBar = this.app.getElement('dockToolBar') || document.getElementById('dockToolBar');
    const sidebar = this.app.getElement('stackpanelRightSidebar') || document.getElementById('stackpanelRightSidebar');
    if (!dockBar || !sidebar) return;

    const openDialogs = (Array.from(sidebar.querySelectorAll(':scope > .floating-dialog')) as HTMLElement[]).filter(
      (d) => d.style.display !== 'none'
    );

    const isEmpty = openDialogs.length === 0;
    dockBar.classList.toggle('is-empty', isEmpty);
    dockSlot?.classList.toggle('is-empty', isEmpty);

    if (openDialogs.length === 0) {
      if (dockBar.dataset.renderedKey !== '') {
        dockBar.innerHTML = '';
        dockBar.dataset.renderedKey = '';
      }
      this.activeDockCategory = null;
      this.lastActiveDockDialogId = '';
      this.hoveredDockDialogId = null;
      return;
    }

    const activeDialog = openDialogs.find((d) => !d.classList.contains('minimized')) || null;
    const activeId = activeDialog?.id || '';
    const activeDialogCategory = activeDialog ? this.getDialogCategory(activeDialog) : null;

    const categories = this.getOrderedDockCategories(openDialogs);
    const validCategoryIds = new Set(categories.map((c) => c.id));

    // Sync active category tab when the active tool changes or the current tab becomes empty
    if (activeId && activeId !== this.lastActiveDockDialogId && activeDialogCategory) {
      this.activeDockCategory = activeDialogCategory;
    }
    this.lastActiveDockDialogId = activeId;

    if (!this.activeDockCategory || !validCategoryIds.has(this.activeDockCategory)) {
      this.activeDockCategory =
        (activeDialogCategory && validCategoryIds.has(activeDialogCategory) ? activeDialogCategory : null) ||
        categories[0]?.id ||
        'Generic';
    }

    const isCategorized = this.dockCategorized;
    const isRound = this.dockButtonStyle === 'round';
    const isMinimized = isCategorized && this.dockToolbarMinimized;
    dockBar.classList.toggle('is-categorized', isCategorized);
    dockBar.classList.toggle('is-uncategorized', !isCategorized);
    dockBar.classList.toggle('is-minimized', isMinimized);
    dockBar.classList.toggle('view-labeled', !isRound);
    dockBar.classList.toggle('view-round', isRound);
    dockSlot?.classList.toggle('is-categorized', isCategorized);
    dockSlot?.classList.toggle('is-minimized', isMinimized);
    dockSlot?.classList.toggle('view-labeled', !isRound);
    dockSlot?.classList.toggle('view-round', isRound);
    this.updateDockMenuStates();

    const key = `${openDialogs.map((d) => d.id).join('|')}::${categories.map((c) => `${c.id}:${c.count}`).join(',')}`;
    if (dockBar.dataset.renderedKey === key) {
      this.syncDockToolbarState(dockBar, openDialogs, activeId, activeDialogCategory);
      return;
    }

    dockBar.innerHTML = '';
    const fragment = document.createDocumentFragment();

    // 1. Header bar: Icon-only Category Tabs (shown when Categorized Dock is enabled)
    const header = document.createElement('div');
    header.className = 'dock-toolbar-header';

    const categoryTabs = document.createElement('div');
    categoryTabs.className = 'dock-category-tabs';
    categoryTabs.setAttribute('role', 'tablist');
    categoryTabs.setAttribute('focusgroup', 'tablist nomemory');
    categoryTabs.setAttribute('aria-label', 'Tool categories');

    const supportsFocusGroup = typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;

    for (const cat of categories) {
      const isSelected = cat.id === this.activeDockCategory;
      const hasActiveTool = cat.id === activeDialogCategory;
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'dock-category-tab';
      tab.dataset.category = cat.id;
      tab.dataset.toolCategory = cat.id;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(isSelected));
      tab.setAttribute('aria-label', cat.label);
      tab.setAttribute('title', cat.label);
      if (isSelected) {
        tab.setAttribute('focusgroupstart', '');
      }
      if (!supportsFocusGroup) {
        tab.tabIndex = isSelected ? 0 : -1;
      }
      tab.classList.toggle('has-active-tool', hasActiveTool);
      tab.innerHTML = `<i class="app-icon" data-lucide="${cat.icon}"></i>`;
      tab.addEventListener('click', () => {
        if (this.dockToolbarMinimized) {
          this.setDockToolbarMinimized(false);
        }
        this.setActiveDockCategory(cat.id);
      });
      categoryTabs.appendChild(tab);
    }

    // Horizontal wheel scroll convenience for desktop mouse users
    categoryTabs.addEventListener(
      'wheel',
      (e: WheelEvent) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && categoryTabs.scrollWidth > categoryTabs.clientWidth) {
          e.preventDefault();
          categoryTabs.scrollLeft += e.deltaY;
        }
      },
      { passive: false }
    );

    // Roving-tabindex keyboard navigation fallback when native focusgroup is unsupported
    if (!supportsFocusGroup) {
      categoryTabs.addEventListener('keydown', (e: KeyboardEvent) => {
        const tabs = Array.from(categoryTabs.querySelectorAll<HTMLButtonElement>('.dock-category-tab'));
        if (tabs.length === 0) return;
        const currentIndex = tabs.indexOf(document.activeElement as HTMLButtonElement);
        if (currentIndex === -1) return;

        let nextIndex = -1;
        if (e.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
        else if (e.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') nextIndex = 0;
        else if (e.key === 'End') nextIndex = tabs.length - 1;

        if (nextIndex !== -1) {
          e.preventDefault();
          const nextTab = tabs[nextIndex];
          nextTab.focus();
          const nextCat = nextTab.dataset.category;
          if (nextCat) this.setActiveDockCategory(nextCat);
        }
      });
    }

    const hoverInfo = document.createElement('div');
    hoverInfo.className = 'dock-hover-info';
    hoverInfo.setAttribute('aria-live', 'polite');
    hoverInfo.innerHTML =
      '<span class="dock-hover-category"></span>' +
      '<span class="dock-hover-sep" aria-hidden="true">&middot;</span>' +
      '<span class="dock-hover-label"></span>';

    const minimizeBtn = document.createElement('button');
    minimizeBtn.type = 'button';
    minimizeBtn.className = 'dock-minimize-btn';
    minimizeBtn.setAttribute('aria-expanded', String(!isMinimized));
    minimizeBtn.setAttribute('aria-label', isMinimized ? 'Expand tools dock' : 'Minimize tools dock');
    minimizeBtn.setAttribute('title', isMinimized ? 'Expand tools dock' : 'Minimize tools dock');
    minimizeBtn.innerHTML = '<i class="app-icon" data-lucide="chevron-down"></i>';
    minimizeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleDockToolbarMinimized();
    });

    header.appendChild(categoryTabs);
    header.appendChild(minimizeBtn);
    fragment.appendChild(header);

    // 2. Tools container (2-col labeled chips in categories mode; round category-tinted icon grid in icons mode)
    const toolsGrid = document.createElement('div');
    toolsGrid.className = 'dock-tools-grid';
    toolsGrid.setAttribute('role', 'tablist');
    toolsGrid.setAttribute('aria-label', 'Active Tools');

    for (const dialog of openDialogs) {
      const tool = this.app.getToolByDialogId(dialog.id);
      const label =
        tool?.menuLabel ||
        dialog.querySelector('.dialog-title')?.textContent?.trim() ||
        dialog.id;
      const iconName =
        tool?.icon ||
        dialog.querySelector('.dialog-title [data-lucide]')?.getAttribute('data-lucide') ||
        'wrench';
      const categoryId = this.getDialogCategory(dialog);
      const isActive = dialog.id === activeId;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = isActive ? 'dock-tool-btn active' : 'dock-tool-btn';
      btn.dataset.dialogId = dialog.id;
      btn.dataset.toolCategory = categoryId;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(isActive));
      btn.setAttribute('aria-controls', dialog.id);
      btn.setAttribute('aria-label', label);
      btn.draggable = true;
      btn.hidden = isCategorized && categoryId !== this.activeDockCategory;
      btn.innerHTML = `<i class="app-icon" data-lucide="${iconName}"></i><span class="dock-tool-label">${label}</span>`;

      btn.addEventListener('click', () => {
        if (this.justFinishedDockDrag) return;
        this.activateDockTool(dialog.id);
      });

      const showHoverInfo = () => {
        if (this.dockButtonStyle !== 'round') return;
        this.hoveredDockDialogId = dialog.id;
        this.updateDockHoverInfo(dockBar, dialog.id, openDialogs, this.lastActiveDockDialogId);
      };

      const clearHoverInfo = () => {
        if (this.dockButtonStyle !== 'round') return;
        if (this.hoveredDockDialogId === dialog.id) {
          this.hoveredDockDialogId = null;
          this.updateDockHoverInfo(dockBar, null, openDialogs, this.lastActiveDockDialogId);
        }
      };

      btn.addEventListener('mouseenter', showHoverInfo);
      btn.addEventListener('focus', showHoverInfo);
      btn.addEventListener('mouseleave', clearHoverInfo);
      btn.addEventListener('blur', clearHoverInfo);

      btn.addEventListener('dragstart', (e: DragEvent) => {
        const isDock = this.app.layoutMode === 'dock' || document.body.classList.contains('layout-dock');
        if (!isDock) {
          e.preventDefault();
          return;
        }
        this.currentDraggedDockDialogId = dialog.id;
        this.justFinishedDockDrag = true;
        btn.classList.add('is-dragging');
        this.app.tooltipManager?.hideAll(0);

        const dropOverlay = document.getElementById('dropOverlay') || document.getElementById('drop-zone');
        if (dropOverlay) dropOverlay.classList.remove('active');

        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', dialog.id);
        }
      });

      btn.addEventListener('dragend', () => {
        this.currentDraggedDockDialogId = null;
        btn.classList.remove('is-dragging', 'is-drag-removing');
        this.setDockDragOutsideState(false);
        this.clearDockDragIndicators();
        const dropOverlay = document.getElementById('dropOverlay') || document.getElementById('drop-zone');
        if (dropOverlay) dropOverlay.classList.remove('active');
        setTimeout(() => {
          this.justFinishedDockDrag = false;
        }, 150);
      });

      toolsGrid.appendChild(btn);
    }

    fragment.appendChild(hoverInfo);
    fragment.appendChild(toolsGrid);
    dockBar.appendChild(fragment);
    dockBar.dataset.renderedKey = key;
    this.updateDockHoverInfo(dockBar, this.hoveredDockDialogId, openDialogs, activeId);
    this.app.refreshIcons(dockBar);
  }

  private syncDockToolbarState(
    dockBar: HTMLElement,
    openDialogs: HTMLElement[],
    activeId: string,
    activeDialogCategory: string | null
  ): void {
    const isCategorized = this.dockCategorized;
    const isMinimized = isCategorized && this.dockToolbarMinimized;
    const supportsFocusGroup = typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;

    const minimizeBtn = dockBar.querySelector<HTMLButtonElement>('.dock-minimize-btn');
    if (minimizeBtn) {
      const label = isMinimized ? 'Expand tools dock' : 'Minimize tools dock';
      minimizeBtn.setAttribute('aria-expanded', String(!isMinimized));
      minimizeBtn.setAttribute('aria-label', label);
      minimizeBtn.setAttribute('title', label);
    }

    dockBar.querySelectorAll<HTMLButtonElement>('.dock-category-tab').forEach((tab) => {
      const isSelected = tab.dataset.category === this.activeDockCategory;
      tab.setAttribute('aria-selected', String(isSelected));
      tab.toggleAttribute('focusgroupstart', isSelected);
      tab.classList.toggle('has-active-tool', tab.dataset.category === activeDialogCategory);
      if (!supportsFocusGroup) {
        tab.tabIndex = isSelected ? 0 : -1;
      }
    });

    dockBar.querySelectorAll<HTMLButtonElement>('.dock-tool-btn').forEach((btn) => {
      const isActive = btn.dataset.dialogId === activeId;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
      btn.hidden = isCategorized && btn.dataset.toolCategory !== this.activeDockCategory;
    });

    this.updateDockHoverInfo(dockBar, this.hoveredDockDialogId, openDialogs, activeId);
  }

  public clearDockDragIndicators(): void {
    const dockBar = this.app.getElement('dockToolBar') || document.getElementById('dockToolBar');
    if (!dockBar) return;
    dockBar.querySelectorAll('.dock-tool-btn').forEach((b) => {
      b.classList.remove('drag-target-before', 'drag-target-after');
    });
  }

  private setDockDragOutsideState(isOutside: boolean): void {
    const dockBar = this.app.getElement('dockToolBar') || document.getElementById('dockToolBar');
    if (!dockBar) return;
    dockBar.classList.toggle('is-drag-outside', isOutside);
    dockBar.querySelectorAll('.dock-tool-btn').forEach((b) => {
      const isDragged =
        isOutside &&
        Boolean(this.currentDraggedDockDialogId) &&
        (b as HTMLElement).dataset.dialogId === this.currentDraggedDockDialogId;
      b.classList.toggle('is-drag-removing', isDragged);
    });
  }

  public initDockDragAndDrop(): void {
    const dockBar = this.app.getElement('dockToolBar') || document.getElementById('dockToolBar');
    if (!dockBar) return;

    dockBar.addEventListener('dragover', (e: DragEvent) => {
      const isDock = this.app.layoutMode === 'dock' || document.body.classList.contains('layout-dock');
      if (!isDock || !this.currentDraggedDockDialogId) return;

      e.preventDefault();
      e.stopPropagation();
      this.setDockDragOutsideState(false);
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'move';
      }

      const targetBtn = (e.target as HTMLElement).closest('.dock-tool-btn') as HTMLElement | null;
      if (targetBtn && targetBtn.dataset.dialogId !== this.currentDraggedDockDialogId) {
        const rect = targetBtn.getBoundingClientRect();
        const isAfter = e.clientX - rect.left > rect.width / 2;
        this.clearDockDragIndicators();
        targetBtn.classList.add(isAfter ? 'drag-target-after' : 'drag-target-before');
      } else {
        this.clearDockDragIndicators();
      }
    });

    dockBar.addEventListener('dragenter', (e: DragEvent) => {
      if (this.currentDraggedDockDialogId) {
        e.stopPropagation();
      }
    });

    dockBar.addEventListener('dragleave', (e: DragEvent) => {
      e.stopPropagation();
      if (!e.relatedTarget || !dockBar.contains(e.relatedTarget as globalThis.Node)) {
        this.clearDockDragIndicators();
      }
    });

    dockBar.addEventListener('drop', (e: DragEvent) => {
      const isDock = this.app.layoutMode === 'dock' || document.body.classList.contains('layout-dock');
      if (!isDock) return;

      const draggedId = this.currentDraggedDockDialogId || e.dataTransfer?.getData('text/plain');
      if (!draggedId) return;

      e.preventDefault();
      e.stopPropagation();
      this.setDockDragOutsideState(false);
      this.clearDockDragIndicators();

      const sidebar = this.app.getElement('stackpanelRightSidebar') || document.getElementById('stackpanelRightSidebar');
      if (!sidebar) return;

      const draggedDialog = Array.from(sidebar.querySelectorAll(':scope > .floating-dialog')).find(
        (d) => d.id === draggedId
      ) as HTMLElement | undefined;
      if (!draggedDialog) return;

      const targetBtn = (e.target as HTMLElement).closest('.dock-tool-btn') as HTMLElement | null;
      const targetDialogId = targetBtn?.dataset.dialogId;
      const targetDialog = targetDialogId
        ? (Array.from(sidebar.querySelectorAll(':scope > .floating-dialog')).find(
            (d) => d.id === targetDialogId
          ) as HTMLElement | undefined)
        : undefined;

      if (targetBtn && targetDialog && targetDialog !== draggedDialog) {
        const rect = targetBtn.getBoundingClientRect();
        const isAfter = e.clientX - rect.left > rect.width / 2;
        if (isAfter) {
          sidebar.insertBefore(draggedDialog, targetDialog.nextSibling);
        } else {
          sidebar.insertBefore(draggedDialog, targetDialog);
        }
      } else if (!targetBtn) {
        sidebar.appendChild(draggedDialog);
      }

      this.currentDraggedDockDialogId = null;
      this.updateStackpanelOrderFromDOM();
      this.justFinishedDockDrag = true;
      setTimeout(() => {
        this.justFinishedDockDrag = false;
      }, 150);
    });

    // Dragging a Dock tool button outside #dockToolBar and dropping it disables that tool
    this.app.addGlobalListener(window, 'dragover', (e: DragEvent) => {
      const isDock = this.app.layoutMode === 'dock' || document.body.classList.contains('layout-dock');
      if (!isDock || !this.currentDraggedDockDialogId) return;

      const targetNode = e.target as globalThis.Node | null;
      if (targetNode && dockBar.contains(targetNode)) return;

      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'move';
      }
      this.clearDockDragIndicators();
      this.setDockDragOutsideState(true);
    });

    this.app.addGlobalListener(window, 'drop', (e: DragEvent) => {
      const isDock = this.app.layoutMode === 'dock' || document.body.classList.contains('layout-dock');
      if (!isDock || !this.currentDraggedDockDialogId) return;

      const targetNode = e.target as globalThis.Node | null;
      if (targetNode && dockBar.contains(targetNode)) return;

      e.preventDefault();
      e.stopPropagation();

      const draggedId = this.currentDraggedDockDialogId;
      this.currentDraggedDockDialogId = null;
      this.setDockDragOutsideState(false);
      this.clearDockDragIndicators();

      const dropOverlay = document.getElementById('dropOverlay') || document.getElementById('drop-zone');
      if (dropOverlay) dropOverlay.classList.remove('active');

      const tool = this.app.getToolByDialogId(draggedId);
      const label = tool?.menuLabel || 'Tool';
      this.toggleDialog(draggedId, false);
      this.app.showToast(`Disabled ${label}. Re-enable anytime from the Tools menu.`, 'info');

      this.justFinishedDockDrag = true;
      setTimeout(() => {
        this.justFinishedDockDrag = false;
      }, 150);
    });
  }

  public activateDockTool(dialogId: string): void {
    const dialog = this.app.getElement(dialogId);
    if (!dialog) return;

    this.app.tooltipManager?.hideAll(0);
    dialog.style.display = 'flex';

    if (this.app.isStackpanelDrawerCollapsed && dialog.closest('.stackpanel-sidebar')) {
      this.setStackpanelDrawerCollapsed(false);
    }

    this.bringDialogToFront(dialog);
    this.toggleDialogMinimize(dialog, false);
  }

  public toggleStackpanelDrawer(forceCollapsed?: boolean): void {
    const nextState = forceCollapsed !== undefined ? forceCollapsed : !this.app.isStackpanelDrawerCollapsed;
    this.setStackpanelDrawerCollapsed(nextState, true);
  }

  public setStackpanelDrawerCollapsed(collapsed: boolean, save: boolean = true): void {
    this.app.isStackpanelDrawerCollapsed = collapsed;
    if (save) {
      try {
        localStorage.setItem('mesheditor_stackpanel_drawer_collapsed', String(collapsed));
      } catch (e) {
        console.warn('Failed to save stackpanel drawer state to localStorage:', e);
      }
    }
    this.updateStackpanelDrawerUI();
    const toggleBtn = this.app.getElement('btnStackpanelDrawerToggle') || document.getElementById('btnStackpanelDrawerToggle');
    if (toggleBtn) {
      this.app.refreshIcons(toggleBtn);
    }
  }

  public updateStackpanelDrawerUI(): void {
    const isSidebar = this.isSidebarLayoutMode();
    const sidebarHost = this.app.getElement('rightSidebarHost') || document.getElementById('rightSidebarHost');
    const sidebar = this.app.getElement('stackpanelRightSidebar') || document.getElementById('stackpanelRightSidebar');
    const toggleBtn = this.app.getElement('btnStackpanelDrawerToggle') || document.getElementById('btnStackpanelDrawerToggle');

    const hasVisibleDialogs = sidebar
      ? Array.from(sidebar.querySelectorAll(':scope > .floating-dialog')).some(
          (d) => (d as HTMLElement).style.display !== 'none'
        )
      : false;

    const effectiveCollapsed = isSidebar && this.app.isStackpanelDrawerCollapsed && hasVisibleDialogs;

    document.body.classList.toggle('stackpanel-drawer-collapsed', effectiveCollapsed);
    this.app.rootContainer?.classList.toggle('stackpanel-drawer-collapsed', effectiveCollapsed);

    const drawerTarget = this.app.layoutMode === 'dock' && sidebarHost ? sidebarHost : sidebar;
    if (drawerTarget) {
      if (effectiveCollapsed) {
        drawerTarget.setAttribute('aria-hidden', 'true');
        drawerTarget.setAttribute('inert', '');
      } else {
        drawerTarget.removeAttribute('aria-hidden');
        drawerTarget.removeAttribute('inert');
      }
    }
    if (sidebar && sidebar !== drawerTarget) {
      sidebar.removeAttribute('aria-hidden');
      sidebar.removeAttribute('inert');
    }
    if (sidebarHost && sidebarHost !== drawerTarget) {
      sidebarHost.removeAttribute('aria-hidden');
      sidebarHost.removeAttribute('inert');
    }

    if (toggleBtn) {
      toggleBtn.classList.toggle('is-empty', !isSidebar || !hasVisibleDialogs);
      toggleBtn.setAttribute('aria-expanded', String(!effectiveCollapsed));
      const modeName = this.app.layoutMode === 'dock' ? 'dock' : 'stackpanel';
      const label = effectiveCollapsed ? `Expand ${modeName} drawer` : `Minimize ${modeName} to drawer`;
      toggleBtn.title = label;
      toggleBtn.setAttribute('aria-label', label);
      const iconName = effectiveCollapsed ? 'chevron-left' : 'chevron-right';
      if (toggleBtn.getAttribute('data-drawer-icon') !== iconName) {
        toggleBtn.setAttribute('data-drawer-icon', iconName);
        toggleBtn.innerHTML = `<i class="app-icon" data-lucide="${iconName}"></i>`;
        this.app.refreshIcons();
      }
    }
  }

  public setupFloatingDialog(dialog: HTMLElement): void {
    const tool = this.app.getToolByDialogId(dialog.id);
    if (tool && tool.order !== undefined) {
      dialog.style.order = String(tool.order);
    }

    const header = dialog.querySelector('.dialog-header') as HTMLElement;
    const btnClose = dialog.querySelector('.btn-close');
    const btnMin = dialog.querySelector('.btn-min');
    let btnHelp = dialog.querySelector('.btn-help') as HTMLElement | null;
    const title = dialog.querySelector('.dialog-title') as HTMLElement | null;
    const actions = dialog.querySelector('.dialog-actions');

    // Ensure Help button exists directly to the left of Minimize button
    if (!btnHelp && actions && btnMin) {
      btnHelp = document.createElement('button');
      btnHelp.className = 'dialog-btn btn-help';
      btnHelp.title = 'Help & Tool Guide';
      btnHelp.setAttribute('aria-label', 'Help');
      btnHelp.innerHTML = '<i class="app-icon" data-lucide="help-circle"></i>';
      actions.insertBefore(btnHelp, btnMin);
    }

    // Ensure drag handle exists in title for stackpanel reordering
    let dragHandle = header?.querySelector('.dialog-drag-handle') as HTMLElement | null;
    if (!dragHandle && header && title) {
      dragHandle = document.createElement('span');
      dragHandle.className = 'dialog-drag-handle';
      dragHandle.title = 'Drag to reorder tools';
      dragHandle.setAttribute('aria-label', 'Drag to reorder tools');
      dragHandle.innerHTML = '<i class="app-icon" data-lucide="grip-vertical"></i>';
      title.insertBefore(dragHandle, title.firstChild);
    }

    dragHandle?.addEventListener('click', (e) => {
      e.stopPropagation();
    });

    // Configure draggable attribute on header according to current layout mode
    const isStack = this.app.layoutMode === 'stackpanel' || document.body.classList.contains('layout-stackpanel');
    const inSidebar = dialog.closest('.stackpanel-sidebar') !== null;
    if (header) {
      if (isStack && inSidebar) {
        header.setAttribute('draggable', 'true');
      } else {
        header.removeAttribute('draggable');
      }
    }

    btnHelp?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.app.showToolHelp(dialog.id);
    });

    btnClose?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleDialog(dialog.id, false);
    });

    btnMin?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleDialogMinimize(dialog);
    });

    title?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.justFinishedStackpanelDrag) return;
      if (this.app.layoutMode === 'dock' && dialog.closest('.stackpanel-sidebar')) return;
      this.toggleDialogMinimize(dialog);
    });

    // In stackpanel mode, clicking anywhere in header (except buttons and drag handle) toggles collapse
    if (header) {
      header.addEventListener('click', (e: MouseEvent) => {
        const target = e.target as HTMLElement;
        if (
          target.tagName === 'BUTTON' ||
          target.closest('button') ||
          target.closest('.dialog-btn') ||
          target.closest('.dialog-drag-handle')
        ) {
          return;
        }
        if (this.justFinishedStackpanelDrag) return;
        if (this.app.layoutMode === 'stackpanel') {
          this.toggleDialogMinimize(dialog);
        }
      });
    }

    // Bring to front
    dialog.addEventListener('mousedown', () => {
      this.bringDialogToFront(dialog);
    });

    // Stackpanel Drag & Drop Reordering
    if (header) {
      header.addEventListener('dragstart', (e: DragEvent) => {
        const isCurrentStack =
          this.app.layoutMode === 'stackpanel' || document.body.classList.contains('layout-stackpanel');
        const inSide = dialog.closest('.stackpanel-sidebar') !== null;
        if (!isCurrentStack || !inSide) {
          e.preventDefault();
          return;
        }

        const target = e.target as HTMLElement;
        if (target.tagName === 'BUTTON' || target.closest('button') || target.closest('.dialog-btn')) {
          e.preventDefault();
          return;
        }

        this.currentDraggedStackpanelDialog = dialog;
        this.justFinishedStackpanelDrag = true;
        dialog.classList.add('is-dragging');

        // Ensure file drop overlay is hidden and never triggered for internal tool dragging
        const dropOverlay = document.getElementById('dropOverlay') || document.getElementById('drop-zone');
        if (dropOverlay) dropOverlay.classList.remove('active');

        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', dialog.id);
        }
      });

      header.addEventListener('dragend', () => {
        this.currentDraggedStackpanelDialog = null;
        dialog.classList.remove('is-dragging');
        this.clearStackpanelDragIndicators();
        const dropOverlay = document.getElementById('dropOverlay') || document.getElementById('drop-zone');
        if (dropOverlay) dropOverlay.classList.remove('active');
        setTimeout(() => {
          this.justFinishedStackpanelDrag = false;
        }, 200);
      });
    }

    // Floating Mode 2D Window Dragging (supports mouse & touch via Pointer Events)
    if (header) {
      let isDragging = false;
      let startX = 0;
      let startY = 0;
      let initialLeft = 0;
      let initialTop = 0;

      header.addEventListener('pointerdown', (e: PointerEvent) => {
        if (this.isSidebarLayoutMode()) return;
        if ((e.target as HTMLElement).tagName === 'BUTTON' || (e.target as HTMLElement).closest('.dialog-btn')) return;

        isDragging = true;
        startX = e.clientX;
        startY = e.clientY;

        const rect = dialog.getBoundingClientRect();
        initialLeft = rect.left;
        initialTop = rect.top;

        // Bring to front
        this.bringDialogToFront(dialog);

        const onPointerMove = (moveEvent: PointerEvent) => {
          if (!isDragging) return;
          const deltaX = moveEvent.clientX - startX;
          const deltaY = moveEvent.clientY - startY;

          let newLeft = Math.max(0, Math.min(window.innerWidth - dialog.offsetWidth, initialLeft + deltaX));
          let newTop = Math.max(44, Math.min(window.innerHeight - 36, initialTop + deltaY));

          dialog.style.left = `${newLeft}px`;
          dialog.style.top = `${newTop}px`;
          dialog.style.right = 'auto';
          dialog.style.bottom = 'auto';
          dialog.style.transform = 'none';
        };

        const onPointerUp = () => {
          if (isDragging) {
            isDragging = false;
            this.saveDialogLayout();
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', onPointerUp);
            window.removeEventListener('pointercancel', onPointerUp);
          }
        };

        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerUp);
        window.addEventListener('pointercancel', onPointerUp);
      });
    }
  }

  public clearStackpanelDragIndicators(): void {
    const container = this.app.getElement('stackpanelRightSidebar') || document.getElementById('stackpanelRightSidebar');
    if (!container) return;
    const dialogs = container.querySelectorAll('.floating-dialog');
    dialogs.forEach((d) => d.classList.remove('drag-target-above', 'drag-target-below'));
  }

  public initStackpanelDragAndDrop(): void {
    const container = this.app.getElement('stackpanelRightSidebar') || document.getElementById('stackpanelRightSidebar');
    if (!container) return;

    container.addEventListener('dragover', (e: DragEvent) => {
      const isStack = this.app.layoutMode === 'stackpanel' || document.body.classList.contains('layout-stackpanel');
      if (!isStack || !this.currentDraggedStackpanelDialog) return;

      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'move';
      }

      const targetDialog = (e.target as HTMLElement).closest('.stackpanel-sidebar .floating-dialog') as HTMLElement | null;
      if (targetDialog && targetDialog !== this.currentDraggedStackpanelDialog) {
        const rect = targetDialog.getBoundingClientRect();
        const isAfter = e.clientY - rect.top > rect.height / 2;
        this.clearStackpanelDragIndicators();
        if (isAfter) {
          targetDialog.classList.add('drag-target-below');
        } else {
          targetDialog.classList.add('drag-target-above');
        }
      } else {
        this.clearStackpanelDragIndicators();
      }
    });

    container.addEventListener('dragenter', (e: DragEvent) => {
      e.stopPropagation();
    });

    container.addEventListener('dragleave', (e: DragEvent) => {
      e.stopPropagation();
      if (!e.relatedTarget || !container.contains(e.relatedTarget as any)) {
        this.clearStackpanelDragIndicators();
      }
    });

    container.addEventListener('drop', (e: DragEvent) => {
      const isStack = this.app.layoutMode === 'stackpanel' || document.body.classList.contains('layout-stackpanel');
      if (!isStack) return;

      e.preventDefault();
      e.stopPropagation();
      this.clearStackpanelDragIndicators();

      const draggedId = e.dataTransfer?.getData('text/plain');
      const draggedEl =
        this.currentDraggedStackpanelDialog ||
        (draggedId ? container.querySelector<HTMLElement>(`#${draggedId}`) : null);

      if (!draggedEl) return;

      const targetDialog = (e.target as HTMLElement).closest('.stackpanel-sidebar .floating-dialog') as HTMLElement | null;
      if (targetDialog && targetDialog !== draggedEl) {
        const rect = targetDialog.getBoundingClientRect();
        const isAfter = e.clientY - rect.top > rect.height / 2;
        if (isAfter) {
          container.insertBefore(draggedEl, targetDialog.nextSibling);
        } else {
          container.insertBefore(draggedEl, targetDialog);
        }
      } else if (!targetDialog) {
        container.appendChild(draggedEl);
      }

      this.currentDraggedStackpanelDialog = null;
      this.updateStackpanelOrderFromDOM();
      this.justFinishedStackpanelDrag = true;
      setTimeout(() => {
        this.justFinishedStackpanelDrag = false;
      }, 200);
    });
  }

  public updateStackpanelOrderFromDOM(): void {
    const container = this.app.getElement('stackpanelRightSidebar') || document.getElementById('stackpanelRightSidebar');
    if (!container) return;

    const dialogs = Array.from(container.querySelectorAll(':scope > .floating-dialog')) as HTMLElement[];
    dialogs.forEach((dialog, index) => {
      dialog.style.order = String(index);
      const tool = this.app.getToolByDialogId(dialog.id);
      if (tool) {
        (tool as any).order = index + 2; // Offset 2 so Outliner remains #1
      }
    });

    this.saveStackpanelOrder();
    this.app.renderToolsMenu();
    this.renderDockToolbar();
  }

  public saveStackpanelOrder(): void {
    const container = this.app.getElement('stackpanelRightSidebar') || document.getElementById('stackpanelRightSidebar');
    if (!container) return;

    try {
      const dialogs = Array.from(container.querySelectorAll(':scope > .floating-dialog')) as HTMLElement[];
      const orderList = dialogs.map((d) => d.id).filter(Boolean);
      localStorage.setItem('mesheditor_stackpanel_order', JSON.stringify(orderList));
    } catch (e) {
      console.warn('Failed to save stackpanel order to localStorage:', e);
    }
  }

  public restoreStackpanelOrder(): void {
    const container = this.app.getElement('stackpanelRightSidebar') || document.getElementById('stackpanelRightSidebar');
    if (!container) return;

    try {
      const saved = localStorage.getItem('mesheditor_stackpanel_order');
      if (saved) {
        const orderList: string[] = JSON.parse(saved);
        if (Array.isArray(orderList) && orderList.length > 0) {
          const dialogs = Array.from(container.querySelectorAll(':scope > .floating-dialog')) as HTMLElement[];
          const dialogMap = new Map<string, HTMLElement>();
          for (const d of dialogs) {
            if (d.id) dialogMap.set(d.id, d);
          }

          let orderIndex = 0;
          for (const id of orderList) {
            const dialog = dialogMap.get(id);
            if (dialog) {
              container.appendChild(dialog);
              dialog.style.order = String(orderIndex);
              const tool = this.app.getToolByDialogId(id);
              if (tool) {
                (tool as any).order = orderIndex + 2;
              }
              dialogMap.delete(id);
              orderIndex++;
            }
          }

          for (const [, dialog] of dialogMap) {
            container.appendChild(dialog);
            dialog.style.order = String(orderIndex);
            const tool = this.app.getToolByDialogId(dialog.id);
            if (tool) {
              (tool as any).order = orderIndex + 2;
            }
            orderIndex++;
          }

          this.app.renderToolsMenu();
          this.renderDockToolbar();
          return;
        }
      }
    } catch (e) {
      console.warn('Failed to restore stackpanel order from localStorage:', e);
    }

    // If no order is saved in localStorage, sort container children by initial tool.order
    const dialogs = Array.from(container.querySelectorAll(':scope > .floating-dialog')) as HTMLElement[];
    dialogs.sort((a, b) => {
      const toolA = this.app.getToolByDialogId(a.id);
      const toolB = this.app.getToolByDialogId(b.id);
      const orderA = toolA?.order ?? 999;
      const orderB = toolB?.order ?? 999;
      return orderA - orderB;
    });
    dialogs.forEach((dialog, index) => {
      container.appendChild(dialog);
      dialog.style.order = String(index);
    });
  }

  public isCompactViewport(): boolean {
    const containerWidth = this.app.rootContainer?.clientWidth;
    const width =
      containerWidth && containerWidth > 0
        ? containerWidth
        : typeof window !== 'undefined'
        ? window.innerWidth
        : 1280;
    return width <= 1024;
  }

  public applyDialogMinimizedState(dialog: HTMLElement, minimized: boolean): void {
    dialog.classList.toggle('minimized', minimized);
    if (minimized) {
      dialog.classList.remove('active-focus');
    }
    if (dialog.id === 'dialog-outliner') {
      if (minimized) {
        dialog.style.bottom = 'auto';
        dialog.style.height = 'auto';
      } else {
        dialog.style.bottom = '';
        dialog.style.height = '';
      }
    }
    const btnMin = dialog.querySelector('.btn-min') as HTMLElement | null;
    if (btnMin) {
      const targetIcon = minimized ? 'plus' : 'minus';
      if (btnMin.dataset.iconName !== targetIcon || !btnMin.querySelector('svg')) {
        btnMin.dataset.iconName = targetIcon;
        btnMin.innerHTML = `<i class="app-icon" data-lucide="${targetIcon}"></i>`;
        this.app.refreshIcons(btnMin);
      }
      btnMin.title = minimized ? 'Expand' : 'Minimize';
      if (minimized) {
        btnMin.blur();
      }
    }
  }

  /**
   * Stops and disposes any active Character Animation preview and restores the rigged mesh
   * to its bind pose whenever the user switches to another editor tool.
   */
  public stopCharacterAnimationPreviewIfSwitchingTo(targetDialogId?: string | null): void {
    if (
      targetDialogId === 'dialog-character-animation' ||
      targetDialogId === 'dialog-outliner'
    ) {
      return;
    }
    const charTool = this.app.getToolByDialogId('dialog-character-animation');
    if (charTool?.onDeactivate) {
      charTool.onDeactivate(this.app);
    } else {
      (this.app as any).characterAnimationUI?.cancelPendingPreview?.();
      const charSvc = this.app.service?.characterAnimationService;
      if (charSvc?.hasActivePreview?.()) {
        charSvc.stopPreview(true);
      }
    }
  }

  /**
   * Closes the Circle-to-Edit viewport annotation overlay and HUD whenever
   * the user switches to another editor tool.
   */
  public closeCircleToEditIfSwitchingTo(targetDialogId?: string | null): void {
    if (
      targetDialogId === 'dialog-ai-agent' ||
      targetDialogId === 'dialog-outliner'
    ) {
      return;
    }
    const circleToEdit = (this.app as any).aiAgentUI?.circleToEdit;
    if (circleToEdit?.isActive?.()) {
      circleToEdit.deactivate();
    }
  }

  public deactivateOtherExclusiveTools(exceptTool?: ToolInterface | null): void {
    if (
      exceptTool?.name !== 'character_animation' &&
      exceptTool?.dialogId !== 'dialog-character-animation'
    ) {
      this.stopCharacterAnimationPreviewIfSwitchingTo(exceptTool?.dialogId ?? null);
    }
    if (
      exceptTool?.name !== 'ai_agent' &&
      exceptTool?.dialogId !== 'dialog-ai-agent'
    ) {
      this.closeCircleToEditIfSwitchingTo(exceptTool?.dialogId ?? null);
    }
    for (const other of this.app.editorTools) {
      if (other !== exceptTool && other.isExclusive3DTool) {
        other.onDeactivate?.(this.app);
      }
    }
    if (this.app.service.textMeshController?.isSurfacePlacementActive) {
      this.app.service.textMeshController.setSurfacePlacementActive(false);
    }
  }

  public activateExclusive3DTool(toolName: string): void {
    if (this.app.isAIGenerating) return;
    const targetTool = this.app.getToolByName(toolName);
    if (targetTool) {
      this.deactivateOtherExclusiveTools(targetTool);
      targetTool.onActivate?.(this.app);
    }
    this.app.updatePanelButtonStates();
  }

  public toggleDialogMinimize(dialog: HTMLElement, forceState?: boolean): void {
    const isCurrentlyMin = dialog.classList.contains('minimized');
    const willBeMin = forceState !== undefined ? forceState : !isCurrentlyMin;
    const tool = this.app.getToolByDialogId(dialog.id);

    this.applyDialogMinimizedState(dialog, willBeMin);
    if (willBeMin) {
      tool?.onMinimize?.(this.app);
    } else {
      if (this.app.layoutMode === 'stackpanel' || this.app.layoutMode === 'dock') {
        this.accordionMinimizeOthers(dialog, true);
        if (this.app.isStackpanelDrawerCollapsed && dialog.closest('.stackpanel-sidebar')) {
          this.setStackpanelDrawerCollapsed(false);
        }
      }
      this.stopCharacterAnimationPreviewIfSwitchingTo(dialog.id);
      this.closeCircleToEditIfSwitchingTo(dialog.id);
      if (this.app.isAIGenerating && tool?.isExclusive3DTool) {
        tool.onUpdateUI?.(this.app);
      } else {
        if (tool?.isExclusive3DTool) {
          this.deactivateOtherExclusiveTools(tool);
        }
        if (tool?.onMaximize) {
          tool.onMaximize(this.app);
        } else {
          tool?.onOpen?.(this.app);
        }
      }
    }

    this.app.updatePanelButtonStates();
    this.saveDialogLayout();
  }

  public accordionMinimizeOthers(activeDialog: HTMLElement, skipSideEffects: boolean = false): void {
    const isSidebarPanel = activeDialog.closest('.stackpanel-sidebar') !== null;
    for (const id of this.app.dialogIds) {
      const other = this.app.getElement(id);
      if (!other || other === activeDialog || other.style.display === 'none') continue;

      if (isSidebarPanel && other.closest('.stackpanel-sidebar') !== null) {
        if (!other.classList.contains('minimized')) {
          this.applyDialogMinimizedState(other, true);
          const otherTool = this.app.getToolByDialogId(id);
          otherTool?.onMinimize?.(this.app);
        }
      }
    }
    if (!skipSideEffects) {
      this.saveDialogLayout();
    }
  }

  public toggleDialog(id: string, forceOpen?: boolean): void {
    let dialog = this.app.getElement(id);
    if (!dialog) {
      const tool = this.app.getToolByDialogId(id);
      if (tool?.renderView) {
        const container = this.app.getElement<HTMLElement>('stackpanelRightSidebar') || undefined;
        dialog = tool.renderView(container);
        if (dialog) {
          this.setupFloatingDialog(dialog);
          this.app.initSculptUI();
          this.app.initCSGBevelUI();
          this.app.initUVUnwrapUI();
          this.app.initBakingUI();
          this.app.initRiggingUI();
          this.app.initAITextureUI();
          this.app.initTextMeshUI();
          this.app.initDecalUI();
          this.app.initTexturePaintUI();
          this.app.initHeightmapUI();
          this.app.initGaussianSplatUI();
          this.app.refreshIcons();
        }
      }
    }
    if (!dialog) return;

    const isCurrentlyOpen =
      dialog.style.display !== 'none' && (dialog.style.display !== '' || window.getComputedStyle(dialog).display !== 'none');
    const willOpen = forceOpen !== undefined ? forceOpen : !isCurrentlyOpen;
    dialog.style.display = willOpen ? 'flex' : 'none';

    const tool = this.app.getToolByDialogId(id);

    if (willOpen) {
      this.stopCharacterAnimationPreviewIfSwitchingTo(id);
      this.closeCircleToEditIfSwitchingTo(id);
      this.bringDialogToFront(dialog);
      this.applyDialogMinimizedState(dialog, false);
      if (this.app.layoutMode === 'stackpanel' || this.app.layoutMode === 'dock') {
        this.accordionMinimizeOthers(dialog, true);
        if (this.app.isStackpanelDrawerCollapsed && dialog.closest('.stackpanel-sidebar')) {
          this.setStackpanelDrawerCollapsed(false);
        }
      }

      // When opening an exclusive 3D tool, deactivate other exclusive 3D tools without closing their dialogs
      if (tool?.isExclusive3DTool && !this.app.isAIGenerating) {
        this.deactivateOtherExclusiveTools(tool);
      }
      if (this.app.isAIGenerating && tool?.isExclusive3DTool) {
        tool.onUpdateUI?.(this.app);
      } else {
        tool?.onOpen?.(this.app);
      }
    } else {
      tool?.onClose?.(this.app);
      if (this.app.layoutMode === 'dock' && dialog.closest('.stackpanel-sidebar')) {
        const sidebar = this.app.getElement('stackpanelRightSidebar') || document.getElementById('stackpanelRightSidebar');
        const remainingOpen = sidebar
          ? (Array.from(sidebar.querySelectorAll(':scope > .floating-dialog')) as HTMLElement[]).filter(
              (d) => d !== dialog && d.style.display !== 'none'
            )
          : [];
        const hasExpanded = remainingOpen.some((d) => !d.classList.contains('minimized'));
        if (remainingOpen.length > 0 && !hasExpanded) {
          this.toggleDialogMinimize(remainingOpen[0], false);
        }
      }
    }

    this.app.updatePanelButtonStates();
    this.saveDialogLayout();
  }

  public bringDialogToFront(activeDialog: HTMLElement): void {
    const scope = this.app.rootContainer || document;
    const isSidebar = this.isSidebarLayoutMode();

    if (isSidebar && activeDialog.closest('.stackpanel-sidebar')) {
      const sidebarDialogs = Array.from(scope.querySelectorAll('.stackpanel-sidebar .floating-dialog')) as HTMLElement[];
      sidebarDialogs.forEach((d) => d.classList.remove('active-focus'));
      if (!activeDialog.classList.contains('minimized')) {
        activeDialog.classList.add('active-focus');
        this.stopCharacterAnimationPreviewIfSwitchingTo(activeDialog.id);
        this.closeCircleToEditIfSwitchingTo(activeDialog.id);
      }
      return;
    }

    const allDialogs = Array.from(scope.querySelectorAll('.floating-dialog')) as HTMLElement[];
    // Sort other dialogs by their current z-index so relative stacking order is preserved
    const others = allDialogs
      .filter((d) => d !== activeDialog)
      .sort((a, b) => (parseInt(a.style.zIndex || '50', 10) || 50) - (parseInt(b.style.zIndex || '50', 10) || 50));

    others.forEach((d, idx) => {
      d.style.zIndex = String(50 + idx);
      d.classList.remove('active-focus');
    });

    activeDialog.style.zIndex = '60';
    activeDialog.classList.add('active-focus');

    if (!activeDialog.classList.contains('minimized')) {
      this.stopCharacterAnimationPreviewIfSwitchingTo(activeDialog.id);
      this.closeCircleToEditIfSwitchingTo(activeDialog.id);
    }

    // If an exclusive 3D tool dialog is brought to front, make it the active 3D tool
    const targetTool =
      this.app.getToolByDialogId(activeDialog.id) ||
      (activeDialog.id === 'pathExtrusionStudioDialog' ? this.app.getToolByName('path_extrusion') : null);

    if (
      targetTool?.isExclusive3DTool &&
      !activeDialog.classList.contains('minimized') &&
      !targetTool.isActive?.(this.app) &&
      !this.app.isAIGenerating
    ) {
      this.deactivateOtherExclusiveTools(targetTool);
      targetTool.onActivate?.(this.app);
      this.app.updatePanelButtonStates();
    }
  }

  public saveDialogLayout(): void {
    try {
      const layout: Record<string, { left: string; top: string; display: string; open: boolean; minimized: boolean }> = {};
      for (const id of this.app.dialogIds) {
        const dialog = this.app.getElement(id);
        if (dialog) {
          const isOpen =
            dialog.style.display !== 'none' && (dialog.style.display !== '' || window.getComputedStyle(dialog).display !== 'none');
          layout[id] = {
            left: dialog.style.left,
            top: dialog.style.top,
            display: isOpen ? 'flex' : 'none',
            open: isOpen,
            minimized: dialog.classList.contains('minimized'),
          };
        }
      }
      localStorage.setItem('mesheditor_window_layout', JSON.stringify(layout));
    } catch (e) {
      console.warn('Failed to save dialog layout:', e);
    }
  }

  public restoreDialogLayout(): void {
    try {
      const saved = localStorage.getItem('mesheditor_window_layout');
      if (!saved) {
        // First time execution: enable all tools by default when not yet configured by the user
        for (const tool of this.app.editorTools) {
          if (!tool.dialogId) continue;
          const shouldOpen = tool.defaultOpen !== false;
          const dialog = this.app.getElement(tool.dialogId);
          if (dialog) {
            dialog.style.display = shouldOpen ? 'flex' : 'none';
            if (shouldOpen) {
              this.applyDialogMinimizedState(dialog, false);
            }
          }
          if (!shouldOpen) {
            tool.onClose?.(this.app);
          }
        }
        const outliner = this.app.getElement('dialog-outliner');
        if (this.isCompactViewport() && outliner && outliner.style.display !== 'none') {
          this.applyDialogMinimizedState(outliner, true);
          this.app.getToolByDialogId('dialog-outliner')?.onMinimize?.(this.app);
        }
        for (const tool of this.app.editorTools) {
          if (!tool.dialogId || tool.isExclusive3DTool) continue;
          const d = this.app.getElement(tool.dialogId);
          const isOpenAndActive = !!(d && d.style.display !== 'none' && !d.classList.contains('minimized'));
          if (isOpenAndActive) {
            tool.onOpen?.(this.app);
          }
        }
        this.app.updatePanelButtonStates();
        this.app.refreshIcons();
        this.saveDialogLayout();
        return;
      }

      const layout = JSON.parse(saved);

      for (const id of this.app.dialogIds) {
        const dialog = this.app.getElement(id);
        const state = layout[id];
        if (!dialog || !state) continue;

        // Restore position
        const leftVal = state.left || (typeof state.x === 'number' && state.x > 0 ? `${state.x}px` : null);
        const topVal = state.top || (typeof state.y === 'number' && state.y > 0 ? `${state.y}px` : null);

        if (leftVal) {
          dialog.style.left = leftVal;
          dialog.style.right = 'auto';
          dialog.style.transform = 'none';
        }
        if (topVal) {
          dialog.style.top = topVal;
          dialog.style.bottom = 'auto';
          dialog.style.transform = 'none';
        }

        // Restore visibility (support old display: string and new open: boolean)
        let isOpen = true;
        if (state.display !== undefined) {
          isOpen = state.display !== 'none';
        } else if (state.open !== undefined) {
          isOpen = !!state.open;
        }

        dialog.style.display = isOpen ? 'flex' : 'none';

        // Restore minimized state
        const isMin = !!state.minimized;
        this.applyDialogMinimizedState(dialog, isMin);
      }

      // Safeguard: If every default panel is closed, activate standard panels
      const defaultPanelIds = this.app.editorTools
        .filter((t) => t.defaultOpen !== false && t.dialogId)
        .map((t) => t.dialogId!);
      const anyOpen = defaultPanelIds.some((id) => {
        const d = this.app.getElement(id);
        return d && d.style.display !== 'none';
      });
      if (!anyOpen) {
        for (const id of defaultPanelIds) {
          const d = this.app.getElement(id);
          if (d) d.style.display = 'flex';
        }
      }

      // On compact viewports (<= 1024px), always start with Scene Objects minimized
      const outliner = this.app.getElement('dialog-outliner');
      if (this.isCompactViewport() && outliner && outliner.style.display !== 'none') {
        this.applyDialogMinimizedState(outliner, true);
      }

      // Synchronize tool lifecycle state from open dialogs
      for (const tool of this.app.editorTools) {
        if (!tool.dialogId) continue;
        const d = this.app.getElement(tool.dialogId);
        const isOpenAndActive = !!(d && d.style.display !== 'none' && !d.classList.contains('minimized'));
        if (isOpenAndActive) {
          tool.onOpen?.(this.app);
        } else {
          tool.onClose?.(this.app);
        }
      }

      this.app.updatePanelButtonStates();
      this.app.refreshIcons();
    } catch (e) {
      console.warn('Failed to restore dialog layout:', e);
    }
  }
}
