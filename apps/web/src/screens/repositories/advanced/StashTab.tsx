import { useId, useState } from 'react';
import { App as AntdApp, Button, Checkbox, Input, Modal, Typography } from 'antd';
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
import type { GitTarget } from '../../../api/git-target';
import { EmptyState, ErrorState, LoadingState } from '../../../design-system';
import { describeGitError, formatCommitTime } from '../git-model';
import { GitFailureAlert } from '../GitFailureAlert';
import { ChangedFiles, PatchView } from './CommitDetailPanel';
import { LockNotice, ResultNotice, useLockReason } from './AdvancedShared';
import { RepoStateBanner } from './RepoStateBanner';
import { useAdvancedAction } from './useAdvancedAction';
import { useAdvancedDestructive } from './useDestructive';
import type { AdvancedTabProps } from './advanced-model';
import { translateGitText } from '../git-consequences';
import './advanced.css';

/** Stash list, create, inspect, apply / pop / branch, and drop (destructive, with the token). */
export function StashTab({ target, onOpenTab }: AdvancedTabProps) {
  const id = useId();
  const { message } = AntdApp.useApp();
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
  const current =
    selected && list.find((entry) => entry.index === selected.index && entry.sha === selected.sha);

  return (
    <div className="dwp-adv-tab">
      <RepoStateBanner target={target} {...(onOpenTab ? { onOpenTab } : {})} />
      <LockNotice reason={reason} />
      {actions.failure ? (
        <GitFailureAlert failure={actions.failure} onClose={actions.clear} />
      ) : null}
      <ResultNotice result={actions.result} onClose={actions.clear} />
      <form
        className="dwp-adv-card dwp-adv-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!reason) void create();
        }}
      >
        <Typography.Title level={3} className="dwp-adv-card-title">
          Cất thay đổi vào stash
        </Typography.Title>
        <div className="dwp-adv-field">
          <label htmlFor={`${id}-msg`}>Mô tả (không bắt buộc)</label>
          <Input id={`${id}-msg`} value={text} onChange={(event) => setText(event.target.value)} />
        </div>
        <Checkbox
          checked={includeUntracked}
          onChange={(event) => setIncludeUntracked(event.target.checked)}
        >
          Gồm cả file chưa theo dõi
        </Checkbox>
        <Checkbox checked={keepIndex} onChange={(event) => setKeepIndex(event.target.checked)}>
          Giữ nguyên những gì đã stage (keep index)
        </Checkbox>
        <div className="dwp-adv-actions">
          <Button
            type="primary"
            htmlType="submit"
            disabled={reason !== null || actions.busy}
            loading={actions.pending === 'push'}
          >
            Tạo stash
          </Button>
        </div>
      </form>

      <section className="dwp-adv-card" aria-labelledby={`${id}-list`}>
        <Typography.Title level={3} id={`${id}-list`} className="dwp-adv-card-title">
          Danh sách stash
        </Typography.Title>
        {stashes.isPending ? (
          <LoadingState label="Đang tải stash" />
        ) : stashes.isError ? (
          <ErrorState
            title="Không tải được stash"
            description={describeGitError(stashes.error).description}
            onRetry={() => void stashes.refetch()}
          />
        ) : list.length === 0 ? (
          <EmptyState
            compact
            title="Chưa có stash nào"
            description="Dùng stash để cất tạm thay đổi chưa commit và quay lại sau."
          />
        ) : (
          <ul className="dwp-adv-stash-list" aria-label="Các stash">
            {list.map((entry) => (
              <li
                key={`${entry.index}:${entry.sha}`}
                className={`dwp-adv-stash${current?.sha === entry.sha ? ' is-selected' : ''}`}
              >
                <div className="dwp-adv-stash-head">
                  <code>{entry.selector}</code>
                  <strong className="dwp-adv-subject">{entry.message || '(không có mô tả)'}</strong>
                  <Typography.Text type="secondary">
                    {entry.branch ? `trên ${entry.branch} · ` : ''}
                    {formatCommitTime(entry.createdAt)}
                  </Typography.Text>
                </div>
                <div className="dwp-adv-actions">
                  <Button size="small" onClick={() => setSelected(entry)}>
                    Xem nội dung <span className="dwp-visually-hidden">{entry.selector}</span>
                  </Button>
                  <Button
                    size="small"
                    disabled={reason !== null || actions.busy}
                    onClick={() => void notify('apply', () => stashApplyGit(target, entry.index))}
                  >
                    Apply <span className="dwp-visually-hidden">{entry.selector}</span>
                  </Button>
                  <Button
                    size="small"
                    disabled={reason !== null || actions.busy}
                    onClick={() => void notify('pop', () => stashPopGit(target, entry.index))}
                  >
                    Pop <span className="dwp-visually-hidden">{entry.selector}</span>
                  </Button>
                  <Button
                    size="small"
                    disabled={reason !== null || actions.busy}
                    onClick={() => {
                      setBranchFor(entry);
                      setBranchName('');
                    }}
                  >
                    Tạo nhánh <span className="dwp-visually-hidden">từ {entry.selector}</span>
                  </Button>
                  <Button
                    size="small"
                    danger
                    disabled={reason !== null || actions.busy}
                    onClick={() =>
                      destructive.start({ operation: 'stashDrop', index: entry.index })
                    }
                  >
                    Xóa <span className="dwp-visually-hidden">{entry.selector}</span>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {current ? <StashDetail target={target} entry={current} /> : null}

      <Modal
        open={branchFor !== null}
        destroyOnHidden
        title={`Tạo nhánh từ ${branchFor?.selector ?? ''}`}
        onCancel={() => setBranchFor(null)}
        mask={{ closable: false }}
        footer={
          <>
            <Button onClick={() => setBranchFor(null)}>Hủy</Button>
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
              Tạo nhánh
            </Button>
          </>
        }
      >
        <p>
          Tạo nhánh từ commit gốc của stash, áp dụng stash lên đó rồi xóa stash. Cần cây làm việc
          sạch.
        </p>
        <label htmlFor={`${id}-branch`}>Tên nhánh</label>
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

function StashDetail({ target, entry }: { target: GitTarget; entry: GitStashEntry }) {
  const [path, setPath] = useState<string | null>(null);
  const detail = useQuery({
    queryKey: gitAdvancedKeys.stash(target, entry.index, entry.sha),
    queryFn: () => getStash(target, entry.index),
  });
  if (detail.isPending) return <LoadingState label="Đang tải nội dung stash" />;
  if (detail.isError) {
    return (
      <ErrorState
        title="Không tải được nội dung stash"
        description={describeGitError(detail.error).description}
        onRetry={() => void detail.refetch()}
      />
    );
  }
  const data = detail.data;
  const selectedPath =
    path && data.files.some((file) => file.path === path) ? path : (data.files[0]?.path ?? null);
  return (
    <section className="dwp-adv-card" aria-label={`Nội dung ${entry.selector}`}>
      <Typography.Title level={3} className="dwp-adv-card-title">
        Nội dung {entry.selector}
      </Typography.Title>
      <Typography.Text type="secondary">
        {data.stats.files} file · {data.stats.additions} dòng thêm (+), {data.stats.deletions} dòng
        xóa (−)
      </Typography.Text>
      <ChangedFiles
        files={data.files}
        selectedPath={selectedPath}
        onSelect={setPath}
        label="File trong stash"
      />
      {data.untracked.length > 0 ? (
        <>
          <Typography.Text strong>File chưa theo dõi được cất cùng:</Typography.Text>
          <ul className="dwp-git-file-list" aria-label="File chưa theo dõi trong stash">
            {data.untracked.map((file) => (
              <li key={file}>
                <code>{file}</code>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <PatchView
        patch={data.patch}
        files={data.files}
        selectedPath={selectedPath}
        truncated={data.truncated}
      />
    </section>
  );
}
