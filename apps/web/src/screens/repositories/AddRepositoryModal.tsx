import { useState } from 'react';
import { Alert, App as AntdApp, Button, Input, Modal, Typography } from 'antd';
import { useMutation } from '@tanstack/react-query';
import type { RepoDto } from '@dwp/contracts';
import { initRepo, registerRepo } from '../../api/repos';
import { navigateTo } from '../../shell/navigation';
import { Field, RepoFailureAlert } from './RepoField';
import {
  describeRepoError,
  parseTagInput,
  repoPath,
  validateRefName,
  validateRepoPath,
  type RepoFailure,
} from './repo-model';
import { useInvalidateRepos } from './useRepoMutations';
import './repositories.css';

/**
 * `git init` of a registered folder. It says exactly what happens (a `.git` folder appears, no
 * file is touched, nothing is committed) and only runs after the explicit confirm button.
 */
export function InitGitConfirm({
  repo,
  onCancel,
  onDone,
  cancelLabel = 'Hủy',
}: {
  repo: Pick<RepoDto, 'id' | 'name' | 'path'>;
  onCancel: () => void;
  onDone: (repo: RepoDto) => void;
  cancelLabel?: string;
}) {
  const { message } = AntdApp.useApp();
  const invalidate = useInvalidateRepos();
  const [branch, setBranch] = useState('');
  const [failure, setFailure] = useState<RepoFailure | null>(null);
  const branchCheck = branch.trim() === '' ? null : validateRefName(branch, 'Tên nhánh');
  const branchError = branchCheck && !branchCheck.ok ? branchCheck.reason : undefined;

  const init = useMutation({
    mutationFn: () => initRepo(repo.id, branch.trim() ? { initialBranch: branch.trim() } : {}),
    onSuccess: async (updated) => {
      await invalidate(updated.id);
      void message.success(`Đã khởi tạo git cho ${updated.name}.`);
      onDone(updated);
    },
    onError: (error) => setFailure(describeRepoError(error)),
  });

  return (
    <div className="dwp-repo-confirm" role="group" aria-label="Xác nhận git init">
      <Alert
        type="info"
        showIcon
        title="git init sẽ làm gì"
        description={
          <ul className="dwp-repo-effects" aria-label="Tác dụng của git init">
            <li>
              Tạo thư mục <code>.git</code> trong <code>{repo.path}</code>.
            </li>
            <li>Không sửa, không xóa, không commit file nào đang có trong thư mục.</li>
            <li>Thư mục đã là repository Git thì không bị ghi đè (portal báo lỗi).</li>
          </ul>
        }
      />
      <Field
        id="repo-init-branch"
        label="Tên nhánh khởi tạo (tùy chọn)"
        error={branchError}
        help="Để trống để dùng nhánh mặc định của git (init.defaultBranch)."
      >
        {(aria) => (
          <Input
            {...aria}
            value={branch}
            maxLength={255}
            spellCheck={false}
            placeholder="main"
            onChange={(event) => setBranch(event.target.value)}
          />
        )}
      </Field>
      {failure ? <RepoFailureAlert failure={failure} onClose={() => setFailure(null)} /> : null}
      <div className="dwp-project-form-row">
        <Button autoFocus disabled={init.isPending} onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button
          type="primary"
          loading={init.isPending}
          disabled={branchError !== undefined}
          onClick={() => {
            setFailure(null);
            init.mutate();
          }}
        >
          Khởi tạo git (git init)
        </Button>
      </div>
    </div>
  );
}

/** Stand-alone `git init` dialog for a registered folder (list row, detail page). */
export function InitRepositoryModal({
  repo,
  onClose,
}: {
  repo: Pick<RepoDto, 'id' | 'name' | 'path'>;
  onClose: () => void;
}) {
  return (
    <Modal
      open
      title={`Khởi tạo git cho ${repo.name}`}
      onCancel={onClose}
      footer={null}
      mask={{ closable: false }}
      width={560}
    >
      <InitGitConfirm
        repo={repo}
        onCancel={onClose}
        onDone={onClose}
        cancelLabel="Hủy, giữ nguyên"
      />
    </Modal>
  );
}

type Step = { kind: 'form' } | { kind: 'done'; repo: RepoDto } | { kind: 'init'; repo: RepoDto };

/**
 * "Thêm repository": registers an existing folder by its absolute path. A folder that is not a Git
 * repository is accepted; the next step offers `git init` (with its own confirmation).
 */
