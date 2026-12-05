import { describe, expect, it } from 'vitest';
import {
  WorkspaceMemberStateSchema,
  WorkspaceRunStatusSchema,
  type RealtimeEnvelope,
  type WorkspaceMemberDto,
  type WorkspaceRunDto,
  type WorkspaceRunMemberDto,
  type WorkspaceStatusDto,
} from '@dwp/contracts';
import { ApiClientError } from '../../src/api/client';
import { statusTokens } from '../../src/design-system';
import {
  blockedReason,
  blockerNames,
  lastStateText,
  runElapsedMs,
  translateMemberReason,
  buildStartRequest,
  describeWorkspaceError,
  dependenciesOf,
  diffDependencies,
  emptyMemberForm,
  formFromMember,
  groupByLayer,
  groupRunMembersByLayer,
  isRunActive,
  liveStateDisplay,
  memberCreateRequest,
  memberLabel,
  memberStateDisplay,
  memberUpdateRequest,
  overrideKeysText,
  parseEnvOverrides,
  pickRun,
  rowsFromRun,
  runFromEvent,
  runStatusDisplay,
  runSummaryText,
  summarizeWorkspace,
  upsertRun,
  validateMemberForm,
  workspacePatch,
} from '../../src/screens/workspaces/workspace-model';

