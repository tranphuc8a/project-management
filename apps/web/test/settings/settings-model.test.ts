import { describe, expect, it } from 'vitest';
import type {
  AppProfileDto,
  EditorConfigDto,
  ProfileActivationDto,
  RestoreImpactDto,
  ValidationReportDto,
} from '@dwp/contracts';
import { ApiClientError } from '../../src/api/client';
import {
  changedImpactRows,
  describeActivation,
  describeBackupError,
  describeProfileError,
  describeReport,
  editorAvailability,
  editorRequest,
  exportFileName,
  formFromProfile,
  impactRows,
  MAX_SNAPSHOT_BYTES,
  parseArgs,
  parseSnapshotText,
  restoreBlockers,
  secretImpactLines,
  secretsModeText,
  settingsFromForm,
  summarizeProfile,
  tabFromPath,
  validateEditorForm,
  validateProfileForm,
} from '../../src/screens/settings/settings-model';

const apiError = (status: number, code: string, errorCode: string, details: object = {}) =>
  new ApiClientError(status, code as never, 'raw server message', { errorCode, ...details });

describe('tabs', () => {
  it('maps paths to tabs, defaulting to appearance', () => {
    expect(tabFromPath('/settings/profiles')).toBe('profiles');
    expect(tabFromPath('/settings/editors')).toBe('editors');
    expect(tabFromPath('/settings/backup')).toBe('backup');
    expect(tabFromPath('/settings/appearance')).toBe('appearance');
    expect(tabFromPath('/settings')).toBe('appearance');
    expect(tabFromPath('/settings/unknown')).toBe('appearance');
  });
});

describe('profiles', () => {
  const profile: AppProfileDto = {
    id: 'p1',
    name: 'Dev',
    settings: {
      theme: 'dark',
      defaultEditorId: 'ed-code',
      terminal: { shell: '/bin/zsh', theme: 'solarized' },
      shortcuts: { 'palette.open': 'Ctrl+K' },
    },
    isActive: true,
    createdAt: 1,
    updatedAt: 2,
  };

  it('validates the name', () => {
    expect(validateProfileForm({ ...formFromProfile(profile), name: '  ' }).name).toContain('Nhập');
    expect(
      validateProfileForm({ ...formFromProfile(profile), name: 'x'.repeat(101) }).name,
    ).toContain('100');
    expect(validateProfileForm(formFromProfile(profile))).toEqual({});
  });

  it('builds settings from the form without dropping keys the form does not show', () => {
    const values = {
      ...formFromProfile(profile),
      theme: 'light' as const,
      defaultEditorId: '',
      shell: '',
    };
    const settings = settingsFromForm(values, profile.settings);
    expect(settings.theme).toBe('light');
    expect(settings).not.toHaveProperty('defaultEditorId');
    expect(settings.terminal).toEqual({ theme: 'solarized' });
    expect(settings.shortcuts).toEqual({ 'palette.open': 'Ctrl+K' });
  });

  it('creating only sends what was chosen', () => {
    expect(
      settingsFromForm({
        name: 'x',
        theme: '',
        density: 'compact',
        language: '',
        defaultEditorId: '',
        shell: ' ',
      }),
    ).toEqual({ density: 'compact' });
  });

  it('carries the interface language of a profile', () => {
    const values = { ...formFromProfile(profile), language: 'en' as const };
    expect(settingsFromForm(values, profile.settings).language).toBe('en');
    expect(settingsFromForm({ ...values, language: '' }, { language: 'en' })).not.toHaveProperty(
      'language',
    );
    expect(summarizeProfile({ language: 'en' })).toEqual(['Ngôn ngữ: English']);
    expect(summarizeProfile({ language: 'system' })).toEqual(['Ngôn ngữ: Theo hệ thống']);
  });

  it('summarises a profile in words', () => {
    expect(summarizeProfile(profile.settings)).toEqual([
      'Giao diện tối',
      'Editor mặc định: ed-code',
      'Shell: /bin/zsh',
    ]);
    expect(summarizeProfile({})).toEqual([]);
  });

  it('activation lists what applied and which tools are unavailable (not replaced)', () => {
    const activation: ProfileActivationDto = {
      profile,
      applied: ['theme', 'terminal'],
      unavailable: [
        { kind: 'editor', ref: 'ed-ghost', name: 'Ghost', reason: 'executable_not_found' },
      ],
    };
    const view = describeActivation(activation);
    expect(view.applied).toEqual(['theme', 'terminal']);
    expect(view.needsAttention).toBe(true);
    expect(view.unavailable).toEqual([
      'Editor Ghost: Không tìm thấy chương trình của editor trên máy.',
    ]);
    expect(describeActivation({ ...activation, unavailable: [] }).needsAttention).toBe(false);
  });

  it('maps profile and editor domain errors', () => {
    expect(
      describeProfileError(apiError(409, 'CONFLICT', 'PROFILE_NAME_CONFLICT')).title,
    ).toContain('Tên profile');
    expect(describeProfileError(apiError(409, 'CONFLICT', 'EDITOR_NAME_CONFLICT')).title).toContain(
      'Tên editor',
    );
    expect(describeProfileError(apiError(404, 'NOT_FOUND', 'PROFILE_NOT_FOUND')).title).toContain(
      'không còn',
    );
    expect(
      describeProfileError(apiError(422, 'VALIDATION_FAILED', 'EDITOR_INVALID')).description,
    ).toBe('raw server message');
    expect(describeProfileError(new Error('x')).title).toBe('Thao tác thất bại');
  });
});

