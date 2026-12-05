import { useState } from 'react';
import { Alert, Button, Checkbox, Modal, Typography } from 'antd';
import type { EnvProfileDetailDto } from '@dwp/contracts';
import { exportEnvProfile } from '../../api/environments';
import { translate, useT } from '../../i18n';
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
  const { t } = useT();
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
          ? translate('env.export.doneSecrets', { file: fileName })
          : translate('env.export.done', { file: fileName }),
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
      title={t('env.export.title', { name: profile.name })}
      onCancel={onClose}
      mask={{ closable: false }}
      footer={
        <>
          <Button onClick={onClose}>{t('env.export.close')}</Button>
          <Button
            type="primary"
            danger={includeSecrets}
            loading={pending}
            disabled={includeSecrets && !acknowledged}
            onClick={() => void run()}
          >
            {includeSecrets ? t('env.export.withSecretsButton') : t('env.export.download')}
          </Button>
        </>
      }
    >
      <Typography.Paragraph>
        {t('env.export.introPre', { n: profile.variables.length })} {profile.variables.length}{' '}
        {t('env.export.introVars', { n: profile.variables.length })}{' '}
        <strong>{t('env.export.introStrong')}</strong>{' '}
        {t('env.export.introPost', { secrets: secretCount })}
      </Typography.Paragraph>
      <Checkbox
        checked={includeSecrets}
        disabled={secretCount === 0}
        onChange={(event) => {
          setIncludeSecrets(event.target.checked);
          setAcknowledged(false);
        }}
      >
        {t('env.export.withSecrets', { n: secretCount })}
      </Checkbox>
      {includeSecrets ? (
        <>
          <Alert
            style={{ marginTop: 12 }}
            type="warning"
            showIcon
            title={t('env.export.warnTitle')}
            description={t('env.export.warnDesc', { n: secretCount })}
          />
          <Checkbox
            style={{ marginTop: 12, display: 'block', whiteSpace: 'normal' }}
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
          >
            {t('env.export.acknowledge')}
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
