import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReloadOutlined } from '@ant-design/icons';
import { App as AntdApp, Button, Drawer } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { RepoDto } from '@dwp/contracts';
import { getGitStatus, gitKeys } from '../../api/git';
import { getRepoState, gitAdvancedKeys } from '../../api/git-advanced';
import { refreshRepo, repoKeys } from '../../api/repos';
import { EmptyState, ErrorState, LoadingState, TabStrip } from '../../design-system';
import { useT } from '../../i18n';
import { noteLocationReplaced } from '../../shell/navigation';
import { ConflictsTab } from './advanced/ConflictsTab';
import { HistoryGraphTab } from './advanced/HistoryGraphTab';
import { StashTab } from './advanced/StashTab';
import { useDestructiveFlow } from './DestructiveDialog';
import { ChangesTab } from './ChangesTab';
import { GitFailureAlert, GitFailureDetails } from './GitFailureAlert';
import { RepoBar, type RepoBarManage } from './RepoBar';
import { AdvancedTab, BranchesTab, FlowBody } from './RepoSections';
import { RepoStrip, type RepoNotice } from './RepoStrip';
import { SyncPanel } from './SyncPanel';
import { describeGitError } from './git-model';
import { describeRepoState, repoTarget } from './repo-model';
import {
  defaultSection,
  effectiveRepoTab,
  repoLocationSearch,
  resolveRepoLocation,
  visibleRepoTabs,
  type RepoLocation,
  type RepoTabKey,
} from './repo-tabs-model';
import { useGitAction } from './useGitAction';
import './repositories.css';
import '../projects/projects.css';
import '../processes/processes.css';

function locationFromUrl(): RepoLocation {
  return resolveRepoLocation(window.location.search);
}

function writeLocation(next: Pick<RepoLocation, 'tab' | 'section'>): void {
  const url = new URL(window.location.href);
  const search = repoLocationSearch(next, url.search);
  window.history.replaceState(window.history.state, '', `${url.pathname}${search}`);
  noteLocationReplaced();
}

/**
 * The selected tab and section, kept in `?tab=` / `?section=` so a link opens the same place and a
 * reload keeps it. Old keys (`graph`, `remotes`, `tags`, `operations`, `reflog`, `danger`, `sync`)
 * still resolve to their new home.
 */
