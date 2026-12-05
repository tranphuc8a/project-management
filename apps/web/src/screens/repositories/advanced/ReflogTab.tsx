import { useId, useState } from 'react';
import { Alert, Button, Input, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { getReflog, gitAdvancedKeys } from '../../../api/git-advanced';
import { EmptyState, ErrorState, LoadingState } from '../../../design-system';
import { useT } from '../../../i18n';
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
  const { t } = useT();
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
        title={t('adv.reflog.safetyTitle')}
        description={t('adv.reflog.safetyHint')}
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
          <label htmlFor={`${id}-ref`}>{t('adv.reflog.ref')}</label>
          <Input
            id={`${id}-ref`}
            value={refDraft}
            onChange={(event) => setRefDraft(event.target.value)}
          />
        </div>
        <Button htmlType="submit">{t('adv.reflog.view')}</Button>
      </form>

      {reflog.isPending ? (
        <LoadingState label={t('adv.reflog.loading')} />
      ) : reflog.isError ? (
        <ErrorState
          title={t('adv.reflog.error')}
          description={describeGitError(reflog.error).description}
          onRetry={() => void reflog.refetch()}
        />
      ) : reflog.data.entries.length === 0 ? (
        <EmptyState
          compact
          title={t('adv.reflog.empty')}
          description={t('adv.reflog.emptyHint', { ref: reflog.data.ref })}
        />
      ) : (
        <>
          <div
            role="table"
            aria-label={t('adv.reflog.tableAria', { ref: reflog.data.ref })}
            className="dwp-adv-reflog"
          >
            <div role="row" className="dwp-adv-reflog-row is-head">
              <span role="columnheader">{t('adv.reflog.colPosition')}</span>
              <span role="columnheader">{t('adv.reflog.colSha')}</span>
              <span role="columnheader">{t('adv.reflog.colKind')}</span>
              <span role="columnheader">{t('adv.reflog.colMessage')}</span>
              <span role="columnheader">{t('adv.reflog.colTime')}</span>
              <span role="columnheader">{t('adv.reflog.colActions')}</span>
            </div>
            {reflog.data.entries.map((entry) => (
              <div role="row" key={entry.selector} className="dwp-adv-reflog-row">
                <span
                  role="cell"
                  className="dwp-adv-cell-index"
                  data-label={t('adv.reflog.colPosition')}
                >
                  <code>{entry.selector}</code>
                </span>
                <span role="cell" data-label={t('adv.reflog.colSha')}>
                  <code>{entry.shortSha}</code>
                </span>
                <span role="cell" data-label={t('adv.reflog.colKind')}>
                  {reflogActionText(entry.action)}
                </span>
                <span
                  role="cell"
                  className="dwp-adv-subject"
                  data-label={t('adv.reflog.colMessage')}
                >
                  {entry.message}
                </span>
                <span role="cell" data-label={t('adv.reflog.colTime')}>
                  <time dateTime={entry.at}>{formatCommitTime(entry.at)}</time>
                </span>
                <span role="cell" data-label={t('adv.reflog.colActions')}>
                  {commitActions.trigger({ sha: entry.sha, shortSha: entry.shortSha, parents: [] })}
                </span>
              </div>
            ))}
          </div>
          <div className="dwp-git-more">
            <Typography.Text type="secondary" role="status">
              {t('adv.reflog.count', {
                n: reflog.data.entries.length,
                more: reflog.data.hasMore ? t('adv.reflog.more') : '',
              })}
              .
            </Typography.Text>
            {reflog.data.hasMore && limit < MAX ? (
              <Button
                loading={reflog.isFetching}
                onClick={() => setLimit((value) => Math.min(MAX, value + PAGE))}
              >
                {t('adv.reflog.loadMore')}
              </Button>
            ) : null}
          </div>
        </>
      )}
      {commitActions.dialogs}
    </div>
  );
}
