/**
 * Deterministic Row/Shelf-Packing Layout Engine for Asset Packs.
 * Arranges root TransformNodes on an invisible ground grid (Y = 0) with guaranteed zero overlap.
 */

export interface ShelfPackItemInput {
  id: string;
  width: number;
  depth: number;
  height?: number;
}

export interface ShelfPackPlacement {
  id: string;
  /** World X coordinate of the root TransformNode (center of the footprint) */
  x: number;
  /** World Y coordinate of the root TransformNode (always 0 = grounded) */
  y: number;
  /** World Z coordinate of the root TransformNode (center of the footprint) */
  z: number;
  /** Footprint width along X */
  width: number;
  /** Footprint depth along Z */
  depth: number;
  /** 0-based shelf/row index */
  row: number;
  /** 0-based column index inside the shelf */
  col: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface ShelfPackOptions {
  /** Minimum clear gap between adjacent asset bounding boxes in meters */
  padding: number;
  /** Maximum row width in meters; <= 0 automatically computes a balanced square-ish shelf width */
  maxRowWidth?: number;
  /** World origin X to center (or anchor) the packed layout */
  originX?: number;
  /** World origin Z to center (or anchor) the packed layout */
  originZ?: number;
  /** When true (default), centers the entire pack around (originX, originZ). When false, starts at (originX, originZ) extending toward +X/+Z. */
  centerPack?: boolean;
  /** When true (default), sorts items by descending depth before shelf-packing to minimize wasted row height. */
  sortByDepth?: boolean;
}

export interface ShelfPackResult {
  placements: ShelfPackPlacement[];
  byId: Map<string, ShelfPackPlacement>;
  totalWidth: number;
  totalDepth: number;
  rowCount: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface Bounds2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * Computes a guaranteed non-overlapping Row/Shelf-Packing layout on the Y = 0 plane.
 */
export function computeRowShelfLayout(
  items: ShelfPackItemInput[],
  options: ShelfPackOptions
): ShelfPackResult {
  const byId = new Map<string, ShelfPackPlacement>();
  if (!items || items.length === 0) {
    return {
      placements: [],
      byId,
      totalWidth: 0,
      totalDepth: 0,
      rowCount: 0,
      minX: 0,
      maxX: 0,
      minZ: 0,
      maxZ: 0,
    };
  }

  const padding = Math.max(0.05, Number.isFinite(options.padding) ? options.padding : 0.8);
  const originX = Number.isFinite(options.originX) ? Number(options.originX) : 0;
  const originZ = Number.isFinite(options.originZ) ? Number(options.originZ) : 0;
  const centerPack = options.centerPack !== false;
  const sortByDepth = options.sortByDepth !== false;

  const normalized = items.map((item, idx) => ({
    id: item.id,
    order: idx,
    width: Math.max(0.1, Number.isFinite(item.width) ? item.width : 1),
    depth: Math.max(0.1, Number.isFinite(item.depth) ? item.depth : 1),
  }));

  const ordered = sortByDepth
    ? [...normalized].sort((a, b) => {
        if (Math.abs(b.depth - a.depth) > 1e-4) return b.depth - a.depth;
        if (Math.abs(b.width - a.width) > 1e-4) return b.width - a.width;
        return a.order - b.order;
      })
    : normalized;

  const maxSingleWidth = ordered.reduce((acc, it) => Math.max(acc, it.width), 0.1);
  let targetRowWidth =
    options.maxRowWidth && Number.isFinite(options.maxRowWidth) && options.maxRowWidth > 0
      ? Math.max(maxSingleWidth, options.maxRowWidth)
      : 0;

  if (targetRowWidth <= 0) {
    // Compute a clean near-square shelf width from total padded footprint area
    const totalPaddedArea = ordered.reduce(
      (sum, it) => sum + (it.width + padding) * (it.depth + padding),
      0
    );
    const sqrtWidth = Math.sqrt(totalPaddedArea) * 1.12;
    targetRowWidth = Math.max(maxSingleWidth, sqrtWidth);
  }

  interface RawShelfItem {
    id: string;
    width: number;
    depth: number;
    row: number;
    col: number;
    rawX: number;
    rawZ: number;
  }

  const shelves: Array<{ items: RawShelfItem[]; width: number; depth: number; zStart: number }> = [];
  let currentShelfItems: RawShelfItem[] = [];
  let cursorX = 0;
  let currentRowDepth = 0;
  let cursorZ = 0;

  const flushShelf = () => {
    if (currentShelfItems.length === 0) return;
    const rowWidth = Math.max(0, cursorX - padding);
    shelves.push({
      items: currentShelfItems,
      width: rowWidth,
      depth: currentRowDepth,
      zStart: cursorZ,
    });
    cursorZ += currentRowDepth + padding;
    currentShelfItems = [];
    cursorX = 0;
    currentRowDepth = 0;
  };

  for (const item of ordered) {
    if (currentShelfItems.length > 0 && cursorX + item.width > targetRowWidth + 1e-6) {
      flushShelf();
    }
    const rowIndex = shelves.length;
    const colIndex = currentShelfItems.length;
    currentShelfItems.push({
      id: item.id,
      width: item.width,
      depth: item.depth,
      row: rowIndex,
      col: colIndex,
      rawX: cursorX + item.width * 0.5,
      rawZ: cursorZ + item.depth * 0.5,
    });
    cursorX += item.width + padding;
    if (item.depth > currentRowDepth) {
      currentRowDepth = item.depth;
    }
  }
  flushShelf();

  const totalWidth = shelves.reduce((acc, s) => Math.max(acc, s.width), 0);
  const totalDepth = Math.max(0, cursorZ - padding);

  // Align each shelf nicely: center shorter rows horizontally within totalWidth for tidy presentation,
  // while keeping exact vertical row separation and guaranteed horizontal spacing.
  const offsetX = centerPack ? originX - totalWidth * 0.5 : originX;
  const offsetZ = centerPack ? originZ - totalDepth * 0.5 : originZ;

  const placements: ShelfPackPlacement[] = [];
  let globalMinX = Infinity;
  let globalMaxX = -Infinity;
  let globalMinZ = Infinity;
  let globalMaxZ = -Infinity;

  for (const shelf of shelves) {
    const rowCenterShift = centerPack ? (totalWidth - shelf.width) * 0.5 : 0;
    for (const item of shelf.items) {
      const x = round4(offsetX + rowCenterShift + item.rawX);
      // Center each item vertically within its shelf's Z band so rows look cleanly aligned
      const z = round4(offsetZ + shelf.zStart + shelf.depth * 0.5);
      const halfW = item.width * 0.5;
      const halfD = item.depth * 0.5;
      const minX = round4(x - halfW);
      const maxX = round4(x + halfW);
      const minZ = round4(z - halfD);
      const maxZ = round4(z + halfD);

      if (minX < globalMinX) globalMinX = minX;
      if (maxX > globalMaxX) globalMaxX = maxX;
      if (minZ < globalMinZ) globalMinZ = minZ;
      if (maxZ > globalMaxZ) globalMaxZ = maxZ;

      const placement: ShelfPackPlacement = {
        id: item.id,
        x,
        y: 0,
        z,
        width: item.width,
        depth: item.depth,
        row: item.row,
        col: item.col,
        minX,
        maxX,
        minZ,
        maxZ,
      };
      placements.push(placement);
      byId.set(item.id, placement);
    }
  }

  return {
    placements,
    byId,
    totalWidth: round4(totalWidth),
    totalDepth: round4(totalDepth),
    rowCount: shelves.length,
    minX: Number.isFinite(globalMinX) ? globalMinX : 0,
    maxX: Number.isFinite(globalMaxX) ? globalMaxX : 0,
    minZ: Number.isFinite(globalMinZ) ? globalMinZ : 0,
    maxZ: Number.isFinite(globalMaxZ) ? globalMaxZ : 0,
  };
}

/**
 * Verifies that no two placements overlap (and optionally respect minimum clearance).
 */
export function hasAnyPlacementOverlap(
  placements: ShelfPackPlacement[],
  minClearance: number = 0
): boolean {
  const eps = 1e-4;
  for (let i = 0; i < placements.length; i++) {
    const a = placements[i];
    for (let j = i + 1; j < placements.length; j++) {
      const b = placements[j];
      const overlapX = a.minX < b.maxX + minClearance - eps && a.maxX + minClearance - eps > b.minX;
      const overlapZ = a.minZ < b.maxZ + minClearance - eps && a.maxZ + minClearance - eps > b.minZ;
      if (overlapX && overlapZ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Computes a clean anchor origin (originX, originZ) that places a new asset pack beside
 * existing non-pack scene geometry so nothing overlaps.
 */
export function computeNonOverlappingPackOrigin(
  existingSceneBounds: Bounds2D | null,
  padding: number
): { originX: number; originZ: number; centerPack: boolean } {
  if (!existingSceneBounds) {
    return { originX: 0, originZ: 0, centerPack: true };
  }
  const gap = Math.max(1.0, padding * 1.5);
  return {
    originX: round4(existingSceneBounds.maxX + gap),
    originZ: round4(existingSceneBounds.minZ),
    centerPack: false,
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
