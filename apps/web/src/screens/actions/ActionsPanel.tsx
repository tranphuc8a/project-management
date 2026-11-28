import { useState } from 'react';
import {
  CaretRightOutlined,
  DeleteOutlined,
  EditOutlined,
  EnvironmentOutlined,
  PlusOutlined,
  WarningFilled,
} from '@ant-design/icons';
import { Alert, App as AntdApp, Button, Modal, Radio, Tag, Tooltip, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ExecutionDto, RunActionRequest } from '@dwp/contracts';
import { deleteAction, executionKeys, type ActionDto } from '../../api/executions';
import { projectKeys } from '../../api/projects';
import { EmptyState, InlineError } from '../../design-system';
import type { ProjectExecutionControls } from '../projects/executions';
import { runBlockReason } from '../projects/project-executions';
import { ExecutionStatus } from '../projects/ExecutionStatus';
import { describeCommand, formatDuration, stateLabel } from '../executions/execution-state';
import { describeRunError } from '../environments/env-model';
import { EnvPreview } from '../environments/EnvPreview';
import { ActionFormModal } from './ActionFormModal';
import { usePortPreflight } from './PortPreflight';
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
  /** The queued/starting/running execution of each action (at most one per action). */
  activeByAction: ReadonlyMap<string, ExecutionDto>;
};

/** Resolved, masked environment of one action: what it would receive and what is missing. */
function ActionEnvPreviewModal({ action, onClose }: { action: ActionDto; onClose: () => void }) {
  return (
    <Modal
      open
      title={`Biến môi trường của ${action.name}`}
      width={760}
      footer={<Button onClick={onClose}>Đóng</Button>}
      onCancel={onClose}
      styles={{ body: { maxHeight: '65vh', overflowY: 'auto' } }}
    >
      <EnvPreview actionId={action.id} actionLabel={action.name} />
    </Modal>
  );
}

function DeleteActionModal({
  action,
  projectId,
  activeExecution,
  onClose,
}: {
  action: ActionDto;
  projectId: string;
  activeExecution: ExecutionDto | undefined;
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
      {activeExecution ? (
        <Alert
          type="warning"
          showIcon
          title="Action đang có lượt chạy"
          description={`Lượt chạy ${stateLabel(activeExecution.state)} sẽ không bị dừng khi xóa action. Hãy Stop nó trước nếu muốn kết thúc tiến trình.`}
        />
      ) : null}
      {remove.isError ? (
        <InlineError title="Không xóa được action" description={remove.error.message} />
      ) : null}
    </Modal>
  );
}

/** Action configuration (list, create, edit, delete) plus Run with a concurrent/sequential mode. */
export function ActionsPanel({
  projectId,
  projectWorkingDirectory,
  actions,
  controls,
  activeByAction,
}: Props) {
  const [mode, setMode] = useState<RunMode>('concurrent');
  const [editing, setEditing] = useState<ActionDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ActionDto | null>(null);
  const [previewing, setPreviewing] = useState<ActionDto | null>(null);
  const preflight = usePortPreflight(projectId, controls.start);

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
            <InlineError title="Thao tác thất bại" description={describeRunError(controls.error)} />
          ) : null}
          <ul className="dwp-project-action-list">
            {actions.map((action) => {
              const activeExecution = activeByAction.get(action.id);
              const blockReason = runBlockReason(activeExecution);
              const reasonId = `run-reason-${action.id}`;
              return (
                <li key={action.id} className="dwp-project-action-item">
                  <div className="dwp-project-identity">
                    <span>
                      <strong>{action.name}</strong> <Tag>{action.category}</Tag>
                      {action.useShell ? (
                        <Tooltip title="Chạy qua shell: ký tự đặc biệt trong lệnh được shell diễn giải.">
                          <Tag
                            icon={<WarningFilled aria-hidden="true" />}
                            className="dwp-tag-caution"
                          >
                            shell
                          </Tag>
                        </Tooltip>
                      ) : null}
                      {action.timeoutMs ? (
                        <Tag>timeout {formatDuration(action.timeoutMs)}</Tag>
                      ) : null}
                      {action.port ? <Tag>cổng {action.port}</Tag> : null}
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
                    {activeExecution && blockReason ? (
                      <>
                        <ExecutionStatus state={activeExecution.state} />
                        <Typography.Text type="secondary" id={reasonId} className="dwp-run-reason">
                          {blockReason}
                        </Typography.Text>
                      </>
                    ) : null}
                    <Button
                      type="primary"
                      icon={<CaretRightOutlined aria-hidden="true" />}
                      // Only this action is locked; others in the project still run in the chosen mode.
                      disabled={
                        blockReason !== null ||
                        (controls.starting && controls.startingActionId !== action.id) ||
                        (preflight.checking && preflight.checkingActionId !== action.id)
                      }
                      loading={
                        controls.startingActionId === action.id ||
                        preflight.checkingActionId === action.id
                      }
                      {...(blockReason ? { 'aria-describedby': reasonId } : {})}
                      onClick={() => preflight.requestRun(action, runRequestFor(mode))}
                    >
                      Chạy {action.name}
                    </Button>
                    <Button
                      icon={<EnvironmentOutlined aria-hidden="true" />}
                      aria-label={`Xem biến môi trường của ${action.name}`}
                      onClick={() => setPreviewing(action)}
                    />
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
              );
            })}
          </ul>
        </>
      )}

      {preflight.dialog}
      {editing ? (
        <ActionFormModal
          key={editing === 'new' ? 'new' : editing.id}
          projectId={projectId}
          projectWorkingDirectory={projectWorkingDirectory}
          action={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {previewing ? (
        <ActionEnvPreviewModal action={previewing} onClose={() => setPreviewing(null)} />
      ) : null}
      {deleting ? (
        <DeleteActionModal
          action={deleting}
          projectId={projectId}
          activeExecution={activeByAction.get(deleting.id)}
          onClose={() => setDeleting(null)}
        />
      ) : null}
    </section>
  );
}