describe('editors', () => {
  it('parses one argument per line, dropping blank lines', () => {
    expect(parseArgs('--goto\n{file}:{line}\n\n  \n')).toEqual(['--goto', '{file}:{line}']);
    expect(parseArgs('')).toEqual([]);
    expect(parseArgs('a\r\nb')).toEqual(['a', 'b']);
  });

  it('validates name, executable and the {file}/{line} placeholders like the server', () => {
    const ok = { name: 'Code', executable: 'code', argsText: '--goto\n{file}:{line}' };
    expect(validateEditorForm(ok)).toEqual({});
    expect(validateEditorForm({ ...ok, name: '' }).name).toContain('Nhập');
    expect(validateEditorForm({ ...ok, executable: ' ' }).executable).toContain('Nhập');
    expect(validateEditorForm({ ...ok, argsText: '--wait' }).args).toContain('{file}');
    expect(validateEditorForm({ ...ok, argsText: '{file}\n{dir}' }).args).toContain(
      '{file} và {line}',
    );
    // no arguments at all is allowed (the server then applies its own default)
    expect(validateEditorForm({ ...ok, argsText: '' })).toEqual({});
  });

  it('builds the request without an empty argsTemplate', () => {
    expect(editorRequest({ name: ' Code ', executable: ' code ', argsText: '' })).toEqual({
      name: 'Code',
      executable: 'code',
    });
    expect(editorRequest({ name: 'C', executable: 'c', argsText: '{file}' }).argsTemplate).toEqual([
      '{file}',
    ]);
  });

  it('shows never-checked as unknown, not as unavailable', () => {
    const editor = (patch: Partial<EditorConfigDto>): EditorConfigDto => ({
      id: 'e',
      name: 'E',
      executable: 'e',
      argsTemplate: ['{file}'],
      available: null,
      unavailableReason: null,
      availableCheckedAt: null,
      createdAt: 1,
      updatedAt: 1,
      ...patch,
    });
    expect(editorAvailability(editor({}))).toEqual({ tone: 'unknown', label: 'Chưa kiểm tra' });
    expect(editorAvailability(editor({ available: true }))).toEqual({
      tone: 'ok',
      label: 'Sẵn sàng',
    });
    expect(
      editorAvailability(editor({ available: false, unavailableReason: 'executable_not_found' })),
    ).toEqual({
      tone: 'bad',
      label: 'Không khả dụng: Không tìm thấy chương trình của editor trên máy.',
    });
  });
});

