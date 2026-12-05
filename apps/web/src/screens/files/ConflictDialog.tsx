import { useState } from 'react';
import { Alert, Button, Checkbox, Modal, Typography } from 'antd';
import { useMutation } from '@tanstack/react-query';
import { readFile } from '../../api/files';
import { useT } from '../../i18n';
import { LoadingState } from '../../design-system';
import { formatTimestamp } from '../environments/env-model';
import {
  conflictKind,
  describeConflict,
  describeFileError,
  lineDiffSummary,
  shortEtag,
  splitLines,
  type ConflictInfo,
} from './files-model';

const PREVIEW_LINES = 200;

/**
 * Shown when a save is refused with 409: nothing was written. The user can look at the version on
 * disk, reload it (dropping their edit) or overwrite it after an explicit confirmation. One
 * dialog, no nesting: the overwrite confirmation is a checkbox in place.
 */
export function ConflictDialog({
  projectId,
  conflict,
  baseEtag,
  mine,
  saving,
  saveError,
  onReload,
  onOverwrite,
  onClose,
}: {
  projectId: string;
  conflict: ConflictInfo;
  /** Etag the edit started from (`null` when creating a new file). */
  baseEtag: string | null;
  mine: string;
  saving: boolean;
  saveError: string | null;
  onReload: () => void;
  onOverwrite: (etag: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const [confirmed, setConfirmed] = useState(false);
  const kind = conflictKind(conflict, baseEtag);
  const text = describeConflict(kind);
  const disk = useMutation({ mutationFn: () => readFile(projectId, conflict.path) });
  const summary = disk.data ? lineDiffSummary(mine, disk.data.content) : null;
  const overwriteLabel =
    kind === 'deleted' ? t('files.conflict.labelRecreate') : t('files.conflict.labelOverwrite');

  return (
    <Modal
      open
      title={t('files.conflict.dialogTitle')}
      onCancel={onClose}
      mask={{ closable: false }}
      footer={
        <>
          <Button onClick={onClose}>{t('files.conflict.keepEditing')}</Button>
          <Button onClick={onReload} disabled={kind === 'deleted'}>
            {t('files.conflict.reload')}
          </Button>
          <Button
            type="primary"
            danger
            disabled={!confirmed}
            loading={saving}
            onClick={() => onOverwrite(conflict.currentEtag)}
          >
            {kind === 'deleted'
              ? t('files.conflict.confirmRecreate')
              : t('files.conflict.confirmOverwrite')}
          </Button>
        </>
      }
    >
      <Alert type="warning" showIcon title={text.title} description={text.description} />
      <dl className="dwp-files-conflict-meta">
        <div>
          <dt>{t('files.conflict.metaFile')}</dt>
          <dd>
            <code>{conflict.path}</code>
          </dd>
        </div>
        <div>
          <dt>{t('files.conflict.metaDisk')}</dt>
          <dd>
            {conflict.currentEtag
              ? t('files.conflict.diskInfo', {
                  time: formatTimestamp(conflict.currentMtimeMs),
                  etag: shortEtag(conflict.currentEtag),
                })
              : t('files.conflict.diskGone')}
          </dd>
        </div>
      </dl>

      {conflict.currentEtag ? (
        <div className="dwp-files-conflict-view">
          <Button loading={disk.isPending} onClick={() => disk.mutate()}>
            {t('files.conflict.viewDisk')}
          </Button>
          {disk.isPending ? <LoadingState label={t('files.conflict.readingDisk')} /> : null}
          {disk.isError ? (
            <Alert
              type="error"
              showIcon
              role="alert"
              title={describeFileError(disk.error).title}
              description={describeFileError(disk.error).description}
            />
          ) : null}
          {disk.data && summary ? (
            <>
              <Typography.Text role="status">
                {summary.same
                  ? t('files.conflict.same')
                  : `${t('files.conflict.diff', { added: summary.added, removed: summary.removed })}${
                      summary.firstChangedLine
                        ? t('files.conflict.diffFirst', { line: summary.firstChangedLine })
                        : ''
                    }.`}
              </Typography.Text>
              <pre
                className="dwp-files-disk-preview"
                tabIndex={0}
                aria-label={t('files.conflict.previewAria')}
              >
                {splitLines(disk.data.content).slice(0, PREVIEW_LINES).join('\n')}
                {splitLines(disk.data.content).length > PREVIEW_LINES
                  ? t('files.conflict.previewMore', {
                      n: splitLines(disk.data.content).length - PREVIEW_LINES,
                    })
                  : ''}
              </pre>
            </>
          ) : null}
        </div>
      ) : null}

      <div className="dwp-files-conflict-confirm">
        <Checkbox checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)}>
          {kind === 'deleted' ? t('files.conflict.ackRecreate') : t('files.conflict.ackOverwrite')}
        </Checkbox>
        <Typography.Text type="secondary" className="dwp-files-hint">
          {t('files.conflict.hint', { label: overwriteLabel })}
        </Typography.Text>
      </div>
      {saveError ? <Alert type="error" showIcon role="alert" title={saveError} /> : null}
    </Modal>
  );
}
