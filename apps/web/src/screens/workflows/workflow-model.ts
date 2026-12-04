import type {
  CreateWorkflowRequest,
  RealtimeEnvelope,
  UpdateWorkflowRequest,
  WorkflowDto,
  WorkflowNodeRunDto,
  WorkflowNodeRunStateDto,
  WorkflowRunDetailDto,
  WorkflowRunDto,
  WorkflowRunStateDto,
  WorkflowValidationResultDto,
} from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import {
  describeError,
  serverContentText,
  translate,
  translateDynamic,
  type PlainKey,
} from '../../i18n';
import { errorDomainCode } from '../environments/env-model';
import type { StateDisplay } from '../workspaces/workspace-model';

// Pure logic of the Workflows screens: the structured editor's draft model <-> definition,
// local validation, mapping server issues onto nodes, run/node states and realtime merging,
// and error mapping. Kept apart from the components for unit tests.

// --- Draft model --------------------------------------------------------------------------

export type ConditionKind = 'default' | 'success' | 'failure' | 'always' | 'expression';

export type NodeDraft = {
  /** Stable React key; the node id is editable, so it cannot be the key. */
  key: string;
  id: string;
  name: string;
  type: 'action' | 'script';
  actionId: string;
  executable: string;
  /** One argument per line; no shell parsing. */
  argsText: string;
  workingDirectory: string;
  timeoutMs: string;
  maxAttempts: string;
  retryDelayMs: string;
  conditionKind: ConditionKind;
  expression: string;
  allowFailure: boolean;
  /** Ids of the nodes this one runs after (edges `dep -> this`). */
  dependsOn: string[];
  /** Node properties the editor does not edit (env, parallelGroup, anything unknown): kept. */
  extra: Record<string, unknown>;
  /** Script properties the editor does not edit: kept so the server can reject them. */
  scriptExtra: Record<string, unknown>;
};

export type DefinitionInput = {
  nodes: Record<string, unknown>[];
  edges: Record<string, unknown>[];
};

const NODE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const EDITED_NODE_KEYS = new Set([
  'id',
  'name',
  'type',
  'actionId',
  'script',
  'timeoutMs',
  'retry',
  'condition',
  'allowFailure',
]);
const EDITED_SCRIPT_KEYS = new Set(['executable', 'args', 'workingDirectory']);

let draftCounter = 0;
const nextKey = () => `draft-${(draftCounter += 1)}`;

export function newNodeDraft(existingIds: readonly string[]): NodeDraft {
  let n = existingIds.length + 1;
  while (existingIds.includes(`step-${n}`)) n += 1;
  return {
    key: nextKey(),
    id: `step-${n}`,
    name: '',
    type: 'action',
    actionId: '',
    executable: '',
    argsText: '',
    workingDirectory: '',
    timeoutMs: '',
    maxAttempts: '',
    retryDelayMs: '',
    conditionKind: 'default',
    expression: '',
    allowFailure: false,
    dependsOn: [],
    extra: {},
    scriptExtra: {},
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const numText = (value: unknown): string => (typeof value === 'number' ? String(value) : '');

/** Reads a (possibly sloppy) definition into drafts; unknown properties are carried along. */
export function definitionToDrafts(definition: { nodes?: unknown; edges?: unknown }): NodeDraft[] {
  const nodes = Array.isArray(definition.nodes) ? definition.nodes.filter(isRecord) : [];
  const edges = Array.isArray(definition.edges) ? definition.edges.filter(isRecord) : [];
  return nodes.map((node) => {
    const script = isRecord(node.script) ? node.script : undefined;
    const retry = isRecord(node.retry) ? node.retry : undefined;
    const condition = node.condition;
    const extra: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (!EDITED_NODE_KEYS.has(key)) extra[key] = value;
    }
    const scriptExtra: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(script ?? {})) {
      if (!EDITED_SCRIPT_KEYS.has(key)) scriptExtra[key] = value;
    }
    const id = text(node.id);
    let conditionKind: ConditionKind = 'default';
    let expression = '';
    if (condition === 'success' || condition === 'failure' || condition === 'always') {
      conditionKind = condition;
    } else if (isRecord(condition)) {
      conditionKind = 'expression';
      expression = text(condition.expression);
    }
    return {
      key: nextKey(),
      id,
      name: text(node.name),
      type: node.type === 'script' ? 'script' : 'action',
      actionId: text(node.actionId),
      executable: text(script?.executable),
      argsText: Array.isArray(script?.args) ? script.args.map(String).join('\n') : '',
      workingDirectory: text(script?.workingDirectory),
      timeoutMs: numText(node.timeoutMs),
      maxAttempts: numText(retry?.maxAttempts),
      retryDelayMs: numText(retry?.delayMs),
      conditionKind,
      expression,
      allowFailure: node.allowFailure === true,
      dependsOn: edges.filter((edge) => edge.to === id).map((edge) => text(edge.from)),
      extra,
      scriptExtra,
    };
  });
}