describe('snapshot parsing', () => {
  it('parses an object', () => {
    expect(parseSnapshotText('{"format":"x"}')).toEqual({ ok: true, snapshot: { format: 'x' } });
  });

  it('never echoes file content in a failure message', () => {
    const secretText = '{"data": {"API_TOKEN": "hunter2" ';
    const result = parseSnapshotText(secretText);
    expect(result).toEqual({ ok: false, error: 'Tệp không phải JSON hợp lệ.' });
    expect(JSON.stringify(result)).not.toContain('hunter2');
  });

  it('rejects empty, non-object and oversized input', () => {
    expect(parseSnapshotText('  ')).toEqual({ ok: false, error: 'Tệp trống.' });
    expect(parseSnapshotText('[1,2]').ok).toBe(false);
    expect(parseSnapshotText('"text"').ok).toBe(false);
    expect(parseSnapshotText('{}', MAX_SNAPSHOT_BYTES + 1)).toMatchObject({ ok: false });
  });

  it('names the export by secrets mode so a secret file is recognisable', () => {
    const now = new Date('2026-01-02T03:04:05.678Z');
    expect(exportFileName('none', now)).toBe('dwp-config-2026-01-02T03-04-05-678.json');
    expect(exportFileName('plaintext', now)).toBe(
      'dwp-config-2026-01-02T03-04-05-678-CO-SECRET.json',
    );
    expect(secretsModeText('none')).toContain('Không có');
    expect(secretsModeText('plaintext')).toContain('văn bản thường');
    expect(secretsModeText(null)).toBe('Không rõ');
  });
});

describe('validation report', () => {
  const report: ValidationReportDto = {
    valid: false,
    schemaVersion: 1,
    secrets: 'none',
    counts: { projects: 2, actions: 5 },
    warnings: ['w1'],
    errors: ['Bảng actions: dòng 3 sai định dạng.'],
  };

  it('maps a damaged snapshot to a headline, sorted counts and the server errors', () => {
    const view = describeReport(report);
    expect(view.valid).toBe(false);
    expect(view.headline).toBe('Snapshot không dùng được (1 lỗi).');
    expect(view.rows).toEqual([
      { table: 'actions', count: 5 },
      { table: 'projects', count: 2 },
    ]);
    expect(view.totalRows).toBe(7);
    expect(view.errors).toEqual(['Bảng actions: dòng 3 sai định dạng.']);
    expect(view.warnings).toEqual(['w1']);
    expect(view.schemaText).toBe('Phiên bản 1');
  });

  it('a valid report invites the preview; an unreadable one has no schema', () => {
    expect(describeReport({ ...report, valid: true, errors: [] }).headline).toContain('hợp lệ');
    const unreadable = describeReport({
      valid: false,
      schemaVersion: null,
      secrets: null,
      counts: {},
      warnings: [],
      errors: ['x'],
    });
    expect(unreadable.schemaText).toBe('Không đọc được phiên bản');
    expect(unreadable.rows).toEqual([]);
  });
});

describe('restore impact', () => {
  const impact: RestoreImpactDto = {
    current: { projects: 3, actions: 5, workflows: 1 },
    incoming: { projects: 1, actions: 5, notes: 2 },
    secrets: { current: 4, incoming: 2, retained: 1, lost: 3 },
  };

  it('lists every table on either side with its delta, and keeps the changed ones', () => {
    const rows = impactRows(impact);
    expect(rows).toEqual([
      { table: 'actions', current: 5, incoming: 5, delta: 0 },
      { table: 'notes', current: 0, incoming: 2, delta: 2 },
      { table: 'projects', current: 3, incoming: 1, delta: -2 },
      { table: 'workflows', current: 1, incoming: 0, delta: -1 },
    ]);
    expect(changedImpactRows(rows).map((row) => row.table)).toEqual([
      'notes',
      'projects',
      'workflows',
    ]);
  });

  it('states what happens to secrets, including the ones that will be lost', () => {
    const lines = secretImpactLines(impact);
    expect(lines[0]).toBe('Secret hiện có: 4; snapshot định nghĩa: 2.');
    expect(lines.join(' ')).toContain('1 giá trị secret hiện có được giữ lại');
    expect(lines.join(' ')).toContain('3 giá trị secret hiện có sẽ MẤT');
    expect(
      secretImpactLines({ ...impact, secrets: { current: 0, incoming: 0, retained: 0, lost: 0 } }),
    ).toHaveLength(1);
  });

  it('lists what still blocks the restore button', () => {
    const base = {
      replaceAcknowledged: true,
      requiresActiveRunsAcknowledgement: false,
      activeRunsAcknowledged: false,
      expired: false,
    };
    expect(restoreBlockers(base)).toEqual([]);
    expect(restoreBlockers({ ...base, replaceAcknowledged: false })).toHaveLength(1);
    expect(restoreBlockers({ ...base, requiresActiveRunsAcknowledgement: true })).toEqual([
      'Tick xác nhận có execution/workflow run đang hoạt động.',
    ]);
    expect(
      restoreBlockers({
        ...base,
        requiresActiveRunsAcknowledgement: true,
        activeRunsAcknowledged: true,
      }),
    ).toEqual([]);
    expect(restoreBlockers({ ...base, expired: true })[0]).toContain('hết hạn');
  });
});

