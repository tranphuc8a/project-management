import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Input, Popover, Radio, Select, Space, Switch, Typography } from 'antd';
import {
  ArrowLeftOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  FilterOutlined,
  InfoCircleOutlined,
  LayoutOutlined,
  MenuFoldOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { getGraph, gitAdvancedKeys, listBranches } from '../../../api/git-advanced';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  useContainerSize,
  useDwpTheme,
} from '../../../design-system';
import { useT } from '../../../i18n';
import { describeGitError } from '../git-model';
import { GitFailureAlert } from '../GitFailureAlert';
import { PaneToggle } from '../panes/PaneToggle';
import { usePaneVisibility } from '../panes/pane-prefs';
import { SplitPanes } from '../panes/SplitPanes';
import { useDebouncedValue } from '../panes/useDebouncedValue';
import { ComparePanel } from './ComparePanel';
import { CommitActionsBar } from './CommitActionsBar';
import { CommitDiffPane, CommitInspector, pickFile, useCommitDetail } from './CommitPanes';
import { CommitGraph, GraphLegend } from './CommitGraph';
import { LockNotice, ResultNotice, useLockReason } from './AdvancedShared';
import { RepoStateBanner } from './RepoStateBanner';
import { useCommitActions, type ActionCommit } from './CommitActions';
import { useAdvancedAction } from './useAdvancedAction';
import {
  flattenPages,
  GRAPH_PAGE_SIZE,
  matchIndexes,
  maxLaneCount,
  stepMatch,
} from './graph-model';
import type { AdvancedTabProps } from './advanced-model';
import './advanced.css';

type View = { kind: 'commit' } | { kind: 'compare'; base: string; head: string };

/**
 * Container widths of the layouts (docs/design/10 §D4/§D6). The sidebar takes 204px, so the 1040px
 * of the 3-pane layout is what a 1280px window leaves (AC-10: 3 panes at 1280).
 */
export const HISTORY_WIDE = 1040;
export const HISTORY_MEDIUM = 900;

/**
 * Tab "Lịch sử": the commit list with its graph lanes, windowed and loaded page by page, then the
 * files the selected commit changed, then the diff of one file. Three panes at 1200px and up, two
 * (files above the diff) at 900, one with a Back button below that; every pane can be hidden.
 */
