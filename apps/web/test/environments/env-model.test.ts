import { describe, expect, it } from 'vitest';
import type { EnvPreviewDto, EnvProfileDto, EnvVariableDto } from '@dwp/contracts';
import { ApiClientError } from '../../src/api/client';
import {
  canReveal,
  hasNewValue,
  isDeclassified,
  needsSaveConfirmation,
  saveImpact,
  saveImpactLines,
  secretToggleBlockReason,
  secretToggleHint,
  cycleText,
  describeEnvError,
  describeRunError,
  descendantIds,
  exportFileName,
  historyReasonLabel,
  formFromProfile,
  MASK,
  newRow,
  parseImportText,
  previewRows,
  profilePatch,
  profileTree,
  pruneRevealed,
  revealKey,
  revealSecondsLeft,
  REVEAL_TTL_MS,
  rowsFromVariables,
  secretDisplay,
  summarizeSnapshot,
  toReplaceRequest,
  validateProfileForm,
  validateRows,
  withoutRevealed,
  withRevealed,
  wouldCreateCycle,
  type RevealedMap,
  type VarRow,
} from '../../src/screens/environments/env-model';

const profile = (id: string, parentId: string | null = null): EnvProfileDto => ({
  id,
  name: id.toUpperCase(),
  kind: 'dev',
  parentId,
  scope: 'global',
  scopeId: null,
  description: '',
  envFiles: [],
  createdAt: 1,
  updatedAt: 1,
});

const variable = (overrides: Partial<EnvVariableDto> & { key: string }): EnvVariableDto => ({
  value: 'v',
  secret: false,
  required: false,
  hasValue: true,
  updatedAt: 1,
  ...overrides,
});

describe('inheritance', () => {
  const profiles = [profile('base'), profile('staging', 'base'), profile('prod', 'staging')];

  it('orders profiles as a tree with depth and parent names', () => {
    const tree = profileTree([profile('z'), ...profiles, profile('a')]);
    expect(tree.map((node) => [node.profile.id, node.depth])).toEqual([
      ['a', 0],
      ['base', 0],
      ['staging', 1],
      ['prod', 2],
      ['z', 0],
    ]);
    expect(tree.find((node) => node.profile.id === 'staging')).toMatchObject({
      parentName: 'BASE',
      childCount: 1,
    });
  });

  it('still lists profiles that sit inside a cycle', () => {
    const cyclic = [profile('a', 'b'), profile('b', 'a')];
    expect(
      profileTree(cyclic)
        .map((node) => node.profile.id)
        .sort(),
    ).toEqual(['a', 'b']);
  });

  it('finds descendants', () => {
    expect([...descendantIds(profiles, 'base')].sort()).toEqual(['prod', 'staging']);
    expect(descendantIds(profiles, 'prod').size).toBe(0);
  });

  it('detects the cycle a new parent would close, and only then', () => {
    expect(wouldCreateCycle(profiles, 'base', 'prod')).toEqual(['base', 'prod', 'staging', 'base']);
    expect(wouldCreateCycle(profiles, 'base', 'base')).toEqual(['base', 'base']);
    expect(wouldCreateCycle(profiles, 'prod', 'base')).toBeNull();
    expect(wouldCreateCycle(profiles, 'staging', null)).toBeNull();
    expect(wouldCreateCycle(profiles, null, 'prod')).toBeNull();
  });

  it('renders a cycle with names', () => {
    expect(cycleText(['a', 'b', 'a'], (id) => id.toUpperCase())).toBe('A → B → A');
  });
});

describe('profile form', () => {
  const original: EnvProfileDto = { ...profile('dev'), envFiles: ['.env'], description: 'old' };

  it('validates the name and limits', () => {
    expect(validateProfileForm({ ...formFromProfile(original), name: '  ' }).name).toBeDefined();
    expect(
      validateProfileForm({ ...formFromProfile(original), name: 'x'.repeat(101) }).name,
    ).toBeDefined();
    expect(validateProfileForm(formFromProfile(original))).toEqual({});
  });

  it('sends only what changed, and nothing when nothing changed', () => {
    expect(profilePatch(formFromProfile(original), original)).toBeNull();
    expect(
      profilePatch(
        { ...formFromProfile(original), parentId: 'base', envFilesText: '.env\n.env.local' },
        original,
      ),
    ).toEqual({ parentId: 'base', envFiles: ['.env', '.env.local'] });
    expect(profilePatch({ ...formFromProfile(original), parentId: null }, original)).toBeNull();
  });
});

