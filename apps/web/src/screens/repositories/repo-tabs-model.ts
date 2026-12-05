// Pure model of the Repository tabs (docs/design/10 §D2): 13 old tabs became 6, and the old
// `?tab=` values keep opening the right tab and section. No React, no DOM.

export const REPO_TABS = [
  'changes',
  'history',
  'branches',
  'stash',
  'conflicts',
  'advanced',
] as const;
export type RepoTabKey = (typeof REPO_TABS)[number];

export const DEFAULT_REPO_TAB: RepoTabKey = 'changes';

/** Sections inside the tabs that hold several panels. */
export const BRANCH_SECTIONS = ['branch', 'remote', 'tag'] as const;
export const ADVANCED_SECTIONS = ['operations', 'reflog', 'danger'] as const;
export type BranchSection = (typeof BRANCH_SECTIONS)[number];
export type AdvancedSection = (typeof ADVANCED_SECTIONS)[number];

export const DEFAULT_SECTIONS = { branches: 'branch', advanced: 'operations' } as const;

export type RepoLocation = {
  tab: RepoTabKey;
  /** Section of `branches` / `advanced`; `null` elsewhere. */
  section: string | null;
  /** The old `?tab=sync` link: the Sync drawer opens over the default tab. */
  sync: boolean;
};

const SECTIONS: Partial<Record<RepoTabKey, readonly string[]>> = {
  branches: BRANCH_SECTIONS,
  advanced: ADVANCED_SECTIONS,
};

/** Old tab keys → where they live now. */
const ALIASES: Record<string, { tab: RepoTabKey; section?: string; sync?: boolean }> = {
  graph: { tab: 'history' },
  remotes: { tab: 'branches', section: 'remote' },
  tags: { tab: 'branches', section: 'tag' },
  operations: { tab: 'advanced', section: 'operations' },
  reflog: { tab: 'advanced', section: 'reflog' },
  danger: { tab: 'advanced', section: 'danger' },
  sync: { tab: DEFAULT_REPO_TAB, sync: true },
};

function isTab(value: string): value is RepoTabKey {
  return (REPO_TABS as readonly string[]).includes(value);
}

export function defaultSection(tab: RepoTabKey): string | null {
  return tab === 'branches'
    ? DEFAULT_SECTIONS.branches
    : tab === 'advanced'
      ? DEFAULT_SECTIONS.advanced
      : null;
}

/** Reads `?tab=` and `?section=`; anything unknown opens the default tab. */
export function resolveRepoLocation(search: string): RepoLocation {
  const params = new URLSearchParams(search);
  const requested = params.get('tab') ?? DEFAULT_REPO_TAB;
  const section = params.get('section');
  const alias = ALIASES[requested];
  const tab: RepoTabKey = alias ? alias.tab : isTab(requested) ? requested : DEFAULT_REPO_TAB;
  const allowed = SECTIONS[tab];
  const wanted = alias?.section ?? section;
  const resolved =
    allowed === undefined
      ? null
      : wanted && allowed.includes(wanted)
        ? wanted
        : defaultSection(tab);
  return { tab, section: resolved, sync: alias?.sync === true };
}

/** The query string for a location (defaults are left out); other parameters are kept. */
export function repoLocationSearch(
  location: Pick<RepoLocation, 'tab' | 'section'>,
  current: string,
): string {
  const params = new URLSearchParams(current);
  params.delete('tab');
  params.delete('section');
  if (location.tab !== DEFAULT_REPO_TAB) params.set('tab', location.tab);
  if (location.section && location.section !== defaultSection(location.tab)) {
    params.set('section', location.section);
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

/**
 * Tabs shown: `conflicts` only while something needs it (conflicted files or a merge / rebase /
 * cherry-pick in progress), or when an old link asks for it explicitly.
 */
export function visibleRepoTabs(input: {
  conflictCount: number;
  inProgress: boolean;
  requested: RepoTabKey;
}): RepoTabKey[] {
  const showConflicts =
    input.conflictCount > 0 || input.inProgress || input.requested === 'conflicts';
  return REPO_TABS.filter((tab) => tab !== 'conflicts' || showConflicts);
}

/** The tab to select when the requested one is not shown. */
export function effectiveRepoTab(requested: RepoTabKey, shown: readonly RepoTabKey[]): RepoTabKey {
  return shown.includes(requested) ? requested : DEFAULT_REPO_TAB;
}
