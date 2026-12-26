import { Material, Mesh, Node, TransformNode } from '@babylonjs/core';
import { getSplatCount, isGaussianSplatMesh } from '../splatting/GaussianSplatUtils';
import type { MeshEditorAppHost } from './MeshEditorAppHost';

export class SceneOutlinerService {
  public searchFilter: string = '';
  public collapsedNodeIds: Set<string> = new Set<string>();
  private lastScrolledSelectionKey: string = '';
  private rowByNodeId: Map<string, HTMLElement> = new Map();
  private selectedNodeIdsInDom: Set<string> = new Set();

  constructor(private readonly app: MeshEditorAppHost) {}

  public setSearchFilter(value: string): void {
    this.searchFilter = value;
    this.updateOutliner();
  }

  private isValidSceneNode(n: any): boolean {
    if (!n || n.isDisposed()) return false;
    if (typeof n.isEnabled === 'function' && !n.isEnabled()) return false;
    if (this.app.service.isEditorHelper(n)) return false;
    const className = n.getClassName ? n.getClassName() : '';
    if (className.includes('Camera') || className.includes('Light')) return false;
    return true;
  }

  private getLogicalParent(n: Node): Node | null {
    if (this.app.service.selectionProxyActive && n.parent === this.app.service.selectionProxyNode) {
      return (this.app.service as any).selectionProxyMap?.get(n) || null;
    }
    const p = n.parent;
    if (!p || !this.isValidSceneNode(p)) return null;
    return p;
  }

  private scrollSelectionIntoView(container: HTMLElement, selectionKey: string): void {
    if (!selectionKey) return;
    const scrollContainer = (container.closest('.dialog-body') as HTMLElement | null) || container;
    const selectedRow =
      this.rowByNodeId.get(selectionKey) ||
      (container.querySelector(`.outliner-item[data-node-id="${selectionKey}"]`) as HTMLElement | null) ||
      (container.querySelector('.outliner-item.selected') as HTMLElement | null);

    if (selectedRow) {
      const scrollRect = scrollContainer.getBoundingClientRect();
      const rowRect = selectedRow.getBoundingClientRect();
      const hasLayout = scrollRect.height > 0 && rowRect.height > 0;

      if (hasLayout) {
        const pad = 6;
        if (rowRect.top < scrollRect.top + pad) {
          scrollContainer.scrollTop += rowRect.top - (scrollRect.top + pad);
        } else if (rowRect.bottom > scrollRect.bottom - pad) {
          scrollContainer.scrollTop += rowRect.bottom - (scrollRect.bottom - pad);
        }
      }
    }
  }

