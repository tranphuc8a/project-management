import { useState } from 'react';
import { Alert, Button, Checkbox, Modal, Typography } from 'antd';
import type { EnvProfileDetailDto } from '@dwp/contracts';
import { exportEnvProfile } from '../../api/environments';
import { describeEnvError, exportFileName } from './env-model';
import { downloadJson } from './download';

/**
 * Export a profile to a JSON file. By default secrets are left out; including them needs an
 * explicit tick and a clearly named button, and every exported secret is audited by the server.
 */
export function ExportDialog({
  profile,
  onClose,
}: {
  profile: EnvProfileDetailDto;
  onClose: () => void;
}) {
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [failure, setFailure] = useState<ReturnType<typeof describeEnvError> | null>(null);
  const secretCount = profile.variables.filter((variable) => variable.secret).length;

  const run = async () => {
    setPending(true);
    setFailure(null);
    setDone(null);
    try {
      const data = await exportEnvProfile(profile.id, includeSecrets);
      const fileName = exportFileName(profile.name, includeSecrets);
      downloadJson(fileName, data);
      setDone(
        includeSecrets
          ? `Đã xuất ${fileName} kèm giá trị secret. Mỗi secret đã được ghi audit.`
          : `Đã xuất ${fileName}. Giá trị secret để trống trong tệp.`,
      );
    } catch (error) {
      setFailure(describeEnvError(error));
    } finally {
      setPending(false);
    }
  };

  return (
    <Modal
      open
      title={`Xuất profile ${profile.name}`}
      onCancel={onClose}
      mask={{ closable: false }}
      footer={
        <>
          <Button onClick={onClose}>Đóng</Button>
          <Button
            type="primary"
            danger={includeSecrets}
            loading={pending}
            disabled={includeSecrets && !acknowledged}
            onClick={() => void run()}
          >
            {includeSecrets ? 'Xuất kèm secret' : 'Tải tệp xuất'}
          </Button>
        </>
      }
    >
      <Typography.Paragraph>
        Tệp JSON gồm tên, loại, mô tả, file .env, profile cha (theo tên) và{' '}
        {profile.variables.length} biến. Mặc định <strong>không có giá trị secret</strong> (
        {secretCount} secret để trống).
      </Typography.Paragraph>
      <Checkbox
        checked={includeSecrets}
        disabled={secretCount === 0}
        onChange={(event) => {
          setIncludeSecrets(event.target.checked);
          setAcknowledged(false);
        }}
      >
        Kèm giá trị secret ({secretCount})
      </Checkbox>
      {includeSecrets ? (
        <>
          <Alert
            style={{ marginTop: 12 }}
            type="warning"
            showIcon
            title="Tệp sẽ chứa giá trị secret thật"
            description={`${secretCount} secret được ghi ra dạng văn bản thường: ai đọc được tệp là đọc được chúng. Đừng commit hay gửi tệp này. Mỗi secret xuất ra được ghi audit.`}
          />
          <Checkbox
            style={{ marginTop: 12, display: 'block', whiteSpace: 'normal' }}
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
          >
            Tôi hiểu tệp xuất chứa secret thật và việc xuất được ghi audit.
          </Checkbox>
        </>
      ) : null}
      {done ? (
        <Alert style={{ marginTop: 12 }} type="success" showIcon title={done} role="status" />
      ) : null}
      {failure ? (
        <Alert
          style={{ marginTop: 12 }}
          type="error"
          showIcon
          title={failure.title}
          description={failure.description}
          role="alert"
        />
      ) : null}
    </Modal>
  );
}
