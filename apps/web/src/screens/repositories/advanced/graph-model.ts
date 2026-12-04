import type { GitGraph, GitGraphCommit } from '@dwp/contracts';
import { labelTable, translate } from '../../../i18n';

// Pure model of the commit graph: lane styles (colour + shape + letter), SVG geometry computed
// from the server's lane data, page merging, search and keyboard navigation. No React, no DOM.

export type ThemeMode = 'dark' | 'light';

/** Eight lane colours with >= 3:1 contrast on the surface of their theme (graphics, not text). */
export const LANE_PALETTE: Record<ThemeMode, readonly string[]> = {
  dark: ['#58a6ff', '#3fb950', '#d29922', '#f778ba', '#a371f7', '#39c5cf', '#f0883e', '#9da7b3'],
  light: ['#0969da', '#1a7f37', '#9a6700', '#bf3989', '#8250df', '#0f7b8a', '#bc4c00', '#57606a'],
};

export const LANE_SHAPES = ['circle', 'square', 'diamond', 'triangle'] as const;
export type LaneShape = (typeof LANE_SHAPES)[number];

const SHAPE_NAMES: Record<LaneShape, string> = labelTable({
  circle: 'adv.lane.shape.circle',
  square: 'adv.lane.shape.square',
  diamond: 'adv.lane.shape.diamond',
  triangle: 'adv.lane.shape.triangle',
});

export type LaneStyle = {
  lane: number;
  color: string;
  shape: LaneShape;
  /** `A`, `B`, ... `Z`, `AA`... Lane 0 is `A`. */
  letter: string;
  /** Screen-reader / legend text: "làn B (hình vuông)". */
  text: string;
};

