import { useState } from 'react';
import { DownloadOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Typography } from 'antd';
import { exportConfig } from '../../api/backup';
import { translate, useT } from '../../i18n';
import { downloadJson } from '../environments/download';
import {
  describeBackupError,
  envOverrideWarning,
  exportFileName,
  secretExportConsequence,
  type BackupFailure,
} from './settings-model';
import './settings.css';

/**
 * Export the configuration. By default no secret value is in the file (SC-009). Including secrets
 * needs a ticked, spelled-out confirmation; the server audits it. The exported snapshot is only
 * handed to the download and not kept in memory.
 */
export function ExportPanel() {
  const { t } = useT();
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [failure, setFailure] = useState<BackupFailure | null>(null);

  const run = async () => {
    setPending(true);
    setFailure(null);
    setDone(null);
    try {
      const snapshot = await exportConfig({ includeSecrets });
      const fileName = exportFileName(includeSecrets ? 'plaintext' : 'none');
      downloadJson(fileName, snapshot);
      setDone(
        includeSecrets
          ? translate('settings.export.doneSecrets', { file: fileName })
          : translate('settings.export.done', { file: fileName }),
      );
    } catch (error) {
      setFailure(describeBackupError(error));
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="dwp-exec-panel" aria-labelledby="export-heading">
      <Typography.Title level={3} id="export-heading" className="dwp-exec-heading">
        {t('settings.export.heading')}
      </Typography.Title>
      <Typography.Paragraph className="dwp-set-line">
        {t('settings.export.introPre')} <strong>{t('settings.export.introStrong')}</strong>
        {t('settings.export.introPost')}
      </Typography.Paragraph>
      <Alert
        type="warning"
        showIcon
        title={t('settings.export.overrideTitle')}
        description={envOverrideWarning()}
      />
      <Checkbox
        checked={includeSecrets}
        onChange={(event) => {
          setIncludeSecrets(event.target.checked);
          setAcknowledged(false);
        }}
      >
        {t('settings.export.withSecrets')}
      </Checkbox>
      {includeSecrets ? (
        <>
          <Alert
            type="error"
            showIcon
            title={t('settings.export.secretTitle')}
            description={secretExportConsequence()}
          />
          <Checkbox
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
          >
            {t('settings.export.acknowledge')}
          </Checkbox>
        </>
      ) : null}
      <div>
        <Button
          type="primary"
          danger={includeSecrets}
          icon={<DownloadOutlined aria-hidden="true" />}
          loading={pending}
          disabled={includeSecrets && !acknowledged}
          onClick={() => void run()}
        >
          {includeSecrets ? t('settings.export.buttonSecrets') : t('settings.export.button')}
        </Button>
      </div>
      {done ? <Alert type="success" showIcon role="status" title={done} /> : null}
      {failure ? (
        <Alert
          type="error"
          showIcon
          role="alert"
          title={failure.title}
          description={failure.description}
        />
      ) : null}
    </section>
  );
}
