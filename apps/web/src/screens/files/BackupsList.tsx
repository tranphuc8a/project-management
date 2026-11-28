import { HistoryOutlined } from '@ant-design/icons';
import { Button, Popconfirm, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FileBackupDto, FileWriteResultDto } from '@dwp/contracts';
import { fileKeys, listFileBackups, restoreFileBackup } from '../../api/files';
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
        <HistoryOutlined aria-hidden="true" /> Bản sao phục hồi
      </Typography.Title>
      {failure ? (
        <InlineError
          title={
            conflicted
              ? 'File đã đổi trên đĩa nên chưa khôi phục'
              : describeFileError(failure).title
          }
          description={
            conflicted
              ? 'Tải lại file để thấy bản mới nhất rồi khôi phục lại.'
              : describeFileError(failure).description
          }
        />
      ) : null}
      {backups.isPending ? (
        <LoadingState label="Đang tải bản sao" />
      ) : backups.isError ? (
        <ErrorState
          title="Không tải được bản sao phục hồi"
          description={describeFileError(backups.error).description}
          onRetry={() => void backups.refetch()}
        />
      ) : backups.data.backups.length === 0 ? (
        <EmptyState
          compact
          title="Chưa có bản sao nào"
          description="Mỗi lần ghi đè file, portal giữ lại bản cũ ở đây."
        />
      ) : (
        <ul className="dwp-exec-list" aria-label="Bản sao phục hồi">
          {backups.data.backups.map((backup) => (
            <li key={backup.id} className="dwp-exec-row">
              <div className="dwp-exec-row-main">
                <strong>{formatTimestamp(backup.createdAt)}</strong>
                <span className="dwp-exec-row-meta">
                  {describeBackupReason(backup.reason)} · {formatSize(backup.size)}
                </span>
              </div>
              <Popconfirm
                title={`Khôi phục bản sao lúc ${formatTimestamp(backup.createdAt)}?`}
                description={
                  <span className="dwp-ws-confirm">
                    Nội dung hiện tại trên đĩa sẽ được sao lưu rồi bị thay bằng bản này.
                    {dirty ? ' Thay đổi chưa lưu trong trình sửa sẽ mất.' : ''}
                  </span>
                }
                okText="Khôi phục"
                cancelText="Hủy"
                onConfirm={() => restore.mutate(backup)}
              >
                <Button
                  size="small"
                  loading={restore.isPending && restore.variables?.id === backup.id}
                  aria-label={`Khôi phục bản sao lúc ${formatTimestamp(backup.createdAt)}`}
                >
                  Khôi phục
                </Button>
              </Popconfirm>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
