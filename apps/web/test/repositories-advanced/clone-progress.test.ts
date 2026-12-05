import { describe, expect, it } from 'vitest';
import type { CloneJobDto } from '@dwp/contracts';
import { cloneProgressDetail } from '../../src/screens/repositories/repo-model';

function job(phase: string | null, percent: number | null, message: string | null): CloneJobDto {
  return {
    id: 'j',
    state: 'running',
    url: 'u',
    targetPath: '/t',
    branch: null,
    depth: null,
    progress: { phase, percent, message },
    startedAt: 0,
    finishedAt: null,
    error: null,
    repo: null,
    project: null,
    projectError: null,
  } as unknown as CloneJobDto;
}

describe('cloneProgressDetail', () => {
  it('drops a message that only repeats the label', () => {
    expect(cloneProgressDetail(job('Receiving objects', 70, 'Receiving objects: 70%'))).toBeNull();
    expect(cloneProgressDetail(job('Receiving objects', 70, 'Receiving objects:  70%'))).toBeNull();
    expect(cloneProgressDetail(job('Receiving objects', 70, 'Receiving objects'))).toBeNull();
    expect(cloneProgressDetail(job(null, null, null))).toBeNull();
  });

  it('keeps only what adds information', () => {
    expect(cloneProgressDetail(job('Receiving objects', 70, 'Receiving objects: 70% (7/10)'))).toBe(
      '(7/10)',
    );
    expect(cloneProgressDetail(job('Receiving objects', 70, 'remote: Counting objects'))).toBe(
      'remote: Counting objects',
    );
  });
});