function toInt(value: string): number | undefined {
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  const number = Number(trimmed);
  return Number.isFinite(number) ? Math.trunc(number) : undefined;
}

/** Arguments from lines; trailing blank lines are noise, inner blank lines are empty arguments. */
export function parseArgs(argsText: string): string[] {
  const lines = argsText.split(/\r?\n/);
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Request body of the definition. Edge order = node order, then dependency order. */
export function draftsToDefinition(drafts: readonly NodeDraft[]): DefinitionInput {
  const nodes = drafts.map((draft) => {
    const node: Record<string, unknown> = { ...draft.extra, id: draft.id, type: draft.type };
    if (draft.name.trim()) node.name = draft.name.trim();
    if (draft.type === 'action') {
      if (draft.actionId.trim()) node.actionId = draft.actionId.trim();
    } else {
      const script: Record<string, unknown> = {
        ...draft.scriptExtra,
        executable: draft.executable.trim(),
      };
      const args = parseArgs(draft.argsText);
      if (args.length > 0) script.args = args;
      if (draft.workingDirectory.trim()) script.workingDirectory = draft.workingDirectory.trim();
      node.script = script;
    }
    const timeout = toInt(draft.timeoutMs);
    if (timeout !== undefined) node.timeoutMs = timeout;
    const attempts = toInt(draft.maxAttempts);
    if (attempts !== undefined) {
      const retry: Record<string, unknown> = { maxAttempts: attempts };
      const delay = toInt(draft.retryDelayMs);
      if (delay !== undefined) retry.delayMs = delay;
      node.retry = retry;
    }
    if (draft.conditionKind === 'expression') {
      node.condition = { expression: draft.expression.trim() };
    } else if (draft.conditionKind !== 'default') {
      node.condition = draft.conditionKind;
    }
    if (draft.allowFailure) node.allowFailure = true;
    return node;
  });
  const edges = drafts.flatMap((draft) =>
    draft.dependsOn.map((from) => ({ from, to: draft.id }) as Record<string, unknown>),
  );
  return { nodes, edges };
}

/** Renames a node and every reference to it. */
export function renameNode(drafts: readonly NodeDraft[], index: number, id: string): NodeDraft[] {
  const old = drafts[index]?.id;
  return drafts.map((draft, position) => ({
    ...draft,
    ...(position === index ? { id } : {}),
    dependsOn:
      old === undefined ? draft.dependsOn : draft.dependsOn.map((dep) => (dep === old ? id : dep)),
  }));
}

/** Removes a node and the edges that mention it. */
export function removeNode(drafts: readonly NodeDraft[], index: number): NodeDraft[] {
  const old = drafts[index]?.id;
  return drafts
    .filter((_, position) => position !== index)
    .map((draft) => ({ ...draft, dependsOn: draft.dependsOn.filter((dep) => dep !== old) }));
}

// --- Local validation ---------------------------------------------------------------------

export type DraftIssue = { index: number; field: string; message: string };

/** Mistakes the editor can name before asking the server (shape only; semantics stay server-side). */
export function validateDrafts(drafts: readonly NodeDraft[]): DraftIssue[] {
  const issues: DraftIssue[] = [];
  const seen = new Map<string, number>();
  drafts.forEach((draft, index) => {
    const add = (field: string, message: string) => issues.push({ index, field, message });
    if (!NODE_ID.test(draft.id)) {
      add('id', translate('wf.draft.idFormat'));
    } else if (seen.has(draft.id)) {
      add(
        'id',
        translate('wf.draft.idDuplicate', { id: draft.id, n: (seen.get(draft.id) ?? 0) + 1 }),
      );
    } else {
      seen.set(draft.id, index);
    }
    if (draft.type === 'action' && draft.actionId.trim() === '') {
      add('actionId', translate('wf.draft.pickAction'));
    }
    if (draft.type === 'script' && draft.executable.trim() === '') {
      add('executable', translate('wf.draft.executable'));
    }
    const range = (field: string, value: string, min: number, max: number, label: string) => {
      if (value.trim() === '') return;
      const number = Number(value);
      if (!Number.isInteger(number) || number < min || number > max) {
        add(field, translate('wf.draft.range', { label, min, max }));
      }
    };
    range('timeoutMs', draft.timeoutMs, 1, 86_400_000, translate('wf.draft.label.timeout'));
    range('maxAttempts', draft.maxAttempts, 1, 10, translate('wf.draft.label.attempts'));
    range('retryDelayMs', draft.retryDelayMs, 0, 3_600_000, translate('wf.draft.label.delay'));
    if (draft.retryDelayMs.trim() !== '' && draft.maxAttempts.trim() === '') {
      add('maxAttempts', translate('wf.draft.attemptsNeeded'));
    }
    if (draft.conditionKind === 'expression' && draft.expression.trim() === '') {
      add('expression', translate('wf.draft.expressionNeeded'));
    }
    if (draft.dependsOn.includes(draft.id)) add('dependsOn', translate('wf.draft.selfDependency'));
  });
  return issues;
}

// --- Definition JSON ----------------------------------------------------------------------

export function definitionToJson(definition: DefinitionInput): string {
  return JSON.stringify(definition, null, 2);
}

export type ParsedDefinition =
  { ok: true; definition: DefinitionInput } | { ok: false; error: string };

export function parseDefinitionJson(source: string): ParsedDefinition {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch (error) {
    return { ok: false, error: translate('wf.json.invalid', { detail: (error as Error).message }) };
  }
  if (!isRecord(value)) return { ok: false, error: translate('wf.json.notObject') };
  if (!Array.isArray(value.nodes)) return { ok: false, error: translate('wf.json.noNodes') };
  const bad = value.nodes.findIndex((node) => !isRecord(node));
  if (bad >= 0) return { ok: false, error: translate('wf.json.nodeNotObject', { i: bad }) };
  const edges = value.edges ?? [];
  if (!Array.isArray(edges)) return { ok: false, error: translate('wf.json.edgesNotArray') };
  const badEdge = edges.findIndex((edge) => !isRecord(edge));
  if (badEdge >= 0) return { ok: false, error: translate('wf.json.edgeNotObject', { i: badEdge }) };
  return {
    ok: true,
    definition: {
      nodes: value.nodes as Record<string, unknown>[],
      edges: edges as Record<string, unknown>[],
    },
  };
}

// --- Workflow form ------------------------------------------------------------------------

export type WorkflowFormValues = {
  name: string;
  description: string;
  projectId: string | null;
  isTemplate: boolean;
};

export const emptyWorkflowForm: WorkflowFormValues = {
  name: '',
  description: '',
  projectId: null,
  isTemplate: false,
};

export function formFromWorkflow(workflow: WorkflowDto): WorkflowFormValues {
  return {
    name: workflow.name,
    description: workflow.description,
    projectId: workflow.projectId,
    isTemplate: workflow.isTemplate,
  };
}

export function validateWorkflowForm(
  values: WorkflowFormValues,
): Partial<Record<'name' | 'description', string>> {
  const errors: Partial<Record<'name' | 'description', string>> = {};
  if (values.name.trim() === '') errors.name = translate('wf.form.err.name');
  else if (values.name.trim().length > 200) errors.name = translate('wf.form.err.nameLong');
  if (values.description.length > 4000) errors.description = translate('wf.form.err.description');
  return errors;
}

export function workflowCreateRequest(
  values: WorkflowFormValues,
  definition: DefinitionInput,
): CreateWorkflowRequest {
  return {
    name: values.name.trim(),
    description: values.description.trim(),
    projectId: values.projectId,
    isTemplate: values.isTemplate,
    definition,
  };
}

/** Changed fields only (the definition is always sent: it is the point of saving). */
export function workflowUpdateRequest(
  values: WorkflowFormValues,
  current: WorkflowDto,
  definition: DefinitionInput,
): UpdateWorkflowRequest {
  const patch: UpdateWorkflowRequest = { definition };
  if (values.name.trim() !== current.name) patch.name = values.name.trim();
  if (values.description.trim() !== current.description) {
    patch.description = values.description.trim();
  }
  if (values.projectId !== current.projectId) patch.projectId = values.projectId;
  if (values.isTemplate !== current.isTemplate) patch.isTemplate = values.isTemplate;
  return patch;
}

// --- Server issues ------------------------------------------------------------------------

export type ServerIssue = { path: string; message: string };

export type IssueTarget =
  | { kind: 'node'; index: number; field: string | null }
  | { kind: 'edge'; index: number }
  | { kind: 'definition' };

/** `nodes[1].host` -> node 1, field `host`; `edges[0]` -> edge 0; anything else -> the definition. */
export function issueTarget(path: string): IssueTarget {
  const node = /^nodes\[(\d+)\](?:\.(.+))?$/.exec(path);
  if (node) return { kind: 'node', index: Number(node[1]), field: node[2] ?? null };
  const edge = /^edges\[(\d+)\]/.exec(path);
  if (edge) return { kind: 'edge', index: Number(edge[1]) };
  return { kind: 'definition' };
}

export type GroupedIssues = {
  byNode: Map<number, ServerIssue[]>;
  general: ServerIssue[];
};

/** Attaches issues to node indexes; an edge issue lands on the edge's target node. */
export function groupIssues(
  issues: readonly ServerIssue[],
  drafts: readonly NodeDraft[],
): GroupedIssues {
  const byNode = new Map<number, ServerIssue[]>();
  const general: ServerIssue[] = [];
  const edges = drafts.flatMap((draft, index) => draft.dependsOn.map(() => index));
  const push = (index: number, issue: ServerIssue) => {
    const list = byNode.get(index) ?? [];
    list.push(issue);
    byNode.set(index, list);
  };
  for (const issue of issues) {
    const target = issueTarget(issue.path);
    if (target.kind === 'node' && target.index < drafts.length) push(target.index, issue);
    else if (target.kind === 'edge' && edges[target.index] !== undefined) {
      push(edges[target.index] as number, issue);
    } else general.push(issue);
  }
  return { byNode, general };
}

const REMOTE_KEYS =
  /^(url|uri|host|hostname|ssh|server|target|remote|endpoint|address|port|user)$/i;

/** True for an issue that rejects a remote target (workflows are local only). */
export function isRemoteIssue(issue: ServerIssue): boolean {
  const last = issue.path.split('.').pop() ?? '';
  return (
    REMOTE_KEYS.test(last.replace(/\[\d+\]$/, '')) || /remote|ssh|\burl\b|host/i.test(issue.message)
  );
}

export function remoteNotice(): string {
  return translate('wf.remoteNotice');
}

export type WorkflowFailure = {
  code: string | null;
  title: string;
  description: string;
  issues: ServerIssue[];
};

function issueList(value: unknown): ServerIssue[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!isRecord(item) || typeof item.path !== 'string' || typeof item.message !== 'string') {
      return [];
    }
    return [{ path: item.path, message: item.message }];
  });
}