export function laneLetter(lane: number): string {
  let value = lane;
  let letter = '';
  do {
    letter = String.fromCharCode(65 + (value % 26)) + letter;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return letter;
}

/**
 * A lane's identity is colour AND shape AND letter. Eight colours x four shapes are combined so
 * neighbouring lanes always differ in at least one non-colour cue.
 */
export function laneStyle(lane: number, mode: ThemeMode): LaneStyle {
  const palette = LANE_PALETTE[mode];
  const shape = LANE_SHAPES[
    (lane + Math.floor(lane / palette.length)) % LANE_SHAPES.length
  ] as LaneShape;
  const letter = laneLetter(lane);
  return {
    lane,
    color: palette[lane % palette.length] as string,
    shape,
    letter,
    text: translate('adv.lane.text', { letter, shape: SHAPE_NAMES[shape] }),
  };
}

// --- Geometry ---------------------------------------------------------------------------------

export type GraphGeometry = {
  laneWidth: number;
  rowHeight: number;
  nodeRadius: number;
  /** Left padding of the first lane. */
  padding: number;
  /** Total SVG width. */
  width: number;
};

export const ROW_HEIGHT = 34;

/**
 * Sizes the graph column: lanes get up to `maxLaneWidth` but shrink so that `laneCount` lanes
 * never exceed `maxWidth` (narrow screens); never below 7px so edges stay distinguishable.
 */
export function graphGeometry(
  laneCount: number,
  options: { maxWidth: number; maxLaneWidth?: number; rowHeight?: number } = { maxWidth: 160 },
): GraphGeometry {
  const lanes = Math.max(1, laneCount);
  const maxLane = options.maxLaneWidth ?? 16;
  const padding = 4;
  const laneWidth = Math.max(
    7,
    Math.min(maxLane, Math.floor((options.maxWidth - padding * 2) / lanes)),
  );
  return {
    laneWidth,
    rowHeight: options.rowHeight ?? ROW_HEIGHT,
    nodeRadius: Math.max(3, Math.min(5, Math.floor(laneWidth / 2.4))),
    padding,
    width: padding * 2 + lanes * laneWidth,
  };
}

export type EdgeKind = 'incoming' | 'pass' | 'merge' | 'parent';

export type GraphEdge = {
  kind: EdgeKind;
  /** The lane whose colour the edge uses. */
  lane: number;
  /** SVG path data. */
  d: string;
};

export type RowLayout = {
  sha: string;
  lane: number;
  nodeX: number;
  nodeY: number;
  isMerge: boolean;
  edges: GraphEdge[];
};

export function laneX(lane: number, geometry: GraphGeometry): number {
  return geometry.padding + lane * geometry.laneWidth + geometry.laneWidth / 2;
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Straight when both ends share an x, otherwise an S-curve between the two points. */
function curve(x1: number, y1: number, x2: number, y2: number): string {
  if (x1 === x2) return `M${round(x1)} ${round(y1)}V${round(y2)}`;
  const dy = y2 - y1;
  return `M${round(x1)} ${round(y1)}C${round(x1)} ${round(y1 + dy * 0.7)} ${round(x2)} ${round(y1 + dy * 0.3)} ${round(x2)} ${round(y2)}`;
}

/**
 * Turns the server's lane data into per-row SVG edges. The server gives, for every row, the lane of
 * its node, the lane each parent edge continues in (`parentLanes`), the lanes passing straight
 * through (`passLanes`) and the other lanes ending at the node (`mergeLanes`). Whether the node's
 * own lane has an edge coming from above is not sent: it is derived from the previous row (an edge
 * is open below a row when it is a pass lane or a parent lane there), which is why pages must be
 * concatenated before layout.
 */
export function layoutRows(
  commits: readonly GitGraphCommit[],
  geometry: GraphGeometry,
): RowLayout[] {
  const h = geometry.rowHeight;
  const mid = h / 2;
  let open = new Set<number>();
  return commits.map((commit) => {
    const nodeX = laneX(commit.lane, geometry);
    const edges: GraphEdge[] = [];
    for (const lane of commit.passLanes) {
      const x = laneX(lane, geometry);
      edges.push({ kind: 'pass', lane, d: `M${round(x)} 0V${h}` });
    }
    if (open.has(commit.lane)) {
      edges.push({ kind: 'incoming', lane: commit.lane, d: `M${round(nodeX)} 0V${round(mid)}` });
    }
    for (const lane of commit.mergeLanes) {
      edges.push({
        kind: 'merge',
        lane,
        d: curve(laneX(lane, geometry), 0, nodeX, mid),
      });
    }
    commit.parentLanes.forEach((lane) => {
      edges.push({
        kind: 'parent',
        lane,
        d: curve(nodeX, mid, laneX(lane, geometry), h),
      });
    });
    open = new Set([...commit.passLanes, ...commit.parentLanes]);
    return {
      sha: commit.sha,
      lane: commit.lane,
      nodeX,
      nodeY: mid,
      isMerge: commit.parents.length > 1,
      edges,
    };
  });
}

/** SVG path of a lane shape centred on (x, y). */
export function shapePath(shape: LaneShape, x: number, y: number, r: number): string {
  switch (shape) {
    case 'square':
      return `M${round(x - r)} ${round(y - r)}h${r * 2}v${r * 2}h${-r * 2}z`;
    case 'diamond':
      return `M${round(x)} ${round(y - r - 1)}L${round(x + r + 1)} ${round(y)}L${round(x)} ${round(y + r + 1)}L${round(x - r - 1)} ${round(y)}z`;
    case 'triangle':
      return `M${round(x)} ${round(y - r - 1)}L${round(x + r + 1)} ${round(y + r)}L${round(x - r - 1)} ${round(y + r)}z`;
    default:
      return '';
  }
}

// --- Pages ------------------------------------------------------------------------------------

/** Concatenates the loaded pages in order, dropping repeated shas (a refetch may overlap). */
export function flattenPages(pages: readonly GitGraph[]): GitGraphCommit[] {
  const seen = new Set<string>();
  const commits: GitGraphCommit[] = [];
  for (const page of pages) {
    for (const commit of page.commits) {
      if (seen.has(commit.sha)) continue;
      seen.add(commit.sha);
      commits.push(commit);
    }
  }
  return commits;
}

export function maxLaneCount(
  pages: readonly GitGraph[],
  commits: readonly GitGraphCommit[],
): number {
  const fromPages = pages.reduce((max, page) => Math.max(max, page.laneCount), 0);
  const fromCommits = commits.reduce(
    (max, commit) =>
      Math.max(
        max,
        commit.lane + 1,
        ...commit.parentLanes.map((lane) => lane + 1),
        ...commit.passLanes.map((lane) => lane + 1),
      ),
    0,
  );
  return Math.max(fromPages, fromCommits, 1);
}

/** The lanes actually used (for the legend), in order. */
export function usedLanes(commits: readonly GitGraphCommit[]): number[] {
  const lanes = new Set<number>();
  for (const commit of commits) lanes.add(commit.lane);
  return [...lanes].sort((a, b) => a - b);
}

// --- Search -----------------------------------------------------------------------------------

/** Subject, author, sha prefix or ref name contains the query (case-insensitive). */
export function matchesQuery(commit: GitGraphCommit, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  if (commit.sha.toLowerCase().startsWith(q)) return true;
  return (
    commit.subject.toLowerCase().includes(q) ||
    commit.authorName.toLowerCase().includes(q) ||
    commit.authorEmail.toLowerCase().includes(q) ||
    commit.refs.some((ref) => ref.name.toLowerCase().includes(q))
  );
}

export function matchIndexes(commits: readonly GitGraphCommit[], query: string): number[] {
  const result: number[] = [];
  commits.forEach((commit, index) => {
    if (matchesQuery(commit, query)) result.push(index);
  });
  return result;
}

/** The next/previous match after `from`, wrapping around; `null` without matches. */
export function stepMatch(
  matches: readonly number[],
  from: number,
  direction: 1 | -1,
): number | null {
  if (matches.length === 0) return null;
  if (direction === 1) return matches.find((index) => index > from) ?? (matches[0] as number);
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    if ((matches[i] as number) < from) return matches[i] as number;
  }
  return matches[matches.length - 1] as number;
}

// --- Keyboard ---------------------------------------------------------------------------------

export type RowKey = 'ArrowUp' | 'ArrowDown' | 'Home' | 'End' | 'PageUp' | 'PageDown';

/** Roving-tabindex target of a navigation key; `null` for keys that do not move. */
export function nextRowIndex(
  current: number,
  key: string,
  count: number,
  page = 10,
): number | null {
  if (count <= 0) return null;
  const clamp = (value: number) => Math.max(0, Math.min(count - 1, value));
  switch (key) {
    case 'ArrowUp':
      return clamp(current - 1);
    case 'ArrowDown':
      return clamp(current + 1);
    case 'PageUp':
      return clamp(current - page);
    case 'PageDown':
      return clamp(current + page);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

// --- Row text ---------------------------------------------------------------------------------

/** Accessible name of a row: everything a sighted user reads from the graph. */
export function rowLabel(commit: GitGraphCommit, style: LaneStyle, isCompare = false): string {
  const parts = [
    commit.shortSha,
    commit.subject,
    commit.authorName,
    style.text,
    commit.parents.length > 1 ? translate('adv.row.merge', { n: commit.parents.length }) : null,
    commit.parents.length === 0 ? translate('adv.row.root') : null,
    commit.refs.length > 0
      ? translate('adv.row.refs', { names: commit.refs.map((ref) => ref.name).join(', ') })
      : null,
    isCompare ? translate('adv.row.compare') : null,
  ];
  return parts.filter(Boolean).join(', ');
}

export const GRAPH_PAGE_SIZE = 60;