describe('describeBackupError', () => {
  it('an invalid snapshot carries the report, with no values from the file', () => {
    const report: ValidationReportDto = {
      valid: false,
      schemaVersion: 1,
      secrets: 'none',
      counts: {},
      warnings: [],
      errors: ['Bảng env: dòng 2 sai định dạng.'],
    };
    const failure = describeBackupError(
      apiError(422, 'VALIDATION_FAILED', 'SNAPSHOT_INVALID', { report }),
    );
    expect(failure.kind).toBe('snapshot-invalid');
    expect(failure.report).toEqual(report);
    expect(failure.retryable).toBe(false);
  });

  it('token problems are retryable by previewing again, with the reason', () => {
    for (const [reason, text] of [
      ['expired', 'hết hạn'],
      ['used', 'đã được dùng'],
      ['mismatch', 'snapshot khác'],
      ['unknown', 'không được nhận ra'],
    ] as const) {
      const failure = describeBackupError(
        apiError(412, 'CONFIRMATION_REQUIRED', 'CONFIRMATION_INVALID', { reason }),
      );
      expect(failure.kind).toBe('token');
      expect(failure.retryable).toBe(true);
      expect(failure.description).toContain(text);
    }
  });

  it('active runs name how many', () => {
    const failure = describeBackupError(
      apiError(409, 'CONFLICT', 'ACTIVE_RUNS', { executions: 2, workflowRuns: 1 }),
    );
    expect(failure.kind).toBe('active-runs');
    expect(failure.description).toContain('2 execution');
    expect(failure.description).toContain('1 workflow run');
  });

  it('a restore that failed halfway says the old data is intact', () => {
    const failure = describeBackupError(
      apiError(500, 'INTERNAL_ERROR', 'RESTORE_FAILED', {
        preRestoreBackup: 'pre-restore-1.json',
        previousConfigurationIntact: true,
      }),
    );
    expect(failure.kind).toBe('restore-failed');
    expect(failure.intact).toBe(true);
    expect(failure.preRestoreBackup).toBe('pre-restore-1.json');
    expect(failure.description).toContain('Dữ liệu cũ nguyên vẹn');
    expect(failure.description).toContain('pre-restore-1.json');
  });

  it('does not claim the data is intact unless the server said so', () => {
    const failure = describeBackupError(apiError(500, 'INTERNAL_ERROR', 'RESTORE_FAILED', {}));
    expect(failure.intact).toBe(false);
    expect(failure.description).not.toContain('nguyên vẹn');
  });

  it('maps the remaining codes', () => {
    expect(
      describeBackupError(apiError(500, 'INTERNAL_ERROR', 'BACKUP_WRITE_FAILED')).description,
    ).toContain('chưa đổi gì');
    expect(describeBackupError(apiError(404, 'NOT_FOUND', 'BACKUP_NOT_FOUND')).kind).toBe(
      'not-found',
    );
    expect(describeBackupError(apiError(413, 'VALIDATION_FAILED', 'PAYLOAD_TOO_LARGE')).kind).toBe(
      'too-large',
    );
    expect(
      describeBackupError(apiError(412, 'CONFIRMATION_REQUIRED', 'CONFIRMATION_REQUIRED')).kind,
    ).toBe('confirm-required');
    expect(describeBackupError(new Error('boom'))).toMatchObject({
      kind: 'other',
      description: 'Nội dung từ máy chủ: boom',
    });
  });
});
