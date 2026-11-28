import { useState } from 'react';
import { Alert, Button, Input, Select, Typography } from 'antd';
import type { GitOperationRequest, GitStatus } from '@dwp/contracts';
import { useQuery } from '@tanstack/react-query';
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
        title="Thao tác nguy hiểm"
        description="Các thao tác dưới đây có thể làm mất thay đổi chưa commit hoặc viết lại lịch sử. Mỗi thao tác chỉ bắt đầu bằng một mô tả chính xác điều sẽ bị ảnh hưởng; bạn phải xác nhận ở bước sau."
      />
      <ul className="dwp-git-danger-list" aria-label="Thao tác nguy hiểm">
        <li className="dwp-git-danger">
          <div>
            <strong>Bỏ tất cả thay đổi chưa stage</strong>
            <Typography.Text type="secondary" className="dwp-git-danger-note">
              Đưa {discardable.length} file đã theo dõi về trạng thái commit gần nhất.
            </Typography.Text>
          </div>
          <Button
            danger
            disabled={disabled || discardable.length === 0}
            onClick={() => onDestructive({ operation: 'discardChanges', paths: discardable })}
          >
            Bỏ tất cả thay đổi…
          </Button>
        </li>
        <li className="dwp-git-danger">
          <div>
            <strong>Xóa tất cả file chưa theo dõi</strong>
            <Typography.Text type="secondary" className="dwp-git-danger-note">
              git clean: xóa {grouped.untracked.length} file/thư mục chưa theo dõi khỏi ổ đĩa.
            </Typography.Text>
          </div>
          <Button
            danger
            disabled={disabled || grouped.untracked.length === 0}
            onClick={() => onDestructive({ operation: 'cleanUntracked' })}
          >
            Xóa file chưa theo dõi…
          </Button>
        </li>
        <li className="dwp-git-danger">
          <div>
            <label htmlFor="git-reset-ref">
              <strong>Reset cứng (reset --hard) về</strong>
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
            Reset cứng…
          </Button>
        </li>
        <li className="dwp-git-danger">
          <div>
            <label htmlFor="git-rebase-onto">
              <strong>Rebase nhánh hiện tại lên</strong>
            </label>
            <Select
              id="git-rebase-onto"
              className="dwp-git-select"
              placeholder="Chọn nhánh"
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
            Rebase…
          </Button>
        </li>
        <li className="dwp-git-danger">
          <div>
            <strong>Force push một nhánh</strong>
            <Typography.Text type="secondary" className="dwp-git-danger-note">
              Ghi đè lịch sử trên remote; commit người khác đã push có thể bị mất. Phải chọn remote
              và nhánh cụ thể.
            </Typography.Text>
            <div className="dwp-project-form-row">
              <Select
                id="git-force-remote"
                className="dwp-git-select"
                aria-label="Remote để force push"
                placeholder="Chọn remote"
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
                aria-label="Nhánh để force push"
                placeholder="Chọn nhánh"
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
            Force push…
          </Button>
        </li>
      </ul>
    </div>
  );
}
