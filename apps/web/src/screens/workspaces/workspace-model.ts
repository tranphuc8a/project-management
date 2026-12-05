import type {
  AddWorkspaceMemberRequest,
  ExecutionStateDto,
  RealtimeEnvelope,
  StartWorkspaceRequest,
  UpdateWorkspaceMemberRequest,
  WorkspaceDependencyDto,
  WorkspaceMemberDto,
  WorkspaceMemberLiveStateDto,
  WorkspaceMemberReadiness,
  WorkspaceMemberStateDto,
  WorkspaceReadinessIssueDto,
  WorkspaceRunDto,
  WorkspaceRunMemberDto,
  WorkspaceRunOperationDto,
  WorkspaceRunStatusDto,
  WorkspaceStatusDto,
} from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import type { StatusKind } from '../../design-system';
import {
  describeError,
  serverContentText,
  translate,
  translateDynamic,
  type PlainKey,
} from '../../i18n';
import { cycleText, errorDomainCode } from '../environments/env-model';
import { stateLabel } from '../executions/execution-state';

// Pure logic of the Workspaces screens (layers, display states, summaries, run snapshots, member
// form <-> request, error mapping), kept apart from the components for unit tests.

export const MAX_KEPT_RUNS = 50;

// --- Display states -----------------------------------------------------------------------

/** A label (always text) plus the shared `StatusTag` collection/key that supplies icon and color. */
export type StateDisplay = { kind: StatusKind; state: string; label: string };

type StateEntry = { kind: StatusKind; state: string; labelKey: PlainKey };

const memberStates: Record<WorkspaceMemberStateDto, StateEntry> = {
  pending: { kind: 'execution', state: 'Pending', labelKey: 'ws.member.pending' },
  starting: { kind: 'execution', state: 'Starting', labelKey: 'ws.member.starting' },
  running: { kind: 'execution', state: 'Running', labelKey: 'ws.member.running' },
  succeeded: { kind: 'execution', state: 'Succeeded', labelKey: 'ws.member.succeeded' },
  failed: { kind: 'execution', state: 'Failed', labelKey: 'ws.member.failed' },
  blocked: { kind: 'service', state: 'Blocked', labelKey: 'ws.member.blocked' },
  skipped: { kind: 'service', state: 'Stopped', labelKey: 'ws.member.skipped' },
  stopping: { kind: 'process', state: 'Stopping', labelKey: 'ws.member.stopping' },
  stopped: { kind: 'process', state: 'Stopped', labelKey: 'ws.member.stopped' },
  queued: { kind: 'execution', state: 'Queued', labelKey: 'ws.member.queued' },
  retrying: { kind: 'execution', state: 'Starting', labelKey: 'ws.member.retrying' },
};

function display(entry: StateEntry): StateDisplay {
  return { kind: entry.kind, state: entry.state, label: translate(entry.labelKey) };
}

export const MEMBER_STATES = Object.keys(memberStates) as WorkspaceMemberStateDto[];

export function memberStateDisplay(state: WorkspaceMemberStateDto): StateDisplay {
  const entry = memberStates[state];
  return entry ? display(entry) : { kind: 'service', state: 'Unknown', label: String(state) };
}

const runStatuses: Record<WorkspaceRunStatusDto, StateEntry> = {
  in_progress: { kind: 'execution', state: 'Starting', labelKey: 'ws.runStatus.in_progress' },
  completed: { kind: 'execution', state: 'Succeeded', labelKey: 'ws.runStatus.completed' },
  partial: { kind: 'service', state: 'Degraded', labelKey: 'ws.runStatus.partial' },
  failed: { kind: 'execution', state: 'Failed', labelKey: 'ws.runStatus.failed' },
  cancelled: { kind: 'execution', state: 'Cancelled', labelKey: 'ws.runStatus.cancelled' },
};

export function runStatusDisplay(status: WorkspaceRunStatusDto): StateDisplay {
  const entry = runStatuses[status];
  return entry ? display(entry) : { kind: 'service', state: 'Unknown', label: String(status) };
}