  /**
   * Fast-path selection synchronization: toggles `.selected` classes in place
   * without rebuilding the entire outliner DOM tree or re-rendering Lucide icons.
   * Falls back to `updateOutliner()` only when collapsed ancestors must be expanded
   * or a selected node is not yet present in the DOM.
   */
  public syncSelection(): void {
    if (!this.app.outlinerTreeContainer) return;
    const container = this.app.outlinerTreeContainer as HTMLElement;

    if (this.rowByNodeId.size === 0) {
      this.updateOutliner();
      return;
    }

    const nextSelectedIds = new Set<string>();
    for (const node of this.app.service.selectedNodes) {
      if (node && !node.isDisposed()) {
        nextSelectedIds.add(String(node.uniqueId));
      }
    }
    if (this.app.service.selectedMesh && !this.app.service.selectedMesh.isDisposed()) {
      nextSelectedIds.add(String(this.app.service.selectedMesh.uniqueId));
    }

    const primarySelected: Node | null =
      (this.app.service.selectedMesh as Node | null) ||
      (this.app.service.selectedNodes[0] as Node | undefined) ||
      null;
    const selectionKey = primarySelected ? String(primarySelected.uniqueId) : '';
    const selectionChanged = Boolean(selectionKey && selectionKey !== this.lastScrolledSelectionKey);

    // If a newly selected node has collapsed ancestors, expand them and rebuild once
    if (selectionChanged && primarySelected) {
      let ancestor = this.getLogicalParent(primarySelected);
      const visitedAncestors = new Set<Node>();
      let needsRebuild = false;
      while (ancestor && !visitedAncestors.has(ancestor)) {
        visitedAncestors.add(ancestor);
        const ancId = String(ancestor.uniqueId);
        if (this.collapsedNodeIds.delete(ancId)) {
          needsRebuild = true;
        }
        ancestor = this.getLogicalParent(ancestor);
      }
      if (needsRebuild) {
        this.updateOutliner();
        return;
      }
    }

    // If a selected valid node is missing from the rendered rows (and no search filter hides it), rebuild
    if (!this.searchFilter.trim()) {
      for (const id of nextSelectedIds) {
        if (!this.rowByNodeId.has(id)) {
          this.updateOutliner();
          return;
        }
      }
    }

    // In-place class diff: O(selected) instead of O(all scene nodes)
    for (const prevId of this.selectedNodeIdsInDom) {
      if (!nextSelectedIds.has(prevId)) {
        this.rowByNodeId.get(prevId)?.classList.remove('selected');
      }
    }
    for (const nextId of nextSelectedIds) {
      if (!this.selectedNodeIdsInDom.has(nextId)) {
        this.rowByNodeId.get(nextId)?.classList.add('selected');
      }
    }
    this.selectedNodeIdsInDom = nextSelectedIds;
    this.lastScrolledSelectionKey = selectionKey;

    if (selectionChanged && selectionKey) {
      this.scrollSelectionIntoView(container, selectionKey);
    }
  }

