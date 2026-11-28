import { useEffect, useState, type ReactNode } from 'react';
import type { GitOperationRequest, GitRepoState, GitStatus, RepoDto } from '@dwp/contracts';
import type { GitTarget } from '../../api/git-target';
import type { GitActions } from './useGitAction';

/**
 * Extension point of the repository view. The advanced Git tabs (graph, merge, rebase -i, stash,
 * reflog, conflicts...) live in `./advanced`; they are loaded lazily and are simply absent while
 * that module does not exist or fails to load.
 *
 * `./advanced/index.ts(x)` exports `repositoryTabs: AdvancedRepositoryTab[]` (a default export of
 * the same array works too). `key: 'conflicts'` is the tab the "merge/rebase in progress" banner
 * links to.
 */
export type RepositoryTabContext = {
  target: GitTarget;
  repo: RepoDto;
  status: GitStatus;
  /** `null` until `GET .../state` answered (or when it failed). */
  repoState: GitRepoState | null;
  actions: GitActions;
  /** Starts the describe → confirm flow of a destructive operation. */
  onDestructive: (request: GitOperationRequest) => void;
  /** Switches the visible tab by key. */
  openTab: (key: string) => void;
};

export type AdvancedRepositoryTab = {
  key: string;
  label: ReactNode;
  /** Position among the built-in tabs: lower first (default: after them). */
  order?: number;
  render: (context: RepositoryTabContext) => ReactNode;
};

type AdvancedModule = {
  repositoryTabs?: AdvancedRepositoryTab[];
  default?: AdvancedRepositoryTab[];
};

// `import.meta.glob` is empty when the folder has no index, so a missing module never breaks the build.
const modules = import.meta.glob<AdvancedModule>('./advanced/index.{ts,tsx}');

/** Pure: the tab list a loaded module offers (invalid entries are dropped). */
export function pickAdvancedTabs(
  module: AdvancedModule | null | undefined,
): AdvancedRepositoryTab[] {
  const list = module?.repositoryTabs ?? module?.default;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  return list.filter((tab) => {
    if (!tab || typeof tab.key !== 'string' || typeof tab.render !== 'function') return false;
    if (seen.has(tab.key)) return false;
    seen.add(tab.key);
    return true;
  });
}

export async function loadAdvancedTabs(): Promise<AdvancedRepositoryTab[]> {
  const loaders = Object.values(modules);
  const first = loaders[0];
  if (!first) return [];
  try {
    return pickAdvancedTabs(await first());
  } catch {
    return [];
  }
}

let cached: Promise<AdvancedRepositoryTab[]> | null = null;

/** Advanced tabs, loaded once; `[]` while loading, when absent and when loading failed. */
export function useAdvancedTabs(): AdvancedRepositoryTab[] {
  const [tabs, setTabs] = useState<AdvancedRepositoryTab[]>([]);
  useEffect(() => {
    let live = true;
    cached ??= loadAdvancedTabs();
    void cached.then((loaded) => {
      if (live) setTabs(loaded);
    });
    return () => {
      live = false;
    };
  }, []);
  return tabs;
}

/** Built-in tabs first, then advanced ones by `order` (those without go last, in given order). */
export function mergeTabKeys<T extends { key: string; order?: number | undefined }>(
  builtin: readonly T[],
  advanced: readonly T[],
): T[] {
  const taken = new Set(builtin.map((tab) => tab.key));
  const extra = advanced.filter((tab) => !taken.has(tab.key));
  const merged: T[] = [...builtin];
  for (const tab of extra) {
    if (tab.order === undefined) {
      merged.push(tab);
      continue;
    }
    const at = merged.findIndex(
      (item) => (item.order ?? Number.POSITIVE_INFINITY) > (tab.order as number),
    );
    if (at === -1) merged.push(tab);
    else merged.splice(at, 0, tab);
  }
  return merged;
}