const liveStates: Record<WorkspaceMemberLiveStateDto, StateEntry> = {
  unconfigured: { kind: 'service', state: 'Unknown', labelKey: 'ws.live.unconfigured' },
  idle: { kind: 'service', state: 'Stopped', labelKey: 'ws.live.idle' },
  starting: { kind: 'execution', state: 'Starting', labelKey: 'ws.live.starting' },
  running: { kind: 'execution', state: 'Running', labelKey: 'ws.live.running' },
};

export function liveStateDisplay(state: WorkspaceMemberLiveStateDto): StateDisplay {
  const entry = liveStates[state];
  return entry ? display(entry) : { kind: 'service', state: 'Unknown', label: String(state) };
}

export function operationLabel(operation: WorkspaceRunOperationDto): string {
  return translate(operation === 'start' ? 'ws.operation.start' : 'ws.operation.stop');
}

export function isRunActive(run: Pick<WorkspaceRunDto, 'status'> | undefined | null): boolean {
  return run?.status === 'in_progress';
}

// --- Layers -------------------------------------------------------------------------------

export type LayerGroup<T> = { index: number; items: T[] };

/**
 * Arranges items by start layer (dependencies first). Items the layers do not mention (a member
 * added after the graph was read) form a trailing group so nothing silently disappears.
 */
export function groupByLayer<T>(
  items: readonly T[],
  layers: readonly (readonly string[])[],
  idOf: (item: T) => string,
): LayerGroup<T>[] {
  const byId = new Map(items.map((item) => [idOf(item), item]));
  const placed = new Set<string>();
  const groups: LayerGroup<T>[] = [];
  layers.forEach((layer, index) => {
    const row: T[] = [];
    for (const id of layer) {
      const item = byId.get(id);
      if (item !== undefined && !placed.has(id)) {
        row.push(item);
        placed.add(id);
      }
    }
    if (row.length > 0) groups.push({ index, items: row });
  });
  const rest = items.filter((item) => !placed.has(idOf(item)));
  if (rest.length > 0) groups.push({ index: layers.length, items: rest });
  return groups;
}

/** Run members grouped by the `layer` the server assigned (ascending). */
export function groupRunMembersByLayer(
  members: readonly WorkspaceRunMemberDto[],
): LayerGroup<WorkspaceRunMemberDto>[] {
  const layers = new Map<number, WorkspaceRunMemberDto[]>();
  for (const member of members) {
    const list = layers.get(member.layer) ?? [];
    list.push(member);
    layers.set(member.layer, list);
  }
  return [...layers.entries()]
    .sort(([left], [right]) => left - right)
    .map(([index, items]) => ({ index, items }));
}

export function dependenciesOf(
  memberId: string,
  dependencies: readonly Pick<WorkspaceDependencyDto, 'memberId' | 'dependsOnMemberId'>[],
): string[] {
  return dependencies.filter((edge) => edge.memberId === memberId).map((e) => e.dependsOnMemberId);
}

export function dependentsOf(
  memberId: string,
  dependencies: readonly Pick<WorkspaceDependencyDto, 'memberId' | 'dependsOnMemberId'>[],
): string[] {
  return dependencies.filter((edge) => edge.dependsOnMemberId === memberId).map((e) => e.memberId);
}

/** Edges to add and remove to turn the current dependency set of a member into `next`. */
export function diffDependencies(
  current: readonly string[],
  next: readonly string[],
): { add: string[]; remove: string[] } {
  const before = new Set(current);
  const after = new Set(next);
  return {
    add: [...after].filter((id) => !before.has(id)),
    remove: [...before].filter((id) => !after.has(id)),
  };
}

export function layerTitle(index: number, total: number): string {
  if (total <= 1) return translate('ws.layer.together');
  if (index === 0) return translate('ws.layer.first');
  return translate('ws.layer.after', { n: index + 1, prev: index });
}

// --- Summaries ----------------------------------------------------------------------------

export type WorkspaceSummaryKey =
  'empty' | 'unconfigured' | 'busy' | 'stopped' | 'starting' | 'partial' | 'running';

export type WorkspaceSummary = StateDisplay & {
  key: WorkspaceSummaryKey;
  running: number;
  total: number;
};

