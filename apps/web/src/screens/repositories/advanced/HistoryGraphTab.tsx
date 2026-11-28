import { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Input, Select, Space, Typography } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { getGraph, gitAdvancedKeys, listBranches } from '../../../api/git-advanced';
import { EmptyState, ErrorState, LoadingState, useDwpTheme } from '../../../design-system';
import { describeGitError } from '../git-model';
import { GitFailureAlert } from '../GitFailureAlert';
import { ComparePanel } from './ComparePanel';
import { CommitActionsBar } from './CommitActionsBar';
import { CommitDetailPanel } from './CommitDetailPanel';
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
 * Commit history as a graph: SVG lanes from the server's lane data, ref chips, search, a branch
 * filter, paging with a cursor that keeps lanes continuous, a commit detail panel with the files
 * changed and their diff, comparison of two commits/refs, and a menu of actions on any commit.
 */
export function HistoryGraphTab({ target, onOpenTab }: AdvancedTabProps) {
  const { mode } = useDwpTheme();
  const queryClient = useQueryClient();
  const actions = useAdvancedAction(target);
  const { reason: lockedReason } = useLockReason(target);

  const [all, setAll] = useState(true);
  const [branches, setBranches] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [selectedSha, setSelectedSha] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [reveal, setReveal] = useState(0);
  const [compareSha, setCompareSha] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: 'commit' });

  const scope = useMemo(() => ({ all, branches: all ? [] : branches }), [all, branches]);

  const branchList = useQuery({
    queryKey: gitAdvancedKeys.branches(target),
    queryFn: () => listBranches(target),
  });
  const graph = useInfiniteQuery({
    queryKey: gitAdvancedKeys.graph(target, scope),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      getGraph(target, { ...scope, cursor: pageParam, limit: GRAPH_PAGE_SIZE }),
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

  const openCompare = (base: string, head: string) => setView({ kind: 'compare', base, head });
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

  const select = (sha: string) => {
    setSelectedSha(sha);
    setView({ kind: 'commit' });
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

  const branchOptions = (branchList.data?.branches ?? []).map((branch) => ({
    value: branch.name,
    label: branch.kind === 'remote' ? `${branch.name} (remote)` : branch.name,
  }));

  return (
    <div className="dwp-adv-tab">
      <RepoStateBanner target={target} {...(onOpenTab ? { onOpenTab } : {})} />
      <LockNotice reason={lockedReason} />
      {actions.failure ? (
        <GitFailureAlert failure={actions.failure} onClose={actions.clear} />
      ) : null}
      <ResultNotice result={actions.result} onClose={actions.clear} />

      <div className="dwp-adv-toolbar" role="group" aria-label="Bộ lọc đồ thị">
        <Checkbox checked={all} onChange={(event) => setAll(event.target.checked)}>
          Tất cả nhánh, tag và remote
        </Checkbox>
        <Select
          mode="multiple"
          allowClear
          className="dwp-adv-branch-select"
          aria-label="Chỉ các nhánh"
          placeholder={all ? 'Đang hiển thị mọi nhánh' : 'Chỉ nhánh hiện tại (HEAD)'}
          disabled={all}
          value={branches}
          options={branchOptions}
          onChange={setBranches}
          maxTagCount="responsive"
        />
        <Input.Search
          className="dwp-adv-search"
          aria-label="Tìm commit theo nội dung, tác giả hoặc sha"
          placeholder="Tìm subject, tác giả, sha…"
          allowClear
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onSearch={() => jump(1)}
        />
        <Space.Compact>
          <Button disabled={matches.length === 0} onClick={() => jump(-1)}>
            Trước
          </Button>
          <Button disabled={matches.length === 0} onClick={() => jump(1)}>
            Sau
          </Button>
        </Space.Compact>
        <Button
          icon={<ReloadOutlined />}
          onClick={reload}
          loading={graph.isFetching && !graph.isPending}
        >
          Tải lại
        </Button>
        <Button onClick={() => openCompare(compareSha ?? '', selectedSha ?? 'HEAD')}>
          So sánh ref…
        </Button>
      </div>
      {search.trim() ? (
        <Typography.Text type="secondary" role="status">
          {matches.length === 0
            ? `Không có commit nào khớp trong ${commits.length} commit đã tải.`
            : `${matches.length} commit khớp trong ${commits.length} commit đã tải.`}
          {graph.hasNextPage ? ' Tải thêm commit để tìm tiếp.' : ''}
        </Typography.Text>
      ) : null}

      {stale ? (
        <div className="dwp-adv-block">
          <Typography.Text role="alert">
            Nhánh hoặc tag đã thay đổi kể từ khi tải trang đầu, nên đồ thị có thể không khớp.{' '}
          </Typography.Text>
          <Button size="small" onClick={reload}>
            Tải lại từ đầu
          </Button>
        </div>
      ) : null}

      <div className="dwp-adv-split">
        <div className="dwp-adv-left">
          {graph.isPending ? (
            <LoadingState label="Đang tải đồ thị commit" />
          ) : graph.isError ? (
            <ErrorState
              title="Không tải được đồ thị commit"
              description={describeGitError(graph.error).description}
              onRetry={() => void graph.refetch()}
            />
          ) : commits.length === 0 ? (
            <EmptyState
              compact
              title="Chưa có commit nào"
              description="Repository chưa có lịch sử. Commit đầu tiên sẽ xuất hiện ở đây."
            />
          ) : (
            <>
              <GraphLegend commits={commits} mode={mode} />
              <CommitGraph
                commits={commits}
                laneCount={laneCount}
                selectedSha={selectedSha}
                compareSha={compareSha}
                matches={matchShas}
                activeIndex={activeIndex}
                onActiveChange={setActiveIndex}
                revealToken={reveal}
                onSelect={(commit) => select(commit.sha)}
              />
              <div className="dwp-git-more">
                <Typography.Text type="secondary" role="status">
                  {graph.hasNextPage
                    ? `Đã tải ${commits.length} commit.`
                    : `Đã tải toàn bộ ${commits.length} commit.`}
                </Typography.Text>
                {graph.hasNextPage ? (
                  <Button
                    loading={graph.isFetchingNextPage}
                    onClick={() => void graph.fetchNextPage()}
                  >
                    Tải thêm commit
                  </Button>
                ) : null}
              </div>
              {nextPageError ? (
                <Typography.Text type="danger" role="alert">
                  Không tải được trang kế tiếp: {describeGitError(nextPageError).description}
                </Typography.Text>
              ) : null}
              <Typography.Text type="secondary" className="dwp-adv-hint">
                Dùng mũi tên lên/xuống để di chuyển giữa các commit, Home/End về đầu/cuối,
                PageUp/PageDown nhảy 10 commit, Enter để mở chi tiết.
              </Typography.Text>
            </>
          )}
        </div>
        <div className="dwp-adv-right">
          {view.kind === 'compare' ? (
            <>
              <Button size="small" onClick={() => setView({ kind: 'commit' })}>
                Quay lại chi tiết commit
              </Button>
              <ComparePanel
                key={`${view.base}..${view.head}`}
                target={target}
                initialBase={view.base}
                initialHead={view.head}
                onSelectSha={select}
              />
            </>
          ) : selectedSha ? (
            <CommitDetailPanel
              key={selectedSha}
              target={target}
              sha={selectedSha}
              onSelectSha={select}
              actions={(detail) => (
                <CommitActionsBar
                  trigger={commitActions.trigger(detail)}
                  compareSha={compareSha}
                  detail={detail}
                  onCompare={() => compareSha && openCompare(compareSha, detail.sha)}
                />
              )}
            />
          ) : (
            <EmptyState
              compact
              title="Chọn một commit"
              description="Chọn một commit ở đồ thị để xem thông tin, file thay đổi và diff."
            />
          )}
        </div>
      </div>
      {commitActions.dialogs}
    </div>
  );
}
