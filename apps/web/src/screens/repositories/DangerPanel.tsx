import { useState } from 'react';
import { Alert, Button, Input, Select, Typography } from 'antd';
import type { GitOperationRequest, GitStatus } from '@dwp/contracts';
import { useQuery } from '@tanstack/react-query';
import { useT } from '../../i18n';
import { gitKeys, listGitBranches, listGitRemotes, type GitOwner } from '../../api/git';
import { groupStatus } from './git-model';
import { localBranchNames } from './repo-model';
import './repositories.css';

/**
 * Operations that destroy work or rewrite history. Every button only *starts* the confirmation
 * flow: it describes the exact files/commits affected and asks for an explicit confirmation.
 */
export function DangerPanel({
  target,
  status,
  disabled,
  onDestructive,
}: {
  target: GitOwner;
  status: GitStatus;
  disabled: boolean;
  onDestructive: (request: GitOperationRequest) => void;
}) {
  const { t } = useT();
  const [resetRef, setResetRef] = useState('HEAD');
  const [rebaseOnto, setRebaseOnto] = useState<string | null>(null);
  // A force push always names its remote and branch: nothing is chosen for the user.
  const [forceRemote, setForceRemote] = useState<string | null>(null);
  const [forceBranch, setForceBranch] = useState<string | null>(null);
  const branches = useQuery({
    queryKey: gitKeys.branches(target),
    queryFn: () => listGitBranches(target),
  });
  const remotes = useQuery({
    queryKey: gitKeys.remotes(target),
    queryFn: () => listGitRemotes(target),
  });
  const grouped = groupStatus(status);
  const discardable = [...grouped.unstaged].map((entry) => entry.path);
  const others = (branches.data?.branches ?? []).filter(
    (branch) => branch.kind === 'local' && !branch.current,
  );

  return (
    <div className="dwp-git-tab">
      <Alert
        type="warning"
        showIcon
        title={t('git.danger.title')}
        description={t('git.danger.intro')}
      />
      <ul className="dwp-git-danger-list" aria-label={t('git.danger.title')}>
        <li className="dwp-git-danger">
          <div>
            <strong>{t('git.danger.discard.title')}</strong>
            <Typography.Text type="secondary" className="dwp-git-danger-note">
              {t('git.danger.discard.note', { n: discardable.length })}
            </Typography.Text>
          </div>
          <Button
            danger
            disabled={disabled || discardable.length === 0}
            onClick={() => onDestructive({ operation: 'discardChanges', paths: discardable })}
          >
            {t('git.danger.discard.button')}
          </Button>
        </li>
        <li className="dwp-git-danger">
          <div>
            <strong>{t('git.danger.clean.title')}</strong>
            <Typography.Text type="secondary" className="dwp-git-danger-note">
              {t('git.danger.clean.note', { n: grouped.untracked.length })}
            </Typography.Text>
          </div>
          <Button
            danger
            disabled={disabled || grouped.untracked.length === 0}
            onClick={() => onDestructive({ operation: 'cleanUntracked' })}
          >
            {t('git.danger.clean.button')}
          </Button>
        </li>
        <li className="dwp-git-danger">
          <div>
            <label htmlFor="git-reset-ref">
              <strong>{t('git.danger.reset.label')}</strong>
            </label>
            <Input
              id="git-reset-ref"
              value={resetRef}
              spellCheck={false}
              onChange={(event) => setResetRef(event.target.value)}
            />
          </div>
          <Button
            danger
            disabled={disabled || resetRef.trim() === ''}
            onClick={() => onDestructive({ operation: 'resetHard', ref: resetRef.trim() })}
          >
            {t('git.danger.reset.button')}
          </Button>
        </li>
        <li className="dwp-git-danger">
          <div>
            <label htmlFor="git-rebase-onto">
              <strong>{t('git.danger.rebase.label')}</strong>
            </label>
            <Select
              id="git-rebase-onto"
              className="dwp-git-select"
              placeholder={t('git.danger.chooseBranch')}
              value={rebaseOnto}
              options={others.map((branch) => ({ value: branch.name, label: branch.name }))}
              onChange={(value: string) => setRebaseOnto(value)}
            />
          </div>
          <Button
            danger
            disabled={disabled || rebaseOnto === null}
            onClick={() => rebaseOnto && onDestructive({ operation: 'rebase', onto: rebaseOnto })}
          >
            {t('git.danger.rebase.button')}
          </Button>
        </li>
        <li className="dwp-git-danger">
          <div>
            <strong>{t('git.danger.force.title')}</strong>
            <Typography.Text type="secondary" className="dwp-git-danger-note">
              {t('git.danger.force.note')}
            </Typography.Text>
            <div className="dwp-project-form-row">
              <Select
                id="git-force-remote"
                className="dwp-git-select"
                aria-label={t('git.danger.force.remoteAria')}
                placeholder={t('git.danger.chooseRemote')}
                value={forceRemote}
                options={(remotes.data ?? []).map((remote) => ({
                  value: remote.name,
                  label: remote.name,
                }))}
                onChange={(value: string) => setForceRemote(value)}
              />
              <Select
                id="git-force-branch"
                className="dwp-git-select"
                aria-label={t('git.danger.force.branchAria')}
                placeholder={t('git.danger.chooseBranch')}
                value={forceBranch}
                options={localBranchNames(branches.data?.branches ?? []).map((name) => ({
                  value: name,
                  label: name,
                }))}
                onChange={(value: string) => setForceBranch(value)}
              />
            </div>
          </div>
          <Button
            danger
            disabled={disabled || forceRemote === null || forceBranch === null}
            onClick={() =>
              forceRemote &&
              forceBranch &&
              onDestructive({ operation: 'forcePush', remote: forceRemote, branch: forceBranch })
            }
          >
            {t('git.danger.force.button')}
          </Button>
        </li>
      </ul>
    </div>
  );
}