/** Turns any failure of the Workflows endpoints into text a user can act on. */
export function describeWorkflowError(error: unknown): WorkflowFailure {
  const details = error instanceof ApiClientError ? error.details : undefined;
  const issues = errorDomainCode(error) === 'WORKFLOW_INVALID' ? issueList(details?.issues) : [];
  const view = describeError(error, {
    byStatus: { 404: { title: 'wf.err.gone.title', description: 'wf.err.gone.desc' } },
    params: () => ({ n: issues.length }),
  });
  const remote = view.code === 'WORKFLOW_INVALID' && issues.some(isRemoteIssue);
  return {
    code: view.code,
    issues,
    title: view.title,
    description: remote ? remoteNotice() : view.description,
  };
}

export function validationSummary(result: WorkflowValidationResultDto): string {
  return result.valid
    ? translate('wf.validation.valid')
    : translate('wf.validation.issues', { n: result.issues.length });
}

// --- States -------------------------------------------------------------------------------

type StateEntry = { kind: StateDisplay['kind']; state: string; labelKey: PlainKey };

const runStates: Record<WorkflowRunStateDto, StateEntry> = {
  queued: { kind: 'execution', state: 'Queued', labelKey: 'wf.runState.queued' },
  running: { kind: 'execution', state: 'Running', labelKey: 'wf.runState.running' },
  succeeded: { kind: 'execution', state: 'Succeeded', labelKey: 'wf.runState.succeeded' },
  failed: { kind: 'execution', state: 'Failed', labelKey: 'wf.runState.failed' },
  cancelled: { kind: 'execution', state: 'Cancelled', labelKey: 'wf.runState.cancelled' },
};