  public updateOutliner(): void {
    if (!this.app.outlinerTreeContainer) return;
    const container = this.app.outlinerTreeContainer as HTMLElement;
    const scrollContainer = (container.closest('.dialog-body') as HTMLElement | null) || container;
    const prevScrollTop = scrollContainer.scrollTop;
    container.innerHTML = '';
    this.rowByNodeId.clear();
    this.selectedNodeIdsInDom.clear();

    const filter = this.searchFilter.toLowerCase().trim();

    // Gather all potential scene nodes
    const candidateNodes = new Set<Node>();
    for (const n of this.app.service.scene.rootNodes) {
      if (this.isValidSceneNode(n)) candidateNodes.add(n);
    }
    for (const m of this.app.service.importedMeshes) {
      if (this.isValidSceneNode(m)) candidateNodes.add(m);
    }
    for (const g of this.app.service.groups) {
      if (this.isValidSceneNode(g)) candidateNodes.add(g);
    }
    for (const tn of this.app.service.scene.transformNodes) {
      if (this.isValidSceneNode(tn)) candidateNodes.add(tn);
    }
    for (const m of this.app.service.scene.meshes) {
      if (this.isValidSceneNode(m)) candidateNodes.add(m);
    }

    if (candidateNodes.size === 0) {
      const emptyMsg = document.createElement('div');
      emptyMsg.style.padding = '18px 12px';
      emptyMsg.style.textAlign = 'center';
      emptyMsg.style.color = 'var(--text-secondary)';
      emptyMsg.style.fontSize = '12px';
      emptyMsg.innerHTML =
        'No objects in the scene.<br><span style="font-size:11px; opacity:0.8;">Click "File > Open" or "Tools > Create".</span>';
      this.app.outlinerTreeContainer.appendChild(emptyMsg);
      return;
    }

    // Build proxy children index once if selection proxy is active
    const proxyChildrenByParent = new Map<Node, (TransformNode | Mesh)[]>();
    if (this.app.service.selectionProxyActive) {
      const map = (this.app.service as any).selectionProxyMap as Map<any, any>;
      if (map) {
        for (const [proxiedNode, origParent] of map.entries()) {
          if (origParent && this.isValidSceneNode(proxiedNode)) {
            let list = proxyChildrenByParent.get(origParent);
            if (!list) {
              list = [];
              proxyChildrenByParent.set(origParent, list);
            }
            list.push(proxiedNode);
          }
        }
      }
    }

    // Cache logical children per node using Set deduplication (O(N) total)
    const logicalChildrenCache = new Map<Node, (TransformNode | Mesh)[]>();
    const getLogicalChildren = (parent: Node): (TransformNode | Mesh)[] => {
      const cached = logicalChildrenCache.get(parent);
      if (cached) return cached;
      const children: (TransformNode | Mesh)[] = [];
      const seen = new Set<Node>();
      const rawChildren = parent.getChildren ? parent.getChildren() : [];
      for (let i = 0; i < rawChildren.length; i++) {
        const c = rawChildren[i];
        if (this.isValidSceneNode(c) && !seen.has(c)) {
          seen.add(c);
          children.push(c as any);
        }
      }
      const proxied = proxyChildrenByParent.get(parent);
      if (proxied) {
        for (let i = 0; i < proxied.length; i++) {
          const p = proxied[i];
          if (!seen.has(p)) {
            seen.add(p);
            children.push(p);
          }
        }
      }
      logicalChildrenCache.set(parent, children);
      return children;
    };

    // Determine primary selected node and auto-expand its ancestors when selection changes
    const primarySelected: Node | null =
      (this.app.service.selectedMesh as Node | null) ||
      (this.app.service.selectedNodes[0] as Node | undefined) ||
      null;
    const selectionKey = primarySelected ? String(primarySelected.uniqueId) : '';
    const selectionChanged = Boolean(selectionKey && selectionKey !== this.lastScrolledSelectionKey);

    if (selectionChanged && primarySelected) {
      let ancestor = this.getLogicalParent(primarySelected);
      const visitedAncestors = new Set<Node>();
      while (ancestor && !visitedAncestors.has(ancestor)) {
        visitedAncestors.add(ancestor);
        this.collapsedNodeIds.delete(ancestor.uniqueId.toString());
        ancestor = this.getLogicalParent(ancestor);
      }
    }

    // Precompute selected node Set for O(1) lookup
    const selectedNodeSet = new Set<Node>();
    for (const sn of this.app.service.selectedNodes) {
      selectedNodeSet.add(sn);
    }
    if (this.app.service.selectedMesh) {
      selectedNodeSet.add(this.app.service.selectedMesh);
    }

    // Determine root nodes (nodes whose logical parent is not another valid candidate node)
    const rootNodes: Node[] = [];
    const rootNodeSet = new Set<Node>();
    for (const n of candidateNodes) {
      const p = this.getLogicalParent(n);
      if (!p || !candidateNodes.has(p)) {
        if (!rootNodeSet.has(n)) {
          rootNodeSet.add(n);
          rootNodes.push(n);
        }
      }
    }

    // Memoized filter check so each node is tested at most once
    const filterMatchCache = new Map<Node, boolean>();
    const nodeMatchesFilter = (n: Node): boolean => {
      if (!filter) return true;
      const cached = filterMatchCache.get(n);
      if (cached !== undefined) return cached;
      if ((n.name || '').toLowerCase().includes(filter)) {
        filterMatchCache.set(n, true);
        return true;
      }
      const children = getLogicalChildren(n);
      const match = children.some((c) => nodeMatchesFilter(c));
      filterMatchCache.set(n, match);
      return match;
    };

    // Memoized bottom-up descendant mesh status (avoids O(N^2) collectNodeAndDescendants per row)
    type SubtreeMeshState = { hasMesh: boolean; anyVisible: boolean; allWireframe: boolean };
    const subtreeStateCache = new Map<Node, SubtreeMeshState>();
    const getSubtreeMeshState = (node: Node): SubtreeMeshState => {
      const cached = subtreeStateCache.get(node);
      if (cached) return cached;
      // Guard against cycles
      const initial: SubtreeMeshState = { hasMesh: false, anyVisible: false, allWireframe: true };
      subtreeStateCache.set(node, initial);

      let hasMesh = false;
      let anyVisible = false;
      let allWireframe = true;

      if (node instanceof Mesh) {
        hasMesh = true;
        if (node.isVisible) anyVisible = true;
        if (!this.app.service.isMeshWireframe(node)) allWireframe = false;
      }
      const children = getLogicalChildren(node);
      for (let i = 0; i < children.length; i++) {
        const cs = getSubtreeMeshState(children[i]);
        if (cs.hasMesh) {
          hasMesh = true;
          if (cs.anyVisible) anyVisible = true;
          if (!cs.allWireframe) allWireframe = false;
        }
      }
      const result: SubtreeMeshState = {
        hasMesh,
        anyVisible,
        allWireframe: hasMesh && allWireframe,
      };
      subtreeStateCache.set(node, result);
      return result;
    };

    const renderedNodes = new Set<Node>();
    const fragment = document.createDocumentFragment();

    const renderNode = (node: Node, depth: number, parentElement: HTMLElement | DocumentFragment) => {
      if (renderedNodes.has(node)) return;
      renderedNodes.add(node);

      if (filter && !nodeMatchesFilter(node)) {
        return;
      }

      const children = getLogicalChildren(node);
      const hasChildren = children.length > 0;
      const isGroup = this.app.service.isGroupNode(node);
      const isSelected = selectedNodeSet.has(node);
      const nodeIdStr = node.uniqueId.toString();

      const isForcedOpen = filter.length > 0;
      const isCollapsed = !isForcedOpen && this.collapsedNodeIds.has(nodeIdStr);
      const isExpanded = !isCollapsed;

      const row = document.createElement('div');
      row.className = `outliner-item ${isSelected ? 'selected' : ''} ${isGroup ? 'outliner-item-group' : ''}`;
      row.dataset.nodeId = nodeIdStr;
      row.style.paddingLeft = `${6 + depth * 14}px`;

      this.rowByNodeId.set(nodeIdStr, row);
      if (isSelected) {
        this.selectedNodeIdsInDom.add(nodeIdStr);
      }

      const left = document.createElement('div');
      left.className = 'outliner-item-left';

      // Chevron or spacer
      if (hasChildren) {
        const chevron = document.createElement('span');
        chevron.className = 'outliner-chevron';
        chevron.title = isExpanded ? 'Collapse' : 'Expand';
        chevron.innerHTML = `<i class="app-icon" data-lucide="${isExpanded ? 'chevron-down' : 'chevron-right'}"></i>`;
        chevron.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.collapsedNodeIds.has(nodeIdStr)) {
            this.collapsedNodeIds.delete(nodeIdStr);
          } else {
            this.collapsedNodeIds.add(nodeIdStr);
          }
          this.updateOutliner();
        });
        left.appendChild(chevron);
      } else {
        const spacer = document.createElement('span');
        spacer.className = 'outliner-chevron-spacer';
        left.appendChild(spacer);
      }

      // Icon
      const icon = document.createElement('span');
      icon.className = 'outliner-item-icon';
      let iconName = 'box';
      const isSplat = isGaussianSplatMesh(node);
      if (isGroup) {
        iconName = 'folder';
      } else if (isSplat) {
        iconName = 'sparkles';
      } else if (node instanceof Mesh) {
        iconName = node.getTotalVertices() > 0 ? 'box' : 'box-select';
      } else {
        iconName = 'network';
      }
      icon.innerHTML = `<i class="app-icon" data-lucide="${iconName}"></i>`;
      left.appendChild(icon);

      // Name
      const name = document.createElement('span');
      name.className = 'outliner-item-name';
      name.textContent = node.name || 'Unnamed';
      name.title = node.name || '';
      left.appendChild(name);

      // Badges
      if (isSplat) {
        const splatCount = getSplatCount(node as any);
        const badge = document.createElement('span');
        badge.className = 'outliner-badge';
        badge.textContent = `${splatCount.toLocaleString()} Splats`;
        left.appendChild(badge);
      } else if (node instanceof Mesh && node.getTotalVertices() > 0) {
        const polyCount = Math.floor(node.getTotalIndices() / 3);
        const badge = document.createElement('span');
        badge.className = 'outliner-badge';
        badge.textContent = `${polyCount} Tris`;
        left.appendChild(badge);
      }
      if (hasChildren) {
        const childBadge = document.createElement('span');
        childBadge.className = 'outliner-badge';
        childBadge.textContent = `${children.length} ${children.length === 1 ? 'item' : 'items'}`;
        left.appendChild(childBadge);
      }

      row.appendChild(left);

      // Actions
      const actions = document.createElement('div');
      actions.className = 'outliner-item-actions';

      const subtreeState = node instanceof Mesh ? null : getSubtreeMeshState(node);

      // 1. Visibility toggle
      const btnVis = document.createElement('button');
      btnVis.className = 'outliner-btn outliner-btn-mutate';
      const isVis = node instanceof Mesh ? node.isVisible : Boolean(subtreeState?.anyVisible);
      btnVis.innerHTML = `<i class="app-icon" data-lucide="${isVis ? 'eye' : 'eye-off'}"></i>`;
      btnVis.title = 'Toggle visibility';
      btnVis.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.app.isAIGenerating) return;
        const descMeshes = this.app.service.collectNodeAndDescendants(node as any).meshes;
        const currentVis = node instanceof Mesh ? node.isVisible : descMeshes.some((m) => m.isVisible);
        const nextVis = !currentVis;
        const targets: Mesh[] = [];
        const seenTargets = new Set<Mesh>();
        if (node instanceof Mesh) {
          targets.push(node);
          seenTargets.add(node);
        }
        for (const m of descMeshes) {
          if (!seenTargets.has(m)) {
            seenTargets.add(m);
            targets.push(m);
          }
        }
        const beforeStates = targets.map((m) => ({ mesh: m, visible: m.isVisible }));
        for (const m of targets) {
          m.isVisible = nextVis;
        }
        if (targets.length > 0) {
          this.app.service.recordAction({
            name: `${nextVis ? 'Show' : 'Hide'} "${node.name}"`,
            undo: () => {
              for (const s of beforeStates) {
                if (!s.mesh.isDisposed()) s.mesh.isVisible = s.visible;
              }
            },
            redo: () => {
              for (const s of beforeStates) {
                if (!s.mesh.isDisposed()) s.mesh.isVisible = nextVis;
              }
            },
          });
        }
        this.app.service.events.onSceneModified?.();
      });
      actions.appendChild(btnVis);

      // 2. Focus / Center
      const btnCenter = document.createElement('button');
      btnCenter.className = 'outliner-btn';
      btnCenter.innerHTML = '<i class="app-icon" data-lucide="target"></i>';
      btnCenter.title = 'Center camera on selection';
      btnCenter.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!this.app.isAIGenerating) {
          this.app.service.selectNodes([node as any]);
        }
        this.app.service.focusOnTarget(node as any);
        this.app.showToast(`Centered on "${node.name}"`, 'success');
      });
      actions.appendChild(btnCenter);

      // 3. Wireframe
      const isWire =
        node instanceof Mesh
          ? this.app.service.isMeshWireframe(node)
          : Boolean(subtreeState?.allWireframe);
      const btnWire = document.createElement('button');
      btnWire.className = `outliner-btn outliner-btn-mutate ${isWire ? 'active' : ''}`;
      btnWire.innerHTML = '<i class="app-icon" data-lucide="scan"></i>';
      btnWire.title = 'Toggle wireframe';
      btnWire.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.app.isAIGenerating) return;
        if (node instanceof Mesh) {
          const state = this.app.service.toggleMeshWireframe(node);
          this.app.showToast(`Wireframe ${state ? 'enabled' : 'disabled'} for "${node.name}"`, 'info');
        } else {
          const descMeshes = this.app.service.collectNodeAndDescendants(node as any).meshes;
          const currentWire = descMeshes.length > 0 && descMeshes.every((m) => this.app.service.isMeshWireframe(m));
          const nextState = !currentWire;
          const entries = descMeshes.map((m) => ({
            mesh: m,
            prevMat: m.material,
            prevWire: this.app.service.isMeshWireframe(m),
            nextMat: m.material as Material | null,
          }));
          this.app.service.runWithoutRecording(() => {
            for (const entry of entries) {
              this.app.service.setMeshWireframe(entry.mesh, nextState);
              entry.nextMat = entry.mesh.material;
            }
          });
          if (entries.length > 0) {
            this.app.service.recordAction({
              name: `${nextState ? 'Enable' : 'Disable'} Wireframe "${node.name}"`,
              undo: () => {
                for (const entry of entries) {
                  if (entry.mesh.isDisposed()) continue;
                  entry.mesh.material = entry.prevMat;
                  if (entry.prevMat) (entry.prevMat as any).wireframe = entry.prevWire;
                }
              },
              redo: () => {
                for (const entry of entries) {
                  if (entry.mesh.isDisposed()) continue;
                  entry.mesh.material = entry.nextMat;
                  if (entry.nextMat) (entry.nextMat as any).wireframe = nextState;
                }
              },
            });
          }
          this.app.showToast(`Wireframe ${nextState ? 'enabled' : 'disabled'} for "${node.name}"`, 'info');
        }
        this.updateOutliner();
      });
      actions.appendChild(btnWire);

      // 4. Ungroup (if isGroup)
      if (isGroup) {
        const btnUngroup = document.createElement('button');
        btnUngroup.className = 'outliner-btn outliner-btn-mutate';
        btnUngroup.innerHTML = '<i class="app-icon" data-lucide="folder-minus"></i>';
        btnUngroup.title = 'Ungroup meshes';
        btnUngroup.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.app.isAIGenerating) return;
          this.app.service.selectNodes([node as any]);
          this.app.service.ungroupSelected();
        });
        actions.appendChild(btnUngroup);
      }

      // 5. Delete (deletes node and all its children)
      const btnDel = document.createElement('button');
      btnDel.className = 'outliner-btn outliner-btn-mutate';
      btnDel.innerHTML = '<i class="app-icon" data-lucide="trash-2"></i>';
      btnDel.title = hasChildren ? 'Delete object and children' : 'Delete object';
      btnDel.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.app.isAIGenerating) return;
        this.app.service.selectNodes([node as any]);
        this.app.service.deleteSelected();
      });
      actions.appendChild(btnDel);

      row.appendChild(actions);

      row.addEventListener('click', (e: MouseEvent) => {
        if (this.app.isAIGenerating) return;
        if (e.metaKey || e.ctrlKey || this.app.service.touchMultiSelectActive) {
          this.app.service.toggleNodeSelection(node as any);
        } else if (e.shiftKey) {
          this.app.service.rangeSelectNodes(node as any);
        } else {
          this.app.service.selectNodes([node as any]);
        }
      });

      row.addEventListener('dblclick', () => {
        this.app.service.focusOnTarget(node as any);
      });

      parentElement.appendChild(row);

      // If expanded, render children recursively
      if (hasChildren && isExpanded) {
        for (const child of children) {
          renderNode(child, depth + 1, parentElement);
        }
      }
    };

    for (const root of rootNodes) {
      renderNode(root, 0, fragment);
    }

    container.appendChild(fragment);
    this.app.refreshIcons(container);
    scrollContainer.scrollTop = prevScrollTop;

    this.lastScrolledSelectionKey = selectionKey;

    if (selectionChanged && selectionKey) {
      this.scrollSelectionIntoView(container, selectionKey);
    }
  }
}