/** Overall state derived from `GET /workspaces/:id/status` (never stored). */
export function summarizeWorkspace(
  status: WorkspaceStatusDto | undefined,
): WorkspaceSummary | null {
  if (!status) return null;
  const total = status.members.length;
  const configured = status.members.filter((member) => member.state !== 'unconfigured');
  const running = configured.filter((member) => member.state === 'running').length;
  const starting = configured.filter((member) => member.state === 'starting').length;
  const make = (key: WorkspaceSummaryKey, display: StateDisplay): WorkspaceSummary => ({
    ...display,
    key,
    running,
    total,
  });
  if (total === 0) {
    return make('empty', {
      kind: 'service',
      state: 'Stopped',
      label: translate('ws.summary.empty'),
    });
  }
  if (status.activeRunId !== null) {
    return make('busy', {
      kind: 'execution',
      state: 'Starting',
      label: translate('ws.runStatus.in_progress'),
    });
  }
  if (configured.length === 0) {
    return make('unconfigured', {
      kind: 'service',
      state: 'Unknown',
      label: translate('ws.live.unconfigured'),
    });
  }
  if (running === configured.length) {
    return make('running', {
      kind: 'execution',
      state: 'Running',
      label: translate('ws.live.running'),
    });
  }
  if (starting > 0) {
    return make('starting', {
      kind: 'execution',
      state: 'Starting',
      label: translate('ws.live.starting'),
    });
  }
  if (running > 0) {
    return make('partial', {
      kind: 'service',
      state: 'Degraded',
      label: translate('ws.summary.partial', { running, total: configured.length }),
    });
  }
  return make('stopped', {
    kind: 'service',
    state: 'Stopped',
    label: translate('ws.member.stopped'),
  });
}

export function countRunMembers(
  run: Pick<WorkspaceRunDto, 'members'>,
): Partial<Record<WorkspaceMemberStateDto, number>> {
  const counts: Partial<Record<WorkspaceMemberStateDto, number>> = {};
  for (const member of run.members) counts[member.state] = (counts[member.state] ?? 0) + 1;
  return counts;
}

/** "5 member: 3 running, 1 failed, 1 blocked" (only states that occur, in lifecycle order). */
export function runSummaryText(run: Pick<WorkspaceRunDto, 'members'>): string {
  const counts = countRunMembers(run);
  const parts = MEMBER_STATES.filter((state) => (counts[state] ?? 0) > 0).map((state) =>
    translate('ws.runSummary.part', {
      n: counts[state] ?? 0,
      state: memberStateDisplay(state).label.toLowerCase(),
    }),
  );
  const total = translate('ws.runSummary.total', { n: run.members.length });
  return parts.length > 0
    ? translate('ws.runSummary.withParts', { total, parts: parts.join(', ') })
    : total;
}

// --- Run snapshots ------------------------------------------------------------------------

/** Monotonic-ish version of a snapshot: the newest timestamp it carries. */
export function runVersion(run: WorkspaceRunDto): number {
  return Math.max(
    run.startedAt,
    run.finishedAt ?? 0,
    ...run.members.map((member) => member.updatedAt),
  );
}

/**
 * Replaces a run by id (a snapshot is complete, no delta merge) or adds it; newest first, capped.
 * A snapshot older than the cached one (a slow poll answering after an event) is ignored.
 */
export function upsertRun(
  runs: readonly WorkspaceRunDto[] | undefined,
  run: WorkspaceRunDto,
  limit: number = MAX_KEPT_RUNS,
): WorkspaceRunDto[] {
  const current = runs ?? [];
  const existing = current.find((item) => item.id === run.id);
  if (existing && runVersion(existing) > runVersion(run)) return [...current];
  const others = current.filter((item) => item.id !== run.id);
  return [run, ...others].sort((left, right) => right.startedAt - left.startedAt).slice(0, limit);
}

/** Elapsed time: live clock only while the run is active; a finished run without an end shows none. */
export function runElapsedMs(
  run: Pick<WorkspaceRunDto, 'status' | 'startedAt' | 'finishedAt'>,
  now: number = Date.now(),
): number | null {
  if (isRunActive(run)) return Math.max(0, now - run.startedAt);
  return run.finishedAt === null ? null : Math.max(0, run.finishedAt - run.startedAt);
}

/** The run carried by a `workspace.run` event, or null for any other / malformed event. */
export function runFromEvent(event: RealtimeEnvelope): WorkspaceRunDto | null {
  if (event.type !== 'workspace.run') return null;
  const run = (event.data as { run?: unknown } | null)?.run as Partial<WorkspaceRunDto> | undefined;
  if (!run || typeof run.id !== 'string' || !Array.isArray(run.members)) return null;
  return run as WorkspaceRunDto;
}