function display(entry: StateEntry): StateDisplay {
  return { kind: entry.kind, state: entry.state, label: translate(entry.labelKey) };
}

export const RUN_STATES = Object.keys(runStates) as WorkflowRunStateDto[];

export function runStateDisplay(state: WorkflowRunStateDto): StateDisplay {
  const entry = runStates[state];
  return entry ? display(entry) : { kind: 'service', state: 'Unknown', label: String(state) };
}

const nodeStates: Record<WorkflowNodeRunStateDto, StateEntry> = {
  pending: { kind: 'execution', state: 'Pending', labelKey: 'wf.nodeState.pending' },
  running: { kind: 'execution', state: 'Running', labelKey: 'wf.nodeState.running' },
  succeeded: { kind: 'execution', state: 'Succeeded', labelKey: 'wf.nodeState.succeeded' },
  failed: { kind: 'execution', state: 'Failed', labelKey: 'wf.nodeState.failed' },
  skipped: { kind: 'service', state: 'Stopped', labelKey: 'wf.nodeState.skipped' },
  cancelled: { kind: 'execution', state: 'Cancelled', labelKey: 'wf.nodeState.cancelled' },
  timed_out: { kind: 'execution', state: 'TimedOut', labelKey: 'wf.nodeState.timed_out' },
};

