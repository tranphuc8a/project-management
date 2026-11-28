import { Alert, App as AntdApp, Button, Modal, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { EnvProfileDetailDto } from '@dwp/contracts';
import { deleteEnvProfile, envKeys } from '../../api/environments';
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
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const secrets = profile.variables.filter((variable) => variable.secret).length;
  const remove = useMutation({
    mutationFn: () => deleteEnvProfile(profile.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: envKeys.all });
      void message.success(`Đã xóa profile ${profile.name}.`);
      onDeleted();
      onClose();
    },
  });
  const failure = remove.isError ? describeEnvError(remove.error) : null;
  return (
    <Modal
      open
      title={`Xóa profile ${profile.name}?`}
      onCancel={onClose}
      mask={{ closable: false }}
      footer={
        <>
          <Button autoFocus onClick={onClose}>
            Hủy
          </Button>
          <Button
            danger
            type="primary"
            aria-busy={remove.isPending}
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Xóa profile
          </Button>
        </>
      }
    >
      <Typography.Paragraph>
        Profile <strong>{profile.name}</strong> sẽ bị xóa cùng{' '}
        <strong>{profile.variables.length}</strong> biến của nó ({secrets} secret). Giá trị secret
        không thể khôi phục sau khi xóa.
      </Typography.Paragraph>
      {childCount > 0 ? (
        <Alert
          type="warning"
          showIcon
          title={`${childCount} profile con đang kế thừa từ profile này`}
          description="Chúng sẽ không còn nhận các biến của profile này. Action đang chọn profile này cũng không còn dùng nó."
        />
      ) : (
        <Typography.Paragraph type="secondary">
          Action đang chọn profile này sẽ không còn dùng nó.
        </Typography.Paragraph>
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