/** The run the panel shows: the one the user picked, else the active one, else the newest. */
export function pickRun(
  runs: readonly WorkspaceRunDto[],
  selectedId: string | null,
): WorkspaceRunDto | null {
  return (
    runs.find((run) => run.id === selectedId) ??
    runs.find((run) => isRunActive(run)) ??
    runs[0] ??
    null
  );
}

// --- Members ------------------------------------------------------------------------------

export function readinessOptions(): { value: WorkspaceMemberReadiness; label: string }[] {
  return [
    { value: 'running', label: translate('ws.readiness.option.running') },
    { value: 'succeeded', label: translate('ws.readiness.option.succeeded') },
  ];
}

export function readinessLabel(readiness: WorkspaceMemberReadiness): string {
  return translate(
    readiness === 'succeeded' ? 'ws.readiness.label.succeeded' : 'ws.readiness.label.running',
  );
}

export function issueText(code: WorkspaceReadinessIssueDto['code']): string {
  return translate(code === 'no_action' ? 'ws.issue.no_action' : 'ws.issue.action_not_found');
}

/** Override values are write-only; only the key names may ever be shown. */
export function overrideKeysText(keys: readonly string[]): string {
  const unique = [...new Set(keys)].sort((left, right) => left.localeCompare(right));
  return unique.length === 0 ? translate('ws.overrides.none') : unique.join(', ');
}

export type ParsedOverrides = { values: Record<string, string>; errors: string[] };

/** Parses `KEY=VALUE` lines (blank lines and `#` comments skipped; the first `=` splits). */
export function parseEnvOverrides(text: string): ParsedOverrides {
  const values: Record<string, string> = {};
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) return;
    const at = line.indexOf('=');
    if (at <= 0) {
      errors.push(translate('ws.overrides.err.format', { line: index + 1 }));
      return;
    }
    const key = line.slice(0, at).trim();
    if (key === '' || key.includes('\0')) {
      errors.push(translate('ws.overrides.err.name', { line: index + 1 }));
      return;
    }
    if (Object.hasOwn(values, key)) {
      errors.push(translate('ws.overrides.err.duplicate', { line: index + 1, key }));
      return;
    }
    values[key] = line.slice(at + 1);
  });
  return { values, errors };
}

export type MemberFormValues = {
  projectId: string | undefined;
  actionId: string | null;
  role: string;
  readiness: WorkspaceMemberReadiness;
  /** New override values, `KEY=VALUE` per line. Existing values are never shown. */
  overridesText: string;
  /** Replace the existing overrides by none. */
  clearOverrides: boolean;
};

export const emptyMemberForm: MemberFormValues = {
  projectId: undefined,
  actionId: null,
  role: '',
  readiness: 'running',
  overridesText: '',
  clearOverrides: false,
};

export function formFromMember(member: WorkspaceMemberDto): MemberFormValues {
  return {
    projectId: member.projectId,
    actionId: member.actionId,
    role: member.role,
    readiness: member.readiness,
    overridesText: '',
    clearOverrides: false,
  };
}

export type MemberFormErrors = Partial<Record<'projectId' | 'role' | 'overridesText', string>>;

export function validateMemberForm(values: MemberFormValues, creating: boolean): MemberFormErrors {
  const errors: MemberFormErrors = {};
  if (creating && !values.projectId) errors.projectId = translate('ws.member.err.project');
  if (values.role.trim().length > 50) errors.role = translate('ws.member.err.role');
  const parsed = parseEnvOverrides(values.overridesText);
  if (parsed.errors.length > 0) errors.overridesText = parsed.errors.join(' ');
  return errors;
}

export function memberCreateRequest(values: MemberFormValues): AddWorkspaceMemberRequest {
  const request: AddWorkspaceMemberRequest = { projectId: values.projectId ?? '' };
  if (values.actionId) request.actionId = values.actionId;
  if (values.role.trim()) request.role = values.role.trim();
  request.readiness = values.readiness;
  const { values: overrides } = parseEnvOverrides(values.overridesText);
  if (Object.keys(overrides).length > 0) request.envOverrides = overrides;
  return request;
}

