import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Alert, Button, Typography } from 'antd';
import { DownOutlined, RightOutlined } from '@ant-design/icons';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { GitCommitDetail, GitDiffFile } from '@dwp/contracts';
import { getCommitDetail, gitAdvancedKeys } from '../../../api/git-advanced';
import type { GitTarget } from '../../../api/git-target';
import { EmptyState, ErrorState, LoadingState } from '../../../design-system';
import { useT } from '../../../i18n';
import { DiffHeader, FileStepButtons } from '../DiffPanel';
import { DiffFileView } from '../DiffViewer';
import { splitPath } from '../changes-model';
import { describeGitError, formatCommitTime, parseUnifiedDiff } from '../git-model';
import { VirtualRows, type RowProps, type VirtualRowsApi } from '../panes/VirtualRows';
import { RefChip } from './AdvancedShared';
import { changeKindOf, shortSha } from './advanced-model';
import './advanced.css';

export const COMMIT_FILE_ROW_HEIGHT = 28;

/** The detail of a commit: metadata, the files it changed and (up to 256 KB of) its patch. */
export function useCommitDetail(target: GitTarget, sha: string | null) {
  return useQuery({
    queryKey: gitAdvancedKeys.commit(target, sha ?? '', null),
    queryFn: () => getCommitDetail(target, sha as string),
    enabled: sha !== null,
  });
}

/** The file to show for a commit: the chosen one when it is still in the list, else the first. */
export function pickFile(files: readonly GitDiffFile[], path: string | null): string | null {
  return path && files.some((file) => file.path === path) ? path : (files[0]?.path ?? null);
}

/**
 * Files a commit changed, one 28px row each with its letter, name and +/-: the answer to "what
 * did this commit change". Windowed, arrow keys move the selection (the diff follows).
 */
