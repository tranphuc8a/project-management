import { useMemo, useState } from 'react';
import { Alert, Button, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { getGitDiff, gitKeys, type GitOwner } from '../../api/git';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import {
  DIFF_ROW_LIMIT,
  diffSpoken,
  diffSymbols,
  describeGitError,
  limitDiffRows,
  parseUnifiedDiff,
  type ChangeEntry,
  type ParsedDiffFile,
} from './git-model';
import './repositories.css';

/** Unified diff of one file: line numbers, +/- symbols (not only colour), keyboard scrolling. */
export function DiffView({ file }: { file: ParsedDiffFile }) {
  const [limit, setLimit] = useState(DIFF_ROW_LIMIT);
  const { rows, hidden } = limitDiffRows(file.lines, limit);
  if (file.binary) {
    return (
      <Alert
        type="info"
        showIcon
        title="File nhị phân"
        description="Không hiển thị nội dung của file nhị phân. Chỉ biết là file đã thay đổi."
      />
    );
  }
  if (file.lines.length === 0) {
    return (
      <Typography.Text type="secondary">
        Không có dòng nào thay đổi (ví dụ chỉ đổi quyền hoặc tên file).
      </Typography.Text>
    );
  }
  return (
    <>
      <div
        className="dwp-diff"
        role="region"
        aria-label={`Diff của ${file.path || 'file'}`}
        tabIndex={0}
      >
        {rows.map((line, index) => (
          <div key={index} className={`dwp-diff-line is-${line.kind}`}>
            <span className="dwp-diff-no" aria-hidden="true">
              {line.oldNo ?? ''}
            </span>
            <span className="dwp-diff-no" aria-hidden="true">
              {line.newNo ?? ''}
            </span>
            <span className="dwp-diff-sym" aria-hidden="true">
              {diffSymbols[line.kind]}
            </span>
            <code className="dwp-diff-text">
              <span className="dwp-visually-hidden">{diffSpoken[line.kind]}</span>
              {line.text}
            </code>
          </div>
        ))}
      </div>
      <Typography.Text type="secondary" className="dwp-diff-hint">
        Focus vào khung diff rồi dùng mũi tên, PageUp/PageDown, Home/End để cuộn.
      </Typography.Text>
      {hidden > 0 ? (
        <div className="dwp-git-more">
          <Typography.Text type="secondary">
            Đang hiển thị {rows.length} / {file.lines.length} dòng.
          </Typography.Text>
          <Button onClick={() => setLimit((current) => current + DIFF_ROW_LIMIT)}>
            Hiển thị thêm {Math.min(hidden, DIFF_ROW_LIMIT)} dòng
          </Button>
        </div>
      ) : null}
    </>
  );
}

/** Loads and shows the diff of the selected change. */
export function DiffPanel({ target, entry }: { target: GitOwner; entry: ChangeEntry | null }) {
  const staged = entry?.area === 'staged';
  const path = entry?.path ?? null;
  const diff = useQuery({
    queryKey: gitKeys.diff(target, path, staged),
    queryFn: () => getGitDiff(target, path, staged),
    enabled: path !== null,
  });
  const files = useMemo(() => (diff.data ? parseUnifiedDiff(diff.data.patch) : []), [diff.data]);
  const summary = diff.data?.files[0];
  const file = files.find((item) => item.path === path) ?? files[0];

  return (
    <section className="dwp-project-panel" aria-labelledby="git-diff-heading">
      <Typography.Title level={2} id="git-diff-heading" className="dwp-project-section-title">
        Diff{entry ? ` · ${entry.path}` : ''}
      </Typography.Title>
      {entry === null ? (
        <EmptyState
          compact
          title="Chọn một file để xem diff"
          description="Chọn file ở danh sách thay đổi."
        />
      ) : diff.isPending ? (
        <LoadingState label="Đang tải diff" />
      ) : diff.isError ? (
        <ErrorState
          title="Không tải được diff"
          description={describeGitError(diff.error).description}
          onRetry={() => void diff.refetch()}
        />
      ) : (
        <>
          <Typography.Text type="secondary">
            {entry.area === 'staged' ? 'Thay đổi đã stage (so với HEAD)' : 'Thay đổi chưa stage'}
            {summary && summary.additions !== null && summary.deletions !== null
              ? ` · ${summary.additions} dòng thêm (+), ${summary.deletions} dòng xóa (−)`
              : ''}
          </Typography.Text>
          {diff.data.truncated ? (
            <Alert
              type="warning"
              showIcon
              title="Diff quá lớn nên đã bị cắt"
              description="Chỉ hiển thị phần đầu của diff. Dùng git diff trong terminal để xem đầy đủ."
            />
          ) : null}
          {file ? (
            <DiffView key={`${entry.area}:${entry.path}`} file={file} />
          ) : summary?.binary ? (
            <Alert
              type="info"
              showIcon
              title="File nhị phân"
              description="Không hiển thị nội dung của file nhị phân."
            />
          ) : (
            <EmptyState
              compact
              title="Chưa có diff để hiển thị"
              description={
                entry.area === 'untracked'
                  ? 'File chưa được theo dõi: stage file để Git ghi nhận và xem nội dung thêm mới.'
                  : 'Không có thay đổi nào ở file này.'
              }
            />
          )}
        </>
      )}
    </section>
  );
}