/** Only what changed; `null` when nothing did. New override text replaces all existing ones. */
export function memberUpdateRequest(
  member: WorkspaceMemberDto,
  values: MemberFormValues,
): UpdateWorkspaceMemberRequest | null {
  const patch: UpdateWorkspaceMemberRequest = {};
  if (values.actionId !== member.actionId) patch.actionId = values.actionId;
  if (values.role.trim() && values.role.trim() !== member.role) patch.role = values.role.trim();
  if (values.readiness !== member.readiness) patch.readiness = values.readiness;
  const { values: overrides } = parseEnvOverrides(values.overridesText);
  if (Object.keys(overrides).length > 0) patch.envOverrides = overrides;
  else if (values.clearOverrides && member.envOverrideKeys.length > 0) patch.envOverrides = {};
  return Object.keys(patch).length > 0 ? patch : null;
}

export function buildStartRequest(skipUnconfigured: boolean): StartWorkspaceRequest | undefined {
  return skipUnconfigured ? { skipUnconfigured: true } : undefined;
}

export function stopOrderText(order: readonly string[], nameOf: (id: string) => string): string {
  return order.map(nameOf).join(' → ');
}

// --- Errors -------------------------------------------------------------------------------

export type WorkspaceFailure = {
  code: string | null;
  title: string;
  description: string;
  /** Member ids of a dependency cycle, first id repeated at the end. */
  cycle?: string[];
};

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

const GRAPH_REASONS = ['cycle', 'self_dependency', 'unknown_member'];

/** Turns any failure of the Workspaces endpoints into text a user can act on. */
export function describeWorkspaceError(
  error: unknown,
  nameOf: (id: string) => string = (id) => id,
): WorkspaceFailure {
  const details = error instanceof ApiClientError ? error.details : undefined;
  if (errorDomainCode(error) === 'WORKSPACE_GRAPH_INVALID') {
    const reason = typeof details?.reason === 'string' ? details.reason : '';
    const sub = GRAPH_REASONS.includes(reason) ? reason : 'other';
    const cycle = reason === 'cycle' ? stringList(details?.cycle) : [];
    const params = { cycle: cycleText(cycle, nameOf) };
    return {
      code: 'WORKSPACE_GRAPH_INVALID',
      ...(reason === 'cycle' ? { cycle } : {}),
      title: translateDynamic(`err.WORKSPACE_GRAPH_INVALID.${sub}.title`, params),
      description: translateDynamic(`err.WORKSPACE_GRAPH_INVALID.${sub}.desc`, params),
    };
  }
  const view = describeError(error, {
    scope: 'workspace',
    byStatus: { 404: { title: 'ws.err.gone.title', description: 'ws.err.gone.desc' } },
    params: (info) => {
      const issues = Array.isArray(info.issues)
        ? (info.issues as { memberId?: string; code?: WorkspaceReadinessIssueDto['code'] }[])
        : [];
      const list = issues
        .map(
          (issue) =>
            `${nameOf(issue.memberId ?? '')}${issue.code ? ` (${issueText(issue.code)})` : ''}`,
        )
        .join(', ');
      return {
        operation: translate(info.operation === 'stop' ? 'ws.err.busy.stop' : 'ws.err.busy.start'),
        listPrefix: list ? `${list}. ` : '',
      };
    },
  });
  return { code: view.code, title: view.title, description: view.description };
}

export function workspacePath(id: string): string {
  return `/workspaces/${encodeURIComponent(id)}`;
}

// --- Labels and rows ----------------------------------------------------------------------

/** "alpha-web · Run"; an unset action reads as "no action selected" (never an empty label). */
export function memberLabel(parts: {
  projectId: string;
  projectName?: string | null | undefined;
  actionId?: string | null | undefined;
  actionName?: string | null | undefined;
}): string {
  const project = parts.projectName || parts.projectId;
  const action =
    parts.actionName || (parts.actionId ? parts.actionId : translate('ws.member.noAction'));
  return `${project} · ${action}`;
}

/** One line of the state table, from a run snapshot or from the live status. */
export type StateRow = {
  memberId: string;
  label: string;
  layer: number | null;
  display: StateDisplay;
  blockedBy: string[];
  reason: string | null;
  executionId: string | null;
};

