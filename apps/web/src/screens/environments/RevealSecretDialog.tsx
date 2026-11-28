import { useState } from 'react';
import { Alert, Button, Modal, Typography } from 'antd';
import { revealEnvSecret } from '../../api/environments';
import { describeEnvError, REVEAL_AUDIT_TEXT, REVEAL_TTL_MS } from './env-model';

type Props = {
  profileId: string;
  profileName: string;
  secretKey: string;
  onCancel: () => void;
  /** Receives the plaintext; the caller keeps it in component state and drops it quickly. */
  onRevealed: (value: string) => void;
};

/**
 * The confirmation that must come before any secret is revealed. Only after "Xem và ghi audit"
 * is the reveal endpoint called; the value never goes through the query cache.
 */
export function RevealSecretDialog({
  profileId,
  profileName,
  secretKey,
  onCancel,
  onRevealed,
}: Props) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<ReturnType<typeof describeEnvError> | null>(null);

  const confirm = async () => {
    setPending(true);
    setFailure(null);
    try {
      const result = await revealEnvSecret(profileId, secretKey);
      onRevealed(result.value);
    } catch (error) {
      setFailure(describeEnvError(error));
      setPending(false);
    }
  };

  return (
    <Modal
      open
      title={`Xem giá trị của ${secretKey}?`}
      onCancel={onCancel}
      mask={{ closable: false }}
      footer={
        <>
          <Button autoFocus onClick={onCancel}>
            Hủy
          </Button>
          <Button type="primary" loading={pending} onClick={() => void confirm()}>
            Xem và ghi audit
          </Button>
        </>
      }
    >
      <Typography.Paragraph>
        Bạn sắp xem giá trị thật của secret <strong>{secretKey}</strong> trong profile{' '}
        <strong>{profileName}</strong>.
      </Typography.Paragraph>
      <Alert
        type="warning"
        showIcon
        title="Việc xem được ghi audit"
        description={`${REVEAL_AUDIT_TEXT} Giá trị tự che lại sau ${REVEAL_TTL_MS / 1000} giây và không được lưu trong trình duyệt.`}
      />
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