describe('variable drafts', () => {
  const stored = [
    variable({ key: 'PLAIN', value: 'one' }),
    variable({ key: 'TOKEN', value: null, secret: true }),
  ];

  it('never copies a secret value into a draft', () => {
    const rows = rowsFromVariables(stored);
    expect(rows[1]).toMatchObject({ key: 'TOKEN', value: '', secret: true, persisted: true });
    expect(JSON.stringify(rows)).not.toContain('super-secret');
  });

  it('omits the value of an untouched stored secret so the server keeps it', () => {
    const body = toReplaceRequest(rowsFromVariables(stored));
    expect(body.variables[0]).toEqual({
      key: 'PLAIN',
      secret: false,
      required: false,
      value: 'one',
    });
    expect(body.variables[1]).toEqual({ key: 'TOKEN', secret: true, required: false });
    expect('value' in (body.variables[1] ?? {})).toBe(false);
  });

  it('sends a secret once the user typed a new value', () => {
    const rows = rowsFromVariables(stored).map((row) =>
      row.key === 'TOKEN' ? { ...row, value: 'new', valueTouched: true } : row,
    );
    expect(toReplaceRequest(rows).variables[1]).toMatchObject({ key: 'TOKEN', value: 'new' });
  });

  it('sends null for a required variable left empty', () => {
    const row = { ...newRow(9), key: 'MUST', required: true };
    expect(toReplaceRequest([row]).variables[0]).toMatchObject({ key: 'MUST', value: null });
    const plain = { ...newRow(10), key: 'EMPTY' };
    expect(toReplaceRequest([plain]).variables[0]).toMatchObject({ key: 'EMPTY', value: '' });
  });

  it('validates keys: empty, "=", NUL, duplicates', () => {
    const rows = [
      { ...newRow(1), key: '' },
      { ...newRow(2), key: 'A=B' },
      { ...newRow(3), key: 'OK' },
      { ...newRow(4), key: 'OK' },
      { ...newRow(5), key: 'NUL\0' },
      { ...newRow(6), key: 'GOOD', value: 'x' },
    ];
    const errors = validateRows(rows);
    expect(Object.keys(errors).sort()).toEqual(['1', '2', '4', '5']);
    expect(errors[4]?.key).toMatch(/Trùng/);
  });

  it('allows revealing only a saved, untouched secret that has a value', () => {
    const [plain, secret] = rowsFromVariables(stored);
    expect(canReveal(plain!)).toBe(false);
    expect(canReveal(secret!)).toBe(true);
    expect(canReveal({ ...secret!, valueTouched: true })).toBe(false);
    expect(canReveal({ ...secret!, hasValue: false })).toBe(false);
    expect(canReveal({ ...secret!, persisted: false })).toBe(false);
  });
});

describe('secret mask and reveal timer', () => {
  const id = revealKey('p1', 'TOKEN');

  it('shows the mask until a value is revealed', () => {
    expect(secretDisplay({ hasValue: true }, undefined)).toBe(MASK);
    expect(secretDisplay({ hasValue: false }, undefined)).toBe('');
    expect(secretDisplay({ hasValue: true }, 'abc')).toBe('abc');
  });

  it('keeps a revealed value only until its time is up', () => {
    let map: RevealedMap = withRevealed({}, id, 'abc', 1_000);
    expect(map[id]).toEqual({ value: 'abc', expiresAt: 1_000 + REVEAL_TTL_MS });
    expect(revealSecondsLeft(map, id, 1_000)).toBe(REVEAL_TTL_MS / 1000);
    expect(revealSecondsLeft(map, id, 1_000 + REVEAL_TTL_MS - 500)).toBe(1);
    expect(pruneRevealed(map, 1_000 + REVEAL_TTL_MS - 1)).toBe(map);
    map = pruneRevealed(map, 1_000 + REVEAL_TTL_MS);
    expect(map).toEqual({});
    expect(revealSecondsLeft(map, id, 99_999)).toBe(0);
  });

  it('hides one value without touching the others', () => {
    const other = revealKey('p1', 'OTHER');
    const map = withRevealed(withRevealed({}, id, 'a', 0), other, 'b', 0);
    expect(Object.keys(withoutRevealed(map, id))).toEqual([other]);
    expect(withoutRevealed(map, 'missing')).toBe(map);
  });
});

