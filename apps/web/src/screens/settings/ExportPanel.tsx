import { useState } from 'react';
import { DownloadOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Typography } from 'antd';
import { exportConfig } from '../../api/backup';
import { downloadJson } from '../environments/download';
import {
  describeBackupError,
  ENV_OVERRIDE_WARNING,
  exportFileName,
  SECRET_EXPORT_CONSEQUENCE,
  type BackupFailure,
} from './settings-model';
import './settings.css';

/**
 * Export the configuration. By default no secret value is in the file (SC-009). Including secrets
 * needs a ticked, spelled-out confirmation; the server audits it. The exported snapshot is only
 * handed to the download and not kept in memory.
 */
export function ExportPanel() {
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
          ? `Đã xuất ${fileName} KÈM secret dạng văn bản thường. Việc xuất đã được ghi audit; hãy xóa tệp sau khi dùng.`
          : `Đã xuất ${fileName}. Tệp không chứa giá trị secret.`,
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
        Xuất cấu hình
      </Typography.Title>
      <Typography.Paragraph className="dwp-set-line">
        Tệp JSON gồm project, action, profile môi trường, workspace, workflow, tùy chọn thông báo,
        profile ứng dụng và editor. Mặc định <strong>không có giá trị secret</strong>. Lịch sử
        execution, log, sự kiện và metric không nằm trong tệp.
      </Typography.Paragraph>
      <Alert
        type="warning"
        showIcon
        title="Biến override không đánh dấu secret vẫn có thể xuất hiện trong tệp"
        description={ENV_OVERRIDE_WARNING}
      />
      <Checkbox
        checked={includeSecrets}
        onChange={(event) => {
          setIncludeSecrets(event.target.checked);
          setAcknowledged(false);
        }}
      >
        Kèm giá trị secret (không khuyến nghị)
      </Checkbox>
      {includeSecrets ? (
        <>
          <Alert
            type="error"
            showIcon
            title="Tệp sẽ chứa secret thật"
            description={SECRET_EXPORT_CONSEQUENCE}
          />
          <Checkbox
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
          >
            Tôi hiểu tệp chứa secret thật và việc xuất được ghi audit.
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
          {includeSecrets ? 'Xuất kèm secret' : 'Xuất cấu hình (không secret)'}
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
