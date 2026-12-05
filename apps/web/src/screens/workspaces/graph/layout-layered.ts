// Layered layout of the workspace DAG (docs/design/15-workspace-dag.md §4.3): one column per
// start layer (dependencies on the left), members of a column ordered by barycenter sweeps to cut
// crossings, long edges reserve a slot with a virtual node so they do not run through members.
// Pure, no DOM: unit tested and cheap enough to run in one pass (200 members in a few ms).

export type LayoutEdge = {
  /** The member that is depended upon (left side). */
  from: string;
  /** The member that depends on `from` (right side). */
  to: string;
};

export type LayoutOptions = {
  nodeWidth: number;
  nodeHeight: number;
  /** Horizontal space between two columns. */
  gapX: number;
  /** Vertical space between two members of a column. */
  gapY: number;
  /** Down+up sweeps of the barycenter ordering. */
  sweeps: number;
};

export const DEFAULT_LAYOUT: LayoutOptions = {
  nodeWidth: 208,
  nodeHeight: 72,
  gapX: 72,
  gapY: 24,
  sweeps: 6,
};

export type LayoutResult = {
  positions: Map<string, { x: number; y: number }>;
  /** Members of each column, top to bottom (the order the keyboard navigation follows). */
  order: string[][];
  width: number;
  height: number;
  /** Edge crossings between neighbouring columns of the final ordering. */
  crossings: number;
};

/** A member or a virtual node holding the place of a long edge in a column. */
type Slot = { id: string; virtual: boolean };

const virtualId = (from: string, to: string, layer: number): string =>
  `\u0000${from}\u0000${to}\u0000${layer}`;

/**
 * Assigns every member of `layers` a position. Members that appear in `edges` but not in `layers`
 * are ignored; an edge that does not go from a lower to a higher layer is ignored too (a cycle
 * never reaches the layout: the graph is validated first).
 */
export function layoutLayered(
  layers: readonly (readonly string[])[],
  edges: readonly LayoutEdge[],
  options: Partial<LayoutOptions> = {},
): LayoutResult {
  const opts: LayoutOptions = { ...DEFAULT_LAYOUT, ...options };
  const layerOf = new Map<string, number>();
  layers.forEach((layer, index) => layer.forEach((id) => layerOf.set(id, index)));

  // Columns of slots, with virtual nodes along the edges that skip layers.
  const columns: Slot[][] = layers.map((layer) => layer.map((id) => ({ id, virtual: false })));
  const links: LayoutEdge[] = [];
  for (const edge of edges) {
    const a = layerOf.get(edge.from);
    const b = layerOf.get(edge.to);
    if (a === undefined || b === undefined || b <= a) continue;
    let previous = edge.from;
    for (let layer = a + 1; layer < b; layer += 1) {
      const id = virtualId(edge.from, edge.to, layer);
      (columns[layer] as Slot[]).push({ id, virtual: true });
      links.push({ from: previous, to: id });
      previous = id;
    }
    links.push({ from: previous, to: edge.to });
  }

  const up = new Map<string, string[]>();
  const down = new Map<string, string[]>();
  for (const link of links) {
    const toList = up.get(link.to);
    if (toList) toList.push(link.from);
    else up.set(link.to, [link.from]);
    const fromList = down.get(link.from);
    if (fromList) fromList.push(link.to);
    else down.set(link.from, [link.to]);
  }

  const index = new Map<string, number>();
  const reindex = (column: readonly Slot[]) => column.forEach((slot, i) => index.set(slot.id, i));
  columns.forEach(reindex);

  const sortBy = (column: Slot[], neighbours: Map<string, string[]>) => {
    const keyed = column.map((slot, position) => {
      const list = neighbours.get(slot.id);
      if (!list || list.length === 0) return { slot, key: position, position };
      let sum = 0;
      for (const id of list) sum += index.get(id) ?? 0;
      return { slot, key: sum / list.length, position };
    });
    // Stable: members without neighbours and equal keys keep their given order.
    keyed.sort((x, y) => x.key - y.key || x.position - y.position);
    column.splice(0, column.length, ...keyed.map((item) => item.slot));
    reindex(column);
  };

  for (let sweep = 0; sweep < opts.sweeps; sweep += 1) {
    for (let c = 1; c < columns.length; c += 1) sortBy(columns[c] as Slot[], up);
    for (let c = columns.length - 2; c >= 0; c -= 1) sortBy(columns[c] as Slot[], down);
  }

  // Vertical placement: real members take a full row, virtual nodes half of the gap; columns are
  // centred on the tallest one.
  const row = opts.nodeHeight + opts.gapY;
  const virtualRow = opts.gapY;
  const heights = columns.map((column) =>
    column.reduce((sum, slot) => sum + (slot.virtual ? virtualRow : row), 0),
  );
  const tallest = Math.max(0, ...heights);
  const positions = new Map<string, { x: number; y: number }>();
  columns.forEach((column, c) => {
    let y = (tallest - (heights[c] as number)) / 2;
    for (const slot of column) {
      if (!slot.virtual) positions.set(slot.id, { x: c * (opts.nodeWidth + opts.gapX), y });
      y += slot.virtual ? virtualRow : row;
    }
  });

  return {
    positions,
    order: columns.map((column) => column.filter((slot) => !slot.virtual).map((slot) => slot.id)),
    width: columns.length === 0 ? 0 : columns.length * (opts.nodeWidth + opts.gapX) - opts.gapX,
    height: Math.max(0, tallest - opts.gapY),
    crossings: countCrossings(
      columns.map((column) => column.map((slot) => slot.id)),
      links,
    ),
  };
}

/**
 * Crossings between the edges of each pair of neighbouring columns, for an ordering given as
 * ids per column. Edges are taken as they are (virtual hops included by the caller).
 */
export function countCrossings(
  order: readonly (readonly string[])[],
  links: readonly LayoutEdge[],
): number {
  const column = new Map<string, number>();
  const row = new Map<string, number>();
  order.forEach((ids, c) =>
    ids.forEach((id, r) => {
      column.set(id, c);
      row.set(id, r);
    }),
  );
  const byColumn = new Map<number, [number, number][]>();
  for (const link of links) {
    const a = column.get(link.from);
    const b = column.get(link.to);
    if (a === undefined || b === undefined || b !== a + 1) continue;
    const list = byColumn.get(a) ?? [];
    list.push([row.get(link.from) as number, row.get(link.to) as number]);
    byColumn.set(a, list);
  }
  let crossings = 0;
  for (const list of byColumn.values()) {
    // Two edges cross when their order on the left is the opposite of their order on the right.
    list.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    // Count inversions of the right-hand rows with a merge-free O(n log n) Fenwick tree.
    const size = Math.max(0, ...list.map((pair) => pair[1])) + 2;
    const tree = new Array<number>(size + 1).fill(0);
    let seen = 0;
    for (const [leftRow, rightRow] of list) {
      void leftRow;
      let below = 0;
      for (let i = rightRow + 1; i > 0; i -= i & -i) below += tree[i] as number;
      crossings += seen - below;
      for (let i = rightRow + 1; i <= size; i += i & -i) tree[i] = (tree[i] as number) + 1;
      seen += 1;
    }
  }
  return crossings;
}