export function HistoryGraphTab({
  target,
  onOpenTab,
  embedded = false,
}: AdvancedTabProps & {
  /** Inside the Repository page the page strip already reports a merge in progress. */
  embedded?: boolean;
}) {
  const { mode } = useDwpTheme();
  const { t } = useT();
  const queryClient = useQueryClient();
  const actions = useAdvancedAction(target);
  const { reason: lockedReason } = useLockReason(target);
  const rootRef = useRef<HTMLDivElement>(null);
  const { width } = useContainerSize(rootRef);
  const layout: 'wide' | 'medium' | 'single' =
    width === 0 || width >= HISTORY_WIDE ? 'wide' : width >= HISTORY_MEDIUM ? 'medium' : 'single';
  const { isShown, setShown } = usePaneVisibility('history');
  const listShown = isShown('list');
  const filesShown = isShown('files');
  const diffShown = isShown('diff');
  const lanes = isShown('lanes');

  const [all, setAll] = useState(true);
  const [branches, setBranches] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [selectedSha, setSelectedSha] = useState<string | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [reveal, setReveal] = useState(0);
  const [compareSha, setCompareSha] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: 'commit' });
  const [stage, setStage] = useState<'list' | 'files' | 'diff'>('list');
  const [toolsOpen, setToolsOpen] = useState(false);

  const scope = useMemo(() => ({ all, branches: all ? [] : branches }), [all, branches]);

  const branchList = useQuery({
    queryKey: gitAdvancedKeys.branches(target),
    queryFn: () => listBranches(target),
  });
  const graph = useInfiniteQuery({
    queryKey: gitAdvancedKeys.graph(target, scope),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      getGraph(target, { ...scope, cursor: pageParam, limit: GRAPH_PAGE_SIZE, stats: true }),
    getNextPageParam: (last) => (last.hasMore && last.nextCursor ? last.nextCursor : undefined),
  });

  const pages = useMemo(() => graph.data?.pages ?? [], [graph.data]);
  const commits = useMemo(() => flattenPages(pages), [pages]);
  const laneCount = useMemo(() => maxLaneCount(pages, commits), [pages, commits]);
  const nextPageError = graph.isFetchNextPageError ? graph.error : null;
  const stale = pages.some((page) => page.stale);
  const matches = useMemo(() => matchIndexes(commits, search), [commits, search]);
  const matchShas = useMemo(
    () => new Set(matches.map((index) => commits[index]?.sha as string)),
    [matches, commits],
  );

  useEffect(() => {
    if (activeIndex >= commits.length && commits.length > 0) setActiveIndex(commits.length - 1);
  }, [activeIndex, commits.length]);

  // Arrow keys fire a selection per row: the detail follows once the cursor rests.
  const detailSha = useDebouncedValue(selectedSha, 120);
  const detail = useCommitDetail(target, detailSha);

  const openCompare = (base: string, head: string) => {
    setView({ kind: 'compare', base, head });
    setStage('files');
  };
  const commitActions = useCommitActions({
    target,
    actions,
    lockReason: lockedReason,
    compareSha,
    onCompareFrom: (commit: ActionCommit) => setCompareSha(commit.sha),
    onCompareWith: (commit: ActionCommit) => {
      if (compareSha) openCompare(compareSha, commit.sha);
    },
  });

  const select = (sha: string, open = false) => {
    setSelectedSha(sha);
    setPath(null);
    setView({ kind: 'commit' });
    if (open) setStage('files');
  };

  const reload = () => {
    void queryClient.resetQueries({ queryKey: gitAdvancedKeys.graph(target, scope) });
  };

  const jump = (direction: 1 | -1) => {
    const next = stepMatch(matches, activeIndex, direction);
    if (next === null) return;
    setActiveIndex(next);
    setReveal((value) => value + 1);
  };

  const fetchMore = () => {
    if (graph.hasNextPage && !graph.isFetchingNextPage && !graph.isFetchNextPageError) {
      void graph.fetchNextPage();
    }
  };

  const branchOptions = (branchList.data?.branches ?? []).map((branch) => ({
    value: branch.name,
    label: branch.kind === 'remote' ? `${branch.name} (remote)` : branch.name,
  }));

  const detailFiles = detail.data?.files ?? [];
  const currentPath = pickFile(detailFiles, path);
  const stepFile = (direction: 1 | -1) => {
    if (detailFiles.length === 0) return;
    const at = detailFiles.findIndex((file) => file.path === currentPath);
    const next = detailFiles[(at + direction + detailFiles.length) % detailFiles.length];
    if (next) setPath(next.path);
  };

  const searchField = (
    <Input.Search
      size="small"
      className="dwp-adv-search"
      aria-label={t('repo.history.searchLabel')}
      placeholder={t('repo.history.searchPlaceholder')}
      allowClear
      value={search}
      onChange={(event) => setSearch(event.target.value)}
      onSearch={() => jump(1)}
    />
  );
  const refControls = (
    <>
      <Checkbox checked={all} onChange={(event) => setAll(event.target.checked)}>
        {t('repo.history.allRefs')}
      </Checkbox>
      <Select
        mode="multiple"
        allowClear
        size="small"
        className="dwp-adv-branch-select"
        aria-label={t('repo.history.onlyBranches')}
        placeholder={all ? t('repo.history.showingAll') : t('repo.history.onlyHead')}
        disabled={all}
        value={branches}
        options={branchOptions}
        onChange={setBranches}
        maxTagCount="responsive"
      />
    </>
  );
  const otherControls = (
    <>
      <Space.Compact size="small">
        <Button size="small" disabled={matches.length === 0} onClick={() => jump(-1)}>
          {t('repo.history.prev')}
        </Button>
        <Button size="small" disabled={matches.length === 0} onClick={() => jump(1)}>
          {t('repo.history.next')}
        </Button>
      </Space.Compact>
      <Button
        size="small"
        icon={<ReloadOutlined aria-hidden="true" />}
        onClick={reload}
        loading={graph.isFetching && !graph.isPending}
      >
        {t('repo.history.reload')}
      </Button>
      <Button size="small" onClick={() => openCompare(compareSha ?? '', selectedSha ?? 'HEAD')}>
        {t('repo.history.compare')}
      </Button>
      <Switch
        size="small"
        checked={lanes}
        aria-label={t('repo.history.lanes')}
        checkedChildren={t('repo.history.lanesShort')}
        unCheckedChildren={t('repo.history.lanesShort')}
        onChange={(value) => setShown('lanes', value)}
      />
      <Popover
        trigger="click"
        placement="bottomRight"
        title={t('repo.history.legend')}
        content={<GraphLegend commits={commits} mode={mode} />}
      >
        <Button
          size="small"
          type="text"
          icon={<InfoCircleOutlined aria-hidden="true" />}
          aria-label={t('repo.history.legend')}
        />
      </Popover>
    </>
  );
  const toolbar =
    layout === 'single' ? (
      // One slim row on a phone; the rest opens on demand so the list keeps the height.
      <div
        className="dwp-history-toolbar-single"
        role="group"
        aria-label={t('repo.history.filters')}
      >
        <div className="dwp-adv-toolbar dwp-history-toolbar">
          {searchField}
          <Button
            size="small"
            icon={<FilterOutlined aria-hidden="true" />}
            aria-expanded={toolsOpen}
            onClick={() => setToolsOpen((open) => !open)}
          >
            {t('repo.history.filtersButton')}
          </Button>
        </div>
        {toolsOpen ? (
          <div className="dwp-adv-toolbar dwp-history-toolbar">
            {refControls}
            {otherControls}
          </div>
        ) : null}
      </div>
    ) : (
      <div
        className="dwp-adv-toolbar dwp-history-toolbar"
        role="group"
        aria-label={t('repo.history.filters')}
      >
        {refControls}
        {searchField}
        {otherControls}
        {layout !== 'single' ? (
          <span className="dwp-pane-toggles" role="group" aria-label={t('repo.panes.group')}>
            <PaneToggle
              label={t('repo.panes.hideList')}
              pressed={listShown}
              icon={<MenuFoldOutlined aria-hidden="true" />}
              disabled={listShown && !filesShown && !diffShown}
              onToggle={() => setShown('list', !listShown)}
            />
            <PaneToggle
              label={t('repo.panes.hideFiles')}
              pressed={filesShown}
              icon={<LayoutOutlined aria-hidden="true" />}
              disabled={filesShown && !listShown && !diffShown}
              onToggle={() => setShown('files', !filesShown)}
            />
            <PaneToggle
              label={diffShown ? t('repo.panes.hideDiff') : t('repo.panes.showDiff')}
              pressed={diffShown}
              icon={<LayoutOutlined aria-hidden="true" rotate={90} />}
              disabled={diffShown && !listShown && !filesShown}
              onToggle={() => setShown('diff', !diffShown)}
            />
          </span>
        ) : null}
      </div>
    );

  const listNode = (
    <div className="dwp-history-list">
      {graph.isPending ? (
        <LoadingState label={t('repo.history.loading')} />
      ) : graph.isError ? (
        <ErrorState
          title={t('repo.history.error')}
          description={describeGitError(graph.error).description}
          onRetry={() => void graph.refetch()}
        />
      ) : commits.length === 0 ? (
        <EmptyState
          compact
          title={t('repo.history.empty.title')}
          description={t('repo.history.empty.description')}
        />
      ) : (
        <>
          <CommitGraph
            commits={commits}
            laneCount={laneCount}
            selectedSha={selectedSha}
            compareSha={compareSha}
            matches={matchShas}
            activeIndex={activeIndex}
            onActiveChange={setActiveIndex}
            revealToken={reveal}
            showLanes={lanes}
            onNearEnd={fetchMore}
            onSelect={(commit) => select(commit.sha, true)}
          />
          <div className="dwp-history-foot">
            <Typography.Text type="secondary" role="status">
              {graph.hasNextPage
                ? t('repo.history.loaded', { n: commits.length })
                : t('repo.history.loadedAll', { n: commits.length })}
              {search.trim()
                ? ` · ${
                    matches.length === 0
                      ? t('repo.history.noMatch', { n: commits.length })
                      : t('repo.history.matches', { m: matches.length, n: commits.length })
                  }`
                : ''}
            </Typography.Text>
            {graph.hasNextPage ? (
              <Button
                size="small"
                loading={graph.isFetchingNextPage}
                onClick={() => void graph.fetchNextPage()}
              >
                {t('repo.history.loadMore')}
              </Button>
            ) : null}
            {nextPageError ? (
              <Typography.Text type="danger" role="alert">
                {t('repo.history.nextPageError', {
                  error: describeGitError(nextPageError).description,
                })}
              </Typography.Text>
            ) : null}
          </div>
        </>
      )}
    </div>
  );

  const noCommit = (
    <EmptyState
      compact
      title={t('repo.history.pick.title')}
      description={t('repo.history.pick.description')}
    />
  );
  const none = selectedSha === null ? noCommit : undefined;

  const inspector = (
    <CommitInspector
      detail={detail}
      path={path}
      onPath={(next) => {
        setPath(next);
        if (layout === 'single') setStage('diff');
      }}
      onSelectSha={select}
      empty={none}
      actions={(commitDetail) => (
        <CommitActionsBar
          trigger={commitActions.trigger(commitDetail)}
          compareSha={compareSha}
          detail={commitDetail}
          onCompare={() => compareSha && openCompare(compareSha, commitDetail.sha)}
        />
      )}
    />
  );

  const diffMaximised = layout !== 'single' && !listShown && !filesShown && diffShown;
  const diffNode = (
    <CommitDiffPane
      target={target}
      sha={detailSha}
      detail={detail}
      path={path}
      onStep={stepFile}
      empty={none === undefined ? undefined : <></>}
      toolbar={
        layout === 'single' ? (
          <Button
            size="small"
            icon={<ArrowLeftOutlined aria-hidden="true" />}
            onClick={() => setStage('files')}
          >
            {t('repo.history.backToFiles')}
          </Button>
        ) : (
          <PaneToggle
            label={diffMaximised ? t('repo.diff.restore') : t('repo.diff.maximize')}
            pressed={diffMaximised}
            icon={
              diffMaximised ? (
                <FullscreenExitOutlined aria-hidden="true" />
              ) : (
                <FullscreenOutlined aria-hidden="true" />
              )
            }
            onToggle={() => {
              const restore = diffMaximised;
              setShown('list', restore);
              setShown('files', restore);
            }}
          />
        )
      }
    />
  );

  const compareNode =
    view.kind === 'compare' ? (
      <div className="dwp-history-compare dwp-scroll">
        <Button
          size="small"
          icon={<ArrowLeftOutlined aria-hidden="true" />}
          onClick={() => {
            setView({ kind: 'commit' });
            if (layout === 'single') setStage('list');
          }}
        >
          {t('repo.history.backToCommit')}
        </Button>
        <ComparePanel
          key={`${view.base}..${view.head}`}
          target={target}
          initialBase={view.base}
          initialHead={view.head}
          onSelectSha={(sha) => select(sha, true)}
        />
      </div>
    ) : null;

  const body = () => {
    if (layout === 'single') {
      if (stage === 'list') return listNode;
      if (compareNode) return compareNode;
      return (
        <div className="dwp-history-single">
          <div className="dwp-history-single-head">
            <Button
              size="small"
              icon={<ArrowLeftOutlined aria-hidden="true" />}
              onClick={() => setStage('list')}
            >
              {t('repo.history.backToList')}
            </Button>
            <Radio.Group
              size="small"
              optionType="button"
              buttonStyle="solid"
              aria-label={t('repo.history.detailView')}
              value={stage}
              options={[
                { value: 'files', label: t('repo.history.tabFiles') },
                { value: 'diff', label: t('repo.history.tabDiff') },
              ]}
              onChange={(event) => setStage(event.target.value as 'files' | 'diff')}
            />
          </div>
          {stage === 'diff' ? diffNode : inspector}
        </div>
      );
    }
    if (compareNode) {
      return (
        <SplitPanes
          key="history-compare"
          storageKey="repo.history.compare"
          panes={[
            {
              id: 'list',
              label: t('repo.panes.list'),
              node: listNode,
              hidden: !listShown,
              min: 260,
              initial: 0.4,
            },
            { id: 'compare', label: t('repo.panes.compare'), node: compareNode, min: 320 },
          ]}
        />
      );
    }
    if (layout === 'wide') {
      return (
        <SplitPanes
          key="history-wide"
          storageKey="repo.history.wide"
          panes={[
            {
              id: 'list',
              label: t('repo.panes.list'),
              node: listNode,
              hidden: !listShown,
              min: 260,
              initial: 0.32,
            },
            {
              id: 'files',
              label: t('repo.panes.files'),
              node: inspector,
              hidden: !filesShown,
              min: 220,
              initial: 0.26,
            },
            {
              id: 'diff',
              label: t('repo.panes.diff'),
              node: diffNode,
              hidden: !diffShown,
              min: 280,
            },
          ]}
        />
      );
    }
    const detailPanes = (
      <SplitPanes
        key="history-medium-detail"
        storageKey="repo.history.medium.detail"
        orientation="vertical"
        panes={[
          {
            id: 'files',
            label: t('repo.panes.files'),
            node: inspector,
            hidden: !filesShown,
            min: 120,
            initial: 0.4,
          },
          { id: 'diff', label: t('repo.panes.diff'), node: diffNode, hidden: !diffShown, min: 160 },
        ]}
      />
    );
    if (!filesShown && !diffShown) return listNode;
    return (
      <SplitPanes
        key="history-medium"
        storageKey="repo.history.medium"
        panes={[
          {
            id: 'list',
            label: t('repo.panes.list'),
            node: listNode,
            hidden: !listShown,
            min: 260,
            initial: 0.38,
          },
          { id: 'detail', label: t('repo.panes.detail'), node: detailPanes, min: 320 },
        ]}
      />
    );
  };

  return (
    <div ref={rootRef} className="dwp-adv-tab dwp-history-tab">
      {embedded ? null : <RepoStateBanner target={target} {...(onOpenTab ? { onOpenTab } : {})} />}
      <LockNotice reason={lockedReason} />
      {actions.failure ? (
        <GitFailureAlert failure={actions.failure} onClose={actions.clear} />
      ) : null}
      <ResultNotice result={actions.result} onClose={actions.clear} />
      {toolbar}
      {stale ? (
        <div className="dwp-adv-block">
          <Typography.Text role="alert">{t('repo.history.stale')} </Typography.Text>
          <Button size="small" onClick={reload}>
            {t('repo.history.reloadFromStart')}
          </Button>
        </div>
      ) : null}
      <div className="dwp-history-body">{body()}</div>
      {commitActions.dialogs}
    </div>
  );
}
