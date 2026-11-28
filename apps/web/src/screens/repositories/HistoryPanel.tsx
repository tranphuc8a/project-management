import { Button, Tag, Typography } from 'antd';
import { useInfiniteQuery } from '@tanstack/react-query';
import { getGitHistory, gitKeys, type GitOwner } from '../../api/git';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { describeGitError, formatCommitTime } from './git-model';
import './repositories.css';

const PAGE = 50;

/** Commit history, newest first, loaded a page at a time. */
export function HistoryPanel({ target }: { target: GitOwner }) {
  const history = useInfiniteQuery({
    queryKey: gitKeys.history(target),
    initialPageParam: 0,
    queryFn: ({ pageParam }) => getGitHistory(target, PAGE, pageParam),
    getNextPageParam: (last) => (last.hasMore ? last.offset + last.commits.length : undefined),
  });
  const commits = history.data?.pages.flatMap((page) => page.commits) ?? [];

  if (history.isPending) return <LoadingState label="Đang tải lịch sử commit" />;
  if (history.isError) {
    return (
      <ErrorState
        title="Không tải được lịch sử"
        description={describeGitError(history.error).description}
        onRetry={() => void history.refetch()}
      />
    );
  }
  if (commits.length === 0) {
    return (
      <EmptyState
        compact
        title="Chưa có commit nào"
        description="Repository này chưa có lịch sử. Commit đầu tiên sẽ xuất hiện ở đây."
      />
    );
  }
  return (
    <>
      <ol className="dwp-git-history" aria-label="Lịch sử commit">
        {commits.map((commit) => (
          <li key={commit.sha} className="dwp-git-commit">
            <div className="dwp-git-commit-head">
              <code>{commit.shortSha}</code>
              <strong className="dwp-git-subject">{commit.subject}</strong>
              {commit.refs.map((ref) => (
                <Tag key={ref}>{ref}</Tag>
              ))}
            </div>
            <Typography.Text type="secondary" className="dwp-git-commit-meta">
              {commit.authorName} · {formatCommitTime(commit.authoredAt)}
            </Typography.Text>
          </li>
        ))}
      </ol>
      {history.hasNextPage ? (
        <div className="dwp-git-more">
          <Typography.Text type="secondary">Đã tải {commits.length} commit.</Typography.Text>
          <Button loading={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>
            Tải thêm commit
          </Button>
        </div>
      ) : (
        <Typography.Text type="secondary">Đã tải toàn bộ {commits.length} commit.</Typography.Text>
      )}
    </>
  );
}
