import type {
  CanvasPositionDto,
  DagEdgeCondition,
  ReplaceWorkspaceGraphRequest,
  RetryPolicyDto,
  ValidateWorkspaceGraphRequest,
  WorkspaceDependencyDto,
  WorkspaceFailurePolicy,
  WorkspaceGraphIssueDto,
  WorkspaceMemberDto,
  WorkspaceMemberReadiness,
  WorkspaceNodeOnError,
} from '@dwp/contracts';
import { buildGraphModel, type GraphModel } from '../graph-model';

// The graph being edited on the canvas (docs/design/15-workspace-dag.md §5.5): a draft of the
// whole graph, the reducer that changes it, undo/redo history, the instant cycle check and the
// mapping to the `PUT /graph` and `POST /graph/validate` bodies. Pure and DOM-free.

export const MAX_MEMBERS = 200;
export const MAX_DEPENDENCIES = 2000;
export const HISTORY_LIMIT = 100;

export type DraftNode = {
  id: string;
  /** Not saved yet: the id is made here and the server keeps it. */
  isNew: boolean;
  projectId: string;
  actionId: string | null;
  /** Kept as the server has it; null for a new member (the server picks its default). */
  role: string | null;
  readiness: WorkspaceMemberReadiness;
  /** Custom name; null shows `defaultName`. */
  label: string | null;
  /** "project · action": what the node is called without a label. */
  defaultName: string;
  timeoutMs: number | null;
  retry: RetryPolicyDto | null;
  onError: WorkspaceNodeOnError;
  enabled: boolean;
  /** Pinned canvas position; null = placed by the automatic layout. */
  position: CanvasPositionDto | null;
};

/** `memberId` depends on `dependsOnMemberId` (the arrow on the canvas runs the other way round). */
export type DraftEdge = {
  memberId: string;
  dependsOnMemberId: string;
  condition: DagEdgeCondition;
};

export type DraftSettings = {
  maxConcurrency: number | null;
  failurePolicy: WorkspaceFailurePolicy;
};

export type Draft = {
  nodes: DraftNode[];
  edges: DraftEdge[];
  settings: DraftSettings;
};

export type NodePatch = Partial<Omit<DraftNode, 'id' | 'isNew' | 'defaultName'>>;

export const displayName = (node: Pick<DraftNode, 'label' | 'defaultName'>): string =>
  node.label ?? node.defaultName;

export const sameEdge = (
  edge: Pick<DraftEdge, 'memberId' | 'dependsOnMemberId'>,
  memberId: string,
  dependsOnMemberId: string,
): boolean => edge.memberId === memberId && edge.dependsOnMemberId === dependsOnMemberId;

// --- from / to the server -------------------------------------------------------------------------

export function fromServer(input: {
  members: readonly WorkspaceMemberDto[];
  dependencies: readonly Pick<
    WorkspaceDependencyDto,
    'memberId' | 'dependsOnMemberId' | 'condition'
  >[];
  settings: DraftSettings;
  /** The name of a member without its label ("project · action"). */
  defaultNameOf: (memberId: string) => string;
}): Draft {
  const nodes = [...input.members]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map<DraftNode>((member) => ({
      id: member.id,
      isNew: false,
      projectId: member.projectId,
      actionId: member.actionId,
      role: member.role,
      readiness: member.readiness,
      label: member.label,
      defaultName: input.defaultNameOf(member.id),
      timeoutMs: member.timeoutMs,
      retry: member.retry,
      onError: member.onError,
      enabled: member.enabled,
      position: member.position,
    }));
  return {
    nodes,
    edges: input.dependencies.map((edge) => ({
      memberId: edge.memberId,
      dependsOnMemberId: edge.dependsOnMemberId,
      condition: edge.condition,
    })),
    settings: { ...input.settings },
  };
}

/**
 * The body of `PUT /graph`. Every field of every member is sent: the server replaces the graph
 * and keeps a stored value only for what is left out (so a cleared label travels as `null`).
 * `envOverrides` is left out on purpose, which keeps the values the server holds.
 */
export function toReplaceRequest(
  draft: Draft,
  baseRevision?: number,
): ReplaceWorkspaceGraphRequest {
  return {
    ...toValidateRequest(draft),
    ...(baseRevision === undefined ? {} : { baseRevision }),
  };
}

