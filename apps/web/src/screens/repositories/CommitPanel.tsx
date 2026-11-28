import { useState } from 'react';
import { Button, Checkbox, Input, Typography } from 'antd';
import type { GitOperationRequest, GitStatus } from '@dwp/contracts';
import { commitGit } from '../../api/git';
import { commitCheck, subjectLength, SUBJECT_SOFT_LIMIT } from './git-model';
import type { GitActions } from './useGitAction';
import './repositories.css';

type Props = {
  projectId: string;
  status: GitStatus;
  actions: GitActions;
  onDestructive: (request: GitOperationRequest) => void;
};

/** Commit message + Commit. Amend rewrites history, so it goes through describe → confirm. */
export function CommitPanel({ projectId, status, actions, onDestructive }: Props) {
  const [message, setMessage] = useState('');
  const [amend, setAmend] = useState(false);
  const check = commitCheck(status, message);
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
    const done = await actions.run('commit', () => commitGit(projectId, { message, amend: false }));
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
      <Checkbox checked={amend} onChange={(event) => setAmend(event.target.checked)}>
        Sửa commit cuối thay vì tạo commit mới (amend, viết lại lịch sử)
      </Checkbox>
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