export function CommitFilesList({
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
  const { t } = useT();
  const api = useRef<VirtualRowsApi | null>(null);
  const focusPath = useRef<string | null>(null);
  const selectedIndex = files.findIndex((file) => file.path === selectedPath);

  useEffect(() => {
    const path = focusPath.current;
    if (path === null) return;
    const element = api.current?.element?.querySelector<HTMLElement>(
      `[data-path="${CSS.escape(path)}"] .dwp-cfile-select`,
    );
    if (element) {
      focusPath.current = null;
      element.focus();
    }
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!(event.target as HTMLElement).classList.contains('dwp-cfile-select')) return;
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    const next = files[selectedIndex + step];
    if (!next) return;
    event.preventDefault();
    focusPath.current = next.path;
    api.current?.scrollToIndex(selectedIndex + step);
    onSelect(next.path);
  };

  if (files.length === 0) {
    return (
      <Typography.Text type="secondary" className="dwp-changes-empty">
        {t('repo.history.noFiles')}
      </Typography.Text>
    );
  }
  const activeIndex = selectedIndex === -1 ? 0 : selectedIndex;
  return (
    <VirtualRows
      label={label}
      className="dwp-commit-files"
      count={files.length}
      rowHeight={COMMIT_FILE_ROW_HEIGHT}
      keepIndex={activeIndex}
      apiRef={api}
      onKeyDown={onKeyDown}
      renderRow={(index: number, props: RowProps) => {
        const file = files[index];
        if (!file) return null;
        const kind = changeKindOf(file.kind);
        const selected = file.path === selectedPath;
        const { dir, name } = splitPath(file.path);
        return (
          <div
            key={file.path}
            role="row"
            {...props}
            data-path={file.path}
            aria-selected={selected}
            className={`dwp-cfile${selected ? ' is-selected' : ''}`}
          >
            <div role="gridcell" className="dwp-cfile-main">
              <button
                type="button"
                className="dwp-cfile-select"
                tabIndex={index === activeIndex ? 0 : -1}
                aria-current={selected ? 'true' : undefined}
                title={file.originalPath ? `${file.originalPath} → ${file.path}` : file.path}
                onClick={() => onSelect(file.path)}
              >
                {/* The name is one piece of text; the visible parts are for the eye only (a flex
                    row would read as "src/ search.ts"). */}
                <span className="dwp-visually-hidden">
                  {`${kind.label}: ${file.originalPath ? `${file.originalPath} → ` : ''}${file.path}, ${
                    file.binary
                      ? t('repo.history.binary')
                      : `+${file.additions ?? 0} ${t('repo.diff.additions')}, −${file.deletions ?? 0} ${t('repo.diff.deletions')}`
                  }`}
                </span>
                <span
                  className={`dwp-git-kind is-${file.kind}`}
                  aria-hidden="true"
                  title={kind.label}
                >
                  {kind.letter}
                </span>
                <span className="dwp-cfile-path" aria-hidden="true">
                  {file.originalPath ? (
                    <span className="dwp-cfile-dir">{`${file.originalPath} → `}</span>
                  ) : null}
                  {dir ? <span className="dwp-cfile-dir">{dir}</span> : null}
                  <strong className="dwp-cfile-name">{name}</strong>
                </span>
                <span className="dwp-adv-file-stat" aria-hidden="true">
                  {file.binary
                    ? t('repo.history.binary')
                    : `+${file.additions ?? 0} −${file.deletions ?? 0}`}
                </span>
              </button>
            </div>
          </div>
        );
      }}
    />
  );
}

/**
 * Middle pane of the History tab: the commit's subject, sha, actions, a fold-away "Thông tin
 * commit" and then the list of changed files. Auto-selects the first file.
 */
export function CommitInspector({
  detail,
  path,
  onPath,
  actions,
  onSelectSha,
  empty,
}: {
  detail: UseQueryResult<GitCommitDetail>;
  path: string | null;
  onPath: (path: string) => void;
  /** The commit action menu, rendered in the header so it is reachable by keyboard. */
  actions?: (detail: GitCommitDetail) => ReactNode;
  onSelectSha?: (sha: string) => void;
  /** Shown while no commit is selected. */
  empty?: ReactNode;
}) {
  const { t } = useT();
  const [info, setInfo] = useState(false);
  if (empty) return <>{empty}</>;
  if (detail.isPending) return <LoadingState label={t('repo.history.loadingCommit')} />;
  if (detail.isError) {
    return (
      <ErrorState
        title={t('repo.history.commitError')}
        description={describeGitError(detail.error).description}
        onRetry={() => void detail.refetch()}
      />
    );
  }
  const commit = detail.data;
  const selectedPath = pickFile(commit.files, path);
  return (
    <section
      className="dwp-inspector"
      aria-label={t('repo.history.commitRegion', { sha: commit.shortSha })}
    >
      <div className="dwp-inspector-head">
        <h3 className="dwp-inspector-title" title={commit.subject}>
          {commit.subject}
        </h3>
        <div className="dwp-inspector-sub">
          <Typography.Text
            code
            copyable={{
              text: commit.sha,
              tooltips: [t('repo.history.copySha'), t('repo.history.copied')],
            }}
          >
            {commit.shortSha}
          </Typography.Text>
          <span className="dwp-inspector-author">{commit.authorName}</span>
          <time dateTime={commit.authoredAt}>{formatCommitTime(commit.authoredAt)}</time>
          <span className="dwp-inspector-actions">{actions?.(commit)}</span>
        </div>
        <button
          type="button"
          className="dwp-commit-toggle"
          aria-expanded={info}
          onClick={() => setInfo((value) => !value)}
        >
          {info ? <DownOutlined aria-hidden="true" /> : <RightOutlined aria-hidden="true" />}
          <span>{t('repo.history.info')}</span>
        </button>
      </div>
      {info ? (
        <div className="dwp-inspector-info dwp-scroll">
          <dl className="dwp-adv-meta">
            <div>
              <dt>{t('repo.history.sha')}</dt>
              <dd>
                <code>{commit.sha}</code>
              </dd>
            </div>
            <div>
              <dt>{t('repo.history.author')}</dt>
              <dd>
                {commit.authorName} &lt;{commit.authorEmail}&gt; ·{' '}
                {formatCommitTime(commit.authoredAt)}
              </dd>
            </div>
            {commit.committerEmail !== commit.authorEmail ? (
              <div>
                <dt>{t('repo.history.committer')}</dt>
                <dd>
                  {commit.committerName} · {formatCommitTime(commit.committedAt)}
                </dd>
              </div>
            ) : null}
            <div>
              <dt>
                {commit.parents.length > 1
                  ? t('repo.history.parentsMerge')
                  : t('repo.history.parents')}
              </dt>
              <dd>
                {commit.parents.length === 0
                  ? t('repo.history.rootCommit')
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
                <dt>{t('repo.history.refs')}</dt>
                <dd className="dwp-adv-refs">
                  {commit.refs.map((ref) => (
                    <RefChip key={`${ref.kind}:${ref.fullName}`} gitRef={ref} />
                  ))}
                </dd>
              </div>
            ) : null}
          </dl>
          {commit.body.trim() ? <pre className="dwp-adv-body">{commit.body.trim()}</pre> : null}
        </div>
      ) : null}
      <Typography.Text type="secondary" role="status" className="dwp-inspector-stats">
        {t('repo.history.statsLine', {
          files: commit.stats.files,
          additions: commit.stats.additions,
          deletions: commit.stats.deletions,
        })}
        {commit.parents.length > 1 ? ` · ${t('repo.history.firstParent')}` : ''}
      </Typography.Text>
      <CommitFilesList
        files={commit.files}
        selectedPath={selectedPath}
        onSelect={onPath}
        label={t('repo.history.filesLabel')}
      />
    </section>
  );
}

