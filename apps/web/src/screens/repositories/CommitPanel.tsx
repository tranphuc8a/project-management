import { useState } from 'react';
import { Button, Checkbox, Input, Typography } from 'antd';
import type { GitOperationRequest, GitStatus } from '@dwp/contracts';
import { commitGit, type GitCommitInput, type GitOwner } from '../../api/git';
import { commitCheck, subjectLength, SUBJECT_SOFT_LIMIT } from './git-model';
import type { GitActions } from './useGitAction';
import './repositories.css';

type Props = {
  target: GitOwner;
  status: GitStatus;
  actions: GitActions;
  onDestructive: (request: GitOperationRequest) => void;
};

/** Commit message + Commit. Amend rewrites history, so it goes through describe → confirm. */
export function CommitPanel({ target, status, actions, onDestructive }: Props) {
  const [message, setMessage] = useState('');
  const [amend, setAmend] = useState(false);
  const [allowEmpty, setAllowEmpty] = useState(false);
  const [signoff, setSignoff] = useState(false);
  const check = commitCheck(status, message, { allowEmpty });
  const length = subjectLength(message);
  const blocked = amend
    ? status.branch.oid === null
      ? 'Repository chưa có commit nào để sửa.'
      : null
    : check.ok
      ? null
      : check.reason;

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

  return (
    <section className="dwp-project-panel" aria-labelledby="git-commit-heading">
      <Typography.Title level={2} id="git-commit-heading" className="dwp-project-section-title">
        Commit
      </Typography.Title>
      <label htmlFor="git-commit-message" className="dwp-git-label">
        Thông điệp commit
      </label>
      <Input.TextArea
        id="git-commit-message"
        rows={3}
        value={message}
        placeholder={amend ? 'Để trống để giữ thông điệp cũ' : 'Mô tả ngắn gọn thay đổi'}
        onChange={(event) => setMessage(event.target.value)}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') void submit();
        }}
        aria-describedby="git-commit-hint"
      />
      <Typography.Text type="secondary" id="git-commit-hint">
        Dòng đầu {length}/{SUBJECT_SOFT_LIMIT} ký tự gợi ý
        {length > SUBJECT_SOFT_LIMIT ? ' (dài hơn gợi ý, vẫn commit được)' : ''}. Ctrl+Enter để
        commit.
      </Typography.Text>
      <div className="dwp-git-options">
        <Checkbox
          checked={allowEmpty}
          disabled={amend}
          onChange={(event) => setAllowEmpty(event.target.checked)}
        >
          Cho phép commit rỗng (không có file nào được stage)
        </Checkbox>
        <Checkbox
          checked={signoff}
          disabled={amend}
          onChange={(event) => setSignoff(event.target.checked)}
        >
          Thêm dòng Signed-off-by
        </Checkbox>
        <Checkbox checked={amend} onChange={(event) => setAmend(event.target.checked)}>
          Sửa commit cuối thay vì tạo commit mới (amend, viết lại lịch sử)
        </Checkbox>
      </div>
      <div className="dwp-project-form-row">
        <Button
          type="primary"
          danger={amend}
          disabled={blocked !== null || actions.busy}
          loading={actions.pending === 'commit'}
          aria-describedby={blocked ? 'git-commit-reason' : undefined}
          onClick={() => void submit()}
        >
          {amend ? 'Sửa commit cuối…' : `Commit (${status.staged.length} file)`}
        </Button>
        {blocked ? (
          <Typography.Text type="secondary" id="git-commit-reason">
            {blocked}
          </Typography.Text>
        ) : null}
      </div>
    </section>
  );
}
