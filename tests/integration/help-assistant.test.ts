import { NullEngine } from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MeshEditorApp } from '../../src/MeshEditorApp';
import { HELP_ASSISTANT_STORAGE_KEY } from '../../src/services/HelpModalService';
import { HELP_ASSISTANT_TOPICS, HELP_TOUR_STEPS } from '../../src/services/helpAssistantContent';
import { MESH_EDITOR_WORKFLOWS } from '../../src/services/workflowsData';

describe('Help Assistant & Guided Tour Integration Tests', () => {
  let container: HTMLDivElement;
  let engine: NullEngine;
  let app: MeshEditorApp;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement('div');
    container.id = 'test-host';
    document.body.appendChild(container);
    engine = new NullEngine();
  });

  afterEach(() => {
    vi.useRealTimers();
    if (app) {
      app.dispose();
    }
    container.remove();
  });

  it('auto-starts the Help Assistant on first visit and persists seen state in localStorage', () => {
    vi.useFakeTimers();
    app = new MeshEditorApp({
      container,
      engine,
      layoutMode: 'dock',
    });

    expect(app.isHelpModalOpen()).toBe(false);
    expect(localStorage.getItem(HELP_ASSISTANT_STORAGE_KEY)).toBeNull();

    // Advance past startup and scene loader initialization
    vi.advanceTimersByTime(1300);

    expect(app.isHelpModalOpen()).toBe(true);
    expect(localStorage.getItem(HELP_ASSISTANT_STORAGE_KEY)).toBe('1');

    app.closeHelpModal();
    expect(app.isHelpModalOpen()).toBe(false);
    app.dispose();

    // Re-mounting when already seen must NOT auto-open
    const container2 = document.createElement('div');
    document.body.appendChild(container2);
    const engine2 = new NullEngine();
    const app2 = new MeshEditorApp({
      container: container2,
      engine: engine2,
      layoutMode: 'dock',
    });

    vi.advanceTimersByTime(1300);
    expect(app2.isHelpModalOpen()).toBe(false);

    app2.dispose();
    container2.remove();
  });

  it('renders all goal-oriented task topics including Workflows and switches tabs cleanly', () => {
    app = new MeshEditorApp({
      container,
      engine,
      autoShowHelpOnFirstVisit: false,
    });

    app.openHelpModal();
    const helpModal = container.querySelector('#helpModal') as HTMLElement;
    expect(helpModal).not.toBeNull();
    expect(app.isHelpModalOpen()).toBe(true);

    const navBtns = Array.from(helpModal.querySelectorAll<HTMLButtonElement>('[data-help-topic]'));
    expect(navBtns.map((b) => b.getAttribute('data-help-topic'))).toEqual(
      HELP_ASSISTANT_TOPICS.map((t) => t.id)
    );

    // Switch to Setup AI via nav button
    const setupAiTab = helpModal.querySelector('#helpTab-setup-ai') as HTMLButtonElement;
    setupAiTab.click();
    expect(setupAiTab.getAttribute('aria-selected')).toBe('true');

    const setupAiPane = helpModal.querySelector('#helpPane-setup-ai') as HTMLElement;
    const welcomePane = helpModal.querySelector('#helpPane-welcome') as HTMLElement;
    expect(setupAiPane.hasAttribute('hidden')).toBe(false);
    expect(welcomePane.hasAttribute('hidden')).toBe(true);

    // Switch via Welcome goal card
    (helpModal.querySelector('#helpTab-welcome') as HTMLButtonElement).click();
    const compressGoalCard = helpModal.querySelector('[data-jump-topic="compress"]') as HTMLButtonElement;
    compressGoalCard.click();
    expect((helpModal.querySelector('#helpTab-compress') as HTMLElement).getAttribute('aria-selected')).toBe('true');
  });

  it('filters help topics with live plain-English search and jumps to matching guide', () => {
    app = new MeshEditorApp({
      container,
      engine,
      autoShowHelpOnFirstVisit: false,
    });

    app.openHelpModal();
    const helpModal = container.querySelector('#helpModal') as HTMLElement;
    const searchInput = helpModal.querySelector('#helpAssistantSearchInput') as HTMLInputElement;
    const resultsPane = helpModal.querySelector('#helpSearchResultsPane') as HTMLElement;

    searchInput.value = 'draco';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));

    expect(resultsPane.style.display).toBe('block');
    expect(resultsPane.textContent).toContain('Compress Models');

    const jumpBtn = resultsPane.querySelector('[data-jump-topic="compress"]') as HTMLButtonElement;
    expect(jumpBtn).not.toBeNull();
    jumpBtn.click();

    expect(resultsPane.style.display).toBe('none');
    expect((helpModal.querySelector('#helpTab-compress') as HTMLElement).getAttribute('aria-selected')).toBe('true');

    // Empty-match search shows helpful suggestion
    searchInput.value = 'zzznonexistenttopic';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(resultsPane.textContent).toContain('No matching guides');
  });

  it('launches target tools and settings directly from interactive help action buttons', () => {
    app = new MeshEditorApp({
      container,
      engine,
      autoShowHelpOnFirstVisit: false,
    });

    app.openHelpModal('setup-ai');
    const helpModal = container.querySelector('#helpModal') as HTMLElement;
    const openAiSettingsBtn = helpModal.querySelector('[data-help-action="open-ai-settings"]') as HTMLButtonElement;
    openAiSettingsBtn.click();

    expect(app.isHelpModalOpen()).toBe(false);
    const settingsModal = container.querySelector('#settingsModal') as HTMLDialogElement;
    expect(settingsModal.open || settingsModal.hasAttribute('open')).toBe(true);
    expect(container.querySelector('#settingsTabBtnAI')?.getAttribute('aria-selected')).toBe('true');

    // Also test opening Create Mesh from Create New Models topic
    app.closeSettingsModal();
    app.openHelpModal('create');
    const openCreateBtn = helpModal.querySelector('[data-help-action="open-create-mesh"]') as HTMLButtonElement;
    openCreateBtn.click();

    expect(app.isHelpModalOpen()).toBe(false);
    expect(app.isDialogOpen('dialog-create-primitive')).toBe(true);

    // Also test opening MiniCAD Studio from Create New Models topic
    app.openHelpModal('create');
    const openMiniCadBtn = helpModal.querySelector('[data-help-action="open-minicad"]') as HTMLButtonElement;
    expect(openMiniCadBtn).not.toBeNull();
    openMiniCadBtn.click();

    expect(app.isHelpModalOpen()).toBe(false);
    expect(app.isDialogOpen('dialog-minicad')).toBe(true);
  });

  it('runs the non-modal Guided Tour across all steps and supports returning to Help Hub', () => {
    app = new MeshEditorApp({
      container,
      engine,
      autoShowHelpOnFirstVisit: false,
    });

    app.openHelpModal('welcome');
    const tourBtn = container.querySelector('#btnHelpStartTourHeader') as HTMLButtonElement;
    tourBtn.click();

    expect(app.isHelpModalOpen()).toBe(false);
    expect(app.isGuidedTourOpen()).toBe(true);

    const popover = container.querySelector('#helpTourPopover') as HTMLElement;
    const titleEl = popover.querySelector('#helpTourStepTitle') as HTMLElement;
    const prevBtn = popover.querySelector('#btnTourPrev') as HTMLButtonElement;
    const nextBtn = popover.querySelector('#btnTourNext') as HTMLButtonElement;

    expect(titleEl.textContent).toBe(HELP_TOUR_STEPS[0].title);
    expect(prevBtn.disabled).toBe(true);

    nextBtn.click();
    expect(titleEl.textContent).toBe(HELP_TOUR_STEPS[1].title);
    expect(prevBtn.disabled).toBe(false);

    // Jump to last step via dot
    const lastDot = popover.querySelector(`[data-tour-step="${HELP_TOUR_STEPS.length - 1}"]`) as HTMLButtonElement;
    lastDot.click();
    expect(titleEl.textContent).toBe(HELP_TOUR_STEPS[HELP_TOUR_STEPS.length - 1].title);
    expect(nextBtn.textContent).toContain('Finish');

    // Finish tour
    nextBtn.click();
    expect(app.isGuidedTourOpen()).toBe(false);

    // Start tour and return to Help Hub
    app.startGuidedTour(0);
    expect(app.isGuidedTourOpen()).toBe(true);
    (popover.querySelector('#btnTourOpenHub') as HTMLButtonElement).click();
    expect(app.isGuidedTourOpen()).toBe(false);
    expect(app.isHelpModalOpen()).toBe(true);
  });

  it('automatically opens Settings tabs, activates AI Mesh Agent / Create Mesh, switches Dock categories, opens Export modal, and cleans up on finish', () => {
    app = new MeshEditorApp({
      container,
      engine,
      autoShowHelpOnFirstVisit: false,
    });

    const settingsEditingIdx = HELP_TOUR_STEPS.findIndex((s) => s.id === 'settings-editing');
    const settingsAiIdx = HELP_TOUR_STEPS.findIndex((s) => s.id === 'settings-ai-provider');
    const aiAgentIdx = HELP_TOUR_STEPS.findIndex((s) => s.id === 'ai-mesh-agent');
    const createMeshIdx = HELP_TOUR_STEPS.findIndex((s) => s.id === 'create-mesh');
    const generatorsIdx = HELP_TOUR_STEPS.findIndex((s) => s.id === 'cat-generators');
    const exportIdx = HELP_TOUR_STEPS.findIndex((s) => s.id === 'export-dialog');
    const happyIdx = HELP_TOUR_STEPS.findIndex((s) => s.id === 'happy-modelling');

    expect(settingsEditingIdx).toBeGreaterThan(0);
    expect(exportIdx).toBeGreaterThan(generatorsIdx);
    expect(happyIdx).toBe(HELP_TOUR_STEPS.length - 1);

    app.startGuidedTour(settingsEditingIdx);
    const popover = container.querySelector('#helpTourPopover') as HTMLElement;
    const goToStep = (idx: number) => {
      (popover.querySelector(`[data-tour-step="${idx}"]`) as HTMLButtonElement).click();
    };
    const settingsModal = container.querySelector('#settingsModal') as HTMLElement;
    const editingTab = container.querySelector('#settingsTabBtnEditing') as HTMLElement;
    const aiTab = container.querySelector('#settingsTabBtnAI') as HTMLElement;
    expect(settingsModal.hasAttribute('open') || settingsModal.classList.contains('active')).toBe(true);
    expect(editingTab.getAttribute('aria-selected')).toBe('true');

    goToStep(settingsAiIdx);
    expect(aiTab.getAttribute('aria-selected')).toBe('true');

    goToStep(aiAgentIdx);
    expect((container.querySelector('#dialog-ai-agent') as HTMLElement).classList.contains('minimized')).toBe(false);

    goToStep(createMeshIdx);
    expect((container.querySelector('#dialog-create-primitive') as HTMLElement).classList.contains('minimized')).toBe(false);

    goToStep(generatorsIdx);
    const genTab = container.querySelector('.dock-category-tab[data-category="Generators"]') as HTMLElement;
    expect(genTab.getAttribute('aria-selected')).toBe('true');

    goToStep(exportIdx);
    const exportModal = container.querySelector('#exportModal') as HTMLElement;
    expect(exportModal.classList.contains('active')).toBe(true);

    goToStep(happyIdx);
    expect(exportModal.classList.contains('active')).toBe(false);
    expect((container.querySelector('#helpTourStepTitle') as HTMLElement).textContent).toContain('Happy Modelling');
  });

  it('allows toggling first-visit auto-start back on via footer checkbox', () => {
    app = new MeshEditorApp({
      container,
      engine,
      autoShowHelpOnFirstVisit: false,
    });

    app.openHelpModal();
    expect(localStorage.getItem(HELP_ASSISTANT_STORAGE_KEY)).toBe('1');

    const chk = container.querySelector('#chkHelpShowOnNextVisit') as HTMLInputElement;
    expect(chk.checked).toBe(false);

    chk.checked = true;
    chk.dispatchEvent(new Event('change', { bubbles: true }));
    expect(localStorage.getItem(HELP_ASSISTANT_STORAGE_KEY)).toBeNull();

    chk.checked = false;
    chk.dispatchEvent(new Event('change', { bubbles: true }));
    expect(localStorage.getItem(HELP_ASSISTANT_STORAGE_KEY)).toBe('1');
  });

  it('renders interactive Workflows & Use Cases library with filtering, video modal, and global search', () => {
    app = new MeshEditorApp({
      container,
      engine,
      autoShowHelpOnFirstVisit: false,
    });

    app.openHelpModal('workflows');
    const helpModal = container.querySelector('#helpModal') as HTMLElement;
    const workflowsTab = helpModal.querySelector('#helpTab-workflows') as HTMLButtonElement;
    expect(workflowsTab.getAttribute('aria-selected')).toBe('true');

    // Renders all workflows synced from docs/workflows-data.js
    const cards = helpModal.querySelectorAll('.help-wf-card');
    expect(cards.length).toBe(MESH_EDITOR_WORKFLOWS.length);
    const countEl = helpModal.querySelector('#helpWorkflowCount') as HTMLElement;
    expect(countEl.textContent).toBe(`${MESH_EDITOR_WORKFLOWS.length} workflows`);

    // Filter by "With Video" pill
    const videoPill = helpModal.querySelector('[data-wf-filter="video"]') as HTMLButtonElement;
    expect(videoPill).not.toBeNull();
    videoPill.click();
    const videoCards = helpModal.querySelectorAll('.help-wf-card');
    expect(videoCards.length).toBeGreaterThan(0);
    expect(videoCards.length).toBeLessThan(MESH_EDITOR_WORKFLOWS.length);

    // Open video lightbox from a workflow thumbnail button
    const thumbBtn = helpModal.querySelector('.help-wf-video-thumb-btn') as HTMLButtonElement;
    expect(thumbBtn).not.toBeNull();
    thumbBtn.click();

    const videoModal = container.querySelector('#helpWorkflowVideoModal') as HTMLDialogElement;
    expect(videoModal).not.toBeNull();
    expect(videoModal.open || videoModal.hasAttribute('open') || videoModal.classList.contains('active')).toBe(true);
    const iframe = videoModal.querySelector('#helpWfVideoModalIframe') as HTMLIFrameElement;
    expect(iframe.src).toContain('youtube.com/embed/');

    // Closing video modal clears iframe src
    app.helpModals.closeHelpWorkflowVideoModal();
    expect(iframe.getAttribute('src')).toBe('');

    // Filter by local workflow search input + empty state + reset
    const wfSearch = helpModal.querySelector('#helpWorkflowSearchInput') as HTMLInputElement;
    wfSearch.value = 'zzznomatchingworkflow';
    wfSearch.dispatchEvent(new Event('input', { bubbles: true }));
    const emptyEl = helpModal.querySelector('#helpWorkflowEmpty') as HTMLElement;
    expect(emptyEl.hidden).toBe(false);

    const resetBtn = helpModal.querySelector('#btnHelpWorkflowReset') as HTMLButtonElement;
    resetBtn.click();
    expect(emptyEl.hidden).toBe(true);
    expect(helpModal.querySelectorAll('.help-wf-card').length).toBe(MESH_EDITOR_WORKFLOWS.length);

    // Global Help Assistant search also matches workflow recipes
    const globalSearch = helpModal.querySelector('#helpAssistantSearchInput') as HTMLInputElement;
    const resultsPane = helpModal.querySelector('#helpSearchResultsPane') as HTMLElement;
    globalSearch.value = 'photogrammetry';
    globalSearch.dispatchEvent(new Event('input', { bubbles: true }));
    expect(resultsPane.style.display).toBe('block');
    expect(resultsPane.textContent).toContain('Workflows & Use Cases');
    expect(resultsPane.querySelector('[data-jump-topic="workflows"]')).not.toBeNull();
  });
});