function useRepoLocation() {
  const [location, setLocation] = useState<RepoLocation>(locationFromUrl);
  useEffect(() => {
    const onPop = () => setLocation(locationFromUrl());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  /** Accepts a tab key or one of the old keys. */
  const open = useCallback((key: string, section?: string) => {
    const next = resolveRepoLocation(
      `?tab=${encodeURIComponent(key)}${section ? `&section=${section}` : ''}`,
    );
    setLocation({ ...next, sync: false });
    writeLocation(next);
  }, []);
  const setSection = useCallback((tab: RepoTabKey, section: string) => {
    const next: RepoLocation = { tab, section, sync: false };
    setLocation(next);
    writeLocation(next);
  }, []);
  return { location, open, setSection };
}

/** Everything about one repository's Git state. Mount it with `key={repo.id}`. */
export function RepositoryView({ repo, manage }: { repo: RepoDto; manage: RepoBarManage }) {
  const { t } = useT();
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const target = useMemo(() => repoTarget(repo.id), [repo.id]);
  const status = useQuery({
    queryKey: gitKeys.status(target),
    queryFn: () => getGitStatus(target),
  });
  const state = useQuery({
    queryKey: gitAdvancedKeys.state(target),
    queryFn: () => getRepoState(target),
    enabled: status.isSuccess,
    retry: false,
  });
  const actions = useGitAction(target);
  const { location, open, setSection } = useRepoLocation();
  const [syncOpen, setSyncOpen] = useState(location.sync);
  const [outputOpen, setOutputOpen] = useState<string | null>(null);
  const flow = useDestructiveFlow(target, async (result) => {
    await actions.complete(result);
  });

  // A merge, pull, cherry-pick or rebase that starts producing conflicts opens the conflict tab
  // (once, when the count goes from none to some while this view is open; a repository that
  // already had conflicts when it was opened stays where the user put it).
  const conflictsNow = status.data ? status.data.conflicts.length : null;
  const seenConflicts = useRef<number | null>(null);
  useEffect(() => {
    if (conflictsNow === null) return;
    const before = seenConflicts.current;
    seenConflicts.current = conflictsNow;
    if (before === 0 && conflictsNow > 0) {
      open('conflicts');
      setSyncOpen(false);
      void message.warning(`Có ${conflictsNow} file xung đột: đã mở tab Xung đột để giải quyết.`);
    }
  }, [conflictsNow, open, message]);

  // A finished operation is a toast; its output (fetch / push messages) is one click away.
  const { result, clear } = actions;
  useEffect(() => {
    if (!result) return;
    const output = result.output;
    void message.success({
      content: (
        <span>
          {result.summary || t('repo.toast.done')}
          {output ? (
            <Button size="small" type="link" onClick={() => setOutputOpen(output)}>
              {t('repo.toast.viewOutput')}
            </Button>
          ) : null}
        </span>
      ),
    });
    clear();
  }, [result, clear, message, t]);

  if (status.isPending) {
    return (
      <>
        <RepoBar repo={repo} manage={manage} />
        <LoadingState label={t('repo.state.loading')} />
      </>
    );
  }
  if (status.isError) {
    const failure = describeGitError(status.error);
    return (
      <FlowBody>
        <RepoBar repo={repo} manage={manage} />
        {failure.kind === 'not_repository' ? (
          <EmptyState
            compact
            title={failure.title}
            description={failure.description}
            action={
              <Button
                icon={<ReloadOutlined aria-hidden="true" />}
                onClick={() =>
                  void refreshRepo(repo.id).then(async () => {
                    await queryClient.invalidateQueries({ queryKey: repoKeys.all });
                    await queryClient.invalidateQueries({ queryKey: gitKeys.target(target) });
                  })
                }
              >
                {t('repo.state.refresh')}
              </Button>
            }
          />
        ) : (
          <ErrorState
            title={t('repo.state.error')}
            description={failure.description}
            onRetry={() => void status.refetch()}
          />
        )}
      </FlowBody>
    );
  }

  const data = status.data;
  const repoState = state.data ?? null;
  const inProgress = describeRepoState(repoState);
  const conflictCount = data.conflicts.length;
  const shown = visibleRepoTabs({
    conflictCount,
    inProgress: inProgress !== null,
    requested: location.tab,
  });
  const active = effectiveRepoTab(location.tab, shown);
  const openConflicts = () => open('conflicts');

  const sectionOf = (tab: RepoTabKey) =>
    location.tab === tab && location.section ? location.section : (defaultSection(tab) ?? '');

  const context = { target, repoId: repo.id };

  const notices: RepoNotice[] = [];
  if (inProgress) {
    notices.push({
      key: 'state',
      type: 'warning',
      title: inProgress.title,
      summary: inProgress.description,
      action: (
        <Button size="small" onClick={openConflicts}>
          {inProgress.conflicted
            ? t('repo.notice.openConflicts')
            : t('repo.notice.openConflictsOrState')}
        </Button>
      ),
    });
  }
  // While the sync drawer is open it shows the failure itself (the strip is behind its mask).
  if (actions.failure && !syncOpen) {
    notices.push({
      key: 'failure',
      type:
        actions.failure.kind === 'dirty' ||
        actions.failure.kind === 'nothing_to_commit' ||
        actions.failure.kind === 'conflicts' ||
        actions.failure.kind === 'in_progress'
          ? 'warning'
          : 'error',
      title: actions.failure.title,
      summary: actions.failure.description,
      ...(actions.failure.files.length > 0 || actions.failure.stderr
        ? { details: <GitFailureDetails failure={actions.failure} /> }
        : {}),
      onClose: actions.clear,
    });
  }
  if (conflictCount > 0 && !inProgress) {
    notices.push({
      key: 'conflicts',
      type: 'warning',
      title: t('repo.notice.conflicts', { n: conflictCount }),
      summary: t('repo.notice.conflictsHint'),
      action: (
        <Button size="small" onClick={openConflicts}>
          {t('repo.notice.openConflicts')}
        </Button>
      ),
    });
  }

  const tabLabels: Record<RepoTabKey, string> = {
    changes: t('repo.tab.changes'),
    history: t('repo.tab.history'),
    branches: t('repo.tab.branches'),
    stash: t('repo.tab.stash'),
    conflicts: t('repo.tab.conflicts'),
    advanced: t('repo.tab.advanced'),
  };
  const changeTotal =
    data.staged.length + data.unstaged.length + data.untracked.length + conflictCount;

  const render = (tab: RepoTabKey) => {
    switch (tab) {
      case 'changes':
        return (
          <ChangesTab
            target={target}
            status={data}
            actions={actions}
            onDestructive={flow.start}
            onOpenConflicts={openConflicts}
          />
        );
      case 'history':
        return <HistoryGraphTab target={target} embedded onOpenTab={(key) => open(key)} />;
      case 'branches':
        return (
          <BranchesTab
            section={sectionOf('branches')}
            onSection={(section) => setSection('branches', section)}
            repoId={context.repoId}
            actions={actions}
            onDestructive={flow.start}
          />
        );
      case 'stash':
        return <StashTab target={target} onOpenTab={(key) => open(key)} />;
      case 'conflicts':
        return (
          <FlowBody>
            <ConflictsTab target={target} onOpenTab={(key) => open(key)} />
          </FlowBody>
        );
      case 'advanced':
        return (
          <AdvancedTab
            section={sectionOf('advanced')}
            onSection={(section) => setSection('advanced', section)}
            target={target}
            status={data}
            actions={actions}
            onDestructive={flow.start}
            openTab={(key) => open(key)}
          />
        );
    }
  };

  return (
    <div className="dwp-repo-view">
      <RepoBar
        repo={repo}
        manage={manage}
        git={{
          status: data,
          fetching: status.isFetching,
          onRefresh: () => void actions.refresh(),
          onSync: () => setSyncOpen(true),
          onOpenBranches: () => open('branches'),
        }}
      />
      <RepoStrip notices={notices} />
      <TabStrip
        className="dwp-repo-tabs"
        panelClassName="dwp-repo-tabpanel"
        idPrefix="repo-tab"
        label={t('repo.tabs.label', { name: repo.name })}
        active={active}
        onChange={(key) => open(key)}
        tabs={shown.map((key) => ({
          key,
          label: tabLabels[key],
          ...(key === 'changes' && changeTotal > 0
            ? { badge: <span aria-hidden="true">{changeTotal}</span> }
            : key === 'conflicts' && conflictCount > 0
              ? { badge: <span aria-hidden="true">{conflictCount}</span> }
              : {}),
          render: () => render(key),
        }))}
      />
      <Drawer
        title={t('repo.sync.title')}
        open={syncOpen}
        onClose={() => setSyncOpen(false)}
        size={480}
        rootClassName="dwp-repo-sync-drawer"
      >
        {actions.failure ? (
          <GitFailureAlert failure={actions.failure} onClose={actions.clear} />
        ) : null}
        <SyncPanel repoId={repo.id} status={data} actions={actions} onDestructive={flow.start} />
      </Drawer>
      <Drawer
        title={t('repo.output.title')}
        open={outputOpen !== null}
        onClose={() => setOutputOpen(null)}
        size={480}
      >
        <pre className="dwp-git-stderr dwp-git-output">{outputOpen}</pre>
      </Drawer>
      {flow.dialog}
    </div>
  );
}
