import { describe, expect, it } from 'vitest';
import type { WorkspaceImportReportDto } from '@dwp/contracts';
import {
  exportFileName,
  importIssueText,
  importWarningText,
  memberNameIn,
  pickerValue,
  readJsonFile,
  SKIP,
  withResolution,
} from '../../../../src/screens/workspaces/graph/portable/portable-model';
import {
  planSkipText,
  planWarningText,
  planWaves,
} from '../../../../src/screens/workspaces/graph/plan/plan-model';

const report: WorkspaceImportReportDto = {
  canApply: false,
  name: 'Stack',
  dependencyCount: 0,
  issues: [],
  warnings: [],
  members: [
    {
      key: 'n1',
      label: 'Cơ sở dữ liệu',
      project: { name: 'db', path: '/x' },
      match: 'matched',
      projectId: 'p1',
      candidates: [],
      actionName: 'Run',
      actionId: null,
      actionMissing: false,
      envOverrideKeys: [],
    },
    {
      key: 'n2',
      label: null,
      project: { name: 'api', path: '/y' },
      match: 'missing',
      projectId: null,
      candidates: [],
      actionName: null,
      actionId: null,
      actionMissing: false,
      envOverrideKeys: [],
    },
  ],
};

describe('exportFileName', () => {
  it('makes a safe, readable name', () => {
    expect(exportFileName('My Stack')).toBe('my-stack.dwp-workspace.json');
    expect(exportFileName('Hệ thống Đồng bộ')).toBe('he-thong-dong-bo.dwp-workspace.json');
    expect(exportFileName('  ../?? ')).toBe('workspace.dwp-workspace.json');
  });
});

describe('resolutions', () => {
  it('maps a picker value to a resolution and back', () => {
    let current = withResolution({}, 'n2', 'p9');
    expect(current).toEqual({ n2: { projectId: 'p9' } });
    expect(pickerValue(current, 'n2')).toBe('p9');
    current = withResolution(current, 'n2', SKIP);
    expect(current).toEqual({ n2: { skip: true } });
    expect(pickerValue(current, 'n2')).toBe(SKIP);
    expect(withResolution(current, 'n2', undefined)).toEqual({});
    expect(pickerValue({}, 'n2')).toBeUndefined();
  });
  it('does not change the object it was given', () => {
    const original = Object.freeze({ n1: { skip: true as const } });
    expect(withResolution(original, 'n2', 'p1')).toEqual({
      n1: { skip: true },
      n2: { projectId: 'p1' },
    });
    expect(original).toEqual({ n1: { skip: true } });
  });
});

describe('import sentences', () => {
  const nameOf = memberNameIn(report);
  it('names nodes by label, then project, then key', () => {
    expect(nameOf('n1')).toBe('Cơ sở dữ liệu');
    expect(nameOf('n2')).toBe('api');
    expect(nameOf('zz')).toBe('zz');
  });
  it('writes every issue and warning code (no key is left raw)', () => {
    for (const code of [
      'unsupported_version',
      'duplicate_key',
      'unknown_key',
      'self_dependency',
      'duplicate_dependency',
      'cycle',
      'project_missing',
      'project_ambiguous',
      'resolution_invalid',
      'name_conflict',
      'no_members',
    ] as const) {
      const text = importIssueText(
        {
          code,
          key: 'n2',
          dependsOnKey: 'n1',
          cycle: ['n1', 'n2', 'n1'],
          name: 'Stack',
          version: 9,
        },
        nameOf,
      );
      expect(text, code).not.toMatch(/wsdag\.portable|\{/);
      expect(text.length).toBeGreaterThan(5);
    }
    for (const code of [
      'action_missing',
      'env_overrides_dropped',
      'member_skipped',
      'project_matched_by_name',
    ] as const) {
      const text = importWarningText({ code, key: 'n2', params: { n: 2 } }, nameOf, () => 'Run');
      expect(text, code).not.toMatch(/wsdag\.portable|\{/);
    }
    expect(importIssueText({ code: 'cycle', cycle: ['n1', 'n2', 'n1'] }, nameOf)).toContain(
      'Cơ sở dữ liệu → api → Cơ sở dữ liệu',
    );
  });
});

describe('readJsonFile', () => {
  it('parses JSON and refuses bad or oversized files', async () => {
    expect(await readJsonFile(new File(['{"a":1}'], 'a.json'))).toEqual({ a: 1 });
    expect(await readJsonFile(new File(['{ nope'], 'a.json'))).toBeNull();
    expect(
      await readJsonFile(new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'big.json')),
    ).toBeNull();
  });
});

describe('plan sentences', () => {
  it('words every skip reason and plan warning, and orders waves by the plan', () => {
    for (const reason of ['disabled', 'no_action', 'on_failure_only', 'out_of_scope'] as const) {
      expect(planSkipText(reason)).not.toMatch(/wsdag\.plan/);
    }
    const nameOf = (id: string) => `[${id}]`;
    expect(planWarningText({ code: 'nothing_to_run' }, nameOf)).not.toMatch(/wsdag\.plan/);
    expect(
      planWarningText(
        { code: 'out_of_scope_dependency', memberId: 'a', dependsOnMemberId: 'b' },
        nameOf,
      ),
    ).toContain('[b]');
    expect(planWarningText({ code: 'no_action', memberId: 'a' }, nameOf)).toContain('[a]');
    const waves = planWaves({
      workspaceId: 'w',
      operation: 'start',
      graphRevision: 1,
      steps: [
        { memberId: 'a', layer: 0, waveEstimate: 0, estimatedMs: null, maxAttempts: 1 },
        { memberId: 'b', layer: 1, waveEstimate: 1, estimatedMs: 5, maxAttempts: 1 },
      ],
      waves: [['a'], ['b']],
      skipped: [],
      warnings: [],
      criticalPath: [],
      estimatedMs: null,
      unknownEstimates: 1,
      maxConcurrency: null,
      failurePolicy: 'continue',
    });
    expect(waves.map((wave) => wave.map((step) => step.memberId))).toEqual([['a'], ['b']]);
  });
});
