// Advanced Git (docs/21-git-advanced-contract.md): commit graph, merge / rebase / cherry-pick /
// revert / reset, stash, reflog and conflict resolution. Every tab takes `{ target }` and works for
// both an independent repository and a project; `onOpenTab` is optional (used to jump to Conflicts).
//
// `repositoryTabs` is what the repository view loads lazily (see `../advanced-tabs.ts`).
import { createElement } from 'react';
import type { AdvancedRepositoryTab } from '../advanced-tabs';
import { ConflictsTab } from './ConflictsTab';
import { HistoryGraphTab } from './HistoryGraphTab';
import { OperationsTab } from './OperationsTab';
import { ReflogTab } from './ReflogTab';
import { StashTab } from './StashTab';
import type { AdvancedTabKey } from './advanced-model';

export { HistoryGraphTab } from './HistoryGraphTab';
export { OperationsTab } from './OperationsTab';
export { StashTab } from './StashTab';
export { ReflogTab } from './ReflogTab';
export { ConflictsTab } from './ConflictsTab';
export { RepoStateBanner } from './RepoStateBanner';
export type { AdvancedTabKey, AdvancedTabProps } from './advanced-model';

export const repositoryTabs: AdvancedRepositoryTab[] = [
  {
    key: 'graph',
    label: 'Đồ thị',
    order: 40,
    render: ({ target, openTab }) =>
      createElement(HistoryGraphTab, { target, onOpenTab: (tab: AdvancedTabKey) => openTab(tab) }),
  },
  {
    key: 'operations',
    label: 'Thao tác',
    order: 50,
    render: ({ target, openTab }) =>
      createElement(OperationsTab, { target, onOpenTab: (tab: AdvancedTabKey) => openTab(tab) }),
  },
  {
    key: 'stash',
    label: 'Stash',
    order: 60,
    render: ({ target, openTab }) =>
      createElement(StashTab, { target, onOpenTab: (tab: AdvancedTabKey) => openTab(tab) }),
  },
  {
    key: 'reflog',
    label: 'Reflog',
    order: 70,
    render: ({ target, openTab }) =>
      createElement(ReflogTab, { target, onOpenTab: (tab: AdvancedTabKey) => openTab(tab) }),
  },
  {
    key: 'conflicts',
    label: 'Xung đột',
    order: 80,
    render: ({ target, openTab }) =>
      createElement(ConflictsTab, { target, onOpenTab: (tab: AdvancedTabKey) => openTab(tab) }),
  },
];

export default repositoryTabs;
