import { useMemo, type ReactNode } from 'react';
import { Alert, Button, Tooltip } from 'antd';
import { ColumnWidthOutlined, DownOutlined, UpOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { getGitDiff, gitKeys, type GitOwner } from '../../api/git';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { formatBytes, useT } from '../../i18n';
import { useDiffMode } from './diff-mode';
import { DiffFileView } from './DiffViewer';
import { PaneToggle } from './panes/PaneToggle';
import { describeGitError, parseUnifiedDiff, type ChangeEntry } from './git-model';
import './repositories.css';

export { DiffView } from './DiffViewer';

/** Header strip of a diff pane: what is shown, its +/- counts and the pane's own buttons. */
export function DiffHeader({
  title,
  detail,
  additions,
  deletions,
  children,
}: {
  title: string;
  detail?: string | undefined;
  additions?: number | null;
  deletions?: number | null;
  children?: ReactNode;
}) {
  const { t } = useT();
  const counted =
    additions !== null && additions !== undefined && deletions !== null && deletions !== undefined;
  return (
    <div className="dwp-diff-head">
      <h3 className="dwp-diff-title" title={title}>
        {title}
      </h3>
      {detail ? <span className="dwp-diff-detail">{detail}</span> : null}
      {counted ? (
        <span className="dwp-diff-counts">
          <span>
            +{additions}
            <span className="dwp-visually-hidden"> {t('repo.diff.additions')}</span>
          </span>{' '}
          <span>
            −{deletions}
            <span className="dwp-visually-hidden"> {t('repo.diff.deletions')}</span>
          </span>
        </span>
      ) : null}
      <span className="dwp-diff-tools">
        {children}
        <DiffModeToggle />
      </span>
    </div>
  );
}

/** Switches every diff between one column and two (old | new). */
function DiffModeToggle() {
  const { t } = useT();
  const [mode, setMode] = useDiffMode();
  return (
    <PaneToggle
      label={t('git.diff.splitToggle')}
      pressed={mode === 'split'}
      icon={<ColumnWidthOutlined aria-hidden="true" />}
      onToggle={() => setMode(mode === 'split' ? 'unified' : 'split')}
    />
  );
}

/** Previous / next file buttons of a diff header. */
export function FileStepButtons({
  onStep,
  disabled,
}: {
  onStep: (direction: 1 | -1) => void;
  disabled?: boolean;
}) {
  const { t } = useT();
  return (
    <>
      <Tooltip title={t('repo.diff.prevFile')}>
        <Button
          size="small"
          type="text"
          disabled={disabled ?? false}
          icon={<UpOutlined aria-hidden="true" />}
          aria-label={t('repo.diff.prevFile')}
          onClick={() => onStep(-1)}
        />
      </Tooltip>
      <Tooltip title={t('repo.diff.nextFile')}>
        <Button
          size="small"
          type="text"
          disabled={disabled ?? false}
          icon={<DownOutlined aria-hidden="true" />}
          aria-label={t('repo.diff.nextFile')}
          onClick={() => onStep(1)}
        />
      </Tooltip>
    </>
  );
}

/** Loads and shows the diff of the selected change, filling the height of its pane. */
export function DiffPanel({
  target,
  entry,
  toolbar,
  onFileStep,
}: {
  target: GitOwner;
  entry: ChangeEntry | null;
  /** Extra buttons of the header (maximise, hide the file list). */
  toolbar?: ReactNode;
  onFileStep?: (direction: 1 | -1) => void;
}) {
  const { t } = useT();
  const staged = entry?.area === 'staged';
  // An untracked file has no `git diff`: the server shows its content as a new file.
  const untracked = entry?.area === 'untracked';
  const path = entry?.path ?? null;
  const diff = useQuery({
    queryKey: gitKeys.diff(target, path, staged, untracked),
    queryFn: () => getGitDiff(target, path, staged, untracked),
    enabled: path !== null,
  });
  const files = useMemo(() => (diff.data ? parseUnifiedDiff(diff.data.patch) : []), [diff.data]);
  const summary = diff.data?.files[0];
  const file = files.find((item) => item.path === path) ?? files[0];

  const header = (
    <DiffHeader
      title={entry ? entry.path : t('repo.diff.title')}
      detail={
        entry
          ? entry.area === 'staged'
            ? t('repo.diff.staged')
            : entry.area === 'untracked'
              ? t('repo.diff.untracked')
              : t('repo.diff.unstaged')
          : undefined
      }
      additions={summary?.additions ?? null}
      deletions={summary?.deletions ?? null}
    >
      {onFileStep ? <FileStepButtons onStep={onFileStep} disabled={entry === null} /> : null}
      {toolbar}
    </DiffHeader>
  );

  return (
    <section className="dwp-diff-pane" aria-label={t('repo.diff.title')}>
      {header}
      <div className="dwp-diff-body">
        {entry === null ? (
          <EmptyState
            compact
            title={t('repo.diff.pick.title')}
            description={t('repo.diff.pick.description')}
          />
        ) : diff.isPending ? (
          <LoadingState label={t('repo.diff.loading')} />
        ) : diff.isError ? (
          <ErrorState
            title={t('repo.diff.error')}
            description={describeGitError(diff.error).description}
            onRetry={() => void diff.refetch()}
          />
        ) : (
          <>
            {diff.data.truncated ? (
              diff.data.untracked ? (
                <Alert
                  type="warning"
                  showIcon
                  title={t('repo.diff.untracked.truncated.title')}
                  description={t('repo.diff.untracked.truncated.description', {
                    size: formatBytes(diff.data.size ?? null),
                  })}
                />
              ) : (
                <Alert
                  type="warning"
                  showIcon
                  title={t('repo.diff.truncated.title')}
                  description={t('repo.diff.truncated.description')}
                />
              )
            ) : null}
            {diff.data.untracked && file && file.binary ? (
              <Alert
                type="info"
                showIcon
                title={t('repo.diff.binary.title')}
                description={t('repo.diff.untracked.binary.description', {
                  size: formatBytes(diff.data.size ?? null),
                })}
              />
            ) : diff.data.untracked && file && file.lines.length === 0 ? (
              <EmptyState
                compact
                title={t('repo.diff.untracked.empty.title')}
                description={t('repo.diff.untracked.empty.description')}
              />
            ) : file ? (
              <DiffFileView
                key={`${entry.area}:${entry.path}`}
                file={file}
                {...(onFileStep ? { onFileStep } : {})}
              />
            ) : summary?.binary ? (
              <Alert
                type="info"
                showIcon
                title={t('repo.diff.binary.title')}
                description={t('repo.diff.binary.description')}
              />
            ) : (
              <EmptyState
                compact
                title={t('repo.diff.none.title')}
                description={t('repo.diff.none.unchanged')}
              />
            )}
          </>
        )}
      </div>
    </section>
  );
}
