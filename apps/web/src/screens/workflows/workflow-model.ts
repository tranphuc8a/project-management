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
      add('id', 'Id gồm chữ, số, “_” và “-”, dài 1–64 ký tự.');
    } else if (seen.has(draft.id)) {
      add('id', `Id “${draft.id}” bị trùng với node ${(seen.get(draft.id) ?? 0) + 1}.`);
    } else {
      seen.set(draft.id, index);
    }
    if (draft.type === 'action' && draft.actionId.trim() === '') {
      add('actionId', 'Chọn action cho node này.');
    }
    if (draft.type === 'script' && draft.executable.trim() === '') {
      add('executable', 'Nhập chương trình cần chạy (không qua shell).');
    }
    const range = (field: string, value: string, min: number, max: number, label: string) => {
      if (value.trim() === '') return;
      const number = Number(value);
      if (!Number.isInteger(number) || number < min || number > max) {
        add(field, `${label} phải là số nguyên từ ${min} đến ${max}.`);
      }
    };
    range('timeoutMs', draft.timeoutMs, 1, 86_400_000, 'Timeout (ms)');
    range('maxAttempts', draft.maxAttempts, 1, 10, 'Số lần thử');
    range('retryDelayMs', draft.retryDelayMs, 0, 3_600_000, 'Chờ giữa các lần thử (ms)');
    if (draft.retryDelayMs.trim() !== '' && draft.maxAttempts.trim() === '') {
      add('maxAttempts', 'Nhập số lần thử khi đã đặt thời gian chờ giữa các lần.');
    }
    if (draft.conditionKind === 'expression' && draft.expression.trim() === '') {
      add('expression', 'Nhập biểu thức điều kiện.');
    }
    if (draft.dependsOn.includes(draft.id)) add('dependsOn', 'Node không thể chạy sau chính nó.');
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
    return { ok: false, error: `JSON không hợp lệ: ${(error as Error).message}` };
  }
  if (!isRecord(value)) return { ok: false, error: 'Định nghĩa phải là một object JSON.' };
  if (!Array.isArray(value.nodes)) return { ok: false, error: 'Thiếu mảng "nodes".' };
  const bad = value.nodes.findIndex((node) => !isRecord(node));
  if (bad >= 0) return { ok: false, error: `nodes[${bad}] phải là một object.` };
  const edges = value.edges ?? [];
  if (!Array.isArray(edges)) return { ok: false, error: '"edges" phải là một mảng.' };
  const badEdge = edges.findIndex((edge) => !isRecord(edge));
  if (badEdge >= 0) return { ok: false, error: `edges[${badEdge}] phải là một object.` };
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
  if (values.name.trim() === '') errors.name = 'Nhập tên workflow.';
  else if (values.name.trim().length > 200) errors.name = 'Tên tối đa 200 ký tự.';
  if (values.description.length > 4000) errors.description = 'Mô tả tối đa 4000 ký tự.';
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

export const REMOTE_NOTICE =
  'Workflow chỉ chạy trên máy này: định nghĩa có URL, host, ssh, server hoặc target từ xa bị từ chối. Xóa các thuộc tính đó khỏi node.';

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
  const code = errorDomainCode(error) ?? null;
  const message = error instanceof Error ? error.message : 'Không rõ nguyên nhân.';
  const details = error instanceof ApiClientError ? error.details : undefined;
  switch (code) {
    case 'WORKFLOW_INVALID': {
      const issues = issueList(details?.issues);
      const remote = issues.some(isRemoteIssue);
      return {
        code,
        issues,
        title: 'Định nghĩa workflow không hợp lệ',
        description: remote
          ? REMOTE_NOTICE
          : `${issues.length} vấn đề cần sửa; không lưu gì. Xem từng node bên dưới.`,
      };
    }
    case 'WORKFLOW_NAME_CONFLICT':
      return {
        code,
        issues: [],
        title: 'Tên workflow đã tồn tại',
        description: 'Đã có workflow cùng tên. Chọn tên khác.',
      };
    case 'WORKFLOW_NOT_FOUND':
      return {
        code,
        issues: [],
        title: 'Workflow không còn tồn tại',
        description: 'Workflow đã bị xóa. Các run đã chạy vẫn được giữ.',
      };
    case 'WORKFLOW_RUN_NOT_FOUND':
      return {
        code,
        issues: [],
        title: 'Run không tồn tại',
        description: 'Run không có trong lịch sử.',
      };
    case 'WORKFLOW_NODE_NOT_FOUND':
      return {
        code,
        issues: [],
        title: 'Node không có trong run',
        description: 'Node này không thuộc run đang xem.',
      };
    default:
      if (error instanceof ApiClientError && error.status === 404) {
        return {
          code,
          issues: [],
          title: 'Không còn tồn tại',
          description: 'Mục này đã bị xóa. Làm mới để xem trạng thái mới nhất.',
        };
      }
      return { code, issues: [], title: 'Thao tác thất bại', description: message };
  }
}

