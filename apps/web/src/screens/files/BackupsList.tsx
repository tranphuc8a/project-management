import { HistoryOutlined } from '@ant-design/icons';
import { Button, Popconfirm, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FileBackupDto, FileWriteResultDto } from '@dwp/contracts';
import { fileKeys, listFileBackups, restoreFileBackup } from '../../api/files';
import { useT } from '../../i18n';
import { EmptyState, ErrorState, InlineError, LoadingState } from '../../design-system';
import { formatTimestamp } from '../environments/env-model';
import {
  conflictFromError,
  describeBackupReason,
  describeFileError,
  formatSize,
} from './files-model';

/**
 * Recoverable copies of the file (one is made before every overwrite). Restoring needs a
 * confirmation that states what it replaces; the current version is backed up first.
 */
export function BackupsList({
  projectId,
  path,
  etag,
  dirty,
  onRestored,
}: {
  projectId: string;
  path: string;
  /** Etag of the version the editor shows; the server refuses the restore when disk differs. */
  etag: string | null;
  dirty: boolean;
  onRestored: (result: FileWriteResultDto) => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const backups = useQuery({
    queryKey: fileKeys.backups(projectId, path),
    queryFn: () => listFileBackups(projectId, path),
    retry: false,
  });
  const restore = useMutation({
    mutationFn: (backup: FileBackupDto) =>
      restoreFileBackup(projectId, { path, backupId: backup.id, etag }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: fileKeys.backups(projectId, path) });
      onRestored(result);
    },
  });

  const failure = restore.error;
  const conflicted = failure ? conflictFromError(failure) : null;

  return (
    <section className="dwp-files-backups" aria-labelledby="files-backups-heading">
      <Typography.Title level={3} id="files-backups-heading" className="dwp-exec-heading">
        <HistoryOutlined aria-hidden="true" /> {t('files.backups.title')}
      </Typography.Title>
      {failure ? (
        <InlineError
          title={conflicted ? t('files.backups.conflictTitle') : describeFileError(failure).title}
          description={
            conflicted ? t('files.backups.conflictDesc') : describeFileError(failure).description
          }
        />
      ) : null}
      {backups.isPending ? (
        <LoadingState label={t('files.backups.loading')} />
      ) : backups.isError ? (
        <ErrorState
          title={t('files.backups.loadError')}
          description={describeFileError(backups.error).description}
          onRetry={() => void backups.refetch()}
        />
      ) : backups.data.backups.length === 0 ? (
        <EmptyState
          compact
          title={t('files.backups.empty')}
          description={t('files.backups.emptyHint')}
        />
      ) : (
        <ul className="dwp-exec-list" aria-label={t('files.backups.title')}>
          {backups.data.backups.map((backup) => (
            <li key={backup.id} className="dwp-exec-row">
              <div className="dwp-exec-row-main">
                <strong>{formatTimestamp(backup.createdAt)}</strong>
                <span className="dwp-exec-row-meta">
                  {describeBackupReason(backup.reason)} · {formatSize(backup.size)}
                </span>
              </div>
              <Popconfirm
                title={t('files.backups.confirmTitle', { time: formatTimestamp(backup.createdAt) })}
                description={
                  <span className="dwp-ws-confirm">
                    {t('files.backups.confirmBody')}
                    {dirty ? t('files.backups.confirmDirty') : ''}
                  </span>
                }
                okText={t('files.backups.restore')}
                cancelText={t('files.btn.cancel')}
                onConfirm={() => restore.mutate(backup)}
              >
                <Button
                  size="small"
                  loading={restore.isPending && restore.variables?.id === backup.id}
                  aria-label={t('files.backups.restoreAria', {
                    time: formatTimestamp(backup.createdAt),
                  })}
                >
                  {t('files.backups.restore')}
                </Button>
              </Popconfirm>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
