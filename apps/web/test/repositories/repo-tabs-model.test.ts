import { describe, expect, it } from 'vitest';
import {
  effectiveRepoTab,
  repoLocationSearch,
  resolveRepoLocation,
  visibleRepoTabs,
} from '../../src/screens/repositories/repo-tabs-model';

describe('resolveRepoLocation', () => {
  it('opens the default tab without parameters and for unknown values', () => {
    expect(resolveRepoLocation('')).toEqual({ tab: 'changes', section: null, sync: false });
    expect(resolveRepoLocation('?tab=nonsense')).toEqual({
      tab: 'changes',
      section: null,
      sync: false,
    });
  });

  it('keeps the six tabs and defaults the section of the two that have sections', () => {
    expect(resolveRepoLocation('?tab=history').tab).toBe('history');
    expect(resolveRepoLocation('?tab=stash').tab).toBe('stash');
    expect(resolveRepoLocation('?tab=conflicts').tab).toBe('conflicts');
    expect(resolveRepoLocation('?tab=branches')).toEqual({
      tab: 'branches',
      section: 'branch',
      sync: false,
    });
    expect(resolveRepoLocation('?tab=advanced')).toEqual({
      tab: 'advanced',
      section: 'operations',
      sync: false,
    });
  });

  it('maps every old tab key to its new tab and section', () => {
    expect(resolveRepoLocation('?tab=graph')).toEqual({
      tab: 'history',
      section: null,
      sync: false,
    });
    expect(resolveRepoLocation('?tab=remotes')).toEqual({
      tab: 'branches',
      section: 'remote',
      sync: false,
    });
    expect(resolveRepoLocation('?tab=tags')).toEqual({
      tab: 'branches',
      section: 'tag',
      sync: false,
    });
    expect(resolveRepoLocation('?tab=operations')).toEqual({
      tab: 'advanced',
      section: 'operations',
      sync: false,
    });
    expect(resolveRepoLocation('?tab=reflog')).toEqual({
      tab: 'advanced',
      section: 'reflog',
      sync: false,
    });
    expect(resolveRepoLocation('?tab=danger')).toEqual({
      tab: 'advanced',
      section: 'danger',
      sync: false,
    });
  });

  it('the old sync link opens the drawer over the default tab', () => {
    expect(resolveRepoLocation('?tab=sync')).toEqual({ tab: 'changes', section: null, sync: true });
  });

  it('reads ?section= only where the tab has that section', () => {
    expect(resolveRepoLocation('?tab=branches&section=tag').section).toBe('tag');
    expect(resolveRepoLocation('?tab=branches&section=reflog').section).toBe('branch');
    expect(resolveRepoLocation('?tab=history&section=tag').section).toBeNull();
    expect(resolveRepoLocation('?tab=advanced&section=danger').section).toBe('danger');
  });
});

describe('repoLocationSearch', () => {
  it('leaves defaults out and keeps other parameters', () => {
    expect(repoLocationSearch({ tab: 'changes', section: null }, '')).toBe('');
    expect(repoLocationSearch({ tab: 'history', section: null }, '')).toBe('?tab=history');
    expect(repoLocationSearch({ tab: 'branches', section: 'branch' }, '?tab=history')).toBe(
      '?tab=branches',
    );
    expect(repoLocationSearch({ tab: 'branches', section: 'remote' }, '?tab=history&x=1')).toBe(
      '?x=1&tab=branches&section=remote',
    );
    expect(
      repoLocationSearch({ tab: 'changes', section: null }, '?tab=branches&section=tag&x=1'),
    ).toBe('?x=1');
  });

  it('round-trips through resolveRepoLocation', () => {
    for (const location of [
      { tab: 'advanced', section: 'danger' },
      { tab: 'branches', section: 'tag' },
      { tab: 'stash', section: null },
    ] as const) {
      const search = repoLocationSearch(location, '');
      expect(resolveRepoLocation(search)).toMatchObject(location);
    }
  });
});

describe('visibleRepoTabs', () => {
  it('shows Conflicts only while something needs it', () => {
    const base = { conflictCount: 0, inProgress: false, requested: 'changes' as const };
    expect(visibleRepoTabs(base)).toEqual(['changes', 'history', 'branches', 'stash', 'advanced']);
    expect(visibleRepoTabs({ ...base, conflictCount: 2 })).toContain('conflicts');
    expect(visibleRepoTabs({ ...base, inProgress: true })).toContain('conflicts');
    expect(visibleRepoTabs({ ...base, requested: 'conflicts' })).toContain('conflicts');
  });

  it('falls back to the default tab when the requested one is hidden', () => {
    expect(effectiveRepoTab('conflicts', ['changes', 'history'])).toBe('changes');
    expect(effectiveRepoTab('history', ['changes', 'history'])).toBe('history');
  });
});
