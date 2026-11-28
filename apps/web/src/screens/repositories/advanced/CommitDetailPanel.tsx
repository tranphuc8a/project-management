import { useMemo, useState, type ReactNode } from 'react';
import { Alert, Button, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { GitCommitDetail, GitDiffFile } from '@dwp/contracts';
import { getCommitDetail, gitAdvancedKeys } from '../../../api/git-advanced';
import type { GitTarget } from '../../../api/git-target';
import { EmptyState, ErrorState, LoadingState } from '../../../design-system';
import { DiffView } from '../DiffPanel';
import { describeGitError, formatCommitTime, parseUnifiedDiff, pluralFiles } from '../git-model';
import { RefChip } from './AdvancedShared';
import { changeKindOf, shortSha } from './advanced-model';
import './advanced.css';

/** "Git changes": the files a commit or comparison touched, each with a letter AND a word. */
export function ChangedFiles({
  files,
  selectedPath,
  onSelect,
  label,
}: {
  files: readonly GitDiffFile[];
  selectedPath: string | null;
  onSelect: (path: string) => void;
  label: string;
}) {
  if (files.length === 0) {
    return <Typography.Text type="secondary">Không có file nào thay đổi.</Typography.Text>;
  }
  return (
    <ul className="dwp-adv-files" aria-label={label}>
      {files.map((file) => {
        const kind = changeKindOf(file.kind);
        return (
          <li key={file.path}>
            <button
              type="button"
              className={`dwp-adv-file${file.path === selectedPath ? ' is-selected' : ''}`}
              aria-current={file.path === selectedPath ? 'true' : undefined}
              onClick={() => onSelect(file.path)}
            >
              <span className={`dwp-adv-kind is-${file.kind}`} aria-hidden="true">
                {kind.letter}
              </span>
              <span className="dwp-visually-hidden">{kind.label}: </span>
              <span className="dwp-adv-file-path">
                {file.originalPath ? `${file.originalPath} → ${file.path}` : file.path}
              </span>
              <span className="dwp-adv-kind-label">{kind.label}</span>
              <span className="dwp-adv-file-stat">
                {file.binary ? (
                  'nhị phân'
                ) : (
                  <>
                    <span>
                      +{file.additions ?? 0}
                      <span className="dwp-visually-hidden"> dòng thêm</span>
                    </span>{' '}
                    <span>
                      −{file.deletions ?? 0}
                      <span className="dwp-visually-hidden"> dòng xóa</span>
                    </span>
                  </>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** A unified patch limited to one file, with the server's truncation notice. */
export function PatchView({
  patch,
  files,
  selectedPath,
  truncated,
}: {
  patch: string;
  files: readonly GitDiffFile[];
  selectedPath: string | null;
  truncated: boolean;
}) {
  const parsed = useMemo(() => parseUnifiedDiff(patch), [patch]);
  const summary = files.find((file) => file.path === selectedPath);
  const file = parsed.find((item) => item.path === selectedPath);
  return (
    <>
      {truncated ? (
        <Alert
          type="warning"
          showIcon
          title="Diff quá lớn nên đã bị cắt"
          description="Chỉ hiển thị phần đầu (tối đa 256 KB). Một số file có thể không có diff ở đây; dùng git show trong terminal để xem đầy đủ."
        />
      ) : null}
      {selectedPath === null ? (
        <EmptyState compact title="Chọn một file để xem diff" />
      ) : summary?.binary ? (
        <Alert type="info" showIcon title="File nhị phân" description="Không hiển thị nội dung." />
      ) : file ? (
        <DiffView key={selectedPath} file={file} />
      ) : (
        <EmptyState
          compact
          title="Không có diff để hiển thị"
          description={
            truncated
              ? 'Diff của file này nằm ngoài phần đã bị cắt.'
              : 'File chỉ đổi quyền hoặc tên nên không có dòng nào thay đổi.'
          }
        />
      )}
    </>
  );
}

export function CommitHeader({ children, title }: { children?: ReactNode; title: string }) {
  return (
    <div className="dwp-adv-panel-head">
      <Typography.Title level={3} className="dwp-adv-panel-title">
        {title}
      </Typography.Title>
      {children}
    </div>
  );
}

/** Metadata, changed files and the diff of one commit. */
export function CommitDetailPanel({
  target,
  sha,
  actions,
  onSelectSha,
}: {
  target: GitTarget;
  sha: string;
  /** The commit action menu, rendered in the header so it is reachable by keyboard. */
  actions?: (detail: GitCommitDetail) => ReactNode;
  onSelectSha?: (sha: string) => void;
}) {
  const [path, setPath] = useState<string | null>(null);
  const detail = useQuery({
    queryKey: gitAdvancedKeys.commit(target, sha, null),
    queryFn: () => getCommitDetail(target, sha),
  });

  if (detail.isPending) return <LoadingState label="Đang tải chi tiết commit" />;
  if (detail.isError) {
    return (
      <ErrorState
        title="Không tải được chi tiết commit"
        description={describeGitError(detail.error).description}
        onRetry={() => void detail.refetch()}
      />
    );
  }
  const commit = detail.data;
  const selectedPath =
    path && commit.files.some((file) => file.path === path)
      ? path
      : (commit.files[0]?.path ?? null);

  return (
    <section className="dwp-adv-detail" aria-label={`Chi tiết commit ${commit.shortSha}`}>
      <CommitHeader title={commit.subject}>{actions?.(commit)}</CommitHeader>
      <dl className="dwp-adv-meta">
        <div>
          <dt>Mã</dt>
          <dd>
            <code>{commit.sha}</code>
          </dd>
        </div>
        <div>
          <dt>Tác giả</dt>
          <dd>
            {commit.authorName} &lt;{commit.authorEmail}&gt; · {formatCommitTime(commit.authoredAt)}
          </dd>
        </div>
        {commit.committerEmail !== commit.authorEmail ? (
          <div>
            <dt>Người commit</dt>
            <dd>
              {commit.committerName} · {formatCommitTime(commit.committedAt)}
            </dd>
          </div>
        ) : null}
        <div>
          <dt>{commit.parents.length > 1 ? 'Cha (commit merge)' : 'Cha'}</dt>
          <dd>
            {commit.parents.length === 0
              ? 'Không có (commit gốc)'
              : commit.parents.map((parent) => (
                  <Button
                    key={parent}
                    type="link"
                    size="small"
                    className="dwp-adv-parent"
                    onClick={() => onSelectSha?.(parent)}
                  >
                    {shortSha(parent)}
                  </Button>
                ))}
          </dd>
        </div>
        {commit.refs.length > 0 ? (
          <div>
            <dt>Nhãn</dt>
            <dd className="dwp-adv-refs">
              {commit.refs.map((ref) => (
                <RefChip key={`${ref.kind}:${ref.fullName}`} gitRef={ref} />
              ))}
            </dd>
          </div>
        ) : null}
      </dl>
      {commit.body.trim() ? <pre className="dwp-adv-body">{commit.body.trim()}</pre> : null}
      <Typography.Text type="secondary" role="status">
        {pluralFiles(commit.stats.files)} · {commit.stats.additions} dòng thêm (+),{' '}
        {commit.stats.deletions} dòng xóa (−)
        {commit.parents.length > 1 ? ' · so với cha đầu tiên' : ''}
      </Typography.Text>
      <ChangedFiles
        files={commit.files}
        selectedPath={selectedPath}
        onSelect={setPath}
        label="File thay đổi của commit"
      />
      <PatchView
        patch={commit.patch}
        files={commit.files}
        selectedPath={selectedPath}
        truncated={commit.truncated}
      />
    </section>
  );
}
