import { describe, expect, it } from 'vitest';
import type { ProjectListItemDto } from '@dwp/contracts';
import {
  defaultView,
  facetValues,
  filterProjects,
  groupProjects,
  hasActiveFilters,
} from '../../src/screens/projects/project-view';

function project(overrides: Partial<ProjectListItemDto> & { name: string }): ProjectListItemDto {
  return {
    id: overrides.name,
    description: '',
    path: `/work/${overrides.name}`,
    projectType: null,
    language: null,
    framework: null,
    workingDirectory: '.',
    defaultPort: null,
    tags: [],
    favorite: false,
    pinned: false,
    archived: false,
    createdAt: 1,
    updatedAt: 1,
    actions: [],
    ...overrides,
  };
}

const alpha = project({ name: 'alpha', language: 'TypeScript', tags: ['web'], updatedAt: 5 });
const beta = project({ name: 'Beta', language: 'Python', favorite: true, updatedAt: 9 });
const gamma = project({ name: 'gamma', language: null, pinned: true, updatedAt: 2 });
const all = [alpha, beta, gamma];

describe('project view', () => {
  it('searches name, path, tags and framework case-insensitively', () => {
    expect(filterProjects(all, { ...defaultView, search: 'BETA' })).toEqual([beta]);
    expect(filterProjects(all, { ...defaultView, search: '/work/alp' })).toEqual([alpha]);
    expect(filterProjects(all, { ...defaultView, search: 'web' })).toEqual([alpha]);
  });

  it('filters by language, tag and favorite/pinned status', () => {
    expect(filterProjects(all, { ...defaultView, language: 'Python' })).toEqual([beta]);
    expect(filterProjects(all, { ...defaultView, tag: 'web' })).toEqual([alpha]);
    expect(filterProjects(all, { ...defaultView, status: 'favorite' })).toEqual([beta]);
    expect(filterProjects(all, { ...defaultView, status: 'pinned' })).toEqual([gamma]);
  });

  it('sorts by the chosen key and keeps pinned projects first', () => {
    expect(filterProjects(all, defaultView).map((item) => item.name)).toEqual([
      'gamma',
      'alpha',
      'Beta',
    ]);
    expect(
      filterProjects(all, { ...defaultView, sortKey: 'updatedAt', sortDirection: 'desc' }).map(
        (item) => item.name,
      ),
    ).toEqual(['gamma', 'Beta', 'alpha']);
  });

  it('groups by language with unknown languages last', () => {
    const groups = groupProjects(filterProjects(all, defaultView), 'language');
    expect(groups.map((group) => group.label)).toEqual([
      'Python',
      'TypeScript',
      'Chưa rõ ngôn ngữ',
    ]);
    expect(groupProjects([], 'language')).toEqual([]);
    expect(groupProjects([alpha], 'none')).toHaveLength(1);
  });

  it('derives facet values and active-filter state', () => {
    expect(facetValues(all, (item) => [item.language])).toEqual(['Python', 'TypeScript']);
    expect(facetValues(all, (item) => item.tags)).toEqual(['web']);
    expect(hasActiveFilters(defaultView)).toBe(false);
    expect(hasActiveFilters({ ...defaultView, search: ' x ' })).toBe(true);
  });
});
