import { afterEach, describe, expect, it } from 'vitest';
import { setLanguagePreference } from '../../src/i18n';
import {
  branchSyncLabel,
  describeRepoCode,
  describeRepoState,
  pullModeLabels,
  repoKindLabels,
  validateRefName,
  validateRepoPath,
} from '../../src/screens/repositories/repo-model';

afterEach(() => {
  setLanguagePreference('vi');
});

describe('repo-model wording follows the language', () => {
  it('keeps the Vietnamese wording and switches to English', () => {
    expect(validateRefName('', 'branch')).toEqual({ ok: false, reason: 'Nhập tên nhánh.' });
    expect(repoKindLabels.plain).toBe('Không phải git');
    setLanguagePreference('en');
    expect(validateRefName('', 'branch')).toEqual({
      ok: false,
      reason: 'Enter the branch name.',
    });
    expect(validateRepoPath('')).toEqual({ ok: false, reason: 'Enter the folder path.' });
    expect(repoKindLabels.plain).toBe('Not a git repository');
    expect(pullModeLabels['ff-only']).toMatch(/^Fast-forward only/);
  });

  it('describes a registry code by its own keys, in both languages', () => {
    expect(describeRepoCode('AUTH_FAILED', 'x', 'denied').title).toBe('Remote từ chối xác thực');
    setLanguagePreference('en');
    const failure = describeRepoCode('AUTH_FAILED', 'x', 'denied');
    expect(failure.title).toBe('The remote rejected the authentication');
    expect(failure.hint).toContain('ssh key');
    expect(failure.stderr).toBe('denied');
    expect(describeRepoCode('NOPE', 'raw').description).toBe('Message from the server: raw');
  });

  it('pluralises the branch sync sentence and the in-progress state', () => {
    setLanguagePreference('en');
    expect(branchSyncLabel({ upstream: 'origin/main', ahead: 1, behind: 2, gone: false })).toBe(
      '1 ahead, 2 behind relative to origin/main',
    );
    expect(
      describeRepoState({ state: 'merging', conflicted: true, step: 1, total: 3 })?.title,
    ).toContain('merge');
  });
});