/** The body of `POST /graph/validate` (the save body without `baseRevision`). */
export function toValidateRequest(draft: Draft): ValidateWorkspaceGraphRequest {
  return {
    members: draft.nodes.map((node) => ({
      id: node.id,
      projectId: node.projectId,
      actionId: node.actionId,
      ...(node.role ? { role: node.role } : {}),
      readiness: node.readiness,
      label: node.label,
      timeoutMs: node.timeoutMs,
      retry: node.retry,
      onError: node.onError,
      enabled: node.enabled,
      position: node.position,
    })),
    dependencies: draft.edges.map((edge) => ({
      memberId: edge.memberId,
      dependsOnMemberId: edge.dependsOnMemberId,
      condition: edge.condition,
    })),
    settings: {
      maxConcurrency: draft.settings.maxConcurrency,
      failurePolicy: draft.settings.failurePolicy,
    },
  };
}

export function draftsEqual(a: Draft, b: Draft): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

// --- cycles ---------------------------------------------------------------------------------------

/**
 * The cycle that "`memberId` depends on `dependsOnMemberId`" would create (ids following
 * "depends on", the first repeated at the end), or null. A copy of `wouldCreateCycle` of
 * `packages/core`; both run the vectors of `packages/core/test/workspaces/graph-vectors.json`.
 */
export function wouldCreateCycle(
  edges: readonly Pick<DraftEdge, 'memberId' | 'dependsOnMemberId'>[],
  memberId: string,
  dependsOnMemberId: string,
): string[] | null {
  if (memberId === dependsOnMemberId) return [memberId, memberId];
  const dependsOn = new Map<string, string[]>();
  for (const edge of edges) {
    const list = dependsOn.get(edge.memberId);
    if (list) list.push(edge.dependsOnMemberId);
    else dependsOn.set(edge.memberId, [edge.dependsOnMemberId]);
  }
  const parent = new Map<string, string>();
  const seen = new Set<string>([dependsOnMemberId]);
  const queue = [dependsOnMemberId];
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index] as string;
    if (current === memberId) {
      const path = [memberId];
      for (let step = memberId; step !== dependsOnMemberId;) {
        step = parent.get(step) as string;
        path.push(step);
      }
      return [memberId, ...path.reverse()];
    }
    for (const next of dependsOn.get(current) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      parent.set(next, current);
      queue.push(next);
    }
  }
  return null;
}

export type ConnectCheck =
  | { ok: true }
  | { ok: false; reason: 'unknown' | 'self' | 'duplicate' | 'cycle' | 'limit'; cycle?: string[] };

/** Whether "`memberId` depends on `dependsOnMemberId`" may be added to the draft, and why not. */
export function checkConnect(
  draft: Pick<Draft, 'nodes' | 'edges'>,
  memberId: string,
  dependsOnMemberId: string,
): ConnectCheck {
  const known = new Set(draft.nodes.map((node) => node.id));
  if (!known.has(memberId) || !known.has(dependsOnMemberId)) {
    return { ok: false, reason: 'unknown' };
  }
  if (memberId === dependsOnMemberId) return { ok: false, reason: 'self' };
  if (draft.edges.some((edge) => sameEdge(edge, memberId, dependsOnMemberId))) {
    return { ok: false, reason: 'duplicate' };
  }
  if (draft.edges.length >= MAX_DEPENDENCIES) return { ok: false, reason: 'limit' };
  const cycle = wouldCreateCycle(draft.edges, memberId, dependsOnMemberId);
  return cycle ? { ok: false, reason: 'cycle', cycle } : { ok: true };
}

/** Problems the draft has by itself (the server's `validate` adds the ones needing its data). */
export function localIssues(draft: Draft): WorkspaceGraphIssueDto[] {
  const issues: WorkspaceGraphIssueDto[] = [];
  if (draft.nodes.length > MAX_MEMBERS) issues.push({ code: 'too_many_members' });
  if (draft.edges.length > MAX_DEPENDENCIES) issues.push({ code: 'too_many_dependencies' });
  const seen: DraftEdge[] = [];
  for (const edge of draft.edges) {
    const cycle = wouldCreateCycle(seen, edge.memberId, edge.dependsOnMemberId);
    if (cycle) {
      issues.push({
        code: edge.memberId === edge.dependsOnMemberId ? 'self_dependency' : 'cycle',
        memberId: edge.memberId,
        dependsOnMemberId: edge.dependsOnMemberId,
        cycle,
      });
    } else {
      seen.push(edge);
    }
  }
  return issues;
}

