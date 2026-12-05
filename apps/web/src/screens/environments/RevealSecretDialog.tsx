import { useState } from 'react';
import { Alert, Button, Modal, Typography } from 'antd';
import { revealEnvSecret } from '../../api/environments';
import { useT } from '../../i18n';
import { describeEnvError, revealAuditText, REVEAL_TTL_MS } from './env-model';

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
  const { t } = useT();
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
      title={t('env.reveal.title', { key: secretKey })}
      onCancel={onCancel}
      mask={{ closable: false }}
      footer={
        <>
          <Button autoFocus onClick={onCancel}>
            {t('env.reveal.cancel')}
          </Button>
          <Button type="primary" loading={pending} onClick={() => void confirm()}>
            {t('env.reveal.ok')}
          </Button>
        </>
      }
    >
      <Typography.Paragraph>
        {t('env.reveal.bodyPre')} <strong>{secretKey}</strong> {t('env.reveal.bodyMid')}{' '}
        <strong>{profileName}</strong>.
      </Typography.Paragraph>
      <Alert
        type="warning"
        showIcon
        title={t('env.reveal.alertTitle')}
        description={t('env.reveal.alertDesc', {
          audit: revealAuditText(),
          n: REVEAL_TTL_MS / 1000,
        })}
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