export const NODE_STATES = Object.keys(nodeStates) as WorkflowNodeRunStateDto[];

export function nodeStateDisplay(state: WorkflowNodeRunStateDto): StateDisplay {
  const entry = nodeStates[state];
  return entry ? display(entry) : { kind: 'service', state: 'Unknown', label: String(state) };
}

export function isRunActive(state: WorkflowRunStateDto | undefined): boolean {
  return state === 'queued' || state === 'running';
}

export function isNodeActive(state: WorkflowNodeRunStateDto | undefined): boolean {
  return state === 'running' || state === 'pending';
}

export function conditionLabel(node: {
  condition?: 'success' | 'failure' | 'always' | { expression: string } | undefined;
}): string {
  const condition = node.condition;
  if (condition === undefined || condition === 'success') return translate('wf.condition.success');
  if (condition === 'failure') return translate('wf.condition.failure');
  if (condition === 'always') return translate('wf.condition.always');
  return translate('wf.condition.expression', { expression: condition.expression });
}

// --- Realtime merge -----------------------------------------------------------------------

export function runStateFromEvent(event: RealtimeEnvelope): WorkflowRunDto | null {
  if (event.type !== 'workflow.run.state') return null;
  const run = (event.data as { run?: unknown } | null)?.run as Partial<WorkflowRunDto> | undefined;
  return run && typeof run.id === 'string' && typeof run.state === 'string'
    ? (run as WorkflowRunDto)
    : null;
}

