import { useState } from 'react';
import { Alert, App as AntdApp, Button, Typography } from 'antd';
import type { GitRepoState } from '@dwp/contracts';
import { abortGit, continueGit, skipGit } from '../../../api/git-advanced';
import type { GitTarget } from '../../../api/git-target';
import { useT } from '../../../i18n';
import { describeGitError } from '../git-model';
import { GitFailureAlert } from '../GitFailureAlert';
import {
  abortConsequences,
  nextStepText,
  skipConsequences,
  stateLabels,
  stateNouns,
  stepText,
  type AdvancedTabKey,
} from './advanced-model';
import { ConsequenceDialog, useRepoState } from './AdvancedShared';
import { useAdvancedAction } from './useAdvancedAction';
import { translateGitText, translateSideLabel } from '../git-consequences';
import './advanced.css';

type Pending = 'skip' | 'abort' | null;

/**
 * Shown while the repository is in the middle of merge / rebase / cherry-pick / revert: what it is
 * doing, the way out (Continue, Skip, Abort with stated consequences) and the conflict count.
 * Renders nothing when the repository is idle. Reusable by any tab.
 */
export function RepoStateBanner({
  target,
  onOpenTab,
}: {
  target: GitTarget;
  onOpenTab?: (tab: AdvancedTabKey) => void;
}) {
  const { t } = useT();
  const query = useRepoState(target);
  const actions = useAdvancedAction(target);
  const { message } = AntdApp.useApp();
  const [confirm, setConfirm] = useState<Pending>(null);

  if (query.isError) {
    return (
      <Alert
        type="warning"
        showIcon
        role="alert"
        title={t('adv.banner.readError')}
        description={describeGitError(query.error).description}
        action={<Button onClick={() => void query.refetch()}>{t('adv.banner.retry')}</Button>}
      />
    );
  }
  const state = query.data;
  if (!state || state.state === 'idle') return null;

  const noun = stateNouns[state.state];
  const step = stepText(state);

  const doContinue = async () => {
    const done = await actions.run('continue', () => continueGit(target));
    if (done) void message.success(translateGitText(done.summary));
  };
  const doSkip = async () => {
    setConfirm(null);
    const done = await actions.run('skip', () => skipGit(target));
    if (done) void message.success(translateGitText(done.summary));
  };
  const doAbort = async () => {
    setConfirm(null);
    const done = await actions.run('abort', () => abortGit(target));
    if (done) void message.success(translateGitText(done.summary));
  };

  const continueBlocked = !state.canContinue
    ? state.conflicted
      ? t('adv.banner.blockedConflicts')
      : t('adv.banner.blocked')
    : null;

  return (
    <section className="dwp-adv-banner" aria-label={t('adv.banner.region')} role="region">
      <Alert
        type="warning"
        showIcon
        title={t('adv.banner.title', {
          state: stateLabels[state.state],
          step: step ? ` (${step})` : '',
          interactive: state.interactive ? t('adv.banner.interactive') : '',
        })}
        description={<BannerBody state={state} />}
      />
      <div className="dwp-adv-actions">
        <Button
          type="primary"
          disabled={!state.canContinue || actions.busy}
          loading={actions.pending === 'continue'}
          onClick={() => void doContinue()}
        >
          {t('adv.banner.continue', { noun })}
        </Button>
        {state.canSkip ? (
          <Button disabled={actions.busy} onClick={() => setConfirm('skip')}>
            {t('adv.banner.skip')}
          </Button>
        ) : null}
        {state.canAbort ? (
          <Button danger disabled={actions.busy} onClick={() => setConfirm('abort')}>
            {t('adv.banner.abort', { noun })}
          </Button>
        ) : null}
        {onOpenTab && state.conflicted ? (
          <Button onClick={() => onOpenTab('conflicts')}>{t('adv.banner.openConflicts')}</Button>
        ) : null}
        {continueBlocked ? (
          <Typography.Text type="secondary" className="dwp-adv-hint">
            {continueBlocked}
          </Typography.Text>
        ) : null}
      </div>
      {actions.failure ? (
        <GitFailureAlert failure={actions.failure} onClose={actions.clear} />
      ) : null}
      <ConsequenceDialog
        open={confirm === 'abort'}
        title={t('adv.banner.abortTitle', { noun })}
        confirmLabel={t('adv.banner.abort', { noun })}
        consequences={abortConsequences(state)}
        onConfirm={() => void doAbort()}
        onCancel={() => setConfirm(null)}
      />
      <ConsequenceDialog
        open={confirm === 'skip'}
        title={t('adv.banner.skipTitle')}
        confirmLabel={t('adv.banner.skipConfirm')}
        consequences={skipConsequences(state)}
        onConfirm={() => void doSkip()}
        onCancel={() => setConfirm(null)}
      />
    </section>
  );
}

function BannerBody({ state }: { state: GitRepoState }) {
  const { t } = useT();
  return (
    <div className="dwp-adv-banner-body">
      <p className="dwp-adv-line">{nextStepText(state)}</p>
      <ul className="dwp-adv-facts" aria-label={t('adv.banner.details')}>
        {state.branch ? (
          <li>
            {t('adv.banner.branch')} <code>{state.branch}</code>
          </li>
        ) : null}
        {state.onto ? (
          <li>
            {t('adv.banner.onto')} <code>{state.onto}</code>
          </li>
        ) : null}
        {state.head ? (
          <li>
            {t('adv.banner.applying')} <code>{state.head.slice(0, 7)}</code>
          </li>
        ) : null}
        {state.conflicted ? <li>{t('adv.banner.stillConflicted')}</li> : null}
        <li>
          {t('adv.banner.sides', {
            ours: translateSideLabel(state.oursLabel),
            theirs: translateSideLabel(state.theirsLabel),
          })}
        </li>
      </ul>
    </div>
  );
}