const member = (over: Partial<WorkspaceMemberDto> & { id: string }): WorkspaceMemberDto => ({
  workspaceId: 'w1',
  projectId: `p-${over.id}`,
  actionId: `a-${over.id}`,
  role: 'service',
  readiness: 'running',
  envOverrideKeys: [],
  label: null,
  timeoutMs: null,
  retry: null,
  onError: 'fail',
  enabled: true,
  position: null,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

const runMember = (
  over: Partial<WorkspaceRunMemberDto> & { memberId: string },
): WorkspaceRunMemberDto => ({
  projectId: `p-${over.memberId}`,
  projectName: `proj-${over.memberId}`,
  actionId: `a-${over.memberId}`,
  actionName: 'Run',
  layer: 0,
  state: 'pending',
  executionId: null,
  blockedBy: [],
  reason: null,
  attempt: 0,
  maxAttempts: 1,
  nextRetryAt: null,
  startedAt: null,
  endedAt: null,
  tolerated: false,
  overridden: false,
  updatedAt: 1000,
  ...over,
});

const run = (over: Partial<WorkspaceRunDto> = {}): WorkspaceRunDto => ({
  id: 'r1',
  workspaceId: 'w1',
  operation: 'start',
  status: 'in_progress',
  startedAt: 1000,
  finishedAt: null,
  scope: null,
  resumeOf: null,
  summary: {
    total: 0,
    waiting: 0,
    active: 0,
    succeeded: 0,
    failed: 0,
    tolerated: 0,
    blocked: 0,
    skipped: 0,
    stopped: 0,
  },
  failurePolicy: 'continue',
  maxConcurrency: null,
  graphRevision: 1,
  members: [],
  ...over,
});

describe('layers', () => {
  const members = [member({ id: 'db' }), member({ id: 'api' }), member({ id: 'web' })];

  it('groups members by start layer, dependencies first', () => {
    const groups = groupByLayer(members, [['db'], ['api'], ['web']], (item) => item.id);
    expect(groups.map((group) => group.items.map((item) => item.id))).toEqual([
      ['db'],
      ['api'],
      ['web'],
    ]);
    expect(groups.map((group) => group.index)).toEqual([0, 1, 2]);
  });

  it('keeps members the layers do not mention in a trailing group', () => {
    const groups = groupByLayer(members, [['db'], ['ghost', 'api']], (item) => item.id);
    expect(groups.map((group) => group.items.map((item) => item.id))).toEqual([
      ['db'],
      ['api'],
      ['web'],
    ]);
    expect(groups[2]?.index).toBe(2);
  });

  it('never repeats a member that appears in two layers', () => {
    const groups = groupByLayer(members, [['db'], ['db', 'api']], (item) => item.id);
    expect(groups.flatMap((group) => group.items.map((item) => item.id))).toEqual([
      'db',
      'api',
      'web',
    ]);
  });

  it('groups run members by the server layer, ascending', () => {
    const groups = groupRunMembersByLayer([
      runMember({ memberId: 'web', layer: 2 }),
      runMember({ memberId: 'db', layer: 0 }),
      runMember({ memberId: 'cache', layer: 0 }),
    ]);
    expect(groups.map((group) => [group.index, group.items.map((item) => item.memberId)])).toEqual([
      [0, ['db', 'cache']],
      [2, ['web']],
    ]);
  });

  it('reads dependencies and diffs an edited dependency set', () => {
    const edges = [
      { memberId: 'api', dependsOnMemberId: 'db' },
      { memberId: 'web', dependsOnMemberId: 'api' },
      { memberId: 'web', dependsOnMemberId: 'db' },
    ];
    expect(dependenciesOf('web', edges)).toEqual(['api', 'db']);
    expect(diffDependencies(['api', 'db'], ['db', 'cache'])).toEqual({
      add: ['cache'],
      remove: ['api'],
    });
    expect(diffDependencies(['a'], ['a'])).toEqual({ add: [], remove: [] });
  });
});

describe('display states', () => {
  it('maps every member state to an existing status token with a text label', () => {
    for (const state of WorkspaceMemberStateSchema.options) {
      const display = memberStateDisplay(state);
      expect(display.label.length).toBeGreaterThan(0);
      for (const mode of ['dark', 'light'] as const) {
        const collection = statusTokens[mode][display.kind] as Record<string, unknown>;
        expect(collection[display.state], `${state} in ${mode}`).toBeDefined();
      }
    }
  });

  it('maps every run status and live state to existing tokens', () => {
    for (const status of WorkspaceRunStatusSchema.options) {
      const display = runStatusDisplay(status);
      expect(
        (statusTokens.light[display.kind] as Record<string, unknown>)[display.state],
      ).toBeDefined();
    }
    for (const state of ['unconfigured', 'idle', 'starting', 'running'] as const) {
      const display = liveStateDisplay(state);
      expect(
        (statusTokens.dark[display.kind] as Record<string, unknown>)[display.state],
      ).toBeDefined();
    }
  });

  it('distinguishes blocked from failed and skipped in words', () => {
    const labels = new Set(
      ['blocked', 'failed', 'skipped'].map((s) => memberStateDisplay(s as never).label),
    );
    expect(labels.size).toBe(3);
    expect(memberStateDisplay('blocked').label).toBe('Bị chặn');
  });

  it('summarizes a run in words', () => {
    const text = runSummaryText(
      run({
        members: [
          runMember({ memberId: 'a', state: 'running' }),
          runMember({ memberId: 'b', state: 'running' }),
          runMember({ memberId: 'c', state: 'failed' }),
          runMember({ memberId: 'd', state: 'blocked' }),
        ],
      }),
    );
    expect(text).toBe('4 member: 2 đang chạy, 1 thất bại, 1 bị chặn');
  });
});

describe('workspace summary', () => {
  const status = (
    states: WorkspaceStatusDto['members'][number]['state'][],
    activeRunId: string | null = null,
  ): WorkspaceStatusDto => ({
    workspaceId: 'w1',
    activeRunId,
    members: states.map((state, index) => ({
      memberId: `m${index}`,
      projectId: `p${index}`,
      actionId: state === 'unconfigured' ? null : `a${index}`,
      state,
      executionId: null,
      lastState: null,
    })),
  });

  it('derives the overall state from the member statuses', () => {
    expect(summarizeWorkspace(undefined)).toBeNull();
    expect(summarizeWorkspace(status([]))?.key).toBe('empty');
    expect(summarizeWorkspace(status(['unconfigured']))?.key).toBe('unconfigured');
    expect(summarizeWorkspace(status(['idle', 'idle']))?.key).toBe('stopped');
    expect(summarizeWorkspace(status(['running', 'running']))?.key).toBe('running');
    expect(summarizeWorkspace(status(['running', 'idle']))).toMatchObject({
      key: 'partial',
      label: 'Chạy một phần 1/2',
    });
    expect(summarizeWorkspace(status(['running', 'starting']))?.key).toBe('starting');
    expect(summarizeWorkspace(status(['running', 'unconfigured']))?.key).toBe('running');
  });

  it('reports busy while a run is in progress', () => {
    expect(summarizeWorkspace(status(['running', 'idle'], 'r1'))?.key).toBe('busy');
  });
});

describe('run snapshots', () => {
  it('replaces a run by id instead of merging deltas', () => {
    const first = run({ members: [runMember({ memberId: 'a', state: 'pending' })] });
    const next = run({
      members: [runMember({ memberId: 'a', state: 'running', updatedAt: 2000 })],
    });
    const runs = upsertRun([first], next);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.members[0]?.state).toBe('running');
  });

  it('ignores a snapshot older than the cached one', () => {
    const newer = run({
      members: [runMember({ memberId: 'a', state: 'running', updatedAt: 5000 })],
    });
    const stale = run({
      members: [runMember({ memberId: 'a', state: 'pending', updatedAt: 1000 })],
    });
    expect(upsertRun([newer], stale)[0]?.members[0]?.state).toBe('running');
  });

  it('keeps runs newest first and capped', () => {
    const runs = upsertRun([run({ id: 'old', startedAt: 1 })], run({ id: 'new', startedAt: 9 }));
    expect(runs.map((item) => item.id)).toEqual(['new', 'old']);
    expect(upsertRun(runs, run({ id: 'x', startedAt: 20 }), 2).map((item) => item.id)).toEqual([
      'x',
      'new',
    ]);
  });

  it('reads the run of a workspace.run event only', () => {
    const event = (type: string, data: unknown): RealtimeEnvelope => ({
      v: 1,
      seq: 1,
      ts: 1,
      topic: 'workspace:w1',
      type,
      data,
    });
    expect(runFromEvent(event('workspace.run', { run: run() }))?.id).toBe('r1');
    expect(runFromEvent(event('other', { run: run() }))).toBeNull();
    expect(runFromEvent(event('workspace.run', { run: { id: 'r' } }))).toBeNull();
    expect(runFromEvent(event('workspace.run', null))).toBeNull();
  });

  it('picks the selected run, else the active one, else the newest', () => {
    const done = run({ id: 'done', status: 'completed', startedAt: 9 });
    const active = run({ id: 'active', status: 'in_progress', startedAt: 5 });
    expect(pickRun([done, active], 'active')?.id).toBe('active');
    expect(pickRun([done, active], null)?.id).toBe('active');
    expect(pickRun([done], null)?.id).toBe('done');
    expect(pickRun([], null)).toBeNull();
    expect(isRunActive(active)).toBe(true);
    expect(isRunActive(done)).toBe(false);
  });

  it('turns run members into rows ordered by layer with blockers by name', () => {
    const rows = rowsFromRun(
      run({
        members: [
          runMember({
            memberId: 'web',
            layer: 1,
            state: 'blocked',
            blockedBy: ['db'],
            reason: 'db failed',
          }),
          runMember({ memberId: 'db', layer: 0, state: 'failed' }),
        ],
      }),
    );
    expect(rows.map((row) => row.memberId)).toEqual(['db', 'web']);
    expect(rows[1]?.display.label).toBe('Bị chặn');
    expect(blockerNames(rows[1] as never, rows)).toEqual(['proj-db · Run']);
  });
});

describe('labels', () => {
  it('names the project and the action, or says the action is missing', () => {
    expect(memberLabel({ projectId: 'p', projectName: 'alpha', actionName: 'Run' })).toBe(
      'alpha · Run',
    );
    expect(memberLabel({ projectId: 'p', actionId: null })).toBe('p · chưa chọn action');
    expect(memberLabel({ projectId: 'p', projectName: 'a', actionId: 'a1' })).toBe('a · a1');
  });
});

describe('env override keys are write-only', () => {
  it('lists only key names, sorted, and says nothing when there are none', () => {
    expect(overrideKeysText(['B', 'A', 'A'])).toBe('A, B');
    expect(overrideKeysText([])).toBe('Không có override');
  });

  it('parses KEY=VALUE lines, splitting on the first "=" only', () => {
    expect(parseEnvOverrides('PORT=3001\n# note\n\nURL=a=b=c')).toEqual({
      values: { PORT: '3001', URL: 'a=b=c' },
      errors: [],
    });
    const bad = parseEnvOverrides('NOEQUALS\n=x\nA=1\nA=2');
    expect(bad.errors).toHaveLength(3);
    expect(bad.values).toEqual({ A: '1' });
  });

  it('never prefills override values when editing a member', () => {
    const form = formFromMember(member({ id: 'a', envOverrideKeys: ['SECRET'] }));
    expect(form.overridesText).toBe('');
    expect(JSON.stringify(form)).not.toContain('SECRET');
  });

  it('only sends overrides when the user typed new ones or asked to clear', () => {
    const current = member({ id: 'a', envOverrideKeys: ['KEEP'] });
    const base = formFromMember(current);
    expect(memberUpdateRequest(current, base)).toBeNull();
    expect(memberUpdateRequest(current, { ...base, overridesText: 'NEW=1' })).toEqual({
      envOverrides: { NEW: '1' },
    });
    expect(memberUpdateRequest(current, { ...base, clearOverrides: true })).toEqual({
      envOverrides: {},
    });
    expect(
      memberUpdateRequest(member({ id: 'b' }), {
        ...formFromMember(member({ id: 'b' })),
        clearOverrides: true,
      }),
    ).toBeNull();
  });
});

describe('member and workspace forms', () => {
  it('requires a project to add and flags bad override lines', () => {
    expect(validateMemberForm(emptyMemberForm, true).projectId).toBeDefined();
    expect(validateMemberForm(emptyMemberForm, false).projectId).toBeUndefined();
    expect(
      validateMemberForm({ ...emptyMemberForm, projectId: 'p', overridesText: 'oops' }, true)
        .overridesText,
    ).toMatch(/Dòng 1/);
  });

  it('builds the add request without empty fields', () => {
    expect(
      memberCreateRequest({ ...emptyMemberForm, projectId: 'p1', actionId: 'a1', role: ' api ' }),
    ).toEqual({ projectId: 'p1', actionId: 'a1', role: 'api', readiness: 'running' });
    expect(memberCreateRequest({ ...emptyMemberForm, projectId: 'p1' })).toEqual({
      projectId: 'p1',
      readiness: 'running',
    });
  });

  it('builds only the changed member fields', () => {
    const current = member({ id: 'a', actionId: 'a1', role: 'api' });
    const form = formFromMember(current);
    expect(
      memberUpdateRequest(current, { ...form, actionId: 'a2', readiness: 'succeeded' }),
    ).toEqual({
      actionId: 'a2',
      readiness: 'succeeded',
    });
    expect(memberUpdateRequest(current, { ...form, actionId: null })).toEqual({ actionId: null });
  });

  it('sends only changed workspace fields', () => {
    const current = { name: 'dev', description: '', sharedEnvProfileId: null };
    expect(
      workspacePatch({ name: ' dev ', description: '', sharedEnvProfileId: null }, current),
    ).toBeNull();
    expect(
      workspacePatch({ name: 'dev2', description: 'x', sharedEnvProfileId: 'e1' }, current),
    ).toEqual({
      name: 'dev2',
      description: 'x',
      sharedEnvProfileId: 'e1',
    });
  });

  it('starts with an empty body unless skipping unconfigured members', () => {
    expect(buildStartRequest(false)).toBeUndefined();
    expect(buildStartRequest(true)).toEqual({ skipUnconfigured: true });
  });
});

describe('error mapping', () => {
  const error = (details: Record<string, unknown>, status = 422) =>
    new ApiClientError(status, 'VALIDATION_FAILED', 'server message', details);
  const nameOf = (id: string) => id.toUpperCase();

  it('shows the dependency cycle as a chain', () => {
    const failure = describeWorkspaceError(
      error({ errorCode: 'WORKSPACE_GRAPH_INVALID', reason: 'cycle', cycle: ['a', 'b', 'a'] }),
      nameOf,
    );
    expect(failure.title).toBe('Phụ thuộc tạo chu trình');
    expect(failure.description).toContain('A → B → A');
    expect(failure.cycle).toEqual(['a', 'b', 'a']);
  });

  it('explains the other graph errors', () => {
    const reason = (value: string) =>
      describeWorkspaceError(error({ errorCode: 'WORKSPACE_GRAPH_INVALID', reason: value })).title;
    expect(reason('self_dependency')).toMatch(/chính nó/);
    expect(reason('unknown_member')).toMatch(/không thuộc workspace/);
    expect(reason('duplicate_member')).toMatch(/không hợp lệ/);
  });

  it('maps busy, not-ready, conflicts and missing items', () => {
    expect(
      describeWorkspaceError(error({ errorCode: 'WORKSPACE_BUSY', operation: 'stop' }, 409)).title,
    ).toBe('Workspace đang dừng');
    const notReady = describeWorkspaceError(
      error(
        {
          errorCode: 'WORKSPACE_NOT_READY',
          issues: [{ memberId: 'm1', projectId: 'p', code: 'no_action' }],
        },
        409,
      ),
      nameOf,
    );
    expect(notReady.description).toContain('M1 (chưa chọn action)');
    expect(notReady.description).toContain('Chưa có service nào được khởi động');
    expect(
      describeWorkspaceError(error({ errorCode: 'WORKSPACE_NAME_CONFLICT' }, 409)).title,
    ).toMatch(/Tên workspace đã tồn tại/);
    expect(
      describeWorkspaceError(error({ errorCode: 'WORKSPACE_MEMBER_CONFLICT' }, 409)).title,
    ).toMatch(/đã là member/);
    expect(describeWorkspaceError(new ApiClientError(404, 'NOT_FOUND', 'x')).title).toBe(
      'Không còn tồn tại',
    );
  });

  it('falls back to the server message', () => {
    expect(describeWorkspaceError(new Error('boom'))).toMatchObject({
      title: 'Thao tác thất bại',
      description: expect.stringContaining('boom'),
    });
  });
});

describe('server reasons are shown in Vietnamese', () => {
  it('translates every known workspace reason code', () => {
    const cases: [string, Record<string, string | number> | undefined, string][] = [
      ['start_cancelled', undefined, 'Lần khởi động đã bị hủy trước khi member này chạy.'],
      ['no_start_action', undefined, 'Member chưa có action khởi động.'],
      ['not_running', undefined, 'Không đang chạy nên không cần dừng.'],
      ['still_running_after_stop', undefined, 'Vẫn còn chạy sau khi dừng.'],
      ['process_failed_to_start', undefined, 'Tiến trình không khởi động được.'],
      ['process_timed_out', undefined, 'Tiến trình quá thời gian.'],
      ['process_exit_code', { code: 3 }, 'Tiến trình thoát với mã 3.'],
      ['stop_failed', { detail: 'EPERM' }, 'Không dừng được: EPERM'],
      ['ready_timeout', { ms: 5000 }, 'Không sẵn sàng trong 5000 ms.'],
      ['finish_timeout', { ms: 9000 }, 'Không kết thúc trong 9000 ms.'],
      ['cancelled_before_ready', undefined, 'Execution bị hủy trước khi sẵn sàng.'],
      ['execution_record_missing', undefined, 'Bản ghi execution đã biến mất.'],
      ['dependency_blocked', { names: 'db' }, 'Bị chặn vì phụ thuộc không khởi động được: db.'],
    ];
    for (const [reasonCode, reasonParams, vietnamese] of cases) {
      expect(
        translateMemberReason({
          reason: 'x',
          reasonCode: reasonCode as never,
          reasonParams: reasonParams as never,
        }),
      ).toBe(vietnamese);
    }
  });

  it('keeps unknown text (labelled as server content) and drops empty', () => {
    expect(translateMemberReason({ reason: 'Something new' })).toContain('Something new');
    expect(translateMemberReason({ reason: null })).toBeNull();
    expect(translateMemberReason({ reason: '' })).toBeNull();
  });

  it('words the last execution state in Vietnamese', () => {
    expect(lastStateText('failed')).toBe('Lần chạy gần nhất: thất bại');
    expect(lastStateText('timed_out')).toBe('Lần chạy gần nhất: quá thời gian');
    expect(lastStateText(null)).toBeNull();
  });

  it('builds the blocked sentence from the blockers instead of the server text', () => {
    expect(blockedReason(['db', 'cache'])).toBe(
      'Bị chặn vì db, cache thất bại hoặc không khởi động được; member này sẽ không được chạy.',
    );
    const rows = rowsFromRun(
      run({
        members: [
          runMember({
            memberId: 'db',
            layer: 0,
            state: 'failed',
            reason: 'The process exited with code 1.',
            reasonCode: 'process_exit_code',
            reasonParams: { code: 1 },
          }),
          runMember({
            memberId: 'web',
            layer: 1,
            state: 'blocked',
            blockedBy: ['db'],
            reason: 'Blocked because a dependency did not start: proj-db.',
          }),
        ],
      }),
    );
    expect(rows[0]?.reason).toBe('Tiến trình thoát với mã 1.');
    expect(rows[1]?.reason).toBe(
      'Bị chặn vì proj-db · Run thất bại hoặc không khởi động được; member này sẽ không được chạy.',
    );
    expect(rows[1]?.reason).not.toMatch(/Blocked/);
  });

  it('runs the clock only while the run is active', () => {
    const base = { startedAt: 1000, finishedAt: null };
    expect(runElapsedMs({ ...base, status: 'in_progress' }, 4000)).toBe(3000);
    expect(runElapsedMs({ ...base, status: 'completed' }, 4000)).toBeNull();
    expect(runElapsedMs({ status: 'failed', startedAt: 1000, finishedAt: 2500 }, 9999)).toBe(1500);
  });
});
