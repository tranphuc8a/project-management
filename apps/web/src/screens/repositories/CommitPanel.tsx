import { useState } from 'react';
import { Button, Checkbox, Input, Popover, Typography } from 'antd';
import { DownOutlined, SettingOutlined, UpOutlined } from '@ant-design/icons';
import type { GitOperationRequest, GitStatus } from '@dwp/contracts';
import { commitGit, type GitCommitInput, type GitOwner } from '../../api/git';
import { useT } from '../../i18n';
import { commitCheck, subjectLength, SUBJECT_SOFT_LIMIT } from './git-model';
import { usePaneVisibility } from './panes/pane-prefs';
import type { GitActions } from './useGitAction';
import './repositories.css';

type Props = {
  target: GitOwner;
  status: GitStatus;
  actions: GitActions;
  onDestructive: (request: GitOperationRequest) => void;
};

/**
 * The commit dock at the bottom of the file list: one line to write the message and a button; the
 * three options (empty commit, Signed-off-by, amend) sit in a popover, and the whole dock folds
 * away. Amend rewrites history, so it goes through describe → confirm.
 */
export function CommitPanel({ target, status, actions, onDestructive }: Props) {
  const { t } = useT();
  const { isShown, setShown } = usePaneVisibility('changes');
  const open = isShown('commit');
  const [message, setMessage] = useState('');
  const [amend, setAmend] = useState(false);
  const [allowEmpty, setAllowEmpty] = useState(false);
  const [signoff, setSignoff] = useState(false);
  const check = commitCheck(status, message, { allowEmpty });
  const length = subjectLength(message);
  const blocked = amend
    ? status.branch.oid === null
      ? t('repo.commit.noCommitToAmend')
      : null
    : check.ok
      ? null
      : check.reason;
  const optionCount = [allowEmpty, signoff, amend].filter(Boolean).length;

  const submit = async () => {
    if (blocked) return;
    if (amend) {
      onDestructive(
        message.trim() ? { operation: 'amend', message: message.trim() } : { operation: 'amend' },
      );
      return;
    }
    // Flags are sent only when switched on: the server defaults them to false.
    const request: GitCommitInput = {
      message,
      amend: false,
      ...(allowEmpty ? { allowEmpty: true } : {}),
      ...(signoff ? { signoff: true } : {}),
    };
    const done = await actions.run('commit', () => commitGit(target, request));
    if (done) setMessage('');
  };

  const options = (
    <div className="dwp-git-options" role="group" aria-label={t('repo.commit.options')}>
      <Checkbox
        checked={allowEmpty}
        disabled={amend}
        onChange={(event) => setAllowEmpty(event.target.checked)}
      >
        {t('repo.commit.allowEmpty')}
      </Checkbox>
      <Checkbox
        checked={signoff}
        disabled={amend}
        onChange={(event) => setSignoff(event.target.checked)}
      >
        {t('repo.commit.signoff')}
      </Checkbox>
      <Checkbox checked={amend} onChange={(event) => setAmend(event.target.checked)}>
        {t('repo.commit.amend')}
      </Checkbox>
    </div>
  );

  return (
    <section className="dwp-commit-dock" aria-label={t('repo.commit.title')} data-open={open}>
      <div className="dwp-commit-head">
        <button
          type="button"
          className="dwp-commit-toggle"
          aria-expanded={open}
          onClick={() => setShown('commit', !open)}
        >
          {open ? <DownOutlined aria-hidden="true" /> : <UpOutlined aria-hidden="true" />}
          <span>{t('repo.commit.title')}</span>
        </button>
        {!open ? (
          <Typography.Text type="secondary">
            {t('repo.commit.staged', { n: status.staged.length })}
          </Typography.Text>
        ) : null}
      </div>
      {open ? (
        <div className="dwp-commit-body">
          <label htmlFor="git-commit-message" className="dwp-visually-hidden">
            {t('repo.commit.messageLabel')}
          </label>
          <Input.TextArea
            id="git-commit-message"
            autoSize={{ minRows: 1, maxRows: 6 }}
            value={message}
            placeholder={amend ? t('repo.commit.placeholderAmend') : t('repo.commit.placeholder')}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') void submit();
            }}
            aria-describedby={blocked ? 'git-commit-reason' : 'git-commit-hint'}
          />
          <div className="dwp-commit-row">
            <Typography.Text
              type="secondary"
              id={blocked ? 'git-commit-reason' : 'git-commit-hint'}
              className="dwp-commit-hint"
              {...(blocked ? { title: blocked } : {})}
            >
              {blocked ??
                (length > SUBJECT_SOFT_LIMIT
                  ? t('repo.commit.hintLong', { n: length, max: SUBJECT_SOFT_LIMIT })
                  : t('repo.commit.hint', { n: length, max: SUBJECT_SOFT_LIMIT }))}
            </Typography.Text>
            <Popover
              trigger="click"
              placement="topRight"
              content={options}
              title={t('repo.commit.options')}
            >
              {/* No Tooltip here: it would sit on top of the popover this button opens. */}
              <Button
                size="small"
                icon={<SettingOutlined aria-hidden="true" />}
                title={t('repo.commit.options')}
                aria-label={t('repo.commit.optionsAria', { n: optionCount })}
              />
            </Popover>
            <Button
              size="small"
              type="primary"
              danger={amend}
              disabled={blocked !== null || actions.busy}
              loading={actions.pending === 'commit'}
              aria-describedby={blocked ? 'git-commit-reason' : undefined}
              onClick={() => void submit()}
            >
              {amend
                ? t('repo.commit.amendButton')
                : t('repo.commit.button', { n: status.staged.length })}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