export function AddRepositoryModal({ onClose }: { onClose: () => void }) {
  const { message } = AntdApp.useApp();
  const invalidate = useInvalidateRepos();
  const [step, setStep] = useState<Step>({ kind: 'form' });
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [tags, setTags] = useState('');
  const [touched, setTouched] = useState(false);
  const [failure, setFailure] = useState<RepoFailure | null>(null);

  const pathCheck = validateRepoPath(path);
  const pathError = touched && !pathCheck.ok ? pathCheck.reason : undefined;

  const register = useMutation({
    mutationFn: () => {
      const tagList = parseTagInput(tags);
      return registerRepo({
        path: path.trim(),
        ...(name.trim() ? { name: name.trim() } : {}),
        ...(tagList.length > 0 ? { tags: tagList } : {}),
      });
    },
    onSuccess: async (repo) => {
      await invalidate(repo.id);
      void message.success(`Đã thêm ${repo.name} vào danh sách.`);
      setStep({ kind: 'done', repo });
    },
    onError: (error) => setFailure(describeRepoError(error)),
  });

  const submit = () => {
    setTouched(true);
    setFailure(null);
    if (!pathCheck.ok) return;
    register.mutate();
  };

  if (step.kind === 'init') {
    return (
      <Modal
        open
        title={`Khởi tạo git cho ${step.repo.name}`}
        onCancel={onClose}
        footer={null}
        mask={{ closable: false }}
        width={560}
      >
        <InitGitConfirm
          repo={step.repo}
          cancelLabel="Quay lại"
          onCancel={() => setStep({ kind: 'done', repo: step.repo })}
          onDone={(repo) => setStep({ kind: 'done', repo })}
        />
      </Modal>
    );
  }

  if (step.kind === 'done') {
    const { repo } = step;
    return (
      <Modal
        open
        title="Đã thêm repository"
        onCancel={onClose}
        mask={{ closable: false }}
        width={560}
        footer={
          <>
            <Button onClick={onClose}>Xong</Button>
            <Button
              type="primary"
              autoFocus
              onClick={() => {
                onClose();
                navigateTo(repoPath(repo.id));
              }}
            >
              Mở repository
            </Button>
          </>
        }
      >
        <div className="dwp-repo-confirm">
          <Typography.Text strong>{repo.name}</Typography.Text>
          <Typography.Text type="secondary" className="dwp-project-path">
            {repo.path}
          </Typography.Text>
          {repo.isGit ? (
            <Alert
              type="success"
              showIcon
              title="Đây là repository Git"
              description="Bạn có thể xem thay đổi, nhánh, remote, tag và đồng bộ ngay."
              role="status"
            />
          ) : (
            <Alert
              type="info"
              showIcon
              role="status"
              title="Thư mục này chưa phải repository Git"
              description={
                <>
                  <p className="dwp-git-alert-text">
                    Thư mục vẫn nằm trong danh sách. Khởi tạo git để dùng các tính năng Git.
                  </p>
                  <Button onClick={() => setStep({ kind: 'init', repo })}>
                    Khởi tạo git (git init)…
                  </Button>
                </>
              }
            />
          )}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open
      title="Thêm repository"
      onCancel={onClose}
      mask={{ closable: false }}
      width={560}
      footer={
        <>
          <Button disabled={register.isPending} onClick={onClose}>
            Hủy
          </Button>
          <Button type="primary" loading={register.isPending} onClick={submit}>
            Thêm vào danh sách
          </Button>
        </>
      }
    >
      <form
        className="dwp-repo-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field
          id="repo-add-path"
          label="Đường dẫn thư mục"
          required
          error={pathError}
          help="Đường dẫn tuyệt đối của thư mục trên máy chạy portal. Thư mục chưa phải repository Git vẫn được thêm."
        >
          {(aria) => (
            <Input
              {...aria}
              autoFocus
              value={path}
              spellCheck={false}
              placeholder="/home/dev/my-repo"
              onChange={(event) => setPath(event.target.value)}
              onBlur={() => setTouched(true)}
            />
          )}
        </Field>
        <Field id="repo-add-name" label="Tên hiển thị (tùy chọn)" help="Mặc định là tên thư mục.">
          {(aria) => (
            <Input
              {...aria}
              value={name}
              maxLength={200}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <Field id="repo-add-tags" label="Tag (tùy chọn)" help="Cách nhau bằng dấu phẩy.">
          {(aria) => (
            <Input
              {...aria}
              value={tags}
              spellCheck={false}
              placeholder="backend, internal"
              onChange={(event) => setTags(event.target.value)}
            />
          )}
        </Field>
        {failure ? <RepoFailureAlert failure={failure} onClose={() => setFailure(null)} /> : null}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Modal>
  );
}
