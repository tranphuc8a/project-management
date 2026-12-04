import { useState } from 'react';
import { DownloadOutlined, SaveOutlined } from '@ant-design/icons';
import { Button, Tag, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BackupFileDto } from '@dwp/contracts';
import { backupKeys, createBackup, getBackup, listBackups } from '../../api/backup';
import { EmptyState, ErrorState, InlineError, LoadingState } from '../../design-system';
import { useT } from '../../i18n';
import { downloadJson } from '../environments/download';
import { formatTimestamp } from '../environments/env-model';
import { describeBackupError, formatBytes } from './settings-model';
import './settings.css';

/** Backup files of the portal (manual `backup-*` and automatic `pre-restore-*`). */
export function BackupList({
  onRestoreFrom,
}: {
  onRestoreFrom: (name: string, snapshot: unknown) => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const backups = useQuery({ queryKey: backupKeys.list, queryFn: listBackups });
  const create = useMutation({
    mutationFn: createBackup,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: backupKeys.all }),
  });
  const fetchOne = useMutation({
    mutationFn: async (variables: { backup: BackupFileDto; action: 'download' | 'restore' }) => {
      setBusy(`${variables.action}:${variables.backup.name}`);
      const snapshot = await getBackup(variables.backup.name);
      return { ...variables, snapshot };
    },
    onSuccess: ({ backup, action, snapshot }) => {
      if (action === 'download') downloadJson(backup.name, snapshot);
      else onRestoreFrom(backup.name, snapshot);
    },
    onSettled: () => setBusy(null),
  });

  const items = backups.data?.backups ?? [];
  const failure = create.error ?? fetchOne.error;

  return (
    <section className="dwp-exec-panel" aria-labelledby="backups-heading">
      <div className="dwp-projects-toolbar">
        <Typography.Title level={3} id="backups-heading" className="dwp-exec-heading">
          {t('settings.backups.heading')}
        </Typography.Title>
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          icon={<SaveOutlined aria-hidden="true" />}
          loading={create.isPending}
          onClick={() => create.mutate()}
        >
          {t('settings.backups.create')}
        </Button>
      </div>
      <Typography.Text type="secondary" className="dwp-set-line">
        <code>{'backup-*'}</code> {t('settings.backups.noteManual')} <code>{'pre-restore-*'}</code>{' '}
        {t('settings.backups.notePre')}
      </Typography.Text>
      {failure ? (
        <InlineError
          title={describeBackupError(failure).title}
          description={describeBackupError(failure).description}
        />
      ) : null}
      {create.isSuccess ? (
        <Typography.Text role="status">
          {t('settings.backups.created', { name: create.data.name })}
        </Typography.Text>
      ) : null}
      {backups.isPending ? (
        <LoadingState label={t('settings.backups.loading')} />
      ) : backups.isError ? (
        <ErrorState
          title={t('settings.backups.loadFailed')}
          description={describeBackupError(backups.error).description}
          onRetry={() => void backups.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          compact
          title={t('settings.backups.empty')}
          description={t('settings.backups.emptyHint')}
        />
      ) : (
        <ul className="dwp-exec-list" aria-label={t('settings.backups.listAria')}>
          {items.map((backup) => (
            <li key={backup.name} className="dwp-exec-row" data-backup-kind={backup.kind}>
              <div className="dwp-exec-row-main">
                <div className="dwp-exec-row-meta">
                  <strong className="dwp-set-code">{backup.name}</strong>
                  <Tag>
                    {backup.kind === 'pre-restore'
                      ? t('settings.backups.kindPre')
                      : t('settings.backups.kindManual')}
                  </Tag>
                </div>
                <span className="dwp-exec-row-meta">
                  {formatTimestamp(backup.createdAt)} · {formatBytes(backup.sizeBytes)}
                </span>
              </div>
              <div className="dwp-set-actions">
                <Button
                  size="small"
                  icon={<DownloadOutlined aria-hidden="true" />}
                  loading={busy === `download:${backup.name}`}
                  onClick={() => fetchOne.mutate({ backup, action: 'download' })}
                  aria-label={t('settings.backups.downloadAria', { name: backup.name })}
                >
                  {t('settings.backups.download')}
                </Button>
                <Button
                  size="small"
                  loading={busy === `restore:${backup.name}`}
                  onClick={() => fetchOne.mutate({ backup, action: 'restore' })}
                  aria-label={t('settings.backups.restoreAria', { name: backup.name })}
                >
                  {t('settings.backups.restore')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
