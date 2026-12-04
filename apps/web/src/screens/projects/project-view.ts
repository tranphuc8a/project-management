import type { ProjectListItemDto } from '@dwp/contracts';
import { translate } from '../../i18n';

export type SortKey = 'name' | 'updatedAt' | 'createdAt';
export type StatusFilter = 'all' | 'favorite' | 'pinned';
export type GroupBy = 'none' | 'language';

export type ProjectView = {
  search: string;
  language: string | null;
  tag: string | null;
  status: StatusFilter;
  sortKey: SortKey;
  sortDirection: 'asc' | 'desc';
  groupBy: GroupBy;
};

export type ProjectGroup = { key: string; label: string; projects: ProjectListItemDto[] };

export const defaultView: ProjectView = {
  search: '',
  language: null,
  tag: null,
  status: 'all',
  sortKey: 'name',
  sortDirection: 'asc',
  groupBy: 'none',
};

function matchesSearch(project: ProjectListItemDto, search: string): boolean {
  const needle = search.trim().toLowerCase();
  if (needle.length === 0) return true;
  return [
    project.name,
    project.path,
    project.description,
    project.language,
    project.framework,
    ...project.tags,
  ].some((value) => value?.toLowerCase().includes(needle));
}

function compare(left: ProjectListItemDto, right: ProjectListItemDto, view: ProjectView): number {
  // Pinned projects always lead within their group, whatever the chosen sort.
  if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
  const direction = view.sortDirection === 'asc' ? 1 : -1;
  if (view.sortKey === 'name') {
    return direction * left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
  }
  return direction * (left[view.sortKey] - right[view.sortKey]);
}

export function filterProjects(
  projects: readonly ProjectListItemDto[],
  view: ProjectView,
): ProjectListItemDto[] {
  return projects
    .filter((project) => matchesSearch(project, view.search))
    .filter((project) => view.language === null || project.language === view.language)
    .filter((project) => view.tag === null || project.tags.includes(view.tag))
    .filter((project) => view.status !== 'favorite' || project.favorite)
    .filter((project) => view.status !== 'pinned' || project.pinned)
    .sort((left, right) => compare(left, right, view));
}

export function groupProjects(projects: ProjectListItemDto[], groupBy: GroupBy): ProjectGroup[] {
  if (groupBy === 'none') return projects.length ? [{ key: 'all', label: '', projects }] : [];
  const unknownLanguage = translate('projects.view.unknownLanguage');
  const groups = new Map<string, ProjectListItemDto[]>();
  for (const project of projects) {
    const label = project.language ?? unknownLanguage;
    groups.set(label, [...(groups.get(label) ?? []), project]);
  }
  return [...groups.entries()]
    .sort(([left], [right]) =>
      left === unknownLanguage
        ? 1
        : right === unknownLanguage
          ? -1
          : left.localeCompare(right, undefined, { sensitivity: 'base' }),
    )
    .map(([label, items]) => ({ key: label, label, projects: items }));
}

export function facetValues(
  projects: readonly ProjectListItemDto[],
  pick: (project: ProjectListItemDto) => readonly (string | null)[],
): string[] {
  const values = new Set<string>();
  for (const project of projects) {
    for (const value of pick(project)) if (value) values.add(value);
  }
  return [...values].sort((left, right) =>
    left.localeCompare(right, undefined, { sensitivity: 'base' }),
  );
}

export function hasActiveFilters(view: ProjectView): boolean {
  return (
    view.search.trim().length > 0 ||
    view.language !== null ||
    view.tag !== null ||
    view.status !== 'all'
  );
}
