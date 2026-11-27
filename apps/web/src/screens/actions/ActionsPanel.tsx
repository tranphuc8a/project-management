import { useState } from 'react';
import {
  CaretRightOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  WarningFilled,
} from '@ant-design/icons';
import { App as AntdApp, Button, Modal, Radio, Tag, Tooltip, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { RunActionRequest } from '@dwp/contracts';
import { deleteAction, executionKeys, type ActionDto } from '../../api/executions';
import { projectKeys } from '../../api/projects';
import { EmptyState, InlineError } from '../../design-system';
import type { ProjectExecutionControls } from '../projects/executions';
import { describeCommand, formatDuration } from '../executions/execution-state';
import { ActionFormModal } from './ActionFormModal';
import '../projects/projects.css';
import '../executions/executions.css';

export type RunMode = 'concurrent' | 'sequential';

/** Sequential runs started from the UI share one group so they execute one at a time. */
export const SEQUENTIAL_GROUP_KEY = 'ui-sequential';

export function runRequestFor(mode: RunMode): RunActionRequest {
  return mode === 'sequential'
    ? { mode: 'sequential', groupKey: SEQUENTIAL_GROUP_KEY }
    : { mode: 'concurrent' };
}

type Props = {
  projectId: string;
  projectWorkingDirectory: string;
  actions: ActionDto[];
  controls: ProjectExecutionControls;
};

function DeleteActionModal({
  action,
  projectId,
  onClose,
}: {
  action: ActionDto;
  projectId: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const remove = useMutation({
    mutationFn: () => deleteAction(action.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.actions(projectId) });
      await queryClient.invalidateQueries({ queryKey: projectKeys.lists });
      await queryClient.invalidateQueries({ queryKey: executionKeys.lists });
      void message.success(`Đã xóa action ${action.name}.`);
      onClose();
    },
  });
  return (
    <Modal
      open
      title={`Xóa action ${action.name}?`}
      okText="Xóa action"
      cancelText="Hủy"
      okButtonProps={{ danger: true, loading: remove.isPending }}
      onOk={() => remove.mutate()}
      onCancel={onClose}
    >
      <Typography.Paragraph>
        Action <strong>{action.name}</strong> (<code>{describeCommand(action)}</code>) sẽ bị xóa
        khỏi project. Các nút Build/Run dùng action này sẽ biến mất.
      </Typography.Paragraph>
      <Typography.Paragraph>
        Lịch sử các lần chạy đã có <strong>vẫn được giữ</strong> trong màn hình Executions.
      </Typography.Paragraph>
      {remove.isError ? (
        <InlineError title="Không xóa được action" description={remove.error.message} />
      ) : null}
    </Modal>
  );
}

/** Action configuration (list, create, edit, delete) plus Run with a concurrent/sequential mode. */
export function ActionsPanel({ projectId, projectWorkingDirectory, actions, controls }: Props) {
  const [mode, setMode] = useState<RunMode>('concurrent');
  const [editing, setEditing] = useState<ActionDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ActionDto | null>(null);

  return (
    <section className="dwp-project-panel" aria-labelledby="actions-heading">
      <div className="dwp-project-form-row">
        <Typography.Title level={3} id="actions-heading" className="dwp-project-section-title">
          Actions ({actions.length})
        </Typography.Title>
        <span className="dwp-projects-toolbar-spacer" />
        <Button icon={<PlusOutlined aria-hidden="true" />} onClick={() => setEditing('new')}>
          Thêm action
        </Button>
      </div>

      {actions.length === 0 ? (
        <EmptyState
          compact
          title="Chưa có action"
          description="Project này chưa lưu action nào. Thêm một action để chạy build, run hoặc test."
        />
      ) : (
        <>
          <div className="dwp-project-form-row">
            <Typography.Text id="run-mode-label">Chế độ chạy:</Typography.Text>
            <div role="group" aria-labelledby="run-mode-label">
              <Radio.Group
                size="small"
                optionType="button"
                value={mode}
                onChange={(event) => setMode(event.target.value as RunMode)}
                options={[
                  { value: 'concurrent', label: 'Đồng thời' },
                  { value: 'sequential', label: 'Tuần tự' },
                ]}
              />
            </div>
            <Typography.Text type="secondary">
              {mode === 'sequential'
                ? 'Xếp hàng sau các lượt chạy tuần tự khác, mỗi lượt chạy lần lượt.'
                : 'Chạy ngay khi còn chỗ trống (tối đa 4 execution cùng lúc).'}
            </Typography.Text>
          </div>
          {controls.error ? (
            <InlineError title="Thao tác thất bại" description={controls.error.message} />
          ) : null}
          {controls.running ? (
            <Typography.Text type="secondary" role="status">
              Đang có một action chạy; hãy dừng hoặc chờ nó kết thúc trước khi chạy action khác.
            </Typography.Text>
          ) : null}
          <ul className="dwp-project-action-list">
            {actions.map((action) => (
              <li key={action.id} className="dwp-project-action-item">
                <div className="dwp-project-identity">
                  <span>
                    <strong>{action.name}</strong> <Tag>{action.category}</Tag>
                    {action.useShell ? (
                      <Tooltip title="Chạy qua shell: ký tự đặc biệt trong lệnh được shell diễn giải.">
                        <Tag color="warning" icon={<WarningFilled aria-hidden="true" />}>
                          shell
                        </Tag>
                      </Tooltip>
                    ) : null}
                    {action.timeoutMs ? (
                      <Tag>timeout {formatDuration(action.timeoutMs)}</Tag>
                    ) : null}
                    {(action.maxAttempts ?? 1) > 1 ? (
                      <Tag>tối đa {action.maxAttempts} lần</Tag>
                    ) : null}
                  </span>
                  <Typography.Text
                    type="secondary"
                    className="dwp-project-path"
                    title={describeCommand(action)}
                  >
                    {describeCommand(action)}
                  </Typography.Text>
                </div>
                <div className="dwp-project-form-row">
                  <Button
                    type="primary"
                    icon={<CaretRightOutlined aria-hidden="true" />}
                    disabled={controls.running}
                    loading={controls.starting}
                    onClick={() => controls.start(action.id, runRequestFor(mode))}
                  >
                    Chạy {action.name}
                  </Button>
                  <Button
                    icon={<EditOutlined aria-hidden="true" />}
                    aria-label={`Sửa ${action.name}`}
                    onClick={() => setEditing(action)}
                  />
                  <Button
                    danger
                    icon={<DeleteOutlined aria-hidden="true" />}
                    aria-label={`Xóa ${action.name}`}
                    onClick={() => setDeleting(action)}
                  />
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {editing ? (
        <ActionFormModal
          key={editing === 'new' ? 'new' : editing.id}
          projectId={projectId}
          projectWorkingDirectory={projectWorkingDirectory}
          action={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {deleting ? (
        <DeleteActionModal
          action={deleting}
          projectId={projectId}
          onClose={() => setDeleting(null)}
        />
      ) : null}
    </section>
  );
}