// --- layout helpers -------------------------------------------------------------------------------

/** The model of the canvas for a draft; `ignorePositions` is the automatic layout of all nodes. */
export function draftModel(draft: Draft, options: { ignorePositions?: boolean } = {}): GraphModel {
  const names = new Map(draft.nodes.map((node) => [node.id, displayName(node)]));
  return buildGraphModel({
    members: draft.nodes.map((node, sortOrder) => ({
      id: node.id,
      projectId: node.projectId,
      actionId: node.actionId,
      enabled: node.enabled,
      position: options.ignorePositions ? null : node.position,
      sortOrder,
    })),
    dependencies: draft.edges,
    graph: undefined,
    labelOf: (id) => names.get(id) ?? id,
  });
}

/** Positions of the layered layout for every node (what "Arrange" pins). */
export function arrangedPositions(draft: Draft): { id: string; position: CanvasPositionDto }[] {
  return draftModel(draft, { ignorePositions: true }).nodes.map((node) => ({
    id: node.id,
    position: { x: Math.round(node.x), y: Math.round(node.y) },
  }));
}

/** A free place for a new node: below everything drawn, at the left edge (or the origin). */
export function freePosition(
  model: Pick<GraphModel, 'nodes' | 'layoutOptions'>,
): CanvasPositionDto {
  if (model.nodes.length === 0) return { x: 0, y: 0 };
  const { nodeHeight, gapY } = model.layoutOptions;
  const left = Math.min(...model.nodes.map((node) => node.x));
  const bottom = Math.max(...model.nodes.map((node) => node.y));
  return { x: Math.round(left), y: Math.round(bottom + nodeHeight + gapY) };
}

// --- reducer + history ----------------------------------------------------------------------------

export type EditAction =
  | { type: 'addNode'; node: DraftNode }
  | { type: 'removeNodes'; ids: readonly string[] }
  | { type: 'patchNode'; id: string; patch: NodePatch; coalesce?: string }
  | {
      type: 'moveNodes';
      moves: readonly { id: string; position: CanvasPositionDto }[];
      coalesce?: string;
    }
  | { type: 'connect'; memberId: string; dependsOnMemberId: string; condition?: DagEdgeCondition }
  | {
      type: 'setCondition';
      memberId: string;
      dependsOnMemberId: string;
      condition: DagEdgeCondition;
    }
  | { type: 'removeEdge'; memberId: string; dependsOnMemberId: string }
  | { type: 'setSettings'; patch: Partial<DraftSettings>; coalesce?: string }
  | { type: 'arrange' }
  | { type: 'undo' }
  | { type: 'redo' }
  /** Replaces the draft and the saved version it is compared with, and forgets the history. */
  | { type: 'reset'; draft: Draft };

export type EditState = {
  /** What the server holds (the draft is "dirty" when it differs from this). */
  base: Draft;
  draft: Draft;
  past: Draft[];
  future: Draft[];
  /** Key of the last coalesced change: the same key again extends that history step. */
  lastKey: string | null;
};

export const initialEditState = (draft: Draft): EditState => ({
  base: draft,
  draft,
  past: [],
  future: [],
  lastKey: null,
});

export const isDirty = (state: EditState): boolean => !draftsEqual(state.base, state.draft);
export const canUndo = (state: EditState): boolean => state.past.length > 0;
export const canRedo = (state: EditState): boolean => state.future.length > 0;