/** The diff of the selected file of a commit; the patch comes with the detail, or one request per file. */
export function CommitDiffPane({
  target,
  sha,
  detail,
  path,
  onStep,
  toolbar,
  empty,
}: {
  target: GitTarget;
  sha: string | null;
  detail: UseQueryResult<GitCommitDetail>;
  path: string | null;
  onStep: (direction: 1 | -1) => void;
  toolbar?: ReactNode;
  empty?: ReactNode;
}) {
  const { t } = useT();
  const commit = detail.data ?? null;
  const selectedPath = commit ? pickFile(commit.files, path) : null;
  const summary = commit?.files.find((file) => file.path === selectedPath) ?? null;
  const parsed = useMemo(() => (commit ? parseUnifiedDiff(commit.patch) : []), [commit]);
  const inPatch = parsed.find((item) => item.path === selectedPath) ?? null;
  // The commit's patch is cut at 256 KB: a file that fell outside gets its own request (and limit).
  const needsOwn =
    commit !== null &&
    selectedPath !== null &&
    inPatch === null &&
    commit.truncated &&
    summary?.binary !== true;
  const own = useQuery({
    queryKey: gitAdvancedKeys.commit(target, sha ?? '', selectedPath),
    queryFn: () => getCommitDetail(target, sha as string, selectedPath as string),
    enabled: needsOwn,
  });
  const ownParsed = useMemo(() => (own.data ? parseUnifiedDiff(own.data.patch) : []), [own.data]);
  const file = inPatch ?? ownParsed.find((item) => item.path === selectedPath) ?? null;
  const truncated = (needsOwn ? own.data?.truncated : commit?.truncated) ?? false;

  return (
    <section className="dwp-diff-pane" aria-label={t('repo.diff.title')}>
      <DiffHeader
        title={selectedPath ?? t('repo.diff.title')}
        additions={summary && !summary.binary ? (summary.additions ?? 0) : null}
        deletions={summary && !summary.binary ? (summary.deletions ?? 0) : null}
      >
        <FileStepButtons onStep={onStep} disabled={!commit || commit.files.length < 2} />
        {toolbar}
      </DiffHeader>
      <div className="dwp-diff-body">
        {empty ??
          (detail.isPending ? (
            <LoadingState label={t('repo.diff.loading')} />
          ) : detail.isError ? (
            <EmptyState compact title={t('repo.history.commitError')} />
          ) : selectedPath === null ? (
            <EmptyState compact title={t('repo.history.noFiles')} />
          ) : needsOwn && own.isPending ? (
            <LoadingState label={t('repo.diff.loading')} />
          ) : (
            <>
              {truncated ? (
                <Alert
                  type="warning"
                  showIcon
                  title={t('repo.diff.truncated.title')}
                  description={t('repo.history.truncated')}
                />
              ) : null}
              {summary?.binary ? (
                <Alert
                  type="info"
                  showIcon
                  title={t('repo.diff.binary.title')}
                  description={t('repo.diff.binary.description')}
                />
              ) : file ? (
                <DiffFileView key={`${sha}:${selectedPath}`} file={file} onFileStep={onStep} />
              ) : (
                <EmptyState
                  compact
                  title={t('repo.diff.none.title')}
                  description={
                    truncated ? t('repo.history.outsideTruncated') : t('repo.history.modeOnly')
                  }
                />
              )}
            </>
          ))}
      </div>
    </section>
  );
}

/**
 * The diff of one file out of a patch that came with a stash or a comparison (one request, up to
 * 256 KB): the same header (file, +/-, step buttons, layout switch) and body as the other diff panes.
 */
export function PatchDiffPane({
  title,
  patch,
  files,
  truncated,
  loading,
  path,
  onStep,
  toolbar,
  emptyTitle,
}: {
  title: string;
  patch: string;
  files: readonly GitDiffFile[];
  truncated: boolean;
  loading: boolean;
  path: string | null;
  onStep: (direction: 1 | -1) => void;
  toolbar?: ReactNode;
  emptyTitle: string;
}) {
  const parsed = useMemo(() => parseUnifiedDiff(patch), [patch]);
  const summary = files.find((file) => file.path === path) ?? null;
  const file = parsed.find((item) => item.path === path) ?? null;
  return (
    <section className="dwp-diff-pane" aria-label={title}>
      <DiffHeader
        title={path ?? 'Diff'}
        additions={summary && !summary.binary ? (summary.additions ?? 0) : null}
        deletions={summary && !summary.binary ? (summary.deletions ?? 0) : null}
      >
        <FileStepButtons onStep={onStep} disabled={files.length < 2} />
        {toolbar}
      </DiffHeader>
      <div className="dwp-diff-body">
        {loading ? (
          <LoadingState label="Đang tải diff" />
        ) : path === null ? (
          <EmptyState compact title={emptyTitle} />
        ) : (
          <>
            {truncated ? (
              <Alert
                type="warning"
                showIcon
                title="Patch bị cắt"
                description="Chỉ phần đầu của patch được hiển thị; file nằm ngoài phần đó không có diff ở đây."
              />
            ) : null}
            {summary?.binary ? (
              <Alert
                type="info"
                showIcon
                title="File nhị phân"
                description="Không hiển thị diff cho file nhị phân."
              />
            ) : file ? (
              <DiffFileView key={path} file={file} onFileStep={onStep} />
            ) : (
              <EmptyState compact title="Không có diff để hiển thị cho file này" />
            )}
          </>
        )}
      </div>
    </section>
  );
}