/**
 * Text of a member's reason, from the stable `reasonCode` the server sends. A reason without a code
 * (a free-form server message) is shown as it came, labelled as server content; none gives null.
 */
export function translateMemberReason(
  member: Pick<WorkspaceRunMemberDto, 'reason' | 'reasonCode' | 'reasonParams'>,
): string | null {
  if (member.reasonCode) {
    return translateDynamic(`ws.reason.${member.reasonCode}`, member.reasonParams);
  }
  return member.reason ? serverContentText(member.reason) : null;
}

/** Last execution state of a member, in words ("failed"), for the live status. */
export function lastStateText(lastState: string | null): string | null {
  return lastState
    ? translate('ws.lastState', { state: stateLabel(lastState as ExecutionStateDto) })
    : null;
}

/** The sentence for a blocked member, built from who blocked it (server text is not shown). */
export function blockedReason(blockers: readonly string[]): string {
  return translate('ws.blocked', { names: blockers.join(', ') });
}

/** Rows of a run, ordered by layer (dependencies first), then in the order the server sent. */
export function rowsFromRun(run: Pick<WorkspaceRunDto, 'members'>): StateRow[] {
  const labels = new Map(run.members.map((member) => [member.memberId, memberLabel(member)]));
  return groupRunMembersByLayer(run.members).flatMap((group) =>
    group.items.map((member) => ({
      memberId: member.memberId,
      label: memberLabel(member),
      layer: member.layer,
      display: memberStateDisplay(member.state),
      blockedBy: member.blockedBy,
      reason:
        member.blockedBy.length > 0
          ? blockedReason(member.blockedBy.map((id) => labels.get(id) ?? id))
          : translateMemberReason(member),
      executionId: member.executionId,
    })),
  );
}

export function rowsFromStatus(
  status: WorkspaceStatusDto,
  labelOf: (memberId: string, projectId: string) => string,
): StateRow[] {
  return status.members.map((member) => ({
    memberId: member.memberId,
    label: labelOf(member.memberId, member.projectId),
    layer: null,
    display: liveStateDisplay(member.state),
    blockedBy: [],
    reason: lastStateText(member.lastState),
    executionId: member.executionId,
  }));
}

/** Names of the members that keep a blocked member from starting. */
export function blockerNames(
  row: Pick<StateRow, 'blockedBy'>,
  rows: readonly Pick<StateRow, 'memberId' | 'label'>[],
): string[] {
  const names = new Map(rows.map((item) => [item.memberId, item.label]));
  return row.blockedBy.map((id) => names.get(id) ?? id);
}

// --- Workspace form -----------------------------------------------------------------------

export type WorkspaceFormValues = {
  name: string;
  description: string;
  sharedEnvProfileId: string | null;
};

export const emptyWorkspaceForm: WorkspaceFormValues = {
  name: '',
  description: '',
  sharedEnvProfileId: null,
};

export function validateWorkspaceForm(
  values: WorkspaceFormValues,
): Partial<Record<'name' | 'description', string>> {
  const errors: Partial<Record<'name' | 'description', string>> = {};
  if (values.name.trim() === '') errors.name = translate('ws.form.err.name');
  else if (values.name.trim().length > 200) errors.name = translate('ws.form.err.nameLong');
  if (values.description.length > 4000) errors.description = translate('ws.form.err.description');
  return errors;
}

export function workspaceCreateRequest(values: WorkspaceFormValues) {
  return {
    name: values.name.trim(),
    ...(values.description.trim() ? { description: values.description.trim() } : {}),
    ...(values.sharedEnvProfileId ? { sharedEnvProfileId: values.sharedEnvProfileId } : {}),
  };
}

/** Only the changed fields; `null` when nothing changed. */
export function workspacePatch(
  values: WorkspaceFormValues,
  current: { name: string; description: string; sharedEnvProfileId: string | null },
) {
  const patch: { name?: string; description?: string; sharedEnvProfileId?: string | null } = {};
  if (values.name.trim() !== current.name) patch.name = values.name.trim();
  if (values.description.trim() !== current.description)
    patch.description = values.description.trim();
  if (values.sharedEnvProfileId !== current.sharedEnvProfileId) {
    patch.sharedEnvProfileId = values.sharedEnvProfileId;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}