export function validationSummary(result: WorkflowValidationResultDto): string {
  return result.valid ? 'Định nghĩa hợp lệ.' : `${result.issues.length} vấn đề trong định nghĩa.`;
}

// --- States -------------------------------------------------------------------------------

const runStates: Record<WorkflowRunStateDto, StateDisplay> = {
  queued: { kind: 'execution', state: 'Queued', label: 'Trong hàng đợi' },
  running: { kind: 'execution', state: 'Running', label: 'Đang chạy' },
  succeeded: { kind: 'execution', state: 'Succeeded', label: 'Thành công' },
  failed: { kind: 'execution', state: 'Failed', label: 'Thất bại' },
  cancelled: { kind: 'execution', state: 'Cancelled', label: 'Đã hủy' },
};

export const RUN_STATES = Object.keys(runStates) as WorkflowRunStateDto[];

export function runStateDisplay(state: WorkflowRunStateDto): StateDisplay {
  return runStates[state] ?? { kind: 'service', state: 'Unknown', label: String(state) };
}

const nodeStates: Record<WorkflowNodeRunStateDto, StateDisplay> = {
  pending: { kind: 'execution', state: 'Pending', label: 'Chờ' },
  running: { kind: 'execution', state: 'Running', label: 'Đang chạy' },
  succeeded: { kind: 'execution', state: 'Succeeded', label: 'Thành công' },
  failed: { kind: 'execution', state: 'Failed', label: 'Thất bại' },
  skipped: { kind: 'service', state: 'Stopped', label: 'Bỏ qua' },
  cancelled: { kind: 'execution', state: 'Cancelled', label: 'Đã hủy' },
  timed_out: { kind: 'execution', state: 'TimedOut', label: 'Quá thời gian' },
};

export const NODE_STATES = Object.keys(nodeStates) as WorkflowNodeRunStateDto[];

export function nodeStateDisplay(state: WorkflowNodeRunStateDto): StateDisplay {
  return nodeStates[state] ?? { kind: 'service', state: 'Unknown', label: String(state) };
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
  if (condition === undefined || condition === 'success') return 'khi phụ thuộc thành công';
  if (condition === 'failure') return 'khi phụ thuộc thất bại';
  if (condition === 'always') return 'luôn chạy';
  return `khi ${condition.expression}`;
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

const NODE_REASONS: Record<string, string> = {
  'condition is false': 'điều kiện không thỏa',
  'a dependency did not succeed': 'có phụ thuộc không thành công',
  'no dependency failed': 'không có phụ thuộc nào thất bại',
  'run cancelled': 'run đã bị hủy',
};

/** Vietnamese text for a known engine reason (docs/17, core engine); unknown text is kept. */
export function translateNodeReason(reason: string | null | undefined): string {
  if (!reason) return 'không rõ lý do';
  const known = NODE_REASONS[reason];
  if (known) return known;
  const expression = /^condition could not be evaluated: (.*)$/s.exec(reason);
  return expression ? `không đánh giá được điều kiện: ${expression[1]}` : reason;
}

const SCRIPT_STATES: Record<string, string> = {
  failed: 'thất bại',
  timed_out: 'quá thời gian',
  cancelled: 'đã hủy',
};

/** Vietnamese text for the engine's own node errors; script stderr and other text is kept. */
export function translateNodeError(error: string): string {
  const state = /^Script (failed|timed_out|cancelled)$/.exec(error);
  if (state) return `Script ${SCRIPT_STATES[state[1] as string]}.`;
  const start = /^Failed to start script: (.*)$/s.exec(error);
  return start ? `Không khởi động được script: ${start[1]}` : error;
}

const TRIGGERS: Record<string, string> = { manual: 'thủ công' };

export function triggerLabel(trigger: string): string {
  return TRIGGERS[trigger] ?? trigger;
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
  if (output === '') return 'Node chưa có output.';
  return output.length >= OUTPUT_LIMIT_BYTES
    ? 'Đang hiển thị đoạn cuối của output (tối đa 64 KiB).'
    : 'Output đầy đủ của lần thử gần nhất.';
}