describe('preview rows', () => {
  const preview: EnvPreviewDto = {
    variables: [
      {
        key: 'PATH',
        value: '/bin',
        secret: false,
        required: false,
        source: { layer: 'host', label: 'process' },
      },
      {
        key: 'DB_PASS',
        value: '****',
        secret: true,
        required: true,
        source: { layer: 'profile', label: 'staging' },
      },
      {
        key: 'PORT',
        value: '80',
        secret: false,
        required: false,
        source: { layer: 'run', label: 'override' },
      },
    ],
    missingRequired: ['API_KEY'],
    warnings: [],
  };

  it('puts missing required keys first and names each winning layer in words', () => {
    const rows = previewRows(preview);
    expect(rows[0]).toMatchObject({ key: 'API_KEY', missing: true, layer: null });
    expect(rows.map((row) => row.sourceText)).toContain('Profile · staging');
    expect(rows.map((row) => row.sourceText)).toContain('Override khi chạy · override');
    expect(rows.find((row) => row.key === 'PATH')?.sourceText).toBe('Máy chủ (host) · process');
  });

  it('flags a resolved variable that is also listed as missing without duplicating it', () => {
    const rows = previewRows({ ...preview, missingRequired: ['PATH'] });
    expect(rows.filter((row) => row.key === 'PATH')).toHaveLength(1);
    expect(rows.find((row) => row.key === 'PATH')?.missing).toBe(true);
  });
});

describe('history snapshots', () => {
  it('masks every secret whatever the snapshot holds', () => {
    const rows = summarizeSnapshot({
      variables: [
        { key: 'A', value: 'plain', secret: false },
        { key: 'S', value: 'leaked?', secret: true, required: true },
        { nope: 1 },
      ],
    });
    expect(rows).toEqual([
      { key: 'A', display: 'plain', secret: false, required: false },
      { key: 'S', display: MASK, secret: true, required: true },
    ]);
    expect(summarizeSnapshot(null)).toEqual([]);
    expect(summarizeSnapshot({ variables: 'x' })).toEqual([]);
  });
});

describe('history reasons', () => {
  it('labels the reasons the backend really records', () => {
    expect(historyReasonLabel('profile.created')).toBe('Tạo profile');
    expect(historyReasonLabel('profile.updated')).toBe('Sửa thông tin');
    expect(historyReasonLabel('profile.deleted')).toBe('Xóa profile');
    expect(historyReasonLabel('variables.replaced')).toBe('Sửa biến');
    expect(historyReasonLabel('variable.set:API_KEY')).toBe('Đặt biến API_KEY');
    expect(historyReasonLabel('variable.removed:API_KEY')).toBe('Xóa biến API_KEY');
    expect(historyReasonLabel('variables')).toBe('Sửa biến');
    expect(historyReasonLabel('something.else')).toBe('something.else');
  });
});

describe('export and import', () => {
  it('builds a safe file name', () => {
    expect(exportFileName('Staging EU / prod', false)).toBe('staging-eu-prod.env-profile.json');
    expect(exportFileName('###', true)).toBe('profile.env-profile.with-secrets.json');
  });

  it('checks an export file before sending it', () => {
    const ok = {
      format: 'dwp-env-profile',
      version: 1,
      name: 'dev',
      kind: 'dev',
      description: '',
      envFiles: [],
      parentName: null,
      includesSecrets: false,
      variables: [],
    };
    expect(parseImportText(JSON.stringify(ok))).toMatchObject({ ok: true });
    expect(parseImportText('')).toMatchObject({ ok: false });
    expect(parseImportText('{oops')).toMatchObject({ ok: false });
    expect(parseImportText('[]')).toMatchObject({ ok: false });
    expect(parseImportText(JSON.stringify({ ...ok, format: 'other' }))).toMatchObject({
      ok: false,
    });
    expect(parseImportText(JSON.stringify({ ...ok, version: 2 }))).toMatchObject({ ok: false });
    expect(parseImportText(JSON.stringify({ ...ok, name: ' ' }))).toMatchObject({ ok: false });
    expect(parseImportText(JSON.stringify({ ...ok, variables: null }))).toMatchObject({
      ok: false,
    });
  });
});

describe('error mapping', () => {
  const failure = (
    status: number,
    code: ApiClientError['code'],
    details: Record<string, unknown>,
  ) => new ApiClientError(status, code, 'server says', details);

  it('maps domain codes to actionable text', () => {
    expect(
      describeEnvError(failure(409, 'CONFLICT', { errorCode: 'ENV_PROFILE_NAME_CONFLICT' })).title,
    ).toBe('Tên profile đã tồn tại');
    const cycle = describeEnvError(
      failure(409, 'CONFLICT', { errorCode: 'ENV_INHERITANCE_CYCLE', cycle: ['a', 'b', 'a'] }),
      (id) => id.toUpperCase(),
    );
    expect(cycle.description).toContain('A → B → A');
    expect(
      describeEnvError(failure(409, 'CONFLICT', { errorCode: 'ENV_SECRET_UNREADABLE' })).code,
    ).toBe('ENV_SECRET_UNREADABLE');
    expect(describeEnvError(failure(404, 'NOT_FOUND', {})).title).toBe('Không còn tồn tại');
    expect(describeEnvError(new Error('boom')).description).toBe('Nội dung từ máy chủ: boom');
  });

  it('describes a run refused for a missing required variable, not as a generic failure', () => {
    const text = describeRunError(
      failure(422, 'VALIDATION_FAILED', {
        errorCode: 'ENV_REQUIRED_MISSING',
        keys: ['API_KEY', 'DB'],
      }),
    );
    expect(text).toContain('API_KEY, DB');
    expect(text).toContain('Chưa có execution nào được tạo');
    expect(describeRunError(new Error('plain'))).toBe('Nội dung từ máy chủ: plain');
    expect(describeRunError(failure(500, 'INTERNAL_ERROR', {}))).toBe(
      'Nội dung từ máy chủ: server says',
    );
  });
});

