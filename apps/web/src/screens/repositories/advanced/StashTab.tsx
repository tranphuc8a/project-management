import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { App as AntdApp, Button, Checkbox, Input, Modal, Typography } from 'antd';
import { ArrowLeftOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import type { GitStashEntry } from '@dwp/contracts';
import {
  getStash,
  gitAdvancedKeys,
  listStashes,
  stashApplyGit,
  stashBranchGit,
  stashPopGit,
  stashPushGit,
} from '../../../api/git-advanced';
import { EmptyState, ErrorState, LoadingState, useContainerSize } from '../../../design-system';
import { useT } from '../../../i18n';
import { describeGitError, formatCommitTime } from '../git-model';
import { SplitPanes } from '../panes/SplitPanes';
import { GitFailureAlert } from '../GitFailureAlert';
import { CommitFilesList, PatchDiffPane, pickFile } from './CommitPanes';
import { LockNotice, ResultNotice, useLockReason } from './AdvancedShared';
import { RepoStateBanner } from './RepoStateBanner';
import { useAdvancedAction } from './useAdvancedAction';
import { useAdvancedDestructive } from './useDestructive';
import type { AdvancedTabProps } from './advanced-model';
import { translateGitText } from '../git-consequences';
import './advanced.css';

/** Below this container width the tab shows the list or the diff, one at a time. */
const STASH_SINGLE_BELOW = 900;

/**
 * Stash as master-detail: the stashes and the files of the selected one on the left (with its
 * Apply / Pop / branch / drop actions), the diff of the selected file filling the right. Creating a
 * stash is one compact row on top; dropping still goes through the describe -> token dialog.
 */
export function StashTab({ target, onOpenTab }: AdvancedTabProps) {
  const { t } = useT();
  const id = useId();
  const { message } = AntdApp.useApp();
  const rootRef = useRef<HTMLDivElement>(null);
  const { width } = useContainerSize(rootRef);
  const single = width > 0 && width < STASH_SINGLE_BELOW;
  const actions = useAdvancedAction(target);
  const destructive = useAdvancedDestructive(target, actions);
  const { reason } = useLockReason(target);
  const stashes = useQuery({
    queryKey: gitAdvancedKeys.stashes(target),
    queryFn: () => listStashes(target),
  });
  const [text, setText] = useState('');
  const [includeUntracked, setIncludeUntracked] = useState(false);
  const [keepIndex, setKeepIndex] = useState(false);
  const [selected, setSelected] = useState<GitStashEntry | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [stage, setStage] = useState<'list' | 'diff'>('list');
  const [branchFor, setBranchFor] = useState<GitStashEntry | null>(null);
  const [branchName, setBranchName] = useState('');

  const notify = async (label: string, fn: Parameters<typeof actions.run>[1]) => {
    const done = await actions.run(label, fn);
    if (done && done.repoState?.state !== 'rebasing' && done.repoState?.state !== 'merging') {
      void message.success(translateGitText(done.summary));
    }
    return done;
  };

  const create = async () => {
    const done = await notify('push', () =>
      stashPushGit(target, {
        includeUntracked,
        keepIndex,
        ...(text.trim() ? { message: text.trim() } : {}),
      }),
    );
    if (done) setText('');
  };

  const list = stashes.data ?? [];
  // The first stash is open until the user picks another: a pane with nothing in it is a waste.
  const current =
    (selected &&
      list.find((entry) => entry.index === selected.index && entry.sha === selected.sha)) ||
    list[0] ||
    null;
  const detail = useQuery({
    queryKey: current
      ? gitAdvancedKeys.stash(target, current.index, current.sha)
      : ['stash', 'none'],
    queryFn: () => getStash(target, (current as GitStashEntry).index),
    enabled: current !== null,
  });
  const data = detail.data ?? null;
  const selectedPath = data ? pickFile(data.files, path) : null;

  const pick = (entry: GitStashEntry) => {
    setSelected(entry);
    setPath(null);
  };
  const onListKey = (event: KeyboardEvent<HTMLUListElement>) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0 || !current) return;
    const at = list.findIndex((entry) => entry.index === current.index);
    const next = list[at + step];
    if (!next) return;
    event.preventDefault();
    pick(next);
    event.currentTarget
      .querySelector<HTMLElement>(`[data-stash="${next.index}"] .dwp-stash-select`)
      ?.focus();
  };
  const stepFile = (direction: 1 | -1) => {
    if (!data || data.files.length === 0) return;
    const at = data.files.findIndex((file) => file.path === selectedPath);
    const next = data.files[(at + direction + data.files.length) % data.files.length];
    if (next) setPath(next.path);
  };
  const busy = reason !== null || actions.busy;

  const stashList = (
    <ul
      className="dwp-adv-stash-list dwp-stash-list"
      aria-label={t('adv.stash.list')}
      onKeyDown={onListKey}
    >
      {list.map((entry) => {
        const isCurrent = current?.index === entry.index;
        return (
          <li
            key={`${entry.index}:${entry.sha}`}
            data-stash={entry.index}
            className={`dwp-adv-stash${isCurrent ? ' is-selected' : ''}`}
          >
            <button
              type="button"
              className="dwp-stash-select"
              aria-current={isCurrent ? 'true' : undefined}
              tabIndex={isCurrent ? 0 : -1}
              onClick={() => {
                pick(entry);
                if (single) setStage('list');
              }}
            >
              <span className="dwp-visually-hidden">
                {t('adv.stash.viewContent', { selector: entry.selector })}
              </span>
              <span className="dwp-adv-stash-head">
                <code>{entry.selector}</code>
                <strong className="dwp-adv-subject">
                  {entry.message || t('adv.stash.noDescription')}
                </strong>
              </span>
              <Typography.Text type="secondary" className="dwp-stash-meta">
                {entry.branch ? t('adv.stash.onBranch', { branch: entry.branch }) : ''}
                {formatCommitTime(entry.createdAt)}
              </Typography.Text>
            </button>
          </li>
        );
      })}
    </ul>
  );

  const stashActions = current ? (
    <div className="dwp-adv-actions dwp-stash-actions">
      <Button
        size="small"
        disabled={busy}
        onClick={() => void notify('apply', () => stashApplyGit(target, current.index))}
      >
        {t('adv.stash.apply')}
      </Button>
      <Button
        size="small"
        disabled={busy}
        onClick={() => void notify('pop', () => stashPopGit(target, current.index))}
      >
        {t('adv.stash.pop')}
      </Button>
      <Button
        size="small"
        disabled={busy}
        onClick={() => {
          setBranchFor(current);
          setBranchName('');
        }}
      >
        {t('adv.stash.makeBranch')}
      </Button>
      <Button
        size="small"
        danger
        disabled={busy}
        onClick={() => destructive.start({ operation: 'stashDrop', index: current.index })}
      >
        {t('adv.stash.drop')}
      </Button>
    </div>
  ) : null;

  const content = current ? (
    <section
      className="dwp-stash-content"
      aria-label={t('adv.stash.contentOf', { selector: current.selector })}
    >
      <div className="dwp-stash-content-head">
        <Typography.Text strong>{current.selector}</Typography.Text>
        {data ? (
          <Typography.Text type="secondary">
            {t('adv.stash.stats', {
              n: data.stats.files,
              additions: data.stats.additions,
              deletions: data.stats.deletions,
            })}
          </Typography.Text>
        ) : null}
        {stashActions}
      </div>
      {detail.isPending ? (
        <LoadingState label={t('adv.stash.loadingContent')} />
      ) : detail.isError ? (
        <ErrorState
          title={t('adv.stash.contentError')}
          description={describeGitError(detail.error).description}
          onRetry={() => void detail.refetch()}
        />
      ) : data ? (
        <>
          <CommitFilesList
            files={data.files}
            selectedPath={selectedPath}
            onSelect={(next) => {
              setPath(next);
              if (single) setStage('diff');
            }}
            label={t('adv.stash.filesAria')}
          />
          {data.untracked.length > 0 ? (
            <div className="dwp-stash-untracked">
              <Typography.Text strong>{t('adv.stash.untracked')}</Typography.Text>
              <ul className="dwp-git-file-list" aria-label={t('adv.stash.untrackedAria')}>
                {data.untracked.map((file) => (
                  <li key={file}>
                    <code>{file}</code>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  ) : null;

  const left = (
    <div className="dwp-stash-left">
      {list.length === 0 ? null : stashList}
      {content}
    </div>
  );

  const diff = (
    <PatchDiffPane
      title={t('adv.stash.diffTitle')}
      patch={data?.patch ?? ''}
      files={data?.files ?? []}
      truncated={data?.truncated ?? false}
      loading={current !== null && detail.isPending}
      path={selectedPath}
      onStep={stepFile}
      emptyTitle={t('adv.stash.noChanges')}
      toolbar={
        single ? (
          <Button
            size="small"
            icon={<ArrowLeftOutlined aria-hidden="true" />}
            onClick={() => setStage('list')}
          >
            {t('adv.stash.backToList')}
          </Button>
        ) : null
      }
    />
  );

  return (
    <div ref={rootRef} className="dwp-adv-tab dwp-stash-tab">
      <RepoStateBanner target={target} {...(onOpenTab ? { onOpenTab } : {})} />
      <LockNotice reason={reason} />
      {actions.failure ? (
        <GitFailureAlert failure={actions.failure} onClose={actions.clear} />
      ) : null}
      <ResultNotice result={actions.result} onClose={actions.clear} />
      <form
        className="dwp-stash-create"
        aria-label={t('adv.stash.createAria')}
        onSubmit={(event) => {
          event.preventDefault();
          if (!reason) void create();
        }}
      >
        <label htmlFor={`${id}-msg`}>{t('adv.stash.message')}</label>
        <Input
          id={`${id}-msg`}
          size="small"
          className="dwp-stash-msg"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Checkbox
          checked={includeUntracked}
          onChange={(event) => setIncludeUntracked(event.target.checked)}
        >
          {t('adv.stash.includeUntracked')}
        </Checkbox>
        <Checkbox checked={keepIndex} onChange={(event) => setKeepIndex(event.target.checked)}>
          {t('adv.stash.keepIndex')}
        </Checkbox>
        <Button
          size="small"
          type="primary"
          htmlType="submit"
          disabled={reason !== null || actions.busy}
          loading={actions.pending === 'push'}
        >
          {t('adv.stash.create')}
        </Button>
      </form>

      {stashes.isPending ? (
        <LoadingState label={t('adv.stash.loading')} />
      ) : stashes.isError ? (
        <ErrorState
          title={t('adv.stash.error')}
          description={describeGitError(stashes.error).description}
          onRetry={() => void stashes.refetch()}
        />
      ) : list.length === 0 ? (
        <EmptyState compact title={t('adv.stash.empty')} description={t('adv.stash.emptyHint')} />
      ) : (
        <div className="dwp-stash-body">
          {single ? (
            stage === 'list' ? (
              left
            ) : (
              diff
            )
          ) : (
            <SplitPanes
              key="stash"
              storageKey="repo.stash"
              panes={[
                { id: 'list', label: t('adv.stash.paneList'), node: left, min: 260, initial: 0.34 },
                { id: 'diff', label: 'Diff', node: diff, min: 320 },
              ]}
            />
          )}
        </div>
      )}

      <Modal
        open={branchFor !== null}
        destroyOnHidden
        title={t('adv.stash.branchTitle', { selector: branchFor?.selector ?? '' })}
        onCancel={() => setBranchFor(null)}
        mask={{ closable: false }}
        footer={
          <>
            <Button onClick={() => setBranchFor(null)}>{t('adv.stash.cancel')}</Button>
            <Button
              type="primary"
              disabled={!branchName.trim() || /\s/.test(branchName.trim())}
              onClick={() => {
                const entry = branchFor;
                if (!entry) return;
                setBranchFor(null);
                void notify('branch', () => stashBranchGit(target, entry.index, branchName.trim()));
              }}
            >
              {t('adv.stash.makeBranch')}
            </Button>
          </>
        }
      >
        <p>{t('adv.stash.branchHint')}</p>
        <label htmlFor={`${id}-branch`}>{t('adv.stash.branchName')}</label>
        <Input
          id={`${id}-branch`}
          autoFocus
          value={branchName}
          onChange={(event) => setBranchName(event.target.value)}
        />
      </Modal>
      {destructive.dialog}
    </div>
  );
}