export function nodeStateFromEvent(event: RealtimeEnvelope): WorkflowNodeRunDto | null {
  if (event.type !== 'workflow.node.state') return null;
  const node = (event.data as { node?: unknown } | null)?.node as
    Partial<WorkflowNodeRunDto> | undefined;
  return node && typeof node.nodeId === 'string' && typeof node.state === 'string'
    ? (node as WorkflowNodeRunDto)
    : null;
}

/** Replaces or adds one node run by node id. */
export function applyNodeEvent(
  detail: WorkflowRunDetailDto,
  node: WorkflowNodeRunDto,
): WorkflowRunDetailDto {
  const exists = detail.nodes.some((item) => item.nodeId === node.nodeId);
  return {
    ...detail,
    nodes: exists
      ? detail.nodes.map((item) => (item.nodeId === node.nodeId ? node : item))
      : [...detail.nodes, node],
  };
}

/** Updates the run fields of a detail, keeping its definition and nodes. */
export function applyRunEvent(
  detail: WorkflowRunDetailDto,
  run: WorkflowRunDto,
): WorkflowRunDetailDto {
  return { ...detail, ...run };
}

export type NodeRow = {
  id: string;
  name: string;
  type: 'action' | 'script';
  condition: string;
  dependsOn: string[];
  run: WorkflowNodeRunDto | undefined;
};

/** Definition nodes in definition order, each paired with its run (if it has one yet). */
export function nodeRows(detail: WorkflowRunDetailDto): NodeRow[] {
  const byId = new Map(detail.nodes.map((node) => [node.nodeId, node]));
  return detail.definition.nodes.map((node) => ({
    id: node.id,
    name: node.name ?? node.id,
    type: node.type,
    condition: conditionLabel(node),
    dependsOn: detail.definition.edges.filter((edge) => edge.to === node.id).map((e) => e.from),
    run: byId.get(node.id),
  }));
}

/**
 * Text of why a node was skipped, from the stable `reasonCode` the server sends. A reason without
 * a code is shown as the server wrote it, labelled as such; none at all reads "reason unknown".
 */
export function translateNodeReason(
  node: Pick<WorkflowNodeRunDto, 'reason' | 'reasonCode' | 'reasonParams'>,
): string {
  if (node.reasonCode) return translateDynamic(`wf.reason.${node.reasonCode}`, node.reasonParams);
  return node.reason ? serverContentText(node.reason) : translate('wf.reason.unknown');
}

/**
 * Text of a node's `error` when it is one of the engine's own messages (`errorCode`); script
 * stderr and anything else is data and is shown unchanged.
 */
export function translateNodeError(
  node: Pick<WorkflowNodeRunDto, 'error' | 'errorCode' | 'errorParams'>,
): string {
  if (node.errorCode) return translateDynamic(`wf.error.${node.errorCode}`, node.errorParams);
  return node.error ?? '';
}

export function triggerLabel(trigger: string): string {
  return trigger === 'manual' ? translate('wf.trigger.manual') : trigger;
}

/** Live clock only while the run is active; a finished run without `endedAt` has no duration. */
export function runDurationMs(
  run: Pick<WorkflowRunDto, 'state' | 'startedAt' | 'endedAt'>,
  now: number = Date.now(),
): number | null {
  if (run.startedAt === null) return null;
  if (isRunActive(run.state)) return Math.max(0, now - run.startedAt);
  return run.endedAt === null ? null : Math.max(0, run.endedAt - run.startedAt);
}

export function workflowPath(id: string): string {
  return `/workflows/${encodeURIComponent(id)}`;
}

export function workflowRunPath(runId: string): string {
  return `/workflow-runs/${encodeURIComponent(runId)}`;
}

/** Output is bounded by the server (64 KiB); this only tells the user when it is empty or cut. */
export const OUTPUT_LIMIT_BYTES = 64 * 1024;

export function outputNote(output: string): string {
  if (output === '') return translate('wf.outputNote.empty');
  return translate(
    output.length >= OUTPUT_LIMIT_BYTES ? 'wf.outputNote.tail' : 'wf.outputNote.full',
  );
}
