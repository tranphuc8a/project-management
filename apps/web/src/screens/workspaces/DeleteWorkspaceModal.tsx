import { Alert, App as AntdApp, Button, Modal, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { WorkspaceDto } from '@dwp/contracts';
import { deleteWorkspace, workspaceKeys } from '../../api/workspaces';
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
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const remove = useMutation({
    mutationFn: () => deleteWorkspace(workspace.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
      void message.success(`Đã xóa workspace ${workspace.name}.`);
      onDeleted();
      onClose();
    },
  });
  const failure = remove.isError ? describeWorkspaceError(remove.error) : null;
  return (
    <Modal
      open
      title={`Xóa workspace ${workspace.name}?`}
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
            Xóa workspace
          </Button>
        </>
      }
    >
      <Typography.Paragraph>
        Chỉ <strong>bản ghi workspace</strong>
        {memberCount !== null
          ? ` và ${memberCount} member cùng phụ thuộc của nó`
          : ' cùng member và phụ thuộc của nó'}{' '}
        bị xóa. Project, action và lịch sử execution được giữ nguyên.
      </Typography.Paragraph>
      <Alert
        type="warning"
        showIcon
        title="Service đang chạy không bị dừng"
        description="Xóa workspace không dừng tiến trình nào. Muốn dừng, hãy dừng workspace trước hoặc dùng màn Processes. Không thể xóa khi workspace đang khởi động hoặc dừng."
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
