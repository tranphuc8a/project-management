import { Alert, App as AntdApp, Button, Modal, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { WorkspaceDto } from '@dwp/contracts';
import { deleteWorkspace, workspaceKeys } from '../../api/workspaces';
import { useT } from '../../i18n';
import { describeWorkspaceError } from './workspace-model';

/** Names what deleting a workspace does (and does not do) before it happens. */
export function DeleteWorkspaceModal({
  workspace,
  memberCount,
  onClose,
  onDeleted,
}: {
  workspace: WorkspaceDto;
  memberCount: number | null;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const remove = useMutation({
    mutationFn: () => deleteWorkspace(workspace.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
      void message.success(t('ws.delete.done', { name: workspace.name }));
      onDeleted();
      onClose();
    },
  });
  const failure = remove.isError ? describeWorkspaceError(remove.error) : null;
  return (
    <Modal
      open
      title={t('ws.delete.title', { name: workspace.name })}
      onCancel={onClose}
      mask={{ closable: false }}
      footer={
        <>
          <Button autoFocus onClick={onClose}>
            {t('ws.cancel')}
          </Button>
          <Button
            danger
            type="primary"
            aria-busy={remove.isPending}
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            {t('ws.delete.ok')}
          </Button>
        </>
      }
    >
      <Typography.Paragraph>
        {t('ws.delete.only')} <strong>{t('ws.delete.record')}</strong>
        {memberCount !== null
          ? t('ws.delete.withMembers', { n: memberCount })
          : t('ws.delete.withMembersUnknown')}{' '}
        {t('ws.delete.keep')}
      </Typography.Paragraph>
      <Alert
        type="warning"
        showIcon
        title={t('ws.delete.warnTitle')}
        description={t('ws.delete.warnDesc')}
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