describe('turning a stored secret into a plain variable', () => {
  const stored = [
    variable({ key: 'TOKEN', value: null, secret: true }),
    variable({ key: 'PLAIN' }),
  ];
  const [secretRow, plainRow] = rowsFromVariables(stored) as [VarRow, VarRow];

  it('is blocked until a new value was typed', () => {
    expect(secretToggleBlockReason(secretRow)).toBe(secretToggleHint());
    expect(secretToggleBlockReason({ ...secretRow, valueTouched: true, value: '' })).toBe(
      secretToggleHint(),
    );
    expect(secretToggleBlockReason({ ...secretRow, valueTouched: true, value: 'new' })).toBeNull();
    expect(secretToggleBlockReason(plainRow)).toBeNull();
    expect(secretToggleBlockReason({ ...newRow(9), secret: true })).toBeNull();
  });

  it('never builds secret:false without a value for a stored secret', () => {
    const forced = toReplaceRequest([{ ...secretRow, secret: false }]).variables[0];
    expect(forced).toEqual({ key: 'TOKEN', secret: true, required: false });
    expect('value' in (forced ?? {})).toBe(false);
    const emptied = toReplaceRequest([
      { ...secretRow, secret: false, valueTouched: true, value: '' },
    ]);
    expect(emptied.variables[0]?.secret).toBe(true);
  });

  it('sends the new value with secret:false once one was typed', () => {
    const row = { ...secretRow, secret: false, valueTouched: true, value: 'visible' };
    expect(hasNewValue(row)).toBe(true);
    expect(isDeclassified(row)).toBe(true);
    expect(toReplaceRequest([row]).variables[0]).toEqual({
      key: 'TOKEN',
      secret: false,
      required: false,
      value: 'visible',
    });
  });

  it('still lets a plain variable become a secret with its value', () => {
    expect(toReplaceRequest([{ ...plainRow, secret: true }]).variables[0]).toEqual({
      key: 'PLAIN',
      secret: true,
      required: false,
      value: 'v',
    });
  });
});

describe('save impact', () => {
  const baseline = rowsFromVariables([
    variable({ key: 'A' }),
    variable({ key: 'S1', value: null, secret: true }),
    variable({ key: 'S2', value: null, secret: true }),
  ]);

  it('is empty for edits that destroy nothing', () => {
    const rows = baseline.map((row) => (row.key === 'A' ? { ...row, value: 'changed' } : row));
    expect(needsSaveConfirmation(saveImpact(baseline, rows))).toBe(false);
    expect(saveImpactLines(saveImpact(baseline, rows))).toEqual([]);
  });

  it('counts removed variables and removed secrets', () => {
    const impact = saveImpact(baseline, [baseline[0] as VarRow]);
    expect(impact).toMatchObject({ removed: 2, removedSecrets: 2 });
    expect(saveImpactLines(impact)[0]).toBe('Lưu sẽ xóa vĩnh viễn 2 biến (2 secret).');
    expect(needsSaveConfirmation(impact)).toBe(true);
  });

  it('flags overwritten secrets and declassified ones separately', () => {
    const rows = baseline.map((row) => {
      if (row.key === 'S1') return { ...row, valueTouched: true, value: 'new' };
      if (row.key === 'S2') return { ...row, secret: false, valueTouched: true, value: 'open' };
      return row;
    });
    const impact = saveImpact(baseline, rows);
    expect(impact).toEqual({
      removed: 0,
      removedSecrets: 0,
      overwrittenSecrets: 1,
      declassified: 1,
    });
    const text = saveImpactLines(impact).join(' ');
    expect(text).toContain('ghi đè');
    expect(text).toContain('không còn che và không ghi audit');
  });

  it('does not count a brand-new row as removed', () => {
    expect(saveImpact(baseline, [...baseline, { ...newRow(9), key: 'N' }]).removed).toBe(0);
  });
});