function apply(draft: Draft, action: EditAction): Draft {
  switch (action.type) {
    case 'addNode':
      if (draft.nodes.length >= MAX_MEMBERS || draft.nodes.some((n) => n.id === action.node.id)) {
        return draft;
      }
      return { ...draft, nodes: [...draft.nodes, action.node] };
    case 'removeNodes': {
      const gone = new Set(action.ids);
      if (!draft.nodes.some((node) => gone.has(node.id))) return draft;
      return {
        ...draft,
        nodes: draft.nodes.filter((node) => !gone.has(node.id)),
        edges: draft.edges.filter(
          (edge) => !gone.has(edge.memberId) && !gone.has(edge.dependsOnMemberId),
        ),
      };
    }
    case 'patchNode': {
      const index = draft.nodes.findIndex((node) => node.id === action.id);
      if (index < 0) return draft;
      const nodes = draft.nodes.slice();
      nodes[index] = { ...(nodes[index] as DraftNode), ...action.patch };
      return { ...draft, nodes };
    }
    case 'moveNodes': {
      const moves = new Map(action.moves.map((move) => [move.id, move.position]));
      return {
        ...draft,
        nodes: draft.nodes.map((node) =>
          moves.has(node.id)
            ? { ...node, position: moves.get(node.id) as CanvasPositionDto }
            : node,
        ),
      };
    }
    case 'connect': {
      if (!checkConnect(draft, action.memberId, action.dependsOnMemberId).ok) return draft;
      return {
        ...draft,
        edges: [
          ...draft.edges,
          {
            memberId: action.memberId,
            dependsOnMemberId: action.dependsOnMemberId,
            condition: action.condition ?? 'on_ready',
          },
        ],
      };
    }
    case 'setCondition':
      return {
        ...draft,
        edges: draft.edges.map((edge) =>
          sameEdge(edge, action.memberId, action.dependsOnMemberId)
            ? { ...edge, condition: action.condition }
            : edge,
        ),
      };
    case 'removeEdge':
      return {
        ...draft,
        edges: draft.edges.filter(
          (edge) => !sameEdge(edge, action.memberId, action.dependsOnMemberId),
        ),
      };
    case 'setSettings':
      return { ...draft, settings: { ...draft.settings, ...action.patch } };
    case 'arrange': {
      const positions = new Map(arrangedPositions(draft).map((item) => [item.id, item.position]));
      return {
        ...draft,
        nodes: draft.nodes.map((node) => ({
          ...node,
          position: positions.get(node.id) ?? node.position,
        })),
      };
    }
    default:
      return draft;
  }
}

const coalesceKey = (action: EditAction): string | null =>
  'coalesce' in action && action.coalesce ? action.coalesce : null;

export function editReducer(state: EditState, action: EditAction): EditState {
  switch (action.type) {
    case 'reset':
      return initialEditState(action.draft);
    case 'undo': {
      const previous = state.past[state.past.length - 1];
      if (!previous) return state;
      return {
        ...state,
        draft: previous,
        past: state.past.slice(0, -1),
        future: [state.draft, ...state.future].slice(0, HISTORY_LIMIT),
        lastKey: null,
      };
    }
    case 'redo': {
      const next = state.future[0];
      if (!next) return state;
      return {
        ...state,
        draft: next,
        past: [...state.past, state.draft].slice(-HISTORY_LIMIT),
        future: state.future.slice(1),
        lastKey: null,
      };
    }
    default: {
      const draft = apply(state.draft, action);
      if (draft === state.draft) return state;
      const key = coalesceKey(action);
      const extend = key !== null && key === state.lastKey && state.past.length > 0;
      return {
        ...state,
        draft,
        past: extend ? state.past : [...state.past, state.draft].slice(-HISTORY_LIMIT),
        future: [],
        lastKey: key,
      };
    }
  }
}

// --- small helpers the panels share -------------------------------------------------------------

/** The edges a node has as dependent ("it depends on ...") and as dependency ("... depend on it"). */
export function edgesOf(
  draft: Pick<Draft, 'edges'>,
  id: string,
): { incoming: DraftEdge[]; outgoing: DraftEdge[] } {
  return {
    incoming: draft.edges.filter((edge) => edge.memberId === id),
    outgoing: draft.edges.filter((edge) => edge.dependsOnMemberId === id),
  };
}

export function newNodeId(): string {
  return globalThis.crypto.randomUUID();
}

export function createNode(input: {
  projectId: string;
  actionId: string | null;
  defaultName: string;
  position: CanvasPositionDto | null;
  id?: string;
}): DraftNode {
  return {
    id: input.id ?? newNodeId(),
    isNew: true,
    projectId: input.projectId,
    actionId: input.actionId,
    role: null,
    readiness: 'running',
    label: null,
    defaultName: input.defaultName,
    timeoutMs: null,
    retry: null,
    onError: 'fail',
    enabled: true,
    position: input.position,
  };
}
