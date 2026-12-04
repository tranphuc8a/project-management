import { useMemo, type ReactNode } from 'react';
import { Alert, Typography } from 'antd';
import type { GitDiffFile } from '@dwp/contracts';
import { EmptyState } from '../../../design-system';
import { useT } from '../../../i18n';
import { DiffView } from '../DiffViewer';
import { parseUnifiedDiff } from '../git-model';
import { changeKindOf } from './advanced-model';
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
  const { t } = useT();
  if (files.length === 0) {
    return <Typography.Text type="secondary">{t('adv.files.none')}</Typography.Text>;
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
                  t('adv.files.binary')
                ) : (
                  <>
                    <span>
                      +{file.additions ?? 0}
                      <span className="dwp-visually-hidden">{t('adv.files.addedLines')}</span>
                    </span>{' '}
                    <span>
                      −{file.deletions ?? 0}
                      <span className="dwp-visually-hidden">{t('adv.files.removedLines')}</span>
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
  const { t } = useT();
  const parsed = useMemo(() => parseUnifiedDiff(patch), [patch]);
  const summary = files.find((file) => file.path === selectedPath);
  const file = parsed.find((item) => item.path === selectedPath);
  return (
    <>
      {truncated ? (
        <Alert
          type="warning"
          showIcon
          title={t('adv.patch.tooLarge')}
          description={t('adv.patch.tooLargeHint')}
        />
      ) : null}
      {selectedPath === null ? (
        <EmptyState compact title={t('adv.patch.pick')} />
      ) : summary?.binary ? (
        <Alert
          type="info"
          showIcon
          title={t('adv.patch.binary')}
          description={t('adv.patch.binaryHint')}
        />
      ) : file ? (
        <DiffView key={selectedPath} file={file} />
      ) : (
        <EmptyState
          compact
          title={t('adv.patch.empty')}
          description={truncated ? t('adv.patch.outsideCut') : t('adv.patch.noLines')}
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
