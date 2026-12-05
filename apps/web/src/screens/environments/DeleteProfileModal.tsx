import { Alert, App as AntdApp, Button, Modal, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { EnvProfileDetailDto } from '@dwp/contracts';
import { deleteEnvProfile, envKeys } from '../../api/environments';
import { translate, useT } from '../../i18n';
import { describeEnvError } from './env-model';

/** Names what deleting a profile destroys (its variables, secrets included) before it happens. */
export function DeleteProfileModal({
  profile,
  childCount,
  onClose,
  onDeleted,
}: {
  profile: EnvProfileDetailDto;
  childCount: number;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const secrets = profile.variables.filter((variable) => variable.secret).length;
  const remove = useMutation({
    mutationFn: () => deleteEnvProfile(profile.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: envKeys.all });
      void message.success(translate('env.delete.done', { name: profile.name }));
      onDeleted();
      onClose();
    },
  });
  const failure = remove.isError ? describeEnvError(remove.error) : null;
  return (
    <Modal
      open
      title={t('env.delete.title', { name: profile.name })}
      onCancel={onClose}
      mask={{ closable: false }}
      footer={
        <>
          <Button autoFocus onClick={onClose}>
            {t('env.delete.cancel')}
          </Button>
          <Button
            danger
            type="primary"
            aria-busy={remove.isPending}
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            {t('env.delete.ok')}
          </Button>
        </>
      }
    >
      <Typography.Paragraph>
        {t('env.delete.bodyPre')} <strong>{profile.name}</strong> {t('env.delete.bodyMid')}{' '}
        <strong>{profile.variables.length}</strong>{' '}
        {t('env.delete.bodyPost', { n: profile.variables.length, secrets })}
      </Typography.Paragraph>
      {childCount > 0 ? (
        <Alert
          type="warning"
          showIcon
          title={t('env.delete.childrenTitle', { n: childCount })}
          description={t('env.delete.childrenDesc')}
        />
      ) : (
        <Typography.Paragraph type="secondary">{t('env.delete.actionsNote')}</Typography.Paragraph>
      )}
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
