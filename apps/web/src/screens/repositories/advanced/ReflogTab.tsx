import { useId, useState } from 'react';
import { Alert, Button, Input, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { getReflog, gitAdvancedKeys } from '../../../api/git-advanced';
import { EmptyState, ErrorState, LoadingState } from '../../../design-system';
import { describeGitError, formatCommitTime } from '../git-model';
import { GitFailureAlert } from '../GitFailureAlert';
import { LockNotice, ResultNotice, useLockReason } from './AdvancedShared';
import { useCommitActions } from './CommitActions';
import { RepoStateBanner } from './RepoStateBanner';
import { useAdvancedAction } from './useAdvancedAction';
import { reflogActionText, type AdvancedTabProps } from './advanced-model';
import './advanced.css';

const PAGE = 100;
const MAX = 500;

/**
 * The reflog is git's safety net: every place HEAD (or a branch) has been, including commits that
 * left a branch through reset, amend or rebase. From here a lost commit can be rescued by
 * checkout, a new branch or tag at its sha, or a reset back to it (destructive, confirmed).
 */
export function ReflogTab({ target, onOpenTab }: AdvancedTabProps) {
  const id = useId();
  const actions = useAdvancedAction(target);
  const { reason } = useLockReason(target);
  const [refDraft, setRefDraft] = useState('HEAD');
  const [ref, setRef] = useState('HEAD');
  const [limit, setLimit] = useState(PAGE);
  const reflog = useQuery({
    queryKey: gitAdvancedKeys.reflog(target, ref, limit),
    queryFn: () => getReflog(target, limit, ref),
    placeholderData: (previous) => previous,
  });
  const commitActions = useCommitActions({
    target,
    actions,
    lockReason: reason,
    compareSha: null,
    onCompareFrom: () => undefined,
    onCompareWith: () => undefined,
    profile: 'reflog',
  });

  return (
    <div className="dwp-adv-tab">
      <RepoStateBanner target={target} {...(onOpenTab ? { onOpenTab } : {})} />
      <LockNotice reason={reason} />
      <Alert
        type="info"
        showIcon
        title="Reflog là lưới an toàn của Git"
        description="Sau reset, amend hoặc rebase, commit cũ không còn trên nhánh nhưng vẫn nằm ở đây một thời gian. Để cứu: tạo nhánh tại mã đó (an toàn nhất), hoặc checkout / reset về đó."
      />
      {actions.failure ? (
        <GitFailureAlert failure={actions.failure} onClose={actions.clear} />
      ) : null}
      <ResultNotice result={actions.result} onClose={actions.clear} />
      <form
        className="dwp-adv-inline"
        onSubmit={(event) => {
          event.preventDefault();
          setLimit(PAGE);
          setRef(refDraft.trim() || 'HEAD');
        }}
      >
        <div className="dwp-adv-field">
          <label htmlFor={`${id}-ref`}>Ref</label>
          <Input
            id={`${id}-ref`}
            value={refDraft}
            onChange={(event) => setRefDraft(event.target.value)}
          />
        </div>
        <Button htmlType="submit">Xem reflog</Button>
      </form>

      {reflog.isPending ? (
        <LoadingState label="Đang tải reflog" />
      ) : reflog.isError ? (
        <ErrorState
          title="Không tải được reflog"
          description={describeGitError(reflog.error).description}
          onRetry={() => void reflog.refetch()}
        />
      ) : reflog.data.entries.length === 0 ? (
        <EmptyState
          compact
          title="Reflog trống"
          description={`Chưa có bản ghi nào cho ${reflog.data.ref}.`}
        />
      ) : (
        <>
          <div role="table" aria-label={`Reflog của ${reflog.data.ref}`} className="dwp-adv-reflog">
            <div role="row" className="dwp-adv-reflog-row is-head">
              <span role="columnheader">Vị trí</span>
              <span role="columnheader">Mã</span>
              <span role="columnheader">Loại</span>
              <span role="columnheader">Nội dung</span>
              <span role="columnheader">Thời gian</span>
              <span role="columnheader">Hành động</span>
            </div>
            {reflog.data.entries.map((entry) => (
              <div role="row" key={entry.selector} className="dwp-adv-reflog-row">
                <span role="cell" className="dwp-adv-cell-index" data-label="Vị trí">
                  <code>{entry.selector}</code>
                </span>
                <span role="cell" data-label="Mã">
                  <code>{entry.shortSha}</code>
                </span>
                <span role="cell" data-label="Loại">
                  {reflogActionText(entry.action)}
                </span>
                <span role="cell" className="dwp-adv-subject" data-label="Nội dung">
                  {entry.message}
                </span>
                <span role="cell" data-label="Thời gian">
                  <time dateTime={entry.at}>{formatCommitTime(entry.at)}</time>
                </span>
                <span role="cell" data-label="Hành động">
                  {commitActions.trigger({ sha: entry.sha, shortSha: entry.shortSha, parents: [] })}
                </span>
              </div>
            ))}
          </div>
          <div className="dwp-git-more">
            <Typography.Text type="secondary" role="status">
              {reflog.data.entries.length} bản ghi{reflog.data.hasMore ? ' (còn nữa)' : ''}.
            </Typography.Text>
            {reflog.data.hasMore && limit < MAX ? (
              <Button
                loading={reflog.isFetching}
                onClick={() => setLimit((value) => Math.min(MAX, value + PAGE))}
              >
                Tải thêm bản ghi
              </Button>
            ) : null}
          </div>
        </>
      )}
      {commitActions.dialogs}
    </div>
  );
}
